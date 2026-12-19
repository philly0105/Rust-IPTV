// A featured title's details (streaming area, contract B section 7): the plot, backdrop and the
// rest of what the hero area shows beside the name. Opening a service asks the provider nothing;
// only once focus has rested on the featured title does this gate make one polite request, queued
// behind every other provider call so it never delays a Play press or cancels the background pass.
// The rest timer lives here and only here, so the JVM tests count every request it can make.
package com.philly.tsrustiptv.core

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.runInterruptible
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.util.concurrent.ConcurrentHashMap

/** How long focus rests on the featured title before its details are asked for (ruling 10). */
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
    /** One request at a time: a second featured title waits for the first instead of queueing beside it. */
    private val requestMutex = Mutex()

    /** Refs whose request was answered (or failed for good) this session: never asked twice. */
    private val asked: MutableSet<String> = ConcurrentHashMap.newKeySet()

    /** Details already cached (Cache.readMovieInfo / readSeriesInfo); never queues; null for a locked title. */
    override suspend fun cached(title: StreamingTitle): FeaturedInfo? {
        if (isLocked(title)) return null
        val copy = title.copy
        if (store.source(copy.sourceId) == null) return null
        return runInterruptible(Dispatchers.IO) {
            when (copy.kind) {
                Kind.MOVIE -> cache.readMovieInfo(copy.sourceId, copy.id)?.let(::infoOf)
                Kind.SERIES -> cache.readSeriesInfo(copy.sourceId, copy.id)?.let(::infoOf)
                else -> null
            }
        }
    }

    /**
     * Call the moment focus lands on the featured title and the entrance has ended, from a
     * coroutine the screen cancels when focus leaves or the screen stops. Returns null, with no
     * request, for a locked title (title.locked, or Parental.isLocked on its copy while the session
     * is locked), for an M3U copy, and for a ref already asked this session. Else answers the cached
     * details, or waits restMs and then makes one polite request: catalog.movieInfo /
     * seriesInfo(..., polite = true).
     */
    override suspend fun afterRest(title: StreamingTitle): FeaturedInfo? {
        if (!mayAsk(title)) return null
        cached(title)?.let { return it }
        // Cancelling here (focus moved on) makes no request and leaves the ref free to ask later.
        delay(restMs)
        return requestMutex.withLock {
            // Checked again: a lock may have been set or the PIN session ended during the rest, and
            // another call for the same title may have answered while this one waited its turn.
            if (isLocked(title)) return@withLock null
            cached(title)?.let { return@withLock it }
            if (!mayAsk(title)) return@withLock null
            val copy = title.copy
            val out: Outcome<FeaturedInfo> = when (copy.kind) {
                Kind.MOVIE -> catalog.movieInfo(copy.sourceId, copy.id, polite = true).map(::infoOf)
                Kind.SERIES -> catalog.seriesInfo(copy.sourceId, copy.id, polite = true).map(::infoOf)
                else -> return@withLock null
            }
            when (out) {
                is Outcome.Ok -> {
                    asked += copy.ref
                    out.data
                }
                // Gave way (Clear cache): not asked, so coming back to the title asks again.
                is Outcome.Err -> {
                    if (out.code != ErrorCode.CANCELLED) asked += copy.ref
                    null
                }
            }
        }
    }

    /** Not locked, of a saved non-M3U source, of a kind with details, and not asked yet. */
    private fun mayAsk(title: StreamingTitle): Boolean {
        if (isLocked(title)) return false
        val copy = title.copy
        if (copy.kind != Kind.MOVIE && copy.kind != Kind.SERIES) return false
        // M3U details come from the playlist's own files, never from a request worth gating.
        val source = store.source(copy.sourceId) ?: return false
        if (source.type == "m3u") return false
        return copy.ref !in asked
    }

    /**
     * Nothing of a locked title is read or asked for before the PIN (ruling 4). The copy itself is
     * asked about, not only the title the screen loaded: a lock or a hide set on it during the rest
     * keeps its details unasked, as the screen's next reload drops or padlocks it anyway.
     */
    private fun isLocked(title: StreamingTitle): Boolean {
        if (title.locked) return true
        val copy = title.copy
        if (parental.isHidden(copy.ref, copy.groupName)) return true
        return parental.isEnabled() && !parental.isUnlocked() && parental.isLocked(copy.ref, copy.groupName)
    }

    private fun infoOf(m: MovieInfo): FeaturedInfo =
        FeaturedInfo(plot = m.plot, backdrop = m.backdrop, genre = m.genre, year = m.year, rating = m.rating, durationSecs = m.duration.coerceAtLeast(0))

    private fun infoOf(s: SeriesInfo): FeaturedInfo =
        FeaturedInfo(plot = s.plot, backdrop = s.backdrop, genre = s.genre, year = s.year, rating = s.rating, seasons = s.seasons.size)
}
