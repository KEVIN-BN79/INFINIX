package com.infinix.vpn.core

import org.json.JSONArray
import org.json.JSONObject
import java.security.SecureRandom

object ConfigBuilder {

    private val IRAN_DOMAINS = listOf(
        "digikala.com", "aparat.com", "filimo.com", "varzesh3.com", "telewebion.com",
        "sheypoor.com", "torob.com", "eitaa.com", "bale.ai", "divar.ir", "snapp.ir",
        "snapp.supply", "snapptrip.com", "snappmarket.com", "tapsi.ir", "tapsi.cab",
        "rubika.ir", "cafebazaar.ir", "neshan.org", "balad.ir", "alibaba.ir",
        "mci.ir", "irancell.ir", "rightel.ir", "shatel.ir", "asiatech.ir",
        "parsonline.com", "hiweb.ir", "mobinnet.ir", "bmi.ir", "bankmellat.ir",
        "tejaratbank.ir", "samanepay.com", "shaparak.ir", "asanpardakht.ir", "sadadpsp.ir"
    )

    /**
     * Google Play Client policy: a VpnService app must encrypt the data from the device to the client endpoint.
     * Plain VLESS (no TLS / Reality / VLESS ML-KEM encryption) and Shadowsocks "none" send traffic in the clear,
     * so the Android app refuses them. VMess (own AEAD), Trojan (always TLS), Hysteria2, SSH, WireGuard and
     * OpenVPN are encrypted.
     */
    fun isEncrypted(s: JSONObject): Boolean {
        val sec = s.optString("security", "none").lowercase()
        return when (s.optString("protocol", "").lowercase()) {
            "vless" -> sec == "tls" || sec == "reality" || s.optString("encryption", "").lowercase().startsWith("mlkem")
            "shadowsocks" -> s.optString("ssMethod", "aes-256-gcm").lowercase() !in setOf("none", "plain", "")
            else -> true
        }
    }

    fun generateSecret(): String {
        val bytes = ByteArray(24)
        SecureRandom().nextBytes(bytes)
        return bytes.joinToString("") { "%02x".format(it) }
    }

    /**
     * Per-session credentials of the local SOCKS/HTTP inbounds (CoreEngine puts them into the settings copy it
     * passes here). Without them any other app on the phone could use 127.0.0.1:20807/20808 to go through the client
     * server, find its address, or bypass split tunneling.
     */
    private fun localAuth(settings: JSONObject): Pair<String, String>? {
        val u = settings.optString("localProxyUser", "")
        val p = settings.optString("localProxyPass", "")
        return if (u.isNotEmpty() && p.isNotEmpty()) u to p else null
    }

    private fun singboxUsers(settings: JSONObject): JSONArray? = localAuth(settings)?.let { (u, p) ->
        JSONArray().put(JSONObject().put("username", u).put("password", p))
    }

    private fun xrayInboundSettings(settings: JSONObject): JSONObject = JSONObject().apply {
        val auth = localAuth(settings)
        if (auth == null) {
            put("auth", "noauth")
        } else {
            put("auth", "password")
            put("accounts", JSONArray().put(JSONObject().put("user", auth.first).put("pass", auth.second)))
        }
        put("udp", true)
        put("ip", "127.0.0.1")
    }

