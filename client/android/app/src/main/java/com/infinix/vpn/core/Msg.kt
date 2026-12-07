package com.infinix.vpn.core

import android.content.Context
import org.json.JSONObject

/**
 * User-facing native messages (errors, statuses) in the app's UI language.
 * Same catalog as the desktop main process: src/renderer/messages.json, copied into assets/renderer/ at build time.
 * The language follows the stored "language" setting (SecureStorage updates [lang] whenever it loads the state).
 */
object Msg {
    private val LANGS = setOf("en", "fa", "ru", "ar", "zh", "tr")

    @Volatile
    private var catalog: JSONObject = JSONObject()

    @Volatile
    var lang: String = "en"
        set(value) {
            if (value in LANGS) field = value
        }

    fun init(context: Context) {
        if (catalog.length() > 0) return
        catalog = try {
            context.applicationContext.assets.open("renderer/messages.json").use { JSONObject(it.readBytes().toString(Charsets.UTF_8)) }
        } catch (e: Exception) {
            LogRedactor.append("[i18n] messages.json not loaded: ${e.message}")
            JSONObject()
        }
    }

    /** t("subBadStatus", "code" to 404) */
    fun t(key: String, vararg params: Pair<String, Any?>): String {
        val entry = catalog.optJSONObject(key)
        var s = entry?.optString(lang)?.takeIf { it.isNotEmpty() } ?: entry?.optString("en")?.takeIf { it.isNotEmpty() } ?: key
        for ((k, v) in params) s = s.replace("{$k}", v?.toString() ?: "")
        return s
    }
}
