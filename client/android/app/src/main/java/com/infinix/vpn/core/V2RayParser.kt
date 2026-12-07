package com.infinix.vpn.core

import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import java.net.URLDecoder
import java.nio.charset.StandardCharsets
import java.util.UUID

object V2RayParser {

    fun parseBatch(rawContent: String, groupName: String = "Custom"): JSONArray {
        val result = JSONArray()
        if (rawContent.isBlank()) return result

        var text = rawContent.trim()
        val hasScheme = text.contains("vless://") ||
            text.contains("vmess://") ||
            text.contains("trojan://") ||
            text.contains("ss://") ||
            text.contains("hy2://") ||
            text.contains("hysteria2://")

        if (!hasScheme) {
            val decoded = safeBase64Decode(text)
            if (decoded.contains("://")) {
                text = decoded
            }
        }

        val lines = text.split(Regex("[\\r\\n]+"))
        for (line in lines) {
            val trimmed = line.trim()
            if (trimmed.isEmpty()) continue
            val parsed = parseLink(trimmed, groupName)
            if (parsed != null) {
                result.put(parsed)
            }
        }
        return result
    }

    fun parseLink(link: String, groupName: String = "Custom"): JSONObject? {
        val trimmed = link.trim()
        return when {
            trimmed.startsWith("vless://") -> parseVless(trimmed, groupName)
            trimmed.startsWith("vmess://") -> parseVmess(trimmed, groupName)
            trimmed.startsWith("trojan://") -> parseTrojan(trimmed, groupName)
            trimmed.startsWith("ss://") -> parseShadowsocks(trimmed, groupName)
            trimmed.startsWith("hy2://") || trimmed.startsWith("hysteria2://") -> parseHysteria2(trimmed, groupName)
            else -> null
        }
    }

