// Chunked XMLTV parser (docs/design.md, Guide), a port of roku/app/components/lib/Xmltv.brs.
//
// It keeps only the channels the caller asks for and programmes inside a time window, so a guide
// of a whole provider never sits in memory.
//
//     val p = XmltvParser(channelIds, fromSec, toSec)   // ids match case-insensitively
//     p.nameKeys = setOf(Xmltv.nameKey(name))           // optional: also keep channels by name
//     p.feed(chunk)                                     // any split point works, even mid-tag
//     if (p.count >= 2000) write(p.take())              // kept programmes, in batches
//     val rest = p.finish()                             // what take() hasn't returned, sorted
//
// Tolerated, like the desktop parser: the XML and common HTML entities, CDATA, dates with or
// without seconds and with any common offset form, programmes without stop (the next programme on
// the channel ends them, else one hour), elements split across chunks.
package com.philly.tsrustiptv.core

class XmltvParser(channelIds: Collection<String>, private val fromSec: Long, private val toSec: Long) {
    private val ids: Set<String> = channelIds.mapTo(HashSet()) { it.lowercase() }

    /**
     * Set before the first feed: an XMLTV channel whose first display-name has one of these keys
     * ([Xmltv.nameKey]) is kept too, for channels whose provider sent no usable tvg-id.
     */
    var nameKeys: Set<String>? = null

    /** XMLTV channel id (lowercased) to the name key it was matched by. */
    val byName = HashMap<String, String>()

    private var out = HashMap<String, MutableList<Programme>>()
    private val pending = HashMap<String, Programme>()
    private var rest = ""
    private var sawTv = false
    private var tvClosed = false

    /** Programmes waiting for [take]. */
    var count = 0
        private set

    /** Channel elements seen, programmes kept, programme elements seen, programmes with bad times. */
    var channels = 0
        private set
    var programmes = 0
        private set
    var seen = 0
        private set
    var skipped = 0
        private set

    var error: Outcome.Err? = null
        private set

    /** The next piece of the file. */
    fun feed(chunk: String) {
        if (error != null || chunk.isEmpty()) return
        val buf = rest + chunk
        rest = ""
        if (!sawTv) sawTv = hasTv(buf)

        var i = 0
        var posP = buf.indexOf("<programme")
        var posC = buf.indexOf("<channel")
        while (true) {
            if (posP in 0 until i) posP = buf.indexOf("<programme", i)
            if (posC in 0 until i) posC = buf.indexOf("<channel", i)
            var at = posP
            var isProg = true
            if (posC >= 0 && (at < 0 || posC < at)) {
                at = posC
                isProg = false
            }
            if (at < 0) break

            val gt = buf.indexOf('>', at)
            if (gt < 0) {
                rest = buf.substring(at)
                return
            }
            val name = if (isProg) "programme" else "channel"
            // "<channels" or "<programmes" would be another element: skip past it.
            if (!isNameEnd(buf[at + name.length + 1])) {
                i = at + 1
                continue
            }
            val startTag = buf.substring(at, gt + 1)
            val body: String
            if (buf[gt - 1] == '/') {
                body = ""
                i = gt + 1
            } else {
                val closeAt = buf.indexOf("</$name>", gt)
                if (closeAt < 0) {
                    rest = buf.substring(at)
                    return
                }
                body = buf.substring(gt + 1, closeAt)
                i = closeAt + name.length + 3
            }
            if (isProg) onProgramme(startTag, body) else onChannel(startTag, body)
        }

        var tail = buf.substring(i)
        if (tail.contains("</tv>")) tvClosed = true
        // Keep enough of the tail to find an element start or "</tv>" split across chunks.
        if (tail.length > 16) tail = tail.takeLast(16)
        rest = tail
    }

    private fun hasTv(buf: String): Boolean {
        var at = buf.indexOf("<tv")
        while (at >= 0) {
            val c = buf.getOrNull(at + 3)
            if (c != null && isNameEnd(c)) return true
            at = buf.indexOf("<tv", at + 1)
        }
        return false
    }

    private fun onChannel(startTag: String, body: String) {
        val id = Xmltv.attr(startTag, "id")
        if (id.isEmpty()) return
        channels++
        val keys = nameKeys ?: return
        val lid = id.lowercase()
        if (lid in ids) return
        val name = Xmltv.clean(Xmltv.child(body, "display-name"), Xmltv.MAX_TITLE)
        if (name.isEmpty()) return
        val key = Xmltv.nameKey(name)
        if (key.isNotEmpty() && key in keys) byName[lid] = key
    }

