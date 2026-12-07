package com.infinix.vpn.vpn

import android.net.LocalSocket
import android.net.LocalSocketAddress
import android.net.VpnService
import android.os.Build
import android.os.ParcelFileDescriptor
import android.system.Os
import com.infinix.vpn.core.LogRedactor
import com.infinix.vpn.core.Msg
import org.json.JSONObject
import java.io.File
import java.io.FileDescriptor
import java.io.OutputStream
import java.net.Inet4Address
import java.net.InetAddress
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

/**
 * OpenVPN engine: the official OpenVPN 2.6 client (built from source by tools/build-android-openvpn.ps1, shipped as
 * jniLibs/<abi>/libovpnexec.so and run from nativeLibraryDir like libsingbox.so), controlled over its management
 * interface on a private unix socket. Built with TARGET_ANDROID, OpenVPN asks us (NEED-OK) for everything it can't do
 * itself on Android: it sends IFCONFIG / ROUTE / DNSSERVER, we build the VpnService TUN and hand its fd back with
 * "needok 'OPENTUN' ok" (SCM_RIGHTS); it sends each server socket with PROTECTFD and we call protect() on it.
 * See doc/android.txt in the OpenVPN source.
 *
 * Kept from the previous (OpenVPN3) engine: directive filter + BLOCKED_DIRECTIVES, credentials only through the
 * management socket (never on disk / command line), CBC data ciphers for old servers, IPv4-only TUN (Android blocks
 * IPv6 for the client itself → no leak), localized errors, no callbacks after stop() (a second power-button press cancels).
 */
class OpenVpnEngine(private val vpnService: VpnService) {

    companion object {
        private const val EXE = "libovpnexec.so"
        private const val CONNECT_TIMEOUT_MS = 60_000L
        private const val ANDROID_FAKE_GW = "127.100.103.119"
        private const val RECONNECT_GIVE_UP_MS = 180_000L

        /**
         * Directives that run programs, load code, read/write arbitrary files or take over the management interface.
         * Stripped on import (SecureStorage) and again right before every start. Only ever extend this list.
         */
        val BLOCKED_DIRECTIVES = setOf(
            "up", "down", "ipchange", "route-up", "route-pre-down", "tls-verify",
            "auth-user-pass-verify", "client-connect", "client-disconnect",
            "learn-address", "plugin", "script-security", "management",
            "management-client-user", "management-client-group", "setenv",
            "chroot", "user", "group", "cd", "writepid", "log", "log-append", "status",
            // added with the OpenVPN 2.6 engine
            "config", "daemon", "syslog", "inetd", "tmp-dir", "iproute", "dev-node", "engine", "providers",
            "pkcs11-providers", "pkcs11-id", "pkcs11-id-management", "route-noexec", "ifconfig-noexec",
            "setenv-safe", "tls-export-cert", "askpass", "management-query-passwords", "management-hold",
            "management-client", "management-signal", "management-forget-disconnect", "management-external-key",
            "management-external-cert", "management-up-down", "management-client-auth", "management-log-cache",
            "echo", "mlock", "service", "client-nat"
        )

        /** Not usable / not wanted on Android; we set our own value for some of them below. */
        private val DROPPED_DIRECTIVES = setOf(
            "dev", "dev-type", "persist-tun", "persist-key", "data-ciphers", "data-ciphers-fallback",
            "allow-compression", "explicit-exit-notify", "block-outside-dns", "register-dns", "windows-driver",
            "ip-win32", "route-method", "route-delay", "tap-sleep", "dhcp-renew", "dhcp-release", "show-net-up",
            "allow-pull-fqdn", "verb", "mute", "auth-retry", "connect-timeout", "server-poll-timeout",
            "ignore-unknown-option", "tun-ipv6", "ifconfig-ipv6", "route-ipv6", "redirect-private"
        )

        /** File-referencing directives: only the inline `<ca>…</ca>` form is accepted (a path could read app files). */
        private val FILE_DIRECTIVES = setOf(
            "ca", "cert", "key", "tls-auth", "tls-crypt", "tls-crypt-v2", "dh", "pkcs12", "crl-verify", "extra-certs",
            "secret", "http-proxy-user-pass", "capath"
        )

        private val DATA_CIPHERS = listOf("AES-256-GCM", "AES-128-GCM", "CHACHA20-POLY1305", "AES-256-CBC", "AES-128-CBC")
        private val sessionCounter = AtomicInteger(0)
    }

