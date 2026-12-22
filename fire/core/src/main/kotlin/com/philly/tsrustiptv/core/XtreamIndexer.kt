// The background index of on-demand (Xtream) catalogs (providers area), a port of the catw_bg*
// part of roku/app/components/tasks/CatalogTask.brs. An Xtream sync fetches category lists only,
// so search knows nothing of a category nobody opened. This fetches the rest. First, unlike the
// Roku, the whole live list, the whole series list and then the whole movie list, each in one
// request (`Catalog.indexWhole`), sorted into every category not fetched yet: a large account
// has hundreds of categories of each, and movies had no index at all. Then one category at a
// time through `Catalog.items` (so each fetch waits its turn in the provider queue): the series
// and then the live channels of the shown categories their whole list left out, which is few or
// none. A list sorted in once is asked for again a day later (`LIST_AGE_MS`), or at once after the
// person's own Refresh, and only the categories whose titles changed are written: that is how new
// movies, shows and channels of an account that is set up arrive. When every live group is in, the source gets its real channel count. The relay's source
// skips the whole lists: the relay searches it (its live channels still come one category at a
// time). Streaming still needs that source's service categories on disk, so after its
// series pass a matched plan fetches the movie categories that name a streaming service (and the
// service series categories the series pass hid), one at a time after 5 s idle, at most
// MATCHED_MAX per Categories language, once: every fetch gives way to any other provider call,
// and a category that keeps giving way waits longer each time. A round of either pass that could
// not finish gives up until the source's next sync, so one category that keeps failing never
// holds back what comes after it.
//
// The app (App.kt) runs one for its lifetime on an IO thread and passes `idleFor`: the time since
// a stream last played, the player was last open or the app was last in the background. A fetch
// starts only once that is past the plan's `idleMs` (3 s for the whole lists and series, 20 s for
// a live category or the daily round of the lists). Without `idleFor`, a fetch runs every `idleMs`. `run` and `step` belong to
// that one thread; `current`, `active` and `revision` may be read from any thread.
//
// With a relay, Search asks the relay for the relay source (Catalog.search). `run` tells the relay
// to start its index when it starts, raises `revision` once a relay that was still building has it
// ready, and fetches the categories `fetchLater` names (a title Search found through the relay in
// a category nobody opened) after 5 s idle, so My List and Continue watching can find the title.
package com.philly.tsrustiptv.core

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import kotlin.math.abs

