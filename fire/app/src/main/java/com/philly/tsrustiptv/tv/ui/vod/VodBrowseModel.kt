// The state and the rules of the Movies / Series screen (the Roku channel's VodBrowseScreen.brs).
//
// Flow: sources with this kind -> `Catalog.groups` (which syncs a source that has no catalog yet;
// the spinner shows the sync's progress) -> the row of categories -> `VodViews.open` builds the
// category's view (filter, sort) off the main thread; the grid is lazy over the whole view. Marks
// (watched, resume, My List) are read from the Store when the groups arrive, after every change
// made here and when a detail page or the player returns.
//
// Focus requests (`focusGrid`, `focusCategory`, `focusEmpty`) are state the screen's items act
// on; a covered screen refuses focus, so a late answer never moves it.
//
// A screen that is left keeps what it showed while the app runs (`VodKept`): the next visit to the
// tab opens on that category, with its grid in the first frame, and reads again only what changed
// since (`restore`, `start`).
package com.philly.tsrustiptv.tv.ui.vod

import android.content.Context
import android.os.SystemClock
import androidx.annotation.DrawableRes
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.philly.tsrustiptv.core.ErrorCode
import com.philly.tsrustiptv.core.Group
import com.philly.tsrustiptv.core.Kind
import com.philly.tsrustiptv.core.Movie
import com.philly.tsrustiptv.core.Outcome
import com.philly.tsrustiptv.core.Series
import com.philly.tsrustiptv.core.Source
import com.philly.tsrustiptv.core.Store
import com.philly.tsrustiptv.core.Vod
import com.philly.tsrustiptv.core.VodCategory
import com.philly.tsrustiptv.core.VodCounts
import com.philly.tsrustiptv.core.VodMarks
import com.philly.tsrustiptv.core.VodOpen
import com.philly.tsrustiptv.core.VodTitle
import com.philly.tsrustiptv.core.VodView
import com.philly.tsrustiptv.core.VodViews
import com.philly.tsrustiptv.core.DecadeCount
import com.philly.tsrustiptv.core.ref
import com.philly.tsrustiptv.tv.App
import com.philly.tsrustiptv.tv.R
import com.philly.tsrustiptv.tv.ui.Navigator
import com.philly.tsrustiptv.tv.ui.Route
import com.philly.tsrustiptv.tv.ui.ToastKind
import com.philly.tsrustiptv.tv.ui.errorText
import com.philly.tsrustiptv.tv.ui.syncDoneText
import com.philly.tsrustiptv.tv.ui.syncStageText
import com.philly.tsrustiptv.tv.ui.widgets.MenuItem
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** What the grid's place shows instead of posters. `action` is what its button does ("" for none). */
class VodEmpty(@DrawableRes val icon: Int?, val title: String, val message: String, val actionLabel: String = "", val action: String = "")

/** Where focus is on the screen. */
enum class VodArea { None, Source, Categories, Grid, Empty }

/**
 * What a screen's content was read under, taken before the read: the Store's write stamp (marks,
 * settings, locks, sources), the catalog's generation, and `showable`: what the parental rules
 * decide by and how often the cache was cleared. While all of it stands, what was read is what
 * a new read would give; while `showable` stands, it may be shown while it is read again.
 */
private data class VodBasis(val store: Long, val sources: Int, val generation: Long, val showable: List<Any>)

/** The grid a screen showed when it was left, with what it was read under. */
private class VodKeptView(
    val basis: VodBasis,
    val sort: String,
    val hideWatched: Boolean,
    val groups: List<Group>,
    val categories: List<VodCategory>,
    val marks: VodMarks,
    val titles: List<VodTitle>,
    val decades: List<DecadeCount>,
    val gridIndex: Int,
    val gridFirst: Int,
    val inGrid: Boolean,
)

/**
 * What a Movies or Series screen was on when it was left: the source, the category and the
 * decade, and its grid when that had titles, [VodBrowseModel.KEPT_MAX] at most. One per kind,
 * for as long as the app runs.
 */
private class VodKept(val sourceId: String, val catId: String, val decade: Int, val view: VodKeptView?)

/** By kind. Read and written on the main thread only (the screen's composition and its disposal). */
private val kept = HashMap<String, VodKept>()

