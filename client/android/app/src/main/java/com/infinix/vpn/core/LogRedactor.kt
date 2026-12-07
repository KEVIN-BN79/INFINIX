package com.infinix.vpn.core

import java.text.SimpleDateFormat
import java.util.ArrayDeque
import java.util.Date
import java.util.Locale

object LogRedactor {
    private const val MAX_LOGS = 400
    private const val MAX_LINE = 1500
    private val buffer = ArrayDeque<String>(MAX_LOGS)
    private val listeners = mutableListOf<(String) -> Unit>()
    private val lock = Any()

    private val uuidRegex = Regex("[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}")
    private val bearerRegex = Regex("(?i)(bearer|authorization|password|secret|private_key)\\s*[:=]\\s*\\S+")

    fun redact(raw: String): String {
        return raw
            .replace(uuidRegex, "[REDACTED-UUID]")
            .replace(bearerRegex, "$1=[REDACTED]")
    }

    fun append(message: String): String {
        val ts = SimpleDateFormat("HH:mm:ss", Locale.US).format(Date())
        // a core can print huge lines (dumped configs, stack traces): cap them so 400 lines stay a few hundred KB
        val trimmed = message.trimEnd().let { if (it.length > MAX_LINE) it.substring(0, MAX_LINE) + " …" else it }
        val safe = "[$ts] ${redact(trimmed)}"
        if (com.infinix.vpn.BuildConfig.DEBUG) android.util.Log.i("InfinixClient", safe) // debug builds only (adb logcat)
        val snapshotListeners: List<(String) -> Unit>
        synchronized(lock) {
            if (buffer.size >= MAX_LOGS) {
                buffer.removeFirst()
            }
            buffer.addLast(safe)
            snapshotListeners = listeners.toList()
        }
        snapshotListeners.forEach { it(safe) }
        return safe
    }

    fun getAll(): List<String> = synchronized(lock) { buffer.toList() }

    fun clear() = synchronized(lock) { buffer.clear() }

    fun addListener(listener: (String) -> Unit) = synchronized(lock) {
        listeners.add(listener)
    }

    fun removeListener(listener: (String) -> Unit) = synchronized(lock) {
        listeners.remove(listener)
    }
}
