// M3U playlists (m3u area): a port of roku/app/components/lib/M3u.brs, itself a port of
// crates/iptv-core/src/m3u (importer.rs, series.rs) and catalog/title.rs. The line parser is in
// M3uParser.kt, the catch-up address builder in M3uCatchup.kt. Never logs addresses, names or
// headers.
//
// A sync downloads the playlist to a work folder inside the source's cache folder. When its bytes
// are the ones the catalog in the cache was made from (a SHA-256 of them is kept beside the
// catalog, in m3u-import.json), the sync ends there: nothing is read, written or reloaded.
// Otherwise the file is read line by line (gunzipped when its first bytes say gzip, whatever its
// name) and each parsed item waits in its group's part of a spool, which keeps a few megabytes in
// memory and the rest in one file of the work folder: memory never holds the playlist. An item
// waits as a plain row, numbers and text with their lengths, which costs far less to write and
// read back than the JSON it waited as before. The catalog is then written group by group through
// the Cache: a group's rows are read back into its items, and the episodes of a series group are
// sorted into their shows. An empty or unreadable playlist keeps the previous catalog. The
// header's url-tvg / x-tvg-url / tvg-url becomes source.epgUrl when the user left it empty
// (source.epgAuto holds hash8 of the address the playlist set, so a later playlist address
// replaces it but one the user typed never is).
//
// What a sync writes beyond the design's catalog files:
//   Channel  catchup { type, source } when the channel archives (archive is true only when
//            M3uCatchup.mode can build its address), radio, tvgShift (tvg-shift, the header's as
//            default), fmt ("dash" | "hls" from #KODIPROP), headers.
//   Movie    headers, fmt.
//   Series   ef: the n of the "episode-g-{n}.json" file holding its seasons, a list of
//            { id: seriesId, seasons }, about 1500 episodes a file. Series ids are the series
//            group's id (8 hex) followed by 8 hex of the show, so seriesInfo finds the group
//            without a scan.
// Ids: groups hash8(group-title); channels and movies hash16(url LF name) (the desktop's
// item_id), with "#n" rehashes for exact duplicates; episodes hash their season and episode
// numbers (or name) with the series id, never the URL, so rotating tokens keep them.
//
// M3uReference.kt in the tests is the import as it was before it was made fast (a pattern for
// every part of a line and a title, items waiting as JSON and decoded from it for the catalog);
// M3uEquivalenceTest holds this one to the same catalog files, byte for byte.
package com.philly.tsrustiptv.core

import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.Serializable
import kotlinx.serialization.SerializationException
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.encodeToStream
import java.io.BufferedInputStream
import java.io.Closeable
import java.io.EOFException
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.FilterInputStream
import java.io.IOException
import java.io.InputStream
import java.io.RandomAccessFile
import java.security.MessageDigest
import java.util.zip.GZIPInputStream
import java.util.zip.ZipException

object M3uProvider : Provider {
    override val streamUrlIsLocal: Boolean get() = true
    override val cachesSeriesInfo: Boolean get() = false

    /** The whole download may take this long: playlists reach hundreds of megabytes. */
    private const val DOWNLOAD_TIMEOUT_MS = 600000

    override fun sync(source: Source, env: ProviderEnv, progress: SyncReporter): Outcome<Counts> {
        val url = source.url.trim()
        if (url.isEmpty()) return err(ErrorCode.FORMAT, "no playlist address")
        progress.report("connect", 0, 0)
        val dir = M3u.workDir(env.cache, source.id)
        dir.deleteRecursively()
        try {
            if (!dir.mkdirs()) return err(ErrorCode.STORAGE, "no work folder")
            val file = File(dir, "playlist.m3u")
            val opts = HttpOptions(userAgent = source.userAgent.trim(), timeoutMs = DOWNLOAD_TIMEOUT_MS)
            val res = env.http.download(url, file, opts) { read, total ->
                progress.report("connect", (read / 1024).toInt(), if (total > 0) (total / 1024).toInt() else 0)
            }
            res.error?.let { return it }
            val digest = M3u.fileDigest(file)
            // The playlist the catalog was made from: the catalog stands, and the sync ends here.
            M3u.unchanged(source.id, digest, env)?.let { return Outcome.Ok(it) }
            return M3u.importFile(source, file, dir, env, progress, digest = digest)
        } finally {
            dir.deleteRecursively()
        }
    }

    /** Playlists carry no plot, cast or artwork beyond the poster on the Movie item. */
    override fun movieInfo(source: Source, id: String, env: ProviderEnv): Outcome<MovieInfo> = Outcome.Ok(MovieInfo())

    /** The seasons stored at sync time. NOT_FOUND when the series left the playlist. */
    override fun seriesInfo(source: Source, id: String, env: ProviderEnv): Outcome<SeriesInfo> {
        val groupId = id.take(8)
        val groups = env.cache.groups(source.id, Kind.SERIES) ?: return err(ErrorCode.NOT_FOUND, "no catalog")
        for (g in groups) {
            if (g.id != groupId) continue
            val item = env.cache.items(source.id, Kind.SERIES, g.index)?.firstOrNull { it.id == id } as? Series ?: continue
            val show = M3u.readShows(env.cache, source.id, item.ef ?: 0).firstOrNull { it.id == id }
                ?: return err(ErrorCode.NOT_FOUND, "no episodes")
            return Outcome.Ok(SeriesInfo(year = item.year, seasons = show.seasons))
        }
        return err(ErrorCode.NOT_FOUND, "no such series")
    }

    /**
     * Built without a request: the entry's address, its headers over the source's user agent, the
     * format from #KODIPROP or else from the address. `start` and `duration` on a live channel
     * build the catch-up address.
     */
    override fun streamUrl(source: Source, request: StreamRequest, env: ProviderEnv): Outcome<StreamAddress> {
        val item = request.item
        val url: String?
        val own: StreamHeaders?
        val fmt: String?
        when (item) {
            is Channel -> { url = item.url; own = item.headers; fmt = item.fmt }
            is Movie -> { url = item.url; own = item.headers; fmt = item.fmt }
            is Episode -> { url = item.url; own = item.headers; fmt = null }
        }
        val address = (url ?: "").trim()
        if (address.isEmpty()) return err(ErrorCode.NOT_FOUND, "no stream address")
        val agent = source.userAgent.trim()
        val headers = mergeHeaders(if (agent.isEmpty()) null else StreamHeaders(userAgent = agent), own)

        val start = request.start ?: 0
        if (start > 0 && request.kind != Kind.MOVIE && request.kind != Kind.EPISODE) {
            val archive = if (item is Channel) M3uCatchup.url(item, start, start + (request.duration ?: 0), nowSec()) else ""
            if (archive.isEmpty()) return err(ErrorCode.UNSUPPORTED, "no catch-up for this channel")
            return Outcome.Ok(StreamAddress(archive, streamFormat(archive), headers))
        }
        return Outcome.Ok(StreamAddress(address, fmt?.takeIf { it.isNotEmpty() } ?: streamFormat(address), headers))
    }

    /** Playlists have no account. */
    override fun account(source: Source, env: ProviderEnv): Outcome<Account?> = Outcome.Ok(null)

    override fun shortEpg(source: Source, channel: Channel, env: ProviderEnv): Outcome<List<Programme>> = Outcome.Ok(emptyList())
}

/** The seasons of one show, as stored in an episode-g-{n}.json file. */
@Serializable
internal data class M3uShow(val id: String, val seasons: List<Season> = emptyList())

/**
 * An episode held back in a spool file until the playlist ends: `k` the show's index, `s` and `n`
 * season and episode, `t` title, `nm` the entry's name, `sd` the id seed, `u` address, `x`
 * extension, `d` seconds, `p` still, `h` headers.
 */
internal data class M3uEpisodeRow(
    val k: Int,
    val s: Int,
    val n: Int,
    val t: String = "",
    val nm: String = "",
    val sd: String = "",
    val u: String = "",
    val x: String = "",
    val d: Int = 0,
    val p: String = "",
    val h: StreamHeaders? = null,
)

/**
 * m3u-import.json, a side file of the source's cache folder: what the catalog there was imported
 * from. `digest` is the SHA-256 of the playlist's bytes as downloaded, `syncedAt` the meta's time
 * of the catalog it was written for, `year` the year the import read title years in, `v` the
 * importer's [M3u.IMPORT_VERSION], `episodeFiles` how many episode-g-{n}.json files the catalog
 * has, `bytes` the size of the catalog's files together ([M3u.catalogBytes]) and `epg` the guide
 * addresses of the playlist's header.
 */
