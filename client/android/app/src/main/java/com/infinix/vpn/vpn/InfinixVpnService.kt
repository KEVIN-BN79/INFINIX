package com.infinix.vpn.vpn

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.net.VpnService
import android.os.Build
import android.os.ParcelFileDescriptor
import androidx.core.app.NotificationCompat
import com.infinix.vpn.MainActivity
import com.infinix.vpn.R
import com.infinix.vpn.core.LogRedactor
import com.infinix.vpn.core.Msg
import com.infinix.vpn.core.SecureStorage
import com.infinix.vpn.core.UsageTracker
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.withLock
import org.json.JSONArray
import org.json.JSONObject

object VpnStateHolder {
    private val _phase = MutableStateFlow("disconnected")
    val phase: StateFlow<String> = _phase

    private val _connectedAt = MutableStateFlow<Long?>(null)
    val connectedAt: StateFlow<Long?> = _connectedAt

    private val stateListeners = mutableListOf<(JSONObject) -> Unit>()
    private val trafficListeners = mutableListOf<(JSONObject) -> Unit>()
    private val usageListeners = mutableListOf<(JSONArray) -> Unit>()

    @Volatile
    private var pendingConnectDeferred: kotlinx.coroutines.CompletableDeferred<JSONObject>? = null

    fun beginConnectAttempt(): kotlinx.coroutines.CompletableDeferred<JSONObject> {
        pendingConnectDeferred?.cancel()
        val d = kotlinx.coroutines.CompletableDeferred<JSONObject>()
        pendingConnectDeferred = d
        return d
    }

    fun updatePhase(
        phase: String,
        error: String? = null,
        server: JSONObject? = null,
        vpnType: String? = null
    ) {
        _phase.value = phase
        if (phase == "connected" && _connectedAt.value == null) {
            _connectedAt.value = System.currentTimeMillis()
        } else if (phase == "disconnected") {
            _connectedAt.value = null
        }

        if (phase == "connected") {
            pendingConnectDeferred?.complete(
                JSONObject().apply {
                    put("success", true)
                    _connectedAt.value?.let { put("connectedAt", it) }
                    if (server != null) put("server", server)
                    if (vpnType != null) put("vpnType", vpnType)
                }
            )
            pendingConnectDeferred = null
        } else if (phase == "disconnected") {
            pendingConnectDeferred?.complete(
                JSONObject().apply {
                    put("success", false)
                    put("error", error ?: "Connection failed")
                }
            )
            pendingConnectDeferred = null
        }

        // Do not emit "connecting" over state-change because app.js treats connected=false + reconnecting=false as disconnected
        if (phase == "connecting") return

        val payload = JSONObject().apply {
            put("connected", phase == "connected")
            put("reconnecting", phase == "reconnecting")
            put("phase", phase)
            _connectedAt.value?.let { put("connectedAt", it) }
            if (error != null) put("error", error)
            if (server != null) put("server", server)
            if (vpnType != null) put("vpnType", vpnType)
        }
        val snapshot = synchronized(stateListeners) { stateListeners.toList() }
        snapshot.forEach { it(payload) }
    }

    fun emitTraffic(upSpeed: Long, downSpeed: Long, totalUp: Long, totalDown: Long) {
        val snapshot = synchronized(trafficListeners) { trafficListeners.toList() }
        if (snapshot.isEmpty()) return
        val payload = JSONObject().apply {
            put("upSpeed", upSpeed)
            put("downSpeed", downSpeed)
            put("totalUp", totalUp)
            put("totalDown", totalDown)
            put("upSpeedStr", "${formatBytes(upSpeed)}/s")
            put("downSpeedStr", "${formatBytes(downSpeed)}/s")
            put("upTotalStr", formatBytes(totalUp))
            put("downTotalStr", formatBytes(totalDown))
        }
        snapshot.forEach { it(payload) }
    }

    fun emitUsage(days: JSONArray) {
        val snapshot = synchronized(usageListeners) { usageListeners.toList() }
        snapshot.forEach { it(days) }
    }

