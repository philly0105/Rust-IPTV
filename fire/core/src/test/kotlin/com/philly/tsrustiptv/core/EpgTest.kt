package com.philly.tsrustiptv.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.TimeZone
import kotlin.random.Random

/**
 * Port of the pure half of roku/tests/epg.test.brs: guide window maths, grid cells and navigation,
 * now/next, catch-up eligibility, XMLTV addresses, stored lines and tvg-shift. The worker half is
 * in EpgServiceTest.
 */
class EpgTest {
    private fun prog(s: Long, e: Long, title: String) = Programme(s, e, title)

    /** 2024-01-01 11:00:00 UTC. */
    private val base = 1704106800L

    @Test fun shift() {
        assertEquals(3600L, Epg.shiftSecs("+1"))
        assertEquals(-7200L, Epg.shiftSecs("-2"))
        assertEquals("comma", 1800L, Epg.shiftSecs("0,5"))
        assertEquals("junk", 0L, Epg.shiftSecs("abc"))
        assertEquals("too far", 0L, Epg.shiftSecs("25"))
        assertEquals("none", 0L, Epg.shiftSecs(null))
        val moved = Epg.shift(listOf(prog(100, 200, "A")), 3600)
        assertEquals(3700L, moved[0].start)
        assertEquals(3800L, moved[0].stop)
        val same = listOf(prog(100, 200, "A"))
        assertTrue("no shift keeps the list", Epg.shift(same, 0) === same)
    }

    @Test fun window() {
        assertEquals("slot floor utc", base, Epg.slotFloor(base + 1799, 0))
        assertEquals("slot floor on boundary", base + 1800, Epg.slotFloor(base + 1800, 0))
        // +05:45: 11:00 UTC is 16:45 local, whose half hour starts at 16:30 local = 10:45 UTC.
        assertEquals("slot floor +05:45", base - 900, Epg.slotFloor(base, 20700))
        // -03:30: 11:00 UTC is 07:30 local, a boundary.
        assertEquals("slot floor -03:30", base, Epg.slotFloor(base, -12600))
        assertEquals("slot floor -03:30 inside", base, Epg.slotFloor(base + 600, -12600))
        assertEquals(TimeSpan(base, base + 3 * 3600), Epg.window(base + 1000, 3, 0))
        val w = Epg.window(base, 2)
        assertEquals("device window spans the hours", 7200L, w.to - w.from)
        assertTrue("device window starts at or before now", w.from <= base && base - w.from < 1800)
        assertEquals(TimeSpan(base - 86400, base + 3 * 86400), Epg.dataWindow(base))
        assertEquals("offset of a zone", 20700, Epg.tzOffset(base, TimeZone.getTimeZone("Asia/Kathmandu")))
    }

    @Test fun cells() {
        val h = 3600L
        val b = 1704103200L // 10:00 UTC
        val list = listOf(prog(b, b + h, "A"), prog(b + h, b + 2 * h + 1800, "B"), prog(b + 3 * h, b + 3 * h + 1200, "C"))
        var cells = Epg.cells(list, b + 1800, b + 4 * h, 0)
        assertEquals(6, cells.size)
        assertEquals("first clipped start", b + 1800, cells[0].s)
        assertEquals("first keeps its programme", "A", cells[0].p!!.title)
        assertEquals("second whole", b + 2 * h + 1800, cells[1].e)
        assertNull("gap is filler", cells[2].p)
        assertEquals("gap span", 1800L, cells[2].e - cells[2].s)
        assertEquals("short programme", "C", cells[3].p!!.title)
        assertEquals("gap to the slot boundary", b + 3 * h + 1800, cells[4].e)
        assertEquals("last gap ends at to", b + 4 * h, cells[5].e)

        // Overlaps are trimmed, programmes past `to` are clipped.
        val over = listOf(prog(b, b + h, "A"), prog(b + 1800, b + 2 * h, "B"), prog(b + 2 * h, b + 9 * h, "Long"))
        cells = Epg.cells(over, b, b + 3 * h, 0)
        assertEquals(3, cells.size)
        assertEquals("overlap trimmed start", b + h, cells[1].s)
        assertEquals("long clipped", b + 3 * h, cells[2].e)

        // Nothing loaded: all filler, one per half hour, aligned to local slots.
        cells = Epg.cells(null, b + 600, b + h + 600, 0)
        assertEquals(3, cells.size)
        assertEquals(b + 1800, cells[0].e)
        assertEquals(b + h, cells[2].s)

        val row = Epg.cells(list, b, b + 4 * h, 0)
        assertEquals("cellAt inside", 1, Epg.cellAt(row, b + h + 10))
        assertEquals("cellAt boundary goes right", 1, Epg.cellAt(row, b + h))
        assertEquals("cellAt before", 0, Epg.cellAt(row, b - 50))
        assertEquals("cellAt after", 5, Epg.cellAt(row, b + 9 * h))
        assertEquals("cellAt none", -1, Epg.cellAt(emptyList(), b))
    }

