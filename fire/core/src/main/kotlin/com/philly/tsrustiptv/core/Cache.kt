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
//   ids.idx               where search.txt lists each id (CacheIds.kt), for reads by id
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

import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.decodeFromStream
import kotlinx.serialization.json.encodeToStream
import java.io.BufferedWriter
import java.io.File
import java.io.FileInputStream
import java.io.FileNotFoundException
import java.io.FileOutputStream
import java.util.Collections
import java.util.concurrent.atomic.AtomicReference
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

/**
 * An item to find by id ([Cache.find]): its kind (live, movie or series) and, when the asker
 * knows it, the index of the group it was last seen in (an Entry's `g`).
 */
data class ItemWant(val kind: String, val id: String, val groupIndex: Int? = null)

private val separatorName = Regex("^\\s*[#=*~_]{3,}|[#=*~_]{3,}\\s*$")

/** A provider's heading row, not a channel: a run of 3+ of # = * ~ _ at either end. */
fun isSeparatorName(name: String): Boolean = separatorName.containsMatchIn(name)

/** One search.txt line for an item, or "" when it can't be indexed (no id, a heading row). */
fun indexLine(kind: String, item: CatalogItem, groupIndex: Int): String {
    val id = item.id
    if (id.isEmpty() || id.any { it == '\t' || it == '\n' || it == '\r' }) return ""
    if (isSeparatorName(item.name)) return ""
    val name = indexName(item.name)
    if (name.isEmpty()) return ""
    return "$kind\t$id\t$groupIndex\t$name"
}

/** An item's name as its search.txt line holds it: on one line, without tabs. */
fun indexName(name: String): String = name.replace('\t', ' ').replace('\r', ' ').replace('\n', ' ').trim()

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

/**
 * The catalog cache. `root` is `<filesDir>/tsr` in the app and a temp folder in tests.
 * `memoryBytes` bounds what it keeps decoded in memory ([memoryFor]).
 */
class Cache(val root: File, memoryBytes: Long = memoryFor(Runtime.getRuntime().maxMemory())) {
    private val lock = ReentrantReadWriteLock()
    private val json = Model.json
    private val memory = CacheMemory(memoryBytes)

    /** One reader or builder of a source's ids.idx at a time (taken inside the read lock). */
    private val idLock = Any()

    /**
     * Per source folder, the memory's write stamp and search.txt's size and time when ids.idx was
     * last checked against search.txt: while they stand, it is not checked again. Under [idLock].
     */
    private val idChecked = HashMap<String, List<Long>>()

    /** A read buffer for [ItemSlices], lent to one batch of reads by id at a time. */
    private val sliceBuffer = AtomicReference<ByteArray?>()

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

    // Reads answer from memory when the file was decoded before and no write touched it since
    // (CacheMemory). What they hand out is shared with every other reader: the lists refuse
    // changes, and the model classes have none to make.

    /** The catalog's meta, or null when the source has no catalog. */
    fun meta(sourceId: String): Meta? = held(sourceId, "meta.json", Meta.serializer())

    fun hasCatalog(sourceId: String): Boolean = meta(sourceId) != null

    /** A kind's groups (each with its index), or null when not cached. */
    fun groups(sourceId: String, kind: String): List<Group>? = held(sourceId, "$kind-groups.json", groupList)

    /**
     * The items of one group, or null when not cached. `keep` leaves the decoded list in memory
     * for the next read (a screen reopening the category); a pass over many groups leaves it off,
     * so it pushes nothing a screen uses out.
     */
    fun items(sourceId: String, kind: String, groupIndex: Int, keep: Boolean = false): List<CatalogItem>? {
        val serializer = itemSerializer(kind) ?: return null
        return held(sourceId, "$kind-g-$groupIndex.json", serializer, keep)
    }

    /**
     * Grows each time a catalog file of the source changed (a sync's commit, an on-demand group
     * written, its meta or group list rewritten, the cache cleared), and never repeats while the
     * app runs: what a screen worked out from the catalog holds for as long as this stands still.
     * Info files do not count. Ask for it before reading the catalog, not after: a number taken
     * after the work may already count a write the work did not see, and would then stand for
     * the older catalog until the next write.
     */
    fun generation(sourceId: String): Long = memory.generation(dir(sourceId).name)

