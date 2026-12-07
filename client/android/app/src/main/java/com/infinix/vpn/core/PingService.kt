package com.infinix.vpn.core

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.net.InetSocketAddress
import java.net.Socket

object PingService {

    private const val TIMEOUT_MS = 2500
    private const val CONCURRENCY = 12

    suspend fun testTcpPing(
        host: String,
        port: Int,
        socketProtector: ((Socket) -> Unit)? = null
    ): Int = withContext(Dispatchers.IO) {
        if (host.isBlank() || port !in 1..65535) return@withContext -1
        val socket = Socket()
        try {
            socketProtector?.invoke(socket)
            val start = System.nanoTime()
            socket.connect(InetSocketAddress(host, port), TIMEOUT_MS)
            val elapsedMs = ((System.nanoTime() - start) / 1_000_000L).toInt()
            elapsedMs.coerceAtLeast(1)
        } catch (_: Exception) {
            -1
        } finally {
            try {
                socket.close()
            } catch (_: Exception) {
            }
        }
    }

    suspend fun testAll(
        servers: JSONArray,
        socketProtector: ((Socket) -> Unit)? = null,
        onSingleResult: (serverId: String, latency: Int) -> Unit
    ) = coroutineScope {
        val sem = Semaphore(CONCURRENCY)
        val jobs = (0 until servers.length()).mapNotNull { idx ->
            val srv = servers.optJSONObject(idx) ?: return@mapNotNull null
            val id = srv.optString("id", "")
            val host = srv.optString("server", "")
            val port = srv.optInt("serverPort", 443)
            if (id.isEmpty() || host.isEmpty()) return@mapNotNull null
            async {
                sem.withPermit {
                    val latency = testTcpPing(host, port, socketProtector)
                    onSingleResult(id, latency)
                }
            }
        }
        jobs.awaitAll()
    }
}
