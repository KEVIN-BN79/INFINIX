package com.infinix.vpn.vpn

import com.infinix.vpn.core.LogRedactor
import com.infinix.vpn.core.Msg
import com.jcraft.jsch.ChannelDirectTCPIP
import com.jcraft.jsch.HostKey
import com.jcraft.jsch.HostKeyRepository
import com.jcraft.jsch.JSch
import com.jcraft.jsch.Session
import com.jcraft.jsch.UIKeyboardInteractive
import com.jcraft.jsch.UserInfo
import java.io.ByteArrayOutputStream
import java.io.DataInputStream
import java.io.InputStream
import java.io.OutputStream
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import java.security.MessageDigest
import java.util.Base64
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

/**
 * SSH Direct for Android.
 *
 *   TUN → hev-socks5-tunnel → Xray (routing, DNS, leak rules) → socks outbound → THIS local SOCKS5 server
 *   TCP CONNECT   → one SSH "direct-tcpip" channel per connection (domains are resolved by the SSH server: no DNS leak)
 *   UDP ASSOCIATE → badvpn-udpgw over one direct-tcpip channel to 127.0.0.1:<udpgwPort> on the server
 *                   (same wire format as desktop src/Services/udpgwBridge.js). Without a UDPGW port UDP is refused,
 *                   never sent outside the tunnel.
 *
 * Host key: trust on first use. The SHA-256 fingerprint is pinned after the first successful login; a changed key
 * aborts the connection BEFORE the password is sent.
 */
