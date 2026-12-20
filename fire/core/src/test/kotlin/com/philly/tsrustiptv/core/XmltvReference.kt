// The XMLTV parser as it was while it read text: one String per chunk, a substring per element,
// start tag and attribute. XmltvParser reads the file's bytes where they lie; XmltvTest feeds both
// the same documents and wants the same programmes, counters and errors from each.
package com.philly.tsrustiptv.core

class ReferenceXmltvParser(channelIds: Collection<String>, private val fromSec: Long, private val toSec: Long) {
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
        val id = attr(startTag, "id")
        if (id.isEmpty()) return
        channels++
        val keys = nameKeys ?: return
        val lid = id.lowercase()
        if (lid in ids) return
        val name = Xmltv.clean(child(body, "display-name"), Xmltv.MAX_TITLE)
        if (name.isEmpty()) return
        val key = Xmltv.nameKey(name)
        if (key.isNotEmpty() && key in keys) byName[lid] = key
    }

    private fun onProgramme(startTag: String, body: String) {
        seen++
        val ch = attr(startTag, "channel").lowercase()
        if (ch.isEmpty()) {
            skipped++
            return
        }
        if (ch !in ids && !byName.containsKey(ch)) return
        val start = Xmltv.parseTime(attr(startTag, "start"))
        if (start <= 0) {
            skipped++
            return
        }
        val stopText = attr(startTag, "stop")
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
            Xmltv.clean(child(body, "title"), Xmltv.MAX_TITLE),
            Xmltv.clean(child(body, "desc"), Xmltv.MAX_DESC),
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

    private fun isSpace(c: Char?): Boolean = c == ' ' || c == '\t' || c == '\n' || c == '\r'

    /** An attribute's value in a start tag (`name="v"` or `name='v'`), entities decoded; "" when absent. */
    private fun attr(startTag: String, name: String): String {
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
        return Xmltv.unescape(startTag.substring(open + 1, closeAt))
    }

    /** The raw text of the first child element `name` in an element's body ("" when absent or empty). */
    private fun child(body: String, name: String): String {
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
}