    /**
     * Sing-box config for Android libbox TUN (no elevated root needed; VpnService provides TUN fd).
     */
    fun buildSingboxConfig(server: JSONObject, settings: JSONObject, clashSecret: String): JSONObject {
        val mixedPort = settings.optInt("mixedPort", 20808)
        val clashPort = settings.optInt("clashApiPort", 20809)
        val bypassIran = settings.optBoolean("bypassIran", true)

        val dnsServers = JSONArray().apply {
            put(JSONObject().apply {
                put("tag", "dns-remote")
                put("address", "https://1.1.1.1/dns-query")
                put("detour", "proxy")
            })
            put(JSONObject().apply {
                put("tag", "dns-direct")
                put("address", "local")
                put("detour", "direct")
            })
        }

        val dnsRules = JSONArray().apply {
            put(JSONObject().apply {
                put("outbound", JSONArray().put("any"))
                put("server", "dns-direct")
            })
            if (bypassIran) {
                put(JSONObject().apply {
                    put("domain_suffix", JSONArray().put(".ir").apply {
                        IRAN_DOMAINS.forEach { put(it) }
                    })
                    put("server", "dns-direct")
                })
            }
        }

        val inbounds = JSONArray().apply {
            put(JSONObject().apply {
                put("type", "tun")
                put("tag", "tun-in")
                put("interface_name", "tun0")
                put("address", JSONArray().put("172.19.0.1/30")) // IPv4 only: Android blocks the unconfigured IPv6 family
                put("mtu", 1500)
                put("auto_route", false) // Android VpnService handles routing
                put("strict_route", false)
                put("stack", "system")
                put("sniff", true)
                put("sniff_override_destination", true)
            })
            put(JSONObject().apply {
                put("type", "mixed")
                put("tag", "mixed-in")
                put("listen", "127.0.0.1")
                put("listen_port", mixedPort)
                put("sniff", true)
                singboxUsers(settings)?.let { put("users", it) }
            })
        }

        val outbounds = JSONArray().apply {
            put(buildSingboxOutbound(server))
            put(JSONObject().apply {
                put("type", "direct")
                put("tag", "direct")
            })
            put(JSONObject().apply {
                put("type", "block")
                put("tag", "block")
            })
            put(JSONObject().apply {
                put("type", "dns")
                put("tag", "dns-out")
            })
        }

        val routeRules = JSONArray().apply {
            put(JSONObject().apply {
                put("protocol", "dns")
                put("outbound", "dns-out")
            })
            put(JSONObject().apply {
                put("port", 443)
                put("network", "udp")
                put("outbound", "block")
            })
            // Leak protection (same as the Xray config / desktop): no IPv6, WebRTC/STUN before any bypass rule
            put(JSONObject().apply {
                put("ip_version", 6)
                put("outbound", "block")
            })
            put(JSONObject().apply {
                put("network", "udp")
                put("port", JSONArray().put(3478).put(5349))
                put("port_range", JSONArray().put("19302:19309"))
                put("outbound", "proxy")
            })
            put(JSONObject().apply {
                put("ip_is_private", true)
                put("outbound", "direct")
            })
            if (bypassIran) {
                put(JSONObject().apply {
                    put("domain_suffix", JSONArray().put(".ir").apply {
                        IRAN_DOMAINS.forEach { put(it) }
                    })
                    put("outbound", "direct")
                })
            }
        }

        return JSONObject().apply {
            put("log", JSONObject().apply {
                put("level", "warn")
                put("timestamp", true)
            })
            put("dns", JSONObject().apply {
                put("servers", dnsServers)
                put("rules", dnsRules)
                put("strategy", "prefer_ipv4")
            })
            put("inbounds", inbounds)
            put("outbounds", outbounds)
            put("route", JSONObject().apply {
                put("rules", routeRules)
                put("final", "proxy")
                put("auto_detect_interface", true)
            })
            put("experimental", JSONObject().apply {
                put("clash_api", JSONObject().apply {
                    put("external_controller", "127.0.0.1:$clashPort")
                    put("secret", clashSecret)
                })
            })
        }
    }