    /** A JSON file in the source's folder decoded straight from the file, or null (not kept in memory). */
    fun <T> decode(sourceId: String, name: String, serializer: KSerializer<T>): T? = readJson(file(sourceId, name), serializer)

    /** True when the group's item file exists. */
    fun hasItems(sourceId: String, kind: String, groupIndex: Int): Boolean =
        lock.read { itemFile(sourceId, kind, groupIndex).isFile }

    fun readMovieInfo(sourceId: String, id: String): MovieInfo? =
        held(sourceId, infoFile(sourceId, Kind.MOVIE, id).name, MovieInfo.serializer())

    fun writeMovieInfo(sourceId: String, id: String, info: MovieInfo): Boolean =
        writeFile(infoFile(sourceId, Kind.MOVIE, id), json.encodeToString(MovieInfo.serializer(), info))

    fun readSeriesInfo(sourceId: String, id: String): SeriesInfo? =
        held(sourceId, infoFile(sourceId, Kind.SERIES, id).name, SeriesInfo.serializer())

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
    fun recent(sourceId: String): Recent = held(sourceId, "recent.json", Recent.serializer()) ?: Recent()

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

    // ---- reads by id ---------------------------------------------------------------------------
    // A handful of titles at a cost that follows how many are asked for, not the catalog: ids.idx
    // says which groups list an id and about where, and ItemSlices cuts the one item out of the
    // group file (CacheIds.kt). A group whose list is in memory answers from there.

    /**
     * The cached items asked for, of any kinds mixed, in the order of `wanted`; what the cache
     * doesn't hold is left out. An item comes from the group its want names when search.txt lists
     * it there, else from the first group that lists and holds it, else (search.txt leaves heading
     * rows and nameless items out) from the named group's file itself.
     */
    fun find(sourceId: String, wanted: List<ItemWant>): List<ItemHit> {
        if (wanted.isEmpty()) return emptyList()
        val asks = HashMap<ItemWant, IdAsk>()
        for (w in wanted) {
            val kind = Kind.catalog.indexOf(w.kind)
            if (kind >= 0 && w !in asks) asks[w] = IdAsk(kind, w.id, w.groupIndex?.takeIf { it >= 0 } ?: -1)
        }
        resolve(sourceId, asks.values)
        val names = arrayOfNulls<List<Group>>(Kind.catalog.size)
        val out = ArrayList<ItemHit>()
        for (w in wanted) {
            val a = asks[w] ?: continue
            val item = a.item ?: continue
            val groups = names[a.kind] ?: (groups(sourceId, w.kind) ?: emptyList()).also { names[a.kind] = it }
            out.add(ItemHit(ref(sourceId, w.kind, w.id), w.kind, indexName(item.name), sourceId, a.group, groups.getOrNull(a.group)?.name ?: "", item))
        }
        return out
    }

    /**
     * The cached items with those ids, found through search.txt (for refs saved without a group
     * hint), in the order of `ids`; ids the cache doesn't hold are left out. An id listed in
     * several groups comes from the first of them.
     */
    fun findByIds(sourceId: String, kind: String, ids: List<String>): List<ItemHit> = find(sourceId, ids.map { ItemWant(kind, it) })

    /** For each id search.txt lists: the indexes of the groups that list it, ascending. Others are left out. */
    fun locate(sourceId: String, kind: String, ids: Collection<String>): Map<String, List<Int>> {
        val k = Kind.catalog.indexOf(kind)
        if (k < 0 || ids.isEmpty()) return emptyMap()
        val asks = ids.distinct().map { IdAsk(k, it) }
        locate(sourceId, asks)
        val out = LinkedHashMap<String, List<Int>>()
        for (a in asks) if (a.spots.isNotEmpty()) out[a.id] = a.spots.map { it.group }.distinct().sorted()
        return out
    }

