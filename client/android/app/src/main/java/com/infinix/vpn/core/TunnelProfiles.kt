package com.infinix.vpn.core

import org.json.JSONArray
import org.json.JSONObject
import java.net.URLDecoder
import java.security.SecureRandom

/**
 * SSH Direct + WireGuard profiles (Kotlin port of desktop src/Services/tunnelProfiles.js).
 * Parsing of share links / .conf files, validation, and the public (secret-free) objects sent to the WebView.
 * Secrets (SSH password, WireGuard private / pre-shared key) live only in SecureStorage's tunnel secret file.
 */
object TunnelProfiles {
    const val MAX_TEXT = 256 * 1024
    private val HOST_RE = Regex("^[A-Za-z0-9.\\-_:\\[\\]]{1,255}$")
    private val WG_KEY_RE = Regex("^[A-Za-z0-9+/]{42,43}=?$")
    private val IPV4_RE = Regex("^\\d{1,3}(\\.\\d{1,3}){3}$")

    class ProfileError(msg: String) : IllegalArgumentException(msg)

    data class SshDraft(
        val name: String,
        val host: String,
        val port: String,
        val username: String,
        val password: String,
        val udpgwPort: String
    )

    data class WgConfig(
        var name: String,
        val privateKey: String,
        val addresses: List<String>,
        var mtu: Int,
        val dns: List<String>,
        val host: String,
        val port: Int,
        val publicKey: String,
        val preSharedKey: String,
        val keepalive: Int,
        val reserved: List<Int>?
    )

    // ---------- helpers ----------
    fun newId(prefix: String): String {
        val b = ByteArray(6)
        SecureRandom().nextBytes(b)
        return prefix + b.joinToString("") { "%02x".format(it) }
    }

    fun cleanName(name: String?, fallback: String): String {
        val n = (name ?: "").replace(Regex("[\\x00-\\x1f]"), "").trim().take(80)
        return n.ifEmpty { fallback }
    }

    private fun safeDecode(s: String): String = try {
        URLDecoder.decode(s.replace("+", "%2B"), "UTF-8")
    } catch (_: Exception) {
        s
    }

    fun toPort(v: Any?, def: Int): Int {
        val p = v?.toString()?.trim()?.toIntOrNull() ?: return def
        return if (p in 1..65535) p else def
    }

    /** "host:port" / "[v6]:port" */
    private fun splitHostPort(hp: String, defPort: Int): Pair<String, Int> {
        val s = hp.trim()
        if (s.startsWith("[")) {
            val end = s.indexOf(']')
            val host = s.substring(1, if (end > 0) end else s.length)
            val rest = if (end > 0) s.substring(end + 1) else ""
            val port = if (rest.startsWith(":")) toPort(rest.substring(1), defPort) else defPort
            return host.trim() to port
        }
        val i = s.lastIndexOf(':')
        if (i > 0 && s.indexOf(':') == i) return s.substring(0, i).trim() to toPort(s.substring(i + 1), defPort)
        return s to defPort
    }

    fun validHost(h: String): Boolean = HOST_RE.matches(h)

    private fun isIp(s: String): Boolean =
        IPV4_RE.matches(s) || (s.contains(':') && Regex("^[0-9A-Fa-f:.]+$").matches(s))

    private fun parseQuery(q: String): Map<String, String> {
        val out = LinkedHashMap<String, String>()
        if (q.isEmpty()) return out
        for (part in q.split('&')) {
            if (part.isEmpty()) continue
            val eq = part.indexOf('=')
            val k = safeDecode(if (eq >= 0) part.substring(0, eq) else part)
            val v = safeDecode(if (eq >= 0) part.substring(eq + 1) else "")
            if (k !in out) out[k] = v
        }
        return out
    }

    // ---------- SSH ----------
    data class SshValid(val host: String, val port: Int, val udpgwPort: Int, val username: String)

    fun validateSsh(host0: String, port0: Any?, udpgw0: Any?, user0: String): SshValid {
        val host = host0.trim()
        if (!validHost(host)) throw ProfileError(Msg.t("sshHostInvalid"))
        val port = toPort(port0, 0)
        if (port == 0) throw ProfileError(Msg.t("sshPortInvalid"))
        var udpgwPort = 0
        val u = udpgw0?.toString()?.trim().orEmpty()
        if (u.isNotEmpty() && u != "null" && u != "0") {
            udpgwPort = toPort(u, 0)
            if (udpgwPort == 0) throw ProfileError(Msg.t("udpgwPortInvalid"))
        }
        val username = user0.trim()
        if (username.isEmpty() || username.length > 128 || Regex("[\\x00-\\x1f\\s]").containsMatchIn(username)) {
            throw ProfileError(Msg.t("sshUserInvalid"))
        }
        return SshValid(host, port, udpgwPort, username)
    }

