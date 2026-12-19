// The catalog cache on disk (docs/design.md, Cache), a port of roku/app/components/lib/Cache.brs
// plus the index writing of Search.brs. The cache can vanish at any time; a missing file means
// "sync again".
//
// Under {root}/{sourceId}/ (the id made file-safe with safeName):
//   meta.json             Meta: sync time and counts
//   {kind}-groups.json    [Group] with `index`
//   {kind}-g-{n}.json     the items of the group at index n
//   search.txt            one line per item: kind \t id \t groupIndex \t name
//   recent.json           the 40 newest movies and series by `added`
//   episode-g-{n}.json    M3U only, written by its provider through SyncWriter.file
//   info-series-{id}.json, info-movie-{id}.json   info caches
//   epg/                  guide data, owned by the epg area
//   anything else         provider side files (readText / writeText), kept across syncs
//
// A sync writes into {root}/{sourceId}~new/ through a SyncWriter and the commit swaps it in:
//   val w = cache.beginSync(source.id)
//   val groups = w.putGroups(Kind.LIVE, groups)     // sets each group's index, cleans names
//   w.putItems(Kind.LIVE, 0, channels)
//   if (!w.commit(Counts(live = 120))) return err(ErrorCode.STORAGE)
package com.philly.tsrustiptv.core

import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.encodeToStream
import java.io.BufferedWriter
import java.io.File
import java.io.FileOutputStream
import java.util.concurrent.locks.ReentrantReadWriteLock
import kotlin.concurrent.read
import kotlin.concurrent.write

/** meta.json: when the catalog was synced and what it holds. */
@Serializable
data class Meta(
    val syncedAt: Long = 0,
    val counts: Counts = Counts(),
    /** Groups hold no items until they are opened (Xtream on-demand categories). */
    val lazy: Boolean? = null,
    val liveIndexed: Boolean? = null,
    val seriesIndexed: String? = null,
    /**
     * The kinds whose whole list the background index has sorted into the categories
     * (XtreamIndexer); an Xtream sync carries it over with the categories it keeps.
     */
    val wholeIndexed: List<String>? = null,
    /**
     * The Categories language the relay source's matched categories were fetched in
     * (XtreamIndexer); an Xtream sync carries it over like [wholeIndexed].
     */
    val matchedIndexed: String? = null,
)

@Serializable
data class RecentMovie(val groupIndex: Int, val item: Movie)

@Serializable
data class RecentSeries(val groupIndex: Int, val item: Series)

/** recent.json: the newest movies and series of a source, newest first. */
@Serializable
data class Recent(val movie: List<RecentMovie> = emptyList(), val series: List<RecentSeries> = emptyList())

/** One search.txt line. */
data class IndexLine(val kind: String, val id: String, val groupIndex: Int, val name: String)

private val separatorName = Regex("^\\s*[#=*~_]{3,}|[#=*~_]{3,}\\s*$")

/** A provider's heading row, not a channel: a run of 3+ of # = * ~ _ at either end. */
fun isSeparatorName(name: String): Boolean = separatorName.containsMatchIn(name)

/** One search.txt line for an item, or "" when it can't be indexed (no id, a heading row). */
fun indexLine(kind: String, item: CatalogItem, groupIndex: Int): String {
    val id = item.id
    if (id.isEmpty() || id.any { it == '\t' || it == '\n' || it == '\r' }) return ""
    if (isSeparatorName(item.name)) return ""
    val name = item.name.replace('\t', ' ').replace('\r', ' ').replace('\n', ' ').trim()
    if (name.isEmpty()) return ""
    return "$kind\t$id\t$groupIndex\t$name"
}

/** A search.txt line taken apart, or null. */
fun parseIndexLine(line: String): IndexLine? {
    val a = line.indexOf('\t')
    if (a <= 0) return null
    val b = line.indexOf('\t', a + 1)
    if (b < 0) return null
    val c = line.indexOf('\t', b + 1)
    if (c < 0) return null
    return IndexLine(line.substring(0, a), line.substring(a + 1, b), line.substring(b + 1, c).trim().toIntOrNull() ?: 0, line.substring(c + 1))
}

/** How many of the newest movies and series recent.json keeps. */
const val RECENT_MAX = 40

/** The catalog cache. `root` is `<filesDir>/tsr` in the app and a temp folder in tests. */
class Cache(val root: File) {
    private val lock = ReentrantReadWriteLock()
    private val json = Model.json

    init {
        root.mkdirs()
    }

