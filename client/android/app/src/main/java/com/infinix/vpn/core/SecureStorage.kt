package com.infinix.vpn.core

import android.content.Context
import androidx.security.crypto.EncryptedFile
import androidx.security.crypto.MasterKey
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.nio.charset.StandardCharsets

class SecureStorage(context: Context) {
    private val appContext = context.applicationContext

    init {
        Msg.init(appContext)
        SubscriptionFetcher.init(appContext)
    }
    private val storeFile = File(appContext.filesDir, "store.enc.json")
    // EncryptedFile binds the ciphertext to the FILE NAME, so temp/backup copies keep the same name in sub-folders
    private val tmpFile = File(File(appContext.filesDir, ".store_tmp").apply { mkdirs() }, "store.enc.json")
    private val backupFile = File(File(appContext.filesDir, ".store_bak").apply { mkdirs() }, "store.enc.json")
    private val lock = Any()

    /**
     * True when an existing store could not be decrypted in this process (e.g. Keystore not ready yet).
     * While set, we never write over it: the user's configs are preserved and are read again next launch.
     */
    @Volatile
    private var unreadableStore = false

    private val masterKey: MasterKey by lazy {
        MasterKey.Builder(appContext)
            .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
            .build()
    }

    companion object {
        private val VALID_THEMES = setOf("dark", "light")
        private val VALID_LANGS = setOf("en", "fa", "ru", "ar", "zh", "tr")
        private val VALID_MODES = setOf("system", "perApp", "tun")
        private val VALID_CORES = setOf("singbox", "xray")
        private val VALID_VPN_TYPES = setOf("v2ray", "openvpn", "ssh", "wireguard")
        private val VALID_PROTOCOLS = setOf("vless", "vmess", "trojan", "shadowsocks", "hysteria2")
        private val HOST_REGEX = Regex("^[A-Za-z0-9.\\-:_\\[\\]]{1,255}$")
        private val PKG_REGEX = Regex("^[A-Za-z0-9_]+(\\.[A-Za-z0-9_]+)*$")
        private const val MAX_SERVERS = 5000
        private const val MAX_SUBS = 200
        private const val MAX_APPS = 500
    }

    fun defaultState(): JSONObject = JSONObject().apply {
        put("theme", "dark")
        put("language", "en")
        put("mode", "tun")
        put("coreType", "singbox")
        put("mixedPort", 20808)
        put("clashApiPort", 20809)
        put("bypassIran", true)
        put("killSwitch", false)
        put("autoReconnect", true)
        put("notifications", true)
        put("vpnDisclosureAccepted", false)
        put("shortcutEnabled", false)
        put("vpnType", "v2ray")
        put("openvpnProfiles", JSONArray())
        put("selectedOpenvpnId", JSONObject.NULL)
        put("openvpnKillSwitch", false)
        put("proxiedApps", JSONArray())
        put("selectedServerId", JSONObject.NULL)
        put("servers", JSONArray())
        put("subscriptions", JSONArray())
        put("sshProfiles", JSONArray())
        put("selectedSshId", JSONObject.NULL)
        put("wireguardProfiles", JSONArray())
        put("selectedWireguardId", JSONObject.NULL)
    }

    private fun readEncrypted(file: File): JSONObject {
        val encryptedFile = EncryptedFile.Builder(
            appContext,
            file,
            masterKey,
            EncryptedFile.FileEncryptionScheme.AES256_GCM_HKDF_4KB
        ).build()
        val jsonStr = encryptedFile.openFileInput().use {
            it.readBytes().toString(StandardCharsets.UTF_8)
        }
        return JSONObject(jsonStr)
    }