    private fun parseVless(link: String, groupName: String): JSONObject? {
        return try {
            var rest = link.substring("vless://".length)
            var remark = ""
            val hashIdx = rest.indexOf('#')
            if (hashIdx >= 0) {
                remark = safeDecode(rest.substring(hashIdx + 1).trim())
                rest = rest.substring(0, hashIdx)
            }
            var queryStr = ""
            val qIdx = rest.indexOf('?')
            if (qIdx >= 0) {
                queryStr = rest.substring(qIdx + 1)
                rest = rest.substring(0, qIdx)
            }
            val atIdx = rest.indexOf('@')
            if (atIdx < 0) return null
            val uuid = rest.substring(0, atIdx).trim()
            val (server, port) = splitHostPort(rest.substring(atIdx + 1).trim(), 443)
            if (server.isEmpty()) return null

            val q = parseQuery(queryStr)
            val pathVal = q["path"]?.let { safeDecode(it) } ?: ""
            val hostVal = q["host"] ?: ""

            JSONObject().apply {
                put("id", shortId())
                put("tag", remark.ifEmpty { "VLESS-$server" })
                put("protocol", "vless")
                put("server", server)
                put("serverPort", port)
                put("uuid", uuid)
                put("security", (q["security"] ?: "none").lowercase())
                put("headerType", (q["headerType"] ?: q["headertype"] ?: "").lowercase())
                put("encryption", q["encryption"] ?: "")
                put("sni", (q["sni"] ?: q["peer"] ?: "").ifEmpty { server })
                put("pbk", q["pbk"] ?: "")
                put("sid", q["sid"] ?: "")
                put("fp", (q["fp"] ?: "").ifEmpty { "chrome" })
                put("allowInsecure", q["allowInsecure"] == "1" || q["allowInsecure"] == "true" || q["insecure"] == "1")
                put("pcs", (q["pcs"] ?: "").trim())
                put("flow", q["flow"] ?: "")
                put("transportType", (q["type"] ?: "tcp").lowercase())
                put("wsPath", pathVal)
                put("wsHost", hostVal)
                put("xhttpPath", pathVal.ifEmpty { "/" })
                put("xhttpHost", hostVal)
                put("xhttpMode", q["mode"] ?: "auto")
                put("alpn", q["alpn"]?.let { safeDecode(it) } ?: "")
                put("grpcServiceName", q["serviceName"] ?: "")
                put("latency", 0)
                put("latencyText", "-")
                put("latencyColor", "#64748b")
                put("group", groupName)
                put("originalLink", link)
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun parseVmess(link: String, groupName: String): JSONObject? {
        return try {
            val b64 = link.substring("vmess://".length).trim()
            val decoded = safeBase64Decode(b64)
            if (decoded.isEmpty()) return null
            val json = JSONObject(decoded)
            val server = json.optString("add", "")
            if (server.isEmpty()) return null
            val port = json.optInt("port", 0).takeIf { it in 1..65535 }
                ?: json.optString("port", "443").toIntOrNull()
                ?: 443
            val tls = json.optString("tls", "").lowercase()

            JSONObject().apply {
                put("id", shortId())
                put("tag", json.optString("ps", "").ifEmpty { "VMess-$server" })
                put("protocol", "vmess")
                put("server", server)
                put("serverPort", port)
                put("uuid", json.optString("id", ""))
                put("alterId", json.optInt("aid", 0))
                put("security", if (tls == "tls" || tls == "true") "tls" else "none")
                put("sni", json.optString("sni", "").ifEmpty { json.optString("host", "").ifEmpty { server } })
                put("fp", json.optString("fp", "").ifEmpty { "chrome" })
                put(
                    "allowInsecure",
                    json.optBoolean("allowInsecure", false) ||
                        json.optString("allowInsecure", "") == "1" ||
                        json.optString("allowInsecure", "") == "true" ||
                        json.optBoolean("skip-cert-verify", false)
                )
                put("pcs", json.optString("pcs", "").trim())
                put("transportType", json.optString("net", "tcp").lowercase())
                put("wsPath", json.optString("path", "/"))
                put("wsHost", json.optString("host", ""))
                put("xhttpPath", json.optString("path", "/"))
                put("xhttpHost", json.optString("host", ""))
                put("xhttpMode", json.optString("mode", "auto"))
                put("alpn", json.optString("alpn", ""))
                put("latency", 0)
                put("latencyText", "-")
                put("latencyColor", "#64748b")
                put("group", groupName)
                put("originalLink", link)
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun parseTrojan(link: String, groupName: String): JSONObject? {
        return try {
            var rest = link.substring("trojan://".length)
            var remark = ""
            val hashIdx = rest.indexOf('#')
            if (hashIdx >= 0) {
                remark = safeDecode(rest.substring(hashIdx + 1).trim())
                rest = rest.substring(0, hashIdx)
            }
            var queryStr = ""
            val qIdx = rest.indexOf('?')
            if (qIdx >= 0) {
                queryStr = rest.substring(qIdx + 1)
                rest = rest.substring(0, qIdx)
            }
            val atIdx = rest.indexOf('@')
            if (atIdx < 0) return null
            val password = rest.substring(0, atIdx).trim()
            val (server, port) = splitHostPort(rest.substring(atIdx + 1).trim(), 443)
            if (server.isEmpty()) return null

            val q = parseQuery(queryStr)
            val pathVal = q["path"]?.let { safeDecode(it) } ?: ""
            val hostVal = q["host"] ?: ""

            JSONObject().apply {
                put("id", shortId())
                put("tag", remark.ifEmpty { "Trojan-$server" })
                put("protocol", "trojan")
                put("server", server)
                put("serverPort", port)
                put("password", password)
                put("security", "tls")
                put("sni", (q["sni"] ?: q["peer"] ?: "").ifEmpty { server })
                put("fp", (q["fp"] ?: "").ifEmpty { "chrome" })
                put("allowInsecure", q["allowInsecure"] == "1" || q["allowInsecure"] == "true" || q["insecure"] == "1")
                put("pcs", (q["pcs"] ?: "").trim())
                put("transportType", (q["type"] ?: "tcp").lowercase())
                put("wsPath", pathVal)
                put("wsHost", hostVal)
                put("xhttpPath", pathVal.ifEmpty { "/" })
                put("xhttpHost", hostVal)
                put("xhttpMode", q["mode"] ?: "auto")
                put("alpn", q["alpn"]?.let { safeDecode(it) } ?: "")
                put("latency", 0)
                put("latencyText", "-")
                put("latencyColor", "#64748b")
                put("group", groupName)
                put("originalLink", link)
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun parseHysteria2(link: String, groupName: String): JSONObject? {
        return try {
            val schemeLen = if (link.startsWith("hy2://")) "hy2://".length else "hysteria2://".length
            var rest = link.substring(schemeLen)
            var remark = ""
            val hashIdx = rest.indexOf('#')
            if (hashIdx >= 0) {
                remark = safeDecode(rest.substring(hashIdx + 1).trim())
                rest = rest.substring(0, hashIdx)
            }
            var queryStr = ""
            val qIdx = rest.indexOf('?')
            if (qIdx >= 0) {
                queryStr = rest.substring(qIdx + 1)
                rest = rest.substring(0, qIdx)
            }
            val atIdx = rest.indexOf('@')
            if (atIdx < 0) return null
            val password = safeDecode(rest.substring(0, atIdx).trim())
            val (server, port) = splitHostPort(rest.substring(atIdx + 1).trim(), 443)
            if (server.isEmpty()) return null

            val q = parseQuery(queryStr)
            JSONObject().apply {
                put("id", shortId())
                put("tag", remark.ifEmpty { "Hysteria2-$server" })
                put("protocol", "hysteria2")
                put("server", server)
                put("serverPort", port)
                put("password", password)
                put("sni", (q["sni"] ?: "").ifEmpty { server })
                put("allowInsecure", q["insecure"] == "1" || q["insecure"] == "true" || q["allowInsecure"] == "1")
                put("obfsType", q["obfs"] ?: "")
                put("obfsPassword", q["obfs-password"] ?: "")
                put("alpn", q["alpn"]?.let { safeDecode(it) } ?: "")
                put("latency", 0)
                put("latencyText", "-")
                put("latencyColor", "#64748b")
                put("group", groupName)
                put("originalLink", link)
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun parseShadowsocks(link: String, groupName: String): JSONObject? {
        return try {
            var rest = link.substring("ss://".length)
            var remark = ""
            val hashIdx = rest.indexOf('#')
            if (hashIdx >= 0) {
                remark = safeDecode(rest.substring(hashIdx + 1).trim())
                rest = rest.substring(0, hashIdx)
            }
            var method = "aes-256-gcm"
            var password = ""
            var server = ""
            var port = 8388

            val atIdx = rest.indexOf('@')
            if (atIdx >= 0) {
                var userInfo = rest.substring(0, atIdx)
                val hostPort = rest.substring(atIdx + 1)
                if (!userInfo.contains(':')) {
                    userInfo = safeBase64Decode(userInfo)
                }
                val colon = userInfo.indexOf(':')
                if (colon > 0) {
                    method = userInfo.substring(0, colon)
                    password = userInfo.substring(colon + 1)
                }
                val (s, p) = splitHostPort(hostPort, 8388)
                server = s
                port = p
            } else {
                val decoded = safeBase64Decode(rest)
                if (decoded.contains('@')) {
                    val parts = decoded.split('@', limit = 2)
                    val user = parts[0].split(':', limit = 2)
                    if (user.size == 2) {
                        method = user[0]
                        password = user[1]
                    }
                    val (s, p) = splitHostPort(parts[1], 8388)
                    server = s
                    port = p
                }
            }
            if (server.isEmpty()) return null

            JSONObject().apply {
                put("id", shortId())
                put("tag", remark.ifEmpty { "SS-$server" })
                put("protocol", "shadowsocks")
                put("server", server)
                put("serverPort", port)
                put("ssMethod", method)
                put("password", password)
                put("security", "none")
                put("latency", 0)
                put("latencyText", "-")
                put("latencyColor", "#64748b")
                put("group", groupName)
                put("originalLink", link)
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun splitHostPort(hostPort: String, defaultPort: Int): Pair<String, Int> {
        val clean = hostPort.trim().substringBefore('/')
        if (clean.startsWith('[')) {
            val endBracket = clean.indexOf(']')
            if (endBracket > 0) {
                val host = clean.substring(1, endBracket)
                val portPart = clean.substring(endBracket + 1)
                val port = if (portPart.startsWith(':')) {
                    portPart.substring(1).toIntOrNull()?.takeIf { it in 1..65535 } ?: defaultPort
                } else defaultPort
                return host to port
            }
        }
        val colonIdx = clean.lastIndexOf(':')
        if (colonIdx > 0) {
            val host = clean.substring(0, colonIdx).replace("[", "").replace("]", "")
            val port = clean.substring(colonIdx + 1).toIntOrNull()?.takeIf { it in 1..65535 } ?: defaultPort
            return host to port
        }
        return clean to defaultPort
    }

    private fun parseQuery(query: String): Map<String, String> {
        if (query.isEmpty()) return emptyMap()
        val map = LinkedHashMap<String, String>()
        for (pair in query.split('&')) {
            val idx = pair.indexOf('=')
            if (idx > 0) {
                val k = safeDecode(pair.substring(0, idx))
                val v = pair.substring(idx + 1)
                map[k] = v
            }
        }
        return map
    }

    private fun safeBase64Decode(str: String): String {
        return try {
            var s = str.replace(Regex("\\s+"), "").replace('-', '+').replace('_', '/')
            while (s.length % 4 != 0) s += "="
            String(Base64.decode(s, Base64.DEFAULT), StandardCharsets.UTF_8)
        } catch (_: Exception) {
            ""
        }
    }

    private fun safeDecode(str: String): String {
        return try {
            URLDecoder.decode(str, "UTF-8")
        } catch (_: Exception) {
            str
        }
    }

    private fun shortId(): String = UUID.randomUUID().toString().replace("-", "").substring(0, 8)
}
