package com.philly.tsrustiptv.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The Guide screen's logic (the navigation half of roku/app/components/screens/GuideScreen.brs):
 * the view and the span of data held, the focused cell, moving between cells of different
 * lengths, day jumps, which rows load, and what Select does.
 */
class EpgGuideTest {
    /** 2024-01-01 11:10:00 UTC, in a zone on UTC. */
    private val now = 1704106800L + 600
    private val slot = 1704106800L
    private val h = 3600L

    private fun prog(s: Long, e: Long, title: String) = Programme(s, e, title)

    /** 10:00 A (1 h), 11:00 B (20 min), 11:20 C (3 h), then nothing until 16:00 D (30 min). */
    private val row = listOf(
        prog(slot - h, slot, "A"),
        prog(slot, slot + 1200, "B"),
        prog(slot + 1200, slot + 1200 + 3 * h, "C"),
        prog(slot + 5 * h, slot + 5 * h + 1800, "D"),
    )

    @Test fun startsOnNow() {
        val v = EpgGuide.atNow(now, 0)
        assertEquals("the view starts on the half hour", slot, v.viewStart)
        assertEquals(slot + 2 * h, v.viewEnd)
        assertEquals("focus on what is on now", now, v.focusTime)
        assertTrue(v.nowInView)
        assertEquals("6 hours back", slot - 6 * h, v.loadFrom)
        assertEquals("18 hours ahead", slot + 18 * h, v.loadTo)
        assertEquals("yesterday's first whole half hour", slot - 86400 + 1800, v.dataMin)
        assertEquals(now + 3 * 86400, v.dataMax)
        assertEquals("the last view ends on the half hour holding the end", slot + 3 * 86400 + 1800 - 2 * h, v.maxStart)
        assertEquals("B", EpgGuide.focusCell(v, row)!!.p!!.title)
        assertNull("a row with nothing loaded has a gap under focus", EpgGuide.focusCell(v, null)!!.p)

        // +05:45: the columns sit on that zone's half hours.
        assertEquals(slot - 900, EpgGuide.atNow(slot, 20700).viewStart)
    }

    @Test fun viewCells() {
        val v = EpgGuide.atNow(now, 0)
        val cells = EpgGuide.viewCells(v, row)
        assertEquals(listOf("B", "C"), cells.map { it.p!!.title })
        assertEquals("the long programme is clipped to the view", v.viewEnd, cells[1].e)
        val empty = EpgGuide.viewCells(v, emptyList())
        assertEquals("an empty row is one cell across the view", listOf(GuideCell(v.viewStart, v.viewEnd, null)), empty)
        // Later: C, then the gap until D drawn as one cell up to the view's end.
        val later = EpgGuide.viewCells(v.copy(viewStart = slot + 3 * h), row)
        assertEquals(listOf("C", null), later.map { it.p?.title })
        assertEquals("the gap runs from C's end to D", slot + 1200 + 3 * h to slot + 5 * h, later[1].s to later[1].e)
        assertEquals("the span row covers the day held", v.loadTo, EpgGuide.spanCells(v, row).last().e)
    }