    fun loadState(): JSONObject = synchronized(lock) {
        val base = defaultState()
        if (!storeFile.exists() && !backupFile.exists()) return@synchronized base
        if (storeFile.exists()) {
            try {
                mergeInto(base, sanitizePatch(readEncrypted(storeFile), trusted = true))
                Msg.lang = base.optString("language", "en")
                unreadableStore = false
                return@synchronized base
            } catch (e: Exception) {
                LogRedactor.append("[Storage] Could not read store (${e.message}); trying backup")
            }
        }
        if (backupFile.exists()) {
            try {
                val restored = readEncrypted(backupFile)
                mergeInto(base, sanitizePatch(restored, trusted = true))
                Msg.lang = base.optString("language", "en")
                unreadableStore = false
                // Bring the main file back from the last good copy (move the bad one aside first so it can't
                // replace the good backup)
                if (storeFile.exists()) {
                    storeFile.renameTo(File(appContext.filesDir, "store.enc.json.unreadable"))
                }
                writeEncrypted(base)
                LogRedactor.append("[Storage] Restored configs from backup")
                return@synchronized base
            } catch (e: Exception) {
                LogRedactor.append("[Storage] Backup not readable either: ${e.message}")
            }
        }
        // Keep the user's file untouched (never overwrite configs with defaults)
        unreadableStore = storeFile.exists()
        base
    }

    fun savePatch(patch: JSONObject): JSONObject = synchronized(lock) {
        val current = loadState()
        val sanitized = sanitizePatch(patch)
        mergeInto(current, sanitized)
        Msg.lang = current.optString("language", "en") // native errors follow a language switch at once
        writeEncrypted(current)
        current
    }

    fun saveFullState(state: JSONObject): Boolean = synchronized(lock) {
        val clean = defaultState()
        mergeInto(clean, sanitizePatch(state))
        writeEncrypted(clean)
    }

    /**
     * Crash-safe save: encrypt into a temp file, keep the previous good file as backup, then atomically
     * rename. A crash or power loss mid-write can no longer leave the user without configs.
     */
    private fun writeEncrypted(state: JSONObject): Boolean {
        if (unreadableStore) {
            LogRedactor.append("[Storage] Existing store is not readable right now; not overwriting it")
            return false
        }
        return try {
            if (tmpFile.exists()) tmpFile.delete()
            val encryptedFile = EncryptedFile.Builder(
                appContext,
                tmpFile,
                masterKey,
                EncryptedFile.FileEncryptionScheme.AES256_GCM_HKDF_4KB
            ).build()
            encryptedFile.openFileOutput().use { out ->
                out.write(state.toString().toByteArray(StandardCharsets.UTF_8))
                out.flush()
            }
            if (storeFile.exists()) {
                try {
                    storeFile.copyTo(backupFile, overwrite = true)
                } catch (_: Exception) {
                }
            }
            if (!tmpFile.renameTo(storeFile)) {
                // renameTo can't replace on some filesystems: the backup copy above keeps the data safe meanwhile
                storeFile.delete()
                if (!tmpFile.renameTo(storeFile)) throw java.io.IOException("rename failed")
            }
            true
        } catch (e: Exception) {
            LogRedactor.append("[Storage] Failed to save encrypted store: ${e.message}")
            false
        }
    }