    /**
     * SSH share formats:
     *   ssh://user:pass@host:port?udpgw=7300#name
     *   host:port@user:pass            (HTTP Custom / Injector style)
     *   host:port:user:pass
     */
    fun parseSshText(text: String): SshDraft? {
        val raw = text.trim()
        if (raw.isEmpty() || raw.length > 4096) return null
        if (raw.startsWith("ssh://", ignoreCase = true)) {
            var rest = raw.substring(6)
            var name = ""
            val hash = rest.indexOf('#')
            if (hash >= 0) {
                name = safeDecode(rest.substring(hash + 1))
                rest = rest.substring(0, hash)
            }
            var query = ""
            val q = rest.indexOf('?')
            if (q >= 0) {
                query = rest.substring(q + 1)
                rest = rest.substring(0, q)
            }
            rest = rest.trimEnd('/')
            val at = rest.lastIndexOf('@')
            if (at < 0) return null
            val cred = rest.substring(0, at)
            val c = cred.indexOf(':')
            val username = safeDecode(if (c >= 0) cred.substring(0, c) else cred)
            val password = if (c >= 0) safeDecode(cred.substring(c + 1)) else ""
            val (host, port) = splitHostPort(rest.substring(at + 1), 22)
            val p = parseQuery(query)
            val udpgw = p["udpgw"] ?: p["udpgw_port"] ?: p["udpgwPort"] ?: p["badvpn"] ?: ""
            return SshDraft(name, host, port.toString(), username, password, udpgw)
        }
        Regex("^([^\\s@]+?):(\\d{1,5})@([^\\s:]+):(.+)$").find(raw)?.let { m ->
            return SshDraft("", m.groupValues[1].trim('[', ']'), m.groupValues[2], m.groupValues[3], m.groupValues[4], "")
        }
        Regex("^([A-Za-z0-9.\\-_]+):(\\d{1,5}):([^\\s:]+):(.+)$").find(raw)?.let { m ->
            return SshDraft("", m.groupValues[1], m.groupValues[2], m.groupValues[3], m.groupValues[4], "")
        }
        return null
    }

    fun publicSsh(p: JSONObject): JSONObject = JSONObject().apply {
        put("id", p.optString("id"))
        put("kind", "ssh")
        put("name", p.optString("name"))
        put("host", p.optString("host"))
        put("port", p.optInt("port"))
        put("udpgwPort", p.optInt("udpgwPort", 0))
        put("username", p.optString("username"))
        put("hasPassword", p.optBoolean("hasPassword", false))
        put("createdAt", p.optLong("createdAt"))
    }

    // ---------- WireGuard ----------
    private fun normAddress(a: String): String {
        val s = a.trim()
        if (s.isEmpty()) return ""
        if (s.contains('/')) return s
        return if (s.contains(':')) "$s/128" else "$s/32"
    }

    private fun parseReserved(v: String?): List<Int>? {
        if (v.isNullOrBlank()) return null
        val parts = v.split(Regex("[,\\s]+")).filter { it.isNotEmpty() }.map { it.toIntOrNull() ?: -1 }
        return if (parts.size == 3 && parts.all { it in 0..255 }) parts else null
    }

    /** WireGuard .conf ([Interface] / [Peer]) → profile fields. Only the first peer is used. */
    fun parseWgConf(text: String): WgConfig? {
        if (!Regex("\\[Interface]", RegexOption.IGNORE_CASE).containsMatchIn(text) ||
            !Regex("PrivateKey\\s*=", RegexOption.IGNORE_CASE).containsMatchIn(text)
        ) return null
        val iface = HashMap<String, String>()
        val peers = mutableListOf<HashMap<String, String>>()
        var section = ""
        for (rawLine in text.replace("\r\n", "\n").replace('\r', '\n').split('\n')) {
            val line = rawLine.replace(Regex("[#;].*$"), "").trim()
            if (line.isEmpty()) continue
            val sec = Regex("^\\[(\\w+)]$").find(line)
            if (sec != null) {
                section = sec.groupValues[1].lowercase()
                if (section == "peer") peers.add(HashMap())
                continue
            }
            val eq = line.indexOf('=')
            if (eq < 0) continue
            val key = line.substring(0, eq).trim().lowercase()
            val value = line.substring(eq + 1).trim()
            if (section == "interface") iface[key] = value
            else if (section == "peer" && peers.isNotEmpty()) peers.last()[key] = value
        }
        val peer = peers.firstOrNull() ?: return null
        val endpoint = peer["endpoint"] ?: return null
        val (host, port) = splitHostPort(endpoint, 51820)
        return WgConfig(
            name = "",
            privateKey = iface["privatekey"].orEmpty(),
            addresses = iface["address"].orEmpty().split(',').map { normAddress(it) }.filter { it.isNotEmpty() },
            mtu = iface["mtu"]?.toIntOrNull() ?: 0,
            dns = iface["dns"].orEmpty().split(',').map { it.trim() }.filter { isIp(it) },
            host = host,
            port = port,
            publicKey = peer["publickey"].orEmpty(),
            preSharedKey = peer["presharedkey"].orEmpty(),
            keepalive = peer["persistentkeepalive"]?.toIntOrNull() ?: 0,
            reserved = parseReserved(peer["reserved"] ?: iface["reserved"])
        )
    }

