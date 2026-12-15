// The guide worker (epg area): range, nowNext and ingest as suspend functions, one guide download
// at a time, provider listings only through Catalog.shortEpg. The signatures below are the
// contract other areas call; the bodies are placeholders that know no guide until the epg area
// lands. Keep the constructor; App builds the one instance (`App.get().epg`).
package com.philly.tsrustiptv.core

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

/** What is on a channel now and after it; either may be missing. */
data class NowNext(val now: Programme? = null, val next: Programme? = null)

/**
 * A guide ingest in flight. `stage` is prepare, download, parse (done and total in bytes), save,
 * done or error (`code` then says why).
 */
data class EpgProgress(
    val sourceId: String,
    val stage: String,
    val done: Long = 0,
    val total: Long = 0,
    val active: Boolean = true,
    val code: ErrorCode? = null,
)

class EpgService(
    @Suppress("unused") private val catalog: Catalog,
    @Suppress("unused") private val cache: Cache,
    @Suppress("unused") private val store: Store,
    @Suppress("unused") private val http: Http,
) {
    private val _progress = MutableStateFlow<EpgProgress?>(null)

    /** The guide ingest in flight, or null. */
    val progress: StateFlow<EpgProgress?> = _progress

    /**
     * Programmes of `channels` overlapping `from`..`to` (unix seconds), by channel id. With `fetch`
     * the worker asks the provider for at most `fetchMax` channels that have no cached listing; with
     * it off such a channel is left out. A channel present with an empty list has no guide.
     */
    @Suppress("UNUSED_PARAMETER")
    suspend fun range(
        sourceId: String,
        channels: List<Channel>,
        from: Long,
        to: Long,
        fetch: Boolean = true,
        fetchMax: Int = 12,
    ): Outcome<Map<String, List<Programme>>> = Outcome.Ok(emptyMap())

    /** Now and next of `channels`, by channel id; `fetch` and `fetchMax` as in [range]. */
    @Suppress("UNUSED_PARAMETER")
    suspend fun nowNext(
        sourceId: String,
        channels: List<Channel>,
        fetch: Boolean = true,
        fetchMax: Int = 12,
    ): Outcome<Map<String, NowNext>> = Outcome.Ok(emptyMap())

    /** Downloads and stores the source's XMLTV guide when it has one and it is due (or `force`). */
    @Suppress("UNUSED_PARAMETER")
    suspend fun ingest(sourceId: String, force: Boolean = false): Outcome<Unit> = Outcome.Ok(Unit)
}
