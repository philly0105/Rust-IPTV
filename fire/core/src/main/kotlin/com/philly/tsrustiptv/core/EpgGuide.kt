// The Guide screen's logic that needs no device (a port of the navigation part of
// roku/app/components/screens/GuideScreen.brs): where the two-hour view sits, which span of guide
// data is held, which cell has focus, how focus moves between cells of different lengths, day
// jumps, and what Select does on a cell. GuideScreen keeps a GuideView in state and draws it.
package com.philly.tsrustiptv.core

/**
 * Where the grid looks. `viewStart` is the first visible second (the view spans [EpgGuide.SPAN]);
 * `focusTime` is the time focus sits on (the focused cell is the one holding it);
 * `loadFrom..loadTo` is the span guide data is held for; `dataMin..dataMax` is how far the view
 * may travel. `tz` is the local offset from UTC in seconds.
 */
data class GuideView(
    val now: Long,
    val tz: Int,
    val viewStart: Long,
    val focusTime: Long,
    val loadFrom: Long,
    val loadTo: Long,
    val dataMin: Long,
    val dataMax: Long,
) {
    val viewEnd: Long get() = viewStart + EpgGuide.SPAN

    /** The latest the view may start. */
    val maxStart: Long get() = Epg.slotFloor(dataMax, tz) - EpgGuide.SPAN + Epg.SLOT

    /** True when the now line is inside the view. */
    val nowInView: Boolean get() = now >= viewStart && now < viewEnd
}

/** What Left or Right did in the grid. */
sealed interface CellMove {
    data class To(val view: GuideView) : CellMove

    /** Left of the first cell: focus goes to the groups. */
    data object Groups : CellMove

    /** Right of the last cell: the guide ends here. */
    data object End : CellMove
}

/** What Select (or Play) does on a cell. */
enum class GuideAction { LIVE, CATCH_UP, DETAILS }

object EpgGuide {
    /** The view shows two hours: four half-hour columns. */
    const val SPAN = 4 * Epg.SLOT

    /** Rows on screen. */
    const val ROWS = 6

    /** The view on the current half hour, focus on what is on now. */
    fun atNow(now: Long, tz: Int): GuideView =
        withSpan(GuideView(now, tz, Epg.slotFloor(now, tz), now, 0, 0, 0, 0))

    /** The clock moved on: the limits follow it, the view and the held span stay. */
    fun tick(view: GuideView, now: Long, tz: Int): GuideView {
        val d = Epg.dataWindow(now)
        return view.copy(now = now, tz = tz, dataMin = Epg.slotFloor(d.from, tz) + Epg.SLOT, dataMax = d.to)
    }

    /** The span of guide data held: 6 hours before the view to 18 hours after, inside the data window. */
    fun withSpan(view: GuideView): GuideView {
        val d = Epg.dataWindow(view.now)
        val dataMin = Epg.slotFloor(d.from, view.tz) + Epg.SLOT
        return view.copy(
            dataMin = dataMin,
            dataMax = d.to,
            loadFrom = maxOf(view.viewStart - 6 * 3600, dataMin),
            loadTo = minOf(view.viewStart + 18 * 3600, d.to),
        )
    }

    /** The view after it moved in time: the held span moves along when the view nears its edge. */
    fun followSpan(view: GuideView): GuideView {
        val nearStart = view.viewStart < view.loadFrom + 3600 && view.loadFrom > view.dataMin
        val nearEnd = view.viewEnd > view.loadTo - 3600 && view.loadTo < view.dataMax
        return if (nearStart || nearEnd) withSpan(view) else view
    }

    /**
     * True while focus is on what is on now: the cell drawn under it in its row (a run of gaps is
     * one) holds now.
     */
    fun onNow(view: GuideView, programmes: List<Programme>?): Boolean {
        if (!view.nowInView) return false
        val cells = viewCells(view, programmes)
        return Epg.cellAt(cells, view.focusTime) == Epg.cellAt(cells, view.now)
    }

    /**
     * For a screen covered at `leftAt` with focus on what was on then ([onNow]) that shows again:
     * true when time has left the view behind, so it goes to now. Within the same half hour (a
     * dialog, a short look) it stays as it was while focus is still right.
     */
    fun leftBehind(view: GuideView, programmes: List<Programme>?, leftAt: Long): Boolean =
        Epg.slotFloor(leftAt, view.tz) != Epg.slotFloor(view.now, view.tz) || !onNow(view, programmes)

