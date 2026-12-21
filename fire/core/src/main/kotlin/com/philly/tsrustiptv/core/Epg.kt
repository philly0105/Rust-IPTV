// Guide data and guide maths (docs/design.md, Guide), a port of the pure part of
// roku/app/components/lib/Epg.brs. EpgService does the downloads and the files; screens call
// these helpers. All times are unix seconds; `tz` is the local offset from UTC in seconds.
package com.philly.tsrustiptv.core

import java.util.TimeZone

/** A time span, `from` inclusive to `to` exclusive. */
data class TimeSpan(val from: Long, val to: Long)

/** One cell of a guide row: a programme clipped to the row's span, or a gap (`p` null). */
data class GuideCell(val s: Long, val e: Long, val p: Programme?)

/** Where a programme sits in time. */
enum class ProgrammeWhen { PAST, NOW, FUTURE }

object Epg {
    /** Guide columns are half hours. */
    const val SLOT = 1800L

    /** How far back and ahead guide data is kept. */
    const val PAST = 86400L
    const val FUTURE = 3 * 86400L

    /** An XMLTV guide is refreshed after 12 hours, a provider listing after 6 (an empty one after 1). */
    const val XMLTV_MAX_AGE = 43200L
    const val LISTING_MAX_AGE = 21600L
    const val EMPTY_LISTING_MAX_AGE = 3600L

    /** A failed automatic guide download is tried again after this long. */
    const val RETRY_AFTER = 1800L

    /**
     * A guide kept from an on-demand catalog that was only partly loaded is downloaded again once
     * more channels are loaded (or the catalog is complete), but not sooner than this after it.
     */
    const val PARTIAL_MAX_AGE = 3600L

    /**
     * Every range and nowNext asks whether the guide is due for an ingest; an answer of "not yet"
     * holds this long, so the catalog's files are not read for it more than once a minute.
     */
    const val INGEST_CHECK_EVERY = 60L

    // ---- time maths ------------------------------------------------------------------------------

    /** The device's local offset from UTC at `sec`, in seconds (east positive). */
    fun tzOffset(sec: Long, zone: TimeZone = TimeZone.getDefault()): Int = zone.getOffset(sec * 1000) / 1000

    /**
     * The start of the local half hour holding `sec`, so +05:45 zones get :00 and :30 columns too.
     */
    fun slotFloor(sec: Long, tz: Int): Long = sec - Math.floorMod(sec + tz, SLOT)

    /** `hours` from the local half hour now falls in. */
    fun window(nowSec: Long, hours: Int, tz: Int = tzOffset(nowSec)): TimeSpan {
        val start = slotFloor(nowSec, tz)
        return TimeSpan(start, start + hours * 3600L)
    }

    /** The span guide data covers: now - 1 day .. now + 3 days. */
    fun dataWindow(nowSec: Long): TimeSpan = TimeSpan(nowSec - PAST, nowSec + FUTURE)

    // ---- programmes ------------------------------------------------------------------------------

    fun whenOf(p: Programme, nowSec: Long): ProgrammeWhen = when {
        p.stop <= nowSec -> ProgrammeWhen.PAST
        p.start <= nowSec -> ProgrammeWhen.NOW
        else -> ProgrammeWhen.FUTURE
    }

    /** What is on at `nowSec` and what starts next. */
    fun nowNextOf(programmes: List<Programme>, nowSec: Long): NowNext {
        var now: Programme? = null
        var next: Programme? = null
        for (p in programmes) {
            if (now == null && p.start <= nowSec && p.stop > nowSec) {
                now = p
            } else if (p.start > nowSec) {
                if (next == null || p.start < next.start) next = p
            }
        }
        return NowNext(now, next)
    }

    /** How far through a programme `nowSec` is, 0..1. */
    fun progress(programme: Programme?, nowSec: Long): Double =
        if (programme == null) 0.0 else fraction(nowSec - programme.start, programme.stop - programme.start)

    /**
     * Catch-up plays ended and airing programmes inside the channel's archive window (0 = no limit
     * known); a future programme never.
     */
    fun canCatchUp(channel: Channel?, programme: Programme?, nowSec: Long): Boolean {
        if (channel == null || programme == null || !channel.archive) return false
        if (programme.start > nowSec) return false
        val window = channel.archiveSecs
        return !(window > 0 && programme.start < nowSec - window)
    }

