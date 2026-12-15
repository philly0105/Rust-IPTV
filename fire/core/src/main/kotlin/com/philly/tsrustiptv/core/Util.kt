// Small pure helpers every other file uses: a port of roku/app/components/lib/Util.brs without
// the Roku plumbing. Lenient JSON reads, strings, URL encoding, stream formats, zapping, time and
// duration text, ids.
package com.philly.tsrustiptv.core

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.longOrNull
import java.io.ByteArrayOutputStream
import java.util.Calendar
import java.util.TimeZone
import kotlin.random.Random

// ---- lenient JSON (providers send ids and numbers either way: "12" or 12) ------------------------

/** A string, number or boolean as text; "" for null, arrays and objects. Whole floats lose ".0". */
fun JsonElement?.text(): String {
    val p = this as? JsonPrimitive ?: return ""
    if (p is JsonNull) return ""
    if (p.isString) return p.content
    p.booleanOrNull?.let { return if (it) "true" else "false" }
    p.longOrNull?.let { return it.toString() }
    val d = p.doubleOrNull ?: return p.content
    return if (d == Math.floor(d) && !d.isInfinite()) d.toLong().toString() else d.toString()
}

/** A whole number: numbers truncate, numeric strings (" 7.9 ") parse, anything else is 0. */
fun JsonElement?.num(): Long {
    val p = this as? JsonPrimitive ?: return 0
    if (p is JsonNull) return 0
    p.booleanOrNull?.let { if (!p.isString) return if (it) 1 else 0 }
    val s = p.content.trim()
    return s.toLongOrNull() ?: s.toDoubleOrNull()?.takeIf { !it.isNaN() && !it.isInfinite() }?.toLong() ?: 0
}

/** [num] as an Int. */
fun JsonElement?.int(): Int = num().coerceIn(Int.MIN_VALUE.toLong(), Int.MAX_VALUE.toLong()).toInt()

/** True for true, non-zero numbers and the strings "1", "true", "yes", "on" (any case). */
fun JsonElement?.bool(): Boolean {
    val p = this as? JsonPrimitive ?: return false
    if (p is JsonNull) return false
    if (p.isString) return p.content.trim().lowercase() in setOf("1", "true", "yes", "on")
    return p.booleanOrNull ?: (num() != 0L)
}

/** The object, or an empty one for anything else. */
fun JsonElement?.obj(): JsonObject = this as? JsonObject ?: JsonObject(emptyMap())

/** The array, or an empty one for anything else. */
fun JsonElement?.arr(): JsonArray = this as? JsonArray ?: JsonArray(emptyList())

// ---- strings -------------------------------------------------------------------------------------

/** At most `maxLen` characters, with "..." replacing the cut part. */
fun truncate(s: String, maxLen: Int): String = when {
    s.length <= maxLen -> s
    maxLen <= 3 -> s.take(maxLen)
    else -> s.take(maxLen - 3) + "..."
}

/** "07" for 7. */
fun pad2(n: Int): String = if (n in 0..9) "0$n" else n.toString()

private fun isDecoration(c: Int): Boolean =
    c == 0x00AA || c == 0x00B2 || c == 0x00B3 || c == 0x00B9 || c == 0x00BA ||
        c in 0x02B0..0x02FF || c in 0x1D00..0x1DBF || c in 0x200B..0x200F || c in 0x2070..0x209F ||
        c in 0x2190..0x21FF || c in 0x2500..0x27BF || c in 0x2B00..0x2BFF || c in 0x2C60..0x2C7F ||
        c in 0xE000..0xF8FF || c in 0xFE00..0xFE0F || c >= 0x1F000

/**
 * A provider label without its decorations (superscript tags such as "⁴ᴷ", emoji, symbols, box
 * drawing), spaces collapsed and dangling separators trimmed. The text is kept when nothing else
 * would remain.
 */
fun cleanLabel(text: String): String {
    val sb = StringBuilder()
    var changed = false
    var i = 0
    while (i < text.length) {
        val c = text.codePointAt(i)
        i += Character.charCount(c)
        if (isDecoration(c)) changed = true else sb.appendCodePoint(c)
    }
    if (!changed) return text
    var out = sb.toString()
    while (out.contains("  ")) out = out.replace("  ", " ")
    out = out.trim()
    for (tail in listOf("|", "-", ":", "()", "[]")) {
        while (out.length > tail.length && out.endsWith(tail)) out = out.dropLast(tail.length).trim()
    }
    return if (out.isEmpty()) text.trim() else out
}