    /**
     * Strictly mirrors storage.sanitizePatch() from desktop:
     * only whitelisted keys with validated types/bounds pass; ports are immutable.
     */
    /**
     * [trusted] = data read back from our own encrypted file. SSH / WireGuard profile lists are only accepted
     * from there (they are written by the native import/save methods); the WebView can never set them.
     */
    fun sanitizePatch(patch: JSONObject?, trusted: Boolean = false): JSONObject {
        val out = JSONObject()
        if (patch == null) return out

        patch.optString("theme", "").takeIf { it in VALID_THEMES }?.let { out.put("theme", it) }
        patch.optString("language", "").takeIf { it in VALID_LANGS }?.let { out.put("language", it) }
        patch.optString("mode", "").takeIf { it in VALID_MODES }?.let { out.put("mode", it) }
        patch.optString("coreType", "").takeIf { it in VALID_CORES }?.let { out.put("coreType", it) }
        patch.optString("vpnType", "").takeIf { it in VALID_VPN_TYPES }?.let { out.put("vpnType", it) }

        if (trusted) {
            for (key in listOf("sshProfiles", "wireguardProfiles")) {
                val arr = patch.optJSONArray(key) ?: continue
                val clean = JSONArray()
                for (i in 0 until minOf(arr.length(), MAX_SUBS)) {
                    val p = arr.optJSONObject(i) ?: continue
                    if (p.optString("id").isNotEmpty() && HOST_REGEX.matches(p.optString("host"))) clean.put(p)
                }
                out.put(key, clean)
            }
        }

        for (boolKey in listOf("bypassIran", "killSwitch", "autoReconnect", "notifications", "openvpnKillSwitch", "vpnDisclosureAccepted")) {
            if (patch.has(boolKey) && patch.opt(boolKey) is Boolean) {
                out.put(boolKey, patch.getBoolean(boolKey))
            }
        }

        for (idKey in listOf("selectedServerId", "selectedOpenvpnId", "selectedSshId", "selectedWireguardId")) {
            if (patch.has(idKey)) {
                val v = patch.opt(idKey)
                if (v == null || v === JSONObject.NULL) {
                    out.put(idKey, JSONObject.NULL)
                } else if (v is String && v.length <= 64) {
                    out.put(idKey, v)
                }
            }
        }

        if (patch.has("proxiedApps")) {
            val arr = patch.optJSONArray("proxiedApps")
            if (arr != null) {
                val cleanApps = JSONArray()
                for (i in 0 until minOf(arr.length(), MAX_APPS)) {
                    val pkg = arr.optString(i, "").trim()
                    if (pkg.isNotEmpty() && pkg.length < 256 && PKG_REGEX.matches(pkg)) {
                        cleanApps.put(pkg)
                    }
                }
                out.put("proxiedApps", cleanApps)
            }
        }

        if (patch.has("servers")) {
            val arr = patch.optJSONArray("servers")
            if (arr != null) {
                val cleanServers = JSONArray()
                for (i in 0 until minOf(arr.length(), MAX_SERVERS)) {
                    val srv = arr.optJSONObject(i)
                    if (isValidServer(srv)) {
                        cleanServers.put(srv)
                    }
                }
                out.put("servers", cleanServers)
            }
        }

        if (patch.has("subscriptions")) {
            val arr = patch.optJSONArray("subscriptions")
            if (arr != null) {
                val cleanSubs = JSONArray()
                for (i in 0 until minOf(arr.length(), MAX_SUBS)) {
                    val sub = arr.optJSONObject(i) ?: continue
                    val url = sub.optString("url", "").trim()
                    if (url.startsWith("https://", ignoreCase = true) ||
                        url.startsWith("http://", ignoreCase = true)
                    ) {
                        cleanSubs.put(sub)
                    }
                }
                out.put("subscriptions", cleanSubs)
            }
        }

        if (patch.has("openvpnProfiles")) {
            val arr = patch.optJSONArray("openvpnProfiles")
            if (arr != null) {
                val cleanOvpn = JSONArray()
                for (i in 0 until minOf(arr.length(), MAX_SUBS)) {
                    val p = arr.optJSONObject(i) ?: continue
                    val id = p.optString("id", "")
                    val remote = p.optString("remote", "")
                    if (id.isNotEmpty() && remote.isNotEmpty()) {
                        cleanOvpn.put(p)
                    }
                }
                out.put("openvpnProfiles", cleanOvpn)
            }
        }

        return out
    }

    fun isValidServer(s: JSONObject?): Boolean {
        if (s == null) return false
        val id = s.optString("id", "")
        val host = s.optString("server", "")
        val proto = s.optString("protocol", "").lowercase()
        val port = s.optInt("serverPort", -1)
        if (id.isEmpty() || host.isEmpty()) return false
        if (proto !in VALID_PROTOCOLS) return false
        if (port < 1 || port > 65535) return false
        return HOST_REGEX.matches(host)
    }