    /** Programmes with stop after start, sorted by start, one per start time (the longer stays). */
    fun normalize(list: List<Programme>): List<Programme> {
        // A stored guide channel is nearly always in order already: then the list is the answer.
        var last = 0L
        if (list.all { p -> (p.stop > p.start && p.start > last).also { last = p.start } }) return list
        val out = ArrayList<Programme>()
        for (p in list.filter { it.stop > it.start && it.start > 0 }.sortedBy { it.start }) {
            val last = out.lastOrNull()
            if (last == null || last.start != p.start) {
                out.add(p)
            } else if (p.stop > last.stop) {
                // Two programmes at one time (two guides, or a repeat): the longer one stays.
                out[out.size - 1] = p
            }
        }
        return out
    }

    /** The programmes of a sorted list overlapping from..to. */
    fun between(list: List<Programme>, fromSec: Long, toSec: Long): List<Programme> {
        val out = ArrayList<Programme>()
        for (p in list) {
            if (p.start >= toSec) break
            if (p.stop > fromSec) out.add(p)
        }
        return out
    }

    // ---- grid maths ------------------------------------------------------------------------------

    /**
     * Cells covering from..to for one guide row: each programme clipped to the span (overlaps
     * trimmed), the gaps cut into filler cells at half-hour boundaries so focus always has
     * somewhere to go. `programmes` null (nothing loaded) gives a row of filler.
     */
    fun cells(programmes: List<Programme>?, fromSec: Long, toSec: Long, tz: Int): List<GuideCell> {
        val out = ArrayList<GuideCell>()
        var cursor = fromSec
        for (p in programmes ?: emptyList()) {
            if (p.start >= toSec) break
            if (p.stop > cursor) {
                val s = maxOf(p.start, cursor)
                if (s > cursor) fillGap(out, cursor, s, tz)
                val e = minOf(p.stop, toSec)
                out.add(GuideCell(s, e, p))
                cursor = e
            }
        }
        if (cursor < toSec) fillGap(out, cursor, toSec, tz)
        return out
    }

    private fun fillGap(out: MutableList<GuideCell>, fromSec: Long, toSec: Long, tz: Int) {
        var t = fromSec
        while (t < toSec) {
            val next = minOf(slotFloor(t, tz) + SLOT, toSec)
            out.add(GuideCell(t, next, null))
            t = next
        }
    }

    /** The index of the cell holding time t (the first or last cell when t is outside), -1 for none. */
    fun cellAt(cells: List<GuideCell>, t: Long): Int {
        if (cells.isEmpty()) return -1
        for (i in cells.indices) if (t < cells[i].e) return i
        return cells.size - 1
    }

    /**
     * Where the visible time span should start after focus moved to a cell s..e: unchanged while
     * the cell shows at least 15 minutes, else the half hour the cell starts in. Clamped to
     * minStart..maxStart.
     */
    fun followView(viewStart: Long, span: Long, s: Long, e: Long, minStart: Long, maxStart: Long, tz: Int): Long {
        var v = viewStart
        val shown = minOf(e, v + span) - maxOf(s, v)
        if (shown < 900 && (s >= v + span - 900 || e <= v + 900)) v = slotFloor(s, tz)
        if (v > maxStart) v = maxStart
        if (v < minStart) v = minStart
        return v
    }

    /**
     * The first visible row after focus moved to row `focusRow`: unchanged while focus is on
     * screen, else scrolled just enough, never past the ends.
     */
    fun scrollTop(focusRow: Int, topRow: Int, rows: Int, count: Int): Int {
        var t = topRow
        if (focusRow < t) t = focusRow
        if (focusRow > t + rows - 1) t = focusRow - rows + 1
        return t.coerceAtMost((count - rows).coerceAtLeast(0)).coerceAtLeast(0)
    }

    // ---- sources ---------------------------------------------------------------------------------

    /**
     * The XMLTV addresses of a source: `epgUrl` (several may be separated by commas), else for
     * Xtream `{server}/xmltv.php` when the `xtreamXmltv` setting is on. Only http(s) addresses
     * count.
     */
    fun xmltvUrls(source: Source, xtreamXmltv: Boolean): List<String> {
        val out = LinkedHashSet<String>()
        for (part in source.epgUrl.split(",")) {
            val url = part.trim()
            val low = url.lowercase()
            if (low.startsWith("http://") || low.startsWith("https://")) out.add(url)
        }
        if (out.isEmpty() && source.type == "xtream" && xtreamXmltv) {
            var server = source.server.trim().trimEnd('/')
            if (server.isNotEmpty() && !server.contains("://")) server = "http://$server"
            val user = source.username.trim()
            if (server.isNotEmpty() && user.isNotEmpty()) {
                out.add("$server/xmltv.php?username=${urlEncode(user)}&password=${urlEncode(source.password)}")
            }
        }
        return out.toList()
    }