    @Test fun movesBetweenCells() {
        var v = EpgGuide.atNow(now, 0)
        fun go(delta: Int): GuideView = (EpgGuide.moveCell(v, row, delta) as CellMove.To).view.also { v = it }

        // Right: B (short) to C (3 hours); the view stays, C starts inside it.
        go(1)
        assertEquals(slot + 1200, v.focusTime)
        assertEquals(slot, v.viewStart)
        assertEquals("C", EpgGuide.focusCell(v, row)!!.p!!.title)

        // Right: the gap after C starts past the view, so the view follows to its half hour.
        go(1)
        assertNull(EpgGuide.focusCell(v, row)!!.p)
        assertEquals(slot + 1200 + 3 * h, v.focusTime)
        assertEquals(slot + 3 * h, v.viewStart)

        // The rest of the gap is on screen, drawn as one cell: one press passes it to D.
        go(1)
        assertEquals("D", EpgGuide.focusCell(v, row)!!.p!!.title)
        assertEquals("D began at the view's end: the view goes to its half hour", slot + 5 * h, v.viewStart)

        // Left: the gap's last half hour, off screen, so the view steps back to it.
        go(-1)
        assertEquals(slot + 4 * h + 1800, v.focusTime)
        assertEquals(slot + 4 * h + 1800, v.viewStart)
        // Left again from the gap: the gap goes back to C's end, inside a view's width, so focus
        // lands at its start and the view shows it whole.
        go(-1)
        assertNull(EpgGuide.focusCell(v, row)!!.p)
        assertEquals(slot + 1200 + 3 * h, v.focusTime)
        assertEquals(slot + 3 * h, v.viewStart)
        go(-1)
        assertEquals("C", EpgGuide.focusCell(v, row)!!.p!!.title)
        assertEquals("C began before the view: focus sits at the view's start", v.viewStart, v.focusTime)
        assertEquals("C shows 20 minutes, enough to stay", slot + 3 * h, v.viewStart)

        // Left from C is B, which is left of the view: the view goes to B's half hour.
        go(-1)
        assertEquals("B", EpgGuide.focusCell(v, row)!!.p!!.title)
        assertEquals(slot, v.viewStart)
        go(-1)
        assertEquals("A", EpgGuide.focusCell(v, row)!!.p!!.title)
        assertEquals(slot - h, v.viewStart)

        // A row with nothing loaded pages two hours at a time, both ways.
        val empty = EpgGuide.atNow(now, 0)
        val next = (EpgGuide.moveCell(empty, null, 1) as CellMove.To).view
        assertEquals(slot + 2 * h, next.focusTime)
        assertEquals(slot + 2 * h, next.viewStart)
        val back = (EpgGuide.moveCell(next, null, -1) as CellMove.To).view
        assertEquals(slot, back.focusTime)
        assertEquals(slot, back.viewStart)
    }

    /** The screen was covered (the player) for a while: does the view go to now when it shows again? */
    @Test fun backFromThePlayer() {
        val left = EpgGuide.atNow(now, 0)
        fun after(view: GuideView, sec: Long) = EpgGuide.tick(view, now + sec, 0)
        assertTrue("focus on what is on now", EpgGuide.onNow(left, row))
        assertTrue("a row without guide data too", EpgGuide.onNow(left, null))
        assertFalse("a moment later nothing moves", EpgGuide.leftBehind(after(left, 60), row, now))
        assertTrue("the programme ended", EpgGuide.leftBehind(after(left, 660), row, now))
        assertTrue("now is off the screen", EpgGuide.leftBehind(after(left, 3 * h), row, now))
        // C runs three hours: focus is still right an hour on, but the view starts in the past.
        val c = left.copy(now = now + 900, focusTime = now + 900)
        assertTrue(EpgGuide.onNow(c, row))
        assertTrue("another half hour", EpgGuide.leftBehind(after(c, h), row, now + 900))

        // A row without data left idle past its half hour is one cell on screen: still on now.
        assertTrue(EpgGuide.onNow(after(left, 2400), emptyList()))
        // Browsing: the next programme, the one before, another day.
        val next = (EpgGuide.moveCell(left, row, 1) as CellMove.To).view
        assertFalse(EpgGuide.onNow(next, row))
        assertFalse(EpgGuide.onNow((EpgGuide.moveCell(left, row, -1) as CellMove.To).view, row))
        assertFalse(EpgGuide.onNow(EpgGuide.jumpDay(left, 1)!!, row))
        assertFalse(EpgGuide.onNow(EpgGuide.jumpDay(left, 1)!!, null))
    }

    @Test fun endsOfTheGuide() {
        // Left of the first cell held goes to the groups; right of the last one is the end.
        var v = EpgGuide.atNow(now, 0)
        v = v.copy(viewStart = v.loadFrom, focusTime = v.loadFrom)
        assertEquals(CellMove.Groups, EpgGuide.moveCell(v, row, -1))
        v = v.copy(viewStart = v.loadTo - EpgGuide.SPAN, focusTime = v.loadTo - 1)
        assertEquals(CellMove.End, EpgGuide.moveCell(v, null, 1))
    }