class SshTunnel(
    private val host: String,
    private val port: Int,
    private val username: String,
    private val password: String,
    private val udpgwPort: Int,
    private val pinnedHostKey: String,
    private val onNewHostKey: (String) -> Unit
) {
    companion object {
        private const val FLAG_KEEPALIVE = 0x01
        private const val FLAG_DNS = 0x04
        private const val FLAG_IPV6 = 0x08
        private const val KEEPALIVE_MS = 10_000L
        private const val CONN_IDLE_MS = 120_000L
    }

    private var session: Session? = null
    private var server: ServerSocket? = null
    private val pool = Executors.newCachedThreadPool { r -> Thread(r, "ssh-tunnel").apply { isDaemon = true } }
    private val stopped = AtomicBoolean(false)
    private val clients = ConcurrentHashMap.newKeySet<java.io.Closeable>()

    @Volatile
    var lastError: String = ""
        private set

    @Volatile
    var hostKeyMismatch = false
        private set

    @Volatile
    private var lastSeenHostKey = ""

    val localPort: Int get() = server?.localPort ?: 0

    /** Per-session SOCKS5 credentials (RFC 1929) of the local server: only our Xray knows them. */
    val localUser: String = com.infinix.vpn.core.ConfigBuilder.generateSecret().take(16)
    val localPass: String = com.infinix.vpn.core.ConfigBuilder.generateSecret()
    val isAlive: Boolean get() = !stopped.get() && session?.isConnected == true

    // ---------------- connect ----------------
    /** Logs in and starts the local SOCKS5 server. Returns false (with [lastError]) on failure. */
    fun start(): Boolean {
        stopped.set(false)
        return try {
            val attempts = hostKeyAlgorithmAttempts()
            LogRedactor.append("[SSH] Connecting to $host:$port ...")
            var s: Session? = null
            for ((i, algos) in attempts.withIndex()) {
                val jsch = JSch()
                jsch.setHostKeyRepository(TofuRepository())
                val cur = jsch.getSession(username, host, port)
                cur.userInfo = PasswordInfo(password)
                cur.setConfig("StrictHostKeyChecking", "yes") // the TOFU repository decides
                cur.setConfig("PreferredAuthentications", "password,keyboard-interactive")
                cur.setConfig("compression.s2c", "none")
                cur.setConfig("compression.c2s", "none")
                algos?.let { cur.setConfig("server_host_key", it) }
                cur.serverAliveInterval = 15_000
                cur.serverAliveCountMax = 3
                cur.timeout = 0
                try {
                    cur.connect(15_000)
                    s = cur
                    break
                } catch (e: Exception) {
                    try { cur.disconnect() } catch (_: Exception) {}
                    // The host key is checked before the password is sent, so trying the other key type is safe:
                    // it still has to match the pinned fingerprint.
                    val keyIssue = hostKeyMismatch || e.message?.contains("Algorithm negotiation fail", true) == true
                    if (i == attempts.lastIndex || !keyIssue) throw e
                    hostKeyMismatch = false
                }
            }
            session = s ?: throw IllegalStateException("connection failed")
            val ss = ServerSocket(0, 128, InetAddress.getByName("127.0.0.1"))
            server = ss
            pool.execute { acceptLoop(ss) }
            if (udpgwPort > 0) pool.execute { gwKeepaliveLoop() }
            LogRedactor.append("[SSH] Logged in. Local SOCKS5 127.0.0.1:${ss.localPort}" + if (udpgwPort > 0) " · UDPGW $udpgwPort" else " · UDP off (no UDPGW port)")
            true
        } catch (e: Exception) {
            if (hostKeyMismatch) {
                LogRedactor.append("[SSH] ⚠️ Server key changed! expected $pinnedHostKey got $lastSeenHostKey — connection aborted")
            }
            lastError = when {
                hostKeyMismatch -> Msg.t("sshHostKeyChanged")
                e.message?.contains("Auth fail", true) == true ||
                    e.message?.contains("Auth cancel", true) == true ||
                    e.message?.contains("Too many authentication", true) == true -> Msg.t("sshAuthFailed")
                e.cause is java.net.UnknownHostException || e.message?.contains("UnknownHost", true) == true ->
                    Msg.t("sshHostUnknown", "host" to host)
                e.cause is java.net.ConnectException || e.message?.contains("Connection refused", true) == true ->
                    Msg.t("sshRefused", "port" to port)
                e.message?.contains("timeout", true) == true -> Msg.t("sshTimeout")
                else -> Msg.t("sshGeneric", "msg" to (e.message ?: "connection failed"))
            }
            LogRedactor.append("[SSH] $lastError")
            stop()
            false
        }
    }

    fun stop() {
        if (!stopped.compareAndSet(false, true)) return
        try { server?.close() } catch (_: Exception) {}
        server = null
        clients.forEach { try { it.close() } catch (_: Exception) {} }
        clients.clear()
        closeGw()
        assocs.values.forEach { it.close() }
        assocs.clear()
        try { session?.disconnect() } catch (_: Exception) {}
        session = null
        pool.shutdownNow()
    }

    /**
     * A server usually has several host keys (ed25519, ecdsa, rsa) and the client picks one by its algorithm order.
     * The pin is only comparable when the SAME key type is negotiated again, so:
     *  - new pins ("ssh-ed25519 SHA256:…") put the pinned type first;
     *  - legacy pins (plain "SHA256:…") don't say the type: first the order used before Bouncy Castle added
     *    ed25519/ed448 (what nearly all of them were saved with), then the full list (pins saved by 4.0.3 test builds,
     *    or servers that only have an ed25519 key).
     * Returns the server_host_key lists to try in order (null = JSch default).
     */
    private fun hostKeyAlgorithmAttempts(): List<String?> {
        if (pinnedHostKey.isEmpty()) return listOf(null)
        val all = (JSch.getConfig("server_host_key") ?: return listOf(null)).split(',').map { it.trim() }.filter { it.isNotEmpty() }
        val type = pinnedHostKey.substringBefore(' ', "")
        if (type.isNotEmpty()) return listOf((listOf(type) + all.filter { it != type }).joinToString(","))
        val legacy = all.filterNot { it.contains("ed25519") || it.contains("ed448") }.joinToString(",")
        return if (legacy.isEmpty()) listOf(null) else listOf(legacy, all.joinToString(","))
    }

    private inner class TofuRepository : HostKeyRepository {
        override fun check(host: String?, key: ByteArray?): Int {
            if (key == null) return HostKeyRepository.CHANGED
            val fp = "SHA256:" + Base64.getEncoder().withoutPadding().encodeToString(MessageDigest.getInstance("SHA-256").digest(key))
            val type = keyType(key)
            if (pinnedHostKey.isEmpty()) {
                LogRedactor.append("[SSH] First connection: server key $type $fp saved (trust on first use)")
                onNewHostKey(if (type.isNotEmpty()) "$type $fp" else fp)
                return HostKeyRepository.OK
            }
            if (pinnedHostKey.substringAfter(' ') == fp) return HostKeyRepository.OK
            hostKeyMismatch = true
            lastSeenHostKey = "$type $fp"
            return HostKeyRepository.CHANGED
        }
        /** SSH public key blob = uint32 length + algorithm name + … */
        private fun keyType(key: ByteArray): String {
            if (key.size < 8) return ""
            val n = ((key[0].toInt() and 0xff) shl 24) or ((key[1].toInt() and 0xff) shl 16) or
                ((key[2].toInt() and 0xff) shl 8) or (key[3].toInt() and 0xff)
            if (n !in 1..64 || 4 + n > key.size) return ""
            val name = String(key, 4, n, Charsets.US_ASCII)
            return if (Regex("^[A-Za-z0-9@._-]+$").matches(name)) name else ""
        }

        override fun add(hostkey: HostKey?, ui: UserInfo?) {}
        override fun remove(host: String?, type: String?) {}
        override fun remove(host: String?, type: String?, key: ByteArray?) {}
        override fun getKnownHostsRepositoryID(): String = "infinix-tofu"
        override fun getHostKey(): Array<HostKey> = emptyArray()
        override fun getHostKey(host: String?, type: String?): Array<HostKey> = emptyArray()
    }

    /**
     * Answers the password ONCE per method. JSch re-prompts after a rejected password; answering again every time
     * made servers drop us with "Too many authentication failures" instead of a clear wrong-password error
     * (and can trip fail2ban on the server).
     */
    private class PasswordInfo(private val pw: String) : UserInfo, UIKeyboardInteractive {
        private var passwordAsked = 0
        private var kbdAsked = 0
        override fun getPassphrase(): String? = null
        override fun getPassword(): String = pw
        override fun promptPassword(message: String?): Boolean {
            LogRedactor.append("[SSH] password method requested (${message?.take(40) ?: ""})")
            return ++passwordAsked <= 1
        }
        override fun promptPassphrase(message: String?) = false
        override fun promptYesNo(message: String?) = false
        override fun showMessage(message: String?) {}
        override fun promptKeyboardInteractive(
            destination: String?, name: String?, instruction: String?, prompt: Array<out String>?, echo: BooleanArray?
        ): Array<String>? {
            val n = prompt?.size ?: 0
            // diagnostic: the server's questions only (never the answers)
            LogRedactor.append("[SSH] keyboard-interactive round: ${n} prompt(s) ${prompt?.joinToString { "\"" + it.trim().take(40) + "\"" } ?: ""}")
            // PAM servers often send an info round with NO prompts first: answer it, but don't count it
            if (n == 0) return emptyArray()
            if (++kbdAsked > 2) return null // null = cancel → JSch reports "Auth fail" (no endless retries)
            // only the password prompt gets the password; other questions (OTP etc.) are not answered with it
            return Array(n) { i -> if (prompt!![i].contains("assword", true) || n == 1) pw else "" }
        }
    }

    /** One TCP stream to host:port opened by the SSH server. */
    private fun openChannel(dstHost: String, dstPort: Int): Triple<ChannelDirectTCPIP, InputStream, OutputStream> {
        val s = session ?: throw IllegalStateException("SSH session closed")
        val ch = s.openChannel("direct-tcpip") as ChannelDirectTCPIP
        ch.setHost(dstHost)
        ch.setPort(dstPort)
        ch.setOrgIPAddress("127.0.0.1")
        ch.setOrgPort(0)
        val input = ch.inputStream
        val output = ch.outputStream
        ch.connect(10_000)
        return Triple(ch, input, output)
    }

    // ---------------- SOCKS5 server ----------------
    private fun acceptLoop(ss: ServerSocket) {
        while (!stopped.get()) {
            val sock = try { ss.accept() } catch (_: Exception) { break }
            // loopback only: the local Xray is the only client
            if (!sock.inetAddress.isLoopbackAddress) { try { sock.close() } catch (_: Exception) {}; continue }
            clients.add(sock)
            try { pool.execute { handleClient(sock) } } catch (_: Exception) { try { sock.close() } catch (_: Exception) {} }
        }
    }

    private fun reply(out: OutputStream, code: Int, bindPort: Int = 0) {
        out.write(byteArrayOf(5, code.toByte(), 0, 1, 127, 0, 0, 1, (bindPort shr 8).toByte(), (bindPort and 0xff).toByte()))
        out.flush()
    }

    private fun handleClient(sock: Socket) {
        try {
            sock.tcpNoDelay = true
            val din = DataInputStream(sock.getInputStream())
            val out = sock.getOutputStream()
            if (din.readUnsignedByte() != 5) return sock.close()
            val nMethods = din.readUnsignedByte()
            val methods = ByteArray(nMethods).also { din.readFully(it) }
            // username/password only: other apps on the phone must not be able to use this tunnel
            if (methods.none { it.toInt() == 2 }) {
                out.write(byteArrayOf(5, 0xFF.toByte()))
                out.flush()
                return sock.close()
            }
            out.write(byteArrayOf(5, 2))
            out.flush()
            if (din.readUnsignedByte() != 1) return sock.close()
            val user = String(ByteArray(din.readUnsignedByte()).also { din.readFully(it) }, Charsets.UTF_8)
            val pass = String(ByteArray(din.readUnsignedByte()).also { din.readFully(it) }, Charsets.UTF_8)
            val ok = java.security.MessageDigest.isEqual(user.toByteArray(), localUser.toByteArray()) &&
                java.security.MessageDigest.isEqual(pass.toByteArray(), localPass.toByteArray())
            out.write(byteArrayOf(1, if (ok) 0 else 1))
            out.flush()
            if (!ok) return sock.close()
            if (din.readUnsignedByte() != 5) return sock.close()
            val cmd = din.readUnsignedByte()
            din.readUnsignedByte()
            val dstHost = when (din.readUnsignedByte()) {
                1 -> ByteArray(4).also { din.readFully(it) }.joinToString(".") { (it.toInt() and 0xff).toString() }
                4 -> InetAddress.getByAddress(ByteArray(16).also { din.readFully(it) }).hostAddress ?: ""
                3 -> String(ByteArray(din.readUnsignedByte()).also { din.readFully(it) }, Charsets.US_ASCII)
                else -> { reply(out, 8); return sock.close() }
            }
            val dstPort = din.readUnsignedShort()
            when (cmd) {
                1 -> connectTcp(sock, din, out, dstHost, dstPort)
                3 -> if (udpgwPort > 0) associateUdp(sock, out) else { reply(out, 7); sock.close() }
                else -> { reply(out, 7); sock.close() }
            }
        } catch (_: Exception) {
            try { sock.close() } catch (_: Exception) {}
        } finally {
            clients.remove(sock)
        }
    }

    private fun connectTcp(sock: Socket, din: InputStream, out: OutputStream, dstHost: String, dstPort: Int) {
        val (ch, chIn, chOut) = try {
            openChannel(dstHost, dstPort)
        } catch (_: Exception) {
            reply(out, 5) // connection refused
            sock.close()
            return
        }
        reply(out, 0)
        val closer = java.io.Closeable { try { ch.disconnect() } catch (_: Exception) {}; try { sock.close() } catch (_: Exception) {} }
        clients.add(closer)
        pool.execute { pump(din, chOut, closer) }
        pump(chIn, out, closer)
        clients.remove(closer)
    }

    private fun pump(src: InputStream, dst: OutputStream, closer: java.io.Closeable) {
        val buf = ByteArray(32 * 1024)
        try {
            while (true) {
                val n = src.read(buf)
                if (n < 0) break
                dst.write(buf, 0, n)
                dst.flush()
            }
        } catch (_: Exception) {
        } finally {
            try { closer.close() } catch (_: Exception) {}
        }
    }

    // ---------------- UDP over udpgw ----------------
    private inner class Assoc(val id: Int, val ctrl: Socket, val udp: DatagramSocket) : java.io.Closeable {
        @Volatile var client: InetSocketAddress? = null
        override fun close() {
            assocs.remove(id)
            try { udp.close() } catch (_: Exception) {}
            try { ctrl.close() } catch (_: Exception) {}
            conids.entries.removeIf { it.value.assoc === this }
            byKey.entries.removeIf { it.key.startsWith("$id|") }
        }
    }

    private class Conn(val assoc: Any, val addr: String, val port: Int) {
        @Volatile var last = System.currentTimeMillis()
    }

    private val assocs = ConcurrentHashMap<Int, Assoc>()
    private val conids = ConcurrentHashMap<Int, Conn>()
    private val byKey = ConcurrentHashMap<String, Int>()
    private val assocSeq = AtomicInteger(0)
    private var nextConid = 1
    private val gwLock = Any()
    @Volatile private var gwChannel: ChannelDirectTCPIP? = null
    @Volatile private var gwOut: OutputStream? = null
    private var gwFailures = 0

    private fun associateUdp(ctrl: Socket, out: OutputStream) {
        val udp = DatagramSocket(InetSocketAddress(InetAddress.getByName("127.0.0.1"), 0))
        val assoc = Assoc(assocSeq.incrementAndGet(), ctrl, udp)
        assocs[assoc.id] = assoc
        reply(out, 0, udp.localPort)
        pool.execute { udpReadLoop(assoc) }
        // the association lives as long as the control connection
        try { while (ctrl.getInputStream().read() >= 0) { } } catch (_: Exception) {}
        assoc.close()
    }

    private fun udpReadLoop(assoc: Assoc) {
        val buf = ByteArray(65535)
        while (!stopped.get() && !assoc.udp.isClosed) {
            val pkt = DatagramPacket(buf, buf.size)
            try { assoc.udp.receive(pkt) } catch (_: Exception) { break }
            if (!pkt.address.isLoopbackAddress) continue
            assoc.client = InetSocketAddress(pkt.address, pkt.port)
            val d = pkt.data
            val len = pkt.length
            if (len < 10 || d[2].toInt() != 0) continue // fragments are not supported (RFC 1928 allows dropping)
            var off = 4
            val addr: ByteArray = when (d[3].toInt()) {
                1 -> d.copyOfRange(off, off + 4).also { off += 4 }
                4 -> d.copyOfRange(off, off + 16).also { off += 16 }
                else -> continue // udpgw speaks IPs only; a local lookup would leak DNS
            }
            if (len < off + 2) continue
            val port = ((d[off].toInt() and 0xff) shl 8) or (d[off + 1].toInt() and 0xff)
            val data = d.copyOfRange(off + 2, len)
            val addrKey = addr.joinToString(",")
            sendToGw(conidFor(assoc, addrKey, port), addr, port, data)
        }
    }

    private fun conidFor(assoc: Assoc, addrKey: String, port: Int): Int = synchronized(gwLock) {
        val key = "${assoc.id}|$addrKey|$port"
        byKey[key]?.let { c -> conids[c]?.last = System.currentTimeMillis(); return c }
        var conid = 1
        for (i in 0 until 65535) {
            val c = nextConid
            nextConid = if (nextConid >= 65535) 1 else nextConid + 1
            if (!conids.containsKey(c)) { conid = c; break }
        }
        conids[conid] = Conn(assoc, addrKey, port)
        byKey[key] = conid
        conid
    }

    private fun frame(flags: Int, conid: Int, addr: ByteArray?, port: Int, data: ByteArray?): ByteArray {
        val body = ByteArrayOutputStream()
        val v6 = addr != null && addr.size == 16
        body.write(flags or (if (v6) FLAG_IPV6 else 0))
        body.write(conid and 0xff)
        body.write((conid shr 8) and 0xff)
        if (addr != null) {
            body.write(addr)
            body.write((port shr 8) and 0xff)
            body.write(port and 0xff)
            if (data != null) body.write(data)
        }
        val b = body.toByteArray()
        return byteArrayOf((b.size and 0xff).toByte(), ((b.size shr 8) and 0xff).toByte()) + b
    }

    private fun sendToGw(conid: Int, addr: ByteArray, port: Int, data: ByteArray) {
        if (data.size > 65000) return
        val pkt = frame(if (port == 53) FLAG_DNS else 0, conid, addr, port, data)
        val out = gwOut ?: connectGw() ?: return
        try {
            synchronized(out) { out.write(pkt); out.flush() }
        } catch (_: Exception) {
            closeGw()
        }
    }

    private fun connectGw(): OutputStream? = synchronized(gwLock) {
        gwOut?.let { return it }
        if (stopped.get()) return null
        return try {
            val (ch, input, output) = openChannel("127.0.0.1", udpgwPort)
            gwChannel = ch
            gwOut = output
            gwFailures = 0
            pool.execute { gwReadLoop(ch, input) }
            output
        } catch (e: Exception) {
            gwFailures++
            if (gwFailures == 1 || gwFailures % 20 == 0) {
                LogRedactor.append("[UDPGW] ⚠️ Could not reach the server's UDPGW port ($udpgwPort): ${e.message}. Calls/games (UDP) will not work.")
            }
            null
        }
    }

    private fun closeGw() = synchronized(gwLock) {
        try { gwChannel?.disconnect() } catch (_: Exception) {}
        gwChannel = null
        gwOut = null
        // the server forgets every conid with the stream; start fresh
        conids.clear()
        byKey.clear()
    }

    private fun gwReadLoop(ch: ChannelDirectTCPIP, input: InputStream) {
        val din = DataInputStream(input)
        try {
            while (!stopped.get()) {
                val len = din.readUnsignedByte() or (din.readUnsignedByte() shl 8)
                val pkt = ByteArray(len).also { din.readFully(it) }
                onGwPacket(pkt)
            }
        } catch (_: Exception) {
        }
        if (gwChannel === ch) closeGw()
    }

    private fun onGwPacket(pkt: ByteArray) {
        if (pkt.size < 3) return
        val flags = pkt[0].toInt() and 0xff
        if (flags and FLAG_KEEPALIVE != 0) return
        val conid = (pkt[1].toInt() and 0xff) or ((pkt[2].toInt() and 0xff) shl 8)
        val alen = if (flags and FLAG_IPV6 != 0) 16 else 4
        if (pkt.size < 3 + alen + 2) return
        val c = conids[conid] ?: return
        val assoc = c.assoc as Assoc
        val client = assoc.client ?: return
        if (!assocs.containsKey(assoc.id)) return
        c.last = System.currentTimeMillis()
        val head = byteArrayOf(0, 0, 0, if (alen == 4) 1 else 4)
        val out = head + pkt.copyOfRange(3, pkt.size) // addr + port + data are already in SOCKS order
        try { assoc.udp.send(DatagramPacket(out, out.size, client)) } catch (_: Exception) {}
    }

    private fun gwKeepaliveLoop() {
        while (!stopped.get()) {
            try { Thread.sleep(KEEPALIVE_MS) } catch (_: InterruptedException) { break }
            gwOut?.let { o -> try { synchronized(o) { o.write(frame(FLAG_KEEPALIVE, 0, null, 0, null)); o.flush() } } catch (_: Exception) { closeGw() } }
            val now = System.currentTimeMillis()
            val idle = conids.entries.filter { now - it.value.last > CONN_IDLE_MS }
            idle.forEach { e ->
                conids.remove(e.key)
                val a = e.value.assoc as Assoc
                byKey.remove("${a.id}|${e.value.addr}|${e.value.port}")
            }
        }
    }
}
