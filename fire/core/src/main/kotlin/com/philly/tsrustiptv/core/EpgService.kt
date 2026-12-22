// The guide worker (docs/design.md, Guide), a port of roku/app/components/tasks/EpgTask.brs and
// the worker half of lib/Epg.brs: range, nowNext and ingest as suspend functions. App builds the
// one instance (`App.get().epg`).
//
// Where guide data comes from, per source:
//   XMLTV, when the source has one (`epgUrl`, which M3U sync fills from url-tvg / x-tvg-url and
//   may list several addresses separated by commas; Xtream xmltv.php only when the `xtreamXmltv`
//   setting is on). An ingest downloads it, reads it in chunks (gzipped or not) and keeps only the
//   source's channels and now - 1 day .. now + 3 days, in one file per generation,
//   `cache.epgDir(sourceId)/{generation}/guide.bin`: blocks of programme lines, a channel's blocks
//   chained from its last one back, with index.json naming the current generation and where each
//   channel's last block starts. Refreshed every 12 hours, one download at a time.
//   Otherwise provider listings, one channel at a time through `Catalog.shortEpg` (so the guide
//   never opens a provider connection of its own), cached per channel for 6 hours in
//   `p-{channelId}.json` (an empty one for 1 hour, a failure not at all). M3U has none.
//
// A range or nowNext for a source whose XMLTV guide is missing or stale starts an ingest in the
// background. Within 30 minutes of a failure no ingest downloads again unless forced (Refresh
// guide); it answers the failure. One ingest per source at a time: a second call, forced or not,
// joins the one queued or running. An ingest outlives the caller that started it.
//
// What was read last is held in memory, stored guide lists and provider listings alike, up to
// [EpgService.MEM_BYTES]; the files stay the truth.
//
// Channels are matched against the cached catalog. With no catalog yet, or an on-demand one
// (Xtream) where no group is loaded, an ingest has nothing to match: it is skipped, not a failure.
// A guide kept from a partly loaded on-demand catalog is `partial`: channels it doesn't hold fall
// back to provider listings, and it is downloaded again once more channels are loaded.
//
// Never logs addresses or credentials.
package com.philly.tsrustiptv.core

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.DataOutputStream
import java.io.File
import java.io.FileOutputStream
import java.io.FilterInputStream
import java.io.IOException
import java.io.InputStream
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.util.concurrent.ConcurrentHashMap
import java.util.zip.GZIPInputStream

/** What is on a channel now and after it; either may be missing. */
data class NowNext(val now: Programme? = null, val next: Programme? = null)

/**
 * A guide ingest in flight. `stage` is prepare, download, parse (done and total in bytes of the
 * downloaded file; total 0 when unknown), save, done or error (`code` then says why). done and
 * error are published once, with `active` false, when a download ends.
 */
data class EpgProgress(
    val sourceId: String,
    val stage: String,
    val done: Long = 0,
    val total: Long = 0,
    val active: Boolean = true,
    val code: ErrorCode? = null,
)

/**
 * What an ingest did: `skipped` for a source without XMLTV, `fresh` when the stored guide needed
 * no download, else the channels and programmes stored.
 */
data class IngestResult(val channels: Int = 0, val programmes: Int = 0, val fresh: Boolean = false, val skipped: Boolean = false)

/**
 * A source's stored XMLTV guide: `blocks` are the XMLTV channel ids it holds (lowercased), each
 * with where its last block starts in the generation's guide file; `names` name key to id. `live`
 * is how many catalog channels were loaded when it was kept, `partial` that the catalog was
 * on-demand and not fully loaded then. `format` says how the generation is stored: an index of
 * another format (a file per channel, as guides were kept before) reads as no guide, so that
 * guide is downloaded again by itself.
 */
@Serializable
internal data class EpgIndex(
    val at: Long = 0,
    val gen: String = "",
    val urlKey: String = "",
    val from: Long = 0,
    val to: Long = 0,
    val blocks: Map<String, Long> = emptyMap(),
    val names: Map<String, String> = emptyMap(),
    val channels: Int = 0,
    val programmes: Int = 0,
    val live: Int = 0,
    val partial: Boolean = false,
    val format: Int = 1,
) {
    companion object {
        const val FORMAT = 2
    }
}

@Serializable
internal data class CachedListing(val at: Long = 0, val list: List<Programme> = emptyList())

/** A new guide generation being written. */
internal class IngestJob(val sourceId: String, val root: File, val gen: String, val now: Long) {
    val dir = File(root, gen)
    val ids = HashSet<String>()
    val nameKeys = HashSet<String>()
    var channelCount = 0
    var partial = false

