// Stub: slice B3 fills StreamingIndex (start-up load, worker loop, refresh, queries, contract B 4.5 to 6) and removes this line; the data classes and the interface stay as they are.
package com.philly.tsrustiptv.core

import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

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
    // Until B3 lands the stub answers "nothing built yet, still loading", which is true: App runs
    // it from start-up, so none of these may throw.
    private val statusFlow = MutableStateFlow(IndexStatus())
    override val status: StateFlow<IndexStatus> = statusFlow

    /** Runs until cancelled: loads the generation on disk, then refreshes on the triggers of 4.5 while idle. */
    suspend fun run() {
        awaitCancellation()
    }

    /** One refresh now, under the build mutex (tests, and the loop). */
    suspend fun refresh(): BuildReport = TODO("B3")

    override suspend fun wall(): Wall = Wall(emptyList(), pending = true)

    override suspend fun rails(service: ServiceId): ServiceRails =
        ServiceRails(service, emptyList(), 0, 0, pending = true, empty = true)

    override suspend fun page(service: ServiceId, rail: String, from: Int, limit: Int): TitlePage =
        TitlePage(emptyList(), null)

    override suspend fun continueWatching(service: ServiceId, limit: Int): List<SavedTitle> = emptyList()

    override suspend fun myList(service: ServiceId, limit: Int): List<SavedTitle> = emptyList()

    override suspend fun featured(service: ServiceId): List<StreamingTitle> = emptyList()

    override suspend fun servicesOf(ref: String): List<ServiceId> = emptyList()

    override suspend fun resolve(copy: TitleCopy): CatalogItem? = null
}

data class BuildReport(val partsBuilt: Int, val partsDeleted: Int, val merged: Boolean, val titles: Int, val outOfMemory: Boolean)