    private fun onProgramme(startTag: String, body: String) {
        seen++
        val ch = Xmltv.attr(startTag, "channel").lowercase()
        if (ch.isEmpty()) {
            skipped++
            return
        }
        if (ch !in ids && !byName.containsKey(ch)) return
        val start = Xmltv.parseTime(Xmltv.attr(startTag, "start"))
        if (start <= 0) {
            skipped++
            return
        }
        val stopText = Xmltv.attr(startTag, "stop")
        var stop = 0L
        if (stopText.isNotEmpty()) {
            stop = Xmltv.parseTime(stopText)
            if (stop <= 0) {
                skipped++
                return
            }
        }
        val prog = Programme(
            start, stop,
            Xmltv.clean(Xmltv.child(body, "title"), Xmltv.MAX_TITLE),
            Xmltv.clean(Xmltv.child(body, "desc"), Xmltv.MAX_DESC),
        )
        accept(ch, prog, stopText.isNotEmpty())
    }

    /**
     * A programme of a kept channel: ends the channel's programme waiting for a stop, then is
     * kept, held (no stop) or skipped (stop not after start).
     */
    private fun accept(ch: String, prog: Programme, hasStop: Boolean) {
        pending.remove(ch)?.let { prev ->
            emit(ch, prev.copy(stop = if (prev.start < prog.start) prog.start else prev.start + Xmltv.DEFAULT_DURATION))
        }
        if (hasStop) {
            if (prog.stop > prog.start) emit(ch, prog) else skipped++
        } else if (prog.start < toSec) {
            pending[ch] = prog
        }
    }

    private fun emit(ch: String, prog: Programme) {
        if (prog.stop <= fromSec || prog.start >= toSec) return
        out.getOrPut(ch) { ArrayList() }.add(prog)
        count++
        programmes++
    }

    /** What was kept since the last take, by XMLTV channel id (lowercased), in file order. */
    fun take(): Map<String, List<Programme>> {
        val taken = out
        out = HashMap()
        count = 0
        return taken
    }

    /**
     * The end of the file: what [take] hasn't returned, each list sorted by start. Errors: FORMAT
     * (not XMLTV), PARSE (cut off before `</tv>`).
     */
    fun finish(): Outcome<Map<String, List<Programme>>> {
        error?.let { return it }
        if (rest.contains("</tv>")) tvClosed = true
        for ((ch, prog) in pending) emit(ch, prog.copy(stop = prog.start + Xmltv.DEFAULT_DURATION))
        pending.clear()
        if (!sawTv && channels == 0 && seen == 0) return fail(ErrorCode.FORMAT, "not an XMLTV guide")
        if (sawTv && !tvClosed) return fail(ErrorCode.PARSE, "the guide download was cut off")
        return Outcome.Ok(take().mapValues { (_, list) -> list.sortedBy { it.start } })
    }

    private fun fail(code: ErrorCode, message: String): Outcome.Err = err(code, message).also { error = it }

    private fun isNameEnd(c: Char): Boolean = c == ' ' || c == '>' || c == '/' || c == '\t' || c == '\n' || c == '\r'
}

/** The pieces of the XMLTV parser that stand alone: elements, text, times, channel name keys. */
object Xmltv {
    /** A programme without stop and with no later programme on its channel lasts this long. */
    const val DEFAULT_DURATION = 3600L
    const val MAX_TITLE = 200
    const val MAX_DESC = 300

    private fun isSpace(c: Char?): Boolean = c == ' ' || c == '\t' || c == '\n' || c == '\r'

    // ---- elements --------------------------------------------------------------------------------

    /** An attribute's value in a start tag (`name="v"` or `name='v'`), entities decoded; "" when absent. */
    fun attr(startTag: String, name: String): String {
        var at = 0
        while (true) {
            at = startTag.indexOf("$name=", at)
            if (at < 0) return ""
            if (at > 0 && isSpace(startTag[at - 1])) break
            at++
        }
        val open = at + name.length + 1
        val q = startTag.getOrNull(open)
        if (q != '"' && q != '\'') return ""
        val closeAt = startTag.indexOf(q, open + 1)
        if (closeAt < 0) return ""
        return unescape(startTag.substring(open + 1, closeAt))
    }