    /** A source's folder (not created). */
    fun dir(sourceId: String): File = File(root, safeName(sourceId))

    /** A source's guide folder, created. */
    fun epgDir(sourceId: String): File = File(dir(sourceId), "epg").apply { mkdirs() }

    /** A file in the source's folder, for provider side files. */
    fun file(sourceId: String, name: String): File = File(dir(sourceId), name)

    // ---- reads -----------------------------------------------------------------------------------

    /** The catalog's meta, or null when the source has no catalog. */
    fun meta(sourceId: String): Meta? = readJson(file(sourceId, "meta.json"), Meta.serializer())

    fun hasCatalog(sourceId: String): Boolean = meta(sourceId) != null

    /** A kind's groups (each with its index), or null when not cached. */
    fun groups(sourceId: String, kind: String): List<Group>? =
        readJson(file(sourceId, "$kind-groups.json"), ListSerializer(Group.serializer()))

    /** The items of one group, or null when not cached. */
    fun items(sourceId: String, kind: String, groupIndex: Int): List<CatalogItem>? {
        val serializer = itemSerializer(kind) ?: return null
        return readJson(itemFile(sourceId, kind, groupIndex), serializer)
    }

    /** True when the group's item file exists. */
    fun hasItems(sourceId: String, kind: String, groupIndex: Int): Boolean =
        lock.read { itemFile(sourceId, kind, groupIndex).isFile }

    fun readMovieInfo(sourceId: String, id: String): MovieInfo? =
        readJson(infoFile(sourceId, Kind.MOVIE, id), MovieInfo.serializer())

    fun writeMovieInfo(sourceId: String, id: String, info: MovieInfo): Boolean =
        writeFile(infoFile(sourceId, Kind.MOVIE, id), json.encodeToString(MovieInfo.serializer(), info))

    fun readSeriesInfo(sourceId: String, id: String): SeriesInfo? =
        readJson(infoFile(sourceId, Kind.SERIES, id), SeriesInfo.serializer())

    fun writeSeriesInfo(sourceId: String, id: String, info: SeriesInfo): Boolean =
        writeFile(infoFile(sourceId, Kind.SERIES, id), json.encodeToString(SeriesInfo.serializer(), info))

    /** A text file in the source's folder, "" when missing. */
    fun readText(sourceId: String, name: String): String = lock.read {
        try {
            file(sourceId, name).takeIf { it.isFile }?.readText() ?: ""
        } catch (e: Exception) {
            ""
        }
    }

    fun writeText(sourceId: String, name: String, text: String): Boolean = writeFile(file(sourceId, name), text)

    /** The newest movies and series (Home's Recently added), empty when not cached. */
    fun recent(sourceId: String): Recent = readJson(file(sourceId, "recent.json"), Recent.serializer()) ?: Recent()

    /** Runs `each` over the lines of search.txt; stops when it returns false. */
    fun forEachIndexLine(sourceId: String, each: (String) -> Boolean) = lock.read {
        val f = file(sourceId, "search.txt")
        if (f.isFile) {
            f.bufferedReader().use { r ->
                while (true) {
                    val line = r.readLine() ?: break
                    if (line.isNotEmpty() && !each(line)) break
                }
            }
        }
    }

    /**
     * The cached items with those ids, found through search.txt (for refs saved without a group
     * hint), in the order of `ids`; ids the cache doesn't hold are left out.
     */
    fun findByIds(sourceId: String, kind: String, ids: List<String>): List<ItemHit> {
        if (ids.isEmpty()) return emptyList()
        val wanted = ids.toHashSet()
        val lines = HashMap<String, IndexLine>()
        val prefix = "$kind\t"
        forEachIndexLine(sourceId) { line ->
            if (line.startsWith(prefix)) {
                val p = parseIndexLine(line)
                if (p != null && p.id in wanted) lines[p.id] = p
            }
            lines.size < wanted.size
        }
        if (lines.isEmpty()) return emptyList()
        val groups = groups(sourceId, kind) ?: emptyList()
        val files = HashMap<Int, Map<String, CatalogItem>>()
        val out = ArrayList<ItemHit>()
        for (id in ids) {
            val p = lines[id] ?: continue
            val byId = files.getOrPut(p.groupIndex) {
                items(sourceId, kind, p.groupIndex)?.associateBy { it.id } ?: emptyMap()
            }
            val item = byId[id] ?: continue
            out.add(ItemHit(ref(sourceId, kind, id), kind, p.name, sourceId, p.groupIndex, groups.getOrNull(p.groupIndex)?.name ?: "", item))
        }
        return out
    }