    private fun formatBytes(bytes: Long): String {
        val b = bytes.coerceAtLeast(0L)
        return when {
            b < 1024L -> "$b B"
            b < 1024L * 1024L -> String.format(java.util.Locale.US, "%.1f KB", b / 1024.0)
            b < 1024L * 1024L * 1024L -> String.format(java.util.Locale.US, "%.1f MB", b / (1024.0 * 1024.0))
            else -> String.format(java.util.Locale.US, "%.2f GB", b / (1024.0 * 1024.0 * 1024.0))
        }
    }

    fun addStateListener(l: (JSONObject) -> Unit) = synchronized(stateListeners) { stateListeners.add(l) }
    fun removeStateListener(l: (JSONObject) -> Unit) = synchronized(stateListeners) { stateListeners.remove(l) }
    fun addTrafficListener(l: (JSONObject) -> Unit) = synchronized(trafficListeners) { trafficListeners.add(l) }
    fun removeTrafficListener(l: (JSONObject) -> Unit) = synchronized(trafficListeners) { trafficListeners.remove(l) }
    fun addUsageListener(l: (JSONArray) -> Unit) = synchronized(usageListeners) { usageListeners.add(l) }
    fun removeUsageListener(l: (JSONArray) -> Unit) = synchronized(usageListeners) { usageListeners.remove(l) }
}

class InfinixVpnService : VpnService() {

    companion object {
        const val ACTION_START = "com.infinix.vpn.action.START"
        const val ACTION_STOP = "com.infinix.vpn.action.STOP"
        private const val CHANNEL_ID = "infinix_vpn_tunnel"
        private const val NOTIFICATION_ID = 1001
    }

    private val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private lateinit var storage: SecureStorage
    private lateinit var usageTracker: UsageTracker
    private lateinit var coreEngine: CoreEngine
    private lateinit var openVpnEngine: OpenVpnEngine
    private var tunInterface: ParcelFileDescriptor? = null
    private var networkCallback: ConnectivityManager.NetworkCallback? = null
    private var usageJob: Job? = null
    private var prevRecordedUp = 0L
    private var prevRecordedDown = 0L
    @Volatile
    private var isStopping = false

    override fun onCreate() {
        super.onCreate()
        storage = SecureStorage(this)
        usageTracker = UsageTracker.get(this)
        coreEngine = CoreEngine(this, this)
        openVpnEngine = OpenVpnEngine(this)
        createNotificationChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        lastStartId = startId
        when (intent?.action) {
            ACTION_STOP -> {
                connectGen.incrementAndGet() // cancels a connect attempt that is still trying servers
                stopVpn()
                return START_NOT_STICKY
            }
            ACTION_START, null -> {
                startForegroundCompat(getString(R.string.vpn_connecting_title))
                // One attempt at a time: a newer request (connect again, other server, other client type) makes the
                // running attempt give up at its next step. Before this, two attempts ran in parallel on the same
                // ports / core and stopped each other's core, so NOTHING could connect ("Read timed out").
                val gen = connectGen.incrementAndGet()
                serviceScope.launch {
                    startMutex.withLock {
                        if (gen == connectGen.get()) startVpn(gen)
                    }
                }
                return START_STICKY
            }
            else -> return START_NOT_STICKY
        }
    }

    private val connectGen = java.util.concurrent.atomic.AtomicInteger(0)

    /**
     * stopSelf(lastStartId) instead of stopSelf(): if a newer start request is already queued (connect pressed again,
     * other server) the service stays alive. A plain stopSelf() dropped that queued startForegroundService() call and
     * Android killed the app with ForegroundServiceDidNotStartInTimeException.
     */
    @Volatile
    private var lastStartId = 0
    private val startMutex = kotlinx.coroutines.sync.Mutex()

    @Volatile
    private var activeGen = 0

    private fun isStale(gen: Int) = gen != connectGen.get()

    /** Releases everything of the previous session (engines, TUN, callbacks) without stopping the service. */
    private fun teardownForRestart() {
        usageJob?.cancel()
        usageJob = null
        tunnelWatchJob?.cancel()
        tunnelWatchJob = null
        openVpnEngine.stop()
        coreEngine.stop()
        sshTunnel?.stop()
        wgTrafficJob?.cancel()
        wireGuard.stop()
        sshTunnel = null
        networkCallback?.let { cb ->
            try {
                (getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager).unregisterNetworkCallback(cb)
            } catch (_: Exception) {
            }
            networkCallback = null
        }
        try {
            tunInterface?.close()
        } catch (_: Exception) {
        }
        tunInterface = null
    }