    @Test fun navigation() {
        val v = 1704103200L // view 10:00 - 12:00
        val span = 7200L
        val lo = v - 86400
        val hi = v + 86400
        fun follow(s: Long, e: Long) = Epg.followView(v, span, s, e, lo, hi, 0)
        assertEquals("inside stays", v, follow(v + 1800, v + 3600))
        assertEquals("right of view", v + span, follow(v + span + 600, v + span + 3000))
        assertEquals("barely shown on the right", v + span - 1800, follow(v + span - 300, v + span + 1800))
        assertEquals("short but whole on the right stays", v, follow(v + span - 1200, v + span - 600))
        assertEquals("left of view", v - 3600, follow(v - 3600, v - 1800))
        assertEquals("barely shown on the left", v - 5400, follow(v - 5400, v + 300))
        assertEquals("long overlap stays", v, follow(v - 3600, v + 3600))
        assertEquals("clamped low", lo, follow(lo - 9000, lo - 3600))
        assertEquals("clamped high", hi, follow(hi + 9000, hi + 9900))

        assertEquals("visible stays", 0, Epg.scrollTop(3, 0, 7, 50))
        assertEquals("below", 1, Epg.scrollTop(7, 0, 7, 50))
        assertEquals("above", 4, Epg.scrollTop(4, 6, 7, 50))
        assertEquals("jump to end", 43, Epg.scrollTop(49, 0, 7, 50))
        assertEquals("short list", 0, Epg.scrollTop(2, 0, 7, 3))
        assertEquals("clamps to the end", 5, Epg.scrollTop(10, 40, 7, 12))
    }

    @Test fun programmes() {
        val n = base
        val list = listOf(prog(n - 3600, n - 600, "Before"), prog(n - 600, n + 1200, "Now"), prog(n + 1200, n + 3000, "Next"), prog(n + 3000, n + 6000, "Later"))
        var nn = Epg.nowNextOf(list, n)
        assertEquals("Now", nn.now!!.title)
        assertEquals("Next", nn.next!!.title)
        nn = Epg.nowNextOf(listOf(prog(n + 600, n + 1200, "Soon")), n)
        assertNull("nothing on", nn.now)
        assertEquals("next without now", "Soon", nn.next!!.title)
        assertEquals(NowNext(), Epg.nowNextOf(emptyList(), n))

        assertEquals("progress a third", 0.3333, Epg.progress(list[1], n), 0.001)
        assertEquals("progress before", 0.0, Epg.progress(list[2], n), 0.0)
        assertEquals("progress after", 1.0, Epg.progress(list[0], n), 0.0)
        assertEquals("progress of nothing", 0.0, Epg.progress(null, n), 0.0)

        assertEquals(ProgrammeWhen.PAST, Epg.whenOf(list[0], n))
        assertEquals(ProgrammeWhen.NOW, Epg.whenOf(list[1], n))
        assertEquals(ProgrammeWhen.FUTURE, Epg.whenOf(list[2], n))
        assertEquals("ends now is past", ProgrammeWhen.PAST, Epg.whenOf(prog(n - 60, n, "x"), n))

        // The Roku test also feeds text numbers and junk; the typed model leaves the rest.
        val norm = Epg.normalize(
            listOf(
                Programme(1704110400, 1704114000, "B"),
                Programme(1704106800, 1704110400, "5"),
                Programme(1704106800, 1704108000, "dup"),
                Programme(1704120000, 1704110000, "backwards"),
                Programme(0, 1704110000, "no start"),
            ),
        )
        assertEquals(2, norm.size)
        assertEquals("sorted", 1704106800L, norm[0].start)
        assertEquals("the longer of two at one time", "5", norm[0].title)
        assertEquals("", norm[1].desc)
        assertEquals("between", 2, Epg.between(list, n, n + 3000).size)
    }

