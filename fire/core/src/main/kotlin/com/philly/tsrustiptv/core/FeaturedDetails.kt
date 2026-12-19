// Stub: slice B3 fills FeaturedDetails (the rest gate and its one polite request, contract B section 7) and removes this line; FEATURED_REST_MS, FeaturedInfo and FeaturedQueries stay as they are.
package com.philly.tsrustiptv.core

const val FEATURED_REST_MS = 1500L

data class FeaturedInfo(
    val plot: String = "",
    val backdrop: String = "",
    val genre: String = "",
    val year: String = "",
    val rating: String = "",
    val durationSecs: Int = 0,      // MovieInfo.duration (seconds); 0 for a series or when unknown
    val seasons: Int = 0,           // SeriesInfo.seasons.size; 0 for a movie
)

/** What screens call for a featured title's details (App.featured). FeaturedDetails is the real one; the debug sample is the other. */
interface FeaturedQueries {
    suspend fun cached(title: StreamingTitle): FeaturedInfo?
    suspend fun afterRest(title: StreamingTitle): FeaturedInfo?
}

class FeaturedDetails(
    private val catalog: Catalog,
    private val cache: Cache,
    private val parental: Parental,
    private val store: Store,
    private val restMs: Long = FEATURED_REST_MS,
) : FeaturedQueries {
    /** Details already cached (Cache.readMovieInfo / readSeriesInfo); never queues; null for a locked title. */
    override suspend fun cached(title: StreamingTitle): FeaturedInfo? = null

    /**
     * Call the moment focus lands on the featured title and the entrance has ended, from a
     * coroutine the screen cancels when focus leaves or the screen stops. Returns null, with no
     * request, for a locked title (title.locked, or Parental.isLocked on its copy while the session
     * is locked), for an M3U copy, and for a ref already asked this session. Else answers the cached
     * details, or waits restMs and then makes one polite request: catalog.movieInfo /
     * seriesInfo(..., polite = true).
     */
    override suspend fun afterRest(title: StreamingTitle): FeaturedInfo? = null
}