    /** The raw text of the first child element `name` in an element's body ("" when absent or empty). */
    fun child(body: String, name: String): String {
        if (body.isEmpty()) return ""
        val open = "<$name"
        var at = body.indexOf(open)
        while (at >= 0) {
            val c = body.getOrNull(at + open.length)
            if (c == '>' || c == '/' || isSpace(c)) break
            at = body.indexOf(open, at + 1)
        }
        if (at < 0) return ""
        val gt = body.indexOf('>', at)
        if (gt < 0 || body[gt - 1] == '/') return ""
        val closeAt = body.indexOf("</$name", gt)
        if (closeAt < 0) return ""
        return body.substring(gt + 1, closeAt)
    }

    /**
     * Element text as one tidy line: CDATA unwrapped, entities decoded, whitespace collapsed, cut
     * to `maxLen` characters.
     */
    fun clean(raw: String, maxLen: Int): String {
        if (raw.isEmpty()) return ""
        var s = raw
        val cdata = s.indexOf("<![CDATA[")
        if (cdata >= 0) {
            var endAt = s.indexOf("]]>", cdata)
            if (endAt < 0) endAt = s.length
            s = s.substring(cdata + 9, endAt)
        } else {
            s = unescape(s)
        }
        s = s.replace('\r', ' ').replace('\n', ' ').replace('\t', ' ')
        while (s.contains("  ")) s = s.replace("  ", " ")
        return truncate(s.trim(), maxLen)
    }

    /**
     * `&amp; &lt; &gt; &quot; &apos;`, numeric references and common HTML names; an unknown or
     * bare "&" stays as typed.
     */
    fun unescape(s: String): String {
        var amp = s.indexOf('&')
        if (amp < 0) return s
        val out = StringBuilder(s.length)
        var i = 0
        while (amp >= 0) {
            out.append(s, i, amp)
            val semi = s.indexOf(';', amp + 1)
            val resolved = if (semi > amp + 1 && semi - amp - 1 <= 32) entity(s.substring(amp + 1, semi)) else null
            if (resolved != null) {
                out.append(resolved)
                i = semi + 1
            } else {
                out.append('&')
                i = amp + 1
            }
            amp = s.indexOf('&', i)
        }
        return out.append(s, i, s.length).toString()
    }

    private fun entity(name: String): String? {
        if (!name.startsWith("#")) return entities[name]
        val num = name.substring(1)
        val hex = num.startsWith("x") || num.startsWith("X")
        val digits = if (hex) num.substring(1) else num
        if (digits.isEmpty() || digits.length > 8) return null
        if (digits.any { if (hex) it !in "0123456789abcdefABCDEF" else it !in '0'..'9' }) return null
        val code = digits.toLong(if (hex) 16 else 10)
        if (code <= 0 || code > 0x10FFFF) return null
        if (code == 9L || code == 10L || code == 13L) return " "
        if (code < 32) return null
        return String(Character.toChars(code.toInt()))
    }

    /** Case matters for a few names (`&Eacute;` / `&eacute;`). */
    private val entities: Map<String, String> = mapOf(
        "amp" to "&", "lt" to "<", "gt" to ">", "quot" to "\"", "apos" to "'", "nbsp" to " ",
        "hellip" to "…", "ndash" to "–", "mdash" to "—", "lsquo" to "‘",
        "rsquo" to "’", "ldquo" to "“", "rdquo" to "”", "laquo" to "«",
        "raquo" to "»", "copy" to "©", "reg" to "®", "trade" to "™",
        "deg" to "°", "middot" to "·", "bull" to "•", "eacute" to "é",
        "egrave" to "è", "ecirc" to "ê", "aacute" to "á", "agrave" to "à",
        "acirc" to "â", "iacute" to "í", "oacute" to "ó", "uacute" to "ú",
        "ccedil" to "ç", "ntilde" to "ñ", "auml" to "ä", "ouml" to "ö",
        "uuml" to "ü", "Auml" to "Ä", "Ouml" to "Ö", "Uuml" to "Ü",
        "szlig" to "ß", "Eacute" to "É",
    )

    // ---- times -----------------------------------------------------------------------------------

    private fun isDigit(c: Char?): Boolean = c != null && c in '0'..'9'