class VodBrowseModel(
    private val app: App,
    val kind: String,
    private val scope: CoroutineScope,
    private val nav: Navigator,
    private val context: Context,
) {
    companion object {
        /** The wall: seven posters a row, two rows a page (Rewind / Fast forward). */
        const val COLUMNS = 7
        const val ROWS = 2

        /**
         * The most titles of a grid kept for the tab's next visit: about 2 MB of titles at most
         * per kind, and mostly ones the cache's memory holds too. A larger grid (All of a
         * playlist) is read again.
         */
        const val KEPT_MAX = 5000

        /**
         * How long the posters of one view stay up while the next is read, in milliseconds: a
         * category the cache holds arrives well inside it, and the spinner is for the others.
         */
        private const val OLD_POSTERS_MS = 150L

        /** The cells a new view takes over from the one before ([gridSlots]): the rows in view and the next. */
        private const val SLOTS = COLUMNS * (ROWS + 1)
    }

    private val views = VodViews(app.cache, app.store, app.parental)

    /** The sources that have (or may have, before their first sync) titles of this kind. */
    var sources by mutableStateOf<List<Source>>(emptyList())
        private set
    var source by mutableStateOf<Source?>(null)
        private set
    var categories by mutableStateOf<List<VodCategory>>(emptyList())
        private set

    /** The category the grid shows. */
    var catIndex by mutableStateOf(-1)
        private set
    var sort by mutableStateOf("added")
        private set
    var hideWatched by mutableStateOf(false)
        private set
    var decade by mutableStateOf(0)
        private set
    var marks by mutableStateOf(VodMarks(emptySet(), emptyList(), emptyMap(), emptyList(), emptyList()))
        private set
    var titles by mutableStateOf<List<VodTitle>>(emptyList())
        private set

    /**
     * True once the current category's view has arrived. Until then the posters on screen, if any,
     * are those of the view before, and nothing the person presses may act on them.
     */
    var viewReady by mutableStateOf(false)
        private set

    /** The wait's text, "" when nothing is loading in the open. */
    var spinner by mutableStateOf("")
        private set
    var empty by mutableStateOf<VodEmpty?>(null)
        private set

    var area by mutableStateOf(VodArea.None)

    /** The poster that had focus last. */
    var gridIndex by mutableStateOf(0)

    /** The first poster in view, as the grid reports it: where a kept grid opens again. */
    var gridFirst = 0

    /**
     * The grid's key for its first titles as their view arrived, by id: the place each had. A new
     * view's first posters so take the cells of the ones before, which are filled again instead of
     * made. Any other title is keyed by its id, and none changes its key while the view stands, so
     * titles that come in above are still followed (`Vod.gridSlots`).
     */
    var gridSlots by mutableStateOf<Map<String, Int>>(emptyMap())
        private set

    /**
     * Set with the titles of a new view, and with ones that begin differently under a grid nobody
     * has moved in: the grid goes back to its first poster.
     */
    var gridToStart by mutableStateOf(false)

    /** Focus requests: the index to focus (the screen scrolls to it first), -1 for none. */
    var focusGrid by mutableStateOf(-1)
    var focusCategory by mutableStateOf(-1)
    var focusEmpty by mutableStateOf(false)

    private var groups: List<Group> = emptyList()

    /** What `groups` and the marks were read under: taken before the groups were read. */
    private var basis: VodBasis? = null

    /**
     * What the titles on screen were read under: `basis` as it was when their view was asked for.
     * It is the older of the two while a reload's view is still on its way, and the kept grid
     * goes by it, so a screen left in that moment reads again on the next visit.
     */
    private var titlesAt: VodBasis? = null

    /** True when [restore] put a kept grid on screen that nothing has changed under since. */
    private var keptCurrent = false

    /** The on-demand categories fetched since `groups` was read: their counts there still say "not yet". */
    private val fetched = HashSet<Int>()
    private var decades: List<DecadeCount> = emptyList()
    private var catId = ""
    private var wantSourceId = ""
    private var focusGridOnLoad = false
    private var userMoved = false
    private var lastKeyAt = 0L
    private var missingRetry = 0
    private var groupsJob: Job? = null
    private var viewJob: Job? = null
    private var catJob: Job? = null

    /** Runs while the posters of the view before may stay up; the spinner takes their place at its end. */
    private var waitJob: Job? = null

    val sourceName: String get() = nameOf(source)

    private fun nameOf(s: Source?): String = s?.name?.ifEmpty { s.type } ?: ""

    private fun text(id: Int, vararg args: Any): String = context.getString(id, *args)

    private fun basisOf(sourceId: String): VodBasis = VodBasis(
        app.store.changes.value.stamp, app.store.sourcesChanged.value, app.cache.generation(sourceId),
        listOf(
            app.parental.isEnabled(), app.parental.mode(), app.parental.autoLockAdult(), app.parental.unlocked.value,
            app.store.keys(Store.HIDDEN), app.store.keys(Store.LOCKS), app.catalog.cleared.value,
        ),
    )

    /**
     * Called while the screen is first composed, so its first frame has it: the source, category
     * and decade the tab was left on, and the grid it showed. The grid is shown only when the
     * parental rules decide by what they decided by then (a title hidden or locked since must not
     * show for a moment) and the cache was not cleared since (the tab then says that it syncs),
     * and [start] then reads again only if something else changed. Everything here is in memory.
     */
    fun restore() {
        sort = Vod.sortKey(app.store.str("vodSort"))
        hideWatched = app.store.bool("vodHideWatched")
        val k = kept[kind] ?: return
        val shown = shownSources()
        val s = shown.firstOrNull { it.id == k.sourceId } ?: run {
            // The source is gone, and what was kept of it goes too.
            kept.remove(kind)
            return
        }
        // Movies and Series share one choice of source: another one picked on the other tab since
        // is what `start` opens.
        val chosen = app.store.str("vodSource")
        if (chosen != s.id && shown.any { it.id == chosen }) return
        // Enough for the load in `start` to open on that category again.
        sources = shown
        source = s
        catId = k.catId
        decade = k.decade
        val view = k.view ?: return
        val now = basisOf(s.id)
        val index = Vod.categoryIndex(view.categories, k.catId)
        if (view.basis.showable != now.showable || view.sort != sort || view.hideWatched != hideWatched || index < 0) return
        groups = view.groups
        marks = view.marks
        categories = view.categories
        catIndex = index
        titles = view.titles
        gridSlots = Vod.gridSlots(titles, SLOTS)
        decades = view.decades
        viewReady = true
        gridIndex = view.gridIndex.coerceIn(0, titles.size - 1)
        gridFirst = view.gridFirst
        basis = view.basis
        titlesAt = view.basis
        keptCurrent = view.basis == now
        // Focus goes where it was; what is read again behind the grid does not move it.
        userMoved = true
        if (view.inGrid) focusGrid = gridIndex else focusCategory = index
    }

    /** Loads the screen, behind the kept grid when [restore] put one up. */
    fun start() {
        // The kept grid is on screen and nothing it was read from changed: there is nothing to read.
        if (keptCurrent) {
            val s = source ?: return
            val cat = categories.getOrNull(catIndex) ?: return
            viewJob = scope.launch { askAgain(s, cat) }
            return
        }
        loadSources(quiet = titles.isNotEmpty())
    }

    /** The screen is leaving: what it shows is kept for the tab's next visit. */
    fun leave() {
        val s = source
        val at = titlesAt
        if (s == null || catId.isEmpty()) {
            kept.remove(kind)
            return
        }
        val view = if (at != null && viewReady && titles.isNotEmpty() && titles.size <= KEPT_MAX) {
            VodKeptView(at, sort, hideWatched, groups, categories, marks, titles, decades, gridIndex, gridFirst, area == VodArea.Grid)
        } else {
            null
        }
        kept[kind] = VodKept(s.id, catId, decade, view)
    }

    /** A source was added, edited, deleted or synced. */
    fun onSourcesChanged() {
        views.reset()
        loadSources(quiet = true)
    }

    /** Any key pressed on the screen: after the first one, a view that arrives no longer takes focus. */
    fun onKey() {
        userMoved = true
        lastKeyAt = SystemClock.uptimeMillis()
    }

    // ---- sources and groups ----------------------------------------------------------------------

    private fun shownSources(): List<Source> = app.store.sources().filter { it.lastSync <= 0 || it.counts[kind] != 0 }

    /** Picks the source and loads its groups. `quiet` keeps what is on screen until the new groups arrive. */
    private fun loadSources(quiet: Boolean) {
        val all = app.store.sources()
        sources = shownSources()
        if (all.isEmpty()) return showNoSources(text(R.string.vod_no_sources_title), text(R.string.vod_no_sources_body))
        if (sources.isEmpty()) {
            return showNoSources(text(if (kind == Kind.SERIES) R.string.vod_no_kind_series else R.string.vod_no_kind_movie), text(R.string.vod_no_kind_body))
        }
        val current = source?.id ?: ""
        val pick = listOf(wantSourceId, current, app.store.str("vodSource"))
            .firstNotNullOfOrNull { id -> sources.firstOrNull { id.isNotEmpty() && it.id == id } } ?: sources[0]
        wantSourceId = ""
        val changed = current != pick.id
        source = pick
        if (changed) {
            catId = ""
            catIndex = -1
        }
        loadGroups(quiet && !changed)
    }

    private fun loadGroups(quiet: Boolean) {
        val s = source ?: return
        groupsJob?.cancel()
        val keep = quiet && categories.isNotEmpty()
        if (!keep) {
            viewJob?.cancel()
            waitJob?.cancel()
            categories = emptyList()
            catIndex = -1
            titles = emptyList()
            viewReady = false
            empty = null
            spinner = text(R.string.vod_loading_categories)
        }
        // Before anything is read: a change from here on makes the next visit read again.
        val readAt = basisOf(s.id)
        groupsJob = scope.launch {
            // A first sync can take a while: the spinner says what it is doing.
            val progress = launch {
                app.catalog.syncProgress.collect { p ->
                    if (keep || p == null || p.sourceId != s.id || !p.active) return@collect
                    val stage = syncStageText(context, p.stage)
                    spinner = if (p.total > 0) {
                        text(R.string.vod_syncing_count, nameOf(s), stage, Vod.thousands(p.done), Vod.thousands(p.total))
                    } else {
                        text(R.string.vod_syncing, nameOf(s), stage)
                    }
                }
            }
            val out = app.catalog.groups(s.id, kind)
            progress.cancel()
            // An empty answer is either a provider with no such groups or the Categories setting
            // hiding all of them: only the raw list tells them apart.
            val noneListed = out is Outcome.Ok && out.data.isEmpty() &&
                withContext(Dispatchers.IO) { app.cache.groups(s.id, kind) }.isNullOrEmpty()
            onGroups(s, out, keep, noneListed, readAt)
        }
    }

    private fun onGroups(s: Source, out: Outcome<List<Group>>, quiet: Boolean, noneListed: Boolean, readAt: VodBasis) {
        when (out) {
            is Outcome.Err -> {
                if (quiet || out.code == ErrorCode.CANCELLED) return
                spinner = ""
                showError(out, "retryGroups")
            }
            is Outcome.Ok -> {
                // The provider has no groups of this kind: say so and offer a refresh. Nothing
                // syncs by itself here, so a "sources changed" reload cannot loop. Groups that the
                // Categories setting hides fall through to the special categories, as before.
                if (noneListed) return showNoGroups(s)
                // -1: a group fetched on demand, not opened yet.
                groups = app.parental.filterGroups(out.data, s.id, kind).filter { it.count != 0 }
                basis = readAt
                fetched.clear()
                marks = Vod.marks(app.store, kind, s.id)
                val keepId = catId
                categories = buildCategories()
                var index = Vod.categoryIndex(categories, keepId)
                if (index < 0) index = defaultCategory()
                if (quiet && categories[index].id == keepId) {
                    setActive(index)
                    open(quiet = true)
                } else {
                    setActive(index)
                    // The column takes focus on its active category until the posters arrive
                    // (also when the error that had focus went away with the reload).
                    if (!userMoved || area == VodArea.Empty || area == VodArea.None) focusCategory = index
                    open(quiet = false)
                }
            }
        }
    }

    /**
     * The category to open first: the first one, except on a source whose groups are fetched on
     * demand with nothing to continue, where it is the first provider category.
     */
    private fun defaultCategory(): Int {
        if (Vod.isLazy(groups) && marks.continueRefs.isEmpty()) {
            val first = categories.indexOfFirst { it.groupIndex >= 0 }
            if (first >= 0) return first
        }
        return 0
    }

    /**
     * The column with its counts: Continue watching and My List follow the marks; a special
     * category shows how many titles it holds once opened without filters.
     */
    private fun buildCategories(): List<VodCategory> {
        val list = Vod.categories(kind, groups, VodCounts(Vod.totalCount(groups), marks.continueRefs.size, marks.myListRefs.size))
        if (!viewReady || !Vod.isSpecialCategory(catId) || hideWatched || decade != 0) return list
        return list.map { if (it.id == catId) it.copy(count = titles.size) else it }
    }

    // ---- categories ------------------------------------------------------------------------------

    /**
     * Browsing the column opens the category it rests on, after a short pause, so scrolling past
     * categories doesn't load each one. The pause is `Vod.categoryRest`: 100 ms for a category the
     * cache holds, 300 ms for one that needs a request to the provider or a read of the whole
     * catalog. It counts from the last key, not from the focus change, so a held key (a repeat
     * every 50 ms) opens nothing on the way, also when the main thread handles a repeat late.
     * Only a key press moves the column: focus that comes back by itself (after a dialog, a
     * reload) changes nothing.
     */
    fun onCategoryFocused(index: Int) {
        catJob?.cancel()
        if (index == catIndex || SystemClock.uptimeMillis() - lastKeyAt > 500) return
        val cat = categories.getOrNull(index) ?: return
        val rest = Vod.categoryRest(cat, fetched, views.holdsCatalog)
        catJob = scope.launch {
            while (true) {
                val left = lastKeyAt + rest - SystemClock.uptimeMillis()
                if (left <= 0) break
                delay(left)
            }
            if (index in categories.indices && index != catIndex) selectCategory(index)
        }
    }

    fun onCategorySelected(index: Int) {
        catJob?.cancel()
        if (index !in categories.indices) return
        if (index != catIndex) {
            focusGridOnLoad = true
            selectCategory(index)
        } else {
            enterGrid()
        }
    }

    /** Down from the categories: the posters, or the button of what stands in for them. */
    fun enterGrid() {
        if (viewReady && titles.isNotEmpty()) {
            focusGrid = gridIndex.coerceIn(0, titles.size - 1)
        } else if (empty?.action?.isNotEmpty() == true) {
            focusEmpty = true
        }
    }

    /** Up or Back from the posters. */
    fun enterCategories() {
        if (catIndex >= 0) focusCategory = catIndex
    }

    private fun selectCategory(index: Int) {
        setActive(index)
        open(quiet = false)
    }

    private fun setActive(index: Int) {
        catIndex = index
        catId = categories[index].id
    }

    // ---- the grid --------------------------------------------------------------------------------

    /**
     * Builds the current category's view. `quiet` keeps the old posters on screen until it
     * arrives, and the poster that had focus keeps it (marks refresh, reload), while a grid nobody
     * has moved in stays at its start. Otherwise the view starts at its first poster: the old ones
     * stay up for [OLD_POSTERS_MS] at most, out of reach of every key, and give way to the new
     * ones or to the spinner.
     */
    private fun open(quiet: Boolean) {
        val s = source ?: return
        val cat = categories.getOrNull(catIndex) ?: return
        viewJob?.cancel()
        if (!quiet) {
            leaveGrid()
            viewReady = false
            empty = null
            if (spinner.isNotEmpty()) {
                // The wait is on screen already (a first load, a slow category): it goes on.
                spinner = text(R.string.vod_loading_titles)
            } else if (waitJob?.isActive != true) {
                // One that runs is left to run out, or posters could stay up for as long as the
                // person goes on stepping.
                waitJob = scope.launch {
                    delay(OLD_POSTERS_MS)
                    leaveGrid()
                    titles = emptyList()
                    spinner = text(R.string.vod_loading_titles)
                }
            }
        }
        val args = VodOpen(
            sourceId = s.id, kind = kind, category = cat.id, groupIndex = cat.groupIndex, groupName = cat.groupName, groups = groups,
            sort = sort, hideWatched = hideWatched, decade = decade, watched = marks.watched,
            order = when (cat.id) {
                "continue" -> marks.continueRefs
                "mylist" -> marks.myListRefs
                else -> emptyList()
            },
        )
        val at = basis
        viewJob = scope.launch {
            var items = args
            // A group fetched on demand: the Catalog fetches it first (from its cache when it
            // already has it), then the view is built. Not when the worker still holds it from
            // its last open (a sort or filter change, a marks refresh): nothing is read then.
            if (cat.lazy && !views.holds(s.id, kind, cat.groupIndex)) {
                // Read before the items are: the worker keeps them for the catalog they are of.
                val at = app.cache.generation(s.id)
                when (val got = app.catalog.items(s.id, kind, cat.groupIndex)) {
                    is Outcome.Err -> {
                        if (got.code == ErrorCode.CANCELLED) return@launch
                        endWait()
                        if (!viewReady) titles = emptyList()
                        return@launch showError(got, "retryOpen")
                    }
                    is Outcome.Ok -> {
                        fetched.add(cat.groupIndex)
                        items = args.copy(items = got.data, itemsAt = at)
                    }
                }
            }
            val out = views.open(items) { done, total ->
                if (!quiet && total > 0 && waitJob?.isActive != true) spinner = text(R.string.vod_loading_titles_percent, done * 100 / total)
            }
            onOpened(out, at)
            if (out is Outcome.Ok) askAgain(s, cat)
        }
    }

    /** The posters (or what stood in for them) go: focus waits on the category meanwhile. */
    private fun leaveGrid() {
        if (area == VodArea.Grid) focusGridOnLoad = true
        if (area == VodArea.Grid || area == VodArea.Empty) focusCategory = catIndex
    }

    /** What was waited for is here, or will not come. */
    private fun endWait() {
        waitJob?.cancel()
        spinner = ""
    }

    /**
     * The category on screen came from the cache. When it is old the provider is asked for it
     * again behind the posters, and only a list that changed takes their place, as a reload does.
     */
    private suspend fun askAgain(s: Source, cat: VodCategory) {
        if (!cat.lazy) return
        val count = app.behindTheScreen { app.catalog.itemsAgain(s.id, kind, cat.groupIndex) } ?: return
        groups = groups.map { if (it.index == cat.groupIndex) it.copy(count = count) else it }
        open(quiet = true)
    }

    private fun onOpened(out: Outcome<VodView>, at: VodBasis?) {
        endWait()
        when (out) {
            is Outcome.Err -> {
                if (out.code == ErrorCode.NOT_FOUND && missingRetry < 1) {
                    // The cached catalog is gone: ask the Catalog again, which syncs.
                    missingRetry++
                    return loadGroups(quiet = false)
                }
                titles = emptyList()
                showError(out, "retryOpen")
            }
            is Outcome.Ok -> {
                missingRetry = 0
                val hadFocus = area == VodArea.Grid
                val next = out.data.items
                // The posters still up, if any, are another view's: this one starts at its first.
                val fresh = !viewReady
                if (fresh) {
                    gridIndex = 0
                    gridFirst = 0
                    gridSlots = Vod.gridSlots(next, SLOTS)
                }
                // The grid follows the poster it starts with when newer ones come in above it.
                val atStart = fresh || (!hadFocus && gridIndex == 0 && gridFirst == 0)
                gridToStart = fresh || (atStart && next.firstOrNull()?.item?.id != titles.firstOrNull()?.item?.id)
                val place = if (atStart) 0 else Vod.gridPlace(titles, next, gridIndex)
                titles = next
                titlesAt = at
                decades = out.data.decades
                viewReady = true
                categories = buildCategories()
                if (titles.isEmpty()) {
                    showEmptyCategory()
                } else {
                    empty = null
                    gridIndex = place
                    if (focusGridOnLoad || !userMoved || hadFocus) {
                        focusGrid = gridIndex
                        // Not both: a view that arrives before the category took the focus would
                        // leave it to chance which of the two takes it last.
                        focusCategory = -1
                    }
                }
                focusGridOnLoad = false
            }
        }
    }

    /** Opens a poster (or, for a movie with Play, plays it), asking for the PIN first when it is locked. */
    fun openTitle(index: Int, action: String) {
        if (!viewReady) return
        val s = source ?: return
        val title = titles.getOrNull(index) ?: return
        if (app.parental.needsPin(ref(s.id, kind, title.item.id), title.groupName)) {
            askPin(nav, context, title.item.name) { act(s, title, action) }
        } else {
            act(s, title, action)
        }
    }

    private fun act(s: Source, title: VodTitle, action: String) {
        when (val item = title.item) {
            is Movie -> if (action == "play") {
                // Play on a poster plays from where the movie was left.
                val resumeAt = Vod.resumeOf(marks.positions, marks.watched, ref(s.id, Kind.MOVIE, item.id))
                nav.play(Vod.movieRequest(s.id, item, null, resumeAt).toRequest(title.groupName))
            } else {
                nav.push(Route.MovieDetail(s.id, item, title.groupName, unlocked = true))
            }
            is Series -> nav.push(Route.SeriesDetail(s.id, item, title.groupName, unlocked = true))
            else -> {}
        }
    }

    /**
     * Marks changed (here, on a detail page or in the player): ticks and bars follow, and the
     * view reloads when the marks decide what it holds.
     */
    fun refreshMarks() {
        val s = source ?: return
        if (catIndex < 0) return
        marks = Vod.marks(app.store, kind, s.id)
        categories = buildCategories()
        if (catId == "continue" || catId == "mylist" || hideWatched) open(quiet = true)
    }

    // ---- empty, error ----------------------------------------------------------------------------

    private fun showEmpty(info: VodEmpty) {
        val fromGrid = area == VodArea.Grid
        empty = info
        if (fromGrid || categories.isEmpty()) {
            if (info.action.isNotEmpty()) focusEmpty = true else enterCategories()
        }
    }

    private fun showError(error: Outcome.Err, action: String) {
        val title = text(if (kind == Kind.SERIES) R.string.vod_load_failed_series else R.string.vod_load_failed_movie)
        val info = VodEmpty(R.drawable.ic_alert, title, errorText(context, error), text(R.string.common_retry), action)
        val fromCategories = area == VodArea.Categories && categories.isNotEmpty()
        showEmpty(info)
        if (!fromCategories) focusEmpty = true
    }

    private fun showEmptyCategory() {
        val icon = if (kind == Kind.SERIES) R.drawable.ic_series else R.drawable.ic_movies
        if (hideWatched || decade > 0) {
            return showEmpty(VodEmpty(icon, text(R.string.vod_empty_filtered), text(R.string.vod_empty_filtered_body), text(R.string.vod_clear_filters), "clear"))
        }
        showEmpty(
            when (catId) {
                "continue" -> VodEmpty(R.drawable.ic_play, text(R.string.vod_empty_continue), text(R.string.vod_empty_continue_body))
                "mylist" -> VodEmpty(R.drawable.ic_library, text(R.string.vod_empty_mylist), text(R.string.vod_empty_mylist_body))
                "recent" -> VodEmpty(icon, text(R.string.vod_empty_recent), text(R.string.vod_empty_recent_body))
                else -> VodEmpty(icon, text(R.string.vod_empty_group), text(R.string.vod_empty_group_body))
            },
        )
    }

    private fun showNoSources(title: String, message: String) {
        groupsJob?.cancel()
        viewJob?.cancel()
        endWait()
        source = null
        categories = emptyList()
        catIndex = -1
        catId = ""
        titles = emptyList()
        viewReady = false
        empty = VodEmpty(if (kind == Kind.SERIES) R.drawable.ic_series else R.drawable.ic_movies, title, message, text(R.string.vod_open_sources), "sources")
        focusEmpty = true
    }

    /** The source's last sync listed no groups of this kind. */
    private fun showNoGroups(s: Source) {
        viewJob?.cancel()
        endWait()
        groups = emptyList()
        categories = emptyList()
        catIndex = -1
        catId = ""
        titles = emptyList()
        viewReady = false
        val icon = if (kind == Kind.SERIES) R.drawable.ic_series else R.drawable.ic_movies
        val title = text(if (kind == Kind.SERIES) R.string.vod_no_groups_series else R.string.vod_no_groups_movie, nameOf(s))
        showEmpty(VodEmpty(icon, title, text(R.string.vod_no_groups_body), text(R.string.vod_refresh_short), "refresh"))
    }

    /** Syncs the source again; the screen reloads on the "sources changed" signal that follows. */
    private fun refresh(s: Source) {
        nav.toast(text(R.string.vod_refreshing, nameOf(s)))
        // On the app's scope: the sync goes on when this screen is left.
        app.scope.launch {
            when (val out = app.catalog.refresh(s.id)) {
                is Outcome.Ok -> nav.toast(syncDoneText(app, s.copy(name = nameOf(s)), refresh = true), ToastKind.Success)
                // Stopped by Clear cache or Reset, or the source deleted meanwhile: not a failure.
                is Outcome.Err -> if (out.code != ErrorCode.CANCELLED && app.store.source(s.id) != null) {
                    nav.toast(text(R.string.sync_failed, nameOf(s)) + " " + errorText(context, out), ToastKind.Error)
                }
            }
        }
    }

    fun onEmptyAction() {
        when (empty?.action) {
            "sources" -> nav.go("sources")
            "refresh" -> source?.let { refresh(it) }
            "retryGroups" -> loadGroups(quiet = false)
            "retryOpen" -> {
                focusGridOnLoad = true
                open(quiet = false)
            }
            "clear" -> {
                decade = 0
                if (hideWatched) {
                    hideWatched = false
                    app.store.setSetting("vodHideWatched", false)
                }
                focusGridOnLoad = true
                open(quiet = false)
            }
        }
    }

    // ---- options ---------------------------------------------------------------------------------

    /** The Menu key: My List and watched for the focused poster, sort, years, Hide watched, source, refresh. */
    fun showOptions() {
        val s = source ?: return
        val fromGrid = area == VodArea.Grid
        val items = ArrayList<MenuItem>()
        var menuTitle = text(R.string.vod_options)
        val index = gridIndex
        val title = if (fromGrid && viewReady) titles.getOrNull(index) else null
        if (title != null) {
            val r = ref(s.id, kind, title.item.id)
            menuTitle = title.item.name
            items.add(MenuItem("mylist", text(if (app.store.inMyList(r)) R.string.vod_remove_my_list else R.string.vod_add_my_list)))
            items.add(MenuItem("watched", text(if (r in marks.watched) R.string.vod_mark_unwatched else R.string.vod_mark_watched)))
        }
        items.add(MenuItem("sort", text(R.string.vod_sort_label, sortName(context, sort))))
        items.add(MenuItem("decade", text(R.string.vod_years, decadeLabel(context, decade))))
        items.add(MenuItem("hideWatched", text(if (hideWatched) R.string.vod_hide_watched_on else R.string.vod_hide_watched_off)))
        if (sources.size > 1) items.add(MenuItem("source", text(R.string.vod_source_label, nameOf(s))))
        items.add(MenuItem("refresh", text(R.string.vod_refresh, nameOf(s))))
        nav.menu(menuTitle, items) { id -> onOption(id, s, title, index, fromGrid) }
    }

    /** The source picker (the button over the column, and the options menu). */
    fun showSourceMenu() {
        val current = source?.id
        nav.menu(text(R.string.vod_source_title), sources.map { MenuItem("source:" + it.id, nameOf(it), checked = it.id == current) }) { id ->
            val sid = id.removePrefix("source:")
            if (sid != source?.id) {
                app.store.setSetting("vodSource", sid)
                wantSourceId = sid
                decade = 0
                loadSources(quiet = false)
            }
        }
    }

    private fun onOption(id: String, s: Source, title: VodTitle?, index: Int, fromGrid: Boolean) {
        when (id) {
            "mylist", "watched" -> {
                // The poster the menu was opened on, if it is still there.
                if (title == null || titles.getOrNull(index)?.item?.id != title.item.id) return
                val r = ref(s.id, kind, title.item.id)
                if (id == "mylist") {
                    toastMyList(nav, context, app.store.toggleMyList(r, title.item.name))
                } else {
                    val on = r !in marks.watched
                    app.store.setWatched(r, on)
                    toastWatched(nav, context, on)
                }
                refreshMarks()
            }
            "sort" -> nav.menu(text(R.string.vod_sort_title), Vod.sortKeys.map { MenuItem(it, sortName(context, it), checked = it == sort) }) { key ->
                sort = Vod.sortKey(key)
                app.store.setSetting("vodSort", sort)
                reopen(fromGrid)
            }
            "decade" -> {
                val choices = listOf(MenuItem("0", decadeLabel(context, 0), checked = decade == 0)) +
                    decades.map { MenuItem(it.decade.toString(), text(R.string.vod_decade_count, it.decade, Vod.thousands(it.count)), checked = it.decade == decade) }
                nav.menu(text(R.string.vod_years_title), choices) { chosen ->
                    decade = chosen.toIntOrNull() ?: 0
                    reopen(fromGrid)
                }
            }
            "hideWatched" -> {
                hideWatched = !hideWatched
                app.store.setSetting("vodHideWatched", hideWatched)
                reopen(fromGrid)
            }
            "source" -> showSourceMenu()
            "refresh" -> refresh(s)
        }
    }

    /** Reopens the view after a sort or filter change; focus goes back to the grid when it was there. */
    private fun reopen(fromGrid: Boolean) {
        if (fromGrid) focusGridOnLoad = true
        open(quiet = false)
    }
}
