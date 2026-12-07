package com.infinix.vpn.vpn

import android.app.Service
import android.content.Intent
import android.os.Bundle
import android.os.IBinder
import android.os.ResultReceiver
import com.wireguard.android.backend.GoBackend
import com.wireguard.android.backend.Tunnel
import com.wireguard.config.Config
import java.io.ByteArrayInputStream
import java.util.concurrent.Executors

/**
 * Hosts the official wireguard-android backend (wireguard-go) in its OWN process (":wireguard", see manifest).
 *
 * Why a separate process: Xray (libv2ray) and wireguard-go are both Go shared libraries, and the Go runtime does
 * not support two runtimes in one process — after a V2Ray session, loading libwg-go killed the app.
 * The main process talks to this service with intents + ResultReceiver (both stay inside the app).
 */
class WgHostService : Service() {

    companion object {
        const val ACTION_UP = "com.infinix.vpn.wg.UP"
        const val ACTION_DOWN = "com.infinix.vpn.wg.DOWN"
        const val ACTION_STATS = "com.infinix.vpn.wg.STATS"
        const val EXTRA_CONFIG = "config"
        const val EXTRA_RECEIVER = "receiver"
        const val RESULT_OK = 0
        const val RESULT_ERROR = 1
        private const val HANDSHAKE_TIMEOUT_MS = 15_000L
    }

    private val worker = Executors.newSingleThreadExecutor()
    private val backend by lazy { GoBackend(applicationContext) }
    @Volatile private var config: Config? = null
    @Volatile private var upSeq = 0

    private val tunnel = object : Tunnel {
        override fun getName() = "infinix-wg"
        override fun onStateChange(newState: Tunnel.State) {}
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        @Suppress("DEPRECATION") // typed overload needs API 33; minSdk is 30
        val receiver = intent?.getParcelableExtra<ResultReceiver>(EXTRA_RECEIVER)
        when (intent?.action) {
            ACTION_UP -> {
                val seq = ++upSeq
                val text = intent.getStringExtra(EXTRA_CONFIG).orEmpty()
                worker.execute { up(seq, text, receiver) }
            }
            ACTION_DOWN -> {
                upSeq++ // a pending UP stops waiting for its handshake
                worker.execute {
                    down()
                    receiver?.send(RESULT_OK, Bundle())
                    stopSelf()
                }
            }
            ACTION_STATS -> {
                val b = Bundle()
                try {
                    val st = backend.getStatistics(tunnel)
                    b.putLong("rx", st.totalRx())
                    b.putLong("tx", st.totalTx())
                } catch (_: Exception) {
                }
                receiver?.send(RESULT_OK, b)
            }
        }
        return START_NOT_STICKY
    }

    private fun up(seq: Int, text: String, receiver: ResultReceiver?) {
        fun fail(kind: String, msg: String) {
            down()
            receiver?.send(RESULT_ERROR, Bundle().apply { putString("kind", kind); putString("msg", msg) })
        }
        try {
            down()
            val cfg = Config.parse(ByteArrayInputStream(text.toByteArray()))
            backend.setState(tunnel, Tunnel.State.UP, cfg)
            config = cfg
            val peer = cfg.peers.first().publicKey
            val deadline = System.currentTimeMillis() + HANDSHAKE_TIMEOUT_MS
            while (System.currentTimeMillis() < deadline) {
                if (seq != upSeq) return fail("canceled", "")
                val hs = try {
                    backend.getStatistics(tunnel).peer(peer)?.latestHandshakeEpochMillis ?: 0L
                } catch (_: Exception) {
                    0L
                }
                if (hs > 0) {
                    receiver?.send(RESULT_OK, Bundle())
                    return
                }
                Thread.sleep(400)
            }
            fail("noHandshake", "")
        } catch (e: com.wireguard.config.BadConfigException) {
            fail("badConfig", e.message ?: "")
        } catch (e: Exception) {
            fail("error", "${e.javaClass.simpleName}: ${e.message ?: ""}")
        }
    }

    private fun down() {
        if (config == null) return
        try {
            backend.setState(tunnel, Tunnel.State.DOWN, null)
        } catch (_: Exception) {
        }
        config = null
    }

    override fun onDestroy() {
        down()
        worker.shutdownNow()
        super.onDestroy()
    }
}
