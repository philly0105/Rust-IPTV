package com.philly.tsrustiptv.tv.ui.guide

import com.philly.tsrustiptv.core.Epg
import com.philly.tsrustiptv.core.EpgGuide
import com.philly.tsrustiptv.core.GuideView
import com.philly.tsrustiptv.core.Programme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * What a guide row and its cells are handed when focus moves sideways. A composable whose
 * parameters all compare equal is skipped, so these say which rows and cells Left and Right
 * compose again: the focused row, and in it the cell focus left and the one it reached.
 */
class GuideRowTest {
    private val start = 1_800_000_000L - 1_800_000_000L % Epg.SLOT
    private val view = EpgGuide.atNow(start + 600, 0)

    /** Four half-hour programmes over the two hours in view. */
    private val programmes = (0 until 4).map { Programme(start + it * Epg.SLOT, start + (it + 1) * Epg.SLOT, "p$it") }

    private fun moved(to: Long): GuideView = view.copy(focusTime = to)

    @Test fun aRowWithoutFocusIsToldTheSameWhereverFocusIs() {
        assertEquals(NO_FOCUS, rowFocusTime(false, view))
        assertEquals(NO_FOCUS, rowFocusTime(false, moved(start + 3 * Epg.SLOT + 5)))
        assertEquals(view.focusTime, rowFocusTime(true, view))
    }

    @Test fun noCellHoldsTheFocusOfARowWithoutIt() {
        val cells = EpgGuide.viewCells(view, programmes)
        assertEquals(4, cells.size)
        assertTrue(cells.none { it.holds(rowFocusTime(false, view)) })
        // Nor does the one cell of a row without guide data.
        assertTrue(EpgGuide.viewCells(view, null).none { it.holds(NO_FOCUS) })
    }

    @Test fun aMoveInsideACellChangesNoCell() {
        val cells = EpgGuide.viewCells(view, programmes)
        val before = cells.map { it.holds(rowFocusTime(true, view)) }
        val after = cells.map { it.holds(rowFocusTime(true, moved(view.focusTime + 60))) }
        assertEquals(listOf(true, false, false, false), before)
        assertEquals(before, after)
    }

    @Test fun aMoveToTheNextCellChangesTwoCells() {
        val cells = EpgGuide.viewCells(view, programmes)
        val before = cells.map { it.holds(rowFocusTime(true, view)) }
        val after = cells.map { it.holds(rowFocusTime(true, moved(start + Epg.SLOT))) }
        assertEquals(listOf(false, true, false, false), after)
        assertEquals(2, before.indices.count { before[it] != after[it] })
    }

    @Test fun theCellsAreBuiltFromTheViewsStartNotItsFocus() {
        // GuideGrid remembers a row's cells by (programmes, viewStart, tz): a sideways move inside
        // the view must give the same cells, or the remembered list would be stale.
        val there = moved(start + 2 * Epg.SLOT)
        assertNotEquals(view, there)
        assertEquals(view.viewStart, there.viewStart)
        assertEquals(EpgGuide.viewCells(view, programmes), EpgGuide.viewCells(there, programmes))
    }
}
