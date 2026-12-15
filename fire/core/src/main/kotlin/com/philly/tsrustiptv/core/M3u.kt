// M3U playlists (m3u area): a port of roku/app/components/lib/M3u.brs, itself a port of
// crates/iptv-core/src/m3u (importer.rs, series.rs) and catalog/title.rs. The line parser is in
// M3uParser.kt, the catch-up address builder in M3uCatchup.kt. Never logs addresses, names or
// headers.
//
// A sync downloads the playlist to a work folder inside the source's cache folder, reads it line
// by line (gunzipped when its first bytes say gzip, whatever its name) and spools each parsed
// item to a file per group there, so memory holds one group at a time, never the playlist. The
// catalog is then written group by group through the Cache. An empty or unreadable playlist keeps
// the previous catalog. The header's url-tvg / x-tvg-url / tvg-url becomes source.epgUrl when the
// user left it empty (source.epgAuto holds hash8 of the address the playlist set, so a later
// playlist address replaces it but one the user typed never is).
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
package com.philly.tsrustiptv.core

import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.SerializationException
import kotlinx.serialization.builtins.ListSerializer
import java.io.BufferedInputStream
import java.io.EOFException
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.FilterInputStream
import java.io.IOException
import java.io.InputStream
import java.security.MessageDigest
import java.util.Calendar
import java.util.TimeZone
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
            return M3u.importFile(source, file, dir, env, progress)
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
@Serializable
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

/** The import, and the rules it shares with the tests. */
internal object M3u {
    /** Episodes per episode-g-{n}.json file, about. */
    const val EPISODES_PER_FILE = 1500

    private val json = Model.json
    private val showList = ListSerializer(M3uShow.serializer())

    /** Where a sync keeps the download and its spool files; removed with the source's cache. */
    fun workDir(cache: Cache, sourceId: String): File = File(cache.dir(sourceId), "m3u-work")

    fun readShows(cache: Cache, sourceId: String, fileIndex: Int): List<M3uShow> = try {
        json.decodeFromString(showList, cache.readText(sourceId, "episode-g-$fileIndex.json"))
    } catch (e: Exception) {
        emptyList()
    }

    // ---- import ----------------------------------------------------------------------------------

    /**
     * Parses a downloaded playlist file and writes the catalog. Separate from sync so tests run it
     * on fixture files. `workDir` holds the spool files; `maxLine` is the longest line kept.
     */
    fun importFile(
        source: Source,
        file: File,
        workDir: File,
        env: ProviderEnv,
        progress: SyncReporter?,
        maxLine: Int = M3uLines.MAX_LINE,
    ): Outcome<Counts> {
        val builder = M3uBuilder(M3uSpool(workDir))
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
            if (!w.commit(counts)) return err(ErrorCode.STORAGE, "cache write failed")
            saveEpgUrl(source.id, parser.epgUrls, env.store)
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
            file.delete()
        }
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

    /** "radio", "movie" or "live". Movies may still be series episodes ([detect]). */
    fun classify(e: M3uEntry): String {
        if (e.radio) return "radio"
        val path = urlPathLower(e.url)
        if (path.contains("/movie/") || path.contains("/series/")) return "movie"
        if (listOf(".mkv", ".avi", ".mov", ".m4v").any { path.endsWith(it) }) return "movie"
        if (hasMovieExtension(e.url)) {
            val g = e.group.lowercase()
            if (g.contains("movie") || g.contains("vod") || g.contains("film")) return "movie"
        }
        return "live"
    }

    /** The lowercased path of a URL (no scheme, host, query or fragment). */
    fun urlPathLower(url: String): String {
        var s = M3uParser.beforeQuery(url)
        val at = s.indexOf("://")
        if (at >= 0) s = s.substring(at + 3)
        val slash = s.indexOf('/')
        return if (slash < 0) "" else s.substring(slash).lowercase()
    }

    private fun hasMovieExtension(url: String): Boolean {
        val path = M3uParser.beforeQuery(url).lowercase()
        return listOf(".mp4", ".mkv", ".avi", ".m4v", ".mov").any { path.endsWith(it) }
    }

    /** The container extension of a URL's last path segment ("mkv"): 1 to 5 letters or digits, else "". */
    fun urlExt(url: String): String {
        val last = M3uParser.beforeQuery(url).substringAfterLast('/')
        val dot = last.lastIndexOf('.')
        if (dot < 0) return ""
        val ext = last.substring(dot + 1).lowercase()
        if (ext.isEmpty() || ext.length > 5 || !ext.all { it in 'a'..'z' || it in '0'..'9' }) return ""
        return ext
    }