/** Up to two letters for a logo placeholder: "BBC One" gives "BO", "espn" gives "ES", "" gives "?". */
fun initials(name: String): String {
    val words = name.trim().split(" ").filter { it.isNotEmpty() }
    return when (words.size) {
        0 -> "?"
        1 -> words[0].take(2).uppercase()
        else -> (words[0].take(1) + words[1].take(1)).uppercase()
    }
}

private const val HEX = "0123456789ABCDEF"

private fun hexByte(b: Int): String = "${HEX[(b shr 4) and 15]}${HEX[b and 15]}"

private fun isAlnum(b: Int): Boolean = b in 48..57 || b in 65..90 || b in 97..122

/** A file-name-safe form of an id: A-Z a-z 0-9 - _ stay, every other byte becomes "~XX". */
fun safeName(id: String): String {
    if (id.isEmpty()) return "_"
    val sb = StringBuilder()
    for (byte in id.toByteArray(Charsets.UTF_8)) {
        val b = byte.toInt() and 0xFF
        if (isAlnum(b) || b == 45 || b == 95) sb.append(b.toChar()) else sb.append('~').append(hexByte(b))
    }
    return sb.toString()
}

/** The UTF-8 size of a string in bytes. */
fun byteLen(s: String): Int = s.toByteArray(Charsets.UTF_8).size

// ---- URLs ----------------------------------------------------------------------------------------

/** A query-string value: UTF-8, every byte but A-Z a-z 0-9 - _ . ~ as %XX. */
fun urlEncode(value: String): String {
    val sb = StringBuilder()
    for (byte in value.toByteArray(Charsets.UTF_8)) {
        val b = byte.toInt() and 0xFF
        if (isAlnum(b) || b == 45 || b == 46 || b == 95 || b == 126) sb.append(b.toChar()) else sb.append('%').append(hexByte(b))
    }
    return sb.toString()
}

/** The reverse of [urlEncode], for form posts too: "+" is a space. A bad escape stays as typed. */
fun urlDecode(value: String): String {
    val out = ByteArrayOutputStream()
    var i = 0
    while (i < value.length) {
        val c = value[i]
        if (c == '+') {
            out.write(32)
            i++
        } else if (c == '%' && i + 2 < value.length &&hexValue(value, i + 1) >= 0) {
            out.write(hexValue(value, i + 1))
            i += 3
        } else {
            val cp = value.codePointAt(i)
            val n = Character.charCount(cp)
            out.write(value.substring(i, i + n).toByteArray(Charsets.UTF_8))
            i += n
        }
    }
    return out.toString("UTF-8")
}

/** The value of the two hex digits at `at`, or -1. */
private fun hexValue(s: String, at: Int): Int {
    if (at + 2 > s.length) return -1
    val hi = HEX.indexOf(s[at].uppercaseChar())
    val lo = HEX.indexOf(s[at + 1].uppercaseChar())
    return if (hi < 0 || lo < 0) -1 else hi * 16 + lo
}

/** A query string from a map, values encoded, in the order of `keys`; missing values are skipped. */
fun httpQuery(params: Map<String, Any?>, keys: List<String>): String =
    keys.filter { params[it] != null }.joinToString("&") { "$it=${urlEncode(params[it].toString())}" }

/** The lowercased extension of a URL's path ("m3u8"), or "". */
fun urlExtension(url: String): String {
    var path = url
    for (mark in listOf("?", "#")) {
        val at = path.indexOf(mark)
        if (at >= 0) path = path.substring(0, at)
    }
    val scheme = path.indexOf("://")
    if (scheme >= 0) {
        val slash = path.indexOf('/', scheme + 3)
        if (slash < 0) return ""
        path = path.substring(slash)
    }
    val lastSlash = path.lastIndexOf('/')
    val lastDot = path.lastIndexOf('.')
    if (lastDot <= lastSlash) return ""
    return path.substring(lastDot + 1).lowercase()
}

