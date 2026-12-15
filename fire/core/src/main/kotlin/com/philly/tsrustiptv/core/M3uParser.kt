// M3U playlist lines (m3u area): the line reader and the parser of roku/app/components/lib/M3u.brs
// (itself a port of crates/iptv-core/src/m3u/parser.rs). A playlist is read line by line from a
// stream and each finished entry is handed on at once, so a playlist of hundreds of megabytes
// never sits in memory. Never logs names, addresses or headers.
package com.philly.tsrustiptv.core

import java.io.InputStream
import kotlin.math.abs

/** One playlist entry: "" / 0 / false when the playlist gave nothing. `kodi` keys are lowercased. */
internal class M3uEntry {
    var name = ""
    var url = ""
    var tvgId = ""
    var tvgName = ""
    var logo = ""
    var group = ""
    var chno = 0
    var hasChno = false
    var duration = 0.0
    var hasDuration = false
    var shift = ""
    var radio = false
    var catchup = ""
    var catchupDays = 0
    var catchupSource = ""
    var userAgent = ""
    var referrer = ""
    var origin = ""
    var kodi: MutableMap<String, String>? = null
}

/**
 * The lines of a stream, ended by LF, CR or both; empty lines are left out. A line longer than
 * `maxLine` bytes is dropped whole and reported as null, so a file without line breaks costs no
 * memory. Lines are cut at line-break bytes only, never inside a UTF-8 character.
 */
internal class M3uLines(private val input: InputStream, private val maxLine: Int = MAX_LINE, bufferSize: Int = 65536) {
    private val buf = ByteArray(bufferSize)
    private var line = ByteArray(minOf(maxLine, 1024))
    private var len = 0
    private var long = false

    fun forEach(onLine: (String?) -> Unit) {
        while (true) {
            val n = input.read(buf)
            if (n < 0) break
            var start = 0
            for (i in 0 until n) {
                val c = buf[i]
                if (c == LF || c == CR) {
                    append(start, i)
                    finish(onLine)
                    start = i + 1
                }
            }
            append(start, n)
        }
        finish(onLine)
    }

    /** Adds buf[from, to) to the line being read. */
    private fun append(from: Int, to: Int) {
        val count = to - from
        if (long || count == 0) return
        if (len + count > maxLine) {
            long = true
            return
        }
        if (len + count > line.size) line = line.copyOf(minOf(maxLine, maxOf(line.size * 2, len + count)))
        System.arraycopy(buf, from, line, len, count)
        len += count
    }

    private fun finish(onLine: (String?) -> Unit) {
        if (long) onLine(null) else if (len > 0) onLine(String(line, 0, len, Charsets.UTF_8))
        len = 0
        long = false
    }

    companion object {
        /** The longest line kept, in bytes (the Roku channel's chunk size). */
        const val MAX_LINE = 65536
        private const val LF: Byte = 10
        private const val CR: Byte = 13
    }
}

/** What [M3uParser.parseText] answers. */
internal class M3uParsed(val entries: List<M3uEntry>, val epgUrls: List<String>, val sawHeader: Boolean, val skipped: Int)

/**
 * Parser state. Give it each line with [line] (and [longLine] for a dropped overlong one), then
 * call [end]; every finished entry goes to `emit`.
 */
internal class M3uParser(private val emit: (M3uEntry) -> Unit) {
    private var first = true
    private var pending: M3uEntry? = null
    private var pendingKodi: MutableMap<String, String>? = null
    private var shift = ""
    private var afterLong = false

    /** The header's guide addresses, in order, without repeats (32 at most). */
    val epgUrls = ArrayList<String>()
    var sawHeader = false
    var entries = 0
    var skipped = 0

    /** An overlong line was dropped: an #EXTINF waiting for its URL goes with it. */
    fun longLine() {
        skipPending()
        skipped++
        afterLong = true
    }

    /** The end of the input: an #EXTINF still waiting for its URL is skipped. */
    fun end() = skipPending()

    private fun skipPending() {
        if (pending != null) {
            pending = null
            skipped++
        }
    }

    fun line(raw: String) {
        var line = raw.trim()
        if (first) {
            first = false
            if (line.startsWith('\uFEFF')) line = line.substring(1).trim()
        }
        if (line.isEmpty()) return
        val wasAfterLong = afterLong
        afterLong = false
        if (line[0] == '#') {
            directive(line)
            return
        }

        // A URL (or junk) line.
        val e: M3uEntry
        val waiting = pending
        if (waiting != null) {
            e = waiting
            pending = null
        } else if (wasAfterLong) {
            // The URL of a dropped overlong #EXTINF line.
            skipped++
            return
        } else if (line.contains("://")) {
            e = M3uEntry()
            e.kodi = pendingKodi
            pendingKodi = null
        } else {
            skipped++
            return
        }
        setUrl(e, line)
        if (e.url.isEmpty()) {
            skipped++
            return
        }
        finalizeName(e)
        if (e.shift.isEmpty()) e.shift = shift
        entries++
        emit(e)
    }

