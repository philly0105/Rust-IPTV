// The guide worker (docs/design.md, Guide), a port of roku/app/components/tasks/EpgTask.brs and
// the worker half of lib/Epg.brs: range, nowNext and ingest as suspend functions. App builds the
// one instance (`App.get().epg`).
//
// Where guide data comes from, per source:
//   XMLTV, when the source has one (`epgUrl`, which M3U sync fills from url-tvg / x-tvg-url and
//   may list several addresses separated by commas; Xtream xmltv.php only when the `xtreamXmltv`
//   setting is on). An ingest downloads it, reads it in chunks (gzipped or not) and keeps only the
//   source's channels and now - 1 day .. now + 3 days, one file per channel under
//   `cache.epgDir(sourceId)/{generation}/`, with index.json naming the current generation.
//   Refreshed every 12 hours, one download at a time.
//   Otherwise provider listings, one channel at a time through `Catalog.shortEpg` (so the guide
//   never opens a provider connection of its own), cached per channel for 6 hours in
//   `p-{channelId}.json` (an empty one for 1 hour, a failure not at all). M3U has none.
//
// A range or nowNext for a source whose XMLTV guide is missing or stale starts an ingest in the
// background (not again within 30 minutes of a failure). An ingest outlives the caller that
// started it. Never logs addresses or credentials.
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
import java.io.File
import java.io.FileOutputStream
import java.io.FilterInputStream
import java.io.IOException
import java.io.InputStream
import java.io.InputStreamReader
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

/** A source's stored XMLTV guide: `ids` are the XMLTV channel ids it holds (lowercased), `names` name key to id. */
@Serializable
internal data class EpgIndex(
    val at: Long = 0,
    val gen: String = "",
    val urlKey: String = "",
    val from: Long = 0,
    val to: Long = 0,
    val ids: Set<String> = emptySet(),
    val names: Map<String, String> = emptyMap(),
    val channels: Int = 0,
    val programmes: Int = 0,
)

@Serializable
internal data class CachedListing(val at: Long = 0, val list: List<Programme> = emptyList())

/** A new guide generation being written. */
internal class IngestJob(val sourceId: String, val root: File, val gen: String, val now: Long) {
    val dir = File(root, gen)
    val ids = HashSet<String>()
    val nameKeys = HashSet<String>()
    var channelCount = 0
    val fromSec = now - Epg.PAST
    val toSec = now + Epg.FUTURE
    val files = HashSet<String>()
    val names = HashMap<String, String>()
    var channels = 0
    var programmes = 0
    var writeFailed = false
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
    private val pending = HashMap<String, Deferred<Outcome<IngestResult>>>()
    private val indexes = ConcurrentHashMap<String, EpgIndex>()
    private val mem = HashMap<String, List<Programme>>()
    private var progressAt = 0L

    /** When a source's guide download last failed (unix seconds). */
    internal val ingestFailedAt = ConcurrentHashMap<String, Long>()

    /** Tests turn the background ingest of [range] off and read XMLTV in small chunks. */
    internal var autoIngest = true
    internal var chunkSize = 256 * 1024

    private val unknownSource = err(ErrorCode.NOT_FOUND, "unknown source")

    // ---- range and nowNext -----------------------------------------------------------------------

    /**
     * Programmes of `channels` overlapping `from`..`to` (unix seconds), by channel id. With `fetch`
     * the worker asks the provider for at most `fetchMax` channels that have no cached listing; with
     * it off such a channel is left out. A channel present with an empty list has no guide.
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
                val idx = if (xmltvUrls(source).isNotEmpty()) readIndex(source.id) else null
                if (idx != null) {
                    for (ch in channels) {
                        if (ch.id.isEmpty()) continue
                        out[ch.id] = Epg.between(Epg.shift(xmltvList(source.id, idx, ch), Epg.shiftSecs(ch.tvgShift)), from, to)
                    }
                } else {
                    // An M3U source has no provider listings: only XMLTV.
                    val noListings = source.type == "m3u"
                    val max = if (fetchMax > 0) fetchMax else 12
                    var fetched = 0
                    for (ch in channels) {
                        if (ch.id.isEmpty()) continue
                        if (noListings) {
                            out[ch.id] = emptyList()
                            continue
                        }
                        val listing = listing(source, ch, now, fetch && fetched < max) ?: continue
                        if (listing.fetched) fetched++
                        out[ch.id] = Epg.between(listing.list, from, to)
                    }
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

    /** A channel's cached provider listing while it is fresh, else null. */
    internal fun cachedListing(sourceId: String, channelId: String, now: Long): List<Programme>? =
        readJson(listingFile(sourceId, channelId), CachedListing.serializer())?.takeIf { Epg.listingFresh(it.at, it.list, now) }?.list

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
                    writeJson(listingFile(source.id, channel.id), CachedListing.serializer(), CachedListing(now, list))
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
     * when the caller leaves, and a second call for the same source waits for the one running.
     */
    suspend fun ingestNow(sourceId: String, force: Boolean = false): Outcome<IngestResult> {
        val source = store.source(sourceId) ?: return unknownSource
        // Nothing to wait for behind another source's download.
        if (xmltvUrls(source).isEmpty()) return Outcome.Ok(IngestResult(skipped = true))
        return startIngest(source, force).await()
    }