    /** One item of the group at `groupIndex`, or null when that group's file doesn't hold it. */
    fun item(sourceId: String, kind: String, groupIndex: Int, id: String): CatalogItem? =
        itemsById(sourceId, kind, groupIndex, listOf(id))[id]

    /** The items with those ids in the group at `groupIndex`, by id; ids its file doesn't hold are left out. */
    fun itemsById(sourceId: String, kind: String, groupIndex: Int, ids: Collection<String>): Map<String, CatalogItem> {
        val k = Kind.catalog.indexOf(kind)
        if (k < 0 || groupIndex < 0 || ids.isEmpty()) return emptyMap()
        val asks = ids.distinct().map { IdAsk(k, it, groupIndex, strict = true) }
        resolve(sourceId, asks)
        val out = LinkedHashMap<String, CatalogItem>()
        for (a in asks) a.item?.let { out[a.id] = it }
        return out
    }

    /** Fills each ask's `item` and `group`. */
    private fun resolve(sourceId: String, asks: Collection<IdAsk>) {
        // A named group whose list is in memory answers at once, without the index.
        val open = ArrayList<IdAsk>()
        for ((key, named) in asks.filter { it.hint >= 0 }.groupBy { fileKey(it.kind, it.hint) }) {
            val list = heldItems(sourceId, (key ushr 32).toInt(), key.toInt()) ?: continue
            pick(list, named, key.toInt())
            for (a in named) if (a.strict) a.settled = true
        }
        for (a in asks) if (a.item == null && !a.settled) open.add(a)
        if (open.isEmpty()) return
        locate(sourceId, open)
        for (a in open) {
            val listed = a.spots.sortedBy { it.group }.distinctBy { it.group }
            val named = listed.firstOrNull { it.group == a.hint }
            a.tries = when {
                a.strict -> listOf(named ?: IdIndex.Spot(a.hint, -1))
                named != null -> listOf(named) + listed.filter { it !== named }
                // search.txt has no line for a heading row or a nameless item: the named group's file is asked last.
                a.hint >= 0 -> listed + IdIndex.Spot(a.hint, -1)
                else -> listed
            }
        }
        val buf = sliceBuffer.getAndSet(null) ?: ByteArray(ItemSlices.CHUNK)
        try {
            // Round by round: every ask's first group, then the next group of those still missing.
            var round = 0
            while (true) {
                val files = LinkedHashMap<Long, ArrayList<IdAsk>>()
                for (a in open) {
                    if (a.item == null && round < a.tries.size) files.getOrPut(fileKey(a.kind, a.tries[round].group)) { ArrayList() }.add(a)
                }
                if (files.isEmpty()) break
                for ((key, list) in files) slices(sourceId, (key ushr 32).toInt(), key.toInt(), list, round, buf)
                round++
            }
        } finally {
            sliceBuffer.set(buf)
        }
    }

    /** Fills each ask's `spots` from the source's ids.idx, building it when there is none that fits search.txt. */
    private fun locate(sourceId: String, asks: Collection<IdAsk>): Unit = lock.read {
        val search = file(sourceId, "search.txt")
        val index = file(sourceId, IdIndex.NAME)
        synchronized(idLock) {
            try {
                val key = dir(sourceId).name
                val now = listOf(memory.stamp(), search.length(), search.lastModified())
                val reader = IdIndex.open(search, index, checked = idChecked[key] == now) ?: run {
                    if (!search.isFile) return
                    IdIndex.build(search, index)
                    IdIndex.open(search, index, checked = false)
                }
                // No index could be written (the storage is full): the lines themselves answer.
                if (reader == null) {
                    idChecked.remove(key)
                    IdIndex.scan(search, 0, search.length(), asks)
                } else {
                    idChecked[key] = now
                    reader.use { it.lookup(asks) }
                }
            } catch (e: Exception) {
                for (a in asks) a.spots.clear()
            }
        }
    }