/**
 * The stream format of a URL, as on Roku: "hls" for .m3u8 or no telling extension (most
 * extensionless live addresses are HLS), "dash", "mp4", "mkv", "mp3", "ts" for MPEG-TS, or "" for
 * containers that are never offered (flv, avi, wmv).
 */
fun streamFormat(url: String): String = when (urlExtension(url)) {
    "m3u8", "m3u" -> "hls"
    "mpd" -> "dash"
    "mp4", "m4v", "mov" -> "mp4"
    "mkv", "webm" -> "mkv"
    "mp3" -> "mp3"
    "ts", "mts", "m2ts" -> "ts"
    "flv", "avi", "wmv" -> ""
    else -> "hls"
}

/**
 * The request headers of a channel: the source's, with the channel's own on top. Empty values are
 * dropped; null when there are none.
 */
fun mergeHeaders(source: StreamHeaders?, channel: StreamHeaders?): StreamHeaders? {
    fun pick(a: String?, b: String?): String? = b?.takeIf { it.isNotEmpty() } ?: a?.takeIf { it.isNotEmpty() }
    val out = StreamHeaders(
        userAgent = pick(source?.userAgent, channel?.userAgent),
        referrer = pick(source?.referrer, channel?.referrer),
        origin = pick(source?.origin, channel?.origin),
    )
    return if (out.userAgent == null && out.referrer == null && out.origin == null) null else out
}

/** A web origin; [toString] leaves the port out when it is the scheme's default. */
data class Origin(val scheme: String, val host: String, val port: Int) {
    override fun toString(): String =
        "$scheme://$host" + if (port != defaultPort(scheme)) ":$port" else ""
}

private fun defaultPort(scheme: String): Int = if (scheme == "https") 443 else 80

/**
 * A server typed on the remote ("192.168.1.20:8080", "http://host.tv:80/", "https://x.tv/path")
 * as an [Origin], or null when it isn't a web address. A missing scheme means http. User info
 * ("user:pass@host") is refused: credentials have their own fields.
 */
fun parseOrigin(input: String): Origin? {
    val text = input.trim()
    if (text.isEmpty() || text.any { it.code <= 32 || it.code == 127 }) return null
    val sep = text.indexOf("://")
    val scheme = if (sep < 0) "http" else text.substring(0, sep).lowercase()
    val rest = if (sep < 0) text else text.substring(sep + 3)
    if (scheme != "http" && scheme != "https") return null

    var authority = rest
    for (mark in listOf("/", "?", "#")) {
        val at = authority.indexOf(mark)
        if (at >= 0) authority = authority.substring(0, at)
    }
    if (authority.isEmpty() || authority.contains('@')) return null

    var portText = ""
    val host: String
    if (authority.startsWith("[")) {
        val close = authority.indexOf(']')
        if (close < 0) return null
        val inner = authority.substring(1, close)
        val after = authority.substring(close + 1)
        if (after.isNotEmpty()) {
            if (!after.startsWith(":")) return null
            portText = after.substring(1)
            if (portText.isEmpty()) return null
        }
        if (inner.isEmpty() || inner.any { it !in "0123456789abcdefABCDEF:." }) return null
        host = "[" + inner.lowercase() + "]"
    } else {
        val colon = authority.indexOf(':')
        var h = authority
        if (colon >= 0) {
            h = authority.substring(0, colon)
            portText = authority.substring(colon + 1)
            if (portText.isEmpty()) return null
        }
        h = h.lowercase().removeSuffix(".")
        if (h.isEmpty() || h.any { it !in "abcdefghijklmnopqrstuvwxyz0123456789.-_" }) return null
        host = h
    }

    var port = defaultPort(scheme)
    if (portText.isNotEmpty()) {
        if (portText.length > 5 || portText.any { it !in '0'..'9' }) return null
        port = portText.toInt()
        if (port < 1 || port > 65535) return null
    }
    return Origin(scheme, host, port)
}

// ---- lists ---------------------------------------------------------------------------------------

/** The index a zap of `step` lands on, wrapping at both ends like a TV. */
fun zapIndex(current: Int, step: Int, count: Int): Int =
    if (count <= 0) 0 else (((current + step) % count) + count) % count