    @Volatile
    private var session: Session? = null

    fun start(
        profile: JSONObject,
        rawConfigText: String,
        username: String,
        password: String,
        allowedApps: List<String>,
        onConnected: (String) -> Unit,
        onReconnecting: () -> Unit,
        onTraffic: (Long, Long, Long, Long) -> Unit,
        onError: (String) -> Unit
    ) {
        stop()
        val name = profile.optString("name", "OpenVPN")
        LogRedactor.append("[OpenVPN] Starting OpenVPN 2.6 session for $name...")
        val exe = File(vpnService.applicationInfo.nativeLibraryDir, EXE)
        if (!exe.exists()) {
            LogRedactor.append("[OpenVPN] engine missing: ${exe.absolutePath}")
            onError(Msg.t("ovpnBinaryMissing", "path" to EXE))
            return
        }
        val config = buildConfig(rawConfigText, username, password)
        val s = Session(
            id = sessionCounter.incrementAndGet(),
            exe = exe,
            config = config,
            username = username,
            password = password,
            sessionName = "INFINIX OpenVPN • $name",
            allowedApps = allowedApps,
            onConnected = { onConnected(name) },
            onReconnecting = onReconnecting,
            onTraffic = onTraffic,
            onError = onError
        )
        session = s
        s.start()
    }

    fun stop() {
        val s = session ?: return
        session = null
        s.stop()
    }

    /** The phone switched networks (Wi-Fi ↔ mobile): let OpenVPN re-protect its socket / reconnect right away. */
    fun onNetworkChanged() {
        session?.networkChanged()
    }

    /** Filters the stored (already sanitized) config again and adds the options this engine relies on. */
    private fun buildConfig(raw: String, username: String, password: String): String {
        val out = StringBuilder()
        var userCipher: String? = null
        val userDataCiphers = mutableListOf<String>()
        var hasAuthLine = false
        var inBlock: String? = null
        for (line in raw.replace("\r\n", "\n").split("\n")) {
            val t = line.trim()
            if (inBlock != null) {
                out.append(line).append('\n')
                if (t.equals("</$inBlock>", ignoreCase = true)) inBlock = null
                continue
            }
            if (t.isEmpty() || t.startsWith("#") || t.startsWith(";")) continue
            if (t.startsWith("<") && !t.startsWith("</") && t.endsWith(">")) {
                val tag = t.substring(1, t.length - 1).lowercase()
                if (tag == "connection") {
                    out.append(line).append('\n') // <connection> lines are filtered like the top level
                } else {
                    inBlock = tag
                    out.append(line).append('\n')
                }
                continue
            }
            if (t.startsWith("</")) {
                out.append(line).append('\n')
                continue
            }
            val parts = t.split(Regex("\\s+"))
            val dir = parts[0].lowercase().removePrefix("--")
            when {
                dir in BLOCKED_DIRECTIVES || dir.startsWith("management") || dir.startsWith("pkcs11") -> {
                    LogRedactor.append("[OpenVPN] blocked directive dropped: $dir")
                    continue
                }
                dir == "cipher" -> {
                    userCipher = parts.getOrNull(1)
                    continue
                }
                dir == "data-ciphers" || dir == "ncp-ciphers" -> {
                    parts.getOrNull(1)?.split(':')?.let { userDataCiphers.addAll(it) }
                    continue
                }
                dir in DROPPED_DIRECTIVES -> continue
                dir in FILE_DIRECTIVES && parts.getOrNull(1)?.lowercase() != "[inline]" -> {
                    // `tls-auth file 1` → keep a separate key-direction so an inline <tls-auth> block still works
                    if (dir == "tls-auth" && parts.size >= 3) out.append("key-direction ${parts[2]}\n")
                    LogRedactor.append("[OpenVPN] external file reference dropped: $dir")
                    continue
                }
                dir == "auth-user-pass" -> {
                    hasAuthLine = true
                    out.append("auth-user-pass\n") // a file argument is never read: credentials come from us
                    continue
                }
                dir == "http-proxy" && parts.size > 3 -> {
                    out.append(parts.take(3).joinToString(" ")).append('\n') // drop the auth-file argument
                    continue
                }
            }
            out.append(line).append('\n')
        }
        // Client Gate & co. ship `auth-user-pass` commented out although the server wants "vpn"/"vpn" → AUTH_FAILED.
        if (!hasAuthLine && (username.isNotEmpty() || password.isNotEmpty())) out.append("auth-user-pass\n")

        val ciphers = LinkedHashSet<String>()
        ciphers.addAll(DATA_CIPHERS)
        userDataCiphers.map { it.trim().uppercase() }.filter { it.isNotEmpty() && it != "NONE" && it != "BF-CBC" }.forEach { ciphers.add(it) }
        val fallback = userCipher?.uppercase()?.takeIf { it != "NONE" && it != "BF-CBC" }
        if (fallback != null) ciphers.add(fallback)

        // Engine options (after the user's lines, so they win)
        out.append("dev tun\n")
        out.append("persist-tun\n") // keep the TUN (no leak) while OpenVPN reconnects
        out.append("data-ciphers ${ciphers.joinToString(":")}\n")
        if (fallback != null) out.append("data-ciphers-fallback $fallback\n")
        out.append("allow-compression asym\n") // decompress what old servers send, never compress (VORACLE)
        out.append("auth-retry none\n")
        out.append("verb 3\n")
        return out.toString()
    }