    @Test fun catchUp() {
        val n = base
        val archive = Channel(id = "c", archive = true, archiveDays = 2)
        val hourly = Channel(id = "c", archive = true, archiveDays = 1, archiveHours = 3)
        assertTrue("hour window keeps 2 h", Epg.canCatchUp(hourly, prog(n - 7200, n - 3600, "h"), n))
        assertFalse("hour window refuses 10 h", Epg.canCatchUp(hourly, prog(n - 36000, n - 34200, "h"), n))
        val plain = Channel(id = "c")
        val unknownDays = Channel(id = "c", archive = true, archiveDays = 0)
        val past = prog(n - 7200, n - 3600, "p")
        val old = prog(n - 3 * 86400, n - 3 * 86400 + 1800, "o")
        assertTrue("past", Epg.canCatchUp(archive, past, n))
        assertTrue("airing (from the start)", Epg.canCatchUp(archive, prog(n - 600, n + 600, "a"), n))
        assertFalse("never for the future", Epg.canCatchUp(archive, prog(n + 600, n + 1200, "f"), n))
        assertFalse("not past the archive", Epg.canCatchUp(archive, old, n))
        assertTrue("at the archive edge", Epg.canCatchUp(archive, prog(n - 2 * 86400, n - 2 * 86400 + 1800, "e"), n))
        assertFalse("no archive", Epg.canCatchUp(plain, past, n))
        assertTrue("unknown archive length", Epg.canCatchUp(unknownDays, old, n))
        assertFalse("no programme", Epg.canCatchUp(archive, null, n))
        assertFalse("no channel", Epg.canCatchUp(null, past, n))
    }

    @Test fun urls() {
        val s = Source(id = "s", type = "m3u", epgUrl = " http://a/guide.xml , ftp://no, https://b/g.xml,http://a/guide.xml")
        assertEquals(listOf("http://a/guide.xml", "https://b/g.xml"), Epg.xmltvUrls(s, false))
        assertEquals(emptyList<String>(), Epg.xmltvUrls(Source(id = "s", type = "m3u"), true))
        val x = Source(id = "x", type = "xtream", server = "tv.example:8080/", username = " me ", password = "a&b")
        assertEquals(listOf("http://tv.example:8080/xmltv.php?username=me&password=a%26b"), Epg.xmltvUrls(x, true))
        assertEquals("xtream off", emptyList<String>(), Epg.xmltvUrls(x, false))
        assertEquals("own url wins", listOf("https://own/guide.xml"), Epg.xmltvUrls(x.copy(epgUrl = "https://own/guide.xml"), true))
        assertNotEquals(Epg.urlKey(listOf("http://a")), Epg.urlKey(listOf("http://b")))
        assertEquals(Epg.urlKey(listOf("http://a")), Epg.urlKey(listOf("http://a")))
        assertFalse("the key hides the address", Epg.urlKey(listOf("http://user:pass@a")).contains("pass"))
    }

    @Test fun lines() {
        val list = listOf(prog(100, 200, "One"), Programme(200, 300, "Two", "D"))
        assertEquals(list, Epg.parseLines(Epg.formatLines(list)))
        assertEquals(emptyList<Programme>(), Epg.parseLines(""))

        // Lines of every odd kind read as they did when each was split into its fields.
        fun split(text: String): List<Programme> = text.split('\n').filter { it.isNotEmpty() }.map { it.split('\t') }.filter { it.size >= 3 }
            .map { f -> Programme(f[0].toLongOrNull() ?: 0, f[1].toLongOrNull() ?: 0, f[2], f.getOrElse(3) { "" }) }
        val fields = listOf("", "0", "7", "007", "1704106800", "-5", "+5", "x", "12a", "9223372036854775807", "92233720368547758070", "Title", "Ünï cödé", " ", "１２")
        val rng = Random(11)
        repeat(500) {
            val text = (0 until rng.nextInt(6)).joinToString("\n") { (0 until rng.nextInt(6)).joinToString("\t") { fields[rng.nextInt(fields.size)] } } +
                listOf("", "\n", "\n\n")[rng.nextInt(3)]
            assertEquals(text, split(text), Epg.parseLines(text))
        }
        assertEquals("added to a list given", list + list, Epg.parseLines(Epg.formatLines(list), ArrayList(list)))

        // A list in order comes back as it is; one that is not is put in order.
        assertSame(list, Epg.normalize(list))
        assertEquals(list, Epg.normalize(list.reversed()))
        assertEquals(listOf(list[1]), Epg.normalize(listOf(prog(0, 50, "no start"), list[1])))
        assertEquals(listOf(list[0]), Epg.normalize(listOf(list[0], prog(100, 150, "shorter"))))
    }

    @Test fun freshness() {
        val now = base
        assertTrue(Epg.isFresh(now, now))
        assertFalse("stale after 12 hours", Epg.isFresh(now, now + 43200))
        assertFalse("never stored", Epg.isFresh(0, now))
        assertTrue("empty listing fresh for an hour", Epg.listingFresh(now, emptyList(), now + 3000))
        assertFalse("empty listing stale after an hour", Epg.listingFresh(now, emptyList(), now + 3700))
        assertFalse("listing stale after 6 hours", Epg.listingFresh(now, listOf(prog(now, now + 99999, "x")), now + 21600))
        assertFalse("listing that ran out", Epg.listingFresh(now, listOf(prog(now, now + 600, "x")), now + 700))
    }
}