    // ---- series detection (series.rs) ------------------------------------------------------------

    /** An episode marker: the title's characters before it, up to its end, and its numbers. */
    class Marker(val start: Int, val finish: Int, val season: Int, val episode: Int)

    private const val BEFORE_MARKER = "^(|.*?[^A-Za-z0-9])"
    private val markers = listOf(
        Regex(BEFORE_MARKER + "(s([0-9]{1,3})[ ._-]*e(?:p[ .]?)?([0-9]{1,4}))(?:[^0-9]|$)", RegexOption.IGNORE_CASE),
        Regex(BEFORE_MARKER + "(([0-9]{1,2})x([0-9]{2,3}))(?:[^A-Za-z0-9]|$)", RegexOption.IGNORE_CASE),
        Regex(BEFORE_MARKER + "(season\\s*([0-9]{1,3})[\\s,.:-]{0,3}episode\\s*([0-9]{1,4}))(?:[^0-9]|$)", RegexOption.IGNORE_CASE),
    )

    /** The episode marker of a title: S01E02, then 1x02, then "Season 1 Episode 2"; or null. */
    fun marker(title: String): Marker? {
        for (re in markers) {
            val g = re.find(title)?.groupValues ?: continue
            return Marker(g[1].length, g[1].length + g[2].length, g[3].toInt(), g[4].toInt())
        }
        return null
    }

    class Detected(val show: String, val numbered: Boolean, val season: Int, val episode: Int, val title: String)