    fun importOpenvpnProfile(
        rawConfig: String,
        name: String?,
        username: String?,
        password: String?
    ): JSONObject {
        val blocked = setOf(
            "up", "down", "ipchange", "route-up", "route-pre-down", "tls-verify",
            "auth-user-pass-verify", "client-connect", "client-disconnect",
            "learn-address", "plugin", "script-security", "management",
            "management-client-user", "management-client-group", "setenv",
            "chroot", "user", "group", "cd", "writepid", "log", "log-append", "status"
        ) + com.infinix.vpn.vpn.OpenVpnEngine.BLOCKED_DIRECTIVES
        val lines = rawConfig.replace("\r\n", "\n").split("\n")
        val sanitizedLines = mutableListOf<String>()
        var firstRemoteHost = ""
        var firstRemotePort = 1194
        var proto = "udp"
        var hasAuthUserPass = false

        for (rawLine in lines) {
            val trimmed = rawLine.trim()
            if (trimmed.isEmpty() || trimmed.startsWith("#") || trimmed.startsWith(";")) {
                sanitizedLines.add(rawLine)
                continue
            }
            val directive = trimmed.split(Regex("\\s+"), limit = 2)[0].lowercase()
            if (directive in blocked) {
                continue
            }
            if (directive == "remote") {
                val parts = trimmed.split(Regex("\\s+"))
                if (parts.size >= 2 && firstRemoteHost.isEmpty()) {
                    firstRemoteHost = parts[1]
                    firstRemotePort = parts.getOrNull(2)?.toIntOrNull() ?: 1194
                }
            } else if (directive == "proto") {
                val p = trimmed.split(Regex("\\s+")).getOrNull(1)?.lowercase()
                if (p != null) proto = p
            } else if (directive == "auth-user-pass") {
                hasAuthUserPass = true
            }
            sanitizedLines.add(rawLine)
        }

        if (firstRemoteHost.isEmpty()) {
            throw IllegalArgumentException(Msg.t("ovpnNoRemote"))
        }

        val id = "ovpn_${System.currentTimeMillis()}"
        val displayName = name?.trim()?.takeIf { it.isNotEmpty() } ?: firstRemoteHost
        val profile = JSONObject().apply {
            put("id", id)
            put("name", displayName)
            put("remote", firstRemoteHost)
            put("port", firstRemotePort)
            put("proto", proto)
            put("needsAuth", hasAuthUserPass || !username.isNullOrBlank())
            put("hasPassword", !password.isNullOrEmpty())
            put("authRequired", hasAuthUserPass || !username.isNullOrBlank())
            put("hasCredentials", !username.isNullOrBlank() || !password.isNullOrBlank())
            put("username", username.orEmpty())
            put("createdAt", System.currentTimeMillis())
        }

        val ovpnFile = File(appContext.filesDir, "$id.ovpn.enc")
        if (ovpnFile.exists()) ovpnFile.delete()
        val ef = EncryptedFile.Builder(
            appContext,
            ovpnFile,
            masterKey,
            EncryptedFile.FileEncryptionScheme.AES256_GCM_HKDF_4KB
        ).build()
        val secretPayload = JSONObject().apply {
            put("config", sanitizedLines.joinToString("\n"))
            put("username", username.orEmpty())
            put("password", password.orEmpty())
        }
        ef.openFileOutput().use { it.write(secretPayload.toString().toByteArray(StandardCharsets.UTF_8)) }

        synchronized(lock) {
            val state = loadState()
            val arr = state.optJSONArray("openvpnProfiles") ?: JSONArray()
            arr.put(profile)
            state.put("openvpnProfiles", arr)
            if (state.opt("selectedOpenvpnId") == null || state.opt("selectedOpenvpnId") === JSONObject.NULL) {
                state.put("selectedOpenvpnId", id)
            }
            writeEncrypted(state)
        }
        return profile
    }