    // ---- sync ------------------------------------------------------------------------------------

    /** Starts a sync into an empty staging folder. */
    fun beginSync(sourceId: String): SyncWriter = SyncWriter(sourceId)

    /** Writes a staged catalog; nothing is visible to readers before [commit]. */
    inner class SyncWriter internal constructor(val sourceId: String) {
        /** The staging folder. */
        val dir: File = File(root, safeName(sourceId) + "~new")

        /** False once a write failed; [commit] then refuses. */
        var ok: Boolean = true

        private var index: BufferedWriter? = null
        private val recentMovies = ArrayList<RecentMovie>()
        private val recentSeries = ArrayList<RecentSeries>()

        init {
            dir.deleteRecursively()
            ok = dir.mkdirs()
        }

        /** A file in the staging folder, for provider catalog files (M3U's episode-g-{n}.json). */
        fun file(name: String): File = File(dir, name)

        /**
         * Writes a kind's groups: each gets its position as `index`, a cleaned name, and `is4k`
         * when a movie or series group's name carried the superscript 4K tag. The provider's own
         * name stays in `raw` when cleaning changed it (Streaming reads its Dolby Vision and 3840P
         * tags there). Returns them.
         */
        fun putGroups(kind: String, groups: List<Group>): List<Group> {
            val out = groups.mapIndexed { i, g ->
                val is4k = if (kind != Kind.LIVE && g.name.contains("⁴ᴷ")) true else g.is4k
                val clean = cleanLabel(g.name)
                g.copy(index = i, name = clean, raw = if (clean != g.name) g.name else g.raw, is4k = is4k)
            }
            write(file("$kind-groups.json"), json.encodeToString(ListSerializer(Group.serializer()), out))
            return out
        }

        /** Writes the items of the group at `groupIndex` and their search index lines. */
        fun putItems(kind: String, groupIndex: Int, items: List<CatalogItem>) {
            if (!writeItems(file("$kind-g-$groupIndex.json"), kind, items)) {
                ok = false
                return
            }
            addToIndex(kind, groupIndex, items)
        }

        /**
         * Carries a kind over from the committed catalog unchanged (same group indexes), for a
         * provider that didn't fetch it this time. Returns its item count, 0 when not cached.
         */
        fun keepKind(kind: String): Int {
            val groups = groups(sourceId, kind) ?: return 0
            var total = 0
            for (i in groups.indices) {
                val items = items(sourceId, kind, i)
                if (items != null) {
                    copy(itemFile(sourceId, kind, i), file("$kind-g-$i.json"))
                    addToIndex(kind, i, items)
                }
                if (groups[i].count > 0) total += groups[i].count
            }
            copy(this@Cache.file(sourceId, "$kind-groups.json"), file("$kind-groups.json"))
            return total
        }

        /**
         * Takes back everything staged for a kind: its groups and item files, its search.txt lines
         * and its recent entries. For a section that failed partway; call [keepKind] after it to
         * carry the last catalog's rows over instead.
         */
        fun dropKind(kind: String) {
            try {
                dir.listFiles()?.forEach { if (it.name == "$kind-groups.json" || it.name.startsWith("$kind-g-")) it.delete() }
                when (kind) {
                    Kind.MOVIE -> recentMovies.clear()
                    Kind.SERIES -> recentSeries.clear()
                }
                index?.close()
                index = null
                val f = file("search.txt")
                if (f.isFile) {
                    val tmp = file("search.tmp")
                    val prefix = "$kind\t"
                    f.bufferedReader().use { r ->
                        tmp.bufferedWriter().use { out ->
                            while (true) {
                                val line = r.readLine() ?: break
                                if (line.isNotEmpty() && !line.startsWith(prefix)) {
                                    out.write(line)
                                    out.write("\n")
                                }
                            }
                        }
                    }
                    if (!f.delete() || !tmp.renameTo(f)) ok = false
                }
                // Appends from here on: a fresh writer would truncate the lines kept.
                index = FileOutputStream(f, true).bufferedWriter()
            } catch (e: Exception) {
                ok = false
            }
        }

        /**
         * Swaps the staged catalog in: the old catalog files go (info caches, epg/ and provider
         * side files stay), the staged files move in with search.txt and recent.json, meta.json is
         * written last. On a sync's final commit (`complete`), a kind the provider wrote no groups
         * for gets an empty list, so a reader does not take it for a missing file and sync again;
         * an earlier commit of a sync that is still fetching passes `complete = false` and leaves
         * it missing. False (and the old catalog kept) when any staged write failed. `extra` may
         * add fields, e.g. `{ it.copy(lazy = true) }`.
         */
        fun commit(counts: Counts, complete: Boolean = true, extra: (Meta) -> Meta = { it }): Boolean {
            try {
                (index ?: file("search.txt").bufferedWriter()).close()
                index = null
                write(file("recent.json"), json.encodeToString(Recent.serializer(), Recent(recentMovies, recentSeries)))
                if (complete) for (kind in Kind.catalog) if (!file("$kind-groups.json").isFile) write(file("$kind-groups.json"), "[]")
            } catch (e: Exception) {
                ok = false
            }
            if (!ok) {
                abort()
                return false
            }
            return lock.write {
                try {
                    val target = dir(sourceId)
                    target.mkdirs()
                    File(target, "meta.json").delete()
                    target.listFiles()?.forEach { if (it.isFile && isCatalogFile(it.name)) it.delete() }
                    dir.listFiles()?.forEach { staged ->
                        val dest = File(target, staged.name)
                        if (!staged.renameTo(dest)) staged.copyTo(dest, overwrite = true)
                    }
                    dir.deleteRecursively()
                    File(target, "meta.json").writeText(json.encodeToString(Meta.serializer(), extra(Meta(nowSec(), counts))))
                    true
                } catch (e: Exception) {
                    false
                }
            }
        }

        /** Drops the staged catalog. */
        fun abort() {
            try {
                index?.close()
            } catch (e: Exception) {
                // The staging folder goes either way.
            }
            index = null
            dir.deleteRecursively()
        }

        private fun addToIndex(kind: String, groupIndex: Int, items: List<CatalogItem>) {
            try {
                val w = index ?: file("search.txt").bufferedWriter().also { index = it }
                for (item in items) {
                    val line = indexLine(kind, item, groupIndex)
                    if (line.isNotEmpty()) {
                        w.write(line)
                        w.write("\n")
                    }
                    when (item) {
                        is Movie -> keepRecent(recentMovies, RecentMovie(groupIndex, item)) { it.item.added }
                        is Series -> keepRecent(recentSeries, RecentSeries(groupIndex, item)) { it.item.added }
                        is Channel -> {}
                    }
                }
            } catch (e: Exception) {
                ok = false
            }
        }

        private fun write(f: File, text: String) {
            try {
                f.writeText(text)
            } catch (e: Exception) {
                ok = false
            }
        }

        private fun copy(from: File, to: File) {
            try {
                from.copyTo(to, overwrite = true)
            } catch (e: Exception) {
                ok = false
            }
        }
    }

