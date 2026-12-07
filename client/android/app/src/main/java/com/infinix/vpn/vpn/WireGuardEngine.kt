package com.infinix.vpn.vpn

import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.os.Handler
import android.os.HandlerThread
import android.os.ResultReceiver
import com.infinix.vpn.core.LogRedactor
import com.infinix.vpn.core.Msg
import org.json.JSONObject
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * WireGuard through the official wireguard-android library (wireguard-go), exactly like the official WireGuard
 * app. The library runs in its own process (WgHostService, ":wireguard") because the Go runtime of Xray and the one
 * of wireguard-go can't live in the same process. The profile is handed over as a standard wg-quick config.
 *
 * Leak safety: a single peer with AllowedIPs = 0.0.0.0/0 → the library does not allow the IPv6 family, so Android
 * blocks IPv6 (no leak, instant IPv4 fallback for apps). DNS from the profile goes through the tunnel.
 */
class WireGuardEngine(private val context: Context) {

    private val callbackThread = HandlerThread("wg-callbacks").apply { start() }
    private val handler = Handler(callbackThread.looper)

    @Volatile
    var isUp = false
        private set

    /** wg-quick text; keys come only from the encrypted tunnel secret file. */
    private fun buildConfigText(p: JSONObject, secret: JSONObject, perAppPackages: List<String>): String {
        val host = p.optString("host")
        val endpointHost = if (host.contains(':')) "[$host]" else host
        val dns = p.optJSONArray("dns")?.let { arr -> (0 until arr.length()).map { arr.optString(it) }.filter { it.isNotBlank() } }
            ?.takeIf { it.isNotEmpty() } ?: listOf("1.1.1.1")
        val addresses = p.optJSONArray("addresses")?.let { arr -> (0 until arr.length()).map { arr.optString(it) } } ?: emptyList()
        return buildString {
            appendLine("[Interface]")
            appendLine("PrivateKey = ${secret.optString("privateKey")}")
            appendLine("Address = ${addresses.joinToString(", ")}")
            appendLine("DNS = ${dns.joinToString(", ")}")
            p.optInt("mtu", 0).takeIf { it in 576..9000 }?.let { appendLine("MTU = $it") }
            if (perAppPackages.isNotEmpty()) appendLine("IncludedApplications = ${perAppPackages.joinToString(", ")}")
            appendLine()
            appendLine("[Peer]")
            appendLine("PublicKey = ${p.optString("publicKey")}")
            secret.optString("preSharedKey").takeIf { it.isNotEmpty() }?.let { appendLine("PresharedKey = $it") }
            appendLine("Endpoint = $endpointHost:${p.optInt("port", 51820)}")
            // IPv4 only: the unconfigured IPv6 family is blocked by Android (see class comment)
            appendLine("AllowedIPs = 0.0.0.0/0")
            appendLine("PersistentKeepalive = ${p.optInt("keepalive", 0).takeIf { it in 1..3600 } ?: 25}")
        }
    }

    private fun send(action: String, extras: Intent.() -> Unit = {}, onResult: (Int, Bundle?) -> Unit) {
        val receiver = object : ResultReceiver(handler) {
            override fun onReceiveResult(resultCode: Int, resultData: Bundle?) = onResult(resultCode, resultData)
        }
        context.startService(Intent(context, WgHostService::class.java).setAction(action).apply {
            putExtra(WgHostService.EXTRA_RECEIVER, receiver)
            extras()
        })
    }

    /** Brings the tunnel up and waits for the first handshake. Returns null on success, else a user-facing error. */
    fun start(profile: JSONObject, secret: JSONObject, perAppPackages: List<String>, isCanceled: () -> Boolean): String? {
        stop()
        LogRedactor.append("[WireGuard] Connecting to ${profile.optString("host")}:${profile.optInt("port")} (official wireguard-go backend)…")
        val done = CountDownLatch(1)
        var code = WgHostService.RESULT_ERROR
        var kind = "error"
        var msg = ""
        try {
            send(WgHostService.ACTION_UP, { putExtra(WgHostService.EXTRA_CONFIG, buildConfigText(profile, secret, perAppPackages)) }) { c, b ->
                code = c
                kind = b?.getString("kind") ?: ""
                msg = b?.getString("msg") ?: ""
                done.countDown()
            }
        } catch (e: Exception) {
            return Msg.t("wgInstallFailed", "msg" to (e.message ?: e.javaClass.simpleName))
        }
        isUp = true
        // the host process gives up after 15 s; a cancel stops it at once
        val deadline = System.currentTimeMillis() + 25_000
        while (!done.await(300, TimeUnit.MILLISECONDS)) {
            if (isCanceled() || System.currentTimeMillis() > deadline) {
                stop()
                return Msg.t("connectTimeout")
            }
        }
        if (code == WgHostService.RESULT_OK) {
            LogRedactor.append("[WireGuard] Handshake OK — tunnel is passing traffic")
            return null
        }
        isUp = false
        LogRedactor.append("[WireGuard] failed: $kind $msg".trim())
        return when (kind) {
            "noHandshake" -> Msg.t("wgNoHandshake")
            "badConfig" -> Msg.t("wgInvalid")
            "canceled" -> Msg.t("connectTimeout")
            else -> Msg.t("wgInstallFailed", "msg" to msg)
        }
    }

    /** Total (rx, tx) bytes of the tunnel, for the speed / usage display. */
    fun traffic(): Pair<Long, Long>? {
        if (!isUp) return null
        val done = CountDownLatch(1)
        var rx = -1L
        var tx = -1L
        return try {
            send(WgHostService.ACTION_STATS) { _, b ->
                rx = b?.getLong("rx", -1L) ?: -1L
                tx = b?.getLong("tx", -1L) ?: -1L
                done.countDown()
            }
            if (done.await(800, TimeUnit.MILLISECONDS) && rx >= 0) rx to tx else null
        } catch (_: Exception) {
            null
        }
    }

    /** Ends the callback thread; call once when the owning service is destroyed. */
    fun release() {
        stop()
        callbackThread.quitSafely()
    }

    fun stop() {
        if (!isUp) return
        isUp = false
        val done = CountDownLatch(1)
        try {
            send(WgHostService.ACTION_DOWN) { _, _ -> done.countDown() }
            done.await(5, TimeUnit.SECONDS)
        } catch (_: Exception) {
        }
    }
}
