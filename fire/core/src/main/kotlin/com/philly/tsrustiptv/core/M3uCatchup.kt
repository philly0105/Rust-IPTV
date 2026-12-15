// M3U catch-up addresses (m3u area): the archive URL builder of roku/app/components/lib/M3u.brs
// (a port of crates/iptv-core/src/catchup/m3u.rs; shared cases in
// roku/tests/fixtures/m3u/catchup-url-cases.json). Builds text only, never makes a request.
package com.philly.tsrustiptv.core

import java.util.Calendar
import java.util.TimeZone

object M3uCatchup {
    private val xc = Regex("^(https?://.+?)/(?:live/)?([^/?#]+)/([^/?#]+)/([^/?#.]+)(\\.[A-Za-z0-9]+)?(\\?[^#]*)?$")
    private val flussonic = Regex("^(https?://[^/]+)/(.*)/([^/]*)(mpegts|\\.m3u8)(\\?[^#]*)?$")
    private val letters = Regex("^[A-Za-z]+$")
    private val leadingIntRe = Regex("^\\s*[-+]?([0-9]*)")

    /**
     * The type a catch-up type is handled as ("default", "append", "shift", "xc", "flussonic"), or
     * "" when no archive address can be built for it.
     */
    fun kind(kind: String): String = when (val k = kind.trim().lowercase()) {
        "default", "append", "shift", "xc", "flussonic" -> k
        "timeshift" -> "shift"
        "flussonic-hls", "flussonic-ts", "fs" -> "flussonic"
        else -> ""
    }

    /**
     * The builder for a channel: "template", "append", "shift", "xc", "flussonic", or "" when its
     * catch-up can't be played.
     */
    fun mode(channel: Channel): String = mode(channel.url, channel.archive, channel.catchup)

    fun mode(streamUrl: String?, archive: Boolean, catchup: Catchup?): String {
        if (!archive) return ""
        val url = (streamUrl ?: "").trim()
        val src = (catchup?.source ?: "").trim()
        val type = (catchup?.type ?: "").trim()
        val kind = if (type.isEmpty()) "shift" else kind(type)
        val httpUrl = isHttpUrl(url)
        return when (kind) {
            "shift" -> if (httpUrl) "shift" else ""
            "default" -> when {
                isHttpUrl(src) -> "template"
                src.isNotEmpty() -> if (httpUrl) "append" else ""
                httpUrl -> "shift"
                else -> ""
            }
            "append" -> if (src.isNotEmpty() && httpUrl) "append" else ""
            "xc" -> if (xc.matches(url)) "xc" else ""
            "flussonic" -> if (flussonic.matches(url)) "flussonic" else ""
            else -> ""
        }
    }

    private fun isHttpUrl(v: String): Boolean {
        val lower = v.lowercase()
        return (lower.startsWith("http://") && v.length > 7) || (lower.startsWith("https://") && v.length > 8)
    }

    /** The archive address of a programme (Unix seconds) on a channel, or "" when it has none. */
    fun url(channel: Channel, startSec: Long, endSec: Long, nowSec: Long): String =
        url(channel.url, channel.archive, channel.catchup, startSec, endSec, nowSec)

    fun url(streamUrl: String?, archive: Boolean, catchup: Catchup?, startSec: Long, endSec: Long, nowSec: Long): String {
        val mode = mode(streamUrl, archive, catchup)
        val url = (streamUrl ?: "").trim()
        val src = (catchup?.source ?: "").trim()
        val durSec = (endSec - startSec).coerceAtLeast(60)
        return when (mode) {
            "template" -> fillTemplate(src, startSec, endSec, nowSec)
            "append" -> {
                val filled = fillTemplate(src, startSec, endSec, nowSec)
                if (filled.startsWith("?") && url.contains('?')) url + "&" + filled.substring(1) else url + filled
            }
            "shift" -> url + (if (url.contains('?')) "&" else "?") + "utc=$startSec&lutc=$nowSec"
            "xc" -> {
                val c = xc.find(url)!!.groupValues
                val minutes = ((durSec + 59) / 60).coerceAtLeast(1)
                val ext = if (c[5].lowercase() == ".m3u8") ".m3u8" else ".ts"
                "${c[1]}/timeshift/${c[2]}/${c[3]}/$minutes/${formatUtc(startSec, "Y-m-d:H-M")}/${c[4]}$ext${c[6]}"
            }
            "flussonic" -> {
                val c = flussonic.find(url)!!.groupValues
                if (c[4] == "mpegts") {
                    "${c[1]}/${c[2]}/timeshift_abs-$startSec.ts${c[5]}"
                } else {
                    "${c[1]}/${c[2]}/${c[3].ifEmpty { "index" }}-$startSec-$durSec.m3u8${c[5]}"
                }
            }
            else -> ""
        }
    }