@Serializable
internal data class M3uStamp(
    val v: Int = 0,
    val digest: String = "",
    val syncedAt: Long = 0,
    val year: Int = 0,
    val episodeFiles: Int = 0,
    val bytes: Long = 0,
    val epg: List<String> = emptyList(),
)

/** The import, and the rules it shares with the tests. */
internal object M3u {
    /** Episodes per episode-g-{n}.json file, about. */
    const val EPISODES_PER_FILE = 1500

    /**
     * Raise it whenever the import would make another catalog of the same playlist (a rule of
     * classification, titles or ids changed, or what the cache writes for an item): a playlist
     * that did not change is then imported once more instead of being passed over. M3uTest
     * holds the catalog files of the fixture to the version: a change that shows there fails
     * until the version is raised.
     */
    const val IMPORT_VERSION = 1

    /** The side file holding the [M3uStamp]. */
    const val STAMP_FILE = "m3u-import.json"

    private val showList = ListSerializer(M3uShow.serializer())

    /** Where a sync keeps the download and the spool's work file; removed with the source's cache. */
    fun workDir(cache: Cache, sourceId: String): File = File(cache.dir(sourceId), "m3u-work")

    fun readShows(cache: Cache, sourceId: String, fileIndex: Int): List<M3uShow> =
        cache.decode(sourceId, "episode-g-$fileIndex.json", showList) ?: emptyList()

    // ---- import ----------------------------------------------------------------------------------

    /**
     * Parses a downloaded playlist file and writes the catalog. Separate from sync so tests run it
     * on fixture files. `workDir` holds the spool's work file; `maxLine` is the longest line kept;
     * `digest` is the file's [fileDigest] when the caller wants the import remembered for
     * [unchanged], "" for an import that is not; `spoolBytes` is how much of the spool waits in
     * memory.
     */
    fun importFile(
        source: Source,
        file: File,
        workDir: File,
        env: ProviderEnv,
        progress: SyncReporter?,
        maxLine: Int = M3uLines.MAX_LINE,
        digest: String = "",
        spoolBytes: Int = M3uSpool.FLUSH_BYTES,
    ): Outcome<Counts> {
        val year = thisYear
        val spool = M3uSpool(workDir, spoolBytes)
        val builder = M3uBuilder(spool, year)
        val parser = M3uParser(builder::add)
        try {
            val sizeKb = (file.length() / 1024).toInt()
            val raw = CountingStream(FileInputStream(file))
            raw.use {
                var input: InputStream = BufferedInputStream(raw, 65536)
                if (sniff(input) == "gzip") input = BufferedInputStream(GZIPInputStream(input, 65536), 65536)
                if (sniff(input) == "utf16") return err(ErrorCode.FORMAT, "UTF-16 playlist")
                var lines = 0
                M3uLines(input, maxLine).forEach { line ->
                    if (line == null) parser.longLine() else parser.line(line)
                    if (++lines % 512 == 0) {
                        checkCancelled()
                        progress?.report("live", (raw.count / 1024).toInt(), sizeKb)
                    }
                }
            }
            parser.end()
            progress?.report("live", sizeKb, sizeKb)
            // The download is not needed any more: its space goes to the catalog.
            file.delete()
            if (!parser.sawHeader && parser.entries == 0) return err(ErrorCode.FORMAT, "not an M3U playlist")
            if (builder.items == 0) return err(ErrorCode.PARSE, "the playlist is empty")

            val w = env.cache.beginSync(source.id)
            if (!w.ok) return err(ErrorCode.STORAGE, "cache write failed")
            val counts = try {
                builder.writeCatalog(w, progress)
            } catch (e: Exception) {
                w.abort()
                throw e
            }
            // The stamp names the catalog it was written for, so it goes before that catalog does.
            env.cache.file(source.id, STAMP_FILE).delete()
            if (!w.commit(counts)) return err(ErrorCode.STORAGE, "cache write failed")
            saveEpgUrl(source.id, parser.epgUrls, env.store)
            if (digest.isNotEmpty()) {
                val stamp = M3uStamp(
                    IMPORT_VERSION, digest, env.cache.meta(source.id)?.syncedAt ?: 0, year, builder.episodeFiles,
                    catalogBytes(env.cache, source.id, builder.episodeFiles), parser.epgUrls,
                )
                env.cache.writeText(source.id, STAMP_FILE, Model.json.encodeToString(M3uStamp.serializer(), stamp))
            }
            return Outcome.Ok(counts)
        } catch (e: ZipException) {
            return err(ErrorCode.FORMAT, "damaged gzip playlist")
        } catch (e: EOFException) {
            return err(ErrorCode.FORMAT, "damaged gzip playlist")
        } catch (e: IOException) {
            return err(ErrorCode.STORAGE, "playlist work files: " + e.javaClass.simpleName)
        } catch (e: SerializationException) {
            return err(ErrorCode.STORAGE, "spool read failed")
        } finally {
            spool.close()
            file.delete()
        }
    }

    /** The SHA-256 of a file's bytes in hex, "" when it can't be read. */
    fun fileDigest(file: File): String {
        val sha = MessageDigest.getInstance("SHA-256")
        try {
            FileInputStream(file).use { input ->
                val buf = ByteArray(65536)
                while (true) {
                    val n = input.read(buf)
                    if (n < 0) break
                    sha.update(buf, 0, n)
                    checkCancelled()
                }
            }
        } catch (e: IOException) {
            return ""
        }
        val hex = StringBuilder(64)
        for (b in sha.digest()) hex.append("0123456789abcdef"[(b.toInt() shr 4) and 15]).append("0123456789abcdef"[b.toInt() and 15])
        return hex.toString()
    }

    /**
     * The counts of the catalog in the cache when it was imported from a playlist with this
     * [fileDigest] and an import now would write the same files again: the stamp is this importer's
     * and this year's, the catalog is the one it was written for, and none of its files is
     * missing or of another size than the import left it (a category file can vanish by itself
     * or be cut short by a power cut, and only an import brings it back). Null when the playlist
     * has to be imported. The guide address is looked after as an import does.
     */
    fun unchanged(sourceId: String, digest: String, env: ProviderEnv): Counts? {
        if (digest.isEmpty()) return null
        val cache = env.cache
        val stamp = cache.decode(sourceId, STAMP_FILE, M3uStamp.serializer()) ?: return null
        if (stamp.v != IMPORT_VERSION || stamp.digest != digest || stamp.year != thisYear) return null
        val meta = cache.meta(sourceId) ?: return null
        if (meta.syncedAt != stamp.syncedAt) return null
        val bytes = catalogBytes(cache, sourceId, stamp.episodeFiles)
        if (bytes < 0 || bytes != stamp.bytes) return null
        saveEpgUrl(sourceId, stamp.epg, env.store)
        return meta.counts
    }

    /**
     * The size in bytes, together, of the files of the catalog in the cache that only an import
     * brings back: the three group lists, every group's file, `episodeFiles` episode files and
     * search.txt. -1 when one of them is missing. Each file is asked one thing, its size: a
     * refresh that finds the playlist unchanged spends its time here, a file call a group.
     */
    fun catalogBytes(cache: Cache, sourceId: String, episodeFiles: Int): Long {
        var bytes = 0L
        // A list file holds "[]" at least: one of no bytes is missing, or was cut to nothing.
        fun add(name: String): Boolean {
            val length = cache.file(sourceId, name).length()
            bytes += length
            return length > 0
        }
        for (kind in Kind.catalog) {
            val groups = cache.groups(sourceId, kind) ?: return -1
            if (!add("$kind-groups.json")) return -1
            for (g in groups) if (!add("$kind-g-${g.index}.json")) return -1
        }
        for (n in 0 until episodeFiles) if (!add("episode-g-$n.json")) return -1
        // search.txt may be whole with nothing in it.
        val search = cache.file(sourceId, "search.txt")
        return if (search.isFile) bytes + search.length() else -1
    }

    /**
     * Stops a worker whose thread was interrupted. A cancelled caller then ends with a
     * CancellationException; a call stopped by Catalog.clearAll answers Err(CANCELLED).
     */
    fun checkCancelled() {
        if (Thread.currentThread().isInterrupted) throw InterruptedException()
    }