    fun updateOpenvpnProfile(
        id: String,
        name: String?,
        username: String?,
        password: String?,
        clearPassword: Boolean
    ): JSONObject? = synchronized(lock) {
        val state = loadState()
        val arr = state.optJSONArray("openvpnProfiles") ?: return null
        for (i in 0 until arr.length()) {
            val p = arr.optJSONObject(i) ?: continue
            if (p.optString("id") == id) {
                if (!name.isNullOrBlank()) p.put("name", name.trim())
                if (username != null) p.put("username", username)
                if (clearPassword) p.put("hasCredentials", !username.isNullOrBlank())
                else if (!password.isNullOrEmpty() || !username.isNullOrBlank()) p.put("hasCredentials", true)
                p.put("hasPassword", !clearPassword && (!password.isNullOrEmpty() || p.optBoolean("hasPassword", false)))
                arr.put(i, p)
                state.put("openvpnProfiles", arr)
                writeEncrypted(state)

                val ovpnFile = File(appContext.filesDir, "$id.ovpn.enc")
                if (ovpnFile.exists()) {
                    try {
                        val efIn = EncryptedFile.Builder(
                            appContext,
                            ovpnFile,
                            masterKey,
                            EncryptedFile.FileEncryptionScheme.AES256_GCM_HKDF_4KB
                        ).build()
                        val oldPayload = JSONObject(efIn.openFileInput().use { it.readBytes().toString(StandardCharsets.UTF_8) })
                        if (username != null) oldPayload.put("username", username)
                        if (clearPassword) oldPayload.put("password", "")
                        else if (!password.isNullOrEmpty()) oldPayload.put("password", password)
                        ovpnFile.delete()
                        val efOut = EncryptedFile.Builder(
                            appContext,
                            ovpnFile,
                            masterKey,
                            EncryptedFile.FileEncryptionScheme.AES256_GCM_HKDF_4KB
                        ).build()
                        efOut.openFileOutput().use { it.write(oldPayload.toString().toByteArray(StandardCharsets.UTF_8)) }
                    } catch (_: Exception) {
                    }
                }
                return p
            }
        }
        null
    }

    fun deleteOpenvpnProfile(id: String): Boolean = synchronized(lock) {
        val state = loadState()
        val arr = state.optJSONArray("openvpnProfiles") ?: return false
        val next = JSONArray()
        var removed = false
        for (i in 0 until arr.length()) {
            val p = arr.optJSONObject(i) ?: continue
            if (p.optString("id") == id) {
                removed = true
            } else {
                next.put(p)
            }
        }
        if (removed) {
            state.put("openvpnProfiles", next)
            if (state.optString("selectedOpenvpnId") == id) {
                state.put("selectedOpenvpnId", next.optJSONObject(0)?.optString("id") ?: JSONObject.NULL)
            }
            writeEncrypted(state)
            File(appContext.filesDir, "$id.ovpn.enc").delete()
        }
        removed
    }

    data class OvpnConnectData(
        val profile: JSONObject,
        val config: String,
        val username: String,
        val password: String
    )

    fun getOpenvpnConfigForConnect(id: String): OvpnConnectData? {
        val state = loadState()
        val arr = state.optJSONArray("openvpnProfiles") ?: return null
        var profile: JSONObject? = null
        for (i in 0 until arr.length()) {
            val p = arr.optJSONObject(i) ?: continue
            if (p.optString("id") == id) {
                profile = p
                break
            }
        }
        if (profile == null && arr.length() > 0) {
            profile = arr.optJSONObject(0)
        }
        if (profile == null) return null
        val targetId = profile.optString("id")
        val ovpnFile = File(appContext.filesDir, "$targetId.ovpn.enc")
        if (!ovpnFile.exists()) return null
        return try {
            val ef = EncryptedFile.Builder(
                appContext,
                ovpnFile,
                masterKey,
                EncryptedFile.FileEncryptionScheme.AES256_GCM_HKDF_4KB
            ).build()
            val payload = JSONObject(ef.openFileInput().use { it.readBytes().toString(StandardCharsets.UTF_8) })
            OvpnConnectData(
                profile = profile,
                config = payload.optString("config", ""),
                username = payload.optString("username", ""),
                password = payload.optString("password", "")
            )
        } catch (e: Exception) {
            LogRedactor.append("[OpenVPN] Failed to read encrypted profile: ${e.message}")
            null
        }
    }

    // ---------------- SSH Direct + WireGuard ----------------
    // Public profile fields live in the store (sent to the WebView); secrets live only in tunnel_secrets.enc.json.
    private val secretsFile = File(appContext.filesDir, "tunnel_secrets.enc.json")
    private val secretsTmp = File(File(appContext.filesDir, ".secrets_tmp").apply { mkdirs() }, "tunnel_secrets.enc.json")

    private fun readSecrets(): JSONObject {
        if (!secretsFile.exists()) return JSONObject()
        return readEncrypted(secretsFile) // throws if unreadable: never overwrite secrets we could not read
    }