    private fun buildSingboxOutbound(s: JSONObject): JSONObject {
        val proto = s.optString("protocol", "vless").lowercase()
        val server = s.optString("server", "")
        val port = s.optInt("serverPort", 443)
        val security = s.optString("security", "none").lowercase()
        val transportType = s.optString("transportType", "tcp").lowercase()

        val out = JSONObject().apply {
            put("tag", "proxy")
            put("server", server)
            put("server_port", port)
        }

        when (proto) {
            "vless" -> {
                out.put("type", "vless")
                out.put("uuid", s.optString("uuid", ""))
                val flow = s.optString("flow", "")
                if (flow.isNotEmpty()) out.put("flow", flow)
            }
            "vmess" -> {
                out.put("type", "vmess")
                out.put("uuid", s.optString("uuid", ""))
                out.put("security", "auto")
                out.put("alter_id", s.optInt("alterId", 0))
            }
            "trojan" -> {
                out.put("type", "trojan")
                out.put("password", s.optString("password", s.optString("uuid", "")))
            }
            "shadowsocks" -> {
                out.put("type", "shadowsocks")
                out.put("method", s.optString("ssMethod", "aes-256-gcm"))
                out.put("password", s.optString("password", ""))
                return out
            }
            "hysteria2" -> {
                out.put("type", "hysteria2")
                out.put("password", s.optString("password", ""))
                val obfsType = s.optString("obfsType", "")
                if (obfsType.isNotEmpty()) {
                    out.put("obfs", JSONObject().apply {
                        put("type", obfsType)
                        put("password", s.optString("obfsPassword", ""))
                    })
                }
                out.put("tls", JSONObject().apply {
                    put("enabled", true)
                    put("server_name", s.optString("sni", "").ifEmpty { server })
                    put("insecure", s.optBoolean("allowInsecure", false))
                    val alpn = s.optString("alpn", "")
                    if (alpn.isNotEmpty()) {
                        put("alpn", JSONArray(alpn.split(",").map { it.trim() }.filter { it.isNotEmpty() }))
                    }
                })
                return out
            }
        }

        if (security == "tls" || security == "reality") {
            val tlsObj = JSONObject().apply {
                put("enabled", true)
                put("server_name", s.optString("sni", "").ifEmpty { server })
                put("insecure", s.optBoolean("allowInsecure", false))
                val alpn = s.optString("alpn", "")
                if (alpn.isNotEmpty()) {
                    put("alpn", JSONArray(alpn.split(",").map { it.trim() }.filter { it.isNotEmpty() }))
                }
                val fp = s.optString("fp", "chrome")
                if (fp.isNotEmpty()) {
                    put("utls", JSONObject().apply {
                        put("enabled", true)
                        put("fingerprint", fp)
                    })
                }
                if (security == "reality") {
                    put("reality", JSONObject().apply {
                        put("enabled", true)
                        put("public_key", s.optString("pbk", ""))
                        put("short_id", s.optString("sid", ""))
                    })
                }
            }
            out.put("tls", tlsObj)
        }

        when (transportType) {
            "ws" -> out.put("transport", JSONObject().apply {
                put("type", "ws")
                put("path", s.optString("wsPath", "/").ifEmpty { "/" })
                val host = s.optString("wsHost", "")
                if (host.isNotEmpty()) {
                    put("headers", JSONObject().put("Host", host))
                }
            })
            "grpc" -> out.put("transport", JSONObject().apply {
                put("type", "grpc")
                put("service_name", s.optString("grpcServiceName", ""))
            })
            "httpupgrade" -> out.put("transport", JSONObject().apply {
                put("type", "httpupgrade")
                put("path", s.optString("wsPath", "/").ifEmpty { "/" })
                val host = s.optString("wsHost", "")
                if (host.isNotEmpty()) put("host", host)
            })
        }

        return out
    }

    /**
     * Configs that only Xray understands (sing-box has no VLESS ML-KEM encryption, no XHTTP/SplitHTTP, no raw-TCP
     * "http" header obfuscation and no pinned-cert pcs). With sing-box selected these still connect — through Xray.
     */
    fun singboxSupports(s: JSONObject): Boolean {
        val proto = s.optString("protocol", "").lowercase()
        if (proto == "ssh" || proto == "wireguard") return false
        val tr = s.optString("transportType", "tcp").lowercase()
        if (tr == "xhttp" || tr == "splithttp") return false
        if (tr == "tcp" && s.optString("headerType", "").lowercase() == "http") return false
        if (s.optString("encryption", "").lowercase().startsWith("mlkem")) return false
        if (s.optString("pcs", "").isNotBlank()) return false
        return proto in setOf("vless", "vmess", "trojan", "shadowsocks", "hysteria2")
    }