    /** "gzip", "utf16" or "" from a stream's first two bytes, which stay unread. */
    private fun sniff(input: InputStream): String {
        input.mark(2)
        val a = input.read()
        val b = input.read()
        input.reset()
        return if (b < 0) "" else sniff(a, b)
    }

    /** "gzip", "utf16" or "" from a file's first two bytes. */
    fun sniff(a: Int, b: Int): String = when {
        a == 0x1F && b == 0x8B -> "gzip"
        (a == 0xFF && b == 0xFE) || (a == 0xFE && b == 0xFF) -> "utf16"
        (a == 0x23 && b == 0) || (a == 0 && b == 0x23) -> "utf16"
        else -> ""
    }

    /** Counts the bytes read from the file, for progress (the count runs a buffer ahead). */
    private class CountingStream(input: InputStream) : FilterInputStream(input) {
        var count = 0L

        override fun read(): Int = super.read().also { if (it >= 0) count++ }

        override fun read(b: ByteArray, off: Int, len: Int): Int = super.read(b, off, len).also { if (it > 0) count += it }
    }

    /**
     * Sets the source's guide address to the playlist's when the user left it empty, or when it
     * still holds the guide an earlier sync took from the playlist.
     */
    private fun saveEpgUrl(sourceId: String, urls: List<String>, store: Store) {
        val pick = pickEpgUrl(urls)
        if (pick.isEmpty()) return
        val source = store.source(sourceId) ?: return
        val current = source.epgUrl.trim()
        if (current.isNotEmpty() && (source.epgAuto.isEmpty() || source.epgAuto != hash8(current))) return
        if (current == pick) return
        store.updateSource(sourceId) { it.copy(epgUrl = pick, epgAuto = hash8(pick)) }
    }

    /**
     * The playlist's guide address: the first it lists, "" for none. (The Roku channel skips
     * gzipped guides here; this app reads them.)
     */
    fun pickEpgUrl(urls: List<String>): String = urls.firstOrNull() ?: ""

    // ---- classification (importer.rs) ------------------------------------------------------------

    /**
     * "radio", "movie" or "live". Movies may still be series episodes ([detect]). `path` is the
     * entry's [urlPathLower], for a caller that has it already.
     */
    fun classify(e: M3uEntry, path: String = urlPathLower(e.url)): String {
        if (e.radio) return "radio"
        if (path.contains("/movie/") || path.contains("/series/")) return "movie"
        if (path.endsWith(".mkv") || path.endsWith(".avi") || path.endsWith(".mov") || path.endsWith(".m4v")) return "movie"
        if (hasMovieExtension(e.url)) {
            val g = e.group.lowercase()
            if (g.contains("movie") || g.contains("vod") || g.contains("film")) return "movie"
        }
        return "live"
    }

    /** The lowercased path of a URL (no scheme, host, query or fragment). */
    fun urlPathLower(url: String): String {
        val end = queryStart(url)
        val scheme = url.indexOf("://")
        val slash = url.indexOf('/', if (scheme in 0 until end) scheme + 3 else 0)
        return if (slash < 0 || slash >= end) "" else url.substring(slash, end).lowercase()
    }

    /** Where a URL's query or fragment starts, its length when it has neither. */
    private fun queryStart(url: String): Int {
        var end = url.indexOf('?')
        if (end < 0) end = url.length
        val hash = url.indexOf('#')
        return if (hash in 0 until end) hash else end
    }

    private fun hasMovieExtension(url: String): Boolean {
        val path = url.substring(0, queryStart(url)).lowercase()
        return path.endsWith(".mp4") || path.endsWith(".mkv") || path.endsWith(".avi") || path.endsWith(".m4v") || path.endsWith(".mov")
    }

    /** The container extension of a URL's last path segment ("mkv"): 1 to 5 letters or digits, else "". */
    fun urlExt(url: String): String {
        val end = queryStart(url)
        val dot = url.lastIndexOf('.', end - 1)
        if (dot < 0 || dot < url.lastIndexOf('/', end - 1)) return ""
        val ext = url.substring(dot + 1, end).lowercase()
        if (ext.isEmpty() || ext.length > 5 || !ext.all { it in 'a'..'z' || it in '0'..'9' }) return ""
        return ext
    }

    // ---- series detection (series.rs) ------------------------------------------------------------

    /** An episode marker: the title's characters before it, up to its end, and its numbers. */
    class Marker(val start: Int, val finish: Int, val season: Int, val episode: Int)

    /**
     * The episode marker of a title: S01E02, then 1x02, then "Season 1 Episode 2"; or null. A
     * form counts wherever it stands before the next form does, and the first place a form fits
     * is its marker. A marker starts the title or follows a character that is no letter or
     * digit of ASCII. Its letters count in either case, and as the patterns this was written from
     * folded them on the JVM: "ſ" is an s, "ı" and "İ" are an i, and those and the Kelvin sign are
     * letters. (Those patterns read the title before the marker with ".", which stops at a line
     * break: no marker starts more than one character past the first of those.)
     */
    fun marker(title: String): Marker? {
        val n = title.length
        var last = n - 1
        for (i in 0 until n) {
            val c = title[i]
            if (c == '\n' || c == '\r' || c == '\u0085' || c == '\u2028' || c == '\u2029') {
                last = minOf(last, i + 1)
                break
            }
        }
        // One pass for the three forms: the first S01E02 is the marker wherever the others stand, so
        // the first of each of those is only kept for the end.
        var byX: Marker? = null
        var inWords: Marker? = null
        for (at in 0..last) {
            // What a form starts with, asked before anything dearer: a digit for 1x02, else an s
            // (or a letter beyond ASCII, which may be one in another case).
            val c = title[at]
            val digit = M3uParser.isDigit(c)
            if (!digit && c != 's' && c != 'S' && c < '\u0080') continue
            if (at > 0 && isAlnum(title[at - 1])) continue
            if (digit) {
                if (byX == null) byX = seasonXEpisode(title, at)
            } else {
                seasonEpisode(title, at)?.let { return it }
                if (inWords == null) inWords = seasonWords(title, at)
            }
        }
        return byX ?: inWords
    }

    /** A letter or digit of ASCII, or a letter beyond it that changes case into one. */
    private fun isAlnum(c: Char): Boolean {
        if (c < '\u0080') return c in 'a'..'z' || c in 'A'..'Z' || c in '0'..'9'
        val capital = Character.toUpperCase(c)
        return capital in 'A'..'Z' || Character.toLowerCase(capital) in 'a'..'z'
    }

    /** True when `c` is the small ASCII letter `small` in either case. */
    private fun isLetter(c: Char, small: Char): Boolean =
        c == small || c + 32 == small || (c >= '\u0080' && Character.toLowerCase(Character.toUpperCase(c)) == small)

    /** True when `s` holds `word`, small ASCII letters, at `at` in either case. */
    private fun holdsWord(s: String, at: Int, word: String): Boolean {
        if (at + word.length > s.length) return false
        for (k in word.indices) if (!isLetter(s[at + k], word[k])) return false
        return true
    }

    /** Where the run of digits at `at` ends. */
    private fun digitsEnd(s: String, at: Int): Int {
        var i = at
        while (i < s.length && M3uParser.isDigit(s[i])) i++
        return i
    }

    /** The number written in s[from, to), a few digits. */
    private fun digits(s: String, from: Int, to: Int): Int {
        var v = 0
        for (i in from until to) v = v * 10 + (s[i] - '0')
        return v
    }

    /** "S01E02", "s1.e2", "S01 Ep 03", "S02-E10" at `at`, or null: up to three digits, then up to four. */
    private fun seasonEpisode(s: String, at: Int): Marker? {
        val n = s.length
        if (at >= n || !isLetter(s[at], 's')) return null
        val season = digitsEnd(s, at + 1)
        if (season - (at + 1) !in 1..3) return null
        var i = season
        while (i < n && (s[i] == ' ' || s[i] == '.' || s[i] == '_' || s[i] == '-')) i++
        if (i >= n || !isLetter(s[i], 'e')) return null
        i++
        if (i < n && isLetter(s[i], 'p')) {
            i++
            if (i < n && (s[i] == ' ' || s[i] == '.')) i++
        }
        val episode = digitsEnd(s, i)
        if (episode - i !in 1..4) return null
        return Marker(at, episode, digits(s, at + 1, season), digits(s, i, episode))
    }