    @Test fun spanFollowsTheView() {
        var v = EpgGuide.atNow(now, 0)
        val first = v
        // Sixteen hours right on an empty row: the held span moves along before the view reaches its end.
        repeat(8) { v = (EpgGuide.moveCell(v, null, 1) as CellMove.To).view }
        assertFalse("the span moved", EpgGuide.sameSpan(first, v))
        assertEquals(v.viewStart - 6 * h, v.loadFrom)
        assertTrue(v.viewEnd <= v.loadTo - h || v.loadTo == v.dataMax)
        assertTrue("an unmoved view keeps its span", EpgGuide.sameSpan(first, EpgGuide.followSpan(first)))

        // The clock moving on shifts the limits, not the view.
        val later = EpgGuide.tick(first, now + 1800, 0)
        assertEquals(first.viewStart, later.viewStart)
        assertEquals(first.loadFrom, later.loadFrom)
        assertEquals(first.dataMin + 1800, later.dataMin)
        assertEquals(now + 1800 + 3 * 86400, later.dataMax)
        assertFalse(EpgGuide.tick(first, now + 3 * h, 0).nowInView)
    }

    @Test fun dayJumps() {
        val v = EpgGuide.atNow(now, 0)
        val tomorrow = EpgGuide.jumpDay(v, 1)!!
        assertEquals(slot + 86400, tomorrow.viewStart)
        assertEquals("focus keeps its place in the view", now + 86400, tomorrow.focusTime)
        assertFalse("another day's data is loaded", EpgGuide.sameSpan(v, tomorrow))
        assertFalse(tomorrow.nowInView)

        // Back a day from now lands on the first half hour the guide has; once more is the limit.
        val yesterday = EpgGuide.jumpDay(v, -1)!!
        assertEquals(v.dataMin, yesterday.viewStart)
        assertEquals("focus moves as far as the view did", now - 86400 + 1800, yesterday.focusTime)
        assertNull(EpgGuide.jumpDay(yesterday, -1))

        // Forward: three days, the last one clamped to the end of the guide, then the limit.
        var f = v
        repeat(3) { f = EpgGuide.jumpDay(f, 1)!! }
        assertEquals(v.maxStart, f.viewStart)
        assertTrue(f.focusTime >= f.viewStart && f.focusTime < f.viewEnd)
        assertNull(EpgGuide.jumpDay(f, 1))
        assertEquals("and back to where it was a day before", f.viewStart - 86400, EpgGuide.jumpDay(f, -1)!!.viewStart)
    }

    @Test fun rowsToLoad() {
        assertEquals("the visible rows and two below", 0..7, EpgGuide.loadRows(0, 5000))
        assertEquals("two either side", 98..107, EpgGuide.loadRows(100, 5000))
        assertEquals("a short list", 0..2, EpgGuide.loadRows(0, 3))
        assertTrue("no channels, nothing to load", EpgGuide.loadRows(0, 0).isEmpty())
        assertTrue(EpgGuide.worthFetching(106, 100))
        assertTrue(EpgGuide.worthFetching(99, 100))
        assertFalse("scrolled away", EpgGuide.worthFetching(107, 100))
        assertFalse(EpgGuide.worthFetching(98, 100))
    }

    @Test fun whatSelectDoes() {
        val archived = Channel(id = "a", archive = true, archiveDays = 1)
        val plain = Channel(id = "p")
        val past = prog(now - 2 * h, now - h, "past")
        val airing = prog(now - 600, now + 600, "airing")
        val future = prog(now + h, now + 2 * h, "future")
        assertEquals("a gap plays the channel", GuideAction.LIVE, EpgGuide.action(plain, null, now, false))
        assertEquals(GuideAction.LIVE, EpgGuide.action(plain, airing, now, false))
        assertEquals("airing on an archived channel still plays live", GuideAction.LIVE, EpgGuide.action(archived, airing, now, false))
        assertEquals(GuideAction.CATCH_UP, EpgGuide.action(archived, past, now, false))
        assertEquals("Play on an ended archived programme is catch-up too", GuideAction.CATCH_UP, EpgGuide.action(archived, past, now, true))
        assertEquals("ended without an archive", GuideAction.DETAILS, EpgGuide.action(plain, past, now, false))
        assertEquals(GuideAction.DETAILS, EpgGuide.action(archived, future, now, false))
        assertEquals("Play always watches live otherwise", GuideAction.LIVE, EpgGuide.action(plain, future, now, true))
        assertEquals(GuideAction.LIVE, EpgGuide.action(plain, past, now, true))
        assertEquals("past the archive window", GuideAction.DETAILS, EpgGuide.action(archived, prog(now - 30 * h, now - 29 * h, "old"), now, false))
    }
}
