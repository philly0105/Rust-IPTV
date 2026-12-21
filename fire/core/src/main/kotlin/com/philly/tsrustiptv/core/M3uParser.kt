// M3U playlist lines (m3u area): the line reader and the parser of roku/app/components/lib/M3u.brs
// (itself a port of crates/iptv-core/src/m3u/parser.rs). A playlist is read line by line from a
// stream and each finished entry is handed on at once, so a playlist of hundreds of megabytes
// never sits in memory. Never logs names, addresses or headers.
//
// An #EXTINF line is read by hand, a character at a time, without a copy of the line or of an
// attribute's name: a playlist has one per entry, and the regular expressions that read it before
// were most of the parse (each call is a native matcher on Android). M3uReference.kt in the tests
// is the parser as it was, and M3uEquivalenceTest holds this one to it over the fixture, a
// generated library and damaged copies of both.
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
            var i = 0
            while (true) {
                // On to the next line break. Nearly every byte of a playlist is above CR, and
                // one question of each is all this loop, the innermost of an import, asks.
                while (i < n && (buf[i].toInt() and 0xFF) > 13) i++
                if (i == n) break
                val c = buf[i]
                if (c == LF || c == CR) {
                    val count = i - start
                    if (len == 0 && !long && count in 1..maxLine) {
                        // The whole line lies in this read: it is decoded where it is.
                        onLine(String(buf, start, count, Charsets.UTF_8))
                    } else {
                        append(start, i)
                        finish(onLine)
                    }
                    start = i + 1
                }
                i++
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
        when (directiveOf(line)) {
            EXTM3U -> {
                sawHeader = true
                header(line.substring(7))
            }
            EXTINF -> {
                skipPending()
                val e = extinf(line, 8)
                e.kodi = pendingKodi
                pendingKodi = null
                pending = e
            }
            EXTGRP -> {
                val v = stripQuotes(line.substring(8).trim()).trim()
                if (v.isNotEmpty()) pending?.group = v
            }
            EXTVLCOPT -> {
                val kv = splitKv(line.substring(11))
                val e = pending
                if (kv != null && e != null) headerOpt(e, kv.first, kv.second)
            }
            KODIPROP -> {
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
        // The header line comes once a playlist, so patterns still read it.
        private val headerAttrs = Regex("([^\\s=,\"']+)\\s*=\\s*(\"[^\"]*\"?|'[^']*'?|[^\\s]*)")
        private val urlSplit = Regex("[,;\\s]+")

        private const val NONE = 0
        private const val EXTM3U = 1
        private const val EXTINF = 2
        private const val EXTGRP = 3
        private const val EXTVLCOPT = 4
        private const val KODIPROP = 5

        /** A whole playlist in one string (tests and small playlists). */
        fun parseText(text: String): M3uParsed {
            val out = ArrayList<M3uEntry>()
            val p = M3uParser { out.add(it) }
            for (line in text.split('\n', '\r')) p.line(line)
            p.end()
            return M3uParsed(out, p.epgUrls, p.sawHeader, p.skipped)
        }

        /**
         * Which directive a "#" line is, by its first characters in either case. Letters beyond
         * ASCII change under upper-casing ("ı" becomes "I", "ß" becomes "SS"), so a line with one
         * among its first eleven characters is compared the way every line was before.
         */
        private fun directiveOf(line: String): Int {
            for (i in 0 until minOf(line.length, 11)) {
                if (line[i] < '\u0080') continue
                val up = line.take(11).uppercase()
                return when {
                    up.startsWith("#EXTM3U") -> EXTM3U
                    up.startsWith("#EXTINF:") -> EXTINF
                    up.startsWith("#EXTGRP:") -> EXTGRP
                    up == "#EXTVLCOPT:" -> EXTVLCOPT
                    up.startsWith("#KODIPROP:") -> KODIPROP
                    else -> NONE
                }
            }
            return when {
                startsWithAscii(line, 0, "#extinf:") -> EXTINF
                startsWithAscii(line, 0, "#extm3u") -> EXTM3U
                startsWithAscii(line, 0, "#extgrp:") -> EXTGRP
                startsWithAscii(line, 0, "#extvlcopt:") -> EXTVLCOPT
                startsWithAscii(line, 0, "#kodiprop:") -> KODIPROP
                else -> NONE
            }
        }

        /**
         * True when `s` holds `word` at `at`, a capital in `s` counting as its small letter.
         * `word` is ASCII without capitals; only the ASCII letters of `s` are folded, as the
         * patterns this replaced folded them.
         */
        fun startsWithAscii(s: String, at: Int, word: String): Boolean {
            if (at + word.length > s.length) return false
            for (k in word.indices) {
                val c = s[at + k]
                if (c != word[k] && (c !in 'A'..'Z' || c + 32 != word[k])) return false
            }
            return true
        }

        /** A space as those patterns counted one: space, tab, LF, VT, FF, CR. */
        fun isSpace(c: Char): Boolean = c == ' ' || c in '\t'..'\r'

        fun isDigit(c: Char): Boolean = c in '0'..'9'

        /** http(s):// and file:// addresses of a header value (comma, semicolon or space separated). */
        fun extractUrls(value: String): List<String> = urlSplit.split(value).mapNotNull { token ->
            val u = stripChars(stripChars(token.trim(), '"'), '\'')
            val lower = u.take(8).lowercase()
            val known = lower.startsWith("http://") || lower.startsWith("https://") || lower.startsWith("file://")
            if (known && u.length > 8) u else null
        }

        /** Everything after "#EXTINF:" as an entry without its URL. */
        fun parseExtinf(rest: String): M3uEntry = extinf(rest.trim(), 0)

        /**
         * The entry of an #EXTINF line, read from `from` on: a duration, attributes up to the
         * first comma outside a quoted value, then the name. `line` has no space at its end (the
         * parser trimmed it).
         */
        private fun extinf(line: String, from: Int): M3uEntry {
            val n = line.length
            var at = from
            while (at < n && isWhite(line[at])) at++
            val e = M3uEntry()
            // The duration is the run of digits, signs and dots the text starts with, when that is a number.
            var i = at
            while (i < n && (isDigit(line[i]) || line[i] == '-' || line[i] == '+' || line[i] == '.')) i++
            if (i > at && isNumber(line, at, i)) {
                e.duration = number(line, at, i)
                e.hasDuration = true
            }
            var end = n
            val comma = nameComma(line, i)
            if (comma >= 0) {
                end = comma
                e.name = trimmed(line, comma + 1, n)
            }
            attributes(e, line, i, end)
            return e
        }

        /**
         * The attributes in line[from, to): each a name (anything but spaces, "=", commas and
         * quotes), an "=" that may have spaces around it, and a value, quoted with either quote
         * (an unclosed one runs to the end) or else up to the next space or comma. A name no "="
         * follows is passed over.
         */
        private fun attributes(e: M3uEntry, line: String, from: Int, to: Int) {
            var i = from
            while (i < to) {
                if (!isNameChar(line[i])) {
                    i++
                    continue
                }
                val name = i
                while (i < to && isNameChar(line[i])) i++
                val nameEnd = i
                var v = i
                while (v < to && isSpace(line[v])) v++
                if (v >= to || line[v] != '=') continue
                v++
                while (v < to && isSpace(line[v])) v++
                val valueEnd: Int
                val quote = if (v < to) line[v] else ' '
                if (quote == '"' || quote == '\'') {
                    v++
                    val closing = line.indexOf(quote, v)
                    if (closing in 0 until to) {
                        valueEnd = closing
                        i = closing + 1
                    } else {
                        valueEnd = to
                        i = to
                    }
                } else {
                    var k = v
                    while (k < to && !isSpace(line[k]) && line[k] != ',') k++
                    valueEnd = k
                    i = k
                }
                val sets = attributeOf(line, name, nameEnd)
                if (sets != NONE) applyAttr(e, sets, trimmed(line, v, valueEnd))
            }
        }

        private fun isNameChar(c: Char): Boolean = !isSpace(c) && c != '=' && c != ',' && c != '"' && c != '\''

        /** line[from, to) without the spaces around it, as String.trim leaves it. */
        private fun trimmed(line: String, from: Int, to: Int): String {
            var a = from
            var b = to
            while (a < b && isWhite(line[a])) a++
            while (b > a && isWhite(line[b - 1])) b--
            return if (a == b) "" else line.substring(a, b)
        }

        /** Char.isWhitespace, which String.trim asks; for ASCII without the two table reads it makes. */
        private fun isWhite(c: Char): Boolean =
            if (c < '\u0080') c == ' ' || c in '\t'..'\r' || c in '\u001C'..'\u001F' else c.isWhitespace()

        /** True for a number as durations and channel numbers are written: 12, -1, +3.5, 7. and .5 */
        private fun isNumber(s: String, from: Int, to: Int): Boolean {
            var i = from
            if (i < to && (s[i] == '-' || s[i] == '+')) i++
            val whole = i
            while (i < to && isDigit(s[i])) i++
            if (i > whole) {
                if (i < to && s[i] == '.') i++
            } else {
                // No digit before the dot: one must follow it.
                if (i >= to || s[i] != '.') return false
                i++
                if (i >= to) return false
            }
            while (i < to && isDigit(s[i])) i++
            return i == to
        }

        /** The value of a number [isNumber] accepted; a whole number of a few digits needs no copy of its text. */
        private fun number(s: String, from: Int, to: Int): Double {
            var i = from
            val negative = s[i] == '-'
            if (negative || s[i] == '+') i++
            if (to - i in 1..9) {
                var v = 0
                while (i < to && isDigit(s[i])) v = v * 10 + (s[i++] - '0')
                // "-0" is minus zero, as the text reads.
                if (i == to) return if (negative) -v.toDouble() else v.toDouble()
            }
            return s.substring(from, to).toDouble()
        }

        /**
         * The index of the comma that ends the attributes (the first outside a quoted value), or
         * -1. A value is quoted from a double quote anywhere, or from a single quote that follows
         * "=", up to the next quote of its kind; one that never closes leaves no name.
         */
        fun nameComma(s: String, from: Int = 0): Int {
            val n = s.length
            var i = from
            while (i < n) {
                val c = s[i]
                if (c == ',') return i
                val quote = if (c == '"') i else if (c == '=' && i + 1 < n && s[i + 1] == '\'') i + 1 else -1
                if (quote < 0) {
                    i++
                    continue
                }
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

        private const val TVG_ID = 1
        private const val TVG_NAME = 2
        private const val LOGO = 3
        private const val CHNO = 4
        private const val SHIFT = 5
        private const val GROUP = 6
        private const val RADIO = 7
        private const val CATCHUP = 8
        private const val CATCHUP_DAYS = 9
        private const val CATCHUP_SOURCE = 10
        private const val USER_AGENT = 11
        private const val REFERRER = 12
        private const val ORIGIN = 13

        /** The attribute names an entry reads, each above what it sets. */
        private val attributeNames = arrayOf(
            "tvg-id", "tvg-name", "tvg-logo", "logo", "tvg-chno", "channel-number", "tvg-num", "tvg-shift", "group-title", "radio",
            "catchup", "catchup-type", "catchup-days", "timeshift", "tvg-rec", "catchup-source", "user-agent", "http-user-agent",
            "referrer", "referer", "http-referrer", "http-referer", "origin", "http-origin",
        )
        private val attributeSets = intArrayOf(
            TVG_ID, TVG_NAME, LOGO, LOGO, CHNO, CHNO, CHNO, SHIFT, GROUP, RADIO,
            CATCHUP, CATCHUP, CATCHUP_DAYS, CATCHUP_DAYS, CATCHUP_DAYS, CATCHUP_SOURCE, USER_AGENT, USER_AGENT,
            REFERRER, REFERRER, REFERRER, REFERRER, ORIGIN, ORIGIN,
        )

        /**
         * What the attribute named line[from, to) sets, NONE for a name an entry does not read.
         * Names count in either case. One holding a character beyond printable ASCII is trimmed
         * and lower-cased as text first, as every name was before: the Kelvin sign lower-cases
         * to "k".
         */
        private fun attributeOf(line: String, from: Int, to: Int): Int {
            for (i in from until to) {
                val c = line[i]
                if (c > ' ' && c < '\u007F') continue
                val at = attributeNames.indexOf(line.substring(from, to).trim().lowercase())
                return if (at < 0) NONE else attributeSets[at]
            }
            val length = to - from
            for (at in attributeNames.indices) {
                val name = attributeNames[at]
                if (name.length == length && startsWithAscii(line, from, name)) return attributeSets[at]
            }
            return NONE
        }

        /** Sets what an attribute sets from its value `t`, already trimmed. */
        private fun applyAttr(e: M3uEntry, sets: Int, t: String) {
            when (sets) {
                TVG_ID -> e.tvgId = t
                TVG_NAME -> e.tvgName = t
                LOGO -> if (e.logo.isEmpty()) e.logo = t
                CHNO -> if (!e.hasChno && isNumber(t, 0, t.length)) {
                    val f = number(t, 0, t.length)
                    if (abs(f) < 2000000000) {
                        e.chno = f.toInt()
                        e.hasChno = true
                    }
                }
                SHIFT -> e.shift = t
                GROUP -> e.group = t
                RADIO -> e.radio = (t.length == 4 && t.lowercase() == "true") || t == "1"
                CATCHUP -> e.catchup = t
                CATCHUP_DAYS -> if (e.catchupDays == 0) e.catchupDays = positiveInt(t)
                CATCHUP_SOURCE -> e.catchupSource = t
                USER_AGENT -> if (t.isNotEmpty()) e.userAgent = t
                REFERRER -> if (t.isNotEmpty()) e.referrer = t
                ORIGIN -> if (t.isNotEmpty()) e.origin = t
            }
        }

        /** A whole positive number (capped at 999999), else 0. */
        private fun positiveInt(t: String): Int {
            val from = if (t.startsWith('+')) 1 else 0
            if (from == t.length) return 0
            var v = 0
            for (i in from until t.length) {
                if (!isDigit(t[i])) return 0
                if (i - from < 6) v = v * 10 + (t[i] - '0')
            }
            return if (t.length - from > 6) 999999 else v
        }

        /** #EXTVLCOPT and pipe request headers. */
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