    /** "1x02", "10x115" at `at`, or null: one or two digits, an x, two or three digits, then no letter or digit. */
    private fun seasonXEpisode(s: String, at: Int): Marker? {
        val n = s.length
        val season = digitsEnd(s, at)
        if (season - at !in 1..2 || season >= n || !isLetter(s[season], 'x')) return null
        val episode = digitsEnd(s, season + 1)
        if (episode - (season + 1) !in 2..3 || (episode < n && isAlnum(s[episode]))) return null
        return Marker(at, episode, digits(s, at, season), digits(s, season + 1, episode))
    }

    /** "Season 1 Episode 2", "season 3, episode 4" at `at`, or null: up to three spaces, commas, dots, colons or dashes between. */
    private fun seasonWords(s: String, at: Int): Marker? {
        val n = s.length
        if (!holdsWord(s, at, "season")) return null
        val number = skipSpaces(s, at + 6)
        val season = digitsEnd(s, number)
        if (season - number !in 1..3) return null
        var k = season
        while (k < n && (M3uParser.isSpace(s[k]) || s[k] == ',' || s[k] == '.' || s[k] == ':' || s[k] == '-')) k++
        if (k - season > 3 || !holdsWord(s, k, "episode")) return null
        k = skipSpaces(s, k + 7)
        val episode = digitsEnd(s, k)
        if (episode - k !in 1..4) return null
        return Marker(at, episode, digits(s, number, season), digits(s, k, episode))
    }

    class Detected(val show: String, val numbered: Boolean, val season: Int, val episode: Int, val title: String)

    /**
     * Whether a movie-classified entry is a series episode: a title with an episode marker or a
     * /series/ URL. Null when it is a movie. `path` is the entry's [urlPathLower], for a caller
     * that has it already.
     */
    fun detect(e: M3uEntry, path: String? = null): Detected? {
        val mk = marker(e.name)
        val name = e.name.trim()
        if (mk == null) {
            return if ((path ?: urlPathLower(e.url)).contains("/series/")) Detected(name, false, 0, 0, name) else null
        }
        val rest = e.name.substring(mk.finish).trimStart { it.isWhitespace() || it in "-–—:|.,_)]" }.trim()
        var show = cleanShow(e.name.substring(0, mk.start))
        if (show.isEmpty()) {
            // "S01E02 - Pilot": the show is in tvg-name (before its own marker), else the group.
            if (e.tvgName.isNotEmpty()) {
                val tm = marker(e.tvgName)
                show = cleanShow(if (tm != null) e.tvgName.substring(0, tm.start) else e.tvgName)
                if (show.lowercase() == rest.lowercase()) show = ""
            }
            if (show.isEmpty()) show = e.group.trim()
            if (show.isEmpty()) show = name
        }
        return Detected(show, true, mk.season, mk.episode, rest.ifEmpty { name })
    }

    /** The show title before a marker, without trailing separators. */
    private fun cleanShow(s: String): String = s.trimEnd { it.isWhitespace() || it in "-–—:|.,_([#" }.trim()

    // ---- titles (catalog/title.rs) ---------------------------------------------------------------

    private const val QUALITY = "4k|uhd|fhd|hd|sd|hdr|hdr10|1080p|720p|2160p|480p|hevc|x26[45]|h\\.?26[45]|multi(?:[- ]?sub)?|vostfr|vost"
    private val bracketTag = Regex("\\[[^\\]]*\\]")
    private val parenTag = Regex(
        "\\(\\s*(?:$QUALITY|vf|vo|dv|dual(?: audio)?|sub(?:bed|s)?|dubbed|extended|remastered|imax|3d)\\s*\\)",
        RegexOption.IGNORE_CASE,
    )
    private val trailingQuality = Regex("[\\s._|-]+(?:$QUALITY|dual|imax|3d)\\s*$", RegexOption.IGNORE_CASE)
    private val codeTag = Regex("\\[\\s*([A-Za-z]{2,3})\\s*\\]")

    /** Codes accepted before a colon ("EN: Title"); a colon after any capitals is too risky ("CSI: Miami"). */
    private val colonCodes = setOf(
        "AL", "AR", "AT", "AU", "BE", "BG", "BR", "CA", "CH", "CN", "CZ", "DE", "DK", "EN", "ES", "EX", "FI", "FR", "GR", "HR",
        "HU", "IE", "IL", "IN", "IR", "IT", "JP", "KR", "KU", "LAT", "MX", "NL", "NO", "PK", "PL", "PT", "RO", "RS", "RU", "SE",
        "SI", "SK", "SQ", "TR", "UA", "UK", "US", "VOD", "VOSE", "4K",
    )
    private val countries = setOf("US", "USA", "UK", "GB", "AU", "AUS", "CA", "NZ", "IE")

    /** `year` is 0 for none. */
    class TitleBase(val base: String, val year: Int)

    /**
     * A provider title without language prefixes, quality tags and year. The import asks it of
     * each show once, and a movie only [titleYear]. Prefixes, years, spaces and the separators at
     * either end are read by hand; a pattern is left for the tags and the quality words, and is
     * only asked of a title that holds what a match of it needs (a bracket, a quality word at the
     * end), so a plain title asks none.
     */
    fun titleBase(title: String): TitleBase {
        val original = title.trim()
        var s = original
        var year = 0

        afterPrefixes(s).let { if (it > 0) s = s.substring(it) }

        // The first year in brackets becomes a space. One too far ahead stays, and leaves the dash year to try.
        val bracket = bracketYear(s, 0)
        if (bracket >= 0) {
            val at = skipSpaces(s, bracket + 1)
            val found = digits(s, at, at + 4)
            if (found <= thisYear + 2) {
                year = found
                s = s.substring(0, bracket) + " " + s.substring(skipSpaces(s, at + 4) + 1)
            }
        }
        if (year == 0) {
            val at = dashYear(s, 0)
            if (at >= 0) {
                val found = digits(s, at, at + 4)
                if (found <= thisYear + 2) {
                    year = found
                    // From the space before the dash on, but for a line break that ends the title.
                    var dash = at
                    while (M3uParser.isSpace(s[dash - 1])) dash--
                    s = s.substring(0, dash - 2) + if (isLineEnd(s[s.length - 1])) s.substring(s.length - 1) else ""
                }
            }
        }

        if (s.indexOf('[') >= 0) s = bracketTag.replace(s, " ")
        if (s.indexOf('(') >= 0) s = parenTag.replace(s, " ")
        while (mayEndInQuality(s)) {
            val next = trailingQuality.replaceFirst(s, "")
            if (next.length == s.length || next.isBlank()) break
            s = next
        }
        s = collapseSpaces(s)
        var start = 0
        while (start < s.length && isSeparator(s[start])) start++
        // The separators that end the title go too, also those before a line break that ends it (which stays).
        val kept = if (start < s.length && isLineEnd(s[s.length - 1])) 1 else 0
        var end = s.length - kept
        while (end > start && isSeparator(s[end - 1])) end--
        if (start > 0 || end < s.length - kept) s = s.substring(start, end) + s.substring(s.length - kept)
        return TitleBase(s.ifEmpty { original }, year)
    }

    /** A separator a title does not start or end with: a space, a dash, a colon, a bar, an underscore, a dot or a comma. */
    private fun isSeparator(c: Char): Boolean =
        M3uParser.isSpace(c) || c == '-' || c == '–' || c == ':' || c == '|' || c == '_' || c == '.' || c == ','

    /**
     * A line break that is no space. The patterns these rules were written from let a title end
     * before one: what they looked for at the end of a title, they also found in front of it.
     */
    private fun isLineEnd(c: Char): Boolean = c == '\u0085' || c == '\u2028' || c == '\u2029'

    /** s with each run of spaces as one space; s itself when every run already is one. */
    private fun collapseSpaces(s: String): String {
        var i = 0
        while (i < s.length && !(M3uParser.isSpace(s[i]) && (s[i] != ' ' || (i + 1 < s.length && M3uParser.isSpace(s[i + 1]))))) i++
        if (i == s.length) return s
        val out = StringBuilder(s.length).append(s, 0, i)
        while (i < s.length) {
            if (M3uParser.isSpace(s[i])) {
                out.append(' ')
                while (i < s.length && M3uParser.isSpace(s[i])) i++
            } else {
                out.append(s[i++])
            }
        }
        return out.toString()
    }

