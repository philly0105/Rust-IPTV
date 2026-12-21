// Chunked XMLTV parser (docs/design.md, Guide), a port of roku/app/components/lib/Xmltv.brs.
//
// It keeps only the channels the caller asks for and programmes inside a time window, so a guide
// of a whole provider never sits in memory.
//
//     val p = XmltvParser(channelIds, fromSec, toSec)   // ids match case-insensitively
//     p.nameKeys = setOf(Xmltv.nameKey(name))           // optional: also keep channels by name
//     while (p.feed(input)) {                           // the file's bytes, a buffer at a time;
//         if (p.count >= 8000) write(p.take())          // kept programmes, in batches
//     }                                                 // (p.feed(text) takes a piece as text)
//     val rest = p.finish()                             // what take() hasn't returned, sorted
//
// Tolerated, like the desktop parser: the XML and common HTML entities, CDATA, dates with or
// without seconds and with any common offset form, programmes without stop (the next programme on
// the channel ends them, else one hour), elements split across pieces at any byte. A channel or
// programme element with no end within 1 MB is passed over, so the buffer stays small whatever
// the file holds.
package com.philly.tsrustiptv.core

import java.io.InputStream

class XmltvParser(
    channelIds: Collection<String>,
    private val fromSec: Long,
    private val toSec: Long,
    bufferSize: Int = 256 * 1024,
) {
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

    // The bytes of the file not parsed yet are buf[0 until end): after a feed, the start of an
    // element whose end has not arrived. Elements are read where they lie, so a programme that is
    // not kept costs no object at all, and a kept one its title and description.
    private var buf = ByteArray(maxOf(bufferSize, 16))
    private var end = 0
    private var sawTv = false
    private var tvClosed = false

    // The channel attribute of the programme before, as it stands in the file, and the id it
    // gave: feeds list a channel's programmes in a row, so most ids need no new String.
    private var lastRaw = ByteArray(64)
    private var lastLen = -1
    private var lastId = ""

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

    /**
     * Reads the next piece of the file from `input` into the parser's buffer and parses it; false
     * at the end of the file. The text is taken as UTF-8.
     */
    fun feed(input: InputStream): Boolean {
        // Room for a good read; an element larger than the buffer makes it grow.
        room(maxOf(buf.size / 4, 1))
        val n = input.read(buf, end, buf.size - end)
        if (n < 0) return false
        end += n
        if (error == null) parse()
        return true
    }

    /** The next piece of the file as text. */
    fun feed(chunk: String) {
        if (error != null || chunk.isEmpty()) return
        val bytes = chunk.toByteArray(Charsets.UTF_8)
        room(bytes.size)
        bytes.copyInto(buf, end)
        end += bytes.size
        parse()
    }

    private fun room(n: Int) {
        if (buf.size - end < n) buf = buf.copyOf(maxOf(buf.size * 2, end + n))
    }

    /** Parses every whole element in the buffer and moves what is left to its start. */
    private fun parse() {
        val b = buf
        val end = end
        if (!sawTv) sawTv = hasTv(b, end)

        var i = 0
        var keep = end
        while (true) {
            val lt = Xmltv.indexOf(b, LT, i, end)
            if (lt < 0) break
            // Too close to the end to tell what starts here: the next piece will.
            if (end - lt <= PROGRAMME.size) {
                keep = lt
                break
            }
            // "<channels" or "<programmes" would be another element.
            val isProg = Xmltv.startsWith(b, lt, PROGRAMME) && isNameEnd(b[lt + PROGRAMME.size])
            if (!isProg && !(Xmltv.startsWith(b, lt, CHANNEL) && isNameEnd(b[lt + CHANNEL.size]))) {
                if (Xmltv.startsWith(b, lt, TV_END)) tvClosed = true
                i = lt + 1
                continue
            }
            val gt = Xmltv.indexOf(b, GT, lt, end)
            val whole = gt >= 0 && b[gt - 1] == SLASH
            val close = if (isProg) PROGRAMME_END else CHANNEL_END
            val bodyEnd = if (gt < 0) -1 else if (whole) gt + 1 else Xmltv.findFar(b, close, if (isProg) PROGRAMME_SKIP else CHANNEL_SKIP, gt, end)
            if (bodyEnd < 0) {
                // Its end has not arrived. One that is this long without an end is no element:
                // it is passed, so a tag that never closes cannot make the buffer hold the file.
                if (end - lt > MAX_ELEMENT) {
                    i = lt + 1
                    continue
                }
                keep = lt
                break
            }
            i = if (whole) bodyEnd else bodyEnd + close.size
            if (isProg) onProgramme(lt, gt, bodyEnd) else onChannel(lt, gt, bodyEnd)
        }
        if (keep < end) b.copyInto(b, 0, keep, end)
        this.end = end - keep
    }

    private fun hasTv(b: ByteArray, end: Int): Boolean {
        var at = Xmltv.find(b, TV, 0, end)
        while (at >= 0) {
            if (at + TV.size < end && isNameEnd(b[at + TV.size])) return true
            at = Xmltv.find(b, TV, at + 1, end)
        }
        return false
    }

    /** A channel element: its start tag is buf[tag..gt], its body buf[gt + 1 until bodyEnd). */
    private fun onChannel(tag: Int, gt: Int, bodyEnd: Int) {
        val id = Xmltv.attr(buf, tag, gt + 1, ID)
        if (id < 0) return
        channels++
        val keys = nameKeys ?: return
        val lid = Xmltv.unescape(text(id)).lowercase()
        if (lid in ids) return
        val name = Xmltv.clean(text(Xmltv.child(buf, gt + 1, bodyEnd, DISPLAY_NAME, DISPLAY_NAME_END)), Xmltv.MAX_TITLE)
        if (name.isEmpty()) return
        val key = Xmltv.nameKey(name)
        if (key.isNotEmpty() && key in keys) byName[lid] = key
    }

    /** A programme element, laid out as in [onChannel]. */
    private fun onProgramme(tag: Int, gt: Int, bodyEnd: Int) {
        seen++
        val b = buf
        val chAt = Xmltv.attr(b, tag, gt + 1, CHANNEL_ATTR)
        if (chAt < 0) {
            skipped++
            return
        }
        val ch = channelId(Xmltv.from(chAt), Xmltv.to(chAt))
        if (ch !in ids && !byName.containsKey(ch)) return
        val startAt = Xmltv.attr(b, tag, gt + 1, START)
        val start = if (startAt < 0) 0 else Xmltv.parseTime(b, Xmltv.from(startAt), Xmltv.to(startAt))
        if (start <= 0) {
            skipped++
            return
        }
        val stopAt = Xmltv.attr(b, tag, gt + 1, STOP)
        val hasStop = stopAt >= 0
        var stop = 0L
        if (hasStop) {
            stop = Xmltv.parseTime(b, Xmltv.from(stopAt), Xmltv.to(stopAt))
            if (stop <= 0) {
                skipped++
                return
            }
        }
        // A guide lists a week or two and four days are kept: title and description are read
        // only for a programme accept() can keep (one without stop gets its end later).
        val kept = if (hasStop) stop > start && stop > fromSec && start < toSec else start < toSec
        val prog = if (kept) {
            Programme(
                start, stop,
                Xmltv.clean(text(Xmltv.child(b, gt + 1, bodyEnd, TITLE, TITLE_END)), Xmltv.MAX_TITLE),
                Xmltv.clean(text(Xmltv.child(b, gt + 1, bodyEnd, DESC, DESC_END)), Xmltv.MAX_DESC),
            )
        } else {
            Programme(start, stop)
        }
        accept(ch, prog, hasStop)
    }

    /** The channel id (entities decoded, lowercased) of the attribute value buf[from until to). */
    private fun channelId(from: Int, to: Int): String {
        val b = buf
        val n = to - from
        if (n == lastLen) {
            var k = 0
            while (k < n && b[from + k] == lastRaw[k]) k++
            if (k == n) return lastId
        }
        val id = Xmltv.unescape(String(b, from, n, Charsets.UTF_8)).lowercase()
        if (n <= lastRaw.size) {
            b.copyInto(lastRaw, 0, from, to)
            lastLen = n
            lastId = id
        }
        return id
    }

    /** The text of a range [Xmltv.attr] or [Xmltv.child] answered, "" for none. */
    private fun text(range: Long): String {
        val from = Xmltv.from(range)
        val to = Xmltv.to(range)
        return if (range < 0 || to <= from) "" else String(buf, from, to - from, Charsets.UTF_8)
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
        if (Xmltv.find(buf, TV_END, 0, end) >= 0) tvClosed = true
        for ((ch, prog) in pending) emit(ch, prog.copy(stop = prog.start + Xmltv.DEFAULT_DURATION))
        pending.clear()
        if (!sawTv && channels == 0 && seen == 0) return fail(ErrorCode.FORMAT, "not an XMLTV guide")
        if (sawTv && !tvClosed) return fail(ErrorCode.PARSE, "the guide download was cut off")
        return Outcome.Ok(take().mapValues { (_, list) -> list.sortedBy { it.start } })
    }

    private fun fail(code: ErrorCode, message: String): Outcome.Err = err(code, message).also { error = it }

    private fun isNameEnd(c: Byte): Boolean = c == GT || c == SLASH || Xmltv.isSpace(c)

    private companion object {
        const val LT = '<'.code.toByte()
        const val GT = '>'.code.toByte()
        const val SLASH = '/'.code.toByte()

        /** The longest a channel or programme element may be, in bytes. */
        const val MAX_ELEMENT = 1024 * 1024

        // What the parser looks for is ASCII, and in UTF-8 no byte of another character is.
        val TV = "<tv".toByteArray()
        val TV_END = "</tv>".toByteArray()
        val PROGRAMME = "<programme".toByteArray()
        val PROGRAMME_END = "</programme>".toByteArray()
        val PROGRAMME_SKIP = Xmltv.skips(PROGRAMME_END)
        val CHANNEL = "<channel".toByteArray()
        val CHANNEL_END = "</channel>".toByteArray()
        val CHANNEL_SKIP = Xmltv.skips(CHANNEL_END)
        val ID = "id=".toByteArray()
        val CHANNEL_ATTR = "channel=".toByteArray()
        val START = "start=".toByteArray()
        val STOP = "stop=".toByteArray()
        val DISPLAY_NAME = "<display-name".toByteArray()
        val DISPLAY_NAME_END = "</display-name".toByteArray()
        val TITLE = "<title".toByteArray()
        val TITLE_END = "</title".toByteArray()
        val DESC = "<desc".toByteArray()
        val DESC_END = "</desc".toByteArray()
    }
}