    /**
     * sing-box 1.14 config for the official sing-box executable running as a child process: SOCKS + mixed inbounds
     * only (hev-socks5-tunnel feeds the TUN into the SOCKS port, exactly like with Xray). Same leak rules as the
     * desktop app: DNS hijacked to DoH through the tunnel, IPv6 rejected, STUN/WebRTC always proxied, QUIC rejected
     * so browsers use TCP, Iran bypass for TCP only.
     */
    fun buildSingboxProcessConfig(server: JSONObject, settings: JSONObject, socksPort: Int, mixedPort: Int): JSONObject {
        val bypassIran = settings.optBoolean("bypassIran", true)
        val serverHost = server.optString("server", "")
        val isIp = Regex("^[0-9.]+$").matches(serverHost) || serverHost.contains(':')
        val iranSuffixes = JSONArray().put(".ir").apply { IRAN_DOMAINS.forEach { put(it) } }

        val inbounds = JSONArray()
            .put(JSONObject().put("type", "socks").put("tag", "socks-in").put("listen", "127.0.0.1").put("listen_port", socksPort)
                .apply { singboxUsers(settings)?.let { put("users", it) } })
            .put(JSONObject().put("type", "mixed").put("tag", "mixed-in").put("listen", "127.0.0.1").put("listen_port", mixedPort)
                .apply { singboxUsers(settings)?.let { put("users", it) } })

        val outbounds = JSONArray()
            .put(buildSingboxOutbound(server).put("tag", "proxy"))
            .put(JSONObject().put("type", "direct").put("tag", "direct"))

        val rules = JSONArray().apply {
            put(JSONObject().put("action", "sniff"))
            put(JSONObject().put("protocol", "dns").put("action", "hijack-dns"))
            put(JSONObject().put("port", 53).put("action", "hijack-dns"))
            put(JSONObject().put("ip_version", 6).put("action", "reject"))
            put(JSONObject().put("ip_is_private", true).put("outbound", "direct"))
            // WebRTC / STUN always through the client, before any bypass rule
            put(JSONObject().put("network", "udp").put("port", JSONArray().put(3478).put(5349)).put("port_range", JSONArray().put("19302:19309")).put("outbound", "proxy"))
            // QUIC → reject so apps fall back to TCP right away (TCP over the proxy is faster and reliable)
            put(JSONObject().put("network", "udp").put("port", 443).put("action", "reject"))
            if (bypassIran) put(JSONObject().put("network", "tcp").put("domain_suffix", iranSuffixes).put("outbound", "direct"))
        }

        val dnsRules = JSONArray().apply {
            if (serverHost.isNotEmpty() && !isIp) put(JSONObject().put("domain", JSONArray().put(serverHost)).put("server", "dns-direct"))
            if (bypassIran) put(JSONObject().put("domain_suffix", iranSuffixes).put("server", "dns-direct"))
        }

        return JSONObject().apply {
            put("log", JSONObject().put("level", "warn").put("timestamp", false))
            put("dns", JSONObject().apply {
                put("servers", JSONArray()
                    // DoH on 443 through the tunnel (works on servers that only forward web ports)
                    .put(JSONObject().put("tag", "dns-remote").put("type", "https").put("server", "1.1.1.1").put("server_port", 443).put("path", "/dns-query").put("detour", "proxy"))
                    .put(JSONObject().put("tag", "dns-direct").put("type", "local")))
                put("rules", dnsRules)
                put("final", "dns-remote")
                put("strategy", "ipv4_only")
            })
            put("inbounds", inbounds)
            put("outbounds", outbounds)
            put("route", JSONObject().apply {
                put("rules", rules)
                put("final", "proxy")
                put("default_domain_resolver", "dns-direct")
            })
        }
    }

    /** WireGuard as an Xray outbound (userspace, no kernel module / root needed). */
    private fun buildXrayWireguard(s: JSONObject): JSONObject {
        val host = s.optString("server")
        val endpoint = if (host.contains(':')) "[$host]:${s.optInt("serverPort", 51820)}" else "$host:${s.optInt("serverPort", 51820)}"
        val peer = JSONObject().apply {
            put("publicKey", s.optString("wgPublicKey"))
            s.optString("wgPreSharedKey").takeIf { it.isNotEmpty() }?.let { put("preSharedKey", it) }
            put("endpoint", endpoint)
            s.optInt("wgKeepalive", 0).takeIf { it > 0 }?.let { put("keepAlive", it) }
            put("allowedIPs", JSONArray().put("0.0.0.0/0").put("::/0"))
        }
        return JSONObject().apply {
            put("tag", "proxy")
            put("protocol", "wireguard")
            put("settings", JSONObject().apply {
                put("secretKey", s.optString("wgPrivateKey"))
                put("address", s.optJSONArray("wgAddresses") ?: JSONArray())
                put("peers", JSONArray().put(peer))
                put("mtu", s.optInt("wgMtu", 0).takeIf { it in 576..9000 } ?: 1280)
                s.optJSONArray("wgReserved")?.takeIf { it.length() == 3 }?.let { put("reserved", it) }
                put("domainStrategy", "ForceIPv4")
                put("noKernelTun", true)
            })
        }
    }