    /**
     * Whether a movie-classified entry is a series episode: a title with an episode marker or a
     * /series/ URL. Null when it is a movie.
     */
    fun detect(e: M3uEntry): Detected? {
        val mk = marker(e.name)
        val name = e.name.trim()
        if (mk == null) {
            return if (urlPathLower(e.url).contains("/series/")) Detected(name, false, 0, 0, name) else null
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
    private const val TRIM_SET = "(?:\\s|-|–|:|\\||_|\\.|,)+"
    private val bracketPrefix = Regex("^\\s*(?:\\|[^|\\s]{1,8}\\||\\[[^\\]\\s]{1,8}\\]|\\([A-Za-z]{2,3}\\))\\s*[-:|]?\\s*")
    private val dashPrefix = Regex("^\\s*[A-Z0-9]{1,3}[A-Z](?:[-_][A-Z]{2,4})?\\s*(?:\\s-|\\|)\\s+")
    private val colonPrefix = Regex("^\\s*([A-Z0-9]{2,4})\\s*:\\s+")
    private val parenYear = Regex("[(\\[]\\s*((?:19|20)[0-9]{2})\\s*[)\\]]")
    private val dashYear = Regex("\\s(?:-|–)\\s*((?:19|20)[0-9]{2})\\s*$")
    private val bracketTag = Regex("\\[[^\\]]*\\]")
    private val parenTag = Regex(
        "\\(\\s*(?:$QUALITY|vf|vo|dv|dual(?: audio)?|sub(?:bed|s)?|dubbed|extended|remastered|imax|3d)\\s*\\)",
        RegexOption.IGNORE_CASE,
    )
    private val trailingQuality = Regex("[\\s._|-]+(?:$QUALITY|dual|imax|3d)\\s*$", RegexOption.IGNORE_CASE)
    private val spaces = Regex("\\s+")
    private val leadingSeps = Regex("^$TRIM_SET")
    private val trailingSeps = Regex("$TRIM_SET$")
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

    /** A provider title without language prefixes, quality tags and year. */
    fun titleBase(title: String): TitleBase {
        val original = title.trim()
        var s = original
        var year = 0

        for (attempt in 1..3) {
            val before = s.length
            bracketPrefix.find(s)?.value?.let { if (it.isNotEmpty() && it.length < s.length) s = s.substring(it.length) }
            dashPrefix.find(s)?.value?.let { if (it.length < s.length) s = s.substring(it.length) }
            colonPrefix.find(s)?.let { if (it.value.length < s.length && it.groupValues[1] in colonCodes) s = s.substring(it.value.length) }
            if (s.length == before) break
        }

        plausibleYear(parenYear.find(s)?.groupValues?.get(1)).let {
            if (it > 0) {
                year = it
                s = parenYear.replaceFirst(s, " ")
            }
        }
        if (year == 0) {
            plausibleYear(dashYear.find(s)?.groupValues?.get(1)).let {
                if (it > 0) {
                    year = it
                    s = dashYear.replaceFirst(s, "")
                }
            }
        }

        s = parenTag.replace(bracketTag.replace(s, " "), " ")
        while (true) {
            val next = trailingQuality.replaceFirst(s, "")
            if (next.length == s.length || next.isBlank()) break
            s = next
        }
        s = spaces.replace(s, " ")
        s = trailingSeps.replaceFirst(leadingSeps.replaceFirst(s, ""), "")
        return TitleBase(s.ifEmpty { original }, year)
    }

    private val thisYear: Int get() = Calendar.getInstance(TimeZone.getTimeZone("UTC")).get(Calendar.YEAR)

    private fun plausibleYear(text: String?): Int {
        val y = text?.toIntOrNull() ?: return 0
        return if (y in 1900..thisYear + 2) y else 0
    }

    /**
     * The country tags of a title that mark a local version of a show ("The Office [US]" gives
     * ["US"]), upper-cased; a tag that starts the title is a language prefix and does not count.
     */
    fun countryTags(title: String): List<String> {
        val t = title.trim()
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
        val norm = StringBuilder(spaces.replace(tb.base, " ").trim().lowercase())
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
        val bySeed = LinkedHashMap<String, MutableList<Int>>()
        eps.forEachIndexed { i, ep -> bySeed.getOrPut(ep.sd) { ArrayList() }.add(i) }
        val used = HashSet<String>()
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
 * Items waiting in files of JSON lines, one file per group (`key`), in the work folder: memory
 * holds a few megabytes of them, not the playlist.
 */
internal class M3uSpool(private val dir: File) {
    private val bufs = HashMap<String, StringBuilder>()
    private var buffered = 0
    private val written = HashSet<String>()

    fun <T> add(key: String, serializer: KSerializer<T>, value: T) {
        val line = Model.json.encodeToString(serializer, value)
        bufs.getOrPut(key) { StringBuilder() }.append(line).append('\n')
        buffered += line.length + 1
        if (buffered >= FLUSH_CHARS) flush()
    }

    fun flush() {
        for ((key, text) in bufs) {
            FileOutputStream(File(dir, "$key.jsonl"), true).use { it.write(text.toString().toByteArray(Charsets.UTF_8)) }
            written.add(key)
        }
        bufs.clear()
        buffered = 0
    }

    /** The items of spool file `key`, in the order added; none when it was never written. */
    fun <T> read(key: String, serializer: KSerializer<T>): List<T> {
        if (key !in written) return emptyList()
        return File(dir, "$key.jsonl").useLines { lines ->
            lines.filter { it.isNotEmpty() }.map { Model.json.decodeFromString(serializer, it) }.toList()
        }
    }

    private companion object {
        const val FLUSH_CHARS = 4 * 1024 * 1024
    }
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

/** Builds the catalog from parsed entries (importer.rs RowBuilder, series.rs SeriesGrouper). */
internal class M3uBuilder(private val spool: M3uSpool) {
    private class GroupAcc(val id: String, val name: String) {
        var count = 0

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

    private val live = KindAcc(Kind.LIVE)
    private val movie = KindAcc(Kind.MOVIE)
    private val series = KindAcc(Kind.SERIES)
    private val seen = LongSet()
    private var counter = 0
    private val shows = ArrayList<Show>()
    private val showKeys = HashMap<String, Int>()
    private val titles = HashMap<String, M3u.ShowTitle>()

    /** Entries taken so far. */
    var items = 0
        private set

    /** Adds a parsed entry to the catalog being built. */
    fun add(e: M3uEntry) {
        val kind = M3u.classify(e)
        if (kind == "movie") {
            val found = M3u.detect(e)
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
        val channel = Channel(
            id = id, name = e.name, num = if (e.hasChno) e.chno else counter, logo = e.logo, groupId = g.id, epgId = e.tvgId,
            archive = catchup != null, archiveDays = days, url = e.url, headers = entryHeaders(e),
            radio = if (radio) true else null, catchup = catchup, tvgShift = e.shift.ifEmpty { null }, fmt = kodiFormat(e.kodi),
        ).withQuality()
        spool.add("live-$gi", Channel.serializer(), channel)
        g.count++
    }

    private fun addMovie(e: M3uEntry) {
        val id = uniqueId(e.url, e.name)
        val gi = groupIndex(movie, e.group)
        val g = movie.groups[gi]
        val year = M3u.titleBase(e.name).year
        val item = Movie(
            id = id, name = e.name, poster = e.logo, groupId = g.id, year = if (year > 0) year.toString() else "",
            ext = M3u.urlExt(e.url), url = e.url, headers = entryHeaders(e), fmt = kodiFormat(e.kodi),
        )
        spool.add("movie-$gi", Movie.serializer(), item)
        g.count++
    }

    /**
     * Holds an episode back (spooled per series group) until the playlist ends; the show is
     * created on its first episode. One show per series group, base title, country tags and year.
     */
    private fun addEpisode(e: M3uEntry, found: M3u.Detected) {
        val gi = groupIndex(series, e.group)
        val g = series.groups[gi]
        val title = titles.getOrPut(found.show) { M3u.showTitle(found.show) }
        val key = g.id + "\u0001" + title.norm + "\u0001" + title.year
        val si = showKeys.getOrPut(key) {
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
        val show = shows[si]
        val season: Int
        val episode: Int
        val seed: String
        if (found.numbered) {
            season = found.season
            episode = found.episode
            seed = "S${season}E$episode"
        } else {
            show.unnumbered++
            season = 1
            episode = show.unnumbered
            seed = e.name
        }
        if (show.poster.isEmpty()) show.poster = e.logo
        val row = M3uEpisodeRow(
            k = si, s = season, n = episode, t = found.title, nm = e.name, sd = seed, u = e.url, x = M3u.urlExt(e.url),
            d = if (e.hasDuration && e.duration >= 1) minOf(e.duration, 1e9).toInt() else 0,
            p = if (e.logo != show.poster) e.logo else "", h = entryHeaders(e),
        )
        spool.add("series-$gi", M3uEpisodeRow.serializer(), row)
    }

    /** The index of a group of a kind, created on first sight (groups keep first-seen order). */
    private fun groupIndex(k: KindAcc, raw: String): Int = k.byName.getOrPut(raw) {
        k.groups.add(GroupAcc(M3u.hash8(raw), if (raw.isBlank()) "Uncategorized" else raw))
        k.groups.size - 1
    }

    /** A channel or movie id: hash16(url LF name), rehashed with "#n" for an exact duplicate. */
    private fun uniqueId(url: String, name: String): String {
        val base = url + "\n" + name
        var id = M3u.hash64(base)
        var n = 2
        while (!seen.add(id)) {
            id = M3u.hash64("$base\n#$n")
            n++
        }
        return M3u.hex16(id)
    }

    private fun entryHeaders(e: M3uEntry): StreamHeaders? {
        if (e.userAgent.isEmpty() && e.referrer.isEmpty() && e.origin.isEmpty()) return null
        return StreamHeaders(e.userAgent.ifEmpty { null }, e.referrer.ifEmpty { null }, e.origin.ifEmpty { null })
    }

    /** "dash" or "hls" from #KODIPROP inputstream.adaptive.manifest_type, else null. */
    private fun kodiFormat(kodi: Map<String, String>?): String? = when (kodi?.get("inputstream.adaptive.manifest_type")?.lowercase()) {
        "mpd", "dash" -> "dash"
        "hls" -> "hls"
        else -> null
    }

    /** Writes groups and items of every kind, and the episode files. Answers the counts. */
    fun writeCatalog(w: Cache.SyncWriter, progress: SyncReporter?): Counts {
        spool.flush()
        var counts = Counts()
        for (k in listOf(live, movie)) {
            w.putGroups(k.kind, k.groups.map { Group(it.id, it.name, it.count, k.kind) })
            var total = 0
            for (gi in k.groups.indices) {
                M3u.checkCancelled()
                val items: List<CatalogItem> = if (k === live) spool.read("live-$gi", Channel.serializer()) else spool.read("movie-$gi", Movie.serializer())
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
            w.file("episode-g-$fileIndex.json").writeText(Model.json.encodeToString(showList, chunk))
            fileIndex++
            chunk = ArrayList()
            chunkEpisodes = 0
        }
        for (gi in series.groups.indices) {
            M3u.checkCancelled()
            val g = series.groups[gi]
            val byShow = spool.read("series-$gi", M3uEpisodeRow.serializer()).groupBy { it.k }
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
        return counts.with(Kind.SERIES, total)
    }
}
