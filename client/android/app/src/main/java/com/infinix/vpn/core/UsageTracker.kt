package com.infinix.vpn.core

import android.content.Context
import androidx.security.crypto.EncryptedFile
import androidx.security.crypto.MasterKey
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.nio.charset.StandardCharsets
import java.time.LocalDate
import java.time.format.DateTimeFormatter

/**
 * One instance per process ([get]): the client service writes and the UI bridge reads. Two instances each kept their
 * own cached copy, so the usage screen showed the numbers from when it was first opened.
 */
class UsageTracker private constructor(context: Context) {
    companion object {
        @Volatile
        private var instance: UsageTracker? = null

        fun get(context: Context): UsageTracker =
            instance ?: synchronized(this) { instance ?: UsageTracker(context).also { instance = it } }
    }

    private val appContext = context.applicationContext
    private val usageFile = File(appContext.filesDir, "usage.enc.json")
    private val lock = Any()
    private val dateFmt = DateTimeFormatter.ISO_LOCAL_DATE

    private val masterKey: MasterKey by lazy {
        MasterKey.Builder(appContext)
            .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
            .build()
    }

    private var cachedMap: MutableMap<String, DayUsage>? = null
    private var lastFlushMs = 0L

    data class DayUsage(
        var down: Long = 0L,
        var up: Long = 0L,
        var duration: Long = 0L
    )

    private fun loadMap(): MutableMap<String, DayUsage> {
        cachedMap?.let { return it }
        val map = mutableMapOf<String, DayUsage>()
        if (usageFile.exists()) {
            try {
                val ef = EncryptedFile.Builder(
                    appContext,
                    usageFile,
                    masterKey,
                    EncryptedFile.FileEncryptionScheme.AES256_GCM_HKDF_4KB
                ).build()
                val raw = ef.openFileInput().use { it.readBytes().toString(StandardCharsets.UTF_8) }
                val root = JSONObject(raw)
                val keys = root.keys()
                while (keys.hasNext()) {
                    val k = keys.next()
                    val obj = root.optJSONObject(k) ?: continue
                    map[k] = DayUsage(
                        down = obj.optLong("down", 0L).coerceAtLeast(0L),
                        up = obj.optLong("up", 0L).coerceAtLeast(0L),
                        duration = obj.optLong("duration", 0L).coerceAtLeast(0L)
                    )
                }
            } catch (_: Exception) {
            }
        }
        cachedMap = map
        return map
    }

    fun recordDelta(deltaDown: Long, deltaUp: Long, deltaDurationSec: Long, forceFlush: Boolean = false) {
        synchronized(lock) {
            val map = loadMap()
            val today = LocalDate.now().format(dateFmt)
            val entry = map.getOrPut(today) { DayUsage() }
            if (deltaDown > 0) entry.down += deltaDown
            if (deltaUp > 0) entry.up += deltaUp
            if (deltaDurationSec > 0) entry.duration += deltaDurationSec

            // Prune entries older than 14 days
            val cutoff = LocalDate.now().minusDays(14).format(dateFmt)
            map.keys.filter { it < cutoff }.forEach { map.remove(it) }

            val now = System.currentTimeMillis()
            if (forceFlush || now - lastFlushMs >= 15_000L) {
                lastFlushMs = now
                saveMap(map)
            }
        }
    }

    fun flush() {
        synchronized(lock) {
            val map = loadMap()
            lastFlushMs = System.currentTimeMillis()
            saveMap(map)
        }
    }

    fun get7Days(): JSONArray {
        synchronized(lock) {
            val map = loadMap()
            val arr = JSONArray()
            val today = LocalDate.now()
            for (i in 6 downTo 0) {
                val key = today.minusDays(i.toLong()).format(dateFmt)
                val u = map[key] ?: DayUsage()
                arr.put(JSONObject().apply {
                    put("date", key)
                    put("down", u.down)
                    put("up", u.up)
                    put("duration", u.duration)
                })
            }
            return arr
        }
    }

    private fun saveMap(map: Map<String, DayUsage>) {
        try {
            val root = JSONObject()
            for ((k, v) in map) {
                root.put(k, JSONObject().apply {
                    put("down", v.down)
                    put("up", v.up)
                    put("duration", v.duration)
                })
            }
            if (usageFile.exists()) usageFile.delete()
            val ef = EncryptedFile.Builder(
                appContext,
                usageFile,
                masterKey,
                EncryptedFile.FileEncryptionScheme.AES256_GCM_HKDF_4KB
            ).build()
            ef.openFileOutput().use { it.write(root.toString().toByteArray(StandardCharsets.UTF_8)) }
        } catch (_: Exception) {
        }
    }
}