    /**
     * False when [trailingQuality] cannot match: the last two characters before the spaces that
     * end s are not the last two of a quality word (4k, hd, sd, hdr, hdr10, 1080p, hevc, x264,
     * multi, multi-sub, vostfr, vost, dual, imax, 3d). A character beyond ASCII may fold to a
     * letter of one, so it leaves the answer to the pattern.
     */
    private fun mayEndInQuality(s: String): Boolean {
        var end = s.length
        while (end > 0 && (M3uParser.isSpace(s[end - 1]) || isLineEnd(s[end - 1]))) end--
        if (end < 2) return false
        var a = s[end - 2]
        var b = s[end - 1]
        if (a >= '\u0080' || b >= '\u0080') return true
        if (a in 'A'..'Z') a += 32
        if (b in 'A'..'Z') b += 32
        return when (b) {
            'k' -> a == '4'
            'd' -> a == 'h' || a == 's' || a == '3'
            'r' -> a == 'd' || a == 'f'
            '0' -> a == '1'
            'p' -> a == '0'
            'c' -> a == 'v'
            '4', '5' -> a == '6'
            'i' -> a == 't'
            'b' -> a == 'u'
            't' -> a == 's'
            'l', 'x' -> a == 'a'
            else -> false
        }
    }

    /** The UTC year now, by arithmetic: a Calendar made for every title with a year was slow on a TV. */
    val thisYear: Int get() = TitleRules.utcYear(System.currentTimeMillis())

    /**
     * The year [titleBase] reads in a title, 0 for none, when the year now is `thisYear`: the
     * first year in brackets after the language prefixes, else a year after a dash at the end,
     * and neither later than two years from now. Every movie of a playlist asks it.
     */
    fun titleYear(title: String, thisYear: Int): Int {
        val s = title.trim()
        val from = afterPrefixes(s)
        val bracket = bracketYear(s, from)
        if (bracket >= 0) {
            val at = skipSpaces(s, bracket + 1)
            val year = digits(s, at, at + 4)
            if (year <= thisYear + 2) return year
        }
        val at = dashYear(s, from)
        if (at < 0) return 0
        val year = digits(s, at, at + 4)
        return if (year <= thisYear + 2) year else 0
    }

    /** The index of the bracket that opens the first year in brackets at or after `from`, "(1999)" or "[ 2001 ]", or -1. */
    private fun bracketYear(s: String, from: Int): Int {
        for (i in from until s.length) {
            if (s[i] != '(' && s[i] != '[') continue
            val at = skipSpaces(s, i + 1)
            if (!isYear(s, at)) continue
            val close = skipSpaces(s, at + 4)
            if (close < s.length && (s[close] == ')' || s[close] == ']')) return i
        }
        return -1
    }

    /**
     * The index of the digits of a year that ends s after a dash with a space before it,
     * "Title - 1999", or -1; nothing of it lies before `from`. Spaces may follow the dash and the
     * year, and a line break that is no space may end s after them.
     */
    private fun dashYear(s: String, from: Int): Int {
        var end = s.length
        if (end > from && isLineEnd(s[end - 1])) end--
        while (end > from && M3uParser.isSpace(s[end - 1])) end--
        val at = end - 4
        if (at < from || !isYear(s, at)) return -1
        var dash = at
        while (dash > from && M3uParser.isSpace(s[dash - 1])) dash--
        if (dash - 2 < from || (s[dash - 1] != '-' && s[dash - 1] != '–') || !M3uParser.isSpace(s[dash - 2])) return -1
        return at
    }

    /** True when s holds a year of the 1900s or 2000s at `at`. */
    private fun isYear(s: String, at: Int): Boolean =
        at + 4 <= s.length && ((s[at] == '1' && s[at + 1] == '9') || (s[at] == '2' && s[at + 1] == '0')) &&
            M3uParser.isDigit(s[at + 2]) && M3uParser.isDigit(s[at + 3])

    /**
     * Where a trimmed title goes on once its language prefixes are passed over, as [titleBase]
     * strips them: up to three rounds of a bracket prefix, a dash prefix and a colon prefix, none
     * of which may take the whole of what is left.
     */
    private fun afterPrefixes(s: String): Int {
        val n = s.length
        var from = 0
        for (attempt in 1..3) {
            val before = from
            afterBracketPrefix(s, from).let { if (it in from + 1 until n) from = it }
            afterDashPrefix(s, from).let { if (it in from + 1 until n) from = it }
            afterColonPrefix(s, from).let { if (it in from + 1 until n) from = it }
            if (from == before) break
        }
        return from
    }

    private fun skipSpaces(s: String, from: Int): Int {
        var i = from
        while (i < s.length && M3uParser.isSpace(s[i])) i++
        return i
    }

    private fun isCapital(c: Char): Boolean = c in 'A'..'Z'

    /** Where s goes on after "|EN| ", "[FR] - " or "(DE): " at `from`, or -1. */
    private fun afterBracketPrefix(s: String, from: Int): Int {
        val n = s.length
        var i = skipSpaces(s, from)
        if (i >= n) return -1
        when (s[i]) {
            '|', '[' -> {
                // One to eight characters (a pair of surrogates is one) that are no space and not the closing mark.
                val close = if (s[i] == '|') '|' else ']'
                var count = 0
                i++
                while (i < n && s[i] != close && !M3uParser.isSpace(s[i])) {
                    i += if (s[i].isHighSurrogate() && i + 1 < n && s[i + 1].isLowSurrogate()) 2 else 1
                    count++
                }
                if (count !in 1..8 || i >= n || s[i] != close) return -1
                i++
            }
            '(' -> {
                var k = i + 1
                while (k < n && (isCapital(s[k]) || s[k] in 'a'..'z')) k++
                if (k - (i + 1) !in 2..3 || k >= n || s[k] != ')') return -1
                i = k + 1
            }
            else -> return -1
        }
        i = skipSpaces(s, i)
        if (i < n && (s[i] == '-' || s[i] == ':' || s[i] == '|')) i++
        return skipSpaces(s, i)
    }

    /** Where s goes on after "EN - ", "4K-EN - " or "DE | " at `from`, or -1. */
    private fun afterDashPrefix(s: String, from: Int): Int {
        val n = s.length
        val code = skipSpaces(s, from)
        var i = code
        while (i < n && (isCapital(s[i]) || M3uParser.isDigit(s[i]))) i++
        // Two to four capitals and digits, the last a capital.
        if (i - code !in 2..4 || !isCapital(s[i - 1])) return -1
        if (i < n && (s[i] == '-' || s[i] == '_')) {
            var k = i + 1
            while (k < n && isCapital(s[k])) k++
            if (k - (i + 1) !in 2..4) return -1
            i = k
        }
        // A dash needs a space before it, a bar does not; a space follows either.
        val mark = skipSpaces(s, i)
        if (mark >= n || (s[mark] != '|' && (s[mark] != '-' || mark == i))) return -1
        val rest = skipSpaces(s, mark + 1)
        return if (rest == mark + 1) -1 else rest
    }

    /** Where s goes on after "EN: " at `from`, the code one of [colonCodes], or -1. */
    private fun afterColonPrefix(s: String, from: Int): Int {
        val n = s.length
        val code = skipSpaces(s, from)
        var i = code
        while (i < n && (isCapital(s[i]) || M3uParser.isDigit(s[i]))) i++
        if (i - code !in 2..4) return -1
        val colon = skipSpaces(s, i)
        if (colon >= n || s[colon] != ':') return -1
        val rest = skipSpaces(s, colon + 1)
        if (rest == colon + 1 || s.substring(code, i) !in colonCodes) return -1
        return rest
    }

    /**
     * The country tags of a title that mark a local version of a show ("The Office [US]" gives
     * ["US"]), upper-cased; a tag that starts the title is a language prefix and does not count.
     */
    fun countryTags(title: String): List<String> {
        val t = title.trim()
        if (t.indexOf('[') < 0) return emptyList()
        return codeTag.findAll(t).filter { it.range.first > 0 }
            .map { it.groupValues[1].uppercase() }.filter { it in countries }.toList()
    }

    /** `norm` is the grouping title of a show. */
    class ShowTitle(val norm: String, val year: Int)