    private fun directive(line: String) {
        val up = line.take(11).uppercase()
        when {
            up.startsWith("#EXTM3U") -> {
                sawHeader = true
                header(line.substring(7))
            }
            up.startsWith("#EXTINF:") -> {
                skipPending()
                val e = parseExtinf(line.substring(8))
                e.kodi = pendingKodi
                pendingKodi = null
                pending = e
            }
            up.startsWith("#EXTGRP:") -> {
                val v = stripQuotes(line.substring(8).trim()).trim()
                if (v.isNotEmpty()) pending?.group = v
            }
            up == "#EXTVLCOPT:" -> {
                val kv = splitKv(line.substring(11))
                val e = pending
                if (kv != null && e != null) headerOpt(e, kv.first, kv.second)
            }
            up.startsWith("#KODIPROP:") -> {
                val kv = splitKv(line.substring(10)) ?: return
                val e = pending
                val props = if (e != null) {
                    e.kodi ?: LinkedHashMap<String, String>().also { e.kodi = it }
                } else {
                    pendingKodi ?: LinkedHashMap<String, String>().also { pendingKodi = it }
                }
                props[kv.first] = kv.second
            }
        }
    }

    /**
     * #EXTM3U attributes: guide addresses and the default tvg-shift. A comma ends neither the
     * attributes nor an unquoted value here (url-tvg=http://a/e.xml,http://b/e.xml keeps both).
     */
    private fun header(rest: String) {
        for (m in headerAttrs.findAll(rest)) {
            val k = m.groupValues[1].trim().lowercase()
            val v = attrValue(m.groupValues[2])
            if (k == "tvg-shift" && shift.isEmpty()) shift = v.trim()
            if (k == "url-tvg" || k == "x-tvg-url" || k == "tvg-url") {
                for (u in extractUrls(v)) if (epgUrls.size < 32 && u !in epgUrls) epgUrls.add(u)
            }
        }
    }