    /**
     * Fills Kodi-style tokens: {utc} {start} ${start}, {utcend} {end}, {lutc} {now} ${timestamp},
     * {duration} and {offset} (seconds, ":N" divides), {Y}{m}{d}{H}{M}{S} (programme start, UTC)
     * and formats like {utc:Y-m-d:H-M}. Unknown tokens stay as written.
     */
    fun fillTemplate(template: String, startSec: Long, endSec: Long, nowSec: Long): String {
        val out = StringBuilder()
        var i = 0
        while (i < template.length) {
            val opening = template.indexOf('{', i)
            val closing = if (opening < 0) -1 else template.indexOf('}', opening + 1)
            if (closing < 0) {
                out.append(template, i, template.length)
                break
            }
            val value = token(template.substring(opening + 1, closing), startSec, endSec, nowSec)
            if (value == null) {
                out.append(template, i, opening + 1)
                i = opening + 1
            } else {
                out.append(template.substring(i, opening).removeSuffix("$")).append(value)
                i = closing + 1
            }
        }
        return out.toString()
    }

    /** The value of a template token (what is between the braces), or null when it isn't one. */
    private fun token(inner: String, startSec: Long, endSec: Long, nowSec: Long): String? {
        val colon = inner.indexOf(':')
        val hasArg = colon >= 0
        val name = if (hasArg) inner.substring(0, colon) else inner
        val arg = if (hasArg) inner.substring(colon + 1) else ""
        if (!letters.matches(name)) return null
        if (!hasArg && name.length == 1 && name[0] in "YmdHMS") return formatUtc(startSec, name)
        val key = name.lowercase()
        if (key == "duration" || key == "offset") {
            val value = (if (key == "offset") nowSec - startSec else endSec - startSec).coerceAtLeast(0)
            if (!hasArg) return value.toString()
            val unit = leadingInt(arg)
            return if (unit <= 0) null else (value / unit).toString()
        }
        val t = when (key) {
            "utc", "start" -> startSec
            "utcend", "end" -> endSec
            "lutc", "now", "timestamp" -> nowSec
            else -> return null
        }
        if (t < 0) return null
        return if (hasArg) formatUtc(t, arg) else t.toString()
    }

    /** JavaScript parseInt(s, 10): optional sign and the leading digits; 0 when there are none. */
    fun leadingInt(s: String): Long {
        val m = leadingIntRe.find(s) ?: return 0
        if (m.groupValues[1].isEmpty()) return 0
        return m.value.trim().toLongOrNull() ?: 0
    }

    /** Every Y m d H M S of `fmt` as that UTC field of `sec`; other characters stay. */
    fun formatUtc(sec: Long, fmt: String): String {
        val cal = Calendar.getInstance(TimeZone.getTimeZone("UTC")).apply { timeInMillis = sec * 1000 }
        val out = StringBuilder()
        for (c in fmt) {
            when (c) {
                'Y' -> out.append(cal.get(Calendar.YEAR))
                'm' -> out.append(pad2(cal.get(Calendar.MONTH) + 1))
                'd' -> out.append(pad2(cal.get(Calendar.DAY_OF_MONTH)))
                'H' -> out.append(pad2(cal.get(Calendar.HOUR_OF_DAY)))
                'M' -> out.append(pad2(cal.get(Calendar.MINUTE)))
                'S' -> out.append(pad2(cal.get(Calendar.SECOND)))
                else -> out.append(c)
            }
        }
        return out.toString()
    }
}