/** The pieces of the XMLTV parser that stand alone: elements, text, times, channel name keys. */
object Xmltv {
    /** A programme without stop and with no later programme on its channel lasts this long. */
    const val DEFAULT_DURATION = 3600L
    const val MAX_TITLE = 200
    const val MAX_DESC = 300

    // ---- elements --------------------------------------------------------------------------------

    // The parser reads elements in the file's bytes, `b[from until to)`. A place in them is
    // answered as one Long, its first byte in the high half and the byte after its last in the low
    // half ([from], [to]), or -1 for none, so finding one makes no object.

    private const val GT = '>'.code.toByte()
    private const val SLASH = '/'.code.toByte()
    private const val SPACE = ' '.code.toByte()

    internal fun isSpace(c: Byte): Boolean = c == SPACE || c == '\t'.code.toByte() || c == '\n'.code.toByte() || c == '\r'.code.toByte()

    internal fun from(range: Long): Int = (range ushr 32).toInt()

    internal fun to(range: Long): Int = range.toInt()

    private fun range(from: Int, to: Int): Long = (from.toLong() shl 32) or to.toLong()

    /** Where byte `c` first is in `b[from until to)`, -1 when it isn't. */
    internal fun indexOf(b: ByteArray, c: Byte, from: Int, to: Int): Int {
        var i = from
        while (i < to) {
            if (b[i] == c) return i
            i++
        }
        return -1
    }