    /**
     * Xray-core config for Android libxray + local SOCKS5/mixed tunnel (supports pcs, xhttp, mlkem).
     */
    fun buildXrayConfig(server: JSONObject, settings: JSONObject): JSONObject {
        val mixedPort = settings.optInt("mixedPort", 20808)
        val socksPort = mixedPort - 1
        val statsPort = settings.optInt("clashApiPort", 20809) + 1
        val bypassIran = settings.optBoolean("bypassIran", true)

        val inbounds = JSONArray().apply {
            put(JSONObject().apply {
                put("tag", "socks-in")
                put("port", socksPort)
                put("listen", "127.0.0.1")
                put("protocol", "socks")
                put("sniffing", JSONObject().apply {
                    put("enabled", true)
                    put("destOverride", JSONArray().put("http").put("tls").put("quic"))
                    put("routeOnly", true)
                })
                put("settings", xrayInboundSettings(settings))
            })
            put(JSONObject().apply {
                put("tag", "mixed-in")
                put("port", mixedPort)
                put("listen", "127.0.0.1")
                put("protocol", "mixed")
                put("sniffing", JSONObject().apply {
                    put("enabled", true)
                    put("destOverride", JSONArray().put("http").put("tls").put("quic"))
                    put("routeOnly", true)
                })
                put("settings", xrayInboundSettings(settings))
            })
            put(JSONObject().apply {
                put("tag", "api-in")
                put("port", statsPort)
                put("listen", "127.0.0.1")
                put("protocol", "dokodemo-door")
                put("settings", JSONObject().put("address", "127.0.0.1"))
            })
        }

        val outbounds = JSONArray().apply {
            put(buildXrayOutbound(server))
            put(JSONObject().apply {
                put("tag", "direct")
                put("protocol", "freedom")
            })
            put(JSONObject().apply {
                put("tag", "block")
                put("protocol", "blackhole")
            })
            put(JSONObject().apply {
                put("tag", "dns-out")
                put("protocol", "dns")
            })
        }

        val rules = JSONArray().apply {
            put(JSONObject().apply {
                put("type", "field")
                put("inboundTag", JSONArray().put("api-in"))
                put("outboundTag", "api")
            })
            // DNS leak protection: Xray's own resolver (apps' DNS answered by dns-out) always asks through the
            // tunnel. Without this its tcp://1.1.1.1 queries could go out "direct" and expose every looked-up name
            // to the ISP. The Client server's own hostname uses the "localhost" server below (system resolver).
            put(JSONObject().apply {
                put("type", "field")
                put("inboundTag", JSONArray().put("dns-internal"))
                put("outboundTag", "proxy")
            })
            put(JSONObject().apply {
                put("type", "field")
                put("port", 53)
                put("outboundTag", "dns-out")
            })
            put(JSONObject().apply {
                put("type", "field")
                put("port", 443)
                put("network", "udp")
                put("outboundTag", "block")
            })
            // Leak protection: IPv6 destinations are refused (apps fall back to IPv4 through the tunnel) so no
            // IPv6 WebRTC candidate or IPv6 route can expose the real address.
            put(JSONObject().apply {
                put("type", "field")
                put("ip", JSONArray().put("::/0"))
                put("outboundTag", "block")
            })
            // WebRTC / STUN always through the client, before the private / Iran bypass rules
            put(JSONObject().apply {
                put("type", "field")
                put("network", "udp")
                put("port", "3478,5349,19302-19309")
                put("outboundTag", "proxy")
            })
            put(JSONObject().apply {
                put("type", "field")
                put("ip", JSONArray().put("geoip:private"))
                put("outboundTag", "direct")
            })
            if (bypassIran) {
                put(JSONObject().apply {
                    put("type", "field")
                    put("domain", JSONArray().apply {
                        put("domain:ir")
                        put("regexp:.*\\.ir$")
                        IRAN_DOMAINS.forEach { put("domain:$it") }
                    })
                    put("outboundTag", "direct")
                })
            }
            put(JSONObject().apply {
                put("type", "field")
                put("network", "tcp,udp")
                put("outboundTag", "proxy")
            })
        }

        // SSH: Xray never dials the SSH server itself (SshTunnel does), so no system lookup is needed for it
        val serverHost = if (server.optString("protocol") == "ssh") "" else server.optString("server", "").trim()
        val dnsServers = JSONArray().apply {
            if (serverHost.isNotEmpty() && !Regex("^\\d{1,3}(\\.\\d{1,3}){3}$").matches(serverHost) && !serverHost.contains(':')) {
                put(JSONObject().apply {
                    put("address", "localhost")
                    put("domains", JSONArray().put("full:$serverHost"))
                    put("skipFallback", true)
                })
            }
            // DNS-over-HTTPS (port 443) first: many SSH / proxy servers only forward web ports, and plain TCP 53
            // through them fails silently → "connected but nothing opens". TCP 53 stays as a fallback.
            put("https://1.1.1.1/dns-query")
            put("https://8.8.8.8/dns-query")
            put("tcp://1.1.1.1")
            put("tcp://8.8.8.8")
        }

        return JSONObject().apply {
            put("log", JSONObject().put("loglevel", "warning"))
            put("stats", JSONObject())
            put("api", JSONObject().apply {
                put("tag", "api")
                put("services", JSONArray().put("StatsService"))
            })
            put("policy", JSONObject().apply {
                put("system", JSONObject().apply {
                    put("statsInboundUplink", true)
                    put("statsInboundDownlink", true)
                })
            })
            put("dns", JSONObject().apply {
                put("tag", "dns-internal")
                put("queryStrategy", "UseIPv4")
                put("servers", dnsServers)
            })
            put("inbounds", inbounds)
            put("outbounds", outbounds)
            put("routing", JSONObject().apply {
                put("domainStrategy", "AsIs")
                put("rules", rules)
            })
        }
    }