    /** True when the source has XMLTV (so [ingest] has something to do). */
    fun hasXmltv(source: Source): Boolean = xmltvUrls(source).isNotEmpty()

    private fun startIngest(source: Source, force: Boolean): Deferred<Outcome<IngestResult>> = synchronized(pending) {
        val running = pending[source.id]
        if (running != null && running.isActive && !force) return running
        scope.async {
            ingestLock.withLock {
                try {
                    runIngest(source, force)
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    failed(source.id, err(ErrorCode.UNKNOWN, "worker error: " + e.javaClass.simpleName))
                }
            }
        }.also { pending[source.id] = it }
    }

    /** Starts a background ingest when the source's XMLTV guide is missing or stale. True when it did. */
    internal fun maybeIngest(source: Source, now: Long): Boolean {
        val failedAt = ingestFailedAt[source.id] ?: 0
        if (failedAt > 0 && now - failedAt < Epg.RETRY_AFTER) return false
        if (!needsIngest(source, now)) return false
        synchronized(pending) {
            if (pending[source.id]?.isActive == true) return false
            startIngest(source, false)
        }
        return true
    }

    /** True when the source has XMLTV and no fresh guide for its current addresses. */
    internal fun needsIngest(source: Source, now: Long): Boolean {
        val urls = xmltvUrls(source)
        if (urls.isEmpty()) return false
        val idx = readIndex(source.id) ?: return true
        return !Epg.isFresh(idx.at, now) || idx.urlKey != Epg.urlKey(urls)
    }

    private fun runIngest(source: Source, force: Boolean): Outcome<IngestResult> {
        val urls = xmltvUrls(source)
        if (urls.isEmpty()) return Outcome.Ok(IngestResult(skipped = true))
        val now = nowSec()
        val key = Epg.urlKey(urls)
        val idx = readIndex(source.id)
        if (!force && idx != null && Epg.isFresh(idx.at, now) && idx.urlKey == key) {
            return Outcome.Ok(IngestResult(idx.channels, idx.programmes, fresh = true))
        }
        publish(source.id, "prepare", 0, 0, always = true)
        val job = beginIngest(source.id, now)
        if (job.channelCount == 0) {
            abortIngest(job)
            return failed(source.id, err(ErrorCode.NOT_FOUND, "no live channels to match"))
        }
        var lastError: Outcome.Err? = null
        var good = 0
        val file = File(job.root, "download.xml")
        for ((i, url) in urls.withIndex()) {
            publish(source.id, "download", i.toLong(), urls.size.toLong(), always = true)
            file.delete()
            val res = http.download(url, file, HttpOptions(userAgent = source.userAgent, timeoutMs = 300_000))
            val out = res.error ?: ingestFile(job, file) { done, total -> publish(source.id, "parse", done, total, always = false) }
            file.delete()
            if (out is Outcome.Err) lastError = out else good++
        }
        if (good == 0) {
            abortIngest(job)
            return failed(source.id, lastError ?: err(ErrorCode.UNKNOWN))
        }
        publish(source.id, "save", 0, 0, always = true)
        val committed = commitIngest(job, key)
        if (committed is Outcome.Err) return failed(source.id, committed)
        ingestFailedAt.remove(source.id)
        _progress.value = EpgProgress(source.id, "done", 1, 1, active = false)
        return committed
    }