    /** True when `b` holds `p` at `at`; the caller knows that many bytes are there. */
    internal fun startsWith(b: ByteArray, at: Int, p: ByteArray): Boolean {
        var k = 0
        while (k < p.size && b[at + k] == p[k]) k++
        return k == p.size
    }

    /** Where `p` first lies whole in `b[from until to)`, -1 when it doesn't. */
    internal fun find(b: ByteArray, p: ByteArray, from: Int, to: Int): Int {
        val first = p[0]
        val last = to - p.size
        var i = from
        while (i <= last) {
            if (b[i] == first && startsWith(b, i, p)) return i
            i++
        }
        return -1
    }

    /**
     * [find] for an element's end tag, which lies a body away: the byte under the pattern's last
     * one says how far the pattern can move on (Horspool, `skip` from [skips]), so most of a body
     * is not looked at. This is nearly all the work a programme that is not kept costs.
     */
    internal fun findFar(b: ByteArray, p: ByteArray, skip: IntArray, from: Int, to: Int): Int {
        val tail = p.size - 1
        val last = to - p.size
        var i = from
        while (i <= last) {
            val c = b[i + tail]
            if (c == p[tail] && startsWith(b, i, p)) return i
            i += skip[c.toInt() and 0xFF]
        }
        return -1
    }