    /** One OpenVPN process + its management connection. Every callback is dropped once [stop] was called. */
    private inner class Session(
        val id: Int,
        val exe: File,
        val config: String,
        val username: String,
        val password: String,
        val sessionName: String,
        val allowedApps: List<String>,
        val onConnected: () -> Unit,
        val onReconnecting: () -> Unit,
        val onTraffic: (Long, Long, Long, Long) -> Unit,
        val onError: (String) -> Unit
    ) {
        private val stopped = AtomicBoolean(false)
        private val finished = AtomicBoolean(false) // onError delivered
        @Volatile private var process: Process? = null
        @Volatile private var mgmt: LocalSocket? = null
        @Volatile private var mgmtOut: OutputStream? = null
        @Volatile private var connected = false
        @Volatile private var reconnectingSince = 0L // 0 = not reconnecting
        @Volatile private var lastError: String? = null
        @Volatile private var tunPfd: ParcelFileDescriptor? = null
        private var tunSignature: String? = null
        private val pendingFds = ArrayDeque<FileDescriptor>()

        // TUN settings collected from NEED-OK requests until OPENTUN
        private var ifAddress: String? = null
        private var ifPrefix = 32
        private var mtu = 1500
        private val routes = mutableListOf<Pair<String, Int>>()
        private val dns = mutableListOf<String>()
        private val domains = mutableListOf<String>()

        private var prevIn = 0L
        private var prevOut = 0L

        private val workDir = File(vpnService.noBackupFilesDir, "openvpn").apply { mkdirs() }
        private val sockFile = File(workDir, "mgmt-$id.sock")

        fun start() {
            Thread({ run() }, "Infinix-OpenVPN-$id").start()
        }

        private fun alive() = !stopped.get()

        private fun fail(message: String) {
            if (!alive() || !finished.compareAndSet(false, true)) return
            LogRedactor.append("[OpenVPN] error: $message")
            onError(message)
        }

        private fun run() {
            try {
                killStale(exe)
                workDir.listFiles()?.forEach { if (it.name.startsWith("mgmt-") && it != sockFile) it.delete() }
                sockFile.delete()
                val cmd = listOf(
                    exe.absolutePath,
                    // our IPv6 policy goes first: pull-filter is first-match
                    "--pull-filter", "ignore", "ifconfig-ipv6",
                    "--pull-filter", "ignore", "route-ipv6",
                    "--pull-filter", "ignore", "dhcp-option DNS6",
                    // keepalive default for configs/servers without one, so a dead link is noticed (the config's or
                    // the server's own keepalive/ping values come later and win)
                    "--ping", "10", "--ping-restart", "60",
                    "--config", "/dev/stdin",
                    "--management", sockFile.absolutePath, "unix",
                    "--management-hold",
                    "--management-query-passwords",
                    "--suppress-timestamps",
                    // OpenVPN's default temp dir is /tmp, which most phones don't have ("Options error: --tmp-dir
                    // fails with '/tmp'"); the emulator has one, so this only showed on real devices.
                    "--tmp-dir", workDir.absolutePath,
                    "--setenv", "IV_GUI_VER", "INFINIX_CLIENT"
                )
                val pb = ProcessBuilder(cmd).directory(workDir).redirectErrorStream(true)
                pb.environment()["TMPDIR"] = workDir.absolutePath
                val p = pb.start()
                process = p
                if (!alive()) { p.destroy(); return }
                // The config (may contain inline keys) goes through a pipe, never to disk.
                p.outputStream.use { it.write(config.toByteArray(Charsets.UTF_8)) }
                Thread({ pumpLog(p) }, "Infinix-OpenVPN-log-$id").start()
                Thread({ watchdog() }, "Infinix-OpenVPN-wd-$id").start()

                val sock = connectManagement(p) ?: run {
                    if (alive()) fail(lastError?.let { Msg.t("ovpnStartFailed", "msg" to it) } ?: Msg.t("ovpnNoMgmt"))
                    stop()
                    return
                }
                mgmt = sock
                mgmtOut = sock.outputStream
                sockFile.delete() // connected: nobody else needs the path any more
                send("state on")
                send("bytecount 1")
                send("hold release")
                readManagement(sock)
            } catch (e: Throwable) {
                if (alive()) {
                    LogRedactor.append("[OpenVPN] exception: ${e.message}")
                    fail(Msg.t("ovpnStartFailed", "msg" to (e.message ?: e.javaClass.simpleName)))
                }
            } finally {
                if (alive()) {
                    val code = try { process?.waitFor() } catch (_: Throwable) { null }
                    LogRedactor.append("[OpenVPN] process ended (code ${code ?: "?"})")
                    fail(lastError?.let { Msg.t("ovpnStartFailed", "msg" to it) } ?: Msg.t("ovpnClosedUnexpected"))
                }
                stop()
            }
        }

        private fun connectManagement(p: Process): LocalSocket? {
            val deadline = System.currentTimeMillis() + 10_000
            while (alive() && System.currentTimeMillis() < deadline) {
                if (!p.isAlive) return null
                if (sockFile.exists()) {
                    val s = LocalSocket()
                    try {
                        s.connect(LocalSocketAddress(sockFile.absolutePath, LocalSocketAddress.Namespace.FILESYSTEM))
                        return s
                    } catch (_: Exception) {
                        try { s.close() } catch (_: Exception) {}
                    }
                }
                Thread.sleep(50)
            }
            return null
        }

        private fun pumpLog(p: Process) {
            try {
                p.inputStream.bufferedReader().useLines { lines ->
                    lines.forEach { line ->
                        val l = line.trim()
                        if (l.isEmpty()) return@forEach
                        LogRedactor.append("[openvpn] $l")
                        if (l.startsWith("Options error:") || l.contains("Exiting due to fatal error") ||
                            l.startsWith("Cannot load") || l.contains("Error: private key password verification failed")
                        ) {
                            // keep the first "Options error" (the real reason), not the generic "Please correct…"
                            val prev = lastError
                            if (prev == null || (l.startsWith("Options error:") && !prev.startsWith("Options error:"))) {
                                lastError = l.take(240)
                            }
                        }
                    }
                }
            } catch (_: Throwable) {
            }
        }

        /** First connect must finish in [CONNECT_TIMEOUT_MS]; a later reconnect gets [RECONNECT_GIVE_UP_MS]. */
        private fun watchdog() {
            val until = System.currentTimeMillis() + CONNECT_TIMEOUT_MS
            while (alive() && !connected && System.currentTimeMillis() < until) Thread.sleep(250)
            if (alive() && !connected) {
                fail(Msg.t("ovpnConnectTimeout"))
                stop()
                return
            }
            while (alive()) {
                Thread.sleep(1000)
                val since = reconnectingSince
                if (since != 0L && System.currentTimeMillis() - since > RECONNECT_GIVE_UP_MS) {
                    LogRedactor.append("[OpenVPN] could not reconnect for ${RECONNECT_GIVE_UP_MS / 1000} s, giving up")
                    fail(Msg.t("ovpnConnectTimeout"))
                    stop()
                    return
                }
            }
        }

        fun networkChanged() {
            if (!alive() || !connected) return
            LogRedactor.append("[OpenVPN] network changed")
            Thread({ try { send("network-change") } catch (_: Throwable) {} }, "Infinix-OpenVPN-net-$id").start()
        }

        private fun readManagement(sock: LocalSocket) {
            val input = sock.inputStream
            val buf = ByteArray(4096)
            val line = StringBuilder()
            while (alive()) {
                val n = input.read(buf)
                if (n < 0) break
                sock.ancillaryFileDescriptors?.let { fds -> synchronized(pendingFds) { fds.forEach { pendingFds.addLast(it) } } }
                for (i in 0 until n) {
                    val c = buf[i].toInt().toChar()
                    if (c == '\n') {
                        val l = line.toString().trimEnd('\r')
                        line.setLength(0)
                        if (l.isNotEmpty()) handleLine(l)
                    } else {
                        line.append(c)
                    }
                }
            }
        }

        @Synchronized
        private fun send(cmd: String, fd: FileDescriptor? = null) {
            val sock = mgmt ?: return
            val out = mgmtOut ?: return
            try {
                if (fd != null) sock.setFileDescriptorsForSend(arrayOf(fd))
                out.write((cmd + "\n").toByteArray(Charsets.UTF_8))
                out.flush()
            } finally {
                if (fd != null) sock.setFileDescriptorsForSend(null)
            }
        }

        private fun quote(s: String) = "\"" + s.replace("\\", "\\\\").replace("\"", "\\\"").replace("\n", "").replace("\r", "") + "\""

        private fun handleLine(l: String) {
            if (!alive()) return
            when {
                l.startsWith(">BYTECOUNT:") -> {
                    val p = l.substringAfter(':').split(',')
                    val inB = p.getOrNull(0)?.trim()?.toLongOrNull() ?: return
                    val outB = p.getOrNull(1)?.trim()?.toLongOrNull() ?: return
                    val down = (inB - prevIn).coerceAtLeast(0L)
                    val up = (outB - prevOut).coerceAtLeast(0L)
                    prevIn = inB
                    prevOut = outB
                    if (connected) onTraffic(up, down, outB, inB)
                }
                l.startsWith(">STATE:") -> {
                    val p = l.substringAfter(':').split(',')
                    val state = p.getOrNull(1).orEmpty()
                    LogRedactor.append("[OpenVPN] state $state ${p.getOrNull(2).orEmpty()}".trim())
                    when (state) {
                        "CONNECTED" -> if (!connected || reconnectingSince != 0L) {
                            connected = true
                            reconnectingSince = 0L
                            onConnected()
                        }
                        // after the first connect: network change, server restart, ping-restart… The TUN stays up
                        // (persist-tun) so nothing leaks meanwhile; the UI shows "reconnecting".
                        "RECONNECTING" -> if (connected && reconnectingSince == 0L) {
                            reconnectingSince = System.currentTimeMillis()
                            onReconnecting()
                        }
                    }
                }
                l.startsWith(">NEED-OK:") -> handleNeedOk(l)
                // answer to "network-change": the socket fd (if > 0) comes with this line and must be protected again
                l.startsWith("PROTECTFD: fd '") -> {
                    val n = l.substringAfter("fd '").substringBefore("'").toIntOrNull() ?: -1
                    if (n > 0) {
                        val ok = protectNextFd()
                        LogRedactor.append("[OpenVPN] socket re-protected after network change: $ok")
                    } else if (n == -2) {
                        LogRedactor.append("[OpenVPN] network change: reconnecting (server has no peer-id)")
                    }
                }
                l.startsWith(">PASSWORD:") -> handlePassword(l)
                l.startsWith(">HOLD:") -> send("hold release")
                l.startsWith(">FATAL:") -> {
                    val m = l.substringAfter(':').trim()
                    lastError = m.take(240)
                    LogRedactor.append("[OpenVPN] fatal: $m")
                }
                l.startsWith(">INFO:") || l.startsWith("SUCCESS:") -> {}
                l.startsWith("ERROR:") -> LogRedactor.append("[OpenVPN] mgmt: $l")
                else -> {}
            }
        }

        private fun handlePassword(l: String) {
            val body = l.substringAfter(":")
            when {
                body.startsWith("Verification Failed") -> {
                    if (body.contains("'Private Key'")) fail(Msg.t("ovpnKeyEncrypted")) else fail(Msg.t("ovpnAuthFailed"))
                    stop()
                }
                body.startsWith("Need 'Auth'") -> {
                    if (username.isEmpty() && password.isEmpty()) {
                        fail(Msg.t("ovpnNeedsCreds"))
                        stop()
                        return
                    }
                    send("username \"Auth\" ${quote(username)}")
                    send("password \"Auth\" ${quote(password)}")
                }
                body.startsWith("Need 'Private Key'") -> {
                    fail(Msg.t("ovpnKeyEncrypted"))
                    stop()
                }
                body.startsWith("Need ") -> {
                    val type = body.substringAfter("'").substringBefore("'")
                    fail(Msg.t("ovpnStartFailed", "msg" to "unsupported prompt: $type"))
                    stop()
                }
                else -> {} // Auth-Token etc.
            }
        }

        private fun handleNeedOk(l: String) {
            val type = l.substringAfter("Need '").substringBefore("'")
            val msg = l.substringAfter(" MSG:", "").trim()
            when (type) {
                "PROTECTFD" -> {
                    val ok = protectNextFd()
                    if (!ok) LogRedactor.append("[OpenVPN] socket protect failed")
                    send("needok 'PROTECTFD' ${if (ok) "ok" else "cancel"}")
                }
                "IFCONFIG" -> {
                    // "local remote|netmask mtu topology"
                    val p = msg.split(Regex("\\s+"))
                    ifAddress = p.getOrNull(0)
                    mtu = p.getOrNull(2)?.toIntOrNull() ?: 1500
                    ifPrefix = when (p.getOrNull(3)) {
                        "net30" -> 30
                        "p2p" -> 32
                        else -> p.getOrNull(1)?.let { maskToPrefix(it) } ?: 32
                    }
                    send("needok 'IFCONFIG' ok")
                }
                "ROUTE" -> {
                    // "network netmask gateway [dev android-gw]". On Android OpenVPN reports the physical gateway as
                    // the fake address 127.100.103.119 ("127.d.g.w", route.c get_default_gateway): those routes
                    // (net_gateway, DHCP/DNS bypass) must stay outside the tunnel, so they are not added. The server
                    // connection itself is protected via PROTECTFD.
                    val p = msg.split(Regex("\\s+"))
                    val prefix = p.getOrNull(1)?.let { maskToPrefix(it) }
                    if (p.size >= 2 && prefix != null && p.getOrNull(2) != ANDROID_FAKE_GW) {
                        normalize(p[0], prefix)?.let { routes.add(it to prefix) }
                    } else {
                        LogRedactor.append("[OpenVPN] route outside the tunnel skipped: ${p.take(2).joinToString("/")}")
                    }
                    send("needok 'ROUTE' ok")
                }
                "DNSSERVER" -> {
                    if (isIpv4(msg)) dns.add(msg)
                    send("needok 'DNSSERVER' ok")
                }
                "DNSDOMAIN" -> {
                    if (msg.isNotEmpty()) domains.add(msg)
                    send("needok 'DNSDOMAIN' ok")
                }
                // IPv4-only tunnel: never configure IPv6 (Android then blocks IPv6 for this client → no leak)
                "IFCONFIG6", "ROUTE6", "DNS6SERVER", "HTTPPROXY" -> send("needok '$type' ok")
                "PERSIST_TUN_ACTION" -> {
                    val keep = tunPfd != null && tunSignature == signature()
                    send("needok 'PERSIST_TUN_ACTION' ${if (keep) "NOACTION" else "OPEN_BEFORE_CLOSE"}")
                    if (keep) resetTunSettings()
                }
                "OPENTUN" -> openTun()
                else -> {
                    LogRedactor.append("[OpenVPN] unknown request $type")
                    send("needok '$type' cancel")
                }
            }
        }

        /** Takes the next socket fd OpenVPN passed over the management socket, protects it and closes our copy. */
        private fun protectNextFd(): Boolean {
            val fd = synchronized(pendingFds) { pendingFds.removeFirstOrNull() } ?: return false
            var ok = false
            try {
                ParcelFileDescriptor.dup(fd).use { ok = vpnService.protect(it.fd) }
            } catch (e: Exception) {
                LogRedactor.append("[OpenVPN] protect error: ${e.message}")
            }
            try { Os.close(fd) } catch (_: Exception) {}
            return ok
        }

        private fun signature() = "$ifAddress/$ifPrefix|$mtu|$routes|$dns|$domains"

        private fun resetTunSettings() {
            ifAddress = null; ifPrefix = 32; mtu = 1500
            routes.clear(); dns.clear(); domains.clear()
        }

        private fun openTun() {
            val addr = ifAddress
            val pfd = try {
                if (addr == null) throw IllegalStateException("no IFCONFIG")
                val b = vpnService.Builder().setSession(sessionName)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) b.setMetered(false)
                // Split tunneling: only the chosen apps use the client (this app, and so OpenVPN itself, stays outside).
                // Otherwise every app except this one (its OpenVPN process must reach the server directly).
                var added = 0
                for (pkg in allowedApps) {
                    if (pkg == vpnService.packageName) continue
                    try { b.addAllowedApplication(pkg); added++ } catch (_: Exception) {}
                }
                if (added == 0) {
                    try { b.addDisallowedApplication(vpnService.packageName) } catch (_: Exception) {}
                } else {
                    LogRedactor.append("[OpenVPN] split tunneling: $added apps")
                }
                b.setMtu(mtu.coerceIn(1280, 1500))
                b.addAddress(addr, ifPrefix)
                var hasDefault = false
                for ((net, prefix) in routes) {
                    try {
                        b.addRoute(net, prefix)
                        if (prefix <= 1) hasDefault = true
                    } catch (e: Exception) {
                        LogRedactor.append("[OpenVPN] addRoute($net/$prefix) error: ${e.message}")
                    }
                }
                val servers = dns.ifEmpty { if (hasDefault) listOf("1.1.1.1", "8.8.8.8") else emptyList() }
                servers.forEach { try { b.addDnsServer(it) } catch (_: Exception) {} }
                domains.forEach { try { b.addSearchDomain(it) } catch (_: Exception) {} }
                LogRedactor.append("[OpenVPN] IPv6 blocked by Android (IPv4-only tunnel, no leak)")
                b.establish()
            } catch (e: Exception) {
                LogRedactor.append("[OpenVPN] TUN establish error: ${e.message}")
                null
            }
            if (pfd == null || !alive()) {
                try { pfd?.close() } catch (_: Exception) {}
                send("needok 'OPENTUN' cancel")
                fail(Msg.t("tunCreateFailed"))
                stop()
                return
            }
            send("needok 'OPENTUN' ok", pfd.fileDescriptor)
            val old = tunPfd
            tunPfd = pfd // kept until stop(): if OpenVPN dies the TUN stays up (blackhole) instead of leaking
            tunSignature = signature()
            try { old?.close() } catch (_: Exception) {}
            LogRedactor.append("[OpenVPN] TUN established ($addr/$ifPrefix, mtu $mtu, ${routes.size} routes)")
            resetTunSettings()
        }