    /**
     * An XMLTV timestamp as unix seconds (UTC), 0 when unreadable: YYYYMMDD[HH[mm[ss]]] (missing
     * parts are zero), optional fractional seconds, then an optional offset: +HHMM, +HH:MM, +HH,
     * +H, a "UTC"/"GMT" prefix, Z, UTC, GMT, a number followed by a zone name ("+0100 CET"), or a
     * common zone abbreviation alone ("EST"). No offset means UTC. RFC 3339
     * ("2024-01-01T12:00:00+01:00") is read too.
     */
    fun parseTime(text: String): Long {
        val s = text.trim()
        var digits = 0
        while (digits < s.length && isDigit(s[digits])) digits++
        if (digits == 4 && s.getOrNull(4) == '-') return parseIso(s)
        if (digits != 8 && digits != 10 && digits != 12 && digits != 14) return 0
        val y = s.substring(0, 4).toInt()
        val mo = s.substring(4, 6).toInt()
        val d = s.substring(6, 8).toInt()
        val h = if (digits >= 10) s.substring(8, 10).toInt() else 0
        val mi = if (digits >= 12) s.substring(10, 12).toInt() else 0
        val sec = if (digits >= 14) s.substring(12, 14).toInt() else 0
        return toUnix(y, mo, d, h, mi, sec, dropFraction(s.substring(digits).trim()).trim())
    }

    /** ".250+01:00" without its fraction. */
    private fun dropFraction(rest: String): String {
        if (!rest.startsWith(".")) return rest
        var k = 1
        while (k < rest.length && isDigit(rest[k])) k++
        return rest.substring(k)
    }

    /** "2024-01-01T12:00:00Z", "2024-01-01 12:00:00+01:00", fractions allowed. */
    private fun parseIso(s: String): Long {
        if (s.length < 10 || s[7] != '-') return 0
        for (k in intArrayOf(0, 1, 2, 3, 5, 6, 8, 9)) if (!isDigit(s[k])) return 0
        val y = s.substring(0, 4).toInt()
        val mo = s.substring(5, 7).toInt()
        val d = s.substring(8, 10).toInt()
        var h = 0
        var mi = 0
        var sec = 0
        var rest = s.substring(10)
        val sep = rest.firstOrNull()
        if (sep == 'T' || sep == 't' || sep == ' ') {
            val t = rest.substring(1)
            if (t.length < 5 || t[2] != ':') return 0
            for (k in intArrayOf(0, 1, 3, 4)) if (!isDigit(t[k])) return 0
            h = t.substring(0, 2).toInt()
            mi = t.substring(3, 5).toInt()
            rest = t.substring(5)
            if (rest.startsWith(":")) {
                if (!isDigit(rest.getOrNull(1)) || !isDigit(rest.getOrNull(2))) return 0
                sec = rest.substring(1, 3).toInt()
                rest = rest.substring(3)
            }
            rest = dropFraction(rest)
        }
        return toUnix(y, mo, d, h, mi, sec, rest.trim())
    }

    private fun toUnix(y: Int, mo: Int, d: Int, h: Int, mi: Int, sec: Int, offsetText: String): Long {
        if (mo < 1 || mo > 12 || d < 1 || d > daysInMonth(y, mo) || h > 24 || mi > 59) return 0
        val off = offset(offsetText) ?: return 0
        return daysFromCivil(y, mo, d) * 86400L + h * 3600L + mi * 60L + minOf(sec, 59) - off
    }

    /** Seconds east of UTC, or null when the text is no offset. */
    private fun offset(rest: String): Int? {
        var r = rest.trim()
        numericOffset(r)?.let { return it }
        val space = r.indexOf(' ')
        if (space >= 0) {
            val name = r.substring(space + 1).trim().removePrefix("(").removeSuffix(")")
            if (name.isNotEmpty() && isLetters(name)) numericOffset(r.substring(0, space))?.let { return it }
        }
        r = r.removePrefix("(").removeSuffix(")")
        return if (r.isNotEmpty() && isLetters(r)) zones[r.uppercase()] else null
    }

    private fun isLetters(s: String): Boolean = s.all { it in 'A'..'Z' || it in 'a'..'z' }