    private fun startVpn(gen: Int) {
        isStopping = false
        activeGen = gen
        teardownForRestart()
        VpnStateHolder.updatePhase("connecting")
        val state = storage.loadState()
        val vpnType = state.optString("vpnType", "v2ray")

        if (vpnType == "openvpn") {
            // Pure OpenVPN mode: stop V2Ray completely, disable all V2Ray/Iran bypass rules
            coreEngine.stop()
            try {
                tunInterface?.close()
            } catch (_: Exception) {
            }
            tunInterface = null

            val ovpnId = state.optString("selectedOpenvpnId", "")
            val ovpnData = storage.getOpenvpnConfigForConnect(ovpnId)
            if (ovpnData == null) {
                LogRedactor.append("[OpenVPN] No OpenVPN profile found")
                VpnStateHolder.updatePhase("disconnected", Msg.t("noOvpnProfile"))
                stopForeground(STOP_FOREGROUND_REMOVE)
                stopSelf(lastStartId)
                return
            }

            registerNetworkMonitor()
            // per-app (split tunneling) mode applies to OpenVPN too; it used to always route every app
            val allowedApps = if (state.optString("mode", "tun") == "perApp") {
                val arr = state.optJSONArray("proxiedApps")
                (0 until (arr?.length() ?: 0)).mapNotNull { arr?.optString(it)?.takeIf { p -> p.isNotBlank() } }
            } else emptyList()
            openVpnEngine.start(
                profile = ovpnData.profile,
                rawConfigText = ovpnData.config,
                username = ovpnData.username,
                password = ovpnData.password,
                allowedApps = allowedApps,
                onConnected = { name ->
                    if (isStale(gen)) return@start
                    startForegroundCompat("${getString(R.string.vpn_connected_title)} • $name")
                    val wasConnected = VpnStateHolder.phase.value == "reconnecting"
                    VpnStateHolder.updatePhase("connected", server = ovpnData.profile, vpnType = "openvpn")
                    if (!wasConnected) startUsageTicker()
                },
                onReconnecting = {
                    if (!isStale(gen)) VpnStateHolder.updatePhase("reconnecting", vpnType = "openvpn")
                },
                onTraffic = { upSpeed, downSpeed, totalUp, totalDown ->
                    recordTrafficDelta(totalUp, totalDown)
                    VpnStateHolder.emitTraffic(upSpeed, downSpeed, totalUp, totalDown)
                },
                onError = { err ->
                    if (!isStale(gen)) {
                        VpnStateHolder.updatePhase("disconnected", err)
                        stopVpn()
                    }
                }
            )
            return
        }

        // V2Ray mode: ensure OpenVPN is stopped first
        openVpnEngine.stop()

        if (vpnType == "ssh" || vpnType == "wireguard") {
            startTunnelVpn(state, vpnType, gen)
            return
        }

        val selectedId = state.optString("selectedServerId", "")
        val serversArr = state.optJSONArray("servers")
        val candidates = mutableListOf<JSONObject>()
        var primaryServer: JSONObject? = null
        if (serversArr != null) {
            for (i in 0 until serversArr.length()) {
                val s = serversArr.optJSONObject(i) ?: continue
                if (s.optString("id") == selectedId) {
                    primaryServer = s
                } else {
                    candidates.add(s)
                }
            }
        }
        if (primaryServer == null && candidates.isNotEmpty()) {
            primaryServer = candidates.removeAt(0)
        }
        if (primaryServer == null) {
            LogRedactor.append("[Client] No server selected")
            VpnStateHolder.updatePhase("disconnected", Msg.t("noServerSelected"))
            stopSelf(lastStartId)
            return
        }

        // Google Play Client policy: only encrypted connections (see ConfigBuilder.isEncrypted)
        if (!com.infinix.vpn.core.ConfigBuilder.isEncrypted(primaryServer)) {
            LogRedactor.append("[Client] Refused unencrypted config: ${primaryServer.optString("tag")}")
            VpnStateHolder.updatePhase("disconnected", Msg.t("unencryptedBlocked"))
            stopSelf(lastStartId)
            return
        }
        candidates.removeAll { !com.infinix.vpn.core.ConfigBuilder.isEncrypted(it) }

        // Order fallback candidates: if primary is an info header row, skip it; prioritize modern transports (httpupgrade/xhttp/ws/reality/tls) in the same group
        val primaryGroup = primaryServer.optString("group", "")
        fun transportScore(s: JSONObject): Int {
            val tr = s.optString("transportType", "tcp").lowercase()
            val sec = s.optString("security", "none").lowercase()
            val lat = s.optInt("latency", 0)
            val latBonus = if (lat in 1..1500) 10 else 0
            return latBonus + when {
                tr in setOf("xhttp", "splithttp", "httpupgrade") -> 5
                tr in setOf("ws", "grpc") -> 4
                sec == "reality" -> 3
                sec == "tls" -> 2
                else -> 1
            }
        }
        val orderedCandidates = buildList {
            // The server the user picked is always tried first. Subscription "status" rows (e.g. "✅ name | ⏳ 70 Day |
            // 🔋 63 GB") are often real, working servers, so they are only skipped as automatic fallbacks.
            add(primaryServer)
            val sameGroup = candidates
                .filter { it.optString("group", "") == primaryGroup && !looksLikeInfoRow(it.optString("tag", "")) }
                .sortedByDescending { transportScore(it) }
            val otherServers = candidates
                .filter { it.optString("group", "") != primaryGroup && !looksLikeInfoRow(it.optString("tag", "")) }
                .sortedByDescending { transportScore(it) }
            addAll(sameGroup)
            addAll(otherServers)
        }.take(5) // each try can take ~10 s; keep the whole attempt inside the UI's connect timeout

        val mode = state.optString("mode", "tun")
        val proxiedApps = mutableListOf<String>()
        if (mode == "perApp") {
            val arr = state.optJSONArray("proxiedApps")
            if (arr != null) {
                for (i in 0 until arr.length()) {
                    arr.optString(i).takeIf { it.isNotBlank() }?.let { proxiedApps.add(it) }
                }
            }
        }

        val tunFd = buildTunInterface(mode == "perApp", proxiedApps)
        if (tunFd == null) {
            LogRedactor.append("[Client] Failed to establish TUN interface")
            VpnStateHolder.updatePhase("disconnected", Msg.t("tunCreateFailed"))
            stopSelf(lastStartId)
            return
        }
        tunInterface = tunFd
        registerNetworkMonitor()

        val coreType = state.optString("coreType", "singbox")
        var lastError = Msg.t("serverNoResponse")
        // The UI waits 60 s for the result: only start another fallback server while it can still finish in time
        // (one try = core start + up to ~25 s of probes).
        val startedAt = System.currentTimeMillis()
        var tried = 0

        for (candidateServer in orderedCandidates) {
            if (isStale(gen)) {
                coreEngine.stop()
                return
            }
            if (tried > 0 && System.currentTimeMillis() - startedAt > 30_000) break
            tried++
            val ok = coreEngine.start(
                coreType = coreType,
                server = candidateServer,
                userSettings = state,
                tunFd = tunFd,
                scope = serviceScope,
                onTraffic = { upSpeed, downSpeed, totalUp, totalDown ->
                    recordTrafficDelta(totalUp, totalDown)
                    VpnStateHolder.emitTraffic(upSpeed, downSpeed, totalUp, totalDown)
                },
                onError = { err ->
                    lastError = err
                }
            )
            if (isStale(gen)) {
                // a newer connect / disconnect arrived while this server was being tested
                coreEngine.stop()
                return
            }
            if (ok) {
                val candId = candidateServer.optString("id")
                if (candId != selectedId) {
                    storage.savePatch(JSONObject().put("selectedServerId", candId))
                    LogRedactor.append("[Client] Auto-switched to working server: ${candidateServer.optString("tag")}")
                }
                val tag = candidateServer.optString("tag", "Server")
                startForegroundCompat("${getString(R.string.vpn_connected_title)} • $tag")
                VpnStateHolder.updatePhase("connected", server = candidateServer, vpnType = "v2ray")
                startUsageTicker()
                return
            }
        }

        if (isStale(gen)) return
        VpnStateHolder.updatePhase("disconnected", if (tried > 1) "${Msg.t("allServersFailed")} ($lastError)" else lastError)
        stopVpn()
    }