    /** For [findFar]: how far a pattern may move on when a byte lies under its last one. */
    internal fun skips(p: ByteArray): IntArray {
        val skip = IntArray(256) { p.size }
        for (k in 0 until p.size - 1) skip[p[k].toInt() and 0xFF] = p.size - 1 - k
        return skip
    }

    /**
     * Where the value of an attribute lies in the start tag `b[from until to)`; `name` is its name
     * with the "=" (`id=`), the value in either kind of quotes. -1 when absent or empty.
     */
    internal fun attr(b: ByteArray, from: Int, to: Int, name: ByteArray): Long {
        var at = from
        while (true) {
            at = find(b, name, at, to)
            if (at < 0) return -1
            if (at > from && isSpace(b[at - 1])) break
            at++
        }
        val open = at + name.size
        if (open >= to) return -1
        val q = b[open]
        if (q != '"'.code.toByte() && q != '\''.code.toByte()) return -1
        val closeAt = indexOf(b, q, open + 1, to)
        return if (closeAt > open + 1) range(open + 1, closeAt) else -1
    }

    /**
     * Where the raw text of the first child element lies in an element's body `b[from until to)`;
     * `open` is its start as far as the name (`<title`), `close` its end the same way (`</title`).
     * -1 when absent or self-closing.
     */
    internal fun child(b: ByteArray, from: Int, to: Int, open: ByteArray, close: ByteArray): Long {
        var at = find(b, open, from, to)
        while (at >= 0) {
            val after = at + open.size
            if (after < to && (b[after] == GT || b[after] == SLASH || isSpace(b[after]))) break
            at = find(b, open, at + 1, to)
        }
        if (at < 0) return -1
        val gt = indexOf(b, GT, at, to)
        if (gt < 0 || b[gt - 1] == SLASH) return -1
        val closeAt = find(b, close, gt, to)
        return if (closeAt < 0) -1 else range(gt + 1, closeAt)
    }

    private fun text(b: ByteArray, range: Long): String =
        if (range < 0) "" else String(b, from(range), to(range) - from(range), Charsets.UTF_8)

    /** An attribute's value in a start tag (`name="v"` or `name='v'`), entities decoded; "" when absent. */
    fun attr(startTag: String, name: String): String {
        val b = startTag.toByteArray(Charsets.UTF_8)
        return unescape(text(b, attr(b, 0, b.size, "$name=".toByteArray(Charsets.UTF_8))))
    }

    /** The raw text of the first child element `name` in an element's body ("" when absent or empty). */
    fun child(body: String, name: String): String {
        val b = body.toByteArray(Charsets.UTF_8)
        return text(b, child(b, 0, b.size, "<$name".toByteArray(Charsets.UTF_8), "</$name".toByteArray(Charsets.UTF_8)))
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

    /**
     * [parseTime] of the text in `b[from until to)`. The two forms nearly every guide writes,
     * "YYYYMMDDHHmmss" and "YYYYMMDDHHmmss +HHMM", are read from the bytes without a String;
     * anything else, and any value those rules refuse, goes the long way.
     */
    internal fun parseTime(b: ByteArray, from: Int, to: Int): Long {
        val n = to - from
        val sign = if (n == 20 && b[from + 14] == SPACE) b[from + 15].toInt().toChar() else ' '
        if (n == 14 || sign == '+' || sign == '-') {
            val y = number(b, from, 4)
            val mo = number(b, from + 4, 2)
            val d = number(b, from + 6, 2)
            val h = number(b, from + 8, 2)
            val mi = number(b, from + 10, 2)
            val sec = number(b, from + 12, 2)
            val offH = if (n == 14) 0 else number(b, from + 16, 2)
            val offM = if (n == 14) 0 else number(b, from + 18, 2)
            if (y >= 0 && mo in 1..12 && d >= 1 && d <= daysInMonth(y, mo) && h in 0..24 && mi in 0..59 && sec >= 0 && offH in 0..18 && offM in 0..59) {
                val off = offH * 3600 + offM * 60
                return daysFromCivil(y, mo, d) * 86400L + h * 3600L + mi * 60L + minOf(sec, 59) - (if (sign == '-') -off else off)
            }
        }
        return parseTime(unescape(String(b, from, n, Charsets.UTF_8)))
    }

    /** The number the `n` digits at `from` write, -1 when one of them is no digit. */
    private fun number(b: ByteArray, from: Int, n: Int): Int {
        var v = 0
        for (k in from until from + n) {
            val digit = b[k] - '0'.code.toByte()
            if (digit < 0 || digit > 9) return -1
            v = v * 10 + digit
        }
        return v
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
