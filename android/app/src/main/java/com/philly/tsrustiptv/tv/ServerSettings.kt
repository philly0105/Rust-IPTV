package com.philly.tsrustiptv.tv

import android.content.Context

/**
 * The server the app opens, and the password Caddy asks for, in the app's private preferences.
 * Nothing else on the device can read them; uninstalling the app removes them.
 */
class ServerSettings(context: Context) {
    private val prefs = context.getSharedPreferences("server", Context.MODE_PRIVATE)

    val origin: ServerOrigin?
        get() = prefs.getString(KEY_ORIGIN, null)?.let { ServerOrigin.fromUserInput(it) }

    val user: String get() = prefs.getString(KEY_USER, "") ?: ""
    val password: String get() = prefs.getString(KEY_PASSWORD, "") ?: ""

    fun save(origin: ServerOrigin, user: String, password: String) {
        prefs.edit()
            .putString(KEY_ORIGIN, origin.toString())
            .putString(KEY_USER, user)
            .putString(KEY_PASSWORD, password)
            .apply()
    }

    private companion object {
        const val KEY_ORIGIN = "origin"
        const val KEY_USER = "user"
        const val KEY_PASSWORD = "password"
    }
}