    // ---------------- SSH Direct / WireGuard ----------------
    @Volatile
    private var sshTunnel: SshTunnel? = null
    private var tunnelWatchJob: Job? = null

    private fun failTunnel(msg: String) {
        if (isStale(activeGen)) return // a newer attempt owns the service now: don't tear it down
        LogRedactor.append("[Client] $msg")
        VpnStateHolder.updatePhase("disconnected", msg)
        stopVpn()
    }

    /** Starts SshTunnel for an SSH profile; returns the Xray "server" object or null (error already logged). */
    private fun startSsh(data: SecureStorage.TunnelConnectData): JSONObject? {
        val p = data.profile
        val pw = data.secret.optString("password", "")
        if (pw.isEmpty()) {
            failTunnel(Msg.t("sshNoPassword"))
            return null
        }
        val t = SshTunnel(
            host = p.optString("host"),
            port = p.optInt("port", 22),
            username = p.optString("username"),
            password = pw,
            udpgwPort = p.optInt("udpgwPort", 0),
            pinnedHostKey = p.optString("hostKey", ""),
            onNewHostKey = { fp -> storage.setSshHostKey(p.optString("id"), fp) }
        )
        if (!t.start()) {
            failTunnel(t.lastError)
            return null
        }
        sshTunnel = t
        return sshServerJson(p, t)
    }

