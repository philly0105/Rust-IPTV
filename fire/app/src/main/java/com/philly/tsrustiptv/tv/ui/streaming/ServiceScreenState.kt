// What a service page shows, read from part B's StreamingQueries only (no provider request): its
// phase, the featured title and the rails in ServiceRows.sections order. Each rail keeps its own
// state across reloads, so focus stays on the card it was on.
package com.philly.tsrustiptv.tv.ui.streaming

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import com.philly.tsrustiptv.core.ServiceId
import com.philly.tsrustiptv.core.ServiceRows
import com.philly.tsrustiptv.core.StreamingQueries
import com.philly.tsrustiptv.core.StreamingTitle
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.util.Collections
import java.util.EnumMap

/** Below this many titles the service screen uses the few-titles layout. */
internal const val FEW_TITLES = 24

/** Titles a See all grid asks for per page (at most part B's STREAMING_PAGE_MAX, 200). */
internal const val GRID_PAGE = 60

/** Section and order ids this screen reads by name (part A 5, part B 4.2). */
internal const val ROW_CONTINUE = "continue"
internal const val ROW_MY_LIST = "my-list"
internal const val ROW_BRANDS = "brands"
internal const val ROW_ALL_SERIES = "all-series"
internal const val ROW_ALL_MOVIES = "all-movies"
internal const val FACET_PREFIX = "facet-"

enum class ServicePhase { LOADING, READY, FEW, EMPTY }

class ServiceScreenState(val service: ServiceId) {
    var phase by mutableStateOf(ServicePhase.LOADING)

    /** Rails in display order, each keeping its own focus index. Only rails with cards. */
    var rails by mutableStateOf<List<ServiceRailState>>(emptyList())
        private set

    val featured = FeaturedState()

    /** More titles may still arrive (ServiceRails.pending). */
    var partial by mutableStateOf(false)

    /** The row that has (or last had) focus: 0 is the featured title, 1.. the rails. */
    var focusedRow by mutableIntStateOf(0)

    /** Visible titles of the service, for the few-titles line. */
    var titles by mutableIntStateOf(0)
        private set

    /** True once a load has finished: later loads wait for a burst of writes to end first. */
    var loaded by mutableStateOf(false)
        private set

    /** Set by a load that took away the focused card or row; the screen gives focus again. */
    var refocus by mutableStateOf(false)

    /** Numbered top rows draw only at the Full look level; the screen sets this before each load. */
    var numberAllowed: Boolean = false

    /**
     * The rails whose heading shows on the opening screen, set by the page each time it lays out;
     * null until the page has composed. An entrance waits for these before it shows the page.
     */
    internal var firstScreen: Set<String>? = null

    /**
     * True once the page has composed, its read has landed and every rail on the opening screen
     * shows the cards in its view. LOADING and EMPTY have no rails, so they count once loaded.
     */
    fun firstScreenWhole(): Boolean {
        val first = firstScreen ?: return false
        return loaded && rails.all { it.rowId !in first || it.firstScreenShown }
    }

    private val byId = HashMap<String, ServiceRailState>()

    /** What a load read, before it goes on screen. */
    private class Row(val id: String, val cards: List<RailCard>, val more: Boolean, val numbered: Boolean, val count: Int)

    private class Read(
        val phase: ServicePhase,
        val rows: List<Row> = emptyList(),
        val featured: StreamingTitle? = null,
        val partial: Boolean = false,
        val titles: Int = 0,
    )

    /** A service's last read and the stamp it was read under. */
    private class Kept(val stamp: Any, val read: Read)

    private companion object {
        /**
         * The last read of each service while the app process lives: twelve at most, each a few
         * hundred titles of rail cards. Gone with the process, like the entrances.
         */
        val kept: MutableMap<ServiceId, Kept> = Collections.synchronizedMap(EnumMap(ServiceId::class.java))
    }

    /**
     * Reads everything from part B's queries; no provider request. Keeps focus by card key.
     * `stamp` names everything the read depends on outside the index's own answers (the index's
     * generation, the parental session, the store's last write, the look level); the read is kept
     * under it for the next time the service opens.
     */
    suspend fun load(index: StreamingQueries, stamp: Any) {
        val numbers = numberAllowed
        val read = withContext(Dispatchers.IO) { read(index, numbers) }
        if (read.phase != ServicePhase.LOADING) kept.put(service, Kept(stamp, read))
        apply(read)
    }

