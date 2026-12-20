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
import com.philly.tsrustiptv.core.Section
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

/**
 * Rows with cards a first load shows before it has read the rest: the opening screen holds at most
 * three (three wide rails under the wordmark when there is no featured title, one under it when
 * there is).
 */
private const val FIRST_ROWS = 3

enum class ServicePhase { LOADING, READY, FEW, EMPTY }

/**
 * Everything a page's read depends on besides the index's answers: the index's generation, the
 * parental session, the store's last write and whether the look numbers its top row. A read is
 * kept, shown again and left standing only under an equal stamp; the wall builds the same one to
 * read a page ahead.
 */
internal fun serviceStamp(generation: Int, unlocked: Boolean, storeStamp: Long, numberAllowed: Boolean): Any =
    listOf(generation, unlocked, storeStamp, numberAllowed)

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
     * What the rows on screen were read under (the stamp, and the screen's count of forced
     * reloads): the screen reads again only under something else.
     */
    internal var readUnder: Any? = null

    /**
     * The rails whose heading shows on the opening screen, set by the page each time it lays out;
     * null until the page has composed. An entrance waits for these before it shows the page.
     */
    internal var firstScreen: Set<String>? = null

    /**
     * True once the page has composed, its read has landed, the featured title is built and every
     * rail on the opening screen shows the cards in its view: what an entrance waits for. LOADING
     * and EMPTY have neither, so they count once loaded.
     */
    fun firstScreenWhole(): Boolean {
        val first = firstScreen ?: return false
        return loaded && featuredBuilt() && rails.all { it.rowId !in first || it.firstScreenShown }
    }

    /** True when an entrance's page has every part of its featured title, or has none. */
    internal fun featuredBuilt(): Boolean = featured.title == null || featured.parts >= FEATURED_PARTS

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

    /**
     * One read of a service's page under way, in the order the page needs it: `open` reads what
     * decides the page (the rails and their counts, the featured title) and lines up the sections
     * in display order, a query each; `rows` then reads them until enough have cards. No provider
     * request.
     */
    private class Reading(private val index: StreamingQueries, private val service: ServiceId, private val numbers: Boolean) {
        private var phase = ServicePhase.LOADING
        private var featured: StreamingTitle? = null
        private var partial = false
        private var titles = 0
        private val rows = ArrayList<Row>()
        private val todo = ArrayDeque<suspend () -> Row>()

        /** True once every section has been read. */
        val done: Boolean get() = todo.isEmpty()

        suspend fun open() {
            val info = index.rails(service)
            if (!index.status.value.ready || (info.empty && info.pending)) return
            if (info.empty) {
                phase = ServicePhase.EMPTY
                return
            }
            titles = info.movies + info.series
            partial = info.pending
            if (titles < FEW_TITLES) {
                phase = ServicePhase.FEW
                // Every title fits one rail per kind, so there is no See all tile.
                todo.add { saved(ROW_CONTINUE) }
                todo.add { saved(ROW_MY_LIST) }
                todo.add { Row(ROW_ALL_SERIES, index.page(service, ROW_ALL_SERIES, 0, FEW_TITLES).titles.map(RailCard::of), false, false, info.series) }
                todo.add { Row(ROW_ALL_MOVIES, index.page(service, ROW_ALL_MOVIES, 0, FEW_TITLES).titles.map(RailCard::of), false, false, info.movies) }
            } else {
                phase = ServicePhase.READY
                val counts = info.rails.associate { it.spec.id to it.count }
                for (section in ServiceRows.sections(service, info.rails.map { it.spec })) todo.add { row(section, counts) }
            }
            featured = index.featured(service).firstOrNull()
        }

        /** Reads sections until `upTo` rows have cards, or to the last one. */
        suspend fun rows(upTo: Int) {
            while (rows.size < upTo) {
                val row = (todo.removeFirstOrNull() ?: return)()
                if (row.cards.isNotEmpty()) rows.add(row)
            }
        }

        /** What has been read so far. */
        fun read(): Read = Read(phase, rows.toList(), featured, partial, titles)

        private suspend fun saved(id: String): Row {
            val limit = ServiceRows.ROW_LIMIT
            val list = if (id == ROW_CONTINUE) index.continueWatching(service, limit + 1) else index.myList(service, limit + 1)
            // The extra entry only says there are more: it is not drawn.
            return Row(id, list.take(limit).map(RailCard::of), list.size > limit, numbered = false, count = 0)
        }

        private suspend fun row(section: Section, counts: Map<String, Int>): Row = when (section.id) {
            ROW_CONTINUE, ROW_MY_LIST -> saved(section.id)
            ROW_BRANDS -> Row(ROW_BRANDS, section.brands.mapNotNull { rail -> rail.facet?.let(RailCard::of) }, false, false, 0)
            else -> {
                val numbered = section.numbered && numbers
                val page = index.page(service, section.id, 0, ServiceRows.ROW_LIMIT).titles
                val shown = if (numbered) page.take(ServiceRows.NUMBERED_LIMIT) else page
                val count = counts[section.id] ?: page.size
                Row(section.id, shown.map(RailCard::of), count > shown.size, numbered, count)
            }
        }
    }

    companion object {
        /**
         * The last read of each service while the app process lives: twelve at most, each a few
         * hundred titles of rail cards. Gone with the process, like the entrances.
         */
        private val kept: MutableMap<ServiceId, Kept> = Collections.synchronizedMap(EnumMap(ServiceId::class.java))

        /**
         * Reads a service's page before it is opened and keeps it under `stamp`, as a load does,
         * so the page shows it in its first frame (`restore`). The wall calls it for the tile
         * focus rests on. From the index only, like every read here: no provider request.
         */
        suspend fun warm(index: StreamingQueries, service: ServiceId, stamp: Any, numbers: Boolean) {
            if (kept.get(service)?.stamp == stamp) return
            val read = withContext(Dispatchers.IO) {
                val reading = Reading(index, service, numbers)
                reading.open()
                reading.rows(Int.MAX_VALUE)
                reading.read()
            }
            if (read.phase != ServicePhase.LOADING) kept.put(service, Kept(stamp, read))
        }
    }

    /**
     * Reads everything from part B's queries; no provider request. Keeps focus by card key.
     * `stamp` names everything the read depends on outside the index's own answers (`serviceStamp`);
     * the read is kept under it for the next time the service opens.
     *
     * The first load of a page goes on screen in two steps: the featured title and the first rows
     * as soon as they are read, then all of it. A page is a query a section, a dozen or more, and
     * until the last had answered the page showed only its wordmark, though the opening screen
     * holds the featured title and a rail or two. A reload shows nothing until it is whole: its
     * first rows alone would take the rails below from under the focus.
     */
    suspend fun load(index: StreamingQueries, stamp: Any) {
        val reading = Reading(index, service, numberAllowed)
        val first = !loaded
        withContext(Dispatchers.IO) {
            reading.open()
            if (first) reading.rows(FIRST_ROWS)
        }
        if (first && !reading.done) apply(reading.read())
        val read = withContext(Dispatchers.IO) {
            reading.rows(Int.MAX_VALUE)
            reading.read()
        }
        if (read.phase != ServicePhase.LOADING) kept.put(service, Kept(stamp, read))
        apply(read)
    }

    /**
     * Shows at once what the service showed when it was last open, or what the wall read ahead,
     * when nothing it depends on has changed since (same `stamp`). Without it a service showed
     * only its wordmark until its first load came back. A lock, an unlock or any other write gives
     * a new stamp, so a kept read never shows a title the rules hide now. True when it showed one.
     */
    fun restore(stamp: Any): Boolean {
        val keep = kept.get(service) ?: return false
        if (keep.stamp != stamp) return false
        apply(keep.read)
        return true
    }

    /**
     * Asks again whether more titles may still arrive, the one part of a read that can change
     * under an equal stamp: a sync or a background pass starts and ends without a store write or
     * a new generation. One query: its counts are in the index's memory, and it opens the index's
     * files only for titles hidden one by one (or locked one by one in Hide mode).
     */
    suspend fun refreshPartial(index: StreamingQueries) {
        val pending = withContext(Dispatchers.IO) { index.rails(service).pending }
        partial = pending && phase != ServicePhase.EMPTY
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