    /** wireguard://PRIVATEKEY@host:port?publickey=..&address=..&mtu=..&reserved=1,2,3&presharedkey=..#name */
    fun parseWgUri(text: String): WgConfig? {
        val raw = text.trim()
        val m = Regex("^(wireguard|wg)://", RegexOption.IGNORE_CASE).find(raw) ?: return null
        var rest = raw.substring(m.value.length)
        var name = ""
        val hash = rest.indexOf('#')
        if (hash >= 0) {
            name = safeDecode(rest.substring(hash + 1))
            rest = rest.substring(0, hash)
        }
        var query = ""
        val q = rest.indexOf('?')
        if (q >= 0) {
            query = rest.substring(q + 1)
            rest = rest.substring(0, q)
        }
        rest = rest.trimEnd('/')
        val at = rest.lastIndexOf('@')
        if (at < 0) return null
        val p = parseQuery(query)
        val (host, port) = splitHostPort(rest.substring(at + 1), 51820)
        return WgConfig(
            name = name,
            privateKey = safeDecode(rest.substring(0, at)),
            addresses = (p["address"] ?: p["ip"] ?: "").split(',').map { normAddress(it) }.filter { it.isNotEmpty() },
            mtu = p["mtu"]?.toIntOrNull() ?: 0,
            dns = emptyList(),
            host = host,
            port = port,
            publicKey = p["publickey"] ?: p["publicKey"] ?: p["peer_public_key"] ?: "",
            preSharedKey = p["presharedkey"] ?: p["preSharedKey"] ?: p["psk"] ?: "",
            keepalive = p["keepalive"]?.toIntOrNull() ?: 0,
            reserved = parseReserved(p["reserved"])
        )
    }

    fun validateWg(w: WgConfig?): WgConfig {
        if (w == null) throw ProfileError(Msg.t("wgInvalid"))
        if (!WG_KEY_RE.matches(w.privateKey)) throw ProfileError(Msg.t("wgPrivateKeyInvalid"))
        if (!WG_KEY_RE.matches(w.publicKey)) throw ProfileError(Msg.t("wgPublicKeyInvalid"))
        if (w.preSharedKey.isNotEmpty() && !WG_KEY_RE.matches(w.preSharedKey)) throw ProfileError(Msg.t("wgPskInvalid"))
        if (!validHost(w.host)) throw ProfileError(Msg.t("wgEndpointInvalid"))
        if (w.addresses.isEmpty()) throw ProfileError(Msg.t("wgNoAddress"))
        if (w.mtu != 0 && (w.mtu < 576 || w.mtu > 9000)) w.mtu = 0
        return w
    }

    fun publicWg(p: JSONObject): JSONObject = JSONObject().apply {
        put("id", p.optString("id"))
        put("kind", "wireguard")
        put("name", p.optString("name"))
        put("host", p.optString("host"))
        put("port", p.optInt("port"))
        put("addresses", p.optJSONArray("addresses") ?: JSONArray())
        put("mtu", p.optInt("mtu", 0))
        put("hasPsk", p.optBoolean("hasPsk", false))
        put("createdAt", p.optLong("createdAt"))
    }

    // ---------- detection (paste, QR, file) ----------
    private fun looksLikeOpenvpn(text: String, fileName: String): Boolean {
        if (fileName.endsWith(".ovpn", ignoreCase = true)) return true
        return Regex("^\\s*remote\\s+\\S+", RegexOption.MULTILINE).containsMatchIn(text) &&
            (Regex("^\\s*(client|dev\\s+(tun|tap))\\b", RegexOption.MULTILINE).containsMatchIn(text) ||
                text.contains("<ca>", ignoreCase = true))
    }

    /** Returns "wireguard" | "openvpn" | "ssh" | "links" | null */
    fun detectKind(text: String, fileName: String): String? {
        if (text.isBlank() || text.length > MAX_TEXT) return null
        if (parseWgConf(text) != null) return "wireguard"
        if (Regex("^\\s*(wireguard|wg)://", RegexOption.IGNORE_CASE).containsMatchIn(text)) return "wireguard"
        if (looksLikeOpenvpn(text, fileName)) return "openvpn"
        if (Regex("^\\s*ssh://", RegexOption.IGNORE_CASE).containsMatchIn(text) ||
            (text.trim().lines().size == 1 && parseSshText(text) != null)
        ) return "ssh"
        if (Regex("(vless|vmess|trojan|ss|hysteria2|hy2|tuic)://", RegexOption.IGNORE_CASE).containsMatchIn(text)) return "links"
        return null
    }
}