    /** True once the ingest was called off ([EpgService.reset]): reading stops. */
    var cancelled: () -> Boolean = { false }
    val fromSec = now - Epg.PAST
    val toSec = now + Epg.FUTURE

    /** The generation's guide file, opened by the first block written, and how long it is. */
    var out: DataOutputStream? = null
    var written = 0L
    val lines = StringBuilder()

    /** Guide channel id (lowercased) to where its last block starts in the guide file. */
    val blocks = HashMap<String, Long>()
    val names = HashMap<String, String>()
    var channels = 0
    var programmes = 0
    var writeFailed = false

    /** Closes the guide file; false when what was still buffered could not be written. */
    fun close(): Boolean = try {
        out?.close()
        true
    } catch (e: IOException) {
        false
    } finally {
        out = null
    }
}

/**
 * The guide lists read last, by key, the ones used longest ago let go first. Bounded by an
 * estimate of the bytes their programmes hold, so a channel counts for what its listing weighs.
 * `at` is when a provider listing was fetched (its freshness is still checked on every read).
 */
internal class ProgrammeCache<K : Any>(private val maxBytes: Long) {
    class Entry(val at: Long, val list: List<Programme>, val bytes: Long)

    private val map = LinkedHashMap<K, Entry>(64, 0.75f, true)

    /** What the held lists weigh. */
    var bytes = 0L
        private set

    @Synchronized fun get(key: K): Entry? = map[key]

    /** Holds a list in place of the key's earlier one. A list heavier than the whole bound is not held. */
    @Synchronized fun put(key: K, at: Long, list: List<Programme>): Entry {
        val entry = Entry(at, list, weigh(list))
        map.remove(key)?.let { bytes -= it.bytes }
        if (entry.bytes <= maxBytes) {
            map[key] = entry
            bytes += entry.bytes
            val eldest = map.values.iterator()
            while (bytes > maxBytes) {
                bytes -= eldest.next().bytes
                eldest.remove()
            }
        }
        return entry
    }

    @Synchronized fun clear() {
        map.clear()
        bytes = 0
    }

    companion object {
        /** Two bytes a character (a device may store text so) and the objects around a programme. */
        fun weigh(list: List<Programme>): Long {
            var n = 64L
            for (p in list) n += 72 + 2L * (p.title.length + p.desc.length)
            return n
        }
    }
}