    /**
     * The grouping title of a show: the base title, spaces collapsed and lowercased, plus its
     * country tags, so "EN - Dark (2017)" and "Dark (2017)" are one show and "The Office [US]" and
     * "The Office [UK]" two.
     */
    fun showTitle(show: String): ShowTitle {
        val tb = titleBase(show)
        val norm = StringBuilder(collapseSpaces(tb.base).trim().lowercase())
        for (tag in countryTags(show)) norm.append(" (").append(tag.lowercase()).append(")")
        return ShowTitle(norm.toString(), tb.year)
    }

    // ---- episodes (series.rs) --------------------------------------------------------------------

    /**
     * Episode ids of one show, in the order of `eps`: the hash of the seed, the series id + LF +
     * the episode's `sd` ("S1E2", or the entry name when it has no marker). Versions of one
     * episode are told apart by name, not playlist order: in name order the first takes the seed's
     * hash, the others hash their name with it, and a repeated name adds "#2", "#3".
     */
    fun episodeIds(eps: List<M3uEpisodeRow>, seriesId: String): List<String> {
        val used = HashSet<String>()
        // Most shows have one version of each episode: every seed stands alone and takes its own hash, in order.
        val seeds = HashSet<String>()
        if (eps.all { seeds.add(it.sd) }) {
            return eps.map { ep ->
                val seed = seriesId + "\n" + ep.sd
                var id = hash16(seed)
                var n = 2
                while (!used.add(id)) {
                    id = hash16("$seed\n#$n")
                    n++
                }
                id
            }
        }
        val bySeed = LinkedHashMap<String, MutableList<Int>>()
        eps.forEachIndexed { i, ep -> bySeed.getOrPut(ep.sd) { ArrayList() }.add(i) }
        val ids = Array(eps.size) { "" }
        for ((part, members) in bySeed) {
            val seed = seriesId + "\n" + part
            val sorted = members.sortedBy { eps[it].nm }
            val firstName = eps[sorted[0]].nm
            for (i in sorted) {
                val own = if (eps[i].nm != firstName) seed + "\n" + eps[i].nm else seed
                var id = hash16(own)
                var n = 2
                while (!used.add(id)) {
                    id = hash16("$own\n#$n")
                    n++
                }
                ids[i] = id
            }
        }
        return ids.asList()
    }

    /** Seasons in number order, episodes in episode order (playlist order on a tie). */
    fun seasons(eps: List<M3uEpisodeRow>, ids: List<String>): List<Season> {
        val bySeason = eps.indices.groupBy { eps[it].s }
        return bySeason.keys.sorted().map { num ->
            val episodes = bySeason.getValue(num).sortedBy { eps[it].n }.map { i ->
                val ep = eps[i]
                Episode(id = ids[i], num = ep.n, title = ep.t, still = ep.p, duration = ep.d, ext = ep.x, url = ep.u, headers = ep.h)
            }
            Season(num, "Season $num", episodes)
        }
    }

    // ---- hashing ---------------------------------------------------------------------------------

    private val digest = ThreadLocal.withInitial { MessageDigest.getInstance("SHA-256") }

    /** The first 8 bytes of sha256(text), as the desktop's ids start. */
    fun hash64(text: String): Long {
        val d = digest.get().digest(text.toByteArray(Charsets.UTF_8))
        var v = 0L
        for (i in 0 until 8) v = (v shl 8) or (d[i].toLong() and 0xFF)
        return v
    }

    /** 16 lowercase hex characters. */
    fun hex16(v: Long): String = java.lang.Long.toHexString(v).padStart(16, '0')

    fun hash16(text: String): String = hex16(hash64(text))

    fun hash8(text: String): String = hash16(text).take(8)
}

/**
 * Where items wait while the playlist is read: each group has a part, and what is added to a part
 * waits in memory. Once everything waiting comes to a few megabytes it is written out, every
 * part's rows one after another at the end of one work file, and each part remembers where its
 * pieces lie there. Memory holds those few megabytes, never the playlist, and a playlist of a few
 * thousand entries makes no work file at all. Close it when the import ends.
 */
internal class M3uSpool(dir: File, private val flushBytes: Int = FLUSH_BYTES) : Closeable {
    /** The work file. */
    val file = File(dir, "spool.rows")
    private val parts = ArrayList<Part>()
    private var waiting = 0
    private var out: FileOutputStream? = null
    private var length = 0L
    private var reading: RandomAccessFile? = null

    /** A new part. */
    fun part(): Part = Part().also { parts.add(it) }

    /** Writes everything that waits to the work file (a new file: a work folder used before may hold one). */
    fun flush() {
        val to = out ?: FileOutputStream(file).also { out = it }
        for (p in parts) length = p.drain(to, length)
        waiting = 0
    }

    override fun close() {
        for (stream in listOf(out, reading)) {
            try {
                stream?.close()
            } catch (e: IOException) {
                // The work folder goes either way.
            }
        }
        out = null
        reading = null
    }

    /** The rows of one group: [int]s, [long]s and [string]s added at its end, which [M3uSpoolReader] reads back. */
    inner class Part {
        private var buf = NONE
        private var n = 0

        /** Where the rows written out lie in the work file, in the order written: a start and a length for each piece. */
        private var pieces = LongArray(0)
        private var pieceCount = 0

        /** Four bytes, the high one first. */
        fun int(v: Int) {
            room(4)
            put(n, v)
            n += 4
            added(4)
        }

        fun long(v: Long) {
            room(8)
            put(n, (v ushr 32).toInt())
            put(n + 4, v.toInt())
            n += 8
            added(8)
        }

        /** The text's length in UTF-8 bytes as an [int], then those bytes. */
        fun string(s: String) {
            // Three bytes a character at most (a pair of surrogates makes four of two).
            room(4 + s.length * 3)
            val start = n
            var at = n + 4
            val b = buf
            var i = 0
            while (i < s.length) {
                val c = s[i++].code
                if (c < 0x80) {
                    b[at++] = c.toByte()
                } else if (c < 0x800) {
                    b[at++] = (0xC0 or (c shr 6)).toByte()
                    b[at++] = (0x80 or (c and 0x3F)).toByte()
                } else if (c in 0xD800..0xDFFF) {
                    val low = if (c < 0xDC00 && i < s.length) s[i].code else 0
                    if (low in 0xDC00..0xDFFF) {
                        i++
                        val point = 0x10000 + ((c - 0xD800) shl 10) + (low - 0xDC00)
                        b[at++] = (0xF0 or (point shr 18)).toByte()
                        b[at++] = (0x80 or ((point shr 12) and 0x3F)).toByte()
                        b[at++] = (0x80 or ((point shr 6) and 0x3F)).toByte()
                        b[at++] = (0x80 or (point and 0x3F)).toByte()
                    } else {
                        // Half a pair, which text decoded from a playlist never holds: as String.toByteArray writes it.
                        b[at++] = '?'.code.toByte()
                    }
                } else {
                    b[at++] = (0xE0 or (c shr 12)).toByte()
                    b[at++] = (0x80 or ((c shr 6) and 0x3F)).toByte()
                    b[at++] = (0x80 or (c and 0x3F)).toByte()
                }
            }
            put(start, at - start - 4)
            n = at
            added(at - start)
        }

        private fun put(at: Int, v: Int) {
            buf[at] = (v ushr 24).toByte()
            buf[at + 1] = (v ushr 16).toByte()
            buf[at + 2] = (v ushr 8).toByte()
            buf[at + 3] = v.toByte()
        }

        /** Makes room for `count` more bytes. */
        private fun room(count: Int) {
            if (n + count > buf.size) buf = buf.copyOf(maxOf(buf.size * 2, n + count, 256))
        }

        private fun added(count: Int) {
            waiting += count
            if (waiting >= flushBytes) this@M3uSpool.flush()
        }

        /** Writes what waits at `at`, the end of the work file, and answers the new end; the memory it took goes with it. */
        fun drain(to: FileOutputStream, at: Long): Long {
            if (n == 0) return at
            to.write(buf, 0, n)
            if (pieceCount > 0 && pieces[2 * pieceCount - 2] + pieces[2 * pieceCount - 1] == at) {
                // Nothing of another part came between: the last piece grows.
                pieces[2 * pieceCount - 1] += n.toLong()
            } else {
                if (2 * pieceCount == pieces.size) pieces = pieces.copyOf(maxOf(4, pieces.size * 2))
                pieces[2 * pieceCount] = at
                pieces[2 * pieceCount + 1] = n.toLong()
                pieceCount++
            }
            val end = at + n
            buf = NONE
            n = 0
            return end
        }

        /**
         * The rows from the first: the pieces in the work file, then what still waits in memory.
         * One part is read at a time, and nothing is added while one is read.
         */
        fun open(): InputStream = object : InputStream() {
            private var piece = 0
            private var at = 0L
            private var left = 0L
            private var taken = 0

            override fun read(): Int = throw UnsupportedOperationException()

            override fun read(b: ByteArray, off: Int, len: Int): Int {
                while (left == 0L && piece < pieceCount) {
                    at = pieces[2 * piece]
                    left = pieces[2 * piece + 1]
                    piece++
                }
                if (left > 0) {
                    val from = reading ?: RandomAccessFile(file, "r").also { reading = it }
                    from.seek(at)
                    val got = from.read(b, off, minOf(len.toLong(), left).toInt())
                    if (got <= 0) throw IOException("spool")
                    at += got
                    left -= got
                    return got
                }
                if (taken == n) return -1
                val count = minOf(len, n - taken)
                System.arraycopy(buf, taken, b, off, count)
                taken += count
                return count
            }
        }
    }

