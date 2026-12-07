package com.infinix.vpn.bridge

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.net.Uri
import android.webkit.WebView
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import com.infinix.vpn.core.AppInventory
import com.infinix.vpn.core.LogRedactor
import com.infinix.vpn.core.Msg
import com.infinix.vpn.core.PingService
import com.infinix.vpn.core.SecureStorage
import com.infinix.vpn.core.SubscriptionFetcher
import com.infinix.vpn.core.TunnelProfiles
import com.infinix.vpn.core.V2RayParser
import com.infinix.vpn.vpn.CoreEngine
import com.infinix.vpn.vpn.InfinixVpnService
import com.infinix.vpn.vpn.VpnStateHolder
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject

class WebAppBridge(
    private val context: Context,
    private val scope: CoroutineScope,
    private val storage: SecureStorage,
    private val coreEngine: CoreEngine,
    private val onRequestVpnConnect: () -> Unit,
    private val onRequestVpnDisconnect: () -> Unit,
    private val onPickOvpnFile: suspend () -> Pair<String, String>?
) : WebViewCompat.WebMessageListener {

    companion object {
        const val ASSET_ORIGIN = "https://appassets.androidplatform.net"
        private const val LOG_BATCH_MAX = 200
    }

    @Volatile
    private var replyProxy: JavaScriptReplyProxy? = null

    @Volatile
    private var attachedWebView: WebView? = null

    private val usageTracker = com.infinix.vpn.core.UsageTracker.get(context)

    private val stateListener: (JSONObject) -> Unit = { payload ->
        pushEvent("state-change", payload)
    }
    /**
     * While the app is in the background the WebView doesn't run JS, so every log line / traffic tick posted to it
     * piles up and is replayed at once when the user comes back (a visible freeze after a long session). Those two
     * streams are skipped while hidden; the page re-reads the logs when it becomes visible (app.js).
     */
    @Volatile
    var uiVisible = true

    // Log lines are sent in batches (at most 4 messages/s, at most LOG_BATCH_MAX lines each) instead of one WebView
    // message per line: a core that logs a burst (bad network, reconnect loop) can't flood the UI thread.
    private val pendingLogs = ArrayList<String>()
    private var logFlushScheduled = false

    private val logListener: (String) -> Unit = { line ->
        if (uiVisible) {
            var schedule = false
            synchronized(pendingLogs) {
                pendingLogs.add(line)
                if (pendingLogs.size > LOG_BATCH_MAX) pendingLogs.subList(0, pendingLogs.size - LOG_BATCH_MAX).clear()
                if (!logFlushScheduled) { logFlushScheduled = true; schedule = true }
            }
            if (schedule) scope.launch {
                kotlinx.coroutines.delay(250)
                val batch = synchronized(pendingLogs) {
                    logFlushScheduled = false
                    val b = JSONArray(pendingLogs)
                    pendingLogs.clear()
                    b
                }
                if (batch.length() > 0) pushEvent("log-received", batch)
            }
        }
    }
    private val trafficListener: (JSONObject) -> Unit = { payload ->
        if (uiVisible) pushEvent("traffic-updated", payload)
    }
    private val usageListener: (JSONArray) -> Unit = { payload ->
        pushEvent("usage-updated", payload)
    }

    @android.annotation.SuppressLint("JavascriptInterface")
    fun attach(webView: WebView) {
        attachedWebView = webView
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.addWebMessageListener(
                webView,
                "infinixNative",
                setOf(ASSET_ORIGIN),
                this
            )
        } else {
            webView.addJavascriptInterface(JsFallbackBridge(), "infinixAndroidBridge")
        }
        VpnStateHolder.addStateListener(stateListener)
        LogRedactor.addListener(logListener)
        VpnStateHolder.addTrafficListener(trafficListener)
        VpnStateHolder.addUsageListener(usageListener)
    }

    fun detach() {
        VpnStateHolder.removeStateListener(stateListener)
        LogRedactor.removeListener(logListener)
        VpnStateHolder.removeTrafficListener(trafficListener)
        VpnStateHolder.removeUsageListener(usageListener)
        replyProxy = null
        attachedWebView = null
    }

    inner class JsFallbackBridge {
        @android.webkit.JavascriptInterface
        fun postMessage(raw: String?) {
            val data = raw ?: return
            // Legacy-WebView fallback has no origin info: only accept while our own asset page is loaded
            val wv = attachedWebView ?: return
            val onOurPage = kotlinx.coroutines.runBlocking(Dispatchers.Main) {
                wv.url?.startsWith("$ASSET_ORIGIN/renderer/") == true
            }
            if (!onOurPage) return
            val req = try {
                JSONObject(data)
            } catch (_: Exception) {
                return
            }
            val id = req.optString("id", "")
            val method = req.optString("method", "")
            val args = req.optJSONArray("args") ?: JSONArray()
            scope.launch(Dispatchers.IO) {
                try {
                    val result = handleMethod(method, args)
                    sendReply(id, true, result, null)
                } catch (e: Exception) {
                    sendReply(id, false, null, e.message ?: "Bridge error")
                }
            }
        }
    }

    override fun onPostMessage(
        view: WebView,
        message: WebMessageCompat,
        sourceOrigin: Uri,
        isMainFrame: Boolean,
        replyProxy: JavaScriptReplyProxy
    ) {
        // Strict origin + main-frame validation
        if (!isMainFrame || sourceOrigin.toString() != ASSET_ORIGIN) {
            return
        }
        this.replyProxy = replyProxy

        val raw = message.data ?: return
        val req = try {
            JSONObject(raw)
        } catch (_: Exception) {
            return
        }

        val id = req.optString("id", "")
        val method = req.optString("method", "")
        val args = req.optJSONArray("args") ?: JSONArray()

        scope.launch(Dispatchers.IO) {
            try {
                val result = handleMethod(method, args)
                sendReply(id, true, result, null)
            } catch (e: Exception) {
                sendReply(id, false, null, e.message ?: "Bridge error")
            }
        }
    }

    private suspend fun handleMethod(method: String, args: JSONArray): Any? {
        return when (method) {
            "getInitialState" -> {
                val state = storage.loadState()
                // tunnel profiles: public fields only (host keys / WireGuard peer keys stay native)
                for ((key, mapper) in listOf<Pair<String, (JSONObject) -> JSONObject>>(
                    "sshProfiles" to TunnelProfiles::publicSsh,
                    "wireguardProfiles" to TunnelProfiles::publicWg
                )) {
                    val src = state.optJSONArray(key) ?: JSONArray()
                    state.put(key, JSONArray().apply { for (i in 0 until src.length()) src.optJSONObject(i)?.let { put(mapper(it)) } })
                }
                state.put("platform", "android")
                state.put("appVersion", appVersion())
                val phase = VpnStateHolder.phase.value
                state.put("isConnected", phase == "connected")
                state.put("phase", phase)
                VpnStateHolder.connectedAt.value?.let { state.put("connectedAt", it) }
                state
            }

            "saveState" -> {
                val patch = args.optJSONObject(0)
                storage.savePatch(patch ?: JSONObject())
                true
            }

            "connect" -> {
                val firstArg = args.opt(0)
                val settings = args.optJSONObject(1)
                if (settings != null) {
                    storage.savePatch(settings)
                }
                val currentState = storage.loadState()
                val vpnType = currentState.optString("vpnType", "v2ray")
                when (firstArg) {
                    is String -> {
                        if (firstArg.isNotBlank()) {
                            if (vpnType == "ssh" || vpnType == "wireguard") {
                                storage.savePatch(JSONObject().put(if (vpnType == "ssh") "selectedSshId" else "selectedWireguardId", firstArg))
                            } else if (vpnType == "openvpn" || firstArg.startsWith("ovpn_")) {
                                storage.savePatch(
                                    JSONObject()
                                        .put("vpnType", "openvpn")
                                        .put("selectedOpenvpnId", firstArg)
                                )
                            } else {
                                storage.savePatch(
                                    JSONObject()
                                        .put("vpnType", "v2ray")
                                        .put("selectedServerId", firstArg)
                                )
                            }
                        }
                    }
                    is JSONObject -> {
                        if (storage.isValidServer(firstArg)) {
                            storage.savePatch(
                                JSONObject()
                                    .put("vpnType", "v2ray")
                                    .put("selectedServerId", firstArg.optString("id"))
                            )
                        } else if (firstArg.optString("vpnType") == "openvpn") {
                            storage.savePatch(
                                JSONObject()
                                    .put("vpnType", "openvpn")
                                    .put("selectedOpenvpnId", firstArg.optString("profileId"))
                            )
                        }
                    }
                }
                val deferred = VpnStateHolder.beginConnectAttempt()
                onRequestVpnConnect()
                try {
                    kotlinx.coroutines.withTimeoutOrNull(60000L) {
                        deferred.await()
                    } ?: JSONObject().put("success", false).put("error", Msg.t("connectTimeout"))
                } catch (_: kotlinx.coroutines.CancellationException) {
                    // superseded by a newer connect / a disconnect: not an error the user needs to see
                    JSONObject().put("success", false).put("canceled", true)
                }
            }

            "disconnect" -> {
                onRequestVpnDisconnect()
                JSONObject().put("success", true)
            }

            "testPing" -> {
                // The shared UI passes the server id (desktop API); older callers pass the server object
                val server = args.optJSONObject(0) ?: run {
                    val id = args.optString(0, "")
                    val arr = storage.loadState().optJSONArray("servers") ?: JSONArray()
                    (0 until arr.length()).map { arr.optJSONObject(it) }.firstOrNull { it?.optString("id") == id }
                } ?: return JSONObject().put("latency", -1).put("text", Msg.t("pingTimeout")).put("color", "#ef4444")
                val host = server.optString("server", "")
                val port = server.optInt("serverPort", 443)
                val ms = PingService.testTcpPing(host, port)
                val (text, color) = formatPing(ms)
                JSONObject().apply {
                    put("latency", ms)
                    put("text", text)
                    put("color", color)
                }
            }

            "testAllPings" -> {
                val servers = args.optJSONArray(0)
                    ?: storage.loadState().optJSONArray("servers")
                    ?: JSONArray()
                PingService.testAll(servers) { serverId, latency ->
                    val (text, color) = formatPing(latency)
                    pushEvent(
                        "ping-updated",
                        JSONObject().apply {
                            put("id", serverId)
                            put("latency", latency)
                            put("latencyText", text)
                            put("latencyColor", color)
                        }
                    )
                }
                true
            }

            "getRunningApps" -> {
                AppInventory.getInstalledApps(context)
            }

            "parseLinks" -> {
                val rawText = args.optString(0, "")
                val groupName = args.optString(1, "Custom")
                V2RayParser.parseBatch(rawText, groupName)
            }

            "fetchSubscription" -> {
                val url = args.optString(0, "")
                val name = args.optString(1, "Subscription")
                val res = SubscriptionFetcher.fetch(url)
                if (!res.success || res.body == null) {
                    JSONObject().apply {
                        put("success", false)
                        put("error", res.error ?: Msg.t("downloadFailed"))
                    }
                } else {
                    val servers = V2RayParser.parseBatch(res.body, name)
                    JSONObject().apply {
                        put("success", true)
                        put("servers", servers)
                    }
                }
            }

            "getLogs" -> {
                JSONArray(LogRedactor.getAll())
            }

            "isAdmin" -> true // Android VpnService uses system consent dialog, no root needed

            "getShortcutInfo" -> JSONObject().apply {
                put("enabled", false)
                put("accelerator", "")
            }

            "getCoreVersions" -> coreEngine.getInstalledCoreVersions()

            "checkCoreUpdates" -> checkCoreUpdatesFromGitHub()

            "updateCore" -> {
                val opts = args.optJSONObject(0) ?: JSONObject()
                val coreType = opts.optString("coreType", "xray")
                performAndroidCoreRulesUpdate(coreType)
            }

            "setCoreType" -> {
                val core = args.optString(0, "singbox")
                storage.savePatch(JSONObject().put("coreType", core))
                JSONObject().put("success", true).put("coreType", core)
            }

            "testNotification" -> JSONObject().put("ok", true)

            "getUsage" -> usageTracker.get7Days()

            "restartApp" -> {
                (context as? com.infinix.vpn.MainActivity)?.restartApp()
                true
            }

            "clipboardRead" -> {
                var text = ""
                val latch = kotlinx.coroutines.CompletableDeferred<String>()
                scope.launch(Dispatchers.Main) {
                    try {
                        val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                        val clip = cm.primaryClip
                        text = if (clip != null && clip.itemCount > 0) {
                            clip.getItemAt(0).coerceToText(context)?.toString() ?: ""
                        } else ""
                    } catch (_: Exception) {
                    }
                    latch.complete(text)
                }
                latch.await()
            }

            "clipboardWrite" -> {
                val value = args.optString(0, "")
                scope.launch(Dispatchers.Main) {
                    try {
                        val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                        cm.setPrimaryClip(ClipData.newPlainText("INFINIX Client", value))
                    } catch (_: Exception) {
                    }
                }
                true
            }

            "openvpnImport" -> {
                val opts = args.optJSONObject(0) ?: JSONObject()
                var content = opts.optString("configText", "").ifBlank { opts.optString("content", "") }
                var profileName = opts.optString("name", "")
                if (content.isBlank()) {
                    val picked = onPickOvpnFile()
                    if (picked == null || picked.second.isBlank()) {
                        return JSONObject().put("canceled", true)
                    }
                    if (profileName.isBlank()) profileName = picked.first
                    content = picked.second
                }
                try {
                    val profile = storage.importOpenvpnProfile(
                        rawConfig = content,
                        name = profileName,
                        username = opts.optString("username", ""),
                        password = opts.optString("password", "")
                    )
                    JSONObject().apply {
                        put("success", true)
                        put("ok", true)
                        put("profile", profile)
                    }
                } catch (e: Exception) {
                    JSONObject().apply {
                        put("success", false)
                        put("ok", false)
                        put("error", e.message ?: Msg.t("ovpnInvalid"))
                    }
                }
            }

            "openvpnUpdate" -> {
                val opts = args.optJSONObject(0) ?: JSONObject()
                val id = opts.optString("id", "")
                val clearPass = opts.optBoolean("clearPassword", false) ||
                    (opts.has("password") && opts.isNull("password"))
                val newPass = if (!clearPass && opts.has("password") && !opts.isNull("password")) {
                    opts.optString("password", "").takeIf { it.isNotEmpty() }
                } else null
                val updated = storage.updateOpenvpnProfile(
                    id = id,
                    name = opts.optString("name", ""),
                    username = if (opts.has("username") && !opts.isNull("username")) opts.optString("username", "") else null,
                    password = newPass,
                    clearPassword = clearPass
                )
                if (updated != null) {
                    JSONObject().apply {
                        put("success", true)
                        put("ok", true)
                        put("profile", updated)
                    }
                } else {
                    JSONObject().apply {
                        put("success", false)
                        put("ok", false)
                        put("error", Msg.t("profileNotFound"))
                    }
                }
            }

            "openvpnDelete" -> {
                val id = args.optString(0, "")
                val ok = storage.deleteOpenvpnProfile(id)
                JSONObject().put("success", ok).put("ok", ok)
            }

            // ---------------- SSH Direct ----------------
            "sshSave" -> {
                val p = args.optJSONObject(0) ?: JSONObject()
                try {
                    JSONObject().put("success", true).put("profile", storage.saveSshProfile(p))
                } catch (e: Exception) {
                    JSONObject().put("success", false).put("error", e.message ?: Msg.t("sshInvalidFormat"))
                }
            }

            // ---------------- WireGuard ----------------
            "wgImport" -> {
                val opts = args.optJSONObject(0) ?: JSONObject()
                var text = opts.optString("text", "")
                var name = opts.optString("name", "")
                if (text.isBlank()) {
                    val picked = onPickOvpnFile() ?: return JSONObject().put("success", false).put("canceled", true)
                    if (picked.second.isBlank()) return JSONObject().put("success", false).put("canceled", true)
                    if (picked.second.length > 64 * 1024) return JSONObject().put("success", false).put("error", Msg.t("wgFileTooLarge"))
                    text = picked.second
                    if (name.isBlank()) name = picked.first.removeSuffix(".conf")
                }
                importWireguardText(text, name)
            }

            "tunnelRename" -> {
                val p = args.optJSONObject(0) ?: JSONObject()
                val prof = storage.renameTunnel(p.optString("kind"), p.optString("id"), p.optString("name"))
                if (prof != null) JSONObject().put("success", true).put("profile", prof)
                else JSONObject().put("success", false).put("error", Msg.t("profileNotFound"))
            }

            "tunnelDelete" -> {
                val p = args.optJSONObject(0) ?: JSONObject()
                val kind = p.optString("kind")
                val id = p.optString("id")
                // deleting the profile that is connected right now: disconnect first
                val st = storage.loadState()
                val selKey = if (kind == "ssh") "selectedSshId" else "selectedWireguardId"
                if (VpnStateHolder.phase.value != "disconnected" && st.optString("vpnType") == kind && st.optString(selKey) == id) {
                    onRequestVpnDisconnect()
                }
                val sel = storage.deleteTunnel(kind, id)
                if (sel == null) JSONObject().put("success", false)
                else JSONObject().put("success", true).put("selectedId", sel)
            }

            // One entry point for paste / QR / file: detects the config type
            "importConfigText" -> {
                val p = args.optJSONObject(0) ?: JSONObject()
                val text = p.optString("text", "")
                val fileName = p.optString("fileName", "")
                val name = p.optString("name", "")
                if (text.isBlank()) return JSONObject().put("success", false).put("error", Msg.t("fileEmpty"))
                if (text.length > TunnelProfiles.MAX_TEXT) return JSONObject().put("success", false).put("error", Msg.t("fileTooLarge"))
                val base = fileName.substringAfterLast('/').replace(Regex("\\.(ovpn|conf|txt)$", RegexOption.IGNORE_CASE), "")
                when (val kind = TunnelProfiles.detectKind(text, fileName)) {
                    "wireguard" -> importWireguardText(text, name.ifBlank { base }).put("kind", kind)
                    "openvpn" -> try {
                        JSONObject().put("kind", kind).put("success", true)
                            .put("profile", storage.importOpenvpnProfile(text, name.ifBlank { base }, p.optString("username", ""), p.optString("password", "")))
                    } catch (e: Exception) {
                        JSONObject().put("kind", kind).put("success", false).put("error", e.message ?: Msg.t("ovpnInvalid"))
                    }
                    "ssh" -> {
                        val d = TunnelProfiles.parseSshText(text.trim())
                        if (d == null) JSONObject().put("kind", kind).put("success", false).put("error", Msg.t("sshInvalidFormat"))
                        else JSONObject().put("kind", kind).put("success", true).put("draft", JSONObject().apply {
                            put("name", d.name.ifBlank { name })
                            put("host", d.host)
                            put("port", d.port)
                            put("udpgwPort", d.udpgwPort)
                            put("username", d.username)
                            put("password", d.password)
                        })
                    }
                    "links" -> JSONObject().put("kind", kind).put("success", true).put("servers", V2RayParser.parseBatch(text, Msg.t("groupCustom")))
                    else -> JSONObject().put("success", false).put("error", Msg.t("unknownConfigType"))
                }
            }

            else -> throw IllegalArgumentException("Unknown bridge method: $method")
        }
    }

    private fun importWireguardText(text: String, name: String): JSONObject = try {
        val w = TunnelProfiles.parseWgConf(text) ?: TunnelProfiles.parseWgUri(text.trim())
        JSONObject().put("success", true).put("profile", storage.importWireguard(TunnelProfiles.validateWg(w), name))
    } catch (e: Exception) {
        JSONObject().put("success", false).put("error", e.message ?: Msg.t("wgInvalid"))
    }

    private fun appVersion(): String = try {
        context.packageManager.getPackageInfo(context.packageName, 0).versionName ?: ""
    } catch (_: Exception) {
        ""
    }

    private fun sendReply(id: String, ok: Boolean, result: Any?, error: String?) {
        val msg = JSONObject().apply {
            put("type", "reply")
            put("id", id)
            put("ok", ok)
            if (ok) put("result", result ?: JSONObject.NULL)
            if (error != null) put("error", error)
        }
        dispatchToWebView(msg)
    }

    fun pushEvent(channel: String, data: Any?) {
        val msg = JSONObject().apply {
            put("type", "event")
            put("channel", channel)
            put("data", data ?: JSONObject.NULL)
        }
        dispatchToWebView(msg)
    }

    private fun dispatchToWebView(msg: JSONObject) {
        val proxy = replyProxy
        val wv = attachedWebView
        val payload = msg.toString()
        scope.launch(Dispatchers.Main) {
            try {
                if (proxy != null) {
                    proxy.postMessage(payload)
                } else if (wv != null && wv.url?.startsWith(ASSET_ORIGIN) == true) {
                    wv.evaluateJavascript(
                        "window.__infinixOnNativeMsg && window.__infinixOnNativeMsg($payload);",
                        null
                    )
                }
            } catch (_: Exception) {
            }
        }
    }

    private fun formatPing(ms: Int): Pair<String, String> = when {
        ms < 0 -> Msg.t("pingTimeout") to "#ef4444"
        ms < 150 -> "${ms}ms" to "#10b981"
        ms < 350 -> "${ms}ms" to "#f59e0b"
        else -> "${ms}ms" to "#ef4444"
    }

    private fun checkCoreUpdatesFromGitHub(): JSONObject {
        val current = coreEngine.getInstalledCoreVersions()
        val curSb = current.optString("singbox", "bundled")
        val curXray = current.optString("xray", "bundled")
        val rulesVerFile = java.io.File(context.filesDir, "xray-assets/.rules-version")
        val curRules = if (rulesVerFile.exists()) rulesVerFile.readText().trim() else ""

        val client = okhttp3.OkHttpClient.Builder()
            .connectTimeout(8, java.util.concurrent.TimeUnit.SECONDS)
            .readTimeout(10, java.util.concurrent.TimeUnit.SECONDS)
            .build()

        fun fetchTag(repo: String): String {
            return try {
                val req = okhttp3.Request.Builder()
                    .url("https://api.github.com/repos/$repo/releases/latest")
                    .header("User-Agent", "InfinixClient-Android")
                    .build()
                client.newCall(req).execute().use { resp ->
                    if (!resp.isSuccessful) return "unknown"
                    val obj = JSONObject(resp.body?.string() ?: "{}")
                    obj.optString("tag_name", "unknown").removePrefix("v")
                }
            } catch (_: Exception) {
                "unknown"
            }
        }

        val latestSb = fetchTag("SagerNet/sing-box")
        val latestXrayLib = fetchTag("2dust/AndroidLibXrayLite")
        val latestRules = fetchTag("Loyalsoldier/v2ray-rules-dat")
        val rulesUpToDate = curRules.isNotEmpty() && (latestRules == "unknown" || curRules == latestRules)
        val sbUpdatable = !curSb.startsWith("missing") && latestSb != "unknown" && !curSb.contains(latestSb) && !rulesUpToDate
        val xrayUpdatable = !rulesUpToDate && (
            (latestRules != "unknown" && curRules != latestRules) ||
                (latestXrayLib != "unknown" && !curXray.contains(latestXrayLib))
            )

        return JSONObject().apply {
            put("success", true)
            put("singbox", JSONObject().apply {
                put("current", if (curRules.isNotEmpty()) "$curSb ($curRules)" else curSb)
                put("latest", latestSb)
                put("hasUpdate", sbUpdatable)
                put("downloadUrl", "https://github.com/SagerNet/sing-box/releases/latest")
            })
            put("xray", JSONObject().apply {
                put("current", if (curRules.isNotEmpty()) "$curXray (rules $curRules)" else curXray)
                put("latest", if (latestRules != "unknown") "$latestXrayLib (rules $latestRules)" else latestXrayLib)
                put("hasUpdate", xrayUpdatable)
                put("downloadUrl", "https://github.com/Loyalsoldier/v2ray-rules-dat/releases/latest")
            })
        }
    }

    private fun performAndroidCoreRulesUpdate(coreType: String): JSONObject {
        return try {
            val client = okhttp3.OkHttpClient.Builder()
                .connectTimeout(12, java.util.concurrent.TimeUnit.SECONDS)
                .readTimeout(60, java.util.concurrent.TimeUnit.SECONDS)
                .build()
            val assetDir = java.io.File(context.filesDir, "xray-assets").apply { mkdirs() }
            val latestTag = try {
                val tagReq = okhttp3.Request.Builder()
                    .url("https://api.github.com/repos/Loyalsoldier/v2ray-rules-dat/releases/latest")
                    .header("User-Agent", "InfinixClient-Android")
                    .build()
                client.newCall(tagReq).execute().use { r ->
                    if (r.isSuccessful) JSONObject(r.body?.string() ?: "{}").optString("tag_name", "latest").removePrefix("v")
                    else "latest"
                }
            } catch (_: Exception) {
                "latest"
            }

            val files = listOf("geoip.dat", "geosite.dat")
            files.forEachIndexed { idx, fileName ->
                val pctStart = if (idx == 0) 15 else 55
                pushEvent("core-update-progress", JSONObject().put("coreType", coreType).put("progress", pctStart))
                val req = okhttp3.Request.Builder()
                    .url("https://github.com/Loyalsoldier/v2ray-rules-dat/releases/latest/download/$fileName")
                    .header("User-Agent", "InfinixClient-Android")
                    .build()
                // Official checksum published next to each file in the release
                val expectedSha = client.newCall(
                    okhttp3.Request.Builder()
                        .url("https://github.com/Loyalsoldier/v2ray-rules-dat/releases/latest/download/$fileName.sha256sum")
                        .header("User-Agent", "InfinixClient-Android")
                        .build()
                ).execute().use { r ->
                    if (!r.isSuccessful) throw IllegalStateException("Checksum unavailable for $fileName (HTTP ${r.code})")
                    (r.body?.string() ?: "").trim().split(Regex("\\s+")).firstOrNull()?.lowercase().orEmpty()
                }
                if (!Regex("^[0-9a-f]{64}$").matches(expectedSha)) throw IllegalStateException("Invalid checksum for $fileName")

                client.newCall(req).execute().use { resp ->
                    if (!resp.isSuccessful) throw IllegalStateException("HTTP ${resp.code} for $fileName")
                    val tmp = java.io.File(assetDir, "$fileName.tmp")
                    val digest = java.security.MessageDigest.getInstance("SHA-256")
                    var total = 0L
                    resp.body?.byteStream()?.use { input ->
                        tmp.outputStream().use { output ->
                            val buf = ByteArray(64 * 1024)
                            while (true) {
                                val n = input.read(buf)
                                if (n < 0) break
                                total += n
                                if (total > 100L * 1024L * 1024L) throw IllegalStateException("$fileName is too large")
                                digest.update(buf, 0, n)
                                output.write(buf, 0, n)
                            }
                        }
                    }
                    val actualSha = digest.digest().joinToString("") { "%02x".format(it) }
                    if (tmp.length() < 1024 || actualSha != expectedSha) {
                        tmp.delete()
                        throw IllegalStateException("Downloaded $fileName failed SHA-256 verification")
                    }
                    val dest = java.io.File(assetDir, fileName)
                    if (!tmp.renameTo(dest)) {
                        dest.delete()
                        if (!tmp.renameTo(dest)) throw IllegalStateException("Could not install $fileName")
                    }
                }
                val pctEnd = if (idx == 0) 50 else 95
                pushEvent("core-update-progress", JSONObject().put("coreType", coreType).put("progress", pctEnd))
            }
            java.io.File(assetDir, ".rules-version").writeText(latestTag)
            pushEvent("core-update-progress", JSONObject().put("coreType", coreType).put("progress", 100))
            val cur = coreEngine.getInstalledCoreVersions().optString(coreType, "bundled")
            JSONObject().apply {
                put("success", true)
                put("version", "$cur (rules $latestTag)")
            }
        } catch (e: Exception) {
            JSONObject().apply {
                put("success", false)
                put("error", e.message ?: Msg.t("updFailed"))
            }
        }
    }
}