    // ---- on-demand groups ------------------------------------------------------------------------

    /**
     * Writes one on-demand group's items straight into the committed catalog, records its count in
     * the groups file (clearing [Group.wholeEmpty]: it has a file now) and adds it to search.txt
     * and recent.json.
     */
    fun writeLazyItems(sourceId: String, kind: String, groupIndex: Int, items: List<CatalogItem>): Boolean = lock.write {
        try {
            if (!writeItems(itemFile(sourceId, kind, groupIndex), kind, items)) return@write false
            val groups = groups(sourceId, kind)
            if (groups != null && groupIndex in groups.indices) {
                val updated = groups.toMutableList().also { it[groupIndex] = it[groupIndex].copy(count = items.size, wholeEmpty = null) }
                file(sourceId, "$kind-groups.json").writeText(json.encodeToString(ListSerializer(Group.serializer()), updated))
            }
            val lines = items.map { indexLine(kind, it, groupIndex) }.filter { it.isNotEmpty() }
            if (lines.isNotEmpty()) file(sourceId, "search.txt").appendText(lines.joinToString("\n", postfix = "\n"))
            if (kind != Kind.LIVE) {
                val recent = recent(sourceId)
                val movies = recent.movie.toMutableList()
                val series = recent.series.toMutableList()
                for (item in items) {
                    when (item) {
                        is Movie -> keepRecent(movies, RecentMovie(groupIndex, item)) { it.item.added }
                        is Series -> keepRecent(series, RecentSeries(groupIndex, item)) { it.item.added }
                        is Channel -> {}
                    }
                }
                file(sourceId, "recent.json").writeText(json.encodeToString(Recent.serializer(), Recent(movies, series)))
            }
            true
        } catch (e: Exception) {
            false
        }
    }

