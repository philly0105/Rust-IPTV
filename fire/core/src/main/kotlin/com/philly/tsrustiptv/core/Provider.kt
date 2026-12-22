// What a source type implements (docs/design.md, Catalog worker): plain blocking functions the
// Catalog calls on its own dispatcher, one at a time. Providers write catalogs only through the
// Cache and reach the network only through the Http they are given.
package com.philly.tsrustiptv.core

/** What every provider call gets besides the source. */
class ProviderEnv(val http: Http, val cache: Cache, val store: Store)

/**
 * A sync's progress: `stage` is connect, live, movie or series. Call it at least every few hundred
 * items; the Catalog publishes it as `syncProgress`.
 */
fun interface SyncReporter {
    fun report(stage: String, done: Int, total: Int)
}

/** What `streamUrl` is asked: catch-up sets `start` (Unix seconds) and `duration` (seconds). */
data class StreamRequest(
    /** live, movie or episode. */
    val kind: String,
    val item: Playable,
    val start: Long? = null,
    val duration: Int? = null,
)

/** One source type. Errors are answers (`err(ErrorCode.AUTH)`), never exceptions. */
interface Provider {
    /**
     * True when `streamUrl` builds the address without a request (Xtream, M3U, demo). The Catalog
     * then answers it without waiting behind a sync.
     */
    val streamUrlIsLocal: Boolean get() = false

    /** False when series info must be rebuilt on every call instead of cached (M3U). */
    val cachesSeriesInfo: Boolean get() = true

    /** Fetches the catalog and commits it through `env.cache.beginSync`. Answers the counts. */
    fun sync(source: Source, env: ProviderEnv, progress: SyncReporter): Outcome<Counts>

    fun movieInfo(source: Source, id: String, env: ProviderEnv): Outcome<MovieInfo>

    fun seriesInfo(source: Source, id: String, env: ProviderEnv): Outcome<SeriesInfo>

    fun streamUrl(source: Source, request: StreamRequest, env: ProviderEnv): Outcome<StreamAddress>

    /** The account's state, or Ok(null) for a source type without accounts. */
    fun account(source: Source, env: ProviderEnv): Outcome<Account?>

    /** The provider's own listing for one channel, for the guide. */
    fun shortEpg(source: Source, channel: Channel, env: ProviderEnv): Outcome<List<Programme>>

    /**
     * Fetches one on-demand group (a catalog whose meta says `lazy`), writes it with
     * `env.cache.writeLazyItems` and answers its items. Only providers that sync lazily need it.
     */
    fun loadGroup(source: Source, kind: String, groupIndex: Int, env: ProviderEnv): Outcome<List<CatalogItem>> =
        err(ErrorCode.NOT_FOUND, "no such group")

    /**
     * Fetches an on-demand group that has its items once more, and puts them in the place of the
     * old ones when they differ and are to be believed. Answers how many there are then, null
     * when the old ones stand.
     */
    fun loadAgain(source: Source, kind: String, groupIndex: Int, env: ProviderEnv): Outcome<Int?> = Outcome.Ok(null)

    /** Refresh: the next [indexWhole] of every kind goes to the provider, whatever is kept of the last. */
    fun askListsAgain(source: Source, env: ProviderEnv) {}

    /**
     * Brings every on-demand group of a kind up to one request for the kind's whole list (the
     * background index): writes those without items and the ones whose items differ. Answers how
     * many groups were written.
     */
    fun indexWhole(source: Source, kind: String, env: ProviderEnv): Outcome<Int> =
        err(ErrorCode.UNSUPPORTED, "no whole-list index")
}

/** A source type that isn't built yet: every call answers UNSUPPORTED. */
open class UnsupportedProvider : Provider {
    private val no = err(ErrorCode.UNSUPPORTED, "source type not supported")
    override fun sync(source: Source, env: ProviderEnv, progress: SyncReporter): Outcome<Counts> = no
    override fun movieInfo(source: Source, id: String, env: ProviderEnv): Outcome<MovieInfo> = no
    override fun seriesInfo(source: Source, id: String, env: ProviderEnv): Outcome<SeriesInfo> = no
    override fun streamUrl(source: Source, request: StreamRequest, env: ProviderEnv): Outcome<StreamAddress> = no
    override fun account(source: Source, env: ProviderEnv): Outcome<Account?> = no
    override fun shortEpg(source: Source, channel: Channel, env: ProviderEnv): Outcome<List<Programme>> = no
}

/** Maps `source.type` to its provider. */
class ProviderRegistry(private val providers: Map<String, Provider>) {
    private val unsupported = UnsupportedProvider()

    fun get(type: String): Provider = providers[type] ?: unsupported

    /** This registry plus [extra] (the debug build's demo types); an extra type replaces one of the same name. */
    fun with(extra: Map<String, Provider>): ProviderRegistry =
        if (extra.isEmpty()) this else ProviderRegistry(providers + extra)

    companion object {
        /** Every source type of the app: demo, xtream, stalker and m3u. */
        fun default(): ProviderRegistry = ProviderRegistry(
            mapOf(
                "demo" to DemoProvider,
                "xtream" to XtreamProvider,
                "stalker" to StalkerProvider,
                "m3u" to M3uProvider,
            ),
        )
    }
}

/**
 * Search across sources (`Search.kt`, home area). The Catalog calls it for `Catalog.search`.
 * `keep(ref, groupName)` refuses results parental controls or the Categories setting hide; apply
 * it before the per-kind limit so a page never comes back short.
 */
fun interface SearchEngine {
    fun search(query: String, sources: List<Source>, limit: Int, cache: Cache, keep: (ref: String, groupName: String) -> Boolean): List<ItemHit>
}