    private fun writeSecrets(obj: JSONObject) {
        if (secretsTmp.exists()) secretsTmp.delete()
        val ef = EncryptedFile.Builder(appContext, secretsTmp, masterKey, EncryptedFile.FileEncryptionScheme.AES256_GCM_HKDF_4KB).build()
        ef.openFileOutput().use { it.write(obj.toString().toByteArray(StandardCharsets.UTF_8)) }
        if (!secretsTmp.renameTo(secretsFile)) {
            secretsFile.delete()
            if (!secretsTmp.renameTo(secretsFile)) throw java.io.IOException("Could not save tunnel secrets")
        }
    }

    private fun listKey(kind: String) = if (kind == "ssh") "sshProfiles" else "wireguardProfiles"
    private fun selKey(kind: String) = if (kind == "ssh") "selectedSshId" else "selectedWireguardId"

    private fun findIn(arr: JSONArray, id: String): Int {
        for (i in 0 until arr.length()) if (arr.optJSONObject(i)?.optString("id") == id) return i
        return -1
    }

    /** Create / edit an SSH account. password: null = keep, "" = keep (edit) / required (new). */
    fun saveSshProfile(input: JSONObject): JSONObject = synchronized(lock) {
        val state = loadState()
        val arr = state.optJSONArray("sshProfiles") ?: JSONArray()
        val id = input.optString("id", "")
        val idx = if (id.isNotEmpty()) findIn(arr, id) else -1
        if (id.isNotEmpty() && idx < 0) throw TunnelProfiles.ProfileError(Msg.t("accountNotFound"))
        val password = if (input.isNull("password")) "" else input.optString("password", "")
        if (idx < 0 && password.isEmpty()) throw TunnelProfiles.ProfileError(Msg.t("sshPasswordRequired"))
        val v = TunnelProfiles.validateSsh(input.optString("host"), input.opt("port"), input.opt("udpgwPort"), input.optString("username"))
        val existing = if (idx >= 0) arr.getJSONObject(idx) else null
        val serverChanged = existing != null && (existing.optString("host") != v.host || existing.optInt("port") != v.port)
        // Never send the password of the old server to a new one: a changed host/port needs the password again
        if (serverChanged && password.isEmpty()) throw TunnelProfiles.ProfileError(Msg.t("sshPasswordRequired"))
        val p = existing ?: JSONObject().put("id", TunnelProfiles.newId("ssh-")).put("createdAt", System.currentTimeMillis())
        val oldAutoName = existing?.let { "SSH ${it.optString("host")}" }
        val typedName = input.optString("name").trim()
        // keep a name the user chose; an auto name ("SSH <old host>") follows the new host
        val name = if (typedName.isEmpty() || (serverChanged && typedName == oldAutoName)) "SSH ${v.host}" else typedName
        p.put("name", TunnelProfiles.cleanName(name, "SSH ${v.host}"))
        // new server → learn its host key again
        if (serverChanged) p.put("hostKey", "")
        p.put("host", v.host).put("port", v.port).put("udpgwPort", v.udpgwPort).put("username", v.username)
        val secrets = readSecrets()
        if (password.isNotEmpty()) {
            secrets.put(p.getString("id"), JSONObject().put("password", password))
            writeSecrets(secrets)
        }
        p.put("hasPassword", secrets.has(p.getString("id")))
        if (idx >= 0) arr.put(idx, p) else arr.put(p)
        state.put("sshProfiles", arr)
        if (state.isNull("selectedSshId")) state.put("selectedSshId", p.getString("id"))
        writeEncrypted(state)
        TunnelProfiles.publicSsh(p)
    }