    private fun failed(sourceId: String, error: Outcome.Err): Outcome.Err {
        ingestFailedAt[sourceId] = nowSec()
        _progress.value = EpgProgress(sourceId, "error", active = false, code = error.code)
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
        for (g in cache.groups(sourceId, Kind.LIVE) ?: emptyList()) {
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
     * Reads one downloaded XMLTV file into the job's folder in chunks. A gzipped file (magic bytes
     * 1F 8B) is unpacked as it is read. `report(bytesRead, fileSize)` runs after every chunk.
     */
    internal fun ingestFile(job: IngestJob, file: File, report: ((done: Long, total: Long) -> Unit)? = null): Outcome<Unit> {
        val parser = XmltvParser(job.ids, job.fromSec, job.toSec)
        parser.nameKeys = job.nameKeys
        val total = file.length()
        try {
            val counting = Counting(file.inputStream())
            val raw = BufferedInputStream(counting, 64 * 1024)
            raw.mark(2)
            val gzip = raw.read() == 0x1F && raw.read() == 0x8B
            raw.reset()
            InputStreamReader(if (gzip) GZIPInputStream(raw, 64 * 1024) else raw, Charsets.UTF_8).use { reader ->
                val buf = CharArray(chunkSize)
                while (parser.error == null) {
                    val n = reader.read(buf)
                    if (n < 0) break
                    parser.feed(String(buf, 0, n))
                    if (parser.count >= 2000) writeTaken(job, parser.take())
                    report?.invoke(counting.read, total)
                }
            }
        } catch (e: IOException) {
            // A gzip stream that ends early, or a file that can't be read.
            return err(ErrorCode.PARSE, "the guide download was cut off")
        }
        when (val fin = parser.finish()) {
            is Outcome.Err -> return fin
            is Outcome.Ok -> writeTaken(job, fin.data)
        }
        if (job.writeFailed) return err(ErrorCode.STORAGE, "guide write failed")
        for ((id, key) in parser.byName) if (id in job.files) job.names[key] = id
        job.channels += parser.channels
        return Outcome.Ok(Unit)
    }

    /** Appends kept programmes to their channel files (`{gen}/{xmltvId}.txt`, ids lowercased). */
    private fun writeTaken(job: IngestJob, taken: Map<String, List<Programme>>) {
        for ((id, list) in taken) {
            if (list.isEmpty()) continue
            try {
                FileOutputStream(File(job.dir, safeName(id) + ".txt"), id in job.files).use {
                    it.write(Epg.formatLines(list).toByteArray(Charsets.UTF_8))
                }
            } catch (e: IOException) {
                job.writeFailed = true
            }
            job.files.add(id)
            job.programmes += list.size
        }
    }

    /** Swaps the new generation in: index.json points at it, older generations go. */
    internal fun commitIngest(job: IngestJob, urlKey: String): Outcome<IngestResult> {
        val index = EpgIndex(job.now, job.gen, urlKey, job.fromSec, job.toSec, job.files.toSet(), job.names.toMap(), job.files.size, job.programmes)
        if (!writeJson(File(job.root, "index.json"), EpgIndex.serializer(), index)) {
            abortIngest(job)
            return err(ErrorCode.STORAGE, "guide index write failed")
        }
        job.root.listFiles()?.forEach { if (it.isDirectory && it.name.startsWith("x") && it.name != job.gen) it.deleteRecursively() }
        indexes[job.sourceId] = index
        synchronized(mem) { mem.clear() }
        return Outcome.Ok(IngestResult(index.channels, index.programmes))
    }

    internal fun abortIngest(job: IngestJob) {
        job.dir.deleteRecursively()
    }

    // ---- XMLTV storage ---------------------------------------------------------------------------

    /**
     * The source's guide index, kept in memory; a guide whose folder vanished (the cache was
     * cleared) reads as missing.
     */
    internal fun readIndex(sourceId: String): EpgIndex? {
        val root = cache.epgDir(sourceId)
        val idx = indexes[sourceId]
            ?: readJson(File(root, "index.json"), EpgIndex.serializer())?.also { indexes[sourceId] = it }
            ?: return null
        if (idx.gen.isEmpty() || !File(root, idx.gen).isDirectory) {
            indexes.remove(sourceId)
            return null
        }
        return idx
    }

    /** Forgets what is held in memory (tests: read the files again). */
    internal fun dropMemory() {
        indexes.clear()
        synchronized(mem) { mem.clear() }
    }

    /**
     * For Settings' Clear cache and Reset, called before the cache is wiped: stops every guide
     * download that is running or queued and returns once none can write any more, then forgets
     * what is held in memory and the remembered failures, so the next ask starts from nothing.
     */
    suspend fun reset() {
        dropMemory()
    }

    /**
     * The XMLTV id a channel's guide is stored under: its epgId when the guide has it, else the
     * guide channel whose display name matches its name; "" for none.
     */
    private fun xmltvIdOf(idx: EpgIndex, channel: Channel): String {
        val e = channel.epgId.lowercase()
        if (e.isNotEmpty() && e in idx.ids) return e
        val key = Xmltv.nameKey(channel.name)
        return if (key.isNotEmpty()) idx.names[key] ?: "" else ""
    }

    /** A channel's stored XMLTV programmes (sorted), empty when the guide doesn't have it. */
    private fun xmltvList(sourceId: String, idx: EpgIndex, channel: Channel): List<Programme> {
        val xid = xmltvIdOf(idx, channel)
        if (xid.isEmpty()) return emptyList()
        val file = File(File(cache.epgDir(sourceId), idx.gen), safeName(xid) + ".txt")
        synchronized(mem) { mem[file.path] }?.let { return it }
        val text = try {
            file.readText(Charsets.UTF_8)
        } catch (e: IOException) {
            ""
        }
        val list = Epg.normalize(Epg.parseLines(text))
        synchronized(mem) {
            if (mem.size >= 300) mem.clear()
            mem[file.path] = list
        }
        return list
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