    /** Xray outbound target for an SSH session (never sent to the WebView: see [publicTunnel]). */
    private fun sshServerJson(p: JSONObject, t: SshTunnel) = JSONObject().apply {
        put("id", p.optString("id"))
        put("tag", p.optString("name"))
        put("protocol", "ssh")
        put("server", p.optString("host"))
        put("serverPort", p.optInt("port"))
        put("localSocksPort", t.localPort)
        put("localSocksUser", t.localUser)
        put("localSocksPass", t.localPass)
    }

    private fun wgServer(data: SecureStorage.TunnelConnectData): JSONObject? {
        val p = data.profile
        val key = data.secret.optString("privateKey", "")
        if (key.isEmpty()) {
            failTunnel(Msg.t("wgNoPrivateKey"))
            return null
        }
        return JSONObject().apply {
            put("id", p.optString("id"))
            put("tag", p.optString("name"))
            put("protocol", "wireguard")
            put("server", p.optString("host"))
            put("serverPort", p.optInt("port", 51820))
            put("wgPrivateKey", key)
            put("wgPreSharedKey", data.secret.optString("preSharedKey", ""))
            put("wgPublicKey", p.optString("publicKey"))
            put("wgAddresses", p.optJSONArray("addresses") ?: JSONArray())
            put("wgMtu", p.optInt("mtu", 0))
            put("wgKeepalive", p.optInt("keepalive", 0))
            p.optJSONArray("reserved")?.let { put("wgReserved", it) }
        }
    }

    /** What the WebView may see about the active tunnel (never keys / passwords). */
    private fun publicTunnel(s: JSONObject) = JSONObject().apply {
        put("id", s.optString("id"))
        put("tag", s.optString("tag"))
        put("protocol", s.optString("protocol"))
        put("server", s.optString("server"))
        put("serverPort", s.optInt("serverPort"))
    }

    private val wireGuardLazy = lazy { WireGuardEngine(this) }
    private val wireGuard by wireGuardLazy
    private var wgTrafficJob: Job? = null

    private fun startWireGuardTrafficPoller() {
        wgTrafficJob?.cancel()
        wgTrafficJob = serviceScope.launch {
            var prevRx = 0L
            var prevTx = 0L
            while (isActive && wireGuard.isUp) {
                delay(1000)
                val (rx, tx) = wireGuard.traffic() ?: continue
                recordTrafficDelta(tx, rx)
                VpnStateHolder.emitTraffic((tx - prevTx).coerceAtLeast(0), (rx - prevRx).coerceAtLeast(0), tx, rx)
                prevRx = rx
                prevTx = tx
            }
        }
    }