    /** Reads the asks' items out of one group file, each at its try of this round. */
    private fun slices(sourceId: String, kind: Int, groupIndex: Int, asks: List<IdAsk>, round: Int, buf: ByteArray) {
        val kindName = Kind.catalog[kind]
        var list = heldItems(sourceId, kind, groupIndex)
        if (list == null) {
            val serializer = oneSerializer(kindName) ?: return
            // A file the cache's own encoder did not write, or bytes that don't decode: the whole list answers.
            var whole = false
            lock.read {
                try {
                    ItemSlices(itemFile(sourceId, kindName, groupIndex), buf).use { file ->
                        if (asks.size > 1) file.preload(asks.size)
                        var missed = 0
                        for ((i, a) in asks.withIndex()) {
                            val item = file.find(ItemSlices.needle(a.id), a.tries[round].frac)?.let { json.decodeFromString(serializer, it) }
                            if (item != null && item.id == a.id) {
                                a.item = item
                                a.group = groupIndex
                            } else if (++missed >= MISSES_MAX && i < asks.lastIndex) {
                                // An id the file lacks (a title the provider dropped) is a look through the
                                // whole file, a quarter or so of what decoding it costs: past a few, the
                                // decoded list answers the rest, so misses never cost much more than one decode.
                                whole = true
                                break
                            }
                        }
                        if (!whole) whole = missed > 0 && !file.plain()
                    }
                } catch (e: FileNotFoundException) {
                    return
                } catch (e: Exception) {
                    whole = true
                }
            }
            if (!whole) return
            list = items(sourceId, kindName, groupIndex) ?: return
        }
        pick(list, asks, groupIndex)
    }

    /** Hands each ask still without an item the first item of `list` that has its id, in one pass over the list. */
    private fun pick(list: List<CatalogItem>, asks: List<IdAsk>, groupIndex: Int) {
        val byId = HashMap<String, ArrayList<IdAsk>>()
        for (a in asks) if (a.item == null) byId.getOrPut(a.id) { ArrayList() }.add(a)
        if (byId.isEmpty()) return
        for (item in list) {
            for (a in byId.remove(item.id) ?: continue) {
                a.item = item
                a.group = groupIndex
            }
            if (byId.isEmpty()) return
        }
    }

    /** A kind (its position in Kind.catalog) and a group index as one map key. */
    private fun fileKey(kind: Int, groupIndex: Int): Long = kind.toLong() shl 32 or groupIndex.toLong()

    /** A group's list when it is in memory. */
    @Suppress("UNCHECKED_CAST")
    private fun heldItems(sourceId: String, kind: Int, groupIndex: Int): List<CatalogItem>? {
        val f = itemFile(sourceId, Kind.catalog[kind], groupIndex)
        return remembered(memKey(sourceId, f.name), f) as List<CatalogItem>?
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
            // Reads by id go through ids.idx (CacheIds.kt). A build that fails is no failed sync:
            // the first read builds it then.
            IdIndex.build(file("search.txt"), file(IdIndex.NAME))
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
                } finally {
                    // Nothing read from the old catalog stays in memory, also when the swap broke off halfway.
                    memory.wroteSource(dir(sourceId).name)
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
        } finally {
            for (name in listOf("$kind-g-$groupIndex.json", "$kind-groups.json", "recent.json")) memory.wrote(dir(sourceId).name, name, catalog = true)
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
        lock.write {
            dir(sourceId).deleteRecursively()
            memory.wroteSource(dir(sourceId).name)
        }
    }

    /** Removes every source's cache. */
    fun clearAll() {
        lock.write {
            root.listFiles()?.forEach { it.deleteRecursively() }
            memory.wroteAll()
        }
    }

    private fun itemFile(sourceId: String, kind: String, groupIndex: Int): File = file(sourceId, "$kind-g-$groupIndex.json")

    private fun infoFile(sourceId: String, kind: String, id: String): File = file(sourceId, "info-$kind-${safeName(id)}.json")

    /** Decodes straight from the file: the text is never in memory as a whole beside what it decodes to. */
    @OptIn(ExperimentalSerializationApi::class)
    private fun <T> readJson(f: File, serializer: KSerializer<T>): T? = lock.read {
        try {
            if (f.isFile) FileInputStream(f).use { json.decodeFromStream(serializer, it) } else null
        } catch (e: Exception) {
            null
        }
    }

