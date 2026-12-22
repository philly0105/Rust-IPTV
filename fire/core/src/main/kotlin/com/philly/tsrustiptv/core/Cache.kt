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
// Beside the source folders, {root}/home.json: Home as the next start draws it first (SavedHome).
//
// A sync writes into {root}/{sourceId}~new/ through a SyncWriter and the commit swaps it in:
//   val w = cache.beginSync(source.id)
//   val groups = w.putGroups(Kind.LIVE, groups)     // sets each group's index, cleans names
//   w.putItems(Kind.LIVE, 0, channels)
//   w.carry(Kind.MOVIE, 4, 5)                       // the last catalog's group 4 is group 5 now, unread
//   if (!w.commit(Counts(live = 120))) return err(ErrorCode.STORAGE)
//
// On-demand groups go into the committed catalog one by one (writeLazyItems) or as a run:
//   val run = cache.lazyWriter(source.id, Kind.MOVIE)
//   try { for ((index, items) in categories) run.put(index, items) } finally { run.close() }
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
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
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
     * When each kind's whole list was last gone through or given up (Unix milliseconds): a day
     * later, or at once for 0 (Refresh), the background index asks for it again. An Xtream sync
     * carries it over.
     */
    val wholeAt: Map<String, Long>? = null,
    /**
     * The kinds whose last whole list did not come in or held less than the catalog: [wholeAt]
     * then says when it was tried, not that the categories are up to date.
     */
    val wholeUnsure: List<String>? = null,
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
fun isSeparatorName(name: String): Boolean {
    // Asked of every item written: the pattern is only run for a name that holds one of the marks.
    for (c in name) if (c == '#' || c == '=' || c == '*' || c == '~' || c == '_') return separatorName.containsMatchIn(name)
    return false
}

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

    private val homeFile = File(root, "home.json")

    /** The saved Home as [readHome] found it or [writeHome] last wrote it, null without one. */
    @Volatile
    var home: SavedHome? = null
        private set

    /** How often [dropHome] ran: written under the write lock. */
    @Volatile
    private var homeDrops = 0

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

    /** True when the group has its item file. One cut to nothing (a power cut) is none: the smallest is `[]`. */
    fun hasItems(sourceId: String, kind: String, groupIndex: Int): Boolean =
        lock.read { itemFile(sourceId, kind, groupIndex).length() > 0 }

    /** When the group's item file was written (Unix milliseconds), 0 without one. */
    fun itemsAt(sourceId: String, kind: String, groupIndex: Int): Long = lock.read { itemFile(sourceId, kind, groupIndex).lastModified() }

    /**
     * True when the group's file holds these very items. They are encoded against the file's
     * bytes as they are read, so nothing is decoded and only `items` is in memory.
     */
    @OptIn(ExperimentalSerializationApi::class)
    fun holdsItems(sourceId: String, kind: String, groupIndex: Int, items: List<CatalogItem>): Boolean {
        val serializer = itemSerializer(kind) ?: return false
        return lock.read {
            try {
                FileInputStream(itemFile(sourceId, kind, groupIndex)).buffered(1 shl 16).use { file ->
                    val same = SameBytes(file)
                    same.buffered(1 shl 16).use { json.encodeToStream(serializer, items, it) }
                    same.ended()
                }
            } catch (e: Exception) {
                false
            }
        }
    }

    /** Takes bytes as long as they are the next ones of `file`. */
    private class SameBytes(private val file: InputStream) : OutputStream() {
        private var same = true
        private var buf = ByteArray(0)

        override fun write(b: Int) {
            if (same && file.read() != b and 0xFF) same = false
        }

        override fun write(b: ByteArray, off: Int, len: Int) {
            if (!same) return
            if (buf.size < len) buf = ByteArray(len)
            var n = 0
            while (n < len) {
                val r = file.read(buf, n, len - n)
                if (r < 0) break
                n += r
            }
            same = n == len
            for (i in 0 until n) if (buf[i] != b[off + i]) same = false
        }

        /** True when every byte was the file's and the file has no more. */
        fun ended(): Boolean = same && file.read() < 0
    }

    fun readMovieInfo(sourceId: String, id: String): MovieInfo? =
        held(sourceId, infoFile(sourceId, Kind.MOVIE, id).name, MovieInfo.serializer())

    fun writeMovieInfo(sourceId: String, id: String, info: MovieInfo): Boolean =
        writeFile(infoFile(sourceId, Kind.MOVIE, id), json.encodeToString(MovieInfo.serializer(), info))

    fun readSeriesInfo(sourceId: String, id: String): SeriesInfo? =
        held(sourceId, infoFile(sourceId, Kind.SERIES, id).name, SeriesInfo.serializer())

    /** When the cached details of a series were written (Unix milliseconds), 0 without any. */
    fun seriesInfoAt(sourceId: String, id: String): Long = lock.read { infoFile(sourceId, Kind.SERIES, id).lastModified() }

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

    // ---- the saved Home ----------------------------------------------------------------------------

    /** Reads home.json into [home], once when the app starts. Missing, damaged or of another format is none. */
    fun readHome() = lock.read { home = readJson(homeFile, SavedHome.serializer())?.takeIf { it.v == SavedHome.FORMAT } }

    /** What [writeHome] wants of the time its load was made: take it before the load. */
    fun homeStamp(): Int = homeDrops

    /**
     * Writes home.json, unless it holds the same already. False when it could not be written, and
     * when Clear cache, a source's removal or a renamed category came after `stamp`: the load it
     * was made from is from before that, and the file would bring back what they took away.
     */
    fun writeHome(next: SavedHome, stamp: Int): Boolean = lock.read {
        if (homeDrops != stamp) return false
        if (next == home) return true
        try {
            replaceText(homeFile, json.encodeToString(SavedHome.serializer(), next))
            home = next
            true
        } catch (e: Exception) {
            false
        }
    }

    /** The saved Home may hold what is gone now. Call with the write lock held. */
    private fun dropHome() {
        homeDrops++
        homeFile.delete()
        home = null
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

        /** The meta a [commit] takes the place of, as it is at that moment, for its `extra`. */
        internal var replaced: Meta? = null
            private set

        private var index: BufferedWriter? = null
        private val recentMovies = ArrayList<RecentMovie>()
        private val recentSeries = ArrayList<RecentSeries>()

        /** Per kind, the groups carried over from the committed catalog: its index there to the index here. */
        private val carried = HashMap<String, HashMap<Int, Int>>()

        /**
         * A category of the committed catalog is gone or has another name. Locks and hidden
         * categories go by name, so a title saved under the old one would escape a rule on the
         * new one: the commit drops the saved Home.
         */
        private var renamed = false

        /** Per kind, the groups that keep their index and every title Recently added lists of them ([replaceItems]). */
        private val refreshed = HashMap<String, HashSet<Int>>()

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
            val out = indexed(kind, groups)
            val names = out.mapTo(HashSet()) { it.name }
            if (groups(sourceId, kind).orEmpty().any { it.name !in names }) renamed = true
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
         * [putItems] for a group of the committed catalog that stays at its index. While its new
         * items still hold what Recently added lists of it, that list is made from the committed
         * one and these items, and the groups carried beside it are not read for it.
         */
        fun replaceItems(kind: String, groupIndex: Int, items: List<CatalogItem>) {
            putItems(kind, groupIndex, items)
            val old = recent(sourceId)
            val listed = if (kind == Kind.MOVIE) old.movie.filter { it.groupIndex == groupIndex }.map { it.item } else old.series.filter { it.groupIndex == groupIndex }.map { it.item }
            val byId = if (listed.isEmpty()) emptyMap() else items.associateBy { it.id }
            fun added(item: CatalogItem?) = (item as? Movie)?.added ?: (item as? Series)?.added ?: 0
            if (listed.all { added(byId[it.id]) >= added(it) }) refreshed.getOrPut(kind) { HashSet() }.add(groupIndex)
        }

        /**
         * Carries the group at `from` of the committed catalog over as the group at `to` without
         * reading it. Nothing happens to its file before the commit, which leaves it where it is
         * or renames it to its new index: no copy is made, and the file keeps its time (the
         * Streaming index knows a category it has read by its file's size and time). Its
         * search.txt lines and its Recently added entries follow it to the new index. False, and
         * nothing carried, when the committed catalog has no file for that group. Carry a group
         * once, and put nothing at the index it goes to.
         */
        fun carry(kind: String, from: Int, to: Int): Boolean {
            if (!hasItems(sourceId, kind, from)) return false
            carried.getOrPut(kind) { HashMap() }[from] = to
            return true
        }

        /**
         * Carries a kind over from the committed catalog unchanged (same group indexes), for a
         * provider that didn't fetch it this time. Returns its item count, 0 when not cached.
         */
        fun keepKind(kind: String): Int {
            val groups = groups(sourceId, kind) ?: return 0
            var total = 0
            for (i in groups.indices) {
                carry(kind, i, i)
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
                carried.remove(kind)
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
         * side files stay; so do the files of carried groups, under their new indexes), the staged
         * files move in with search.txt and recent.json, meta.json is written last. The group
         * lists move in after everything they name, so a swap that is cut off never leaves a
         * list beside files of other indexes: what the next sync finds there, it can keep.
         * On a sync's final commit (`complete`), a kind the provider wrote no groups
         * for gets an empty list, so a reader does not take it for a missing file and sync again;
         * an earlier commit of a sync that is still fetching passes `complete = false` and leaves
         * it missing. False (and the old catalog kept) when any staged write failed. `extra` may
         * add fields, e.g. `{ it.copy(lazy = true) }`.
         */
        fun commit(counts: Counts, complete: Boolean = true, extra: (Meta) -> Meta = { it }): Boolean {
            try {
                (index ?: file("search.txt").bufferedWriter()).use { carryIndex(it) }
                index = null
                carryRecent()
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
                    if (renamed) dropHome()
                    replaced = meta(sourceId)
                    File(target, "meta.json").delete()
                    // A carried group's file stays, or goes to its new index by way of a name no
                    // group has: two groups may be trading places.
                    val kept = HashSet<String>()
                    val parked = ArrayList<Pair<File, File>>()
                    for ((kind, moved) in carried) {
                        for ((from, to) in moved) {
                            val dest = File(target, "$kind-g-$to.json")
                            if (from == to) {
                                kept.add(dest.name)
                                continue
                            }
                            val park = File(target, dest.name + ".keep")
                            park.delete()
                            if (!File(target, "$kind-g-$from.json").renameTo(park)) throw IOException("a carried group could not be moved")
                            kept.add(park.name)
                            parked.add(park to dest)
                        }
                    }
                    target.listFiles()?.forEach { if (it.isFile && isCatalogFile(it.name) && it.name !in kept) it.delete() }
                    val (lists, others) = dir.listFiles().orEmpty().partition { it.name.endsWith("-groups.json") }
                    for (staged in others) moveIn(staged, File(target, staged.name))
                    for ((park, dest) in parked) if (!park.renameTo(dest)) throw IOException("a carried group could not be moved")
                    for (staged in lists) moveIn(staged, File(target, staged.name))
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
                    addToRecent(groupIndex, item)
                }
            } catch (e: Exception) {
                ok = false
            }
        }

        private fun addToRecent(groupIndex: Int, item: CatalogItem) {
            when (item) {
                is Movie -> keepRecent(recentMovies, RecentMovie(groupIndex, item)) { it.item.added }
                is Series -> keepRecent(recentSeries, RecentSeries(groupIndex, item)) { it.item.added }
                is Channel -> {}
            }
        }

        /**
         * The committed search.txt's lines of the carried groups, each with its group's new index,
         * after the lines of the groups put: one pass over the text instead of a decode of every
         * item. A group's lines stay in their order, which is the order of its file (ids.idx
         * counts on it).
         */
        private fun carryIndex(out: BufferedWriter) {
            if (carried.isEmpty()) return
            val old = this@Cache.file(sourceId, "search.txt")
            lock.read {
                if (!old.isFile) {
                    // No index to take the lines from: the groups' items say them once more.
                    for ((kind, moved) in carried) {
                        for ((from, to) in moved.entries.sortedBy { it.value }) {
                            for (item in items(sourceId, kind, from).orEmpty()) {
                                val line = indexLine(kind, item, to)
                                if (line.isNotEmpty()) {
                                    out.write(line)
                                    out.write("\n")
                                }
                            }
                        }
                    }
                    return
                }
                old.bufferedReader().use { r ->
                    while (true) {
                        val line = r.readLine() ?: break
                        // kind \t id \t groupIndex \t name, as parseIndexLine reads it.
                        val a = line.indexOf('\t')
                        val b = line.indexOf('\t', a + 1)
                        val c = line.indexOf('\t', b + 1)
                        if (a <= 0 || b < 0 || c < 0) continue
                        val moved = carried.entries.firstOrNull { it.key.length == a && line.startsWith(it.key) }?.value ?: continue
                        val to = moved[line.substring(b + 1, c).trim().toIntOrNull() ?: 0] ?: continue
                        out.write(line, 0, b + 1)
                        out.write(to.toString())
                        out.write(line, c, line.length - c)
                        out.write("\n")
                    }
                }
            }
        }

        /**
         * Recently added of the carried groups. While every title recent.json lists is of a group
         * that came along, the list is the committed one with the new indexes. When one is not (a
         * category the provider dropped held one of the newest), titles further down move up, and
         * only the groups' items can say which: the carried groups of that kind are read for it.
         */
        private fun carryRecent() {
            if (carried.isEmpty()) return
            val listed = this@Cache.file(sourceId, "recent.json").isFile
            val old = recent(sourceId)
            for ((kind, moved) in carried) {
                val entries: List<Pair<Int, CatalogItem>> = when (kind) {
                    Kind.MOVIE -> old.movie.map { it.groupIndex to it.item }
                    Kind.SERIES -> old.series.map { it.groupIndex to it.item }
                    else -> continue
                }
                val fresh = refreshed[kind].orEmpty()
                if (listed && entries.all { it.first in moved || it.first in fresh }) {
                    // Those of the groups put again came in with their items.
                    for ((from, item) in entries) moved[from]?.let { addToRecent(it, item) }
                } else {
                    for ((from, to) in moved.entries.sortedBy { it.value }) items(sourceId, kind, from)?.forEach { addToRecent(to, it) }
                }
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

        private fun moveIn(staged: File, dest: File) {
            if (!staged.renameTo(dest)) staged.copyTo(dest, overwrite = true)
        }
    }

    // ---- on-demand groups ------------------------------------------------------------------------

    /**
     * Writes one on-demand group's items straight into the committed catalog, records its count in
     * the groups file (clearing [Group.wholeEmpty]: it has a file now) and adds it to search.txt
     * and recent.json.
     */
    fun writeLazyItems(sourceId: String, kind: String, groupIndex: Int, items: List<CatalogItem>): Boolean {
        val w = lazyWriter(sourceId, kind)
        val put = w.put(groupIndex, items)
        return w.close() && put
    }

    /**
     * Puts new items in the place of some groups of one kind that were fetched before, in one
     * commit: `items` is asked for one group at a time, every other group is carried, and the
     * groups keep their indexes. Not [LazyWriter.put], which adds a group's lines to search.txt
     * and would leave the old ones standing. The catalog keeps its time: its categories are the
     * same. False, and nothing changed, when a group list does not read or a write failed.
     */
    fun replaceGroups(sourceId: String, kind: String, changed: Collection<Int>, items: (Int) -> List<CatalogItem>): Boolean {
        val old = meta(sourceId) ?: return false
        if (Kind.catalog.any { groups(sourceId, it) == null }) return false
        val w = beginSync(sourceId)
        try {
            for (k in Kind.catalog) if (k != kind) w.keepKind(k)
            val groups = groups(sourceId, kind)!!.toMutableList()
            for (i in groups.indices) {
                if (i in changed) {
                    val list = items(i)
                    w.replaceItems(kind, i, list)
                    groups[i] = groups[i].copy(count = list.size, wholeEmpty = null)
                } else if (!w.carry(kind, i, i) && groups[i].count >= 0) {
                    groups[i] = groups[i].copy(count = -1)
                }
            }
            w.putGroups(kind, groups)
            val total = when {
                // What the live category pass worked out (XtreamIndexer.finishLive).
                kind == Kind.LIVE && old.liveIndexed == true -> groups.sumOf { it.count.coerceAtLeast(0) }
                groups.all { it.count >= 0 } -> groups.sumOf { it.count }
                else -> -1
            }
            // The meta as it is by the time of the swap: the background index may have written it meanwhile.
            return w.commit(old.counts) { _ -> (w.replaced ?: old).let { it.copy(counts = it.counts.with(kind, total)) } }
        } catch (e: Exception) {
            w.abort()
            throw e
        }
    }

    /** Starts a run of on-demand groups of one kind written into the committed catalog. */
    fun lazyWriter(sourceId: String, kind: String): LazyWriter = LazyWriter(sourceId, kind)

    /**
     * Writes on-demand groups of one kind into the committed catalog one after the other (the
     * whole-list pass writes hundreds). [put] makes a group readable at once: its file is in
     * place and its lines are in search.txt. Its count in the groups file and its titles in
     * recent.json follow with the next flush, every [LAZY_FLUSH] groups and at [close], so those
     * two files are decoded and written once per batch instead of once per group. The write lock
     * is held for a rename and an append, not for the encoding of a category. Close it in a
     * `finally`, so a run that is cut off still records what it wrote.
     */
    inner class LazyWriter internal constructor(val sourceId: String, val kind: String) {
        /** The counts of the groups written since the last flush, by group index. */
        private val counts = LinkedHashMap<Int, Int>()

        /** The newest titles of those groups: what recent.json may take in. */
        private val movies = ArrayList<RecentMovie>()
        private val series = ArrayList<RecentSeries>()

        /**
         * Writes the items of the group at `groupIndex`, replacing its file when it has one. False
         * when it could not be written; nothing of it is recorded then.
         */
        fun put(groupIndex: Int, items: List<CatalogItem>): Boolean {
            val dest = itemFile(sourceId, kind, groupIndex)
            // Encoded beside it with no lock held: readers wait for the rename only.
            val staged = File(dest.path + ".tmp")
            if (!writeItems(staged, kind, items)) return false
            val lines = StringBuilder()
            for (item in items) {
                val line = indexLine(kind, item, groupIndex)
                if (line.isNotEmpty()) lines.append(line).append('\n')
            }
            val placed = lock.write {
                try {
                    dest.delete()
                    if (staged.renameTo(dest) && lines.isNotEmpty()) file(sourceId, "search.txt").appendText(lines.toString())
                    dest.isFile
                } catch (e: Exception) {
                    false
                } finally {
                    staged.delete()
                    memory.wrote(dir(sourceId).name, dest.name, catalog = true)
                }
            }
            if (!placed) return false
            return record(groupIndex, items)
        }

        /**
         * Takes in a group that has its file but no count in the groups file (a run cut off
         * between two flushes left it so): its count and its newest titles, without writing the
         * group or its search.txt lines again. False when the file does not read.
         */
        fun adopt(groupIndex: Int): Boolean = record(groupIndex, items(sourceId, kind, groupIndex) ?: return false)

        private fun record(groupIndex: Int, items: List<CatalogItem>): Boolean {
            for (item in items) {
                when (item) {
                    is Movie -> keepRecent(movies, RecentMovie(groupIndex, item)) { it.item.added }
                    is Series -> keepRecent(series, RecentSeries(groupIndex, item)) { it.item.added }
                    is Channel -> {}
                }
            }
            counts[groupIndex] = items.size
            return counts.size < LAZY_FLUSH || close()
        }

        /**
         * Records what was put since the last flush: each group's count in the groups file
         * (clearing [Group.wholeEmpty]: it has a file now) and the newest titles in recent.json.
         * Both files are read as they are now, so another writer's change between two flushes is
         * kept. The writer can go on after it.
         */
        fun close(): Boolean {
            if (counts.isEmpty()) return true
            return lock.write {
                var wroteGroups = false
                var wroteRecent = false
                try {
                    val groups = groups(sourceId, kind)
                    if (groups != null && counts.keys.any { it in groups.indices }) {
                        val updated = groups.toMutableList()
                        for ((i, n) in counts) if (i in updated.indices) updated[i] = updated[i].copy(count = n, wholeEmpty = null)
                        wroteGroups = true
                        replaceText(file(sourceId, "$kind-groups.json"), json.encodeToString(groupList, updated))
                    }
                    if (movies.isNotEmpty() || series.isNotEmpty()) {
                        val old = recent(sourceId)
                        val m = old.movie.toMutableList()
                        val s = old.series.toMutableList()
                        // A group written again does not list its titles twice.
                        for (e in movies) if (m.none { it.groupIndex == e.groupIndex && it.item.id == e.item.id }) keepRecent(m, e) { it.item.added }
                        for (e in series) if (s.none { it.groupIndex == e.groupIndex && it.item.id == e.item.id }) keepRecent(s, e) { it.item.added }
                        val merged = Recent(m, s)
                        if (merged != old) {
                            wroteRecent = true
                            replaceText(file(sourceId, "recent.json"), json.encodeToString(Recent.serializer(), merged))
                        }
                    }
                    true
                } catch (e: Exception) {
                    false
                } finally {
                    counts.clear()
                    movies.clear()
                    series.clear()
                    if (wroteGroups) memory.wrote(dir(sourceId).name, "$kind-groups.json", catalog = true)
                    if (wroteRecent) memory.wrote(dir(sourceId).name, "recent.json", catalog = true)
                }
            }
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
            dropHome()
            memory.wroteSource(dir(sourceId).name)
        }
    }

    /** Removes every source's cache. */
    fun clearAll() {
        lock.write {
            root.listFiles()?.forEach { it.deleteRecursively() }
            dropHome()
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
            replaceText(f, text)
            true
        } catch (e: Exception) {
            false
        } finally {
            f.parentFile?.let { memory.wrote(it.name, f.name, isCatalogFile(f.name)) }
        }
    }

    /**
     * Writes a small file whole or not at all: beside its place first, then renamed into it. Full
     * storage or a kill halfway leaves the file as it was, where a group list written in place
     * would no longer read, and the next sync would drop every category it names.
     */
    private fun replaceText(f: File, text: String) {
        val next = File(f.path + ".tmp")
        try {
            next.writeText(text)
            // Android replaces the target on rename; the JVM on Windows needs it gone first, and
            // can do neither while a reader has it open.
            if (!next.renameTo(f) && !(f.delete() && next.renameTo(f))) f.writeText(text)
        } finally {
            next.delete()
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
         * On-demand groups a [LazyWriter] writes before it records their counts and newest titles:
         * the most a category's count in the groups file runs behind its file.
         */
        const val LAZY_FLUSH = 50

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

        /**
         * A kind's groups as [SyncWriter.putGroups] writes them: what a provider compares the
         * committed groups with to see whether a sync would change them.
         */
        internal fun indexed(kind: String, groups: List<Group>): List<Group> = groups.mapIndexed { i, g ->
            val is4k = if (kind != Kind.LIVE && g.name.contains("⁴ᴷ")) true else g.is4k
            val clean = cleanLabel(g.name)
            g.copy(index = i, name = clean, raw = if (clean != g.name) g.name else g.raw, is4k = is4k)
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