    fun importWireguard(w: TunnelProfiles.WgConfig, name: String?): JSONObject = synchronized(lock) {
        TunnelProfiles.validateWg(w)
        val state = loadState()
        val arr = state.optJSONArray("wireguardProfiles") ?: JSONArray()
        val id = TunnelProfiles.newId("wg-")
        val p = JSONObject().apply {
            put("id", id)
            put("name", TunnelProfiles.cleanName(name?.takeIf { it.isNotBlank() } ?: w.name, "WireGuard ${w.host}"))
            put("host", w.host)
            put("port", w.port)
            put("addresses", JSONArray(w.addresses.take(8)))
            put("mtu", w.mtu)
            put("publicKey", w.publicKey)
            put("keepalive", w.keepalive)
            w.reserved?.let { put("reserved", JSONArray(it)) }
            put("dns", JSONArray(w.dns.take(4)))
            put("hasPsk", w.preSharedKey.isNotEmpty())
            put("createdAt", System.currentTimeMillis())
        }
        val secrets = readSecrets()
        secrets.put(id, JSONObject().put("privateKey", w.privateKey).put("preSharedKey", w.preSharedKey))
        writeSecrets(secrets)
        arr.put(p)
        state.put("wireguardProfiles", arr)
        if (state.isNull("selectedWireguardId")) state.put("selectedWireguardId", id)
        writeEncrypted(state)
        TunnelProfiles.publicWg(p)
    }

    fun renameTunnel(kind: String, id: String, name: String): JSONObject? = synchronized(lock) {
        if (kind != "ssh" && kind != "wireguard") return null
        val state = loadState()
        val arr = state.optJSONArray(listKey(kind)) ?: return null
        val i = findIn(arr, id)
        if (i < 0) return null
        val p = arr.getJSONObject(i)
        p.put("name", TunnelProfiles.cleanName(name, p.optString("name")))
        arr.put(i, p)
        state.put(listKey(kind), arr)
        writeEncrypted(state)
        if (kind == "ssh") TunnelProfiles.publicSsh(p) else TunnelProfiles.publicWg(p)
    }

    /** Returns the new selected id (or JSONObject.NULL), null when nothing was deleted. */
    fun deleteTunnel(kind: String, id: String): Any? = synchronized(lock) {
        if (kind != "ssh" && kind != "wireguard") return null
        val state = loadState()
        val arr = state.optJSONArray(listKey(kind)) ?: return null
        val next = JSONArray()
        var removed = false
        for (i in 0 until arr.length()) {
            val p = arr.optJSONObject(i) ?: continue
            if (p.optString("id") == id) removed = true else next.put(p)
        }
        if (!removed) return null
        state.put(listKey(kind), next)
        if (state.optString(selKey(kind)) == id) {
            state.put(selKey(kind), next.optJSONObject(0)?.optString("id") ?: JSONObject.NULL)
        }
        writeEncrypted(state)
        try {
            val secrets = readSecrets()
            if (secrets.has(id)) {
                secrets.remove(id)
                writeSecrets(secrets)
            }
        } catch (_: Exception) {
        }
        state.opt(selKey(kind))
    }

    /** Pins an SSH server's host key after the first successful handshake (trust on first use). */
    fun setSshHostKey(id: String, fingerprint: String) = synchronized(lock) {
        val state = loadState()
        val arr = state.optJSONArray("sshProfiles") ?: return@synchronized
        val i = findIn(arr, id)
        if (i < 0 || arr.getJSONObject(i).optString("hostKey").isNotEmpty()) return@synchronized
        arr.getJSONObject(i).put("hostKey", fingerprint)
        state.put("sshProfiles", arr)
        writeEncrypted(state)
    }

    data class TunnelConnectData(val profile: JSONObject, val secret: JSONObject)

    /** Selected (or first) SSH / WireGuard profile + its secrets, for the client service only. */
    fun getTunnelForConnect(kind: String): TunnelConnectData? {
        val state = loadState()
        val arr = state.optJSONArray(listKey(kind)) ?: return null
        if (arr.length() == 0) return null
        val sel = state.optString(selKey(kind), "")
        val i = findIn(arr, sel).let { if (it < 0) 0 else it }
        val p = arr.getJSONObject(i)
        val secret = try {
            readSecrets().optJSONObject(p.optString("id")) ?: JSONObject()
        } catch (e: Exception) {
            LogRedactor.append("[Storage] Tunnel secrets not readable: ${e.message}")
            return null
        }
        return TunnelConnectData(p, secret)
    }

    private fun mergeInto(target: JSONObject, patch: JSONObject) {
        val keys = patch.keys()
        while (keys.hasNext()) {
            val k = keys.next()
            target.put(k, patch.get(k))
        }
    }
}