    private fun memKey(sourceId: String, name: String): String = dir(sourceId).name + "/" + name

    /** The estimated bytes of decoded catalog in memory now (for tests). */
    internal val memoryHeld: Long get() = memory.bytes()

    /**
     * A decoded file of a source's folder: from memory when it is there and the file is as it was
     * when it was read, else from the file, and `keep` then leaves it in memory, at twice the
     * file's size as the estimate of what it holds (measured: a decoded group takes 1.9 times
     * its JSON). A read that began before a write ended is not kept (CacheMemory.stamp). Lists
     * come wrapped so no reader can change what the next one gets.
     */
    private fun <T : Any> held(sourceId: String, name: String, serializer: KSerializer<T>, keep: Boolean = true): T? {
        val key = memKey(sourceId, name)
        val f = file(sourceId, name)
        @Suppress("UNCHECKED_CAST")
        remembered(key, f)?.let { return it as T }
        val stamp = memory.stamp()
        var length = 0L
        var modified = 0L
        val read = lock.read {
            // Before the read: a file replaced in between is then read again next time.
            if (keep) {
                length = f.length()
                modified = f.lastModified()
            }
            readJson(f, serializer)
        } ?: return null
        @Suppress("UNCHECKED_CAST")
        val value = if (read is List<*>) Collections.unmodifiableList(read) as T else read
        if (keep) memory.put(key, value, length * 2 + 256, stamp, length, modified)
        return value
    }

    /**
     * What memory holds for a file, when the file is still as it was read. The file is only asked
     * for its size and time when memory holds something for it, so a pass over many groups that
     * nothing kept costs no more file calls than the reads themselves.
     */
    private fun remembered(key: String, f: File): Any? =
        if (memory.holds(key)) memory.get(key, f.length(), f.lastModified()) else null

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
        } finally {
            f.parentFile?.let { memory.wrote(it.name, f.name, isCatalogFile(f.name)) }
        }
    }

    private val groupList = ListSerializer(Group.serializer())

    @Suppress("UNCHECKED_CAST")
    private fun itemSerializer(kind: String): KSerializer<List<CatalogItem>>? = when (kind) {
        Kind.LIVE -> ListSerializer(Channel.serializer())
        Kind.MOVIE -> ListSerializer(Movie.serializer())
        Kind.SERIES -> ListSerializer(Series.serializer())
        else -> null
    } as KSerializer<List<CatalogItem>>?

    @Suppress("UNCHECKED_CAST")
    private fun oneSerializer(kind: String): KSerializer<CatalogItem>? = when (kind) {
        Kind.LIVE -> Channel.serializer()
        Kind.MOVIE -> Movie.serializer()
        Kind.SERIES -> Series.serializer()
        else -> null
    } as KSerializer<CatalogItem>?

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
        /** Ids one group file may turn out not to hold, each looked for through the whole file, before a read by id decodes it instead. */
        private const val MISSES_MAX = 4

        /**
         * How much decoded catalog a cache keeps in memory for a heap of `maxHeap` bytes: a
         * thirty-second of it, 2 MB at least and 8 MB at most. Under a heap limit of 192 MB (the
         * Android TV emulator's, with 2 GB of memory like a Fire TV Stick 4K Max) that is 6 MB,
         * beside the 13 MB or so of heap the app has in use after a walk through every screen. One
         * file counts for at most half of it, so a group of up to about 7,000 titles is kept there
         * and a larger one is decoded again each time.
         */
        fun memoryFor(maxHeap: Long): Long = (maxHeap / 32).coerceIn(2L shl 20, 8L shl 20)

        /**
         * Files a sync replaces: meta.json, search.txt and its ids.idx, recent.json,
         * {kind}-groups.json and {kind}-g-{n}.json (episode-g-{n}.json too: M3U keeps its seasons
         * there).
         */
        fun isCatalogFile(name: String): Boolean {
            if (name == "meta.json" || name == "search.txt" || name == "recent.json" || name.startsWith("ids.")) return true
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