    /** True when two views hold the same span of data (so what is loaded stays good). */
    fun sameSpan(a: GuideView, b: GuideView): Boolean = a.loadFrom == b.loadFrom && a.loadTo == b.loadTo

    /** A row's cells over the held span: navigation works on these. */
    fun spanCells(view: GuideView, programmes: List<Programme>?): List<GuideCell> =
        Epg.cells(programmes, view.loadFrom, view.loadTo, view.tz)

    /**
     * A row's cells over the visible two hours: these are drawn. A run of gaps is one cell, so a row
     * without guide data shows one quiet cell rather than "no information" in every half hour.
     */
    fun viewCells(view: GuideView, programmes: List<Programme>?): List<GuideCell> {
        val out = ArrayList<GuideCell>()
        for (cell in Epg.cells(programmes, view.viewStart, view.viewEnd, view.tz)) {
            val last = out.lastOrNull()
            if (cell.p == null && last != null && last.p == null) out[out.size - 1] = GuideCell(last.s, cell.e, null) else out.add(cell)
        }
        return out
    }

    /** The cell focus sits on in a row, null for none. */
    fun focusCell(view: GuideView, programmes: List<Programme>?): GuideCell? {
        val cells = spanCells(view, programmes)
        return cells.getOrNull(Epg.cellAt(cells, view.focusTime))
    }

    /**
     * Left (`delta` -1) or Right (1) from the focused cell of a row. From a gap, the gaps on screen
     * beside it are passed (they are drawn as one cell), and on an empty stretch past the screen's
     * edge each press moves a whole view, so a row without guide data pages two hours at a time.
     */
    fun moveCell(view: GuideView, programmes: List<Programme>?, delta: Int): CellMove {
        val cells = spanCells(view, programmes)
        val from = Epg.cellAt(cells, view.focusTime)
        var j = from + delta
        if (j < 0) return CellMove.Groups
        if (j >= cells.size) return CellMove.End
        if (cells[from].p == null) {
            while (cells[j].p == null && cells[j].s < view.viewEnd && cells[j].e > view.viewStart) {
                j += delta
                if (j < 0) return CellMove.Groups
                if (j >= cells.size) return CellMove.End
            }
            // Going on, the first gap past the screen moves the view by its width (followView);
            // going back, the gap a view's width back is the one to land on.
            if (delta < 0) {
                while (cells[j].p == null && j > 0 && cells[j - 1].p == null && cells[j - 1].s >= view.viewStart - SPAN) j--
            }
        }
        val target = cells[j]
        val start = Epg.followView(view.viewStart, SPAN, target.s, target.e, view.dataMin, view.maxStart, view.tz)
        return CellMove.To(followSpan(view.copy(viewStart = start, focusTime = maxOf(target.s, start))))
    }

    /**
     * Rewind (`direction` -1) or Fast forward (1): the same time a day earlier or later, inside
     * the guide's days. Null when the view is already at that end.
     */
    fun jumpDay(view: GuideView, direction: Int): GuideView? {
        val target = (view.viewStart + direction * 86400L).coerceIn(view.dataMin, maxOf(view.dataMin, view.maxStart))
        if (target == view.viewStart) return null
        val shift = target - view.viewStart
        val focus = (view.focusTime + shift).coerceIn(target, target + SPAN - 1)
        return followSpan(view.copy(viewStart = target, focusTime = focus))
    }

    /** The rows whose guide is asked for with `rowTop` first on screen: the visible ones and two either side. */
    fun loadRows(rowTop: Int, count: Int): IntRange = maxOf(rowTop - 2, 0)..minOf(rowTop + ROWS + 1, count - 1)

    /** True while a queued row is still close enough to the screen to be worth a provider request. */
    fun worthFetching(row: Int, rowTop: Int): Boolean = row >= rowTop - 1 && row <= rowTop + ROWS

    /**
     * Select (`live` false) or Play (`live` true) on a cell: a gap or an airing programme plays
     * the channel, an ended programme of an archived channel plays catch-up, anything else shows
     * its details (Play watches live instead).
     */
    fun action(channel: Channel, programme: Programme?, now: Long, live: Boolean): GuideAction {
        if (programme == null) return GuideAction.LIVE
        val at = Epg.whenOf(programme, now)
        return when {
            at == ProgrammeWhen.PAST && Epg.canCatchUp(channel, programme, now) -> GuideAction.CATCH_UP
            live || at == ProgrammeWhen.NOW -> GuideAction.LIVE
            else -> GuideAction.DETAILS
        }
    }
}
