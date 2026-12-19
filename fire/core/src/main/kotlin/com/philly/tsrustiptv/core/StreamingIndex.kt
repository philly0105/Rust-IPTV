// The Streaming index at run time (streaming area, contract B 4.5 to 6): the query interface the
// screens read, its data classes, and StreamingIndex, which loads the index at start-up, rebuilds
// it while the app is idle and answers every query from files. It never calls a provider.
package com.philly.tsrustiptv.core

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.runInterruptible
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.io.Closeable
import java.io.File
import java.io.IOException
import java.io.RandomAccessFile
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger

const val STREAMING_PAGE = 40
const val STREAMING_PAGE_MAX = 200

data class IndexStatus(
    val generation: Int = 0,        // goes up with each swap or load; screens reload on it
    val ready: Boolean = false,     // a generation is loaded
    val building: Boolean = false,
    val lastError: String? = null,  // "memory" | "storage" | null; never shown as text
)

/** One wall tile. Counts are distinct titles after every read-time rule. */
data class WallTile(
    val service: ServiceId,
    val movies: Int,
    val series: Int,
    val pending: Boolean,           // some feeding category is still unknown and a pass can still fill it
)

/** The wall: tiles with at least one visible title, and whether more can still arrive. */
data class Wall(
    val tiles: List<WallTile>,
    /** !status.ready, or a sync is active, or some saved source has an unknown matched group and willFill. */
    val pending: Boolean,
)

/** The copy a title opens: resolve it with [StreamingQueries.resolve] before a page or Play. */
data class TitleCopy(
    val sourceId: String,
    val kind: String,               // Kind.MOVIE or Kind.SERIES
    val id: String,
    val groupId: String,
    val groupIndex: Int,            // as indexed; resolve() checks it against groupId
    val groupName: String,          // cleaned: what parental keys and title routes take
) {
    val ref: String get() = ref(sourceId, kind, id)
}

data class StreamingTitle(
    val service: ServiceId,
    val kind: String,
    val key: String,                // "$kind|$fkey|$ryear": stable merge key, for list keys
    val name: String,               // the shown name (cleaned); "" when locked
    val year: String,               // "" when none or locked
    val poster: String,             // "" when none or locked
    val rating: String,             // "" when none or locked
    val added: Long,                // 0 when none or locked
    val badge: QualityBadge?,       // FacetSet(shown copy's group f).badge(); null when locked
    val locked: Boolean,            // Ask mode and not unlocked: open through the PIN
    val copy: TitleCopy,            // the shown visible copy
    val copies: Int,                // visible copies
)

/** One rail and its visible title count. */
data class RailInfo(val spec: RailSpec, val count: Int)

data class ServiceRails(
    val service: ServiceId,
    val rails: List<RailInfo>,      // ServiceRows.rails(service, counts) order; C passes rails.map { it.spec } to ServiceRows.sections
    val movies: Int,                // visible titles per kind
    val series: Int,
    val pending: Boolean,
    val empty: Boolean,             // no visible title (the designed empty state)
)

/** A page of one order. `next` is the order position to ask for next, null at the end. */
data class TitlePage(val titles: List<StreamingTitle>, val next: Int?)

/**
 * A saved entry of this service: `title` is the series for an episode entry. When `title.locked`,
 * `progress` is 0 and `label` is "" (ruling 4), and screens never show `entry.n` (the saved name);
 * `entry` stays whole so `resume` can find the position after the PIN.
 */
data class SavedTitle(
    val entry: Entry,
    val title: StreamingTitle,
    val progress: Float,            // entry.p / entry.d, 0 when either is missing or d is 0, 0 when locked
    val label: String,              // entry.e ?: "" ("S1 E2" for an episode position), "" when locked
)

interface StreamingQueries {
    val status: StateFlow<IndexStatus>

    /** Tiles in ServiceId.wallOrder of movies + series; hidden services and services with no visible title left out. */
    suspend fun wall(): Wall

    /** The rails a service shows and their counts. */
    suspend fun rails(service: ServiceId): ServiceRails

    /** Titles of one order (a RailSpec.id, "all", "all-movies" or "all-series") from position `from`; `limit` clamped to 1..STREAMING_PAGE_MAX. */
    suspend fun page(service: ServiceId, rail: String, from: Int = 0, limit: Int = STREAMING_PAGE): TitlePage

    /** This service's Continue watching (Store.continueWatching), newest first. */
    suspend fun continueWatching(service: ServiceId, limit: Int = 20): List<SavedTitle>

    /** This service's My List entries (Store.newestFirst(Store.MYLIST)), newest first. */
    suspend fun myList(service: ServiceId, limit: Int = STREAMING_PAGE): List<SavedTitle>

    /** Up to 8 featured candidates: visible, not locked, with a poster when any has one. */
    suspend fun featured(service: ServiceId): List<StreamingTitle>

    /** The services whose index holds this movie or series ref (pass the series ref for an episode). */
    suspend fun servicesOf(ref: String): List<ServiceId>

    /** The cached item behind a copy, from the cache only; null when the cache no longer holds it. */
    suspend fun resolve(copy: TitleCopy): CatalogItem?
}

/**
 * The Streaming index at run time (contract B 4.5 to 6): loads the generation on disk at start-up,
 * rebuilds it through [StreamingBuilder] when the library changed and the app is idle, and answers
 * the screens' queries from the summary in memory and a few lines of the files.
 *
 * It has no Catalog, Http or provider reference, so nothing it does can reach a provider: every
 * query reads files only. A query reads the summary and the title lines it needs, never a whole
 * titles.jsonl, so its memory does not grow with the library.
 *
 * Read-time rules (parental hiding and locks, the language rule, deleted sources) are applied per
 * copy on every read through [ReadRules]; nothing about them is stored in the index.
 */