    companion object {
        /** How much waits in memory before it is all written out. */
        const val FLUSH_BYTES = 4 * 1024 * 1024
        private val NONE = ByteArray(0)
    }
}

/**
 * Reads the [M3uSpool.Part.int]s, longs and [M3uSpool.Part.string]s of a part of the spool
 * ([M3uSpool.Part.open]) back, in the order written. `buf` is its read buffer, for a caller that
 * reads many parts one after another.
 */
internal class M3uSpoolReader(private val input: InputStream, private var buf: ByteArray = ByteArray(65536)) : Closeable {
    private var at = 0
    private var end = 0

    fun int(): Int {
        need(4)
        val v = ((buf[at].toInt() and 0xFF) shl 24) or ((buf[at + 1].toInt() and 0xFF) shl 16) or
            ((buf[at + 2].toInt() and 0xFF) shl 8) or (buf[at + 3].toInt() and 0xFF)
        at += 4
        return v
    }

    fun long(): Long = (int().toLong() shl 32) or (int().toLong() and 0xFFFFFFFFL)

    fun string(): String {
        val len = int()
        if (len == 0) return ""
        need(len)
        return String(buf, at, len, Charsets.UTF_8).also { at += len }
    }

    /** Brings the next `count` bytes into the buffer; rows that end before them are a broken work file. */
    private fun need(count: Int) {
        if (end - at >= count) return
        if (count < 0) throw IOException("spool")
        if (count > buf.size) buf = buf.copyOf(count)
        System.arraycopy(buf, at, buf, 0, end - at)
        end -= at
        at = 0
        while (end < count) {
            val n = input.read(buf, end, buf.size - end)
            if (n < 0) throw IOException("spool")
            end += n
        }
    }

    override fun close() = input.close()
}

/** A set of longs in one array (open addressing): the ids of a million-entry playlist in 16 MB. */
internal class LongSet {
    private var table = LongArray(1024)
    private var size = 0
    private var hasZero = false

    /** False when the value was already in the set. */
    fun add(v: Long): Boolean {
        if (v == 0L) return !hasZero.also { hasZero = true }
        if (size * 2 >= table.size) {
            val old = table
            table = LongArray(old.size * 2)
            for (x in old) if (x != 0L) insert(x)
        }
        return insert(v).also { if (it) size++ }
    }

    private fun insert(v: Long): Boolean {
        val mask = table.size - 1
        var i = (v xor (v ushr 32)).toInt() and mask
        while (true) {
            val cur = table[i]
            if (cur == v) return false
            if (cur == 0L) {
                table[i] = v
                return true
            }
            i = (i + 1) and mask
        }
    }
}

/**
 * Builds the catalog from parsed entries (importer.rs RowBuilder, series.rs SeriesGrouper).
 * `thisYear` is the year title years are read in, taken once for the import.
 */
internal class M3uBuilder(private val spool: M3uSpool, private val thisYear: Int = M3u.thisYear) {
    private class GroupAcc(val id: String, val name: String) {
        var count = 0

        /**
         * The group's rows in the spool, one for each channel, movie or episode, as
         * [addChannel], [addMovie] and [addEpisode] write them, and how many.
         */
        var rows: M3uSpool.Part? = null
        var rowCount = 0

        /** Series groups: the indexes of the group's shows, in first-seen order. */
        val shows = ArrayList<Int>()
    }

    private class KindAcc(val kind: String) {
        val groups = ArrayList<GroupAcc>()
        val byName = HashMap<String, Int>()
    }

    private class Show(val id: String, val name: String, val year: Int) {
        var poster = ""
        var unnumbered = 0
    }

    /** A show name as episodes write it, with its grouping title and the show it was in the group seen last. */
    private class Named(val title: M3u.ShowTitle) {
        var group = -1
        var show = -1
    }

    private val live = KindAcc(Kind.LIVE)
    private val movie = KindAcc(Kind.MOVIE)
    private val series = KindAcc(Kind.SERIES)
    private val seen = LongSet()
    private var counter = 0
    private val shows = ArrayList<Show>()
    private val showKeys = HashMap<String, Int>()
    private val titles = HashMap<String, Named>()

    /** The read buffer of every part of the spool read back, one after another. */
    private val readBuffer = ByteArray(65536)

    /** Entries taken so far. */
    var items = 0
        private set

    /** How many episode-g-{n}.json files [writeCatalog] wrote. */
    var episodeFiles = 0
        private set

    /** Adds a parsed entry to the catalog being built. */
    fun add(e: M3uEntry) {
        val path = M3u.urlPathLower(e.url)
        val kind = M3u.classify(e, path)
        if (kind == "movie") {
            val found = M3u.detect(e, path)
            if (found != null) addEpisode(e, found) else addMovie(e)
        } else {
            addChannel(e, kind == "radio")
        }
        items++
    }

    private fun addChannel(e: M3uEntry, radio: Boolean) {
        val id = uniqueId(e.url, e.name)
        val gi = groupIndex(live, e.group)
        val g = live.groups[gi]
        counter++
        var catchup: Catchup? = null
        var days = 0
        if (e.catchup.isNotEmpty() || e.catchupSource.isNotEmpty()) {
            val type = e.catchup.trim().lowercase().ifEmpty { "default" }
            val wanted = Catchup(type, e.catchupSource)
            if (M3uCatchup.kind(type).isNotEmpty() && M3uCatchup.mode(e.url, true, wanted).isNotEmpty()) {
                catchup = wanted
                days = e.catchupDays.coerceIn(1, 366)
            }
        }
        val rows = rows(live, gi)
        rows.long(id)
        rows.string(e.name)
        rows.int(if (e.hasChno) e.chno else counter)
        rows.string(e.logo)
        rows.string(e.tvgId)
        rows.int(days)
        rows.string(catchup?.type ?: "")
        rows.string(catchup?.source ?: "")
        rows.string(quality(e.name))
        rows.string(e.url)
        rows.string(e.userAgent)
        rows.string(e.referrer)
        rows.string(e.origin)
        rows.int(if (radio) 1 else 0)
        rows.string(e.shift)
        rows.string(kodiFormat(e.kodi) ?: "")
        g.count++
    }

    /** The channels of a live group, in playlist order. A catch-up type stands for an archive, "" for a null. */
    private fun readChannels(g: GroupAcc): List<CatalogItem> {
        val out = ArrayList<CatalogItem>(g.rowCount)
        M3uSpoolReader(g.rows!!.open(), readBuffer).use { r ->
            repeat(g.rowCount) {
                val id = M3u.hex16(r.long())
                val name = r.string()
                val num = r.int()
                val logo = r.string()
                val epgId = r.string()
                val days = r.int()
                val type = r.string()
                val source = r.string()
                val quality = r.string()
                val url = r.string()
                val headers = headers(r.string(), r.string(), r.string())
                val radio = r.int() == 1
                val shift = r.string()
                val fmt = r.string()
                out.add(
                    Channel(
                        id = id, name = name, num = num, logo = logo, groupId = g.id, epgId = epgId, archive = type.isNotEmpty(), archiveDays = days,
                        quality = quality, url = url, headers = headers, radio = if (radio) true else null,
                        catchup = if (type.isNotEmpty()) Catchup(type, source) else null, tvgShift = shift.ifEmpty { null }, fmt = fmt.ifEmpty { null },
                    ),
                )
            }
        }
        return out
    }