class XtreamIndexer(
    private val catalog: Catalog,
    private val store: Store,
    private val cache: Cache,
    /** Milliseconds since the last foreground catalog request, when something can tell. */
    private val idleFor: (() -> Long)? = null,
    private val clock: () -> Long = System::currentTimeMillis,
    /** How often `run` looks for work. */
    private val tickMs: Long = 1000,
) {
    /**
     * What is being indexed: one kind of one source, group by group in `order`; a matched plan
     * walks `matchedOrder` instead, across both kinds.
     */
    internal class Plan(val sourceId: String, val kind: String, val idleMs: Long, val whole: Boolean = false, val matched: Boolean = false) {
        /** For a matched plan: (kind, group index) in fetch order. */
        var matchedOrder: List<Pair<String, Int>>? = null
        var order: List<Int>? = null
        var next = 0
        var fails = 0
        var waitUntil = 0L
        var incomplete = false
        var downloaded = 0

        /** Give-ways of a whole list, or in a row of the matched category at [gaveWayAt] (an index into the order). */
        var gaveWay = 0
        var gaveWayAt = -1
    }

    /** Written by the indexing thread only; volatile so `active` reads right on the main thread. */
    @Volatile internal var current: Plan? = null
        private set
    private var language = ""

    @Volatile private var replan = false

    /**
     * "sourceId|kind" of whole-list passes that failed three times or were refused; not tried again
     * for a day in this run ([gaveUp]).
     * Thread-safe because [willFill] reads it from the Streaming index's thread.
     */
    private val wholeFailed: MutableSet<String> = java.util.concurrent.ConcurrentHashMap.newKeySet()

    /** Sources with categories written again in this round of their lists: the screens hear of it once, at its end. */
    private val changed = HashSet<String>()

    /**
     * Sources whose plan stopped on AUTH or EXPIRED, until their next sync ends; any thread may
     * read. Nothing in the background asks them anything meanwhile: another try would only be
     * refused again, and a panel that refuses may count each try against the account.
     */
    private val stopped: MutableSet<String> = java.util.concurrent.ConcurrentHashMap.newKeySet()

    /**
     * "sourceId|language" of matched rounds that ended with a category skipped after three
     * failures, until that source's next sync ends; any thread may read. Without it a category
     * that keeps failing would be asked again at every replan, and the source's live pass, which
     * comes after, would never start.
     */
    private val matchedGaveUp: MutableSet<String> = java.util.concurrent.ConcurrentHashMap.newKeySet()

    /**
     * "sourceId|language" of series rounds that ended with a category skipped after three
     * failures, until that source's next sync ends; any thread may read. While an entry is there
     * Streaming stops showing the source's categories as loading, and on the relay's source the
     * service categories and live follow instead of waiting behind a category that keeps failing.
     */
    private val seriesGaveUp: MutableSet<String> = java.util.concurrent.ConcurrentHashMap.newKeySet()
    private val revisionFlow = MutableStateFlow(0)

    /** Categories to fetch when idle, as (sourceId, kind, category id); any thread may add. */
    private val later = java.util.concurrent.ConcurrentLinkedQueue<Triple<String, String, String>>()

    /** Fetches that category of an on-demand source once the app has been idle a few seconds. */
    fun fetchLater(sourceId: String, kind: String, groupId: String) {
        val job = Triple(sourceId, kind, groupId)
        if (groupId.isNotEmpty() && later.size < 20 && job !in later) later.add(job)
    }

    /**
     * Goes up when series newly indexed can be found: after the first category, then every tenth,
     * and when a pass ends. A search waiting on screen runs again on it. A StateFlow, so any
     * thread may read or collect it.
     */
    val revision: StateFlow<Int> = revisionFlow

    /** True while there is something left to index. */
    val active: Boolean get() = current != null

    /**
     * True while a background pass may still fill this source's categories. Any thread: it reads the
     * Store, meta.json, `stopped`, `wholeFailed`, `seriesGaveUp` and `matchedGaveUp`, never the
     * indexer's `language` or `current`.
     * Streaming shows a source's unfetched categories as loading while this holds, and as "no
     * titles" once it does not.
     */
    fun willFill(sourceId: String): Boolean {
        val source = store.source(sourceId) ?: return false
        val meta = lazyMeta(source) ?: return false
        if (sourceId in stopped) return false
        val lang = store.str("groupLanguage")
        val relay = catalog.relaySearches(sourceId)
        // Streaming lists movies and series: the live list still to come fills none of its categories.
        if (!relay && WHOLE_KINDS.any { it != Kind.LIVE && it !in meta.wholeIndexed.orEmpty() && !gaveUp(sourceId, meta, it) }) return true
        if (meta.seriesIndexed.orEmpty() != lang && "$sourceId|$lang" !in seriesGaveUp) return true
        return relay && meta.matchedIndexed.orEmpty() != lang && "$sourceId|$lang" !in matchedGaveUp
    }

    /** True for a day after a kind's whole list was gone through or given up, unless a Refresh asked for it since. */
    private fun recent(meta: Meta, kind: String): Boolean = abs(clock() - (meta.wholeAt?.get(kind) ?: 0)) <= LIST_AGE_MS

    /** True while a whole list that was never sorted in is left alone. */
    private fun gaveUp(sourceId: String, meta: Meta, kind: String): Boolean = "$sourceId|$kind" in wholeFailed && recent(meta, kind)

    /** The kinds whose whole list is to be asked for, those never sorted in first. */
    private fun wanted(sourceId: String, meta: Meta): List<String> {
        val (sorted, never) = WHOLE_KINDS.partition { it in meta.wholeIndexed.orEmpty() }
        return never.filter { !gaveUp(sourceId, meta, it) } + sorted.filter { !recent(meta, it) }
    }

    /** True when some source's list has come due while nothing was planned. */
    private fun anyDue(): Boolean = store.sources().any { s ->
        s.id !in stopped && !catalog.relaySearches(s.id) && lazyMeta(s)?.let { wanted(s.id, it).isNotEmpty() } == true
    }

    /**
     * Picks what to index next: the first on-demand source with a whole list (live, series, then
     * movies) not sorted in yet or due again, or whose series aren't indexed in the current Categories
     * language, or (the relay's source only) whose streaming service categories aren't, or whose
     * live channels aren't. Series and service categories come before live. A source the
     * provider refused is left out until its next sync, and so are the service categories of a
     * round that could not finish, and the relay source's series after such a round.
     */
    fun plan(skip: String = "") {
        language = store.str("groupLanguage")
        // Set once at the end, so a reader on another thread never sees a plan half made.
        var next: Plan? = null
        for (s in store.sources()) {
            if (s.id == skip || s.id in stopped) continue
            val meta = lazyMeta(s) ?: continue
            val relay = catalog.relaySearches(s.id)
            val whole = if (relay) null else wanted(s.id, meta).firstOrNull()
            if (whole == null) listsDone(s, meta)
            // The daily round leaves a start its first moments; what the person asked for does not wait.
            val daily = whole != null && whole in meta.wholeIndexed.orEmpty() && meta.wholeAt?.get(whole) != 0L
            // Another source's incomplete series round is tried again at the next replan, as it
            // was before Streaming; the relay source's waits for its sync, so its service
            // categories are not held back.
            val needSeries = meta.seriesIndexed.orEmpty() != language && !(relay && "${s.id}|$language" in seriesGaveUp)
            // Other sources' whole-list passes already cover every category.
            val needMatched = relay && meta.matchedIndexed.orEmpty() != language && "${s.id}|$language" !in matchedGaveUp
            next = when {
                whole != null -> Plan(s.id, whole, if (daily) 20000 else 3000, whole = true)
                needSeries -> Plan(s.id, Kind.SERIES, 3000)
                needMatched -> Plan(s.id, Kind.MOVIE, 5000, matched = true)
                meta.liveIndexed != true -> Plan(s.id, Kind.LIVE, 20000)
                else -> null
            }
            if (next != null) break
        }
        current = next
    }

    /**
     * No whole list of the source is left to ask for: the source takes the counts and the time its
     * titles are from, and the screens load their lists again if categories changed.
     */
    private fun listsDone(source: Source, meta: Meta) {
        val at = WHOLE_KINDS.minOf { if (it in meta.wholeUnsure.orEmpty() || it !in meta.wholeIndexed.orEmpty()) 0 else meta.wholeAt?.get(it) ?: 0 } / 1000
        val news = changed.remove(source.id)
        if (!news && (at == 0L || at == source.titlesAt)) return
        store.updateSource(source.id, quiet = !news) { it.copy(titlesAt = if (at > 0) at else it.titlesAt, counts = if (news) meta.counts else it.counts) }
        revisionFlow.value++
    }

    /** The meta of a source whose catalog holds groups fetched on demand, else null. */
    private fun lazyMeta(source: Source): Meta? =
        if (source.type == "xtream") cache.meta(source.id)?.takeIf { it.lazy == true } else null

    private fun groupShown(name: String): Boolean = language == "all" || isEnglishGroup(name)

    /**
     * The groups to fetch, in order: those the Categories setting shows, the general English
     * series catalog ahead of smaller service-specific groups.
     */
    internal fun order(groups: List<Group>, kind: String): List<Int> {
        val out = ArrayList<Int>()
        for ((i, g) in groups.withIndex()) {
            if (!groupShown(g.name)) continue
            if (kind == Kind.SERIES && g.name.trim().uppercase() == "ENGLISH SERIES" && g.is4k != true) out.add(0, i) else out.add(i)
        }
        return out
    }

    /**
     * The relay source's categories that feed a streaming service, as (kind, group index) in fetch
     * order: the movie groups Streaming shows under the Categories setting, then the series groups
     * Streaming shows but the series pass left out (its English rule hides `VIAPLAY SERIES`). Cut
     * to [MATCHED_MAX] before cached groups are skipped, so a round never asks for more.
     */
    internal fun matchedOrder(sourceId: String): List<Pair<String, Int>> {
        val out = ArrayList<Pair<String, Int>>()
        cache.groups(sourceId, Kind.MOVIE)?.let { groups ->
            for (m in StreamingGroups.matched(groups, Kind.MOVIE)) {
                if (StreamingGroups.shown(m.match.lang, language)) out.add(Kind.MOVIE to m.group.index)
            }
        }
        cache.groups(sourceId, Kind.SERIES)?.let { groups ->
            for (m in StreamingGroups.matched(groups, Kind.SERIES)) {
                if (StreamingGroups.shown(m.match.lang, language) && !groupShown(m.group.name)) out.add(Kind.SERIES to m.group.index)
            }
        }
        return out.take(MATCHED_MAX)
    }

    /**
     * Runs until cancelled: one group at a time while the catalog is idle, planning again when a
     * sync ends or the Categories setting changes.
     */
    suspend fun run(): Unit = coroutineScope {
        launch {
            catalog.syncProgress.collect {
                if (it != null && !it.active) {
                    // A finished sync may carry new credentials: the source gets another try,
                    // and its series and service categories one more round.
                    stopped.remove(it.sourceId)
                    seriesGaveUp.removeIf { key -> key.startsWith("${it.sourceId}|") }
                    matchedGaveUp.removeIf { key -> key.startsWith("${it.sourceId}|") }
                    replan = true
                }
            }
        }
        plan()
        catalog.relayIndexReady()
        var lastStep = clock()
        var relayCheckAt = 0L
        var dueCheckAt = 0L
        while (isActive) {
            delay(tickMs)
            if (catalog.relayBuilding && clock() >= relayCheckAt) {
                relayCheckAt = clock() + 3000
                if (catalog.relayIndexReady()) revisionFlow.value++
            }
            if (replan || language != store.str("groupLanguage")) {
                // Category indexes may have moved, even during a pass.
                replan = false
                plan()
            }
            // The app may stay open for days: what comes due meanwhile is looked for every minute.
            if (current == null && clock() >= dueCheckAt) {
                dueCheckAt = clock() + 60_000
                if (anyDue()) plan()
            }
            if (later.isNotEmpty() && catalog.syncProgress.value?.active != true && (idleFor?.invoke() ?: (clock() - lastStep)) >= 5000) {
                stepLater()
                lastStep = clock()
                continue
            }
            val bg = current ?: continue
            if (catalog.syncProgress.value?.active == true) continue
            if ((idleFor?.invoke() ?: (clock() - lastStep)) < bg.idleMs) continue
            step()
            lastStep = clock()
        }
    }

    /** Fetches the plan's next group, or closes the plan when none is left. */
    suspend fun step() {
        val bg = current ?: return
        if (bg.waitUntil > 0 && clock() < bg.waitUntil) return
        bg.waitUntil = 0
        val source = store.source(bg.sourceId)
        if (source == null || lazyMeta(source) == null) return plan(bg.sourceId)
        if (language != store.str("groupLanguage")) return plan()
        if (bg.whole) return stepWhole(bg, source)
        if (bg.matched) return stepMatched(bg, source)
        val order = bg.order ?: order(cache.groups(source.id, bg.kind) ?: return plan(source.id), bg.kind).also { bg.order = it }
        while (bg.next < order.size && cache.hasItems(source.id, bg.kind, order[bg.next])) bg.next++
        if (bg.next >= order.size) {
            if (bg.kind == Kind.SERIES) {
                if (bg.incomplete) {
                    // Left unrecorded, so a later round asks the failed categories again. Until
                    // the source's next sync Streaming stops waiting for them, and the relay
                    // source moves on to its service categories and live. Any other source is
                    // skipped until the next replan, as before.
                    seriesGaveUp.add("${source.id}|$language")
                    plan(if (catalog.relaySearches(source.id)) "" else source.id)
                } else {
                    val done = cache.updateMeta(source.id) { it.copy(seriesIndexed = language) }
                    plan(if (done) "" else source.id)
                }
                revisionFlow.value++
            } else {
                finishLive(source)
            }
            return
        }
        when (val out = catalog.items(source.id, bg.kind, order[bg.next])) {
            is Outcome.Ok -> {
                if (bg.kind == Kind.SERIES) {
                    // Refresh a waiting search after the first download, then in batches.
                    bg.downloaded++
                    if (bg.downloaded == 1 || bg.downloaded % 10 == 0) revisionFlow.value++
                }
                bg.next++
                bg.fails = 0
            }
            is Outcome.Err -> {
                if (out.code == ErrorCode.AUTH || out.code == ErrorCode.EXPIRED) {
                    stop(source)
                    return
                }
                // Network trouble: wait, try the group again, and skip it after three failures.
                bg.fails++
                if (bg.fails >= 3) {
                    bg.incomplete = true
                    bg.next++
                    bg.fails = 0
                }
                bg.waitUntil = clock() + 30000
            }
        }
    }

    /**
     * Sorts the plan's whole list into the categories. The pass stops when a stream starts, the
     * player opens or the app goes away, and the Catalog stops it when a browsing request needs
     * the provider; either way it is taken up 30 s later where it stood: a list that had come in
     * whole is not asked for again, and the categories written stay written.
     */
    private suspend fun stepWhole(bg: Plan, source: Source) {
        // A device starts with a wrong clock and sets it from the network: what looked due may not be.
        if (cache.meta(source.id)?.let { bg.kind in wanted(source.id, it) } == false) return plan()
        val out = coroutineScope {
            val job = async { catalog.indexWhole(source.id, bg.kind) }
            while (withTimeoutOrNull(tickMs) { job.join() } == null) {
                if ((idleFor?.invoke() ?: Long.MAX_VALUE) < bg.idleMs) job.cancel()
            }
            try {
                job.await()
            } catch (e: CancellationException) {
                ensureActive()
                err(ErrorCode.CANCELLED, "gave way")
            }
        }
        when {
            out is Outcome.Ok -> {
                val before = cache.meta(source.id)
                if (out.data > 0 && (before?.wholeAt?.containsKey(bg.kind) == true || bg.kind in before?.wholeIndexed.orEmpty())) changed.add(source.id)
                cache.updateMeta(source.id) { it.copy(wholeIndexed = (it.wholeIndexed.orEmpty() + bg.kind).distinct(), wholeAt = it.wholeAt.orEmpty() + (bg.kind to clock())) }
                revisionFlow.value++
                plan()
            }
            // Some panels refuse a list in one piece to an account they serve otherwise: that list
            // is given up. The account itself says whether it is refused.
            out is Outcome.Err && out.code == ErrorCode.AUTH -> {
                if (catalog.account(source.id).errOrNull()?.code == ErrorCode.AUTH) return stop(source)
                giveUp(source, bg.kind)
            }
            out is Outcome.Err && out.code == ErrorCode.EXPIRED -> stop(source)
            // The first time it is mostly one short call (Sources asks for the account after a Refresh).
            out is Outcome.Err && out.code == ErrorCode.CANCELLED -> bg.waitUntil = clock() + if (bg.gaveWay++ == 0) 5000 else 30000
            else -> {
                // Skipped after three failures: the categories still come one by one.
                bg.fails++
                if (bg.fails >= 3) giveUp(source, bg.kind) else bg.waitUntil = clock() + 30000
            }
        }
    }

    /**
     * Leaves a whole list alone for a day. One that was sorted in before is left alone across starts
     * too, so a list that breaks off is not downloaded three times at each of them.
     */
    private fun giveUp(source: Source, kind: String) {
        wholeFailed.add("${source.id}|$kind")
        cache.updateMeta(source.id) { it.copy(wholeAt = it.wholeAt.orEmpty() + (kind to clock()), wholeUnsure = (it.wholeUnsure.orEmpty() + kind).distinct()) }
        plan()
    }

    /**
     * Fetches the matched plan's next category, or records the pass and moves on when none is
     * left. The fetch yields: any other provider call cancels it, and so does the app stopping
     * being idle (a stream loading, the player opening, the app leaving the front), checked every
     * tick. A fetch that gave way is no failure: the same category is asked again after 5 s,
     * then 30 s, then every 2 minutes while it keeps giving way.
     */
    private suspend fun stepMatched(bg: Plan, source: Source) {
        val order = bg.matchedOrder ?: matchedOrder(source.id).also { bg.matchedOrder = it }
        while (bg.next < order.size && cache.hasItems(source.id, order[bg.next].first, order[bg.next].second)) bg.next++
        if (bg.next >= order.size) {
            if (bg.incomplete) {
                // Left unrecorded, so the next sync allows one more round; until then the source
                // moves on to its live pass and Streaming stops waiting for these categories.
                matchedGaveUp.add("${source.id}|$language")
                revisionFlow.value++
                plan()
            } else {
                val done = cache.updateMeta(source.id) { it.copy(matchedIndexed = language) }
                revisionFlow.value++
                plan(if (done) "" else source.id)
            }
            return
        }
        val (kind, gi) = order[bg.next]
        val out = coroutineScope {
            val job = async { catalog.items(source.id, kind, gi, yields = true) }
            while (withTimeoutOrNull(tickMs) { job.join() } == null) {
                if ((idleFor?.invoke() ?: Long.MAX_VALUE) < bg.idleMs) job.cancel()
            }
            try {
                job.await()
            } catch (e: CancellationException) {
                ensureActive()
                err(ErrorCode.CANCELLED, "gave way")
            }
        }
        when {
            out is Outcome.Ok -> {
                bg.next++
                bg.fails = 0
                bg.downloaded++
                if (bg.downloaded == 1 || bg.downloaded % 5 == 0) revisionFlow.value++
            }
            out is Outcome.Err && (out.code == ErrorCode.AUTH || out.code == ErrorCode.EXPIRED) -> stop(source)
            out is Outcome.Err && out.code == ErrorCode.CANCELLED -> {
                // Each give-way is a request the provider started and lost. Browsing that keeps
                // interrupting one category must not repeat it every 5 s, so the wait grows. It
                // belongs to the category: one that comes in, is skipped or turns up cached
                // starts the next at the shortest wait.
                if (bg.gaveWayAt != bg.next) {
                    bg.gaveWayAt = bg.next
                    bg.gaveWay = 0
                }
                bg.waitUntil = clock() + GIVE_WAY_WAITS[minOf(bg.gaveWay, GIVE_WAY_WAITS.lastIndex)]
                bg.gaveWay++
            }
            else -> {
                // Network trouble: wait, try the category again, and skip it after three failures.
                bg.fails++
                if (bg.fails >= 3) {
                    bg.incomplete = true
                    bg.next++
                    bg.fails = 0
                }
                bg.waitUntil = clock() + 30000
            }
        }
    }

    /**
     * The provider refused the account: no more background requests for it until it syncs again.
     * The next source's passes start now rather than after some sync ends.
     */
    private fun stop(source: Source) {
        stopped.add(source.id)
        current = null
        plan()
    }

    /**
     * Fetches the next category `fetchLater` named, unless it is cached already or the provider
     * refused its source.
     */
    internal suspend fun stepLater() {
        val (sourceId, kind, groupId) = later.poll() ?: return
        if (sourceId in stopped) return
        val source = store.source(sourceId) ?: return
        if (lazyMeta(source) == null) return
        val gi = cache.groups(source.id, kind)?.indexOfFirst { it.id == groupId }?.takeIf { it >= 0 } ?: return
        if (cache.hasItems(source.id, kind, gi)) return
        catalog.items(source.id, kind, gi)
    }

    private companion object {
        /**
         * The kinds sorted in from one whole-list request, in order. Live comes first: its list
         * is the smallest, and it replaces a request per live category, twenty seconds apart.
         */
        val WHOLE_KINDS = listOf(Kind.LIVE, Kind.SERIES, Kind.MOVIE)

        /** How old a whole list grows before it is asked for again: a day, less the hours by which one evening starts earlier than the last. */
        const val LIST_AGE_MS = 20 * 3600 * 1000L

        /** Waits after give-ways in a row of one matched category; the last repeats. */
        val GIVE_WAY_WAITS = longArrayOf(5_000, 30_000, 120_000)
    }

    /** Every live group is fetched: records the live channel count and moves to the next source. */
    private fun finishLive(source: Source) {
        val total = (cache.groups(source.id, Kind.LIVE) ?: emptyList()).sumOf { it.count.coerceAtLeast(0) }
        cache.updateMeta(source.id) { it.copy(liveIndexed = true, counts = it.counts.with(Kind.LIVE, total)) }
        store.updateSource(source.id) { it.copy(counts = it.counts.with(Kind.LIVE, total)) }
        plan(source.id)
    }
}

/** Most matched categories the relay plan fetches per source and language. */
internal const val MATCHED_MAX = 40
