package com.infinix.vpn.core

import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.drawable.BitmapDrawable
import android.graphics.drawable.Drawable
import android.os.Build
import android.util.Base64
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream

object AppInventory {

    @Volatile
    private var cachedApps: JSONArray? = null
    @Volatile
    private var cachedAtMs: Long = 0L

    suspend fun getInstalledApps(context: Context): JSONArray = withContext(Dispatchers.IO) {
        val now = System.currentTimeMillis()
        cachedApps?.let { if (now - cachedAtMs < 60_000L) return@withContext it }

        val pm = context.packageManager
        val selfPkg = context.packageName
        val launcherIntent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        val resolved = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            pm.queryIntentActivities(launcherIntent, PackageManager.ResolveInfoFlags.of(PackageManager.MATCH_ALL.toLong()))
        } else {
            @Suppress("DEPRECATION")
            pm.queryIntentActivities(launcherIntent, PackageManager.MATCH_ALL)
        }

        val seen = HashSet<String>()
        val apps = mutableListOf<ApplicationInfo>()
        for (ri in resolved) {
            val ai = ri.activityInfo?.applicationInfo ?: continue
            if (ai.packageName != selfPkg && seen.add(ai.packageName)) {
                apps.add(ai)
            }
        }

        val sorted = apps.sortedWith(
            compareBy<ApplicationInfo> { (it.flags and ApplicationInfo.FLAG_SYSTEM) != 0 }
                .thenBy { pm.getApplicationLabel(it).toString().lowercase() }
        )

        val list = JSONArray()
        for (info in sorted) {
            val label = pm.getApplicationLabel(info).toString()
            val iconDataUrl = encodeDrawableToDataUrl(info.loadIcon(pm))
            list.put(JSONObject().apply {
                put("exeName", info.packageName)
                put("title", label)
                put("isRunning", false)
                if (iconDataUrl != null) put("icon", iconDataUrl)
            })
        }
        cachedApps = list
        cachedAtMs = now
        list
    }

    private fun encodeDrawableToDataUrl(drawable: Drawable): String? {
        return try {
            val size = 36
            val bitmap = if (drawable is BitmapDrawable && drawable.bitmap != null) {
                Bitmap.createScaledBitmap(drawable.bitmap, size, size, true)
            } else {
                val bmp = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
                val canvas = Canvas(bmp)
                drawable.setBounds(0, 0, canvas.width, canvas.height)
                drawable.draw(canvas)
                bmp
            }
            val out = ByteArrayOutputStream()
            bitmap.compress(Bitmap.CompressFormat.PNG, 85, out)
            val b64 = Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
            "data:image/png;base64,$b64"
        } catch (_: Exception) {
            null
        }
    }
}
