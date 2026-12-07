package com.infinix.vpn.vpn

import android.content.Context
import android.net.VpnService
import android.os.ParcelFileDescriptor
import com.infinix.vpn.core.ConfigBuilder
import com.infinix.vpn.core.LogRedactor
import com.infinix.vpn.core.Msg
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import java.io.File
import java.lang.reflect.Proxy
import java.net.InetSocketAddress
import java.util.concurrent.TimeUnit

class CoreEngine(
    private val context: Context,
    private val vpnService: VpnService
) {
    private var libboxService: Any? = null
    private var xrayController: Any? = null
    private var hevRunning = false
    private var trafficJob: Job? = null
    private var clashSecret: String = ""
    private var proxyUser: String = ""
    private var proxyPass: String = ""
    private var clashPort: Int = 20809
    private var totalDown = 0L
    private var totalUp = 0L

    private val httpClient = OkHttpClient.Builder()
        .connectTimeout(2, TimeUnit.SECONDS)
        .readTimeout(2, TimeUnit.SECONDS)
        .build()

    fun getInstalledCoreVersions(): JSONObject {
        val rulesVerFile = File(context.filesDir, "xray-assets/.rules-version")
        val rulesTag = if (rulesVerFile.exists()) rulesVerFile.readText().trim() else ""
        val rulesSuffix = if (rulesTag.isNotEmpty()) " (rules $rulesTag)" else ""

        // official sing-box executable bundled as jniLibs/<abi>/libsingbox.so
        val sbVersion = if (hasSingbox()) singboxVersion() else "missing"

        val xrayVersion = if (hasClass("libv2ray.Libv2ray")) {
            try {
                Class.forName("libv2ray.Libv2ray")
                    .getMethod("checkVersionX")
                    .invoke(null) as? String ?: "bundled"
            } catch (_: Exception) {
                "bundled"
            }
        } else {
            "missing"
        }

        return JSONObject().apply {
            put("singbox", "$sbVersion$rulesSuffix")
            put("xray", "$xrayVersion$rulesSuffix")
        }
    }

    fun start(
        coreType: String,
        server: JSONObject,
        userSettings: JSONObject,
        tunFd: ParcelFileDescriptor,
        scope: CoroutineScope,
        onTraffic: (upSpeed: Long, downSpeed: Long, totalUp: Long, totalDown: Long) -> Unit,
        onError: (String) -> Unit
    ): Boolean {
        stop()
        clashSecret = ConfigBuilder.generateSecret()
        // Fresh credentials for the local SOCKS/HTTP ports every session (only hev and the probe below use them):
        // other apps on the phone can no longer use the core as an open proxy. Kept out of the stored state.
        proxyUser = ConfigBuilder.generateSecret().take(16)
        proxyPass = ConfigBuilder.generateSecret()
        val settings = JSONObject(userSettings.toString())
            .put("localProxyUser", proxyUser)
            .put("localProxyPass", proxyPass)
        clashPort = settings.optInt("clashApiPort", 20809)
        totalDown = 0L
        totalUp = 0L

        val mixedPort = settings.optInt("mixedPort", 20808)
        val socksPort = mixedPort - 1
        val preferXray = coreType == "xray" ||
            server.optString("pcs", "").isNotBlank() ||
            server.optString("encryption", "").lowercase().startsWith("mlkem") ||
            server.optString("transportType", "").lowercase() in setOf("xhttp", "splithttp", "httpupgrade")

        val candidates = mutableListOf<String>()
        val proto = server.optString("protocol", "").lowercase()
        val singboxOk = hasSingbox() && ConfigBuilder.singboxSupports(server)
        if (proto == "ssh" || proto == "wireguard") {
            // SSH (local SOCKS5 of SshTunnel) is an Xray outbound
            if (hasXrayCore()) candidates.add("xray")
        } else if (coreType == "singbox" && singboxOk) {
            // the user's choice first, the other core as automatic fallback
            candidates.add("singbox")
            if (hasXrayCore()) candidates.add("xray")
        } else {
            if (coreType == "singbox" && !singboxOk) {
                LogRedactor.append("[Core] ${server.optString("tag")}: this config needs Xray (ML-KEM / XHTTP / TCP-HTTP header / pinned cert) → using Xray")
            }
            if (hasXrayCore()) candidates.add("xray")
            if (singboxOk) candidates.add("singbox")
        }

        var lastErr = "No Client core available"
        for (candidate in candidates) {
            LogRedactor.append("[Core] Starting $candidate for ${server.optString("tag", "Server")}...")
            val started = if (candidate == "xray") {
                startXray(server, settings, scope, onTraffic) { err -> lastErr = err }
            } else {
                startSingboxProcess(server, settings, scope, onTraffic) { err -> lastErr = err }
            }
            if (!started) {
                stop()
                LogRedactor.append("[Core] $candidate failed to start: $lastErr")
                continue
            }

            // Pre-connect tunnel check via local HTTP mixed proxy (127.0.0.1:20808) BEFORE attaching TUN fd
            val verified = verifyTunnelConnectivity(mixedPort)
            if (verified) {
                activeCore = candidate
                // both cores expose the same local SOCKS port: hev-socks5-tunnel feeds the TUN into it
                if (!startTProxy(tunFd, socksPort)) {
                    lastErr = Msg.t("tunCreateFailed")
                    stop()
                    continue
                }
                LogRedactor.append("[Core] Tunnel verified on $candidate (${server.optString("tag")})")
                return true
            }

            LogRedactor.append("[Core] Tunnel verification timed out on $candidate (${server.optString("tag")})")
            lastErr = when (proto) {
                "wireguard" -> Msg.t("wgNoHandshake")
                "ssh" -> Msg.t("sshNoForwarding")
                else -> Msg.t("serverNoResponse")
            }
            stop()
        }

        onError(lastErr)
        return false
    }

    /**
     * End-to-end check through the local proxy before the TUN forwarder is attached.
     * The first request through a fresh core includes DNS for the server, the TCP/TLS handshake and (VLESS
     * ML-KEM) the post-quantum key exchange; from Iran that regularly takes longer than the old single 2.5 s
     * try, which made working servers look dead. Now: wait for the port, then up to 3 tries / 2 probe URLs.
     */
    private fun verifyTunnelConnectivity(mixedPort: Int): Boolean {
        waitForLocalPort(mixedPort, 3000)
        val proxy = java.net.Proxy(
            java.net.Proxy.Type.HTTP,
            InetSocketAddress("127.0.0.1", mixedPort)
        )
        val credential = okhttp3.Credentials.basic(proxyUser, proxyPass)
        val probeClient = OkHttpClient.Builder()
            .proxy(proxy)
            // also called pre-emptively for the CONNECT of an https URL
            .proxyAuthenticator { _, response ->
                if (response.request.header("Proxy-Authorization") != null && response.code == 407) null
                else response.request.newBuilder().header("Proxy-Authorization", credential).build()
            }
            .connectTimeout(4, TimeUnit.SECONDS)
            .readTimeout(5, TimeUnit.SECONDS)
            .callTimeout(7, TimeUnit.SECONDS)
            .followRedirects(false)
            .retryOnConnectionFailure(false)
            .build()
        val urls = listOf(
            "https://cp.cloudflare.com/generate_204",
            "https://www.gstatic.com/generate_204",
            "https://cp.cloudflare.com/generate_204"
        )
        for ((i, url) in urls.withIndex()) {
            try {
                val req = Request.Builder()
                    .url(url)
                    .header("User-Agent", "Mozilla/5.0")
                    .get()
                    .build()
                val ok = probeClient.newCall(req).execute().use { resp -> resp.code in 200..399 }
                if (ok) return true
            } catch (e: Exception) {
                LogRedactor.append("[Probe ${i + 1}/${urls.size}] ${e.message}")
            }
        }
        return false
    }

    private fun waitForLocalPort(port: Int, timeoutMs: Long) {
        val deadline = System.currentTimeMillis() + timeoutMs
        while (System.currentTimeMillis() < deadline) {
            try {
                java.net.Socket().use { s ->
                    s.connect(InetSocketAddress("127.0.0.1", port), 200)
                    return
                }
            } catch (_: Exception) {
                try {
                    Thread.sleep(100)
                } catch (_: Exception) {
                }
            }
        }
    }

    private fun startLibbox(
        server: JSONObject,
        settings: JSONObject,
        tunFd: ParcelFileDescriptor,
        scope: CoroutineScope,
        onTraffic: (Long, Long, Long, Long) -> Unit,
        onError: (String) -> Unit
    ): Boolean {
        return try {
            val configJson = ConfigBuilder.buildSingboxConfig(server, settings, clashSecret).toString()
            val libboxClass = Class.forName("io.nekohasekai.libbox.Libbox")
            val setupOptsClass = Class.forName("io.nekohasekai.libbox.SetupOptions")
            val setupOpts = setupOptsClass.getDeclaredConstructor().newInstance()
            val baseDir = File(context.filesDir, "singbox").apply { mkdirs() }
            setupOptsClass.getMethod("setBasePath", String::class.java).invoke(setupOpts, baseDir.absolutePath)
            setupOptsClass.getMethod("setWorkingPath", String::class.java).invoke(setupOpts, baseDir.absolutePath)
            setupOptsClass.getMethod("setTempPath", String::class.java).invoke(setupOpts, context.cacheDir.absolutePath)
            libboxClass.getMethod("setup", setupOptsClass).invoke(null, setupOpts)

            val platformIfaceClass = Class.forName("io.nekohasekai.libbox.PlatformInterface")
            val platformProxy = Proxy.newProxyInstance(
                platformIfaceClass.classLoader,
                arrayOf(platformIfaceClass)
            ) { _, method, args ->
                when (method.name) {
                    "openTun" -> tunFd.fd
                    "autoDetectInterfaceControl" -> {
                        val fd = (args?.firstOrNull() as? Int) ?: -1
                        if (fd >= 0) vpnService.protect(fd)
                        null
                    }
                    "usePlatformAutoDetectInterfaceControl" -> true
                    "underNetworkExtension" -> false
                    "includeAllNetworks" -> false
                    "readWIFIState" -> null
                    "findConnectionOwner" -> -1
                    "packageNameByUid" -> {
                        val uid = (args?.firstOrNull() as? Int) ?: -1
                        context.packageManager.getNameForUid(uid) ?: ""
                    }
                    "uidByPackageName" -> {
                        val pkg = (args?.firstOrNull() as? String) ?: ""
                        try {
                            context.packageManager.getApplicationInfo(pkg, 0).uid
                        } catch (_: Exception) {
                            -1
                        }
                    }
                    "writeLog" -> {
                        val msg = args?.firstOrNull()?.toString() ?: ""
                        if (msg.isNotBlank()) LogRedactor.append("[sing-box] $msg")
                        null
                    }
                    else -> defaultReturn(method.returnType)
                }
            }

            val boxService = libboxClass
                .getMethod("newService", String::class.java, platformIfaceClass)
                .invoke(null, configJson, platformProxy)
            boxService?.javaClass?.getMethod("start")?.invoke(boxService)
            libboxService = boxService
            LogRedactor.append("[INFINIX Client] Sing-box libbox started")
            startClashTrafficPoller(scope, onTraffic)
            true
        } catch (e: Exception) {
            val msg = e.cause?.message ?: e.message ?: "libbox startup failed"
            LogRedactor.append("[Sing-box Error] $msg")
            onError(msg)
            false
        }
    }

    // ---------------- sing-box: the official executable as a child process ----------------
    // (separate process on purpose: sing-box and Xray are both Go, and two Go runtimes can't share one process)
    @Volatile
    private var singboxProc: Process? = null

    @Volatile
    var activeCore: String = ""
        private set

    private fun singboxBinary(): File = File(context.applicationInfo.nativeLibraryDir, "libsingbox.so")
    private fun hasSingbox(): Boolean = singboxBinary().canExecute()

    private fun startSingboxProcess(
        server: JSONObject,
        settings: JSONObject,
        scope: CoroutineScope,
        onTraffic: (Long, Long, Long, Long) -> Unit,
        onError: (String) -> Unit
    ): Boolean {
        val mixedPort = settings.optInt("mixedPort", 20808)
        val socksPort = mixedPort - 1
        val dir = File(context.filesDir, "singbox").apply { mkdirs() }
        val cfg = File(dir, "config.json")
        killStaleSingbox()
        return try {
            cfg.writeText(ConfigBuilder.buildSingboxProcessConfig(server, settings, socksPort, mixedPort).toString())
            val proc = ProcessBuilder(singboxBinary().absolutePath, "run", "-c", cfg.absolutePath, "-D", dir.absolutePath, "--disable-color")
                .redirectErrorStream(true)
                .start()
            singboxProc = proc
            val tail = java.util.ArrayDeque<String>()
            Thread({
                try {
                    proc.inputStream.bufferedReader().forEachLine { line ->
                        synchronized(tail) {
                            tail.addLast(line)
                            if (tail.size > 6) tail.removeFirst()
                        }
                        LogRedactor.append("[sing-box] ${line.take(300)}")
                    }
                } catch (_: Exception) {
                }
            }, "singbox-log").apply { isDaemon = true }.start()
            // wait for the local port; a config / runtime error ends the process early
            val deadline = System.currentTimeMillis() + 5000
            while (System.currentTimeMillis() < deadline) {
                if (!proc.isAlive) break
                val open = try {
                    java.net.Socket().use { it.connect(InetSocketAddress("127.0.0.1", mixedPort), 200); true }
                } catch (_: Exception) {
                    false
                }
                if (open) {
                    // the config (server credentials) has been read: don't keep it on disk while connected
                    cfg.delete()
                    LogRedactor.append("[INFINIX Client] sing-box ${singboxVersion()} started on SOCKS5=127.0.0.1:$socksPort / HTTP=127.0.0.1:$mixedPort")
                    startXrayTrafficPoller(scope, onTraffic) // hev counters: same for both cores
                    return true
                }
                Thread.sleep(100)
            }
            val why = synchronized(tail) { tail.joinToString(" | ") }.ifBlank { "exit ${if (proc.isAlive) "-" else proc.exitValue()}" }
            stopSingboxProcess() // never leave a half-started core holding the ports
            onError("sing-box: $why")
            false
        } catch (e: Exception) {
            stopSingboxProcess()
            onError("sing-box: ${e.message}")
            false
        }
    }

    /**
     * A sing-box left over from a crashed / force-killed app process still holds the local ports: the new one could
     * not bind, and the port check would wrongly report the OLD one as started. Only our own uid's processes are
     * visible and killable, and only ones running our bundled binary are touched.
     */
    private fun killStaleSingbox() {
        if (singboxProc?.isAlive == true) return
        val bin = singboxBinary().absolutePath
        try {
            File("/proc").listFiles { f -> f.isDirectory && f.name.all(Char::isDigit) }?.forEach { p ->
                val cmd = try { File(p, "cmdline").readText() } catch (_: Exception) { return@forEach }
                if (cmd.startsWith(bin)) {
                    val pid = p.name.toInt()
                    if (pid != android.os.Process.myPid()) {
                        android.os.Process.killProcess(pid)
                        LogRedactor.append("[Core] Stopped a leftover sing-box process")
                        Thread.sleep(300) // let the kernel release its ports
                    }
                }
            }
        } catch (_: Exception) {
        }
    }

    private var cachedSingboxVersion: String? = null

    private fun singboxVersion(): String {
        cachedSingboxVersion?.let { return it }
        return try {
            val p = ProcessBuilder(singboxBinary().absolutePath, "version").redirectErrorStream(true).start()
            val out = p.inputStream.bufferedReader().readText()
            p.waitFor(3, java.util.concurrent.TimeUnit.SECONDS)
            (Regex("version\\s+([\\w.\\-]+)").find(out)?.groupValues?.get(1)?.let { "v$it" } ?: "bundled").also { cachedSingboxVersion = it }
        } catch (_: Exception) {
            "bundled"
        }
    }

    private fun stopSingboxProcess() {
        singboxProc?.let { p ->
            try {
                p.destroy()
                if (!p.waitFor(2, java.util.concurrent.TimeUnit.SECONDS)) p.destroyForcibly()
            } catch (_: Exception) {
            }
        }
        singboxProc = null
        try {
            File(File(context.filesDir, "singbox"), "config.json").delete() // holds server credentials
        } catch (_: Exception) {
        }
    }

    private fun ensureGeoAssets(): File {
        val dir = File(context.filesDir, "xray-assets").apply { mkdirs() }
        // Bundled rules are trimmed to the categories the config uses (tools/trim-geodat.js). Older versions copied
        // the full 27 MB files here: replace those once, unless the user downloaded official rules ("Update rules").
        val marker = File(dir, ".bundled-trimmed-v1")
        val userRules = File(dir, ".rules-version").exists()
        val refresh = !marker.exists() && !userRules
        File(dir, "geoip-only-cn-private.dat").delete() // never used
        for (name in listOf("geoip.dat", "geosite.dat")) {
            val out = File(dir, name)
            if (refresh || !out.exists() || out.length() == 0L) {
                try {
                    context.assets.open(name).use { input ->
                        out.outputStream().use { output -> input.copyTo(output) }
                    }
                } catch (_: Exception) {
                }
            }
        }
        if (refresh) try { marker.createNewFile() } catch (_: Exception) {}
        return dir
    }

    private fun startXray(
        server: JSONObject,
        settings: JSONObject,
        scope: CoroutineScope,
        onTraffic: (Long, Long, Long, Long) -> Unit,
        onError: (String) -> Unit
    ): Boolean {
        return try {
            val configJson = ConfigBuilder.buildXrayConfig(server, settings).toString()
            val mixedPort = settings.optInt("mixedPort", 20808)
            val socksPort = mixedPort - 1
            val assetDir = ensureGeoAssets()

            val libv2rayClass = Class.forName("libv2ray.Libv2ray")
            libv2rayClass
                .getMethod("initCoreEnv", String::class.java, String::class.java)
                .invoke(null, assetDir.absolutePath, "")

            val callbackIface = Class.forName("libv2ray.CoreCallbackHandler")
            val callbackProxy = Proxy.newProxyInstance(
                callbackIface.classLoader,
                arrayOf(callbackIface)
            ) { _, method, args ->
                when (method.name) {
                    "onEmitStatus" -> {
                        val msg = args?.getOrNull(1)?.toString() ?: ""
                        if (msg.isNotBlank()) LogRedactor.append("[xray] $msg")
                        0L
                    }
                    "startup" -> 0L
                    "shutdown" -> 0L
                    else -> defaultReturn(method.returnType)
                }
            }

            val controller = libv2rayClass
                .getMethod("newCoreController", callbackIface)
                .invoke(null, callbackProxy)
            controller?.javaClass?.getMethod("startLoop", String::class.java, Int::class.javaPrimitiveType)
                ?.invoke(controller, configJson, 0)
            xrayController = controller

            LogRedactor.append("[INFINIX Client] Xray-core started on SOCKS5=127.0.0.1:$socksPort / HTTP=127.0.0.1:$mixedPort")
            startXrayTrafficPoller(scope, onTraffic)
            true
        } catch (e: Exception) {
            val msg = e.cause?.message ?: e.message ?: "Xray startup failed"
            LogRedactor.append("[Xray Error] $msg")
            onError(msg)
            false
        }
    }

    private fun startTProxy(tunFd: ParcelFileDescriptor, socksPort: Int): Boolean {
        if (!hasClass("hev.htproxy.TProxyService")) {
            LogRedactor.append("[TUN] hev-socks5-tunnel.aar not found")
            return false
        }
        return try {
            val tproxyCfg = File(context.cacheDir, "hev-socks5.yml")
            tproxyCfg.writeText(
                """
                tunnel:
                  mtu: 1500
                  ipv4: 172.19.0.1
                socks5:
                  port: $socksPort
                  address: '127.0.0.1'
                  udp: 'udp'
                  username: '$proxyUser'
                  password: '$proxyPass'
                misc:
                  task-stack-size: 81920
                """.trimIndent()
            )
            val tproxy = Class.forName("hev.htproxy.TProxyService")
            tproxy.getMethod("TProxyStartService", String::class.java, Int::class.javaPrimitiveType)
                .invoke(null, tproxyCfg.absolutePath, tunFd.fd)
            val isRunning = tproxy.getMethod("TProxyIsRunning").invoke(null) as? Boolean ?: false
            hevRunning = isRunning
            LogRedactor.append("[TUN] TProxyIsRunning=$isRunning (fd=${tunFd.fd}, port=$socksPort)")
            isRunning
        } catch (e: Exception) {
            LogRedactor.append("[TUN] TProxy start error: ${e.message}")
            false
        }
    }

    private fun startClashTrafficPoller(
        scope: CoroutineScope,
        onTraffic: (Long, Long, Long, Long) -> Unit
    ) {
        trafficJob?.cancel()
        trafficJob = scope.launch(Dispatchers.IO) {
            while (isActive) {
                try {
                    val req = Request.Builder()
                        .url("http://127.0.0.1:$clashPort/traffic")
                        .header("Authorization", "Bearer $clashSecret")
                        .build()
                    httpClient.newCall(req).execute().use { resp ->
                        val source = resp.body?.source() ?: return@use
                        while (isActive && !source.exhausted()) {
                            val line = source.readUtf8Line() ?: break
                            if (line.startsWith("{")) {
                                val obj = JSONObject(line)
                                val up = obj.optLong("up", 0L)
                                val down = obj.optLong("down", 0L)
                                totalUp += up
                                totalDown += down
                                onTraffic(up, down, totalUp, totalDown)
                            }
                        }
                    }
                } catch (_: Exception) {
                    delay(1000)
                }
            }
        }
    }

    private fun startXrayTrafficPoller(
        scope: CoroutineScope,
        onTraffic: (Long, Long, Long, Long) -> Unit
    ) {
        trafficJob?.cancel()
        trafficJob = scope.launch(Dispatchers.IO) {
            var prevUp = 0L
            var prevDown = 0L
            while (isActive) {
                delay(1000)
                try {
                    var up = totalUp
                    var down = totalDown
                    if (hevRunning && hasClass("hev.htproxy.TProxyService")) {
                        val stats = Class.forName("hev.htproxy.TProxyService")
                            .getMethod("TProxyGetStats")
                            .invoke(null) as? LongArray
                        if (stats != null && stats.size >= 4) {
                            up = stats[1].coerceAtLeast(0L)
                            down = stats[3].coerceAtLeast(0L)
                        }
                    }
                    val upSpeed = (up - prevUp).coerceAtLeast(0L)
                    val downSpeed = (down - prevDown).coerceAtLeast(0L)
                    prevUp = up
                    prevDown = down
                    totalUp = up
                    totalDown = down
                    onTraffic(upSpeed, downSpeed, totalUp, totalDown)
                } catch (_: Exception) {
                }
            }
        }
    }

    fun stop() {
        trafficJob?.cancel()
        trafficJob = null

        if (hevRunning) {
            try {
                Class.forName("hev.htproxy.TProxyService")
                    .getMethod("TProxyStopService")
                    .invoke(null)
            } catch (_: Exception) {
            }
            hevRunning = false
        }
        try { File(context.cacheDir, "hev-socks5.yml").delete() } catch (_: Exception) {} // holds the session password

        xrayController?.let { ctrl ->
            try {
                ctrl.javaClass.getMethod("stopLoop").invoke(ctrl)
            } catch (_: Exception) {
            }
            xrayController = null
        }

        stopSingboxProcess()
        activeCore = ""

        libboxService?.let { svc ->
            try {
                svc.javaClass.getMethod("close").invoke(svc)
            } catch (_: Exception) {
            }
            libboxService = null
        }
    }

    private fun hasLibbox(): Boolean = hasClass("io.nekohasekai.libbox.Libbox")
    private fun hasXrayCore(): Boolean = hasClass("libv2ray.Libv2ray") || hasClass("libxray.Libxray")

    private fun hasClass(name: String): Boolean {
        return try {
            Class.forName(name)
            true
        } catch (_: ClassNotFoundException) {
            false
        }
    }

    private fun defaultReturn(type: Class<*>): Any? = when (type) {
        Boolean::class.javaPrimitiveType -> false
        Int::class.javaPrimitiveType -> 0
        Long::class.javaPrimitiveType -> 0L
        Double::class.javaPrimitiveType -> 0.0
        Float::class.javaPrimitiveType -> 0f
        String::class.java -> ""
        else -> null
    }
}
