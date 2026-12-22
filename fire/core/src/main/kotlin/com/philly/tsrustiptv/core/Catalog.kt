// The catalog worker (docs/design.md, Catalog worker), a port of the request handling of
// roku/app/components/tasks/CatalogTask.brs. One per app. Every function is `suspend`, runs its
// work on the IO dispatcher and answers an Outcome. Functions that reach a provider take the one
// provider mutex (that is the connection budget); reads answered from the cache do not, so a long
// sync never freezes browsing. Relay calls have their own queue (see the relay section). A
// cancelled caller aborts its provider request and frees the queue.
//
// Never logs addresses, credentials or MAC addresses.
package com.philly.tsrustiptv.core

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.runInterruptible
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject
import java.util.Collections
import java.util.concurrent.atomic.AtomicInteger
import kotlin.math.abs

/**
 * A running sync: `stage` is connect, live, movie, series, done or error; `active` turns false
 * with done and error.
 */
data class SyncProgress(val sourceId: String, val stage: String, val done: Int, val total: Int, val active: Boolean)

class Catalog(
    private val store: Store,
    private val cache: Cache,
    private val http: Http,
    private val parental: Parental,
    private val registry: ProviderRegistry = ProviderRegistry.default(),
    private val searchEngine: SearchEngine = CatalogSearch,
    /** The relay settings of this install, null when it has none. */
    private val relay: () -> RelaySettings? = { null },
    private val io: CoroutineDispatcher = Dispatchers.IO,
) {
    private val mutex = Mutex()

    /** Relay calls and the relay source's addresses: their own queue, see the relay section. */
    private val relayMutex = Mutex()

    /** The provider call holding [mutex], for [clearAll]. */
    @Volatile private var inFlight: Job? = null

    /** True while [inFlight] gives way to any other provider call ([indexWhole]). */
    @Volatile private var yielding = false

    /** Provider calls waiting for [mutex] that a yielding call gives way to. */
    private val waiting = AtomicInteger()

    /** Raised by [clearAll]: a provider call queued before it answers CANCELLED. */
    private val generation = AtomicInteger()

    /** "id|kind|syncedAt" of catalogs a forced sync left without that kind's groups; under [mutex]. */
    private val noGroups = HashSet<String>()
    private val env = ProviderEnv(http, cache, store)
    private val progress = MutableStateFlow<SyncProgress?>(null)
    private var progressAt = 0L

    /** The sync in flight (or the last one's end), for progress bars. */
    val syncProgress: StateFlow<SyncProgress?> = progress

    private val clearedFlow = MutableStateFlow(0)

    /** Goes up each time clearAll has wiped the cache. */
    val cleared: StateFlow<Int> = clearedFlow

    // ---- sync ------------------------------------------------------------------------------------

    /**
     * Syncs a source unless its cached catalog is fresh and `force` is off. Answers the counts and
     * stores `lastSync` and `counts` on the source.
     */
    suspend fun sync(sourceId: String, force: Boolean = false): Outcome<Counts> {
        val source = store.source(sourceId) ?: return unknownSource
        return provider { syncNow(source, force) }
    }

    /**
     * The person's own Refresh: a forced [sync], and the title lists the background index brings in
     * are due again at once ([XtreamIndexer]), which a sync by itself never asks for. The mark is
     * on disk, so an app closed before they came in asks at its next start.
     */
    suspend fun refresh(sourceId: String): Outcome<Counts> {
        val source = store.source(sourceId) ?: return unknownSource
        return provider {
            registry.get(source.type).askListsAgain(source, env)
            syncNow(source, force = true)
        }
    }

    private fun syncNow(source: Source, force: Boolean): Outcome<Counts> {
        // Read again: an earlier sync in the queue may have just finished.
        val current = store.source(source.id) ?: return unknownSource
        if (!force && !isStale(current, nowSec())) cache.meta(current.id)?.let { return Outcome.Ok(it.counts) }
        publish(SyncProgress(current.id, "connect", 0, 0, true), always = true)
        var closed = false
        try {
            val before = cache.generation(current.id)
            val out = registry.get(current.type).sync(current, env) { stage, done, total ->
                publish(SyncProgress(current.id, stage, done, total, true), always = false)
            }
            when (out) {
                is Outcome.Ok -> {
                    // A sync that found the provider's catalog as it was wrote no catalog file
                    // (an Xtream account's on most days). Only the time of the sync is new then,
                    // and that is saved without telling the screens: none has a list to read again.
                    val same = cache.generation(current.id) == before && current.lastSync > 0 && current.counts == out.data
                    store.updateSource(current.id, quiet = same) { it.copy(lastSync = nowSec(), counts = out.data) }
                    publish(SyncProgress(current.id, "done", 1, 1, false), always = true)
                }
                is Outcome.Err -> publish(SyncProgress(current.id, "error", 0, 0, false), always = true)
            }
            closed = true
            return out
        } finally {
            // A provider that ended with an exception (an interrupt included) left it active.
            if (!closed) publish(SyncProgress(current.id, "error", 0, 0, false), always = true)
        }
    }

    /** At most every 250 ms unless the stage changes or `always`. */
    private fun publish(p: SyncProgress, always: Boolean) {
        val now = System.currentTimeMillis()
        if (!always && p.stage == progress.value?.stage && now - progressAt < 250) return
        progressAt = now
        progress.value = p
    }

    // ---- reads -----------------------------------------------------------------------------------

    /**
     * A kind's groups, each with its `index`, names cleaned, other languages left out per the
     * Categories setting (`groupLanguage`). Syncs when the cache has none. Apply
     * `Parental.filterGroups` before showing them.
     */
    suspend fun groups(sourceId: String, kind: String): Outcome<List<Group>> {
        val source = store.source(sourceId) ?: return unknownSource
        local { cache.groups(source.id, kind)?.let { Outcome.Ok(shown(source.id, kind, it)) } ?: notCached }.let { if (it.isOk) return it }
        return provider {
            var groups = cache.groups(source.id, kind)
            if (groups == null) {
                // A category file can disappear independently of the catalog's meta: one sync
                // repairs it. A catalog that still has none after that has no such groups, until
                // the next sync; syncing again on every read would never end.
                val key = { "${source.id}|$kind|${cache.meta(source.id)?.syncedAt}" }
                if (key() in noGroups) return@provider Outcome.Ok(emptyList())
                val synced = syncNow(source, force = true)
                if (synced is Outcome.Err) return@provider synced
                groups = cache.groups(source.id, kind) ?: emptyList<Group>().also { noGroups.add(key()) }
            }
            Outcome.Ok(shown(source.id, kind, groups))
        }
    }

    /** A group list as [shown] made it from the cache's list `from` under one Categories setting. */
    private class Shown(val from: List<Group>, val all: Boolean, val list: List<Group>)

    /** The group lists shown last, by "sourceId|kind": a dozen, the one used longest ago goes first. */
    private val shownLists = object : LinkedHashMap<String, Shown>(16, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, Shown>): Boolean = size > 12
    }

    /**
     * The groups a screen lists: names cleaned, other languages left out. The cache hands out the
     * same list until the groups file changes, so the answer for it is worked out once and shared
     * (it refuses changes), instead of cleaning and matching every name on each visit to a tab.
     */
    private fun shown(sourceId: String, kind: String, groups: List<Group>): List<Group> {
        val all = store.str("groupLanguage") == "all"
        val key = "$sourceId|$kind"
        synchronized(shownLists) { shownLists[key] }?.let { if (it.from === groups && it.all == all) return it.list }
        val list = Collections.unmodifiableList(
            groups.map { g -> cleanLabel(g.name).let { if (it == g.name) g else g.copy(name = it) } }.filter { all || isEnglishGroup(it.name) },
        )
        synchronized(shownLists) { shownLists[key] = Shown(groups, all, list) }
        return list
    }

    private fun groupShown(name: String): Boolean = store.str("groupLanguage") == "all" || isEnglishGroup(name)

    /**
     * The items of the group at `groupIndex` (a Group's `index`). A group of an on-demand source
     * is fetched the first time. Apply `Parental.filterItems` before showing them. A background
     * fetch passes `yields`: any other provider call, a Play press included, then cancels it
     * (it answers CANCELLED) instead of waiting behind it. A group read here stays in the cache's
     * memory while it fits, so opening it again (a sort change, a return to the tab) decodes
     * nothing; the list is shared and refuses changes.
     */
    suspend fun items(sourceId: String, kind: String, groupIndex: Int, yields: Boolean = false): Outcome<List<CatalogItem>> {
        val source = store.source(sourceId) ?: return unknownSource
        local { cache.items(source.id, kind, groupIndex, keep = true)?.let { Outcome.Ok(it) } ?: notCached }.let { if (it.isOk) return it }
        return provider(yields = yields) {
            var items = cache.items(source.id, kind, groupIndex, keep = true)
            if (items == null && !cache.hasCatalog(source.id)) {
                val synced = syncNow(source, force = false)
                if (synced is Outcome.Err) return@provider synced
                items = cache.items(source.id, kind, groupIndex, keep = true)
            }
            when {
                items != null -> Outcome.Ok(items)
                cache.meta(source.id)?.lazy == true -> registry.get(source.type).loadGroup(source, kind, groupIndex, env)
                else -> err(ErrorCode.NOT_FOUND, "no such group")
            }
        }
    }

    /** When an answer last found an on-demand group as it is, by "sourceId|kind|group id": its file keeps its time then. */
    private val asked = java.util.concurrent.ConcurrentHashMap<String, Long>()

    /**
     * For a screen that shows an on-demand group from the cache: asks the provider for it again
     * when neither the group nor its kind's whole list came in for [Model.SYNC_MAX_AGE]. Answers
     * how many items it has now when they changed ([items] then answers the new ones), null when
     * the ones on screen stand. `polite`: a whole list on its way brings this group too, and is
     * not cancelled for it. A failure changes nothing, and the next visit asks again.
     */
    suspend fun itemsAgain(sourceId: String, kind: String, groupIndex: Int): Int? {
        val source = store.source(sourceId) ?: return null
        if (!withContext(io) { groupOld(source.id, kind, groupIndex) }) return null
        return provider(polite = true) {
            val group = cache.groups(source.id, kind)?.getOrNull(groupIndex)
            if (group == null || !groupOld(source.id, kind, groupIndex)) return@provider Outcome.Ok(null)
            val out = registry.get(source.type).loadAgain(source, kind, groupIndex, env)
            if (out is Outcome.Ok) {
                asked["${source.id}|$kind|${group.id}"] = System.currentTimeMillis()
                // Quietly: the screen that asked shows the group itself.
                if (out.data != null) cache.meta(source.id)?.let { meta -> store.updateSource(source.id, quiet = true) { it.copy(counts = meta.counts) } }
            }
            out
        }.getOrNull()
    }

    private fun groupOld(sourceId: String, kind: String, groupIndex: Int): Boolean {
        val meta = cache.meta(sourceId)
        val group = cache.groups(sourceId, kind)?.getOrNull(groupIndex)
        if (meta?.lazy != true || group?.lazy != true || !cache.hasItems(sourceId, kind, groupIndex)) return false
        // The live list passes over the categories the Categories setting hides.
        val listed = kind !in meta.wholeUnsure.orEmpty() && (kind != Kind.LIVE || groupShown(group.name))
        return isOld(cache.itemsAt(sourceId, kind, groupIndex)) && isOld(asked["$sourceId|$kind|${group.id}"] ?: 0) &&
            (!listed || isOld(meta.wholeAt?.get(kind) ?: 0))
    }

    /** [items] of a live group. */
    suspend fun channels(sourceId: String, groupIndex: Int): Outcome<List<Channel>> =
        items(sourceId, Kind.LIVE, groupIndex).map { it.filterIsInstance<Channel>() }

    /** [items] of a movie group. */
    suspend fun movies(sourceId: String, groupIndex: Int): Outcome<List<Movie>> =
        items(sourceId, Kind.MOVIE, groupIndex).map { it.filterIsInstance<Movie>() }

    /** [items] of a series group. */
    suspend fun series(sourceId: String, groupIndex: Int): Outcome<List<Series>> =
        items(sourceId, Kind.SERIES, groupIndex).map { it.filterIsInstance<Series>() }

    /**
     * The cached items with those ids, in the order asked, each with its group index and name,
     * found through search.txt (for refs saved without a group hint). Unknown ids are left out.
     */
    suspend fun itemsByRef(sourceId: String, kind: String, ids: List<String>): Outcome<List<ItemHit>> {
        val source = store.source(sourceId) ?: return unknownSource
        return local { Outcome.Ok(cache.findByIds(source.id, kind, ids)) }
    }

    /**
     * [itemsByRef] for a source's saved refs of every kind in one call, each with the group index
     * its entry remembers when it has one (`Cache.find`): what a screen with mixed lists asks
     * once, instead of once per kind and once per group.
     */
    suspend fun itemsByRefs(sourceId: String, wanted: List<ItemWant>): Outcome<List<ItemHit>> {
        val source = store.source(sourceId) ?: return unknownSource
        return local { Outcome.Ok(cache.find(source.id, wanted)) }
    }

    /** The newest movies and series of a source (Home's Recently added), from the cache. */
    suspend fun recent(sourceId: String): Outcome<Recent> {
        val source = store.source(sourceId) ?: return unknownSource
        return local { Outcome.Ok(cache.recent(source.id)) }
    }

    /**
     * Movie details, cached after the first answer. `polite` (a featured title's details) waits its
     * turn without cancelling a yielding background fetch.
     */
    suspend fun movieInfo(sourceId: String, id: String, polite: Boolean = false): Outcome<MovieInfo> {
        val source = store.source(sourceId) ?: return unknownSource
        local { cache.readMovieInfo(source.id, id)?.let { Outcome.Ok(it) } ?: notCached }.let { if (it.isOk) return it }
        return provider(polite = polite) { movieInfoNow(source, id) }
    }

    private fun movieInfoNow(source: Source, id: String): Outcome<MovieInfo> {
        cache.readMovieInfo(source.id, id)?.let { return Outcome.Ok(it) }
        val out = registry.get(source.type).movieInfo(source, id, env)
        if (out is Outcome.Ok) cache.writeMovieInfo(source.id, id, out.data)
        return out
    }

    /**
     * Series details with seasons and episodes, cached after the first answer (M3U series info is
     * rebuilt from the source's own files each time, so a re-sync's new episodes show). `polite` as
     * in [movieInfo].
     */
    suspend fun seriesInfo(sourceId: String, id: String, polite: Boolean = false): Outcome<SeriesInfo> {
        val source = store.source(sourceId) ?: return unknownSource
        val p = registry.get(source.type)
        if (!p.cachesSeriesInfo) return local { p.seriesInfo(source, id, env) }
        local { cache.readSeriesInfo(source.id, id)?.takeIf { !seriesInfoOutdated(source, it) }?.let { Outcome.Ok(it) } ?: notCached }
            .let { if (it.isOk) return it }
        return provider(polite = polite) {
            val cached = cache.readSeriesInfo(source.id, id)
            if (cached != null && !seriesInfoOutdated(source, cached)) return@provider Outcome.Ok(cached)
            val out = p.seriesInfo(source, id, env)
            when {
                out is Outcome.Ok -> cache.writeSeriesInfo(source.id, id, out.data)
                cached == null -> {}
                // Details of an earlier format the panel no longer has: kept, marked so they are
                // asked for once only.
                out is Outcome.Err && out.code == ErrorCode.NOT_FOUND -> {
                    val marked = cached.copy(v = 1)
                    cache.writeSeriesInfo(source.id, id, marked)
                    return@provider Outcome.Ok(marked)
                }
                // Offline or failing: the old details still serve.
                else -> return@provider Outcome.Ok(cached)
            }
            out
        }
    }

    /**
     * For a series page that shows the kept details: asks the provider again when they are older
     * than [Model.SYNC_MAX_AGE] (Xtream; its details survive every sync, and new episodes are only
     * in them), and answers them when they changed. Null while the kept ones stand: they are
     * recent, the request failed, or the answer lists so few episodes that it is not believed
     * ([looksCut]). Home reads the kept details of every resume card and never calls this, so the
     * age costs one request per page opened, not one per card.
     */
    suspend fun seriesInfoAgain(sourceId: String, id: String): SeriesInfo? {
        val source = store.source(sourceId)?.takeIf { it.type == "xtream" } ?: return null
        val old = { isOld(cache.seriesInfoAt(source.id, id)) }
        if (!withContext(io) { old() }) return null
        return provider {
            val kept = cache.readSeriesInfo(source.id, id)
            if (kept == null || !old()) return@provider notCached
            val out = registry.get(source.type).seriesInfo(source, id, env)
            val now = out.getOrNull()
            fun episodes(info: SeriesInfo) = info.seasons.sumOf { it.episodes.size }
            when {
                now != null && !looksCut(episodes(kept), episodes(now)) -> {
                    cache.writeSeriesInfo(source.id, id, now)
                    if (now == kept) notCached else out
                }
                // An answer, but none to put in their place: the kept ones stand, and are asked
                // for again when they are old once more. After a failure the next page asks.
                now != null || out.errOrNull()?.code == ErrorCode.NOT_FOUND -> {
                    cache.writeSeriesInfo(source.id, id, kept)
                    notCached
                }
                else -> notCached
            }
        }.getOrNull()
    }

    /** True for a time (Unix milliseconds) further from now than [Model.SYNC_MAX_AGE], ahead of it too: the clock was wrong then. */
    private fun isOld(at: Long): Boolean = abs(System.currentTimeMillis() - at) > Model.SYNC_MAX_AGE * 1000

    /** Xtream details cached before they carried the series' name and poster (see [SeriesInfo.v]). */
    private fun seriesInfoOutdated(source: Source, info: SeriesInfo): Boolean = source.type == "xtream" && info.v < 1

    /** True when the cached details of an Xtream series predate its name and poster: worth asking again. */
    fun seriesInfoOutdated(sourceId: String, info: SeriesInfo): Boolean {
        val source = store.source(sourceId) ?: return false
        return seriesInfoOutdated(source, info)
    }

    // ---- provider calls --------------------------------------------------------------------------

    /**
     * The address to play. `kind` is live, movie or episode; pass the item as the catalog gave it.
     * Catch-up sets `start` (Unix seconds) and `duration` (seconds).
     */
    suspend fun streamUrl(sourceId: String, kind: String, item: Playable, start: Long? = null, duration: Int? = null): Outcome<StreamAddress> {
        val source = store.source(sourceId) ?: return unknownSource
        val request = StreamRequest(kind, item, start, duration)
        if (!Relay.isOn(relay(), source.id)) return directAddress(source, request)
        // The relay's source: a direct player waits for a relay call in flight (a stop above all),
        // so the provider never sees the relay's connection and a direct one together.
        return relayMutex.withLock { directAddress(source, request) }
    }

    /** Built locally when the provider can, else behind the provider queue. */
    private suspend fun directAddress(source: Source, request: StreamRequest): Outcome<StreamAddress> {
        val p = registry.get(source.type)
        return if (p.streamUrlIsLocal && !needsInfo(request)) local { p.streamUrl(source, request, env) } else provider { streamUrlNow(source, request) }
    }

    private fun needsInfo(r: StreamRequest): Boolean {
        val item = r.item
        return r.kind == Kind.MOVIE && item is Movie && item.needsInfo == true && item.ext.isEmpty()
    }

    private fun streamUrlNow(source: Source, request: StreamRequest): Outcome<StreamAddress> {
        var r = request
        if (needsInfo(r)) {
            // A title rebuilt from a saved ref: its extension comes from the details.
            val movie = r.item as Movie
            val details = movieInfoNow(source, movie.id)
            if (details is Outcome.Err) return details
            r = r.copy(item = movie.copy(ext = (details as Outcome.Ok).data.ext ?: ""))
        }
        return registry.get(source.type).streamUrl(source, r, env)
    }

    /** The account's state, null for a source type without accounts. */
    suspend fun account(sourceId: String): Outcome<Account?> {
        val source = store.source(sourceId) ?: return unknownSource
        return provider { registry.get(source.type).account(source, env) }
    }

    /** The provider's own listing for one channel. Only the guide (EpgService) calls this. */
    suspend fun shortEpg(sourceId: String, channel: Channel): Outcome<List<Programme>> {
        val source = store.source(sourceId) ?: return unknownSource
        return provider { registry.get(source.type).shortEpg(source, channel, env) }
    }

    // ---- relay -----------------------------------------------------------------------------------
    // The relay holds the one provider connection of its source while it plays. Starts and stops
    // queue on their own lock with that source's stream addresses, so a direct start waits for a
    // relay stop, but not behind syncs or other provider calls (a direct stream of any Xtream
    // source starts during a sync too). A relay request is never aborted: the relay would keep the
    // provider connection while the direct start went ahead; a start that answers for a cancelled
    // caller is stopped by its sid before the lock is let go. The two locks nest only relay first.
    // Only for the Xtream source the relay settings name.

    /**
     * Starts a movie or episode on the relay from `ss` seconds in; `mode` is copy or compat.
     * Release the direct stream before calling this.
     */
    suspend fun relayStart(sourceId: String, kind: String, item: Playable, ss: Int = 0, mode: String = "copy"): Outcome<RelayStream> {
        val (source, settings) = relayFor(sourceId) ?: return noRelay
        if (kind != Kind.MOVIE && kind != Kind.EPISODE) return err(ErrorCode.UNSUPPORTED, "the relay plays movies and episodes")
        return relayMutex.withLock {
            when (val direct = directAddress(source, StreamRequest(kind, item))) {
                is Outcome.Err -> direct
                is Outcome.Ok -> relayStartNow(settings) { Relay.start(http, settings, direct.data.url, ss.coerceAtLeast(0), Relay.mode(mode)) }
            }
        }
    }

    /** Live fallback: the relay turns the channel's one MPEG-TS connection into a sliding HLS playlist. */
    suspend fun relayLive(sourceId: String, item: Channel): Outcome<RelayStream> {
        val (source, settings) = relayFor(sourceId) ?: return noRelay
        if (item.id.isEmpty()) return err(ErrorCode.NOT_FOUND, "no channel id")
        return relayMutex.withLock {
            when (val direct = directAddress(source, StreamRequest(Kind.LIVE, item))) {
                is Outcome.Err -> direct
                is Outcome.Ok -> relayStartNow(settings) { Relay.start(http, settings, direct.data.url, 0, "live") }
            }
        }
    }

    /**
     * Runs a relay start to its answer even when the caller is cancelled meanwhile. A session the
     * relay then started for a caller that is gone is stopped by its sid, still under [relayMutex],
     * instead of holding the provider connection until the relay's idle reaper ends it.
     */
    private suspend fun relayStartNow(settings: RelaySettings, start: () -> Outcome<RelayStream>): Outcome<RelayStream> {
        var answer: Outcome<RelayStream>? = null
        try {
            val out = withContext(io + NonCancellable) { guarded(start).also { answer = it } }
            currentCoroutineContext().ensureActive()
            return out
        } catch (e: CancellationException) {
            val started = answer as? Outcome.Ok
            if (started != null) withContext(io + NonCancellable) { guarded { Relay.call(http, settings, "/stop", started.data.sid) } }
            throw e
        }
    }

    /** Keeps a relay session alive (every 15 s while it plays). NOT_FOUND when it has ended. Not queued. */
    suspend fun relayPing(sourceId: String, sid: String): Outcome<Unit> {
        val (_, settings) = relayFor(sourceId) ?: return noRelay
        return local { Relay.call(http, settings, "/ping", sid) }
    }

    /** Ends a relay session (`sid` "" ends whichever runs). */
    suspend fun relayStop(sourceId: String, sid: String = ""): Outcome<Unit> {
        val (_, settings) = relayFor(sourceId) ?: return noRelay
        return relayMutex.withLock { local { Relay.call(http, settings, "/stop", sid) } }
    }

    private fun relayFor(sourceId: String): Pair<Source, RelaySettings>? {
        val source = store.source(sourceId) ?: return null
        val settings = relay() ?: return null
        if (source.type != "xtream" || !Relay.isOn(settings, source.id)) return null
        return source to settings
    }

    // ---- search, housekeeping --------------------------------------------------------------------

    /**
     * Matches across every source, best first, at most `limit` per kind. What parental controls
     * and the Categories setting hide is left out before the limit. The relay's source is searched
     * by the relay, which holds its whole catalog; other sources, and the relay's source while the
     * relay is building its index or can't be reached, through the local index.
     */
    suspend fun search(query: String, limit: Int = 50): Outcome<List<ItemHit>> = local {
        val max = if (limit <= 0) 50 else limit
        val keep = { ref: String, groupName: String -> groupShown(groupName) && !parental.isHidden(ref, groupName) }
        val sources = store.sources()
        val relaySource = sources.firstOrNull { it.type == "xtream" && Relay.isOn(relay(), it.id) }
        val remote = relaySource?.let { relaySearch(it, query, max, keep) }
        if (remote == null) return@local Outcome.Ok(searchEngine.search(query, sources, max, cache, keep))
        val others = searchEngine.search(query, sources.filter { it.id != relaySource.id }, max, cache, keep)
        // Per kind: the relay's results, then the other sources'.
        Outcome.Ok(Kind.catalog.flatMap { kind -> (remote.filter { it.kind == kind } + others.filter { it.kind == kind }).take(max) })
    }

    /**
     * True after a search found the relay still building its index. [XtreamIndexer] then asks
     * [relayIndexReady] every few seconds and raises its revision when it is, so Search runs again.
     */
    @Volatile var relayBuilding = false
        private set

    /**
     * The relay's results for `query`, or null when there is no relay, it can't be reached or it
     * has no index yet (then [relayBuilding] turns true).
     */
    private fun relaySearch(source: Source, query: String, limit: Int, keep: (String, String) -> Boolean): List<ItemHit>? {
        val settings = relay() ?: return null
        val cfg = XtreamProvider.config(source).getOrNull() ?: return null
        val url = Relay.searchUrl(settings, "/search", XtreamProvider.apiUrl(cfg, ""), query, Relay.SEARCH_DEPTH)
        val res = http.getJson(url, HttpOptions(timeoutMs = Relay.SEARCH_TIMEOUT_MS))
        if (!res.ok) return null
        val reply = res.data.obj()
        val state = reply["state"].text()
        relayBuilding = state == "building"
        if (state != "ready") return null
        return relayHits(source.id, reply["results"].obj(), limit, keep)
    }

    /**
     * Relay rows (provider list entries, best first) as hits, at most `limit` of each kind. Each goes
     * under the first of its categories that the catalog lists and `keep` lets through.
     */
    internal fun relayHits(sid: String, results: JsonObject, limit: Int, keep: (String, String) -> Boolean): List<ItemHit> {
        val out = ArrayList<ItemHit>()
        for (kind in Kind.catalog) {
            val groups = groupSlots(sid, kind)
            val seen = HashSet<String>()
            var taken = 0
            for (row in Xt.list(results[kind])) {
                if (taken >= limit) break
                if (row !is JsonObject) continue
                val cats = (listOf(Xt.s(row["category_id"])) + Xt.strings(row["category_ids"])).distinct()
                for (catId in cats) {
                    val gi = groups.slot[catId] ?: continue
                    val item: CatalogItem = when (kind) {
                        Kind.LIVE -> XtreamProvider.liveItem(row, catId)
                        Kind.MOVIE -> XtreamProvider.movieItem(row, catId)
                        else -> XtreamProvider.seriesItem(row, catId)
                    } ?: break
                    val ref = ref(sid, kind, item.id)
                    if (ref in seen) break
                    val name = groups.list[gi].name
                    if (!keep(ref, name)) continue
                    seen.add(ref)
                    out.add(ItemHit(ref, kind, item.name, sid, gi, name, item))
                    taken++
                    break
                }
            }
        }
        return out
    }

    private class Slots(val stamp: String, val list: List<Group>, val slot: Map<String, Int>)
    private val slots = java.util.concurrent.ConcurrentHashMap<String, Slots>()

    /** A kind's groups and { category id: group index }, kept until the catalog is synced again. */
    private fun groupSlots(sid: String, kind: String): Slots {
        val stamp = cache.meta(sid)?.syncedAt?.toString() ?: ""
        val key = "$sid|$kind"
        slots[key]?.takeIf { it.stamp == stamp }?.let { return it }
        val list = cache.groups(sid, kind) ?: emptyList()
        val slot = HashMap<String, Int>()
        for ((i, g) in list.withIndex()) slot.putIfAbsent(g.id, i)
        return Slots(stamp, list, slot).also { slots[key] = it }
    }

    /**
     * Asks the relay about its index of the relay source (starting the build when it has none).
     * True when it is ready; clears [relayBuilding] unless the relay is still building.
     */
    suspend fun relayIndexReady(): Boolean = local {
        val source = store.sources().firstOrNull { it.type == "xtream" && Relay.isOn(relay(), it.id) }
        val settings = relay()
        val cfg = source?.let { XtreamProvider.config(it).getOrNull() }
        if (settings == null || cfg == null) {
            relayBuilding = false
            return@local Outcome.Ok(false)
        }
        val res = http.getJson(Relay.searchUrl(settings, "/index", XtreamProvider.apiUrl(cfg, "")), HttpOptions(timeoutMs = 3000))
        val state = if (res.ok) res.data.obj()["state"].text() else ""
        relayBuilding = state == "building"
        Outcome.Ok(state == "ready")
    }.getOrNull() == true

    /**
     * The background index's whole-list pass of one kind (XtreamIndexer): every on-demand group
     * of the source without items, or with others, is written from one request for the kind's whole list. It
     * queues as any provider call but gives way: another provider call that is waiting or
     * arrives while it runs cancels it, and it answers CANCELLED, so a download of minutes never
     * holds up browsing. The provider keeps what it had (a list that came in whole, the rows
     * sorted, the categories written), so the next call goes on from there.
     */
    suspend fun indexWhole(sourceId: String, kind: String): Outcome<Int> {
        val source = store.source(sourceId) ?: return unknownSource
        return provider(yields = true) { registry.get(source.type).indexWhole(source, kind, env) }
    }

    /** True when the relay searches this source (Search asks the relay instead of the local index). */
    fun relaySearches(sourceId: String): Boolean = relayFor(sourceId) != null

    /** Removes a deleted source's cache. Refused while the source is saved. */
    suspend fun forget(sourceId: String): Outcome<Unit> {
        if (sourceId.isEmpty() || store.source(sourceId) != null) return err(ErrorCode.NOT_FOUND, "not a deleted source")
        // Behind the queue: a sync of the source that is still running writes to its folder.
        return provider {
            cache.clearSource(sourceId)
            Outcome.Ok(Unit)
        }
    }

    /**
     * Removes every source's cache (Clear cache, Reset). The provider call in flight and the calls
     * already queued are cancelled first, without cancelling their callers (they get CANCELLED),
     * so the wipe does not wait for a long sync and no sync commits into the wiped cache; calls
     * made later run after the wipe.
     */
    suspend fun clearAll() {
        generation.incrementAndGet()
        inFlight?.cancel()
        mutex.withLock {
            withContext(io) { cache.clearAll() }
            noGroups.clear()
        }
        synchronized(shownLists) { shownLists.clear() }
        // After the wipe, so the Streaming index drops its summary only once the files are gone.
        clearedFlow.update { it + 1 }
    }

    // ---- internals -------------------------------------------------------------------------------

    private val unknownSource = err(ErrorCode.NOT_FOUND, "unknown source")
    private val noRelay = err(ErrorCode.UNSUPPORTED, "no relay for this source")
    private val notCached = err(ErrorCode.NOT_FOUND, "not cached")

    /** Work that needs no provider: off the main thread, not queued. */
    private suspend fun <T> local(block: () -> Outcome<T>): Outcome<T> = runInterruptible(io) { guarded(block) }

    /**
     * Work that may reach a provider: one at a time for the whole app. A cancelled caller aborts
     * the request in flight and frees the queue; [clearAll] does the same without cancelling the
     * caller, which then gets CANCELLED, and so are the calls already queued when it ran. A call
     * that `yields` is cancelled the same way by any other provider call waiting for its turn,
     * except a `polite` one: that waits behind it like any queued call and leaves it running.
     */
    private suspend fun <T> provider(yields: Boolean = false, polite: Boolean = false, block: () -> Outcome<T>): Outcome<T> {
        val asked = generation.get()
        if (!yields && !polite) {
            // Counted before looking, and a yielding call looks after it is in flight: one of the
            // two always sees the other.
            waiting.incrementAndGet()
            if (yielding) inFlight?.cancel()
        }
        var counted = !yields && !polite
        try {
            return mutex.withLock {
                if (counted) {
                    waiting.decrementAndGet()
                    counted = false
                }
                coroutineScope {
                    val work = async(start = CoroutineStart.LAZY) { abortable(block) }
                    inFlight = work
                    yielding = yields
                    try {
                        // Queued before a clearAll: CANCELLED without running. Checked after inFlight
                        // is set, so a clearAll landing in between cancels `work` instead.
                        if (generation.get() != asked || (yields && waiting.get() > 0)) work.cancel()
                        work.await()
                    } catch (e: CancellationException) {
                        ensureActive()
                        err(ErrorCode.CANCELLED, "cancelled")
                    } finally {
                        inFlight = null
                        yielding = false
                    }
                }
            }
        } finally {
            if (counted) waiting.decrementAndGet()
        }
    }

    /**
     * Runs `block` on [io]. Cancelling interrupts the thread and also aborts the HTTP request it
     * waits on: a blocked socket read does not notice an interrupt, so the queue would stay held
     * until the server answered or timed out.
     */
    private suspend fun <T> abortable(block: () -> Outcome<T>): Outcome<T> = coroutineScope {
        val lock = Any()
        var worker: Thread? = null
        val watcher = launch(io, start = CoroutineStart.UNDISPATCHED) {
            try {
                awaitCancellation()
            } finally {
                // Only while the block runs: the thread goes back to the pool after it.
                synchronized(lock) {
                    worker?.let {
                        it.interrupt()
                        http.abort(it)
                    }
                }
            }
        }
        try {
            runInterruptible(io) {
                synchronized(lock) { worker = Thread.currentThread() }
                try {
                    guarded(block)
                } finally {
                    synchronized(lock) { worker = null }
                }
            }
        } finally {
            watcher.cancel()
        }
    }

    /** An exception inside a provider becomes an error answer instead of ending the caller. */
    private fun <T> guarded(block: () -> Outcome<T>): Outcome<T> = try {
        block()
    } catch (e: InterruptedException) {
        throw e
    } catch (e: OutOfMemoryError) {
        // A backstop for an answer too big for the heap: a failed sync, not a crash at every start.
        err(ErrorCode.UNKNOWN, "worker error: out of memory")
    } catch (e: Exception) {
        err(ErrorCode.UNKNOWN, "worker error: " + e.javaClass.simpleName)
    }
}