        fun stop() {
            if (!stopped.compareAndSet(false, true)) return
            if (session === this) session = null
            val p = process
            try { send("signal SIGTERM") } catch (_: Throwable) {}
            Thread({
                try {
                    if (p != null && !waitExit(p, 1200)) {
                        p.destroy()
                        if (!waitExit(p, 800)) p.destroyForcibly()
                    }
                } catch (_: Throwable) {
                }
                try { mgmt?.close() } catch (_: Exception) {}
                sockFile.delete()
                synchronized(pendingFds) { pendingFds.forEach { try { Os.close(it) } catch (_: Exception) {} }; pendingFds.clear() }
            }, "Infinix-OpenVPN-stop-$id").start()
            // our TUN copy goes now: with OpenVPN signalled the client interface disappears as soon as it exits
            try { tunPfd?.close() } catch (_: Exception) {}
            tunPfd = null
        }

        private fun waitExit(p: Process, ms: Long): Boolean {
            val until = System.currentTimeMillis() + ms
            while (p.isAlive && System.currentTimeMillis() < until) Thread.sleep(50)
            return !p.isAlive
        }
    }

    /**
     * An OpenVPN left running by a crashed / force-stopped app process would keep its old TUN and server connection.
     * Only this uid's processes are visible here, and only ones running our bundled binary are touched.
     */
    private fun killStale(exe: File) {
        // called before this session's own process exists; a previous session's one is being stopped anyway
        val path = exe.absolutePath
        try {
            File("/proc").listFiles { f -> f.isDirectory && f.name.all(Char::isDigit) }?.forEach { p ->
                val cmd = try { File(p, "cmdline").readText() } catch (_: Exception) { return@forEach }
                val pid = p.name.toInt()
                if (cmd.startsWith(path) && pid != android.os.Process.myPid()) {
                    android.os.Process.killProcess(pid)
                    LogRedactor.append("[OpenVPN] stopped a leftover OpenVPN process")
                }
            }
        } catch (_: Exception) {
        }
    }

    private fun isIpv4(s: String) = Regex("^\\d{1,3}(\\.\\d{1,3}){3}$").matches(s)

    private fun maskToPrefix(mask: String): Int? {
        if (!isIpv4(mask)) return null
        val bytes = mask.split('.').map { it.toInt() }
        if (bytes.any { it > 255 }) return null
        val v = bytes.fold(0L) { acc, b -> (acc shl 8) or b.toLong() }
        val prefix = java.lang.Long.bitCount(v)
        // contiguous mask only
        val expected = if (prefix == 0) 0L else (0xFFFFFFFFL shl (32 - prefix)) and 0xFFFFFFFFL
        return if (v == expected) prefix else null
    }

    /** VpnService.Builder#addRoute rejects host bits; mask them off. */
    private fun normalize(net: String, prefix: Int): String? {
        if (!isIpv4(net)) return null
        return try {
            val a = (InetAddress.getByName(net) as Inet4Address).address
            val v = a.fold(0L) { acc, b -> (acc shl 8) or (b.toLong() and 0xFF) }
            val m = if (prefix == 0) 0L else (0xFFFFFFFFL shl (32 - prefix)) and 0xFFFFFFFFL
            val n = v and m
            "${(n shr 24) and 0xFF}.${(n shr 16) and 0xFF}.${(n shr 8) and 0xFF}.${n and 0xFF}"
        } catch (_: Exception) {
            null
        }
    }
}
