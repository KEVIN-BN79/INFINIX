package com.infinix.vpn.vpn

import android.content.Intent
import android.net.VpnService
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

class InfinixTileService : TileService() {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var collectorJob: Job? = null

    override fun onStartListening() {
        super.onStartListening()
        collectorJob?.cancel()
        collectorJob = scope.launch {
            VpnStateHolder.phase.collect { phase ->
                val tile = qsTile ?: return@collect
                tile.state = when (phase) {
                    "connected" -> Tile.STATE_ACTIVE
                    "connecting", "reconnecting" -> Tile.STATE_ACTIVE
                    else -> Tile.STATE_INACTIVE
                }
                tile.updateTile()
            }
        }
    }

    override fun onStopListening() {
        collectorJob?.cancel()
        super.onStopListening()
    }

    override fun onClick() {
        super.onClick()
        val current = VpnStateHolder.phase.value
        if (current == "connected" || current == "connecting") {
            startService(Intent(this, InfinixVpnService::class.java).setAction(InfinixVpnService.ACTION_STOP))
        } else {
            val prep = VpnService.prepare(this)
            if (prep == null) {
                startForegroundService(Intent(this, InfinixVpnService::class.java).setAction(InfinixVpnService.ACTION_START))
            } else {
                val launch = packageManager.getLaunchIntentForPackage(packageName)
                if (launch != null) {
                    launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                        // Android 14+: the Intent overload throws for apps targeting API 34+
                        val pi = android.app.PendingIntent.getActivity(
                            this, 0, launch,
                            android.app.PendingIntent.FLAG_IMMUTABLE or android.app.PendingIntent.FLAG_UPDATE_CURRENT
                        )
                        startActivityAndCollapse(pi)
                    } else {
                        @Suppress("DEPRECATION")
                        startActivityAndCollapse(launch)
                    }
                }
            }
        }
    }

    override fun onDestroy() {
        scope.cancel()
        super.onDestroy()
    }
}