    /**
     * A short key for a list of addresses (so a changed address refreshes the guide) that doesn't
     * keep the address itself: credentials stay out of the cache. Adler-32, as on Roku.
     */
    fun urlKey(urls: List<String>): String {
        var a = 1
        var b = 0
        for (byte in urls.joinToString(" ").toByteArray(Charsets.UTF_8)) {
            a = (a + (byte.toInt() and 0xFF)) % 65521
            b = (b + a) % 65521
        }
        return "$b-$a"
    }

    /** True while a guide stored at `at` needs no refresh. */
    fun isFresh(at: Long, nowSec: Long): Boolean = at > 0 && nowSec - at < XMLTV_MAX_AGE && nowSec - at > -3600

    /** A cached listing is good for 6 hours while it still has programmes ahead, an empty one for 1. */
    fun listingFresh(at: Long, list: List<Programme>, nowSec: Long): Boolean {
        val age = nowSec - at
        if (age < 0) return false
        if (list.isEmpty()) return age < EMPTY_LISTING_MAX_AGE
        if (age >= LISTING_MAX_AGE) return false
        return list.last().stop > nowSec
    }

    /**
     * A channel's tvg-shift (hours, may be fractional or signed: "1", "+1.5", "-2", "0,5") in
     * seconds; 0 when unusable or beyond 24 hours.
     */
    fun shiftSecs(v: String?): Long {
        val s = (v ?: "").trim().replace(",", ".").removePrefix("+")
        if (s.isEmpty() || s.any { it !in "-.0123456789" }) return 0
        val hours = s.toDoubleOrNull() ?: return 0
        if (hours > 24 || hours < -24) return 0
        return Math.round(hours * 3600)
    }

    /** The programmes moved by `secs` (the same list when secs is 0). */
    fun shift(programmes: List<Programme>, secs: Long): List<Programme> =
        if (secs == 0L) programmes else programmes.map { it.copy(start = it.start + secs, stop = it.stop + secs) }

    // ---- stored programme lines: start TAB stop TAB title TAB desc ----------------------------------

    fun formatLines(list: List<Programme>): String = StringBuilder().also { formatLines(list, it) }.toString()

    /** The lines added to `out`: an ingest empties one builder for every channel instead of growing a new one. */
    fun formatLines(list: List<Programme>, out: StringBuilder) {
        for (p in list) out.append(p.start).append('\t').append(p.stop).append('\t').append(p.title).append('\t').append(p.desc).append('\n')
    }

    /**
     * The programmes of stored lines, added to `out`. A line with fewer than three fields is
     * skipped and an unreadable time is 0. Read in place: a guide row costs its programmes, not a
     * list of fields for every line.
     */
    fun parseLines(text: String, out: MutableList<Programme> = ArrayList()): List<Programme> {
        var at = 0
        while (at < text.length) {
            val end = text.indexOf('\n', at).let { if (it < 0) text.length else it }
            val t1 = tabIn(text, at, end)
            val t2 = if (t1 < 0) -1 else tabIn(text, t1 + 1, end)
            if (t2 >= 0) {
                val t3 = tabIn(text, t2 + 1, end)
                val desc = when {
                    t3 < 0 -> ""
                    else -> text.substring(t3 + 1, tabIn(text, t3 + 1, end).let { if (it < 0) end else it })
                }
                out.add(Programme(longIn(text, at, t1), longIn(text, t1 + 1, t2), text.substring(t2 + 1, if (t3 < 0) end else t3), desc))
            }
            at = end + 1
        }
        return out
    }

    private fun tabIn(text: String, from: Int, end: Int): Int = text.indexOf('\t', from).let { if (it >= end) -1 else it }

    /** The whole number in text[from until end), 0 when it is none (as `toLongOrNull() ?: 0` reads it). */
    private fun longIn(text: String, from: Int, end: Int): Long {
        val n = end - from
        // What the ingest writes: up to 18 digits, read without a String.
        if (n in 1..18) {
            var v = 0L
            var k = from
            while (k < end && text[k] in '0'..'9') v = v * 10 + (text[k++] - '0')
            if (k == end) return v
        }
        return text.substring(from, end).toLongOrNull() ?: 0
    }
}