/** The index `pages` pages away in a list, clamped to the ends (no wrap). */
fun pageIndex(current: Int, pages: Int, pageSize: Int, count: Int): Int =
    if (count <= 0) 0 else (current + pages * pageSize).coerceIn(0, count - 1)

// ---- time ----------------------------------------------------------------------------------------

/** Now, in Unix seconds (UTC). */
fun nowSec(): Long = System.currentTimeMillis() / 1000

private fun calendar(sec: Long, zone: TimeZone): Calendar =
    Calendar.getInstance(zone).apply { timeInMillis = sec * 1000 }

/** A Unix time as a local wall clock: "9:05 PM", or "21:05" with `use24h`. */
fun clockText(sec: Long, use24h: Boolean, zone: TimeZone = TimeZone.getDefault()): String {
    val cal = calendar(sec, zone)
    val h = cal.get(Calendar.HOUR_OF_DAY)
    val mins = pad2(cal.get(Calendar.MINUTE))
    if (use24h) return pad2(h) + ":" + mins
    val h12 = if (h % 12 == 0) 12 else h % 12
    return "$h12:$mins" + if (h >= 12) " PM" else " AM"
}

/** The local calendar day of a Unix time as days since 1970, so two times compare by day. */
fun localDay(sec: Long, zone: TimeZone = TimeZone.getDefault()): Long =
    Math.floorDiv(sec + zone.getOffset(sec * 1000) / 1000, 86400L)

/** How a day reads seen from `nowSec`. */
sealed interface DayLabel {
    data object Today : DayLabel
    data object Tomorrow : DayLabel
    data object Yesterday : DayLabel

    /** Another day, already written out: "Mon 14 Dec". */
    data class Date(val text: String) : DayLabel
}

private val weekdays = listOf("Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat")
private val months = listOf("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")

/** Today, Tomorrow, Yesterday, or the date ("Mon 14 Dec") for the day of `sec` seen from `nowSec`. */
fun dayLabel(sec: Long, nowSec: Long, zone: TimeZone = TimeZone.getDefault()): DayLabel {
    when (localDay(sec, zone) - localDay(nowSec, zone)) {
        0L -> return DayLabel.Today
        1L -> return DayLabel.Tomorrow
        -1L -> return DayLabel.Yesterday
    }
    val cal = calendar(sec, zone)
    return DayLabel.Date(
        weekdays[cal.get(Calendar.DAY_OF_WEEK) - 1] + " " + cal.get(Calendar.DAY_OF_MONTH) + " " + months[cal.get(Calendar.MONTH)],
    )
}

/** A duration in seconds as "1h 32m", "45m" or "30s" ("" for 0 or less). */
fun durationText(sec: Long): String {
    if (sec <= 0) return ""
    if (sec < 60) return "${sec}s"
    val mins = sec / 60
    if (mins < 60) return "${mins}m"
    val rest = mins % 60
    return if (rest == 0L) "${mins / 60}h" else "${mins / 60}h ${rest}m"
}

/** A position as a clock: "1:02:03" or "2:03". */
fun positionText(seconds: Long): String {
    val sec = seconds.coerceAtLeast(0)
    val h = sec / 3600
    val mins = ((sec % 3600) / 60).toInt()
    val s = (sec % 60).toInt()
    return if (h > 0) "$h:${pad2(mins)}:${pad2(s)}" else "$mins:${pad2(s)}"
}

/** How far through something is, 0..1 (0 when the total is unknown). */
fun fraction(position: Number, total: Number): Double {
    val d = total.toDouble()
    if (d <= 0) return 0.0
    return (position.toDouble() / d).coerceIn(0.0, 1.0)
}

// ---- ids -----------------------------------------------------------------------------------------

private const val BASE36 = "0123456789abcdefghijklmnopqrstuvwxyz"

/** A fresh id: the prefix, the time in base 36 and four random base-36 characters ("s1lz3k9x2a"). */
fun uid(prefix: String): String = prefix + base36(nowSec()) + randomChars(4)

/** `n` random base-36 characters. */
fun randomChars(n: Int): String = buildString { repeat(n) { append(BASE36[Random.nextInt(36)]) } }

/** A whole number in base 36 ("10" for 36). */
fun base36(n: Long): String = if (n <= 0) "0" else n.toString(36)