    private fun startTunnelVpn(state: JSONObject, kind: String, gen: Int) {
        val data = storage.getTunnelForConnect(kind)
        if (data == null) {
            failTunnel(Msg.t(if (kind == "ssh") "noSshProfile" else "noWgProfile"))
            return
        }
        val mode = state.optString("mode", "tun")
        val proxiedApps = mutableListOf<String>()
        if (mode == "perApp") {
            val arr = state.optJSONArray("proxiedApps")
            if (arr != null) for (i in 0 until arr.length()) arr.optString(i).takeIf { it.isNotBlank() }?.let { proxiedApps.add(it) }
        }

        if (kind == "wireguard") {
            // official wireguard-android backend: it creates and owns its own Client interface
            val key = data.secret.optString("privateKey", "")
            if (key.isEmpty()) {
                failTunnel(Msg.t("wgNoPrivateKey"))
                return
            }
            val err = wireGuard.start(data.profile, data.secret, if (mode == "perApp") proxiedApps else emptyList()) { isStale(gen) }
            if (isStale(gen)) {
                wireGuard.stop()
                return
            }
            if (err != null) {
                failTunnel(err)
                return
            }
            val pub = JSONObject().apply {
                put("id", data.profile.optString("id"))
                put("tag", data.profile.optString("name"))
                put("protocol", "wireguard")
                put("server", data.profile.optString("host"))
                put("serverPort", data.profile.optInt("port"))
            }
            startForegroundCompat("${getString(R.string.vpn_connected_title)} • ${pub.optString("tag")}")
            VpnStateHolder.updatePhase("connected", server = pub, vpnType = "wireguard")
            startUsageTicker()
            startWireGuardTrafficPoller()
            return
        }

        val tunFd = buildTunInterface(mode == "perApp", proxiedApps)
        if (tunFd == null) {
            failTunnel(Msg.t("tunCreateFailed"))
            return
        }
        tunInterface = tunFd
        registerNetworkMonitor()

        val server = (if (kind == "ssh") startSsh(data) else wgServer(data)) ?: return
        if (isStale(gen)) return
        var lastError = Msg.t("serverNoResponse")
        val ok = coreEngine.start(
            coreType = "xray",
            server = server,
            userSettings = state,
            tunFd = tunFd,
            scope = serviceScope,
            onTraffic = { upSpeed, downSpeed, totalUp, totalDown ->
                recordTrafficDelta(totalUp, totalDown)
                VpnStateHolder.emitTraffic(upSpeed, downSpeed, totalUp, totalDown)
            },
            onError = { err -> lastError = err }
        )
        if (!ok) {
            failTunnel(lastError)
            return
        }
        if (isStale(gen)) {
            coreEngine.stop()
            return
        }
        val pub = publicTunnel(server)
        startForegroundCompat("${getString(R.string.vpn_connected_title)} • ${pub.optString("tag")}")
        VpnStateHolder.updatePhase("connected", server = pub, vpnType = kind)
        startUsageTicker()
        if (kind == "ssh") watchSsh(state, data, tunFd)
    }

    /**
     * SSH sessions drop on network changes. The TUN stays up meanwhile (traffic is held, never sent outside
     * the tunnel) and the session + core are rebuilt; after 5 failed tries the client is stopped.
     */
    private fun watchSsh(state: JSONObject, data: SecureStorage.TunnelConnectData, tunFd: ParcelFileDescriptor) {
        tunnelWatchJob?.cancel()
        tunnelWatchJob = serviceScope.launch {
            while (isActive && !isStopping) {
                delay(5000)
                if (sshTunnel?.isAlive == true || isStopping) continue
                LogRedactor.append("[SSH] Connection lost — reconnecting (traffic is held until the tunnel is back)")
                VpnStateHolder.updatePhase("reconnecting", vpnType = "ssh")
                var restored = false
                for (attempt in 1..5) {
                    if (isStopping) return@launch
                    coreEngine.stop()
                    sshTunnel?.stop()
                    sshTunnel = null
                    val fresh = storage.getTunnelForConnect("ssh") ?: data
                    val server = startSshQuiet(fresh)
                    if (server != null && coreEngine.start("xray", server, state, tunFd, serviceScope,
                            { u, d, tu, td -> recordTrafficDelta(tu, td); VpnStateHolder.emitTraffic(u, d, tu, td) }, { })
                    ) {
                        VpnStateHolder.updatePhase("connected", server = publicTunnel(server), vpnType = "ssh")
                        restored = true
                        break
                    }
                    if (sshTunnel?.hostKeyMismatch == true) break
                    delay(3000L * attempt)
                }
                if (!restored) {
                    failTunnel(sshTunnel?.lastError?.takeIf { it.isNotEmpty() } ?: Msg.t("sshLost"))
                    return@launch
                }
            }
        }
    }