class StreamingIndex(
    private val store: Store,
    private val cache: Cache,
    private val parental: Parental,
    private val syncProgress: StateFlow<SyncProgress?>,   // catalog.syncProgress
    private val cleared: StateFlow<Int>,                  // catalog.cleared
    private val indexerRevision: StateFlow<Int>,          // indexer.revision
    private val willFill: (sourceId: String) -> Boolean,  // indexer::willFill
    private val idleFor: (() -> Long)? = null,            // App.idleMs
    private val clock: () -> Long = System::currentTimeMillis,
) : StreamingQueries {
    private val statusFlow = MutableStateFlow(IndexStatus())
    override val status: StateFlow<IndexStatus> = statusFlow

    /** One build at a time (4.4). */
    private val buildMutex = Mutex()

    private val builder = StreamingBuilder(store, cache, cleared, gate = ::waitForGate)

    /** The generation queries read; replaced on each swap, null before the first and after Clear cache. */
    @Volatile
    private var loaded: Loaded? = null

    /** Guards [loaded] and [statusFlow] together, so a swap and a drop never interleave. */
    private val swapLock = Any()

    /**
     * What a saved ref that refs.bin does not place resolves to through its cached item: the
     * keys.bin hash of its title, or [NOT_FOUND]. Filled from the cache at most once per ref per
     * generation (Store position entries carry no group hint, so findByIds reads search.txt).
     */
    private val savedKeys = ConcurrentHashMap<String, SavedKey>()

    /** Set when a query found the loaded generation damaged; the run loop then refreshes at once. */
    @Volatile
    private var rebuildDue = false

    /**
     * Times a query opened refs.bin or keys.bin. Tests read it: a query's cost must not grow with
     * the number of hidden refs, and each query opens each of those files at most once.
     */
    internal val recordFileOpens = AtomicInteger()

    // ---- the worker -----------------------------------------------------------------------------

    /** Runs until cancelled: loads the generation on disk, then refreshes on the triggers of 4.5 while idle. */
    suspend fun run(): Unit = coroutineScope {
        // Start-up: what the last run built answers at once, before any build and without the gate.
        withContext(Dispatchers.IO) { adoptFromDisk() }

        // Clear cache and Reset drop the summary the moment they finish, not at the next tick.
        launch {
            cleared.collect { value -> if (loaded.let { it != null && it.clearedAt != value }) drop() }
        }

        var due = true                                  // start-up: the library may have changed while closed
        var lastProgress = syncProgress.value
        var lastRevision = indexerRevision.value
        var lastSources = store.sourcesChanged.value
        var lastCleared = cleared.value
        var lastRefresh = clock()
        while (true) {
            val progress = syncProgress.value
            if (progress != lastProgress) {
                // A sync ended: the value changed and is no longer active (a short sync may have
                // started and ended between two ticks, which still leaves a new value behind).
                if (progress != null && !progress.active) due = true
                lastProgress = progress
            }
            indexerRevision.value.let { if (it != lastRevision) { lastRevision = it; due = true } }
            store.sourcesChanged.value.let { if (it != lastSources) { lastSources = it; due = true } }
            cleared.value.let {
                if (it != lastCleared) {
                    lastCleared = it
                    drop()
                    due = true
                }
            }
            if (clock() - lastRefresh >= POLL_MS) due = true
            // A query found the loaded generation damaged: rebuild at the next idle moment, not at the next poll.
            if (rebuildDue) {
                rebuildDue = false
                due = true
            }
            if (due && gateOpen()) {
                due = false
                try {
                    refresh()
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    // A build that failed in a way it does not report (a damaged cache file it could
                    // not read) leaves the last generation answering; the next trigger tries again.
                }
                lastRefresh = clock()
            }
            delay(TICK_MS)
        }
    }

    /** One refresh now, under the build mutex (tests, and the loop). */
    suspend fun refresh(): BuildReport = buildMutex.withLock {
        setStatus { it.copy(building = true) }
        try {
            val report = try {
                builder.build()
            } catch (e: IOException) {
                // Disk full or a folder that cannot be written: the last generation keeps answering.
                setStatus { it.copy(lastError = ERROR_STORAGE) }
                return@withLock BuildReport(0, 0, merged = false, titles = 0, outOfMemory = false)
            }
            setStatus { it.copy(lastError = if (report.outOfMemory) ERROR_MEMORY else null) }
            if (report.merged || loaded == null) withContext(Dispatchers.IO) { adoptFromDisk() }
            report
        } finally {
            setStatus { it.copy(building = false) }
        }
    }

    /** The idle gate (4.6): no sync running and, in the app, no key pressed for 3 s. */
    private fun gateOpen(): Boolean {
        if (syncProgress.value?.active == true) return false
        val idle = idleFor ?: return true
        return idle() >= IDLE_MS
    }

    /** Between groups of a build: waits while the gate is closed. */
    private suspend fun waitForGate() {
        while (!gateOpen()) delay(GATE_POLL_MS)
    }

    /** Loads the generation current.txt names, when it is not the one already loaded. */
    private fun adoptFromDisk(): Loaded? {
        val clearedAt = cleared.value
        val (n, summary) = StreamingFiles.loadCurrent(cache) ?: return loaded
        synchronized(swapLock) {
            // A wipe that landed while the files were read: they are gone, keep nothing.
            if (cleared.value != clearedAt) return loaded
            val now = loaded
            if (now != null && now.n == n && now.summary.builtAt == summary.builtAt) return now
            val next = Loaded(n, summary, clearedAt, StreamingFiles.generation(cache, n))
            loaded = next
            savedKeys.clear()
            statusFlow.update { it.copy(generation = maxOf(n, it.generation + 1), ready = true) }
            return next
        }
    }

    /** Clear cache or Reset: the summary in memory goes at once, and screens see "not ready". */
    private fun drop() {
        synchronized(swapLock) {
            val had = loaded != null || statusFlow.value.ready
            loaded = null
            savedKeys.clear()
            if (had) statusFlow.update { it.copy(generation = it.generation + 1, ready = false) }
        }
    }

    private inline fun setStatus(change: (IndexStatus) -> IndexStatus) {
        synchronized(swapLock) { statusFlow.update(change) }
    }

    /** The generation to read, dropping it first when the cache was wiped under it. */
    private fun current(): Loaded? {
        val l = loaded ?: return null
        if (cleared.value != l.clearedAt) {
            drop()
            return null
        }
        return l
    }

    /**
     * Runs a query on the IO pool against the loaded generation. A file of that generation that is
     * gone because two swaps happened since the summary was read reloads current.txt once and
     * retries. A file that is gone while its generation is still the current one, or that does not
     * read back as the summary says, means the generation is damaged (a power cut before the files
     * reached the disk, a file deleted by hand): it is marked, dropped, and the next refresh merges
     * a new one. Until then every query answers `empty`, as with no generation loaded.
     */
    private suspend fun <T> read(empty: T, block: (Loaded, ReadRules) -> T): T = runInterruptible(Dispatchers.IO) {
        val first = current() ?: return@runInterruptible empty
        try {
            block(first, ReadRules(store, parental))
        } catch (e: Damaged) {
            damaged(first)
            empty
        } catch (e: Missing) {
            // Clear cache wiped the files under the read: nothing is damaged, nothing is left.
            if (cleared.value != first.clearedAt) return@runInterruptible empty
            val again = adoptFromDisk()
            if (again == null || again === first) {
                damaged(first)
                return@runInterruptible empty
            }
            if (cleared.value != again.clearedAt) return@runInterruptible empty
            try {
                block(again, ReadRules(store, parental))
            } catch (e: Missing) {
                if (cleared.value == again.clearedAt) damaged(again)
                empty
            }
        }
    }

    /**
     * Generation `l` does not read back: mark it on disk so neither this run nor the next start
     * trusts it, and stop answering from it. Only `l` itself is dropped, never a newer generation
     * a refresh adopted meanwhile.
     */
    private fun damaged(l: Loaded) {
        StreamingFiles.markDamaged(cache, l.n)
        synchronized(swapLock) {
            if (loaded !== l) return
            loaded = null
            savedKeys.clear()
            statusFlow.update { it.copy(generation = it.generation + 1, ready = false) }
        }
        rebuildDue = true
    }

    // ---- the queries ----------------------------------------------------------------------------

    override suspend fun wall(): Wall {
        val result = read<Wall?>(null) { l, rules ->
            val pending = Pending(rules)
            var anyPending = pending.syncActive
            val counts = HashMap<ServiceId, Int>()
            val tiles = HashMap<ServiceId, WallTile>()
            val views = ArrayList<View>()
            for (service in ServiceId.entries) {
                if (service.id in rules.hiddenServices) continue
                val digest = l.digest(service) ?: continue
                val view = View(l, service, digest, rules)
                views += view
                val tilePending = pending.of(view)
                if (tilePending) anyPending = true
                val tally = view.tally(withFacets = false)
                tiles[service] = WallTile(service, tally.movies, tally.series, tilePending)
            }
            itemAdjust(l, rules, views, withFacets = false) { view, tally ->
                val t = tiles.getValue(view.service)
                tiles[view.service] = t.copy(movies = t.movies - tally.movies, series = t.series - tally.series)
            }
            for ((service, tile) in tiles) counts[service] = tile.movies + tile.series
            Wall(ServiceId.wallOrder(counts).map { tiles.getValue(it) }, anyPending)
        }
        return result ?: Wall(emptyList(), pending = true)
    }

    override suspend fun rails(service: ServiceId): ServiceRails {
        val result = read<ServiceRails?>(null) { l, rules ->
            val pending = Pending(rules)
            val digest = l.digest(service)
            if (digest == null) {
                ServiceRails(service, emptyList(), 0, 0, pending = pending.syncActive, empty = true)
            } else {
                val view = View(l, service, digest, rules)
                val tally = view.tally(withFacets = true)
                itemAdjust(l, rules, listOf(view), withFacets = true) { _, minus -> tally.subtract(minus) }
                val counts = RailCounts(
                    datedMovies = tally.datedMovies,
                    datedSeries = tally.datedSeries,
                    rated = tally.rated,
                    facets = ServiceRows.ROW_FACETS.associateWith { tally.facets[it.ordinal] },
                )
                val rails = ServiceRows.rails(service, counts).map { RailInfo(it, railCount(it, tally)) }
                val empty = tally.movies + tally.series <= 0
                // An empty service while any sync runs may still get its first titles.
                val isPending = pending.of(view) || (empty && pending.syncActive)
                ServiceRails(service, rails, tally.movies.coerceAtLeast(0), tally.series.coerceAtLeast(0), isPending, empty)
            }
        }
        return result ?: ServiceRails(service, emptyList(), 0, 0, pending = true, empty = true)
    }

    override suspend fun page(service: ServiceId, rail: String, from: Int, limit: Int): TitlePage =
        read(TitlePage(emptyList(), null)) { l, rules ->
            val digest = l.digest(service)
            val total = digest?.orders?.get(rail)
            if (digest == null || total == null) return@read TitlePage(emptyList(), null)
            val view = View(l, service, digest, rules)
            val wanted = limit.coerceIn(1, STREAMING_PAGE_MAX)
            // A page never reads without end behind hidden titles: it stops and hands back a cursor.
            val budget = maxOf(wanted * 4, PAGE_SCAN_MIN)
            val facet = if (rail.startsWith(FACET_PREFIX)) ServiceFacet.parse(rail.removePrefix(FACET_PREFIX)) else null
            val order = view.orderFile(rail)
            var pos = from.coerceAtLeast(0)
            var examined = 0
            val out = ArrayList<StreamingTitle>(minOf(wanted, 64))
            view.lines().use { lines ->
                while (pos < total && out.size < wanted && examined < budget) {
                    val chunk = readOrderChunk(order, pos, minOf(ORDER_CHUNK, budget - examined), total)
                    for (offset in chunk) {
                        if (out.size >= wanted || examined >= budget) break
                        examined++
                        pos++
                        view.present(titleAt(lines, offset), facet)?.let(out::add)
                    }
                }
            }
            TitlePage(out, if (pos < total) pos else null)
        }

    /**
     * Entries of an order file from `from`, as many as asked or as are left of the `total` the
     * summary promises. A file that ends sooner is damaged: answering with what it has would hand
     * back the same cursor forever, and the header would count titles no page can reach.
     */
    private fun readOrderChunk(order: File, from: Int, count: Int, total: Int): IntArray {
        val chunk = StreamingFiles.readOrder(order, from, count) ?: throw Missing()
        if (chunk.size < minOf(count, total - from)) throw Damaged()
        return chunk
    }

    /** The title line an order or a record names. Missing or undecodable, the generation is damaged. */
    private fun titleAt(lines: TitleLines, offset: Int): TitleRow = lines.title(offset) ?: throw Damaged()

    override suspend fun continueWatching(service: ServiceId, limit: Int): List<SavedTitle> =
        saved(service, store.continueWatching(), limit)

    override suspend fun myList(service: ServiceId, limit: Int): List<SavedTitle> =
        saved(service, store.newestFirst(Store.MYLIST), limit)

    /**
     * Best-rated and newest first, interleaved, then every title by date (amended section 5). The
     * reading goes on past the heads of top and new, and then through all, while fewer than 8
     * candidates pass the read rules: a service whose newest and best-rated titles are all out by
     * the Categories language or behind a lock still has a featured title when it lists any. It
     * stops after FEATURED_SCAN_MAX entries. Among the heads it looks for 8 with a poster, as a
     * featured spot without a picture is the last resort.
     */
    override suspend fun featured(service: ServiceId): List<StreamingTitle> =
        read(emptyList()) { l, rules ->
            val digest = l.digest(service) ?: return@read emptyList()
            val view = View(l, service, digest, rules)
            val candidates = ArrayList<StreamingTitle>()
            var withPoster = 0
            var examined = 0
            val seen = HashSet<Int>()
            fun done(): Boolean = withPoster >= FEATURED_MAX || examined >= FEATURED_SCAN_MAX ||
                (candidates.size >= FEATURED_MAX && examined >= FEATURED_HEAD * 2)
            view.lines().use { lines ->
                fun consider(offset: Int) {
                    if (!seen.add(offset)) return
                    examined++
                    val t = view.present(titleAt(lines, offset), null) ?: return
                    // Never a locked title: the featured spot shows a name and a picture.
                    if (t.locked) return
                    candidates += t
                    if (t.poster.isNotEmpty()) withPoster++
                }
                val top = OrderCursor(view, ServiceRows.TOP)
                val new = OrderCursor(view, ServiceRows.NEW)
                while (!done() && !(top.ended && new.ended)) {
                    val a = top.next(ORDER_CHUNK)
                    val b = new.next(ORDER_CHUNK)
                    for (i in 0 until maxOf(a.size, b.size)) {
                        if (done()) break
                        if (i < a.size) consider(a[i])
                        if (i < b.size && !done()) consider(b[i])
                    }
                }
                // Undated, unrated titles (an M3U playlist has only these) are in all alone.
                val all = OrderCursor(view, StreamingFiles.ORDER_ALL)
                while (!done() && !all.ended) {
                    for (offset in all.next(ORDER_CHUNK)) {
                        if (done()) break
                        consider(offset)
                    }
                }
            }
            val posters = candidates.filter { it.poster.isNotEmpty() }
            (posters.ifEmpty { candidates }).take(FEATURED_MAX)
        }

    /** Reads one order file of a view chunk by chunk, checking each chunk against the summary's count. */
    private inner class OrderCursor(view: View, id: String) {
        private val file = view.orderFile(id)
        private val total = view.digest.orders[id] ?: 0
        private var pos = 0

        val ended: Boolean get() = pos >= total

        fun next(count: Int): IntArray {
            if (ended) return IntArray(0)
            val chunk = readOrderChunk(file, pos, count, total)
            pos += chunk.size
            return chunk
        }
    }

    override suspend fun servicesOf(ref: String): List<ServiceId> =
        read(emptyList()) { l, rules ->
            val p = parseRef(ref) ?: return@read emptyList()
            if (p.sourceId !in rules.sourceOrder) return@read emptyList()
            val records = Records(StreamingFiles.refsFile(l.dir)).use { it.find(StreamingFiles.refHash(ref)) }
            val out = ArrayList<ServiceId>()
            for (service in records.map { it.service }.distinct().sorted()) {
                val id = ServiceId.entries.getOrNull(service) ?: continue
                val digest = l.digest(id) ?: continue
                val view = View(l, id, digest, rules)
                // A 64-bit hash can collide: the title line must hold the ref itself. The copy must
                // also be one the lists show: a copy hidden, Hide-locked (by hand or by an adult
                // category name) or out by the language rule belongs to no service, as it is absent
                // from every list of it.
                val holds = view.lines().use { lines ->
                    records.filter { it.service == service }.any { r -> view.holdsVisible(titleAt(lines, r.offset), ref) }
                }
                if (holds) out += id
            }
            out
        }

    override suspend fun resolve(copy: TitleCopy): CatalogItem? = runInterruptible(Dispatchers.IO) {
        if (store.source(copy.sourceId) == null) return@runInterruptible null
        val groups = cache.groups(copy.sourceId, copy.kind)
        // A re-sync can move a category: the index is only trusted while its id still matches.
        val index = groups?.let { list ->
            list.firstOrNull { it.index == copy.groupIndex && it.id == copy.groupId }?.index
                ?: list.firstOrNull { it.id == copy.groupId }?.index
        }
        index?.let { cache.items(copy.sourceId, copy.kind, it)?.firstOrNull { item -> item.id == copy.id } }
            ?: cache.findByIds(copy.sourceId, copy.kind, listOf(copy.id)).firstOrNull()?.item
    }

    // ---- counts ---------------------------------------------------------------------------------

    private fun railCount(spec: RailSpec, t: Tally): Int = when {
        spec.facet != null -> t.facets[spec.facet.ordinal]
        spec.sort == RowSort.RATING -> t.rated
        spec.kind == Kind.MOVIE -> t.datedMovies
        spec.kind == Kind.SERIES -> t.datedSeries
        else -> t.datedMovies + t.datedSeries
    }.coerceAtLeast(0)

    /**
     * The item-level part of the counts (section 5's table): each title that a hidden ref, or in
     * Hide mode a locked ref, takes out of a service's counts is read once and its share handed to
     * `subtract`. Group-level rules are already in the combo counts, so a title still offered by
     * another copy loses nothing.
     */
    private fun itemAdjust(l: Loaded, rules: ReadRules, views: List<View>, withFacets: Boolean, subtract: (View, Tally) -> Unit) {
        if (views.isEmpty()) return
        val refs = rules.itemRefs()
        if (refs.isEmpty()) return
        val byService = views.associateBy { it.service.ordinal }
        // One open of refs.bin for every ref: the screens rerun this on each change of the Store.
        val found = Records(StreamingFiles.refsFile(l.dir)).use { it.find(refs.map(StreamingFiles::refHash)) }
        val hits = HashMap<Int, LinkedHashSet<Int>>()
        for (records in found.values) {
            for (rec in records) if (rec.service in byService) hits.getOrPut(rec.service) { LinkedHashSet() } += rec.offset
        }
        for ((service, offsets) in hits) {
            val view = byService.getValue(service)
            val minus = Tally()
            view.lines().use { lines ->
                // In file order: the reads move forward through titles.jsonl.
                for (offset in offsets.sorted()) view.loss(titleAt(lines, offset), withFacets, minus)
            }
            subtract(view, minus)
        }
    }

    /**
     * refs.bin or keys.bin, opened once for all of one query's lookups (records sorted by hash as a
     * signed Long, then service; the layout StreamingFiles.findRecords reads). Each lookup reads a
     * whole block of records instead of one value per seek, and many lookups read the file once
     * from start to end instead, whichever reads less.
     */
    private inner class Records(file: File) : Closeable {
        private val raf: RandomAccessFile = try {
            RandomAccessFile(file, "r")
        } catch (e: IOException) {
            throw Missing()
        }
        private val total: Long

        /** One block of records and one hash, reused by every lookup of this query. */
        private val block = ByteArray(BLOCK_RECORDS * RECORD_BYTES)
        private val value = ByteArray(8)

        init {
            recordFileOpens.incrementAndGet()
            val length = try {
                raf.length()
            } catch (e: IOException) {
                raf.close()
                throw Missing()
            }
            // A torn record means the file is not the one the build wrote.
            if (length % RECORD_BYTES != 0L) {
                raf.close()
                throw Damaged()
            }
            total = length / RECORD_BYTES
        }

        /** The records of each hash found; a hash with none is absent from the map. */
        fun find(hashes: Collection<Long>): Map<Long, List<IndexRecord>> {
            if (hashes.isEmpty() || total == 0L) return emptyMap()
            val sorted = hashes.toLongArray().also { it.sort() }.distinct()
            val blocks = (total + BLOCK_RECORDS - 1) / BLOCK_RECORDS
            // A search reads about log2(blocks) single values and one block; a scan reads every block.
            val perSearch = 64 - java.lang.Long.numberOfLeadingZeros(blocks) + 1
            return try {
                if (sorted.size.toLong() * perSearch >= blocks) {
                    scan(sorted)
                } else {
                    buildMap { for (h in sorted) search(h).takeIf { it.isNotEmpty() }?.let { put(h, it) } }
                }
            } catch (e: IOException) {
                throw Missing()
            }
        }

        fun find(hash: Long): List<IndexRecord> = find(listOf(hash))[hash].orEmpty()

        private fun scan(sorted: List<Long>): Map<Long, List<IndexRecord>> {
            val out = HashMap<Long, MutableList<IndexRecord>>()
            var next = 0
            var start = 0L
            val buf = block
            while (start < total && next < sorted.size) {
                val n = minOf(BLOCK_RECORDS.toLong(), total - start).toInt()
                raf.seek(start * RECORD_BYTES)
                raf.readFully(buf, 0, n * RECORD_BYTES)
                for (i in 0 until n) {
                    val hash = longAt(buf, i * RECORD_BYTES)
                    while (next < sorted.size && sorted[next] < hash) next++
                    if (next >= sorted.size) break
                    if (sorted[next] == hash) out.getOrPut(hash) { ArrayList(2) } += recordAt(buf, i * RECORD_BYTES)
                }
                start += n
            }
            return out
        }

        private fun search(hash: Long): List<IndexRecord> {
            var lo = 0L
            var hi = total
            while (hi - lo > BLOCK_RECORDS) {
                val mid = (lo + hi) ushr 1
                raf.seek(mid * RECORD_BYTES)
                raf.readFully(value)
                if (longAt(value, 0) < hash) lo = mid + 1 else hi = mid
            }
            // The first record not below `hash` is in [lo, hi]; its equals follow it, rarely past one block.
            val out = ArrayList<IndexRecord>(2)
            val buf = block
            var start = lo
            while (start < total) {
                val n = minOf(BLOCK_RECORDS.toLong(), total - start).toInt()
                raf.seek(start * RECORD_BYTES)
                raf.readFully(buf, 0, n * RECORD_BYTES)
                for (i in 0 until n) {
                    val h = longAt(buf, i * RECORD_BYTES)
                    if (h > hash) return out
                    if (h == hash) out += recordAt(buf, i * RECORD_BYTES)
                }
                start += n
            }
            return out
        }

        override fun close() = raf.close()
    }

    // ---- Continue watching and My List ----------------------------------------------------------

    /** A saved list's entries that belong to `service`, newest first, one per title. */
    private suspend fun saved(service: ServiceId, entries: List<Entry>, limit: Int): List<SavedTitle> =
        read(emptyList()) { l, rules ->
            val digest = l.digest(service) ?: return@read emptyList()
            val view = View(l, service, digest, rules)
            val wanted = limit.coerceIn(1, STREAMING_PAGE_MAX)
            val considered = entries.take(SAVED_SCAN_MAX)
            val targets = considered.map { target(it, rules) }
            view.lines().use { lines ->
                // By ref first: the saved copy, or for an episode its series, sits in this service.
                // One open of refs.bin for every entry.
                val rows = arrayOfNulls<TitleRow>(considered.size)
                val byRef = Records(StreamingFiles.refsFile(l.dir)).use { records ->
                    records.find(targets.mapNotNullTo(HashSet()) { it?.let { t -> StreamingFiles.refHash(t.ref) } })
                }
                for (i in considered.indices) {
                    val t = targets[i] ?: continue
                    val records = byRef[StreamingFiles.refHash(t.ref)] ?: continue
                    for (rec in records) {
                        if (rec.service != service.ordinal) continue
                        val row = titleAt(lines, rec.offset)
                        if (view.holds(row, t.ref)) {
                            rows[i] = row
                            break
                        }
                    }
                }
                // Then by title for the newest ones it did not place: the same film saved from a
                // category that feeds no service still belongs to the service that offers it.
                val missing = (0 until minOf(considered.size, SAVED_KEY_MAX)).filter { rows[it] == null && targets[it] != null }
                if (missing.isNotEmpty()) {
                    fillSavedKeys(missing.map { considered[it] to targets[it]!! })
                    val keys = missing.mapNotNull { i -> savedKeys[targets[i]!!.ref]?.takeIf { it !== NOT_FOUND }?.let { i to it } }
                    if (keys.isNotEmpty()) {
                        val byKey = Records(StreamingFiles.keysFile(l.dir)).use { records -> records.find(keys.mapTo(HashSet()) { it.second.hash }) }
                        for ((i, key) in keys) {
                            val t = targets[i]!!
                            val records = byKey[key.hash] ?: continue
                            val candidates = records.filter { it.service == service.ordinal }
                                .map { titleAt(lines, it.offset) }
                                .filter { it.k == t.kind }
                            rows[i] = pick(candidates, key)
                        }
                    }
                }
                val out = ArrayList<SavedTitle>()
                val seen = HashSet<String>()
                for (i in considered.indices) {
                    if (out.size >= wanted) break
                    val row = rows[i] ?: continue
                    val entry = considered[i]
                    val t = targets[i]!!
                    val title = view.present(row, null, prefer = t.ref) ?: continue
                    // The entry's own copy answers for the entry, not the title's other copies:
                    // the progress and the episode label are that copy's (amended section 5).
                    val own = ownCopy(view, row, entry, t, rules)
                    if (own.verdict == ReadRules.SavedVerdict.HIDDEN) continue
                    // Two episodes of one series, or one film saved from two playlists, are one card.
                    if (!seen.add(title.key)) continue
                    out += when {
                        own.verdict == ReadRules.SavedVerdict.LOCKED -> SavedTitle(entry, lockedTitle(title, own.copy), progress = 0f, label = "")
                        title.locked -> SavedTitle(entry, title, progress = 0f, label = "")
                        else -> SavedTitle(entry, title, progress(entry), entry.e ?: "")
                    }
                }
                out
            }
        }

    /** What the parental rules make of a saved entry's own copy, and that copy. */
    private class OwnCopy(val verdict: ReadRules.SavedVerdict, val copy: TitleCopy)

    /**
     * The entry's own copy under the parental rules: the entry's ref and, for an episode, its
     * series ref, with the group of the copy that holds the ref. In this service's title row when
     * the ref placed it there (a ref listed in two categories is shown when either group shows it,
     * locked only when both lock it), else the cached group found when the title was matched by
     * name, from a category that feeds no service.
     */
    private fun ownCopy(view: View, row: TitleRow, entry: Entry, t: Target, rules: ReadRules): OwnCopy {
        val refs = if (entry.r == t.ref) listOf(t.ref) else listOf(entry.r, t.ref)
        val held = view.groupsHolding(row, t.ref)
        if (held.isEmpty()) {
            val key = savedKeys[t.ref]
            val copy = TitleCopy(t.sourceId, t.kind, t.id, key?.groupId ?: "", key?.groupIndex ?: -1, key?.groupName ?: "")
            return OwnCopy(rules.savedVerdict(refs, t.sourceId, t.kind, copy.groupName), copy)
        }
        var locked: TitleCopy? = null
        var shown: TitleCopy? = null
        for (g in held) {
            val copy = TitleCopy(t.sourceId, t.kind, t.id, g.id, g.gi, g.n)
            when (rules.savedVerdict(refs, t.sourceId, t.kind, g.n)) {
                ReadRules.SavedVerdict.SHOWN -> if (shown == null) shown = copy
                ReadRules.SavedVerdict.LOCKED -> if (locked == null) locked = copy
                ReadRules.SavedVerdict.HIDDEN -> {}
            }
        }
        return when {
            shown != null -> OwnCopy(ReadRules.SavedVerdict.SHOWN, shown)
            locked != null -> OwnCopy(ReadRules.SavedVerdict.LOCKED, locked)
            else -> OwnCopy(ReadRules.SavedVerdict.HIDDEN, TitleCopy(t.sourceId, t.kind, t.id, "", -1, ""))
        }
    }

    /**
     * The title behind the padlock, opening through the entry's own copy: the PIN check reads that
     * copy's ref and group, which are what lock it. Nothing else of the title leaves the index.
     */
    private fun lockedTitle(title: StreamingTitle, copy: TitleCopy): StreamingTitle =
        StreamingTitle(title.service, title.kind, title.key, "", "", "", "", 0, null, locked = true, copy = copy, copies = title.copies)

    /** What a saved entry points at in the index: the ref itself, or an episode's series. */
    private class Target(val ref: String, val sourceId: String, val kind: String, val id: String)

    private fun target(entry: Entry, rules: ReadRules): Target? {
        val p = parseRef(entry.r) ?: return null
        val (ref, item) = when (p.kind) {
            Kind.MOVIE, Kind.SERIES -> entry.r to p
            Kind.EPISODE -> {
                val s = parseRef(entry.s) ?: return null
                if (s.kind != Kind.SERIES) return null
                entry.s!! to s
            }
            else -> return null
        }
        if (item.sourceId !in rules.sourceOrder) return null
        return Target(ref, item.sourceId, item.kind, item.id)
    }

    /**
     * Fills [savedKeys] for refs it has no answer for, from the cache only: the entry's group hint
     * when it has one, else one findByIds per (source, kind). The saved 40-character name is never
     * used; the cached item's full name is.
     */
    private fun fillSavedKeys(wanted: List<Pair<Entry, Target>>) {
        val open = wanted.filter { (_, t) -> savedKeys[t.ref] == null }
        if (open.isEmpty()) return
        val rest = LinkedHashMap<Pair<String, String>, MutableList<Target>>()
        // The group lists, read once per (source, kind): the saved copy's group is what its locks and hides key on.
        val groupLists = HashMap<Pair<String, String>, List<Group>>()
        for ((entry, t) in open) {
            val g = entry.g
            val item = if (g != null && t.ref == entry.r) cache.items(t.sourceId, t.kind, g)?.firstOrNull { it.id == t.id } else null
            if (item != null && g != null) {
                // Indexed by position, as Cache.findByIds reads it.
                val group = groupLists.getOrPut(t.sourceId to t.kind) { cache.groups(t.sourceId, t.kind) ?: emptyList() }.getOrNull(g)
                savedKeys[t.ref] = keyOf(t, item, group?.name ?: "", g)
            } else {
                rest.getOrPut(t.sourceId to t.kind) { ArrayList() } += t
            }
        }
        for ((at, targets) in rest) {
            val hits = cache.findByIds(at.first, at.second, targets.map { it.id }.distinct()).associateBy { it.item.id }
            for (t in targets) savedKeys[t.ref] = hits[t.id]?.let { keyOf(t, it.item, it.group, it.groupIndex) } ?: NOT_FOUND
        }
    }

    private fun keyOf(t: Target, item: CatalogItem, groupName: String, groupIndex: Int): SavedKey {
        val year = when (item) {
            is Movie -> item.year
            is Series -> item.year
            is Channel -> return NOT_FOUND
        }
        val name = TitleRules.name(item.name)
        val input = TitleMerge.keyInput(name, t.ref, year)
        // A name with no letters keys on its own ref, which refs.bin already answered.
        if (input.base.startsWith(TitleRules.TAG_SEPARATOR)) return NOT_FOUND
        return SavedKey(
            StreamingFiles.keyHash(t.kind, input.base), if (input.year > 0) input.year else input.pyear, input.base, input.tag,
            groupName = groupName, groupId = item.groupId, groupIndex = groupIndex,
        )
    }

    /** The title a saved key names among same-kind lines of its block: the only one, or the one of its year. */
    private fun pick(candidates: List<TitleRow>, key: SavedKey): TitleRow? {
        if (candidates.size <= 1) return candidates.firstOrNull()
        val sameYear = candidates.filter { it.y == key.year }
        if (sameYear.size <= 1) return sameYear.firstOrNull()
        val exact = if (key.tag == null) key.base else key.base + TitleRules.TAG_SEPARATOR + key.tag
        return sameYear.firstOrNull { it.key == exact } ?: sameYear.first()
    }

    private fun progress(entry: Entry): Float {
        val p = entry.p ?: return 0f
        val d = entry.d ?: return 0f
        if (p <= 0 || d <= 0) return 0f
        return (p.toFloat() / d).coerceIn(0f, 1f)
    }

    // ---- one service of one generation, under one call's rules -----------------------------------

    /** Counts of visible titles, or the share one title takes out of them. */
    private class Tally {
        var movies = 0
        var series = 0
        var datedMovies = 0
        var datedSeries = 0
        var rated = 0
        val facets = IntArray(ServiceFacet.entries.size)

        fun add(kind: String, n: Int, dated: Int, rated: Int) {
            if (kind == Kind.SERIES) {
                series += n
                datedSeries += dated
            } else {
                movies += n
                datedMovies += dated
            }
            this.rated += rated
        }

        fun subtract(o: Tally) {
            movies -= o.movies
            series -= o.series
            datedMovies -= o.datedMovies
            datedSeries -= o.datedSeries
            rated -= o.rated
            for (i in facets.indices) facets[i] -= o.facets[i]
        }
    }

    private inner class View(val l: Loaded, val service: ServiceId, val digest: ServiceDigest, val rules: ReadRules) {
        private val groups = digest.groups
        private val sourceIds: Array<String?> = Array(groups.size) { l.summary.sources.getOrNull(groups[it].s) }

        /** The group-level rule per group ordinal, read once per call. */
        private val groupVisible = BooleanArray(groups.size) { i -> sourceIds[i]?.let { rules.groupVisible(groups[i], it) } == true }

        fun titlesFile(): File = StreamingFiles.titlesFile(l.dir, service.id)

        fun orderFile(id: String): File = StreamingFiles.orderFile(l.dir, service.id, id)

        fun lines(): TitleLines = try {
            TitleLines(titlesFile())
        } catch (e: IOException) {
            throw Missing()
        }

        /** Combo counts under the group-level rules (section 6, Counts). */
        fun tally(withFacets: Boolean): Tally {
            val t = Tally()
            val facetGroups = if (withFacets) facetGroups() else null
            for (combo in digest.combos) {
                val list = if (rules.englishOnly) combo.ge else combo.g
                if (list.none { groupVisible.getOrElse(it) { false } }) continue
                t.add(combo.k, combo.n, combo.dated, combo.rated)
                if (facetGroups != null) {
                    for (f in ServiceRows.ROW_FACETS) {
                        val of = facetGroups[f.ordinal]
                        if (list.any { it in of }) t.facets[f.ordinal] += combo.n
                    }
                }
            }
            return t
        }

        /** Per facet, the visible groups that carry it (a Dolby Vision group counts as 4K). */
        private fun facetGroups(): Array<Set<Int>> = Array(ServiceFacet.entries.size) { fi ->
            val facet = ServiceFacet.entries[fi]
            groups.indices.filterTo(HashSet()) { groupVisible[it] && ServiceRows.hasFacet(FacetSet(groups[it].f), facet) }
        }

        /**
         * What the item-level rules take away from one title's share of the counts: the title (and
         * its dated and rated marks) when no copy is left, each facet no remaining copy carries.
         */
        fun loss(row: TitleRow, withFacets: Boolean, into: Tally) {
            var before = false
            var after = false
            var beforeFacets = 0
            var afterFacets = 0
            for (c in row.c) {
                if (!groupVisible.getOrElse(c.g) { false }) continue
                if (rules.englishOnly && c.ne) continue
                val f = groups[c.g].f
                before = true
                beforeFacets = beforeFacets or f
                if (rules.itemVisible(c, sourceIds[c.g]!!, row.k)) {
                    after = true
                    afterFacets = afterFacets or f
                }
            }
            if (!before) return
            if (!after) {
                val preferred = row.c.first()
                into.add(row.k, 1, if (preferred.a > 0) 1 else 0, if (TitleRules.rating(preferred.r) != null) 1 else 0)
            }
            if (withFacets) {
                for (facet in ServiceRows.ROW_FACETS) {
                    val had = ServiceRows.hasFacet(FacetSet(beforeFacets), facet)
                    val has = after && ServiceRows.hasFacet(FacetSet(afterFacets), facet)
                    if (had && !has) into.facets[facet.ordinal]++
                }
            }
        }

        /** True when one of the title's copies is this ref. */
        fun holds(row: TitleRow, target: String): Boolean = row.c.any { c ->
            sourceIds.getOrNull(c.g)?.let { ref(it, row.k, c.i) == target } == true
        }

        /** The groups of the title's copies that are this ref: usually one, two when a category repeats it. */
        fun groupsHolding(row: TitleRow, target: String): List<GroupRow> = row.c.mapNotNull { c ->
            val source = sourceIds.getOrNull(c.g) ?: return@mapNotNull null
            if (ref(source, row.k, c.i) == target) groups[c.g] else null
        }.distinct()

        /** [holds], counting only a copy the read rules let a list show (section 6). */
        fun holdsVisible(row: TitleRow, target: String): Boolean = row.c.any { c ->
            val source = sourceIds.getOrNull(c.g)
            source != null && ref(source, row.k, c.i) == target &&
                groupVisible.getOrElse(c.g) { false } && rules.itemVisible(c, source, row.k)
        }

        /**
         * The title as a list shows it, or null when no copy is visible (or, for a facet rail, no
         * visible copy sits in a group of that facet). The shown copy is the visible one with the
         * lowest (locked, rank, ref); `prefer` (a saved entry's own ref) wins among equals in the
         * locked flag, so Continue watching opens the copy it has a position for.
         */
        fun present(row: TitleRow, facet: ServiceFacet?, prefer: String? = null): StreamingTitle? {
            var best: CopyRow? = null
            var bestSource = ""
            var bestLocked = true
            var bestPreferred = false
            var bestRank = Long.MAX_VALUE
            var bestRef = ""
            var inFacet = facet == null
            var refs: HashSet<String>? = null
            var visible = 0
            for (c in row.c) {
                val g = groups.getOrNull(c.g) ?: continue
                val source = sourceIds[c.g] ?: continue
                if (!groupVisible[c.g] || !rules.itemVisible(c, source, row.k)) continue
                if (facet != null && ServiceRows.hasFacet(FacetSet(g.f), facet)) inFacet = true
                val r = ref(source, row.k, c.i)
                // A ref listed in two categories of the service is one copy.
                if (refs == null) refs = HashSet(4)
                if (refs.add(r)) visible++
                val locked = rules.locked(c, g, source, row.k)
                val preferred = r == prefer
                val rank = rules.rank(c, g, source)
                val better = best == null || when {
                    locked != bestLocked -> !locked
                    preferred != bestPreferred -> preferred
                    rank != bestRank -> rank < bestRank
                    else -> r < bestRef
                }
                if (better) {
                    best = c
                    bestSource = source
                    bestLocked = locked
                    bestPreferred = preferred
                    bestRank = rank
                    bestRef = r
                }
            }
            val shown = best ?: return null
            if (!inFacet) return null
            val g = groups[shown.g]
            val copy = TitleCopy(bestSource, row.k, shown.i, g.id, g.gi, g.n)
            val key = "${row.k}|${row.key}|${row.y}"
            // Only when every visible copy is locked does the title go behind the PIN; then nothing
            // of it leaves the index but what opening it through the PIN needs (ruling 4).
            if (bestLocked) {
                return StreamingTitle(service, row.k, key, "", "", "", "", 0, null, locked = true, copy = copy, copies = visible)
            }
            val year = when {
                row.y > 0 -> row.y.toString()
                shown.py > 0 -> shown.py.toString()
                else -> ""
            }
            return StreamingTitle(
                service = service,
                kind = row.k,
                key = key,
                name = row.n,
                year = year,
                poster = shown.p,
                rating = shown.r,
                added = shown.a,
                badge = FacetSet(g.f).badge(),
                locked = false,
                copy = copy,
                copies = visible,
            )
        }
    }

    /** Which services and sources may still fill in: asks willFill once per source per call. */
    private inner class Pending(private val rules: ReadRules) {
        private val active: SyncProgress? = syncProgress.value?.takeIf { it.active }
        private val fills = HashMap<String, Boolean>()

        val syncActive: Boolean get() = active != null

        /** A feeding category is still unknown and its source's sync or background pass can fill it. */
        fun of(view: View): Boolean = view.digest.groups.any { g ->
            if (g.st != StreamingFiles.UNKNOWN) return@any false
            val source = view.l.summary.sources.getOrNull(g.s) ?: return@any false
            if (source !in rules.sourceOrder) return@any false
            active?.sourceId == source || fills.getOrPut(source) { willFill(source) }
        }
    }

    /** One loaded generation: its number, its summary, the cleared value it was loaded under, its folder. */
    private class Loaded(val n: Int, val summary: IndexSummary, val clearedAt: Int, val dir: File) {
        private val byService = summary.services.associateBy { it.id }

        fun digest(service: ServiceId): ServiceDigest? = byService[service.id]
    }

    /**
     * A saved title's place in keys.bin: the hash of its block, its year, and its base and tag to
     * break ties. The group is the saved copy's own cached category, which feeds no service.
     */
    private class SavedKey(
        val hash: Long,
        val year: Int,
        val base: String,
        val tag: String?,
        val groupName: String = "",
        val groupId: String = "",
        val groupIndex: Int = -1,
    )

    /** A file of the generation being read is gone: reload current.txt once and retry. */
    private class Missing : IOException() {
        override fun fillInStackTrace(): Throwable = this
    }

    /** A file of the generation does not read back as its summary says: the generation is damaged. */
    private class Damaged : IOException() {
        override fun fillInStackTrace(): Throwable = this
    }

    private companion object {
        val NOT_FOUND = SavedKey(0, 0, "", null)

        const val ERROR_STORAGE = "storage"
        const val ERROR_MEMORY = "memory"

        const val TICK_MS = 1000L
        const val POLL_MS = 60_000L
        const val IDLE_MS = 3000L
        const val GATE_POLL_MS = 500L

        /** Order entries a page examines at least before it hands back a cursor (section 5). */
        const val PAGE_SCAN_MIN = 200
        const val ORDER_CHUNK = 64

        const val FEATURED_HEAD = 60
        const val FEATURED_MAX = 8

        /** Order entries featured() examines at most, across top, new and all (amended section 5). */
        const val FEATURED_SCAN_MAX = 600

        const val RECORD_BYTES = StreamingFiles.RECORD_BYTES

        /** Records read at once from refs.bin or keys.bin: 6.5 KB. */
        const val BLOCK_RECORDS = 512

        /** Saved entries looked at per call, and how many of the newest may be matched by title. */
        const val SAVED_SCAN_MAX = 400
        const val SAVED_KEY_MAX = 100

        val FACET_PREFIX = ServiceRows.FACET_PREFIX

        /** A big-endian Long, as the builder's DataOutputStream wrote it. */
        fun longAt(b: ByteArray, at: Int): Long {
            var v = 0L
            for (i in 0 until 8) v = (v shl 8) or (b[at + i].toLong() and 0xff)
            return v
        }

        /** The service byte and title offset after a record's hash. */
        fun recordAt(b: ByteArray, at: Int): IndexRecord {
            val service = b[at + 8].toInt() and 0xff
            val offset = ((b[at + 9].toInt() and 0xff) shl 24) or ((b[at + 10].toInt() and 0xff) shl 16) or
                ((b[at + 11].toInt() and 0xff) shl 8) or (b[at + 12].toInt() and 0xff)
            return IndexRecord(service, offset)
        }
    }
}

data class BuildReport(val partsBuilt: Int, val partsDeleted: Int, val merged: Boolean, val titles: Int, val outOfMemory: Boolean)