    /**
     * Shows at once what the service showed when it was last open, when nothing it depends on has
     * changed since (same `stamp`). Without it a service opened a second time showed only its
     * wordmark until its first load came back. A lock, an unlock or any other write gives a new
     * stamp, so a kept read never shows a title the rules hide now. True when it showed one.
     */
    fun restore(stamp: Any): Boolean {
        val keep = kept.get(service) ?: return false
        if (keep.stamp != stamp) return false
        apply(keep.read)
        return true
    }

    private suspend fun read(index: StreamingQueries, numbers: Boolean): Read {
        val info = index.rails(service)
        if (!index.status.value.ready || (info.empty && info.pending)) return Read(ServicePhase.LOADING)
        if (info.empty) return Read(ServicePhase.EMPTY)
        val total = info.movies + info.series
        val few = total < FEW_TITLES
        val limit = ServiceRows.ROW_LIMIT
        val rows = ArrayList<Row>()

        suspend fun saved(id: String) {
            val list = if (id == ROW_CONTINUE) index.continueWatching(service, limit + 1) else index.myList(service, limit + 1)
            // The extra entry only says there are more: it is not drawn.
            rows.add(Row(id, list.take(limit).map(RailCard::of), list.size > limit, numbered = false, count = 0))
        }

        if (few) {
            // Every title fits one rail per kind, so there is no See all tile.
            saved(ROW_CONTINUE)
            saved(ROW_MY_LIST)
            rows.add(Row(ROW_ALL_SERIES, index.page(service, ROW_ALL_SERIES, 0, FEW_TITLES).titles.map(RailCard::of), false, false, info.series))
            rows.add(Row(ROW_ALL_MOVIES, index.page(service, ROW_ALL_MOVIES, 0, FEW_TITLES).titles.map(RailCard::of), false, false, info.movies))
        } else {
            val counts = info.rails.associate { it.spec.id to it.count }
            for (section in ServiceRows.sections(service, info.rails.map { it.spec })) {
                when (section.id) {
                    ROW_CONTINUE, ROW_MY_LIST -> saved(section.id)
                    ROW_BRANDS -> rows.add(
                        Row(ROW_BRANDS, section.brands.mapNotNull { rail -> rail.facet?.let(RailCard::of) }, false, false, 0),
                    )
                    else -> {
                        val numbered = section.numbered && numbers
                        val page = index.page(service, section.id, 0, limit).titles
                        val shown = if (numbered) page.take(ServiceRows.NUMBERED_LIMIT) else page
                        val count = counts[section.id] ?: page.size
                        rows.add(Row(section.id, shown.map(RailCard::of), count > shown.size, numbered, count))
                    }
                }
            }
        }
        return Read(
            phase = if (few) ServicePhase.FEW else ServicePhase.READY,
            rows = rows.filter { it.cards.isNotEmpty() },
            featured = index.featured(service).firstOrNull(),
            partial = info.pending,
            titles = total,
        )
    }

    private fun apply(read: Read) {
        val focusedRail = rails.firstOrNull { it.hasFocus }
        val featuredHadFocus = featured.hasFocus
        var lost = false
        val next = read.rows.map { row ->
            // A new rail starts not composed; the screen's reveal brings it in a step a frame.
            val state = byId.getOrPut(row.id) { ServiceRailState(row.id).also { it.shown = -1 } }
            val kept = state.setCards(row.cards, row.more)
            state.numbered = row.numbered
            state.count = row.count
            if (state === focusedRail && !kept) lost = true
            state
        }
        if (focusedRail != null && next.none { it === focusedRail }) lost = true
        if (featuredHadFocus && read.featured == null) lost = true
        // Without a featured title the first rail takes default focus: it cannot wait for the reveal.
        if (read.featured == null) next.firstOrNull()?.showAll()
        featured.show(read.featured)
        rails = next
        partial = read.partial && read.phase != ServicePhase.EMPTY
        titles = read.titles
        phase = read.phase
        loaded = true
        if (lost) refocus = true
    }
}

@Composable
fun rememberServiceScreenState(service: ServiceId): ServiceScreenState = remember(service) { ServiceScreenState(service) }