    private fun startSshQuiet(data: SecureStorage.TunnelConnectData): JSONObject? {
        val p = data.profile
        val t = SshTunnel(
            p.optString("host"), p.optInt("port", 22), p.optString("username"), data.secret.optString("password", ""),
            p.optInt("udpgwPort", 0), p.optString("hostKey", ""), { fp -> storage.setSshHostKey(p.optString("id"), fp) }
        )
        sshTunnel = t
        if (!t.start()) return null
        return sshServerJson(p, t)
    }

    private fun looksLikeInfoRow(tag: String): Boolean {
        val lower = tag.lowercase()
        return (lower.contains("gb/") || lower.contains("day") || lower.contains("expire")) &&
            (tag.contains("⏳") || tag.contains("🔋") || tag.contains("✅"))
    }

    private fun buildTunInterface(perApp: Boolean, allowedApps: List<String>): ParcelFileDescriptor? {
        return try {
            val builder = Builder()
                .setSession("INFINIX Client")
                .setMtu(1500)
                // IPv4 only, on purpose. Android blocks every address family the client does not configure
                // (VpnService.Builder#allowFamily docs), so IPv6 can't leak AND fails instantly for apps. The old
                // fake IPv6 address + ::/0 route made Chrome/YouTube prefer IPv6; hev accepted those TCP connections,
                // Xray then dropped them, and apps never fell back to IPv4 → "connected but nothing opens".
                .addAddress("172.19.0.1", 30)
                .addRoute("0.0.0.0", 0)
                .addDnsServer("1.1.1.1")
                .addDnsServer("8.8.8.8")
                .setBlocking(false)

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                builder.setMetered(false)
            }

            if (perApp && allowedApps.isNotEmpty()) {
                var addedCount = 0
                for (pkg in allowedApps) {
                    if (pkg != packageName) {
                        try {
                            builder.addAllowedApplication(pkg)
                            addedCount++
                        } catch (_: Exception) {
                        }
                    }
                }
                LogRedactor.append("[Client] Per-app Split Tunneling active for $addedCount apps")
            } else {
                // Prevent routing loop from our own app sockets
                builder.addDisallowedApplication(packageName)
            }

            builder.establish()
        } catch (e: Exception) {
            LogRedactor.append("[Client] TUN establish error: ${e.message}")
            null
        }
    }

    /**
     * Tracks the physical network under the client (never a client network). Android 12+: the single best non-Client network
     * (registerBestMatchingNetworkCallback). The old callback reacted to *every* available network, so with Wi-Fi and
     * mobile data both up the underlying network could end up being the wrong one; the default-network callback
     * can't be used either, because once the tunnel is up it reports the client itself. Android 11: the first non-Client
     * network, replaced when it is lost. A real switch is passed to OpenVPN ("network-change") so it re-protects /
     * reconnects its socket at once instead of waiting for ping-restart.
     */
    private fun registerNetworkMonitor() {
        val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        val request = NetworkRequest.Builder()
            .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            .addCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN)
            .build()
        val bestMatching = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
        val cb = object : ConnectivityManager.NetworkCallback() {
            private var current: Network? = null
            private var lastUsed: Network? = null

            private fun use(network: Network) {
                if (network == current) return
                current = network
                val previous = lastUsed
                lastUsed = network
                try {
                    setUnderlyingNetworks(arrayOf(network))
                } catch (_: Exception) {
                }
                if (previous != null && previous != network) {
                    LogRedactor.append("[Client] underlying network changed")
                    openVpnEngine.onNetworkChanged()
                }
            }

            private val available = LinkedHashSet<Network>() // Android 11 path only

            override fun onAvailable(network: Network) {
                if (bestMatching) return use(network)
                available.add(network)
                if (current == null) use(network)
            }

            override fun onLost(network: Network) {
                available.remove(network)
                if (network == current) {
                    current = null
                    if (!bestMatching) available.lastOrNull()?.let { use(it) } // e.g. Wi-Fi gone, mobile data still up
                }
            }
        }
        networkCallback = cb
        try {
            if (bestMatching) {
                cm.registerBestMatchingNetworkCallback(request, cb, android.os.Handler(android.os.Looper.getMainLooper()))
            } else {
                cm.registerNetworkCallback(request, cb)
            }
        } catch (_: Exception) {
        }
    }

    private fun recordTrafficDelta(totalUp: Long, totalDown: Long) {
        val dUp = if (totalUp >= prevRecordedUp) totalUp - prevRecordedUp else totalUp
        val dDown = if (totalDown >= prevRecordedDown) totalDown - prevRecordedDown else totalDown
        prevRecordedUp = totalUp
        prevRecordedDown = totalDown
        if (dUp > 0 || dDown > 0) {
            usageTracker.recordDelta(dDown, dUp, 0L)
        }
    }

    private fun startUsageTicker() {
        prevRecordedUp = 0L
        prevRecordedDown = 0L
        usageJob?.cancel()
        usageJob = serviceScope.launch(Dispatchers.IO) {
            var lastTickMs = System.currentTimeMillis()
            // "reconnecting" (SSH / OpenVPN) keeps counting: the old `== "connected"` ended the ticker for good after
            // the first reconnect, so the protected time stopped growing for the rest of the session.
            while (isActive && !isStopping && VpnStateHolder.phase.value.let { it == "connected" || it == "reconnecting" }) {
                delay(5000)
                val now = System.currentTimeMillis()
                val deltaSec = ((now - lastTickMs) / 1000L).coerceAtLeast(0L)
                if (deltaSec > 0) {
                    lastTickMs += deltaSec * 1000L
                    usageTracker.recordDelta(0L, 0L, deltaSec)
                    VpnStateHolder.emitUsage(usageTracker.get7Days())
                }
            }
        }
    }

    private fun stopVpn() {
        if (isStopping) return
        isStopping = true
        usageJob?.cancel()
        usageJob = null
        usageTracker.flush()
        VpnStateHolder.emitUsage(usageTracker.get7Days())
        openVpnEngine.stop()
        tunnelWatchJob?.cancel()
        tunnelWatchJob = null
        coreEngine.stop()
        sshTunnel?.stop()
        wgTrafficJob?.cancel()
        wireGuard.stop()
        sshTunnel = null
        networkCallback?.let { cb ->
            try {
                val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
                cm.unregisterNetworkCallback(cb)
            } catch (_: Exception) {
            }
            networkCallback = null
        }
        try {
            tunInterface?.close()
        } catch (_: Exception) {
        }
        tunInterface = null
        VpnStateHolder.updatePhase("disconnected")
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf(lastStartId)
    }

    override fun onRevoke() {
        LogRedactor.append("[Client] Permission revoked by system")
        stopVpn()
        super.onRevoke()
    }

    override fun onDestroy() {
        stopVpn()
        if (wireGuardLazy.isInitialized()) wireGuard.release() // its callback thread lived on after every session
        serviceScope.cancel()
        super.onDestroy()
    }

    private fun createNotificationChannel() {
        val mgr = getSystemService(NotificationManager::class.java)
        val channel = NotificationChannel(
            CHANNEL_ID,
            getString(R.string.vpn_channel_name),
            NotificationManager.IMPORTANCE_LOW
        ).apply {
            description = getString(R.string.vpn_channel_desc)
            setShowBadge(false)
        }
        mgr.createNotificationChannel(channel)
    }

    private fun startForegroundCompat(contentText: String) {
        val openIntent = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        val stopIntent = PendingIntent.getService(
            this,
            1,
            Intent(this, InfinixVpnService::class.java).setAction(ACTION_STOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )

        val notification: Notification = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_vpn_tile)
            .setContentTitle(getString(R.string.app_name))
            .setContentText(contentText)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setContentIntent(openIntent)
            .addAction(0, getString(R.string.vpn_disconnect_action), stopIntent)
            .build()

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startForeground(
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
            )
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }
}