    private fun buildXrayOutbound(s: JSONObject): JSONObject {
        val proto = s.optString("protocol", "vless").lowercase()
        when (proto) {
            // SSH Direct: the local SOCKS5 server of SshTunnel (TCP over SSH channels, UDP over UDPGW)
            "ssh" -> return JSONObject().apply {
                put("tag", "proxy")
                put("protocol", "socks")
                put("settings", JSONObject().put("servers", JSONArray().put(JSONObject().apply {
                    put("address", "127.0.0.1")
                    put("port", s.optInt("localSocksPort"))
                    val u = s.optString("localSocksUser", "")
                    val p = s.optString("localSocksPass", "")
                    if (u.isNotEmpty() && p.isNotEmpty()) {
                        put("users", JSONArray().put(JSONObject().put("user", u).put("pass", p)))
                    }
                })))
            }
            "wireguard" -> return buildXrayWireguard(s)
        }
        val server = s.optString("server", "")
        val port = s.optInt("serverPort", 443)
        val security = s.optString("security", "none").lowercase()
        val transportType = s.optString("transportType", "tcp").lowercase()
        val isXhttp = transportType == "xhttp" || transportType == "splithttp"

        val streamSettings = JSONObject().apply {
            put("network", when {
                isXhttp -> "xhttp"
                transportType == "httpupgrade" -> "httpupgrade"
                else -> transportType
            })
            put("security", when (security) {
                "reality" -> "reality"
                "tls" -> "tls"
                else -> "none"
            })
        }

        if (security == "reality") {
            streamSettings.put("realitySettings", JSONObject().apply {
                put("serverName", s.optString("sni", "").ifEmpty { server })
                put("fingerprint", s.optString("fp", "").ifEmpty { "chrome" })
                put("show", false)
                put("publicKey", s.optString("pbk", ""))
                put("shortId", s.optString("sid", ""))
                put("spiderX", "")
            })
        } else if (security == "tls") {
            val pcs = s.optString("pcs", "").trim()
            val tlsSettings = JSONObject().apply {
                put("serverName", s.optString("sni", "").ifEmpty { server })
                put("allowInsecure", if (pcs.isNotEmpty()) false else s.optBoolean("allowInsecure", false))
                if (pcs.isNotEmpty()) {
                    put("pinnedPeerCertSha256", pcs)
                }
                val fp = s.optString("fp", "")
                if (fp.isNotEmpty()) put("fingerprint", fp)
                val alpn = s.optString("alpn", "")
                if (alpn.isNotEmpty()) {
                    put("alpn", JSONArray(alpn.split(",").map { it.trim() }.filter { it.isNotEmpty() }))
                }
            }
            streamSettings.put("tlsSettings", tlsSettings)
        }

        when {
            transportType == "ws" -> {
                val headers = JSONObject()
                val wsHost = s.optString("wsHost", "")
                if (wsHost.isNotEmpty()) headers.put("Host", wsHost)
                streamSettings.put("wsSettings", JSONObject().apply {
                    put("path", s.optString("wsPath", "/").ifEmpty { "/" })
                    put("headers", headers)
                })
            }
            transportType == "grpc" -> {
                streamSettings.put("grpcSettings", JSONObject().apply {
                    put("serviceName", s.optString("grpcServiceName", ""))
                    put("multiMode", true)
                })
            }
            isXhttp -> {
                streamSettings.put("xhttpSettings", JSONObject().apply {
                    put("path", s.optString("xhttpPath", s.optString("wsPath", "/")).ifEmpty { "/" })
                    put("host", s.optString("xhttpHost", s.optString("wsHost", "")))
                    put("mode", s.optString("xhttpMode", "auto").ifEmpty { "auto" })
                })
            }
            transportType == "httpupgrade" -> {
                streamSettings.put("httpupgradeSettings", JSONObject().apply {
                    put("path", s.optString("wsPath", "/").ifEmpty { "/" })
                    put("host", s.optString("wsHost", ""))
                })
            }
            transportType == "tcp" && s.optString("headerType", "") == "http" -> {
                val reqHeaders = JSONObject()
                val wsHost = s.optString("wsHost", "")
                if (wsHost.isNotEmpty()) reqHeaders.put("Host", JSONArray().put(wsHost))
                streamSettings.put("tcpSettings", JSONObject().apply {
                    put("header", JSONObject().apply {
                        put("type", "http")
                        put("request", JSONObject().apply {
                            put("version", "1.1")
                            put("method", "GET")
                            put("path", JSONArray().put(s.optString("wsPath", "/").ifEmpty { "/" }))
                            put("headers", reqHeaders)
                        })
                    })
                })
            }
        }

        return when (proto) {
            "vmess" -> JSONObject().apply {
                put("tag", "proxy")
                put("protocol", "vmess")
                put("settings", JSONObject().put("vnext", JSONArray().put(JSONObject().apply {
                    put("address", server)
                    put("port", port)
                    put("users", JSONArray().put(JSONObject().apply {
                        put("id", s.optString("uuid", ""))
                        put("alterId", s.optInt("alterId", 0))
                        put("security", "auto")
                    }))
                })))
                put("streamSettings", streamSettings)
            }
            "trojan" -> JSONObject().apply {
                put("tag", "proxy")
                put("protocol", "trojan")
                put("settings", JSONObject().put("servers", JSONArray().put(JSONObject().apply {
                    put("address", server)
                    put("port", port)
                    put("password", s.optString("password", s.optString("uuid", "")))
                })))
                put("streamSettings", streamSettings)
            }
            "shadowsocks" -> JSONObject().apply {
                put("tag", "proxy")
                put("protocol", "shadowsocks")
                put("settings", JSONObject().put("servers", JSONArray().put(JSONObject().apply {
                    put("address", server)
                    put("port", port)
                    put("method", s.optString("ssMethod", "aes-256-gcm"))
                    put("password", s.optString("password", ""))
                })))
            }
            else -> {
                val rawEnc = s.optString("encryption", "").trim()
                val encryption = if (rawEnc.lowercase().startsWith("mlkem")) {
                    val parts = rawEnc.split(".")
                    if (parts.size >= 2 && parts.last().length >= 32) rawEnc else "none"
                } else "none"

                val user = JSONObject().apply {
                    put("id", s.optString("uuid", ""))
                    put("encryption", encryption)
                    val flow = s.optString("flow", "")
                    if (flow.isNotEmpty()) put("flow", flow)
                }
                JSONObject().apply {
                    put("tag", "proxy")
                    put("protocol", "vless")
                    put("settings", JSONObject().put("vnext", JSONArray().put(JSONObject().apply {
                        put("address", server)
                        put("port", port)
                        put("users", JSONArray().put(user))
                    })))
                    put("streamSettings", streamSettings)
                }
            }
        }
    }
}