    private fun addMovie(e: M3uEntry) {
        val id = uniqueId(e.url, e.name)
        val gi = groupIndex(movie, e.group)
        val rows = rows(movie, gi)
        rows.long(id)
        rows.string(e.name)
        rows.string(e.logo)
        rows.int(M3u.titleYear(e.name, thisYear))
        rows.string(e.url)
        rows.string(e.userAgent)
        rows.string(e.referrer)
        rows.string(e.origin)
        rows.string(kodiFormat(e.kodi) ?: "")
        movie.groups[gi].count++
    }

    /** The movies of a movie group, in playlist order. */
    private fun readMovies(g: GroupAcc): List<CatalogItem> {
        val out = ArrayList<CatalogItem>(g.rowCount)
        M3uSpoolReader(g.rows!!.open(), readBuffer).use { r ->
            repeat(g.rowCount) {
                val id = M3u.hex16(r.long())
                val name = r.string()
                val poster = r.string()
                val year = r.int()
                val url = r.string()
                val headers = headers(r.string(), r.string(), r.string())
                val fmt = r.string()
                out.add(
                    Movie(
                        id = id, name = name, poster = poster, groupId = g.id, year = if (year > 0) year.toString() else "",
                        ext = M3u.urlExt(url), url = url, headers = headers, fmt = fmt.ifEmpty { null },
                    ),
                )
            }
        }
        return out
    }

    /** The part a group's rows wait in, made with the group's first row; counts the row about to be written. */
    private fun rows(k: KindAcc, gi: Int): M3uSpool.Part {
        val g = k.groups[gi]
        g.rowCount++
        return g.rows ?: spool.part().also { g.rows = it }
    }

    /**
     * Holds an episode back (spooled per series group) until the playlist ends; the show is
     * created on its first episode. One show per series group, base title, country tags and year.
     */
    private fun addEpisode(e: M3uEntry, found: M3u.Detected) {
        val gi = groupIndex(series, e.group)
        val g = series.groups[gi]
        val named = titles.getOrPut(found.show) { Named(M3u.showTitle(found.show)) }
        // A show's episodes mostly follow one another: the show found for this name in this group last time is it.
        if (named.group != gi) {
            val title = named.title
            val key = g.id + "\u0001" + title.norm + "\u0001" + title.year
            named.show = showKeys.getOrPut(key) {
                var sid = g.id + M3u.hash8("series\n$key")
                var n = 2
                while (!seen.add(java.lang.Long.parseUnsignedLong(sid, 16))) {
                    sid = g.id + M3u.hash8("series\n$key\n#$n")
                    n++
                }
                shows.add(Show(sid, found.show, title.year))
                g.shows.add(shows.size - 1)
                g.count++
                shows.size - 1
            }
            named.group = gi
        }
        val si = named.show
        val show = shows[si]
        val season: Int
        val episode: Int
        if (found.numbered) {
            season = found.season
            episode = found.episode
        } else {
            show.unnumbered++
            season = 1
            episode = show.unnumbered
        }
        if (show.poster.isEmpty()) show.poster = e.logo
        // A row: the show, season, episode, seconds, whether the marker numbered it, then title,
        // name, address, still and the three headers.
        val rows = rows(series, gi)
        rows.int(si)
        rows.int(season)
        rows.int(episode)
        rows.int(if (e.hasDuration && e.duration >= 1) minOf(e.duration, 1e9).toInt() else 0)
        rows.int(if (found.numbered) 1 else 0)
        rows.string(found.title)
        rows.string(e.name)
        rows.string(e.url)
        rows.string(if (e.logo != show.poster) e.logo else "")
        rows.string(e.userAgent)
        rows.string(e.referrer)
        rows.string(e.origin)
    }

    /** The episodes of a series group, in playlist order. The id seed of a numbered one is "S1E2", else its name. */
    private fun readRows(g: GroupAcc): List<M3uEpisodeRow> {
        val part = g.rows ?: return emptyList()
        val out = ArrayList<M3uEpisodeRow>(g.rowCount)
        M3uSpoolReader(part.open(), readBuffer).use { r ->
            repeat(g.rowCount) {
                val k = r.int()
                val s = r.int()
                val n = r.int()
                val d = r.int()
                val numbered = r.int() == 1
                val t = r.string()
                val nm = r.string()
                val u = r.string()
                val p = r.string()
                val h = headers(r.string(), r.string(), r.string())
                out.add(M3uEpisodeRow(k, s, n, t, nm, if (numbered) "S${s}E$n" else nm, u, M3u.urlExt(u), d, p, h))
            }
        }
        return out
    }

    /** The index of a group of a kind, created on first sight (groups keep first-seen order). */
    private fun groupIndex(k: KindAcc, raw: String): Int = k.byName.getOrPut(raw) {
        k.groups.add(GroupAcc(M3u.hash8(raw), if (raw.isBlank()) "Uncategorized" else raw))
        k.groups.size - 1
    }

    /** A channel or movie id, to be written with hex16: hash64(url LF name), rehashed with "#n" for an exact duplicate. */
    private fun uniqueId(url: String, name: String): Long {
        val base = url + "\n" + name
        var id = M3u.hash64(base)
        var n = 2
        while (!seen.add(id)) {
            id = M3u.hash64("$base\n#$n")
            n++
        }
        return id
    }

    private fun headers(userAgent: String, referrer: String, origin: String): StreamHeaders? {
        if (userAgent.isEmpty() && referrer.isEmpty() && origin.isEmpty()) return null
        return StreamHeaders(userAgent.ifEmpty { null }, referrer.ifEmpty { null }, origin.ifEmpty { null })
    }

    /** "dash" or "hls" from #KODIPROP inputstream.adaptive.manifest_type, else null. */
    private fun kodiFormat(kodi: Map<String, String>?): String? = when (kodi?.get("inputstream.adaptive.manifest_type")?.lowercase()) {
        "mpd", "dash" -> "dash"
        "hls" -> "hls"
        else -> null
    }

    /** Writes groups and items of every kind, and the episode files. Answers the counts. */
    @OptIn(ExperimentalSerializationApi::class)
    fun writeCatalog(w: Cache.SyncWriter, progress: SyncReporter?): Counts {
        var counts = Counts()
        for (k in listOf(live, movie)) {
            w.putGroups(k.kind, k.groups.map { Group(it.id, it.name, it.count, k.kind) })
            var total = 0
            for (gi in k.groups.indices) {
                M3u.checkCancelled()
                val items = if (k === live) readChannels(k.groups[gi]) else readMovies(k.groups[gi])
                w.putItems(k.kind, gi, items)
                total += items.size
                progress?.report(k.kind, gi + 1, k.groups.size)
            }
            counts = counts.with(k.kind, total)
        }

        w.putGroups(Kind.SERIES, series.groups.map { Group(it.id, it.name, it.count, Kind.SERIES) })
        val showList = ListSerializer(M3uShow.serializer())
        var fileIndex = 0
        var chunk = ArrayList<M3uShow>()
        var chunkEpisodes = 0
        var total = 0
        fun writeChunk() {
            FileOutputStream(w.file("episode-g-$fileIndex.json")).buffered(65536).use { Model.json.encodeToStream(showList, chunk, it) }
            fileIndex++
            chunk = ArrayList()
            chunkEpisodes = 0
        }
        for (gi in series.groups.indices) {
            M3u.checkCancelled()
            val g = series.groups[gi]
            val byShow = readRows(g).groupBy { it.k }
            val items = ArrayList<Series>()
            for (si in g.shows) {
                val show = shows[si]
                val eps = byShow[si] ?: emptyList()
                chunk.add(M3uShow(show.id, M3u.seasons(eps, M3u.episodeIds(eps, show.id))))
                chunkEpisodes += eps.size
                items.add(
                    Series(id = show.id, name = show.name, poster = show.poster, groupId = g.id, year = if (show.year > 0) show.year.toString() else "", ef = fileIndex),
                )
                if (chunkEpisodes >= M3u.EPISODES_PER_FILE) writeChunk()
            }
            w.putItems(Kind.SERIES, gi, items)
            total += items.size
            progress?.report(Kind.SERIES, gi + 1, series.groups.size)
        }
        if (chunk.isNotEmpty()) writeChunk()
        episodeFiles = fileIndex
        return counts.with(Kind.SERIES, total)
    }
}