    /**
     * Marks on-demand groups the whole-list pass found no titles for; false when the groups file is
     * missing. A group that has an items file by now (opened meanwhile) is left as it is, and so is
     * an index past the end of the list. The groups file is rewritten once, only when a flag changed.
     */
    fun markWholeEmpty(sourceId: String, kind: String, groupIndexes: Collection<Int>): Boolean = lock.write {
        val groups = groups(sourceId, kind) ?: return@write false
        val updated = groups.toMutableList()
        var changed = false
        for (i in groupIndexes) {
            if (i !in updated.indices || updated[i].wholeEmpty == true || itemFile(sourceId, kind, i).isFile) continue
            updated[i] = updated[i].copy(wholeEmpty = true)
            changed = true
        }
        if (!changed) return@write true
        writeFile(file(sourceId, "$kind-groups.json"), json.encodeToString(ListSerializer(Group.serializer()), updated))
    }

    /** Changes meta.json; false when the source has no catalog. */
    fun updateMeta(sourceId: String, change: (Meta) -> Meta): Boolean = lock.write {
        val meta = meta(sourceId) ?: return@write false
        writeFile(file(sourceId, "meta.json"), json.encodeToString(Meta.serializer(), change(meta)))
    }

    // ---- housekeeping ----------------------------------------------------------------------------

    /** Removes everything cached for a source (catalog, info, guide). */
    fun clearSource(sourceId: String) {
        lock.write { dir(sourceId).deleteRecursively() }
    }

    /** Removes every source's cache. */
    fun clearAll() {
        lock.write { root.listFiles()?.forEach { it.deleteRecursively() } }
    }

    private fun itemFile(sourceId: String, kind: String, groupIndex: Int): File = file(sourceId, "$kind-g-$groupIndex.json")

    private fun infoFile(sourceId: String, kind: String, id: String): File = file(sourceId, "info-$kind-${safeName(id)}.json")

    private fun <T> readJson(f: File, serializer: KSerializer<T>): T? = lock.read {
        try {
            if (f.isFile) json.decodeFromString(serializer, f.readText()) else null
        } catch (e: Exception) {
            null
        }
    }

    /**
     * Runs one file operation of the Streaming index under the cache's read lock, so clearSource
     * and clearAll (write lock) never land in the middle of it. Never held across groups: a long
     * hold would keep Clear cache waiting.
     */
    internal fun <T> underReadLock(block: () -> T): T = lock.read(block)

    private fun writeFile(f: File, text: String): Boolean = lock.read {
        try {
            f.parentFile?.mkdirs()
            f.writeText(text)
            true
        } catch (e: Exception) {
            false
        }
    }

    @Suppress("UNCHECKED_CAST")
    private fun itemSerializer(kind: String): KSerializer<List<CatalogItem>>? = when (kind) {
        Kind.LIVE -> ListSerializer(Channel.serializer())
        Kind.MOVIE -> ListSerializer(Movie.serializer())
        Kind.SERIES -> ListSerializer(Series.serializer())
        else -> null
    } as KSerializer<List<CatalogItem>>?

    /**
     * Encodes `items` straight into `f`, without the whole group as one String in memory. False,
     * and no file, when an item is of another kind than the file's or the write failed.
     */
    private fun writeItems(f: File, kind: String, items: List<CatalogItem>): Boolean {
        val serializer = itemSerializer(kind) ?: return false
        return try {
            FileOutputStream(f).buffered().use { json.encodeToStream(serializer, items, it) }
            true
        } catch (e: Exception) {
            f.delete()
            false
        }
    }

    companion object {
        /**
         * Files a sync replaces: meta.json, search.txt, recent.json, {kind}-groups.json and
         * {kind}-g-{n}.json (episode-g-{n}.json too: M3U keeps its seasons there).
         */
        fun isCatalogFile(name: String): Boolean {
            if (name == "meta.json" || name == "search.txt" || name == "recent.json") return true
            if (name.endsWith("-groups.json")) return true
            return listOf(Kind.LIVE, Kind.MOVIE, Kind.SERIES, Kind.EPISODE).any { name.startsWith("$it-g-") }
        }

        /** Inserts into a newest-first list capped at [RECENT_MAX]; items without a time stay out. */
        internal fun <T> keepRecent(list: MutableList<T>, entry: T, added: (T) -> Long) {
            val t = added(entry)
            if (t <= 0) return
            if (list.size >= RECENT_MAX && t <= added(list.last())) return
            var at = list.indexOfFirst { t > added(it) }
            if (at < 0) at = list.size
            list.add(at, entry)
            while (list.size > RECENT_MAX) list.removeAt(list.size - 1)
        }
    }
}