class EpgService(
    private val catalog: Catalog,
    private val cache: Cache,
    private val store: Store,
    private val http: Http,
) {
    private val _progress = MutableStateFlow<EpgProgress?>(null)

    /** The guide ingest in flight, or the end of the last one. */
    val progress: StateFlow<EpgProgress?> = _progress

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val ingestLock = Mutex()
    private val fetchLock = Mutex()
    private val pending = HashMap<String, Pending>()
    private val indexes = ConcurrentHashMap<String, EpgIndex>()

    /** A list in [mem]: a stored guide channel (`gen` and its XMLTV id) or a provider listing (`gen` empty, the channel id). */
    internal data class MemKey(val sourceId: String, val gen: String, val id: String)

    internal val mem = ProgrammeCache<MemKey>(MEM_BYTES)

    /** A source whose guide needed no ingest when last looked at: the key of its addresses, and when. */
    private val notDue = ConcurrentHashMap<String, Pair<String, Long>>()

    /**
     * A source's guide generation whose file could not be read while it was the current one
     * ([readIndex] answers none for it). The generation an ingest commits next has another name.
     */
    private val unreadable = ConcurrentHashMap<String, String>()
    private var progressAt = 0L

    /** Raised by [reset]: an ingest started before it stops and writes nothing. */
    @Volatile private var epoch = 0

    /**
     * A source's ingest, queued or running. Its fields are read and written under
     * `synchronized(pending)`: `force` may be raised by a later Refresh until the job is past its
     * freshness check (`downloading`); `thread` is the thread running it then, for [reset].
     */
    private class Pending(val epoch: Int, var force: Boolean) {
        lateinit var job: Deferred<Outcome<IngestResult>>
        var downloading = false
        var thread: Thread? = null
    }

    /** When a source's guide download last failed (unix seconds). */
    internal val ingestFailedAt = ConcurrentHashMap<String, Long>()

    /** The urlKey and error of a source's last failed download, answered while it is recent. */
    private val lastFailure = ConcurrentHashMap<String, Pair<String, Outcome.Err>>()

    private val cancelled = err(ErrorCode.CANCELLED, "guide download stopped")

    /** Tests turn the background ingest of [range] off and read XMLTV in small chunks. */
    internal var autoIngest = true
    internal var chunkSize = 256 * 1024

    private val unknownSource = err(ErrorCode.NOT_FOUND, "unknown source")

    internal companion object {
        /**
         * What [mem] may hold, by [ProgrammeCache.weigh]: about 120 channels with a full guide, or
         * the 17 rows Live TV asks for twice over when each is a provider's whole listing with
         * long descriptions (200 KB by that count).
         */
        const val MEM_BYTES = 8L * 1024 * 1024

        /** A generation's one data file, and the bytes before a block's lines in it. */
        const val GUIDE_FILE = "guide.bin"
        const val BLOCK_HEAD = 12

        /** Kept programmes are written once this many wait (a few MB at most). */
        const val FLUSH_AT = 8000
    }

    // ---- range and nowNext -----------------------------------------------------------------------

    /**
     * Programmes of `channels` overlapping `from`..`to` (unix seconds), by channel id. With `fetch`
     * the worker asks the provider for at most `fetchMax` channels that have no cached listing; with
     * it off such a channel is left out. A channel present with an empty list has no guide. Those
     * with a guide id are fetched first: one without costs two requests at an Xtream panel and
     * mostly has no guide.
     */
    suspend fun range(
        sourceId: String,
        channels: List<Channel>,
        from: Long,
        to: Long,
        fetch: Boolean = true,
        fetchMax: Int = 12,
    ): Outcome<Map<String, List<Programme>>> = rangeAt(sourceId, channels, from, to, fetch, fetchMax, nowSec())

    /** Now and next of `channels`, by channel id; `fetch` and `fetchMax` as in [range]. */
    suspend fun nowNext(
        sourceId: String,
        channels: List<Channel>,
        fetch: Boolean = true,
        fetchMax: Int = 12,
    ): Outcome<Map<String, NowNext>> = nowNextAt(sourceId, channels, fetch, fetchMax, nowSec())

    internal suspend fun nowNextAt(sourceId: String, channels: List<Channel>, fetch: Boolean, fetchMax: Int, now: Long): Outcome<Map<String, NowNext>> =
        rangeAt(sourceId, channels, now, now + 12 * 3600, fetch, fetchMax, now).map { data ->
            data.mapValues { (_, list) -> Epg.nowNextOf(list, now) }
        }

    internal suspend fun rangeAt(
        sourceId: String,
        channels: List<Channel>,
        from: Long,
        to: Long,
        fetch: Boolean,
        fetchMax: Int,
        now: Long,
    ): Outcome<Map<String, List<Programme>>> {
        val source = store.source(sourceId) ?: return unknownSource
        return withContext(Dispatchers.IO) {
            try {
                val out = LinkedHashMap<String, List<Programme>>()
                var idx = if (xmltvUrls(source).isNotEmpty()) readIndex(source.id) else null
                // An M3U source has no provider listings: only XMLTV.
                val noListings = source.type == "m3u"
                // A guide kept from a partly loaded catalog may lack a channel only because its
                // group wasn't loaded then: such a channel gets its provider listing.
                var fallback = idx != null && idx.partial && !noListings
                val max = if (fetchMax > 0) fetchMax else 12
                var fetched = 0
                for (ch in if (fetch) channels.sortedBy { it.epgId.isEmpty() } else channels) {
                    if (ch.id.isEmpty()) continue
                    var guide = idx
                    if (guide != null) {
                        var xid = xmltvIdOf(guide, ch)
                        var list = xmltvList(source.id, guide, xid)
                        if (list == null) {
                            // The generation read went while this loop ran (an ingest committed a
                            // new one): the rest is read from the new one, this channel again.
                            // Still the current one, its file is damaged: the source has no guide
                            // until the ingest below has downloaded it again.
                            guide = readIndex(source.id)
                            if (guide != null && guide.gen == idx?.gen) {
                                unreadable[source.id] = guide.gen
                                notDue.remove(source.id)
                                guide = readIndex(source.id)
                            }
                            idx = guide
                            fallback = guide != null && guide.partial && !noListings
                            if (guide != null) {
                                xid = xmltvIdOf(guide, ch)
                                list = xmltvList(source.id, guide, xid)
                            }
                        }
                        if (guide != null && (xid.isNotEmpty() || !fallback)) {
                            out[ch.id] = Epg.between(Epg.shift(list ?: emptyList(), Epg.shiftSecs(ch.tvgShift)), from, to)
                            continue
                        }
                    }
                    if (noListings) {
                        out[ch.id] = emptyList()
                        continue
                    }
                    val listing = listing(source, ch, now, fetch && fetched < max) ?: continue
                    if (listing.fetched) fetched++
                    out[ch.id] = Epg.between(listing.list, from, to)
                }
                if (autoIngest) maybeIngest(source, nowSec())
                Outcome.Ok(out)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                err(ErrorCode.UNKNOWN, "worker error: " + e.javaClass.simpleName)
            }
        }
    }

    private fun xmltvUrls(source: Source): List<String> = Epg.xmltvUrls(source, store.bool("xtreamXmltv"))

    // ---- provider listings -----------------------------------------------------------------------

    private class Listing(val list: List<Programme>, val fetched: Boolean)

    private fun listingFile(sourceId: String, channelId: String): File =
        File(cache.epgDir(sourceId), "p-" + safeName(channelId) + ".json")

    /**
     * A channel's cached provider listing while it is fresh, else null. One read before is
     * answered from memory while its file is still there (Clear cache removes the file), which
     * saves decoding a whole listing for every look at a row.
     */
    internal fun cachedListing(sourceId: String, channelId: String, now: Long): List<Programme>? {
        val file = listingFile(sourceId, channelId)
        val key = MemKey(sourceId, "", channelId)
        val held = mem.get(key)?.takeIf { file.isFile }
            ?: readJson(file, CachedListing.serializer())?.let { mem.put(key, it.at, it.list) }
            ?: return null
        return held.list.takeIf { Epg.listingFresh(held.at, it, now) }
    }

    /**
     * A channel's provider listing: from the cache, else fetched when `fetch`. Null when not
     * cached and not fetched. A failed fetch reads as no guide and isn't cached, so the next look
     * tries again.
     */
    private suspend fun listing(source: Source, channel: Channel, now: Long, fetch: Boolean): Listing? {
        cachedListing(source.id, channel.id, now)?.let { return Listing(it, false) }
        if (!fetch) return null
        // One listing request at a time; whoever waited looks in the cache again first.
        return fetchLock.withLock {
            cachedListing(source.id, channel.id, now)?.let { return@withLock Listing(it, false) }
            when (val res = withTimeoutOrNull(45_000) { catalog.shortEpg(source.id, channel) }) {
                is Outcome.Ok -> {
                    val list = Epg.normalize(res.data)
                    if (writeJson(listingFile(source.id, channel.id), CachedListing.serializer(), CachedListing(now, list))) {
                        mem.put(MemKey(source.id, "", channel.id), now, list)
                    }
                    Listing(list, true)
                }
                else -> Listing(emptyList(), true)
            }
        }
    }

    // ---- ingest ----------------------------------------------------------------------------------

    /** Downloads and stores the source's XMLTV guide when it has one and it is due (or `force`). */
    suspend fun ingest(sourceId: String, force: Boolean = false): Outcome<Unit> = ingestNow(sourceId, force).map { }

    /**
     * [ingest], answering what it did. The download runs on the service's own scope: it goes on
     * when the caller leaves, and a second call for the same source, forced or not, waits for the
     * one queued or running (a forced call makes a queued one download). Within
     * [Epg.RETRY_AFTER] of a failure an unforced call answers that failure without downloading.
     * CANCELLED when [reset] stopped it.
     */
    suspend fun ingestNow(sourceId: String, force: Boolean = false): Outcome<IngestResult> {
        val source = store.source(sourceId) ?: return unknownSource
        // Nothing to wait for behind another source's download.
        if (xmltvUrls(source).isEmpty()) return Outcome.Ok(IngestResult(skipped = true))
        return startIngest(source, force).await()
    }

    /** True when the source has XMLTV (so [ingest] has something to do). */
    fun hasXmltv(source: Source): Boolean = xmltvUrls(source).isNotEmpty()

    /** The source's ingest: the one queued or running, else a new one. Never two for a source. */
    private fun startIngest(source: Source, force: Boolean): Deferred<Outcome<IngestResult>> = synchronized(pending) {
        val running = pending[source.id]
        if (running != null && running.job.isActive) {
            // A queued job not yet past its freshness check downloads when one caller forced it;
            // one already downloading fetches the newest file anyway.
            if (force && !running.downloading) running.force = true
            return running.job
        }
        val entry = Pending(epoch, force)
        entry.job = scope.async {
            ingestLock.withLock {
                try {
                    runIngest(source, entry)
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    if (entry.epoch != epoch) cancelled else failed(source, err(ErrorCode.UNKNOWN, "worker error: " + e.javaClass.simpleName))
                } finally {
                    synchronized(pending) { entry.thread = null }
                    // reset() may have interrupted this pool thread: it goes back clean.
                    Thread.interrupted()
                }
            }
        }
        pending[source.id] = entry
        entry.job
    }

    /** Starts a background ingest when the source's XMLTV guide is missing or stale. True when it did. */
    internal fun maybeIngest(source: Source, now: Long): Boolean {
        val urls = xmltvUrls(source)
        if (urls.isEmpty()) return false
        val key = Epg.urlKey(urls)
        if (recentFailure(source.id, key, now) != null) return false
        // This runs after every range and nowNext. While an ingest is on its way, and for a
        // minute after the guide was found good, the answer needs no look at the catalog's files.
        if (synchronized(pending) { pending[source.id]?.job?.isActive == true }) return false
        notDue[source.id]?.let { (k, at) -> if (k == key && now - at in 0 until Epg.INGEST_CHECK_EVERY) return false }
        if (!needsIngest(source, now)) {
            notDue[source.id] = key to now
            return false
        }
        synchronized(pending) {
            if (pending[source.id]?.job?.isActive == true) return false
            startIngest(source, false)
        }
        return true
    }

    /**
     * True when the source has XMLTV and no fresh guide for its current addresses. On an on-demand
     * catalog a guide is also stale once it is [Epg.PARTIAL_MAX_AGE] old and the catalog has more
     * live channels loaded than it was kept with, and a partial one (see [EpgIndex]) once every
     * live group is loaded.
     */
    internal fun needsIngest(source: Source, now: Long): Boolean {
        val urls = xmltvUrls(source)
        if (urls.isEmpty()) return false
        val idx = readIndex(source.id) ?: return true
        if (!Epg.isFresh(idx.at, now) || idx.urlKey != Epg.urlKey(urls)) return true
        if (now - idx.at < Epg.PARTIAL_MAX_AGE) return false
        val meta = cache.meta(source.id) ?: return false
        if (meta.lazy != true) return idx.partial
        val groups = cache.groups(source.id, Kind.LIVE) ?: return false
        if (idx.partial && groups.none { it.count < 0 }) return true
        // Live channels whose group is loaded, by the counts in the groups file (-1 for not loaded).
        return groups.sumOf { if (it.count > 0) it.count else 0 } > idx.live
    }

    /** The source's last failure while it is recent and for the same addresses, else null. */
    private fun recentFailure(sourceId: String, key: String, now: Long): Outcome.Err? {
        val at = ingestFailedAt[sourceId] ?: return null
        if (now - at >= Epg.RETRY_AFTER) return null
        val last = lastFailure[sourceId] ?: return err(ErrorCode.UNKNOWN, "guide download failed")
        return if (last.first == key) last.second else null
    }

    private fun runIngest(source: Source, entry: Pending): Outcome<IngestResult> {
        val urls = xmltvUrls(source)
        if (urls.isEmpty()) return Outcome.Ok(IngestResult(skipped = true))
        val now = nowSec()
        val key = Epg.urlKey(urls)
        val stale = { entry.epoch != epoch }
        val fresh = !needsIngest(source, now)
        val failure = recentFailure(source.id, key, now)
        // `force` is read and `downloading` set in one step, so a Refresh that joins this job
        // either makes it download or finds it already downloading.
        synchronized(pending) {
            if (stale()) return cancelled
            if (!entry.force) {
                if (fresh) readIndex(source.id)?.let { return Outcome.Ok(IngestResult(it.channels, it.programmes, fresh = true)) }
                // Not within 30 minutes of a failure; answered without a new "error" progress.
                if (failure != null) return failure
            }
            entry.downloading = true
            entry.thread = Thread.currentThread()
        }
        // Nothing to match a guide against yet: no catalog (a sync is on its way), or an on-demand
        // one with no group loaded. Not a failure; the next range or Guide visit asks again.
        if (cache.groups(source.id, Kind.LIVE) == null) return Outcome.Ok(IngestResult(skipped = true))
        val lazy = cache.meta(source.id)?.lazy == true
        if (!lazy) publish(source.id, "prepare", 0, 0, always = true)
        val job = beginIngest(source.id, now)
        job.cancelled = stale
        if (job.channelCount == 0) {
            abortIngest(job)
            if (lazy) return Outcome.Ok(IngestResult(skipped = true))
            return failed(source, err(ErrorCode.NOT_FOUND, "no live channels to match"))
        }
        if (lazy) publish(source.id, "prepare", 0, 0, always = true)
        return try {
            download(source, urls, key, job, stale)
        } catch (e: Exception) {
            // Interrupted by reset(), or a worker error: no half generation stays behind.
            abortIngest(job)
            throw e
        }
    }

    private fun download(source: Source, urls: List<String>, key: String, job: IngestJob, stale: () -> Boolean): Outcome<IngestResult> {
        var lastError: Outcome.Err? = null
        var good = 0
        val file = File(job.root, "download.xml")
        for ((i, url) in urls.withIndex()) {
            if (stale()) break
            publish(source.id, "download", i.toLong(), urls.size.toLong(), always = true)
            file.delete()
            val res = http.download(url, file, HttpOptions(userAgent = source.userAgent, timeoutMs = 300_000, isCancelled = stale))
            val out = res.error ?: ingestFile(job, file) { done, total -> publish(source.id, "parse", done, total, always = false) }
            file.delete()
            if (out is Outcome.Err) lastError = out else good++
        }
        if (stale()) {
            abortIngest(job)
            return cancelled
        }
        if (good == 0) {
            abortIngest(job)
            return failed(source, lastError ?: err(ErrorCode.UNKNOWN))
        }
        publish(source.id, "save", 0, 0, always = true)
        val committed = commitIngest(job, key)
        if (committed is Outcome.Err) return failed(source, committed)
        ingestFailedAt.remove(source.id)
        lastFailure.remove(source.id)
        _progress.value = EpgProgress(source.id, "done", 1, 1, active = false)
        return committed
    }

    private fun failed(source: Source, error: Outcome.Err): Outcome.Err {
        ingestFailedAt[source.id] = nowSec()
        lastFailure[source.id] = Epg.urlKey(xmltvUrls(source)) to error
        _progress.value = EpgProgress(source.id, "error", active = false, code = error.code)
        return error
    }

    /** At most every 250 ms within a stage unless `always`. */
    private fun publish(sourceId: String, stage: String, done: Long, total: Long, always: Boolean) {
        val t = System.currentTimeMillis()
        if (!always && stage == _progress.value?.stage && t - progressAt < 250) return
        progressAt = t
        _progress.value = EpgProgress(sourceId, stage, done, total)
    }

    /**
     * A new guide generation for a source: the channels to keep (by epgId and by name key) and an
     * empty folder to write into.
     */
    internal fun beginIngest(sourceId: String, now: Long, gen: String = "x" + base36(now) + randomChars(3)): IngestJob {
        val job = IngestJob(sourceId, cache.epgDir(sourceId), gen, now)
        val lazy = cache.meta(sourceId)?.lazy == true
        for (g in cache.groups(sourceId, Kind.LIVE) ?: emptyList()) {
            // A group not loaded yet counts -1. (meta.liveIndexed is no sign of a complete
            // catalog: the indexer only loads the groups the Categories setting shows.)
            if (lazy && g.count < 0) job.partial = true
            for (c in cache.items(sourceId, Kind.LIVE, g.index) ?: emptyList()) {
                job.channelCount++
                if (c is Channel && c.epgId.isNotEmpty()) job.ids.add(c.epgId)
                Xmltv.nameKey(c.name).takeIf { it.isNotEmpty() }?.let { job.nameKeys.add(it) }
            }
        }
        job.dir.mkdirs()
        return job
    }

    /** Counts the bytes read from the file, so progress works for a gzipped guide too. */
    private class Counting(input: InputStream) : FilterInputStream(input) {
        var read = 0L

        override fun read(): Int = super.read().also { if (it >= 0) read++ }

        override fun read(b: ByteArray, off: Int, len: Int): Int = super.read(b, off, len).also { if (it > 0) read += it }
    }

    /**
     * Reads one downloaded XMLTV file into the job's guide file in chunks. A gzipped file (magic
     * bytes 1F 8B) is unpacked as it is read. `report(bytesRead, fileSize)` runs after every chunk.
     */
    internal fun ingestFile(job: IngestJob, file: File, report: ((done: Long, total: Long) -> Unit)? = null): Outcome<Unit> {
        val parser = XmltvParser(job.ids, job.fromSec, job.toSec, chunkSize)
        parser.nameKeys = job.nameKeys
        val total = file.length()
        // Reading a guide keeps one core of a Stick busy for a good while, and somebody is
        // browsing meanwhile: this thread gives way to the ones that draw and play. It holds no
        // lock a screen waits for while it reads (the catalog was read before it, the index is
        // swapped after it).
        val thread = Thread.currentThread()
        val priority = thread.priority
        thread.priority = Thread.MIN_PRIORITY
        try {
            val counting = Counting(file.inputStream())
            BufferedInputStream(counting, 64 * 1024).use { raw ->
                raw.mark(2)
                val gzip = raw.read() == 0x1F && raw.read() == 0x8B
                raw.reset()
                (if (gzip) GZIPInputStream(raw, 64 * 1024) else raw).use { input ->
                    while (parser.error == null) {
                        if (job.cancelled()) return cancelled
                        if (!parser.feed(input)) break
                        if (parser.count >= FLUSH_AT) writeTaken(job, parser.take())
                        report?.invoke(counting.read, total)
                    }
                }
            }
        } catch (e: IOException) {
            // A gzip stream that ends early, or a file that can't be read.
            return err(ErrorCode.PARSE, "the guide download was cut off")
        } finally {
            thread.priority = priority
        }
        when (val fin = parser.finish()) {
            is Outcome.Err -> return fin
            is Outcome.Ok -> writeTaken(job, fin.data)
        }
        if (job.writeFailed) return err(ErrorCode.STORAGE, "guide write failed")
        for ((id, key) in parser.byName) if (job.blocks.containsKey(id)) job.names[key] = id
        job.channels += parser.channels
        return Outcome.Ok(Unit)
    }

    /**
     * Appends kept programmes to the generation's guide file, a block per channel: the offset of
     * the channel's block before (-1 for its first), the length of its lines in bytes, the lines
     * ([Epg.formatLines]). A guide sorted by channel gives a channel one block or two, one sorted
     * by time a block per batch; either way the ingest opens one file, not one per channel.
     */
    private fun writeTaken(job: IngestJob, taken: Map<String, List<Programme>>) {
        for ((id, list) in taken) {
            if (list.isEmpty()) continue
            try {
                val out = job.out
                    ?: DataOutputStream(BufferedOutputStream(FileOutputStream(File(job.dir, GUIDE_FILE)), 64 * 1024)).also { job.out = it }
                job.lines.setLength(0)
                Epg.formatLines(list, job.lines)
                val lines = job.lines.toString().toByteArray(Charsets.UTF_8)
                out.writeLong(job.blocks[id] ?: -1L)
                out.writeInt(lines.size)
                out.write(lines)
                job.blocks[id] = job.written
                job.written += BLOCK_HEAD + lines.size
            } catch (e: IOException) {
                job.writeFailed = true
            }
            job.programmes += list.size
        }
    }

    /** Swaps the new generation in: index.json points at it, older generations go. */
    internal fun commitIngest(job: IngestJob, urlKey: String): Outcome<IngestResult> {
        // A write that failed may have got some of its bytes into the guide file, and the stream
        // writes what it still holds once more: no block is sure to lie where `blocks` says. Such a
        // generation is not kept, even when another of the guide's files was read whole.
        if (job.writeFailed || !job.close()) {
            abortIngest(job)
            return err(ErrorCode.STORAGE, "guide write failed")
        }
        val index = EpgIndex(
            job.now, job.gen, urlKey, job.fromSec, job.toSec, job.blocks.toMap(), job.names.toMap(), job.blocks.size, job.programmes,
            live = job.channelCount, partial = job.partial, format = EpgIndex.FORMAT,
        )
        if (!writeJson(File(job.root, "index.json"), EpgIndex.serializer(), index)) {
            abortIngest(job)
            return err(ErrorCode.STORAGE, "guide index write failed")
        }
        // Readers move to the new generation before the old one is deleted under them.
        indexes[job.sourceId] = index
        mem.clear()
        job.root.listFiles()?.forEach { if (it.isDirectory && it.name.startsWith("x") && it.name != job.gen) it.deleteRecursively() }
        return Outcome.Ok(IngestResult(index.channels, index.programmes))
    }

    internal fun abortIngest(job: IngestJob) {
        job.close()
        job.dir.deleteRecursively()
    }

    // ---- XMLTV storage ---------------------------------------------------------------------------

    /**
     * The source's guide index, kept in memory; a guide whose folder vanished (the cache was
     * cleared), whose file can't be read or that is stored in another format reads as missing.
     */
    internal fun readIndex(sourceId: String): EpgIndex? {
        val root = cache.epgDir(sourceId)
        val idx = indexes[sourceId]
            ?: readJson(File(root, "index.json"), EpgIndex.serializer())?.also { indexes[sourceId] = it }
            ?: return null
        if (idx.gen.isEmpty() || !File(root, idx.gen).isDirectory) {
            // Only this index: one swapped in meanwhile stays.
            indexes.remove(sourceId, idx)
            return null
        }
        // An index of another format stays held until an ingest swaps its own in: every range asks
        // here, and a large index.json is not read and decoded again for each while that download
        // runs (or keeps failing).
        return idx.takeIf { it.format == EpgIndex.FORMAT && it.gen != unreadable[sourceId] }
    }

    /** Forgets what is held in memory (tests: read the files again). */
    internal fun dropMemory() {
        indexes.clear()
        mem.clear()
        notDue.clear()
        unreadable.clear()
    }

    /**
     * For Settings' Clear cache and Reset, called before the cache is wiped: stops every guide
     * download that is running or queued and returns once none can write any more, then forgets
     * what is held in memory and the remembered failures, so the next ask starts from nothing.
     */
    suspend fun reset() {
        synchronized(pending) {
            epoch++
            // A download in flight is aborted; one queued sees the new epoch and ends unread.
            for (p in pending.values) {
                p.thread?.let {
                    it.interrupt()
                    http.abort(it)
                }
            }
            pending.clear()
        }
        // Every ingest runs under this lock: once it is held, none started before is running.
        ingestLock.withLock {
            dropMemory()
            ingestFailedAt.clear()
            lastFailure.clear()
            _progress.value = null
        }
    }

    /**
     * The XMLTV id a channel's guide is stored under: its epgId when the guide has it, else the
     * guide channel whose display name matches its name; "" for none.
     */
    private fun xmltvIdOf(idx: EpgIndex, channel: Channel): String {
        val e = channel.epgId.lowercase()
        if (e.isNotEmpty() && idx.blocks.containsKey(e)) return e
        val key = Xmltv.nameKey(channel.name)
        return if (key.isNotEmpty()) idx.names[key] ?: "" else ""
    }

    /**
     * The stored XMLTV programmes (sorted) of guide channel `xid`, empty for "". Null when the
     * guide file can't be read: the generation was replaced (or the cache cleared) meanwhile, or
     * its bytes never reached the disk (a power cut). Nothing is kept then.
     */
    private fun xmltvList(sourceId: String, idx: EpgIndex, xid: String): List<Programme>? {
        val last = idx.blocks[xid] ?: return emptyList()
        val key = MemKey(sourceId, idx.gen, xid)
        mem.get(key)?.let { return it.list }
        val list = try {
            Epg.normalize(readBlocks(File(File(cache.epgDir(sourceId), idx.gen), GUIDE_FILE), last))
        } catch (e: IOException) {
            return null
        }
        mem.put(key, 0, list)
        return list
    }

    /**
     * A channel's programmes in a guide file, in the order they were written: its blocks are
     * followed from the last one back ([writeTaken]) and read first to last.
     */
    private fun readBlocks(file: File, last: Long): List<Programme> {
        val parts = ArrayList<ByteArray>()
        RandomAccessFile(file, "r").use { raf ->
            val size = raf.length()
            val head = ByteBuffer.allocate(BLOCK_HEAD)
            var at = last
            while (at >= 0) {
                raf.seek(at)
                raf.readFully(head.array())
                val before = head.getLong(0)
                val length = head.getInt(8)
                // A damaged file must neither loop nor ask for an array of any size. No block is
                // written empty: a head of zeros would lead to another channel's block at 0.
                if (before >= at || length <= 0 || length > size - at - BLOCK_HEAD) throw IOException("damaged guide file")
                parts.add(ByteArray(length).also { raf.readFully(it) })
                at = before
            }
        }
        val out = ArrayList<Programme>()
        for (i in parts.indices.reversed()) Epg.parseLines(String(parts[i], Charsets.UTF_8), out)
        return out
    }

    // ---- files -----------------------------------------------------------------------------------

    private fun <T> readJson(file: File, serializer: KSerializer<T>): T? = try {
        if (file.isFile) Model.json.decodeFromString(serializer, file.readText(Charsets.UTF_8)) else null
    } catch (e: Exception) {
        null
    }

    /** Temp file, then rename, so a reader never sees half a file. */
    private fun <T> writeJson(file: File, serializer: KSerializer<T>, value: T): Boolean = try {
        val temp = File(file.parentFile, file.name + ".tmp")
        temp.writeText(Model.json.encodeToString(serializer, value), Charsets.UTF_8)
        if (!temp.renameTo(file)) {
            file.delete()
            if (!temp.renameTo(file)) throw IOException("rename failed")
        }
        true
    } catch (e: IOException) {
        false
    }
}