    companion object {
        private val durationRe = Regex("^[-+0-9.]*")
        private val numberRe = Regex("^[-+]?(?:[0-9]+\\.?[0-9]*|\\.[0-9]+)$")
        private val digitsRe = Regex("^\\+?[0-9]+$")
        private val attrs = Regex("([^\\s=,\"']+)\\s*=\\s*(\"[^\"]*\"?|'[^']*'?|[^\\s,]*)")
        private val headerAttrs = Regex("([^\\s=,\"']+)\\s*=\\s*(\"[^\"]*\"?|'[^']*'?|[^\\s]*)")
        private val urlSplit = Regex("[,;\\s]+")

        /** A whole playlist in one string (tests and small playlists). */
        fun parseText(text: String): M3uParsed {
            val out = ArrayList<M3uEntry>()
            val p = M3uParser { out.add(it) }
            for (line in text.split('\n', '\r')) p.line(line)
            p.end()
            return M3uParsed(out, p.epgUrls, p.sawHeader, p.skipped)
        }

        /** http(s):// and file:// addresses of a header value (comma, semicolon or space separated). */
        fun extractUrls(value: String): List<String> = urlSplit.split(value).mapNotNull { token ->
            val u = stripChars(stripChars(token.trim(), '"'), '\'')
            val lower = u.take(8).lowercase()
            val known = lower.startsWith("http://") || lower.startsWith("https://") || lower.startsWith("file://")
            if (known && u.length > 8) u else null
        }

        /** Everything after "#EXTINF:" as an entry without its URL. */
        fun parseExtinf(rest: String): M3uEntry {
            val s = rest.trim()
            val e = M3uEntry()
            val durText = durationRe.find(s)?.value ?: ""
            if (durText.isNotEmpty() && numberRe.matches(durText)) {
                e.duration = durText.toDouble()
                e.hasDuration = true
            }
            val after = s.substring(durText.length)
            var attrText = after
            val comma = nameComma(after)
            if (comma >= 0) {
                attrText = after.substring(0, comma)
                e.name = after.substring(comma + 1).trim()
            }
            for (m in attrs.findAll(attrText)) applyAttr(e, m.groupValues[1].trim().lowercase(), attrValue(m.groupValues[2]))
            return e
        }

        /** The index of the comma that ends the attributes (the first outside a quoted value), or -1. */
        fun nameComma(s: String): Int {
            var i = 0
            while (i < s.length) {
                val comma = s.indexOf(',', i)
                if (comma < 0) return -1
                var quote = s.indexOf('"', i)
                val single = s.indexOf("='", i)
                if (single >= 0 && (quote < 0 || single + 1 < quote)) quote = single + 1
                if (quote < 0 || quote > comma) return comma
                val closing = s.indexOf(s[quote], quote + 1)
                if (closing < 0) return -1
                i = closing + 1
            }
            return -1
        }

        /** A raw attribute value without its quotes. */
        private fun attrValue(raw: String): String {
            val q = raw.firstOrNull()
            if (q != '"' && q != '\'') return raw
            val v = raw.substring(1)
            return if (v.endsWith(q)) v.dropLast(1) else v
        }

        private fun applyAttr(e: M3uEntry, k: String, v: String) {
            val t = v.trim()
            when (k) {
                "tvg-id" -> e.tvgId = t
                "tvg-name" -> e.tvgName = t
                "tvg-logo", "logo" -> if (e.logo.isEmpty()) e.logo = t
                "tvg-chno", "channel-number", "tvg-num" -> if (!e.hasChno && numberRe.matches(t)) {
                    val f = t.toDouble()
                    if (abs(f) < 2000000000) {
                        e.chno = f.toInt()
                        e.hasChno = true
                    }
                }
                "tvg-shift" -> e.shift = t
                "group-title" -> e.group = t
                "radio" -> e.radio = t.lowercase() == "true" || t == "1"
                "catchup", "catchup-type" -> e.catchup = t
                "catchup-days", "timeshift", "tvg-rec" -> if (e.catchupDays == 0) e.catchupDays = positiveInt(t)
                "catchup-source" -> e.catchupSource = t
                "user-agent", "http-user-agent" -> headerOpt(e, "user-agent", v)
                "referrer", "referer", "http-referrer", "http-referer" -> headerOpt(e, "referrer", v)
                "origin", "http-origin" -> headerOpt(e, "origin", v)
            }
        }

        /** A whole positive number (capped at 999999), else 0. */
        private fun positiveInt(t: String): Int {
            if (!digitsRe.matches(t)) return 0
            val s = t.removePrefix("+")
            return if (s.length > 6) 999999 else s.toInt()
        }

        /** #EXTVLCOPT, pipe and attribute request headers. */
        private fun headerOpt(e: M3uEntry, key: String, value: String) {
            val v = value.trim()
            if (v.isEmpty()) return
            when (key) {
                "http-user-agent", "user-agent" -> e.userAgent = v
                "http-referrer", "http-referer", "referrer", "referer" -> e.referrer = v
                "http-origin", "origin" -> e.origin = v
            }
        }

        /** "key=value" as (key lowercased, value without quotes), or null. */
        fun splitKv(s: String): Pair<String, String>? {
            val eq = s.indexOf('=')
            if (eq < 0) return null
            val k = s.substring(0, eq).trim().lowercase()
            if (k.isEmpty()) return null
            return k to stripQuotes(s.substring(eq + 1).trim()).trim()
        }

        fun stripQuotes(s: String): String = stripChars(s, '"')

        /** s without any leading or trailing `c`. */
        private fun stripChars(s: String, c: Char): String = s.trim { it == c }

        /** The URL line: the address up to the first "|", then |User-Agent=..&Referer=.. headers. */
        private fun setUrl(e: M3uEntry, line: String) {
            val bar = line.indexOf('|')
            if (bar < 0) {
                e.url = line.trim()
                return
            }
            e.url = line.substring(0, bar).trim()
            for (pair in line.substring(bar + 1).split('&')) {
                val eq = pair.indexOf('=')
                if (eq >= 0) headerOpt(e, pair.substring(0, eq).trim().lowercase(), pctDecode(pair.substring(eq + 1).trim()))
            }
        }

        /** %XX decoding that keeps "+" (not a form decode). */
        fun pctDecode(s: String): String = if (s.contains('%')) urlDecode(s.replace("+", "%2B")) else s

        /** Name fallback: #EXTINF name, tvg-name, the last URL path segment, the URL. */
        private fun finalizeName(e: M3uEntry) {
            val n = e.name.trim()
            if (n.isNotEmpty()) {
                e.name = n
                return
            }
            if (e.tvgName.isNotEmpty()) {
                e.name = e.tvgName
                return
            }
            val seg = pctDecode(beforeQuery(e.url).trimEnd('/').substringAfterLast('/')).trim()
            e.name = if (seg.isEmpty() || seg.contains(':')) e.url else seg
        }

        /** A URL without its query and fragment. */
        fun beforeQuery(url: String): String = url.substringBefore('?').substringBefore('#')
    }
}
