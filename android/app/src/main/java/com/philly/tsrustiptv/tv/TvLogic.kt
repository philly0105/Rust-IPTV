package com.philly.tsrustiptv.tv

import java.net.URI
import java.util.Base64

/*
 * The app's decisions that need no Android classes, so plain JVM unit tests cover them:
 * which server to trust, what the native player may load, and what each remote key does.
 */

/** The server the app opens, as `scheme://host[:port]` with no path. */
data class ServerOrigin(val scheme: String, val host: String, val port: Int) {
    /** `https://tv.example:8443`, with the port left out when it is the scheme's default. */
    override fun toString(): String =
        if (port == defaultPort(scheme)) "$scheme://$host" else "$scheme://$host:$port"

    /** The TV page on this server. */
    fun tvUrl(): String = "$this/tv"

    /** True when [url] is on this server: same scheme, host and port. */
    fun owns(url: String?): Boolean = url != null && parseOrigin(url) == this

    companion object {
        /**
         * The origin of what the user typed on the setup screen: `192.168.1.20:7180`,
         * `http://nas.local:7180/` or `https://tv.example.ts.net/tv`. A missing scheme means
         * http, the way the server runs on a home network. Null when it isn't a web address.
         */
        fun fromUserInput(input: String): ServerOrigin? {
            val text = input.trim()
            if (text.isEmpty() || text.any { it.isWhitespace() }) return null
            val withScheme = if ("://" in text) text else "http://$text"
            return parseOrigin(withScheme)
        }
    }
}

private fun defaultPort(scheme: String): Int = if (scheme == "https") 443 else 80

/** The origin of an absolute http(s) URL, or null. User info in the URL is refused. */
fun parseOrigin(url: String): ServerOrigin? {
    val uri = try {
        URI(url)
    } catch (_: Exception) {
        return null
    }
    val scheme = uri.scheme?.lowercase() ?: return null
    if (scheme != "http" && scheme != "https") return null
    if (uri.rawUserInfo != null) return null
    val host = uri.host?.lowercase()?.takeIf { it.isNotEmpty() } ?: return null
    val port = if (uri.port == -1) defaultPort(scheme) else uri.port
    if (port !in 1..65535) return null
    return ServerOrigin(scheme, host, port)
}

/** What the page asks the native player to play (`NativePlayRequest` in `bridge.ts`). */
data class PlayRequest(
    val url: String,
    val kind: String,
    val title: String,
    val subtitle: String?,
    val channelNumber: Int?,
) {
    /** The container hint for Media3: HLS and DASH by name, everything else detected. */
    fun mimeType(): String? = when (kind) {
        "hls" -> "application/x-mpegURL"
        "dash" -> "application/dash+xml"
        else -> null
    }

    /** The zap banner's first line: `12  BBC One`. */
    fun bannerTitle(): String = if (channelNumber != null) "$channelNumber  $title" else title

    /** Why the player refuses this request, or null to play it. Only the server's streams play. */
    fun refusal(server: ServerOrigin): String? = when {
        !server.owns(url) -> "This stream isn't on your Tsrust IPTV server"
        title.isBlank() -> "This channel has no name"
        else -> null
    }
}

/** What a remote key does while the native player covers the page. */
enum class PlayerAction { NEXT_CHANNEL, PREVIOUS_CHANNEL, CLOSE, SHOW_INFO, PLAY_PAUSE, STOP, IGNORE }

/**
 * Remote keys while playing. The Fire TV remote has no channel keys, so Up is the next channel
 * (CH+) and Down the previous one, as on a set-top box; remotes that have CH+/CH- keys use them.
 * Key codes are Android's `KeyEvent.KEYCODE_*` values; the Android unit test checks they match.
 */
object PlayerKeys {
    const val DPAD_UP = 19
    const val DPAD_DOWN = 20
    const val DPAD_LEFT = 21
    const val DPAD_RIGHT = 22
    const val DPAD_CENTER = 23
    const val ENTER = 66
    const val BACK = 4
    const val ESCAPE = 111
    const val MENU = 82
    const val INFO = 165
    const val CHANNEL_UP = 166
    const val CHANNEL_DOWN = 167
    const val PAGE_UP = 92
    const val PAGE_DOWN = 93
    const val MEDIA_PLAY_PAUSE = 85
    const val MEDIA_PLAY = 126
    const val MEDIA_PAUSE = 127
    const val MEDIA_STOP = 86
    const val MEDIA_NEXT = 87
    const val MEDIA_PREVIOUS = 88

    fun actionFor(keyCode: Int): PlayerAction = when (keyCode) {
        DPAD_UP, CHANNEL_UP, PAGE_UP, MEDIA_NEXT -> PlayerAction.NEXT_CHANNEL
        DPAD_DOWN, CHANNEL_DOWN, PAGE_DOWN, MEDIA_PREVIOUS -> PlayerAction.PREVIOUS_CHANNEL
        BACK, ESCAPE -> PlayerAction.CLOSE
        DPAD_CENTER, ENTER, INFO, MENU, DPAD_LEFT, DPAD_RIGHT -> PlayerAction.SHOW_INFO
        MEDIA_PLAY_PAUSE, MEDIA_PLAY, MEDIA_PAUSE -> PlayerAction.PLAY_PAUSE
        MEDIA_STOP -> PlayerAction.STOP
        else -> PlayerAction.IGNORE
    }

    /** The step `window.tsrustTv.zap` takes for a channel action, or null for any other. */
    fun zapStep(action: PlayerAction): Int? = when (action) {
        PlayerAction.NEXT_CHANNEL -> 1
        PlayerAction.PREVIOUS_CHANNEL -> -1
        else -> null
    }
}

/** The `Authorization` header for the server's password (Caddy's basic_auth), or null. */
fun basicAuthHeader(user: String, password: String): String? {
    if (user.isEmpty() && password.isEmpty()) return null
    val token = Base64.getEncoder().encodeToString("$user:$password".toByteArray(Charsets.UTF_8))
    return "Basic $token"
}

/** [value] as a JavaScript string literal, safe to splice into `evaluateJavascript`. */
fun jsString(value: String): String {
    val out = StringBuilder(value.length + 2).append('"')
    for (c in value) {
        when (c) {
            '"' -> out.append("\\\"")
            '\\' -> out.append("\\\\")
            '\n' -> out.append("\\n")
            '\r' -> out.append("\\r")
            '\t' -> out.append("\\t")
            '<' -> out.append("\\u003c")
            '>' -> out.append("\\u003e")
            ' ' -> out.append("\\u2028")
            ' ' -> out.append("\\u2029")
            else -> if (c < ' ') out.append(String.format("\\u%04x", c.code)) else out.append(c)
        }
    }
    return out.append('"').toString()
}

/** The script that reports a player state to the page (`TvPageApi.onPlayer`). */
fun onPlayerScript(state: String, message: String? = null): String {
    val event = if (message == null) "{state:${jsString(state)}}"
    else "{state:${jsString(state)},message:${jsString(message)}}"
    return "window.tsrustTv&&window.tsrustTv.onPlayer($event)"
}

/** The script that zaps (`TvPageApi.zap`). */
fun zapScript(step: Int): String = "window.tsrustTv&&window.tsrustTv.zap($step)"

/** The script for Back with the player closed; the page answers true when it used it. */
const val BACK_SCRIPT = "!!(window.tsrustTv&&window.tsrustTv.back())"