    /** +HHMM, +HH:MM, +HH, +H, +H:MM (an optional UTC/GMT prefix), Z, UTC, GMT or nothing. */
    private fun numericOffset(text: String): Int? {
        var r = text.trim()
        val low = r.lowercase()
        if (r.isEmpty() || low == "z" || low == "utc" || low == "gmt") return 0
        if (low.startsWith("utc") || low.startsWith("gmt")) r = r.substring(3).trim()
        val sign = r.firstOrNull()
        if (sign != '+' && sign != '-') return null
        val body = r.substring(1)
        val (hours, mins) = when {
            body.length in 1..2 && body.all(::isDigit) -> body to "0"
            body.length == 4 && body.all(::isDigit) -> body.substring(0, 2) to body.substring(2)
            (body.length == 4 || body.length == 5) && body[body.length - 3] == ':' -> body.dropLast(3) to body.takeLast(2)
            else -> return null
        }
        if (!hours.all(::isDigit) || !mins.all(::isDigit)) return null
        val hh = hours.toInt()
        val mm = mins.toInt()
        if (hh > 18 || mm > 59) return null
        val total = hh * 3600 + mm * 60
        return if (sign == '-') -total else total
    }

    /**
     * Zone abbreviations seen in XMLTV feeds (CST is US Central, IST India, BST British Summer
     * Time, AST Atlantic), in seconds east of UTC.
     */
    private val zones: Map<String, Int> = HashMap<String, Int>().apply {
        fun zone(hours: Double, vararg names: String) {
            for (name in names) this[name] = (hours * 3600).toInt()
        }
        zone(0.0, "UTC", "GMT", "Z", "UT", "WET")
        zone(1.0, "BST", "CET", "WEST")
        zone(2.0, "CEST", "EET", "SAST", "CAT")
        zone(3.0, "EEST", "MSK", "EAT")
        zone(4.0, "GST")
        zone(5.0, "PKT")
        zone(5.5, "IST")
        zone(7.0, "WIB", "ICT")
        zone(8.0, "HKT", "SGT", "PHT", "AWST")
        zone(9.0, "JST", "KST")
        zone(9.5, "ACST")
        zone(10.0, "AEST")
        zone(11.0, "AEDT")
        zone(12.0, "NZST")
        zone(13.0, "NZDT")
        zone(-5.0, "EST", "CDT")
        zone(-4.0, "EDT", "AST")
        zone(-3.0, "BRT", "ART")
        zone(-9.0, "AKST")
        zone(-10.0, "HST")
        zone(-6.0, "CST", "MDT")
        zone(-7.0, "MST", "PDT")
        zone(-8.0, "PST")
    }

    /** Days since 1970-01-01 of a Gregorian date (Howard Hinnant's days_from_civil). */
    private fun daysFromCivil(year: Int, mo: Int, d: Int): Long {
        val y = if (mo <= 2) year - 1 else year
        val era = Math.floorDiv(y, 400)
        val yoe = y - era * 400
        val mp = (mo + 9) % 12
        val doy = (153 * mp + 2) / 5 + d - 1
        val doe = yoe * 365 + yoe / 4 - yoe / 100 + doy
        return era * 146097L + doe - 719468L
    }

    private fun daysInMonth(y: Int, mo: Int): Int = when (mo) {
        2 -> if ((y % 4 == 0 && y % 100 != 0) || y % 400 == 0) 29 else 28
        4, 6, 9, 11 -> 30
        else -> 31
    }

    // ---- channel names ---------------------------------------------------------------------------

    private val suffixWords = setOf(
        "hd", "fhd", "uhd", "sd", "hq", "4k", "8k", "hevc", "h264", "h265", "1080p", "1080i", "1080", "720p",
        "720", "2160p", "50fps", "60fps", "hdr", "backup", "raw", "multi", "vip",
    )

    /**
     * The key a channel name is matched by: the provider's tag ("UK:", "[US]") dropped, trailing
     * quality words ("HD", "4K", "1080p", "backup") dropped, "&" read as "and" and "+" as "plus",
     * then only letters and digits, lowercased and accent-folded. "" for an empty name.
     */
    fun nameKey(name: String): String {
        var base = name.trim()
        // splitTag only splits at these; skipping it keeps an ingest over thousands of channels fast.
        if (base.contains('|') || base.contains(':') || base.contains('-') || base.startsWith("[")) base = splitTag(base).name
        val list = words(base.replace("&", " and ").replace("+", " plus ")).toMutableList()
        var dropped = 0
        while (dropped < 4 && list.size > 1 && list.last() in suffixWords) {
            list.removeAt(list.size - 1)
            dropped++
        }
        return list.joinToString("")
    }
}
