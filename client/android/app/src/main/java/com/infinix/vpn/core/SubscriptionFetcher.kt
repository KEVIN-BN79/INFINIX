package com.infinix.vpn.core

import android.content.Context
import android.content.SharedPreferences
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.IOException
import java.net.InetAddress
import java.security.MessageDigest
import java.security.SecureRandom
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import java.util.concurrent.TimeUnit
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLException
import javax.net.ssl.X509TrustManager

object SubscriptionFetcher {

    private const val MAX_BYTES = 10L * 1024L * 1024L // 10 MB cap
    private const val USER_AGENT = "v2rayN/6.23 InfinixClient"

    /** Certificate fingerprints of self-signed subscription servers reached by raw IP (trust on first use). */
    @Volatile
    private var pins: SharedPreferences? = null

    fun init(context: Context) {
        if (pins == null) pins = context.applicationContext.getSharedPreferences("sub_tls_pins", Context.MODE_PRIVATE)
    }

    private fun isLocalAddress(addr: InetAddress) =
        addr.isLoopbackAddress || addr.isLinkLocalAddress || addr.isAnyLocalAddress

    private val strictClient = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(15, TimeUnit.SECONDS)
        .followRedirects(true)
        .followSslRedirects(true)
        // Checked on every hop (redirects and DNS answers included), against the address actually connected to:
        // a subscription must never be able to reach services on this phone (e.g. a core's local API).
        .addNetworkInterceptor { chain ->
            val addr = chain.connection()?.route()?.socketAddress?.address
            if (addr != null && isLocalAddress(addr)) throw IOException(Msg.t("subBadUrl"))
            chain.proceed(chain.request())
        }
        .build()

    data class FetchResult(
        val success: Boolean,
        val body: String? = null,
        val error: String? = null
    )

    fun fetch(rawUrl: String): FetchResult {
        val parsed = rawUrl.trim().toHttpUrlOrNull()
            ?: return FetchResult(false, error = Msg.t("subBadUrl"))

        if (parsed.scheme !in setOf("https", "http")) {
            return FetchResult(false, error = Msg.t("subOnlyHttp"))
        }

        val host = parsed.host
        if (isBlockedHost(host)) {
            return FetchResult(false, error = Msg.t("subBadUrl"))
        }

        return try {
            execute(strictClient, parsed.toString())
        } catch (sslEx: SSLException) {
            // Mirror desktop main.js: a self-signed certificate is only accepted for raw IP hosts — and here only
            // the same certificate as the first time (pinned), never "anything".
            if (parsed.isHttps && isIpLiteral(host)) {
                try {
                    execute(buildIpFallbackClient(host), parsed.toString())
                } catch (e: Exception) {
                    FetchResult(false, error = e.message ?: "TLS connection failed")
                }
            } else {
                FetchResult(false, error = sslEx.message ?: "TLS verification failed")
            }
        } catch (e: Exception) {
            FetchResult(false, error = e.message ?: "Network error")
        }
    }

    private fun execute(client: OkHttpClient, url: String): FetchResult {
        val req = Request.Builder()
            .url(url)
            .header("User-Agent", USER_AGENT)
            .get()
            .build()
        client.newCall(req).execute().use { resp ->
            if (!resp.isSuccessful) {
                return FetchResult(false, error = Msg.t("subBadStatus", "code" to resp.code))
            }
            val body = resp.body ?: return FetchResult(false, error = Msg.t("downloadFailed"))
            val contentLength = body.contentLength()
            if (contentLength > MAX_BYTES) {
                return FetchResult(false, error = Msg.t("subTooLarge"))
            }
            val source = body.source()
            source.request(MAX_BYTES + 1)
            if (source.buffer.size > MAX_BYTES) {
                return FetchResult(false, error = Msg.t("subTooLarge"))
            }
            return FetchResult(true, body = body.string())
        }
    }

    private fun isIpLiteral(host: String): Boolean {
        val clean = host.trim('[', ']')
        val ipv4 = Regex("^\\d{1,3}(\\.\\d{1,3}){3}$")
        return ipv4.matches(clean) || clean.contains(':')
    }

    private fun isBlockedHost(host: String): Boolean {
        val lower = host.lowercase().trim('[', ']')
        if (lower == "localhost" || lower == "::1" || lower == "0.0.0.0") return true
        return try {
            isLocalAddress(InetAddress.getByName(lower))
        } catch (_: Exception) {
            false
        }
    }

    /**
     * Trust on first use for one IP host: the first certificate seen is remembered (SHA-256) and every later fetch
     * must present exactly that certificate. Replaces an accept-everything TrustManager, which is unsafe and is
     * flagged by Google Play's app security checks.
     */
    private class PinnedTrustManager(private val host: String) : X509TrustManager {
        override fun checkClientTrusted(chain: Array<X509Certificate>, authType: String) {
            throw CertificateException("client certificates are not used")
        }

        override fun checkServerTrusted(chain: Array<X509Certificate>, authType: String) {
            val leaf = chain.firstOrNull() ?: throw CertificateException("empty certificate chain")
            val fp = MessageDigest.getInstance("SHA-256").digest(leaf.encoded).joinToString("") { "%02x".format(it) }
            val store = pins ?: throw CertificateException("certificate store unavailable")
            val known = store.getString(host, null)
            when {
                known == null -> {
                    store.edit().putString(host, fp).apply()
                    LogRedactor.append("[Subscription] self-signed certificate of $host trusted on first use (SHA-256 ${fp.take(16)}…)")
                }
                known != fp -> throw CertificateException("the certificate of $host changed since it was first trusted")
            }
        }

        override fun getAcceptedIssuers(): Array<X509Certificate> = emptyArray()
    }

    private fun buildIpFallbackClient(expectedIp: String): OkHttpClient {
        val ip = expectedIp.trim('[', ']')
        val tm = PinnedTrustManager(ip)
        val sslContext = SSLContext.getInstance("TLS").apply {
            init(null, arrayOf(tm), SecureRandom())
        }
        return strictClient.newBuilder()
            .followRedirects(false) // the pin is for this IP only
            .followSslRedirects(false)
            .sslSocketFactory(sslContext.socketFactory, tm)
            .hostnameVerifier { hostname, _ -> hostname.trim('[', ']') == ip }
            .build()
    }
}
