// The Streaming index build (streaming area, contract B 4.4 and 4.7): one part per source from the
// catalog cache, then a k-way merge of every source's part into one generation. It reads the
// Cache and the Store only; nothing here can reach a provider, so building costs no request.
//
// A part is one copies file per matched category, named by a hash of what its copies were made
// from. A category whose items file comes back from a sync with the bytes it had keeps its file:
// the build reads the items once to hash them and makes nothing. Only a category whose items
// changed goes through the title rules again, and a build that finds every file's size and time
// as they were reads nothing at all.
//
// Memory stays bounded whatever the library's size (4.7): one buffer as long as the longest items
// file, one category's items and copies, and during the merge one open copies file with a 4 KB buffer per
// category of the service being merged (CURSOR_MAX at most: past that they are merged into run
// files first), one block of equal title keys across sources, about 18 bytes per title of that
// service (12 more while its orders are written) and 16 bytes per ref and key record. No title
// list of a whole source or service is ever held. The heap test builds 200,000 titles in 48 MB,
// from four sources and from one.
//
// What is on disk is what was written (4.4): every file is synced before anything vouches for it.
// A part's copies files are synced before its stamp, which records their lengths, and the stamp
// replaces the old one in one rename; a copies file that no longer has its length is made again.
// A generation's files are synced before it is renamed into place, and current.txt before it
// names it. Whether a merge is due is read from the disk alone: the parts' hashes against the
// ones the generation was merged from, never a clock.
//
// No title line outgrows what the reader reads (TitleBounds below): a line the reader gave up on
// would mark the generation damaged, and the rebuild would write the same line again.
package com.philly.tsrustiptv.core

import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.builtins.serializer
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.DataInputStream
import java.io.DataOutputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileNotFoundException
import java.io.FileOutputStream
import java.io.IOException
import java.io.OutputStream
import java.util.PriorityQueue
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import kotlin.math.roundToInt

/**
 * The one thread every build runs on, at the lowest priority (which Android maps to the lowest
 * nice value). A build is seconds of one core's work, and the user may be browsing beside it: on
 * the IO pool it ran level with the image decoders and close to the screens. Here it gives way
 * to both and only takes longer when the device is busy. The thread ends after five idle seconds.
 */
private val buildThread = ThreadPoolExecutor(0, 1, 5L, TimeUnit.SECONDS, LinkedBlockingQueue()) { task ->
    Thread(task, "streaming-build").apply {
        isDaemon = true
        priority = Thread.MIN_PRIORITY
    }
}.asCoroutineDispatcher()

/**
 * The fields of a cached Movie or Series that a copy is made from, under the names both write
 * them with. The rest of an item (its address, its headers, its extension) is skipped undecoded.
 */
@Serializable
internal class PartItem(
    val id: String,
    val name: String = "",
    val poster: String = "",
    val year: String = "",
    val rating: String = "",
    val added: Long = 0,
)

/**
 * Reads the items of a category file from its bytes, the first [n] of [b], making only the
 * strings a PartItem keeps. Model.json wants the file as one String and makes a String of every
 * member name and every value it skips, and a decoder per item: together close to half of what a
 * build from nothing allocated.
 *
 * It reads one shape, the one the cache writes: an array of objects without white space, member
 * names without escapes, the kept fields as strings and a whole number, the skipped ones strings,
 * whole numbers, true, false or null. At anything else (white space, a nested value such as a
 * playlist item's headers, a field twice, an item without an id, a file cut short) [items] answers
 * null and the build decodes the file with Model.json. So no file is read differently from how the
 * serializer reads it, and a file that is no item list is still the serializer's to refuse:
 * StreamingBuildTest holds the two together over generated, damaged and hand-made files.
 */
internal class PartItemReader(private val b: ByteArray, private val n: Int) {
    private var i = 0

    /** The string [string] read last, when it was asked to keep it. */
    private var text = ""

    /** The number [number] read last. */
    private var value = 0L

    fun items(): ArrayList<PartItem>? {
        if (n < 2 || b[0] != OPEN_LIST) return null
        val out = ArrayList<PartItem>()
        if (b[1] == CLOSE_LIST) return if (n == 2) out else null
        i = 1
        while (true) {
            out += item() ?: return null
            if (i >= n) return null
            val c = b[i++]
            if (c == COMMA) continue
            return if (c == CLOSE_LIST && i == n) out else null
        }
    }

    private fun item(): PartItem? {
        if (i >= n || b[i] != OPEN) return null
        i++
        var id: String? = null
        var name = ""
        var poster = ""
        var year = ""
        var rating = ""
        var added = 0L
        var seen = 0
        while (true) {
            // A member name holds no escape, so its bytes are its text. An empty object stops
            // here too: it has no id.
            if (i >= n || b[i] != QUOTE) return null
            val start = i + 1
            var end = start
            while (end < n && b[end] != QUOTE) {
                if (b[end] == BACKSLASH) return null
                end++
            }
            if (end + 1 >= n || b[end + 1] != COLON) return null
            i = end + 2
            val field = field(start, end - start)
            if (field < 0) {
                if (!skip()) return null
            } else {
                if (seen and (1 shl field) != 0) return null
                seen = seen or (1 shl field)
                if (field == ADDED) {
                    if (!number()) return null
                    added = value
                } else {
                    if (!string(keep = true)) return null
                    when (field) {
                        ID -> id = text
                        NAME -> name = text
                        POSTER -> poster = text
                        YEAR -> year = text
                        else -> rating = text
                    }
                }
            }
            if (i >= n) return null
            val c = b[i++]
            if (c == COMMA) continue
            if (c != CLOSE) return null
            return PartItem(id ?: return null, name, poster, year, rating, added)
        }
    }

    /** Which kept field the member name at [start] is, -1 for any other. */
    private fun field(start: Int, length: Int): Int {
        for (f in FIELDS.indices) {
            val name = FIELDS[f]
            if (name.size != length) continue
            var k = 0
            while (k < length && b[start + k] == name[k]) k++
            if (k == length) return f
        }
        return -1
    }

    /**
     * Reads the string that starts at i, into [text] when it is kept. A string with an escape is
     * handed to the serializer, kept or not: it reads the escape, or refuses one that is none.
     */
    private fun string(keep: Boolean): Boolean {
        if (i >= n || b[i] != QUOTE) return false
        val start = i + 1
        var end = start
        var ascii = true
        var escaped = false
        while (true) {
            if (end >= n) return false
            val c = b[end]
            if (c == QUOTE) break
            if (c == BACKSLASH) {
                escaped = true
                end++
            } else if (c < 0) {
                ascii = false
            }
            end++
        }
        i = end + 1
        if (escaped) {
            val read = try {
                Model.json.decodeFromString(String.serializer(), String(b, start - 1, end + 2 - start, Charsets.UTF_8))
            } catch (e: Exception) {
                return false
            }
            if (keep) text = read
        } else if (keep) {
            text = if (end == start) "" else String(b, start, end - start, if (ascii) Charsets.ISO_8859_1 else Charsets.UTF_8)
        }
        return true
    }

    /**
     * Reads the whole number at i into [value], as Long.toString writes one: digits behind an
     * optional minus, no leading zero, 18 digits at most so it cannot overflow.
     */
    private fun number(): Boolean {
        var at = i
        val negative = at < n && b[at] == MINUS
        if (negative) at++
        val first = at
        var v = 0L
        while (at < n && b[at] >= ZERO && b[at] <= NINE && at - first < 19) {
            v = v * 10 + (b[at] - ZERO)
            at++
        }
        val digits = at - first
        if (digits == 0 || digits > 18 || (digits > 1 && b[first] == ZERO) || (negative && v == 0L)) return false
        value = if (negative) -v else v
        i = at
        return true
    }

    /** Skips the value of a field no copy is made from. */
    private fun skip(): Boolean {
        if (i >= n) return false
        return when (b[i]) {
            QUOTE -> string(keep = false)
            TRUE[0] -> word(TRUE)
            FALSE[0] -> word(FALSE)
            NULL[0] -> word(NULL)
            else -> number()
        }
    }

    private fun word(word: ByteArray): Boolean {
        if (i + word.size > n) return false
        for (k in word.indices) if (b[i + k] != word[k]) return false
        i += word.size
        return true
    }

    private companion object {
        const val OPEN_LIST: Byte = 0x5b
        const val CLOSE_LIST: Byte = 0x5d
        const val OPEN: Byte = 0x7b
        const val CLOSE: Byte = 0x7d
        const val QUOTE: Byte = 0x22
        const val BACKSLASH: Byte = 0x5c
        const val COLON: Byte = 0x3a
        const val COMMA: Byte = 0x2c
        const val MINUS: Byte = 0x2d
        const val ZERO: Byte = 0x30
        const val NINE: Byte = 0x39

        /** PartItem's fields under the names the cache writes, each at its number below. */
        val FIELDS = listOf("id", "name", "poster", "year", "rating", "added").map { it.toByteArray(Charsets.US_ASCII) }
        const val ID = 0
        const val NAME = 1
        const val POSTER = 2
        const val YEAR = 3
        const val ADDED = 5

        val TRUE = "true".toByteArray(Charsets.US_ASCII)
        val FALSE = "false".toByteArray(Charsets.US_ASCII)
        val NULL = "null".toByteArray(Charsets.US_ASCII)
    }
}

/**
 * Builds the Streaming index from the cache on disk. One build at a time: StreamingIndex.refresh()
 * holds the mutex that guarantees it. The builder keeps nothing between builds: a merge that did not
 * finish (cancelled, out of memory, a storage error, the app killed) leaves parts on disk that differ
 * from the generation's, so the next build, in this process or after a restart, merges again.
 */
class StreamingBuilder(
    private val store: Store,
    private val cache: Cache,
    private val cleared: StateFlow<Int>,                 // catalog.cleared
    /** Suspends while the idle gate is closed (4.6); called between groups. Tests pass {}. */
    private val gate: suspend () -> Unit = {},
    /** Copies files a service's merge holds open at once. Tests lower it to merge through run files. */
    private val cursorMax: Int = CURSOR_MAX,
    /** The clock a build takes its year from. Tests move it into another year. */
    private val clock: () -> Long = System::currentTimeMillis,
) {
    /**
     * Steps 1 and 2 below: builds the copies of the categories that changed and, when step 2 is
     * due, merges and swaps in a new generation (renames, writes current.txt, deletes old
     * generations). Does not load the summary into memory or touch any status:
     * StreamingIndex.refresh() does that after it returns. Catches OutOfMemoryError as 4.7 says
     * and reports it.
     *
     * `titles` in the report counts the titles of the generation this build swapped in, 0 when it
     * merged nothing. A build abandoned because Clear cache or Reset wiped the cache under it
     * returns `merged = false` and leaves no new generation. A storage failure (disk full, a
     * folder that cannot be written) removes the files and folders the build had not finished and
     * throws the IOException, so the caller can report "storage"; cancellation does the same with
     * its own exception.
     */
    suspend fun build(): BuildReport = withContext(buildThread) {
        val run = Run(cleared.value)
        try {
            run.go()
        } catch (e: OutOfMemoryError) {
            run.cleanUp()
            run.report(merged = false, titles = 0, outOfMemory = true)
        } catch (e: Abandoned) {
            run.cleanUp()
            run.report(merged = false, titles = 0)
        } catch (e: IOException) {
            run.cleanUp()
            if (run.clearedMoved()) run.report(merged = false, titles = 0) else throw e
        } catch (e: Throwable) {
            run.cleanUp()
            throw e
        }
    }

    /** Clear cache or Reset moved `cleared` during the build: stop, leave nothing new behind. */
    private class Abandoned : Exception() {
        override fun fillInStackTrace(): Throwable = this
    }

    /** A source's part as the merge reads it. */
    private class SourcePart(val sourceId: String, val dir: File, val stamp: PartStamp)

    /**
     * One matched group of a source in build order, with the kind of the list it came from and
     * its items file's length and time (-1 without one).
     */
    private class Planned(val kind: String, val group: Group, val match: ServiceMatch, val size: Long, val time: Long)

    /** What step 1 found for a source before building: its matched groups in build order and the fingerprint. */
    private class Plan(val meta: Meta, val groups: List<Planned>, val fp: Long)

    /**
     * A copies file that does not hold the copies its stamp counts. Its length was the stamp's, so
     * its bytes are not the ones written.
     */
    private class DamagedCopies(val file: File) : IOException("a copies file does not read back")

    /** A copies file (or a run file of several) the merge of a service reads, with what its copies share. */
    private class CopiesFile(val file: File, val count: Int, val source: Int, val ordinal: Int, val kind: String, val run: Boolean = false)

    private inner class Run(private val clearedAtStart: Int) {
        var built = 0
        var deleted = 0
        var categories = 0

        /** Files and folders this run wrote that nothing vouches for yet. */
        private val temporary = ArrayList<File>()

        /**
         * The year the title rules count as now: a title's year is read up to two years past it,
         * so it is part of every copies key, and a stamp of another year hands no copies on
         * ([part]): a new year makes them all again.
         */
        private val year = TitleRules.utcYear(clock())

        /**
         * The items file being read: one buffer for every category of the build, as long as the
         * longest of them, where each read made an array of its own.
         */
        private var items = ByteArray(0)

        fun clearedMoved(): Boolean = cleared.value != clearedAtStart

        fun report(merged: Boolean, titles: Int, outOfMemory: Boolean = false): BuildReport =
            BuildReport(built, deleted, merged, titles, outOfMemory, categories)

        private fun checkCleared() {
            if (clearedMoved()) throw Abandoned()
        }

        /** Deletes what this run left unfinished. Never throws: it runs on the way out of a failure. */
        fun cleanUp() {
            for (f in temporary) {
                try {
                    cache.underReadLock { f.deleteRecursively() }
                } catch (e: Exception) {
                    // Left for the next build: a part's next stamp removes the files it does not
                    // name, and a merge clears its temporary folder before use.
                }
            }
            temporary.clear()
        }

        suspend fun go(): BuildReport {
            val parts = ArrayList<SourcePart>()
            for (source in store.sources()) {
                checkCleared()
                part(source.id)?.let(parts::add)
            }
            // The merge reads no items file.
            items = ByteArray(0)
            checkCleared()
            val onDisk = StreamingFiles.loadCurrent(cache)
            // Due when the parts on disk (in store order, each with its hash) are not the ones the
            // generation was merged from, or when no usable generation is on disk. A part that
            // came back from a sync with the copies it had keeps its hash and merges nothing; a
            // merge the app was killed in is made up whatever the clock says.
            val merged = parts.map { MergedPart(it.sourceId, it.stamp.hash) }
            if (onDisk != null && onDisk.second.parts == merged) return report(merged = false, titles = 0)
            val titles = merge(parts, onDisk?.first ?: 0)
            return report(merged = true, titles = titles)
        }

        // ---- step 1: one source's part -----------------------------------------------------------

        /** The source's part, brought up to its cache; null when the source has no catalog. */
        private suspend fun part(sourceId: String): SourcePart? {
            val dir = StreamingFiles.partDir(cache, sourceId)
            var meta = cache.meta(sourceId)
            if (meta == null) {
                val had = cache.underReadLock {
                    StreamingFiles.partTmp(cache, sourceId).deleteRecursively()
                    dir.exists().also { if (it) dir.deleteRecursively() }
                }
                if (had) deleted++
                return null
            }
            // A sync that commits while the part is built can move group indexes: build once more
            // from the new catalog, and keep the old part when even that one is overtaken.
            for (attempt in 0..1) {
                val plan = plan(sourceId, meta!!)
                // Copies made under other rules are not these rules' copies: none is kept.
                val old = StreamingFiles.readStamp(dir)?.takeIf { it.rules == StreamingFiles.RULES }
                // A part with a copies file that is not the one its stamp describes (emptied or cut
                // short by a power cut) is never merged, nor kept as a fallback: it would drop
                // titles under a hash that says they are there. Its other files are still good.
                val whole = if (old != null && intact(dir, old)) SourcePart(sourceId, dir, old) else null
                if (whole != null && old!!.fp == plan.fp) return whole
                val fresh = ArrayList<File>()
                // Nor are copies made in another year, and their items files' sizes and times,
                // which a new year leaves as they were, do not tell them: every category is read
                // again. Until that is done the old part is still the source's titles.
                val stamp = buildPart(sourceId, plan, dir, old?.takeIf { it.year == year }, fresh) ?: return whole
                val now = cache.meta(sourceId)
                if (now == null || now.syncedAt != plan.meta.syncedAt) {
                    discard(fresh)
                    meta = now ?: return whole
                    continue
                }
                checkCleared()
                commit(sourceId, dir, stamp)
                temporary.removeAll(fresh.toSet())
                built++
                return SourcePart(sourceId, dir, stamp)
            }
            return StreamingFiles.readStamp(dir)?.takeIf { it.rules == StreamingFiles.RULES && intact(dir, it) }?.let { SourcePart(sourceId, dir, it) }
        }

        /** Whether every copies file of a part has the length its stamp gives. */
        private fun intact(dir: File, stamp: PartStamp): Boolean = cache.underReadLock {
            stamp.groups.all { it.len == 0L || StreamingFiles.partFile(dir, it.key).length() == it.len }
        }

        /** Removes the copies files of an attempt whose stamp will not be written. */
        private fun discard(fresh: List<File>) {
            cache.underReadLock { fresh.forEach { it.delete() } }
            temporary.removeAll(fresh.toSet())
        }

        /**
         * Puts a part's new stamp in the place of the old one, then removes the files it does not
         * name: the copies of categories that changed or went, and what an interrupted build left.
         * The copies files were synced as they closed; the stamp vouches for them, so it goes to
         * disk after them.
         */
        private fun commit(sourceId: String, dir: File, stamp: PartStamp) {
            val bytes = Model.json.encodeToString(PartStamp.serializer(), stamp).toByteArray(Charsets.UTF_8)
            cache.underReadLock {
                val next = File(dir, StreamingFiles.STAMP_TMP)
                val target = File(dir, StreamingFiles.STAMP)
                StreamingFiles.writeSynced(next, bytes)
                // Android replaces the target on rename; the JVM on Windows needs it gone first.
                if (!next.renameTo(target) && !(target.delete() && next.renameTo(target))) {
                    throw IOException("a part's stamp could not be replaced")
                }
                StreamingFiles.syncDir(dir)
                val named = stamp.groups.filter { it.len > 0 }.mapTo(HashSet()) { StreamingFiles.partFile(dir, it.key).name }
                dir.listFiles()?.forEach { if (it.name != StreamingFiles.STAMP && it.name !in named) it.deleteRecursively() }
                StreamingFiles.partTmp(cache, sourceId).deleteRecursively()
            }
        }

        /** The source's matched groups in build order (service, then kind, then index) and their fingerprint. */
        private fun plan(sourceId: String, meta: Meta): Plan {
            val fnv = Fnv64()
                .field(STREAMING_INDEX_VERSION)
                .field(StreamingFiles.RULES)
                .field(year)
                .field(meta.syncedAt)
                .field(meta.lazy)
                .field(meta.wholeIndexed?.joinToString(","))
                .field(meta.matchedIndexed)
            val planned = ArrayList<Planned>()
            for (kind in KINDS) {
                // A missing groups file (a Stalker sync between its two commits) gives no groups.
                val groups = cache.groups(sourceId, kind) ?: emptyList()
                fnv.field(kind)
                for (m in StreamingGroups.matched(groups, kind)) {
                    val g = m.group
                    val file = cache.file(sourceId, "$kind-g-${g.index}.json")
                    // The file's size and time catch a group fetched again with the same count.
                    // Both read 0 for a file that is not there, and an items file is never empty,
                    // so the two answer whether it exists as well.
                    var size = -1L
                    var time = -1L
                    cache.underReadLock {
                        val length = file.length()
                        if (length > 0) {
                            size = length
                            time = file.lastModified()
                        }
                    }
                    fnv.field(g.id).field(g.index).field(g.raw ?: g.name).field(g.name).field(g.is4k).field(g.count)
                        .field(size >= 0).field(size).field(time).field(g.wholeEmpty)
                    planned += Planned(kind, g, m.match, size, time)
                }
            }
            // Stable: equal services keep kind order, then index order.
            planned.sortBy { it.match.service.ordinal }
            return Plan(meta, planned, fnv.value)
        }

        /**
         * Brings the part in `dir` up to the plan: makes the copies files it lacks and returns the
         * new stamp (not yet written), or null when the source's folder is gone (a deleted source:
         * the build never recreates its folder). `fresh` takes the files it wrote.
         */
        private suspend fun buildPart(sourceId: String, plan: Plan, dir: File, old: PartStamp?, fresh: MutableList<File>): PartStamp? {
            // mkdir, never mkdirs: a deleted source's folder must stay deleted.
            val made = cache.underReadLock { dir.isDirectory || dir.mkdir() }
            if (!made) {
                if (!cache.dir(sourceId).isDirectory) return null
                throw IOException("a part folder could not be made")
            }
            try {
                return writePart(sourceId, plan, dir, old, fresh)
            } catch (e: IOException) {
                if (!cache.dir(sourceId).isDirectory || store.source(sourceId) == null) {
                    discard(fresh)
                    return null
                }
                throw e
            }
        }

        private suspend fun writePart(sourceId: String, plan: Plan, dir: File, old: PartStamp?, fresh: MutableList<File>): PartStamp {
            // What the old stamp vouches for and the disk still holds, by copies key, and every
            // category as the old stamp saw it.
            val have = HashMap<Long, PartGroup>()
            val before = HashMap<String, PartGroup>()
            if (old != null) {
                cache.underReadLock {
                    for (g in old.groups) {
                        before[g.k + GROUP_SEPARATOR + g.id] = g
                        if (g.key != 0L && (g.len == 0L || StreamingFiles.partFile(dir, g.key).length() == g.len)) have[g.key] = g
                    }
                }
            }
            val groups = ArrayList<PartGroup>(plan.groups.size)
            for (p in plan.groups) {
                currentCoroutineContext().ensureActive()
                gate()
                currentCoroutineContext().ensureActive()
                val g = p.group
                // An items file with the size and time it had when its copies were made, under the
                // names it had, is not read again.
                val was = before[p.kind + GROUP_SEPARATOR + g.id]
                var key = if (was != null && p.size >= 0 && was.size == p.size && was.time == p.time && was.n == g.name && was.raw == g.raw) was.key else 0L
                var read = -1
                if (p.size >= 0 && have[key] == null) {
                    read = readItems(sourceId, p)
                    key = if (read >= 0) copiesKey(p, read) else 0L
                }
                val made = have[key]
                var decoded = false
                var count = 0
                var length = 0L
                if (made != null) {
                    // The copies of these very items are on disk: nothing to make.
                    decoded = made.st == StreamingFiles.ITEMS
                    count = made.c
                    length = made.len
                } else if (read >= 0) {
                    val copies = copiesOf(sourceId, p, read)
                    if (copies != null) {
                        decoded = true
                        count = copies.size
                        if (count > 0) length = writeCopies(StreamingFiles.partFile(dir, key), copies, fresh)
                        categories++
                    }
                }
                val state = when {
                    decoded -> StreamingFiles.ITEMS
                    g.wholeEmpty == true -> StreamingFiles.EMPTY
                    else -> StreamingFiles.UNKNOWN
                }
                val row = PartGroup(
                    p.kind, g.id, g.index, g.name, g.raw, p.match.service.id, p.match.facets.bits, p.match.lang, state, count,
                    key, length, p.size, p.time,
                )
                groups += row
                // A category the provider lists twice under one id shares its file with itself.
                if (key != 0L) have[key] = row
            }
            // What a merge reads of a group, and through `key` the copies it will read. The
            // fingerprint, the items files' stats, syncedAt and builtAt stay out, so a part that
            // came back the same after a sync hashes as it did.
            val hash = Fnv64()
            for (g in groups) {
                hash.field(g.k).field(g.id).field(g.gi).field(g.n).field(g.raw).field(g.s).field(g.f).field(g.l).field(g.st).field(g.c).field(g.key)
            }
            return PartStamp(STREAMING_INDEX_VERSION, StreamingFiles.RULES, plan.meta.syncedAt, plan.fp, nowSec(), groups, hash.value, year)
        }

        /**
         * Reads a category's items file as it is now into [items] and answers its length, or -1
         * when it is gone (a sync took it since the plan).
         */
        private fun readItems(sourceId: String, p: Planned): Int = cache.underReadLock {
            try {
                FileInputStream(cache.file(sourceId, "${p.kind}-g-${p.group.index}.json")).use { input ->
                    // Room for the length the plan saw and one byte more, so the end of a file
                    // that did not grow is seen without growing the buffer.
                    if (items.size <= p.size) items = ByteArray((p.size + 1).coerceAtMost(Int.MAX_VALUE - 8L).toInt())
                    var length = 0
                    while (true) {
                        if (length == items.size) items = items.copyOf(items.size * 2)
                        val more = input.read(items, length, items.size - length)
                        if (more < 0) break
                        length += more
                    }
                    length
                }
            } catch (e: IOException) {
                -1
            }
        }

        /**
         * The name of a category's copies: everything [copiesOf] reads. The items' bytes (the
         * first `length` of [items]), the
         * names the category's language is read from, the kind and the rules. The category's id
         * keeps two categories' files apart; its place and its service are the stamp's, not the
         * file's, so a category that moves keeps its copies.
         */
        private fun copiesKey(p: Planned, length: Int): Long {
            val key = Fnv64()
                .field(STREAMING_INDEX_VERSION).field(StreamingFiles.RULES).field(year)
                .field(p.kind).field(p.group.id).field(p.group.raw).field(p.group.name)
                .bytes(items, length).value
            // 0 stands for a category without an items file.
            return if (key == 0L) 1L else key
        }

        /**
         * The copies of one category from its items file's bytes, the first `length` of [items],
         * sorted by base; null when the bytes are no item list, which the cache reads as a
         * category not fetched.
         */
        private fun copiesOf(sourceId: String, p: Planned, length: Int): ArrayList<PartCopy>? {
            // A file in the shape the cache writes is read in place; any other is the serializer's.
            val list = PartItemReader(items, length).items() ?: try {
                Model.json.decodeFromString(ITEMS, String(items, 0, length, Charsets.UTF_8))
            } catch (e: Exception) {
                return null
            }
            // The category half of the language verdict is read once per group (index.rs:733).
            val category = ServiceLanguage.categoryVerdict(ServiceDetect.input(p.group.raw, p.group.name))
            val copies = ArrayList<PartCopy>(list.size)
            list.forEachIndexed { o, item -> copyOf(sourceId, p.kind, item, o, category)?.let(copies::add) }
            copies.sortWith(COPY_ORDER_IN_FILE)
            return copies
        }

        /**
         * One item as a copy, or null for a heading row, an item without an id, or one whose id is
         * too long to index (TitleBounds). Every string is cut here, once, so the copies file, the
         * merge's blocks and keys.bin all see the same values.
         */
        private fun copyOf(sourceId: String, kind: String, item: PartItem, o: Int, category: Int): PartCopy? {
            if (item.id.isEmpty() || !TitleBounds.idFits(item.id) || isHeading(item.name)) return null
            // The rules read the whole name, so its year and origin tag count wherever they sit.
            val name = TitleRules.name(item.name)
            // keyInput reads the ref only when the name has no key, so most titles build no ref.
            val ref = if (name.key.isEmpty()) ref(sourceId, kind, item.id) else ""
            val key = TitleMerge.keyInput(name, ref, item.year)
            val ne = ServiceLanguage.combine(ServiceLanguage.titleVerdict(item.name), category)
            return PartCopy(
                wellFormed(TitleBounds.key(key.base)), wellFormed(TitleBounds.name(name.display)), key.year, key.tag, key.pyear, o,
                wellFormed(item.id), wellFormed(TitleBounds.poster(item.poster)), item.added, wellFormed(TitleBounds.rating(item.rating)), ne,
            )
        }

        /**
         * isSeparatorName, asked only of a name that holds one of the marks a heading row is drawn
         * with: nearly no title does, and the pattern costs a matcher each time it is asked.
         */
        private fun isHeading(name: String): Boolean {
            for (c in name) if (c == '#' || c == '=' || c == '*' || c == '~' || c == '_') return isSeparatorName(name)
            return false
        }

        /** Writes one category's sorted copies (synced) and returns the file's length. */
        private fun writeCopies(file: File, copies: List<PartCopy>, fresh: MutableList<File>): Long {
            fresh += file
            temporary += file
            val out = LockedOutput(file)
            DataOutputStream(BufferedOutputStream(out, BUFFER)).use { data -> for (c in copies) c.write(data) }
            return out.written
        }

        // ---- step 2: the merge -------------------------------------------------------------------

        /** Merges every part into a new generation and swaps it in. Returns its title count. */
        private suspend fun merge(parts: List<SourcePart>, current: Int): Int {
            val root = StreamingFiles.root(cache)
            checkCleared()
            val n = cache.underReadLock {
                // mkdir, not mkdirs: the cache root always exists, and nothing else is recreated.
                if (!root.isDirectory && !root.mkdir()) throw IOException("the index folder could not be made")
                maxOf(current, existingGenerations(root).maxOrNull() ?: 0) + 1
            }
            val tmp = StreamingFiles.generationTmp(cache, n)
            temporary += tmp
            cache.underReadLock {
                tmp.deleteRecursively()
                if (!tmp.mkdir()) throw IOException("a generation folder could not be made")
            }
            val refs = Records()
            val keys = Records()
            val digests = ArrayList<ServiceDigest>()
            var titles = 0
            for (service in ServiceId.entries) {
                currentCoroutineContext().ensureActive()
                gate()
                currentCoroutineContext().ensureActive()
                checkCleared()
                val digest = ServiceMerge(service, parts, tmp, refs, keys).run() ?: continue
                digests += digest
                titles += digest.titles
            }
            refs.write(StreamingFiles.refsFile(tmp))
            keys.write(StreamingFiles.keysFile(tmp))
            val summary = IndexSummary(
                STREAMING_INDEX_VERSION, nowSec(), parts.map { it.sourceId }, digests,
                parts.map { MergedPart(it.sourceId, it.stamp.hash) },
            )
            cache.underReadLock {
                // Every other file of the generation was synced as it closed.
                StreamingFiles.writeSynced(StreamingFiles.summaryFile(tmp), Model.json.encodeToString(IndexSummary.serializer(), summary).toByteArray(Charsets.UTF_8))
                StreamingFiles.syncDir(tmp)
            }

            checkCleared()
            val gen = StreamingFiles.generation(cache, n)
            cache.underReadLock {
                if (gen.exists()) gen.deleteRecursively()
                if (!tmp.renameTo(gen)) throw IOException("a generation could not be moved into place")
                StreamingFiles.syncDir(root)
            }
            temporary.remove(tmp)
            checkCleared()
            cache.underReadLock {
                val next = File(root, StreamingFiles.CURRENT_TMP)
                val pointer = File(root, StreamingFiles.CURRENT)
                StreamingFiles.writeSynced(next, "g$n".toByteArray(Charsets.UTF_8))
                // Android replaces the target on rename; the JVM on Windows needs it gone first.
                if (!next.renameTo(pointer) && !(pointer.delete() && next.renameTo(pointer))) {
                    throw IOException("current.txt could not be replaced")
                }
                StreamingFiles.syncDir(root)
            }
            // Readers may still hold the previous generation; anything older goes.
            cache.underReadLock {
                root.listFiles()?.forEach { f ->
                    val m = generationNumber(f.name)
                    val stale = when {
                        m != null -> m < n - 1
                        f.name.startsWith("g") && f.name.endsWith(".tmp") -> true
                        else -> false
                    }
                    if (stale) f.deleteRecursively()
                }
            }
            return titles
        }

        /** The k-way merge of one service across every part; null when no part has a group for it. */
        private inner class ServiceMerge(
            private val service: ServiceId,
            private val parts: List<SourcePart>,
            private val generation: File,
            private val refs: Records,
            private val keys: Records,
        ) {
            private val groups = ArrayList<GroupRow>()

            /** The copies files of the service's groups, each with its group's ordinal in [groups]. */
            private val files = ArrayList<CopiesFile>()

            // Per title, in titles.jsonl order: what the order files sort by.
            private val offsets = IntList()
            private val kinds = ByteList()
            private val added = LongList()
            private val ratings = ByteList()
            private val facets = IntList()

            private val comboIndex = HashMap<String, Int>()
            private val combos = ArrayList<ComboCount>()

            /**
             * The combo of a title with one copy, by its group and its English verdict (two slots
             * per group), once that combo exists: most titles have one copy, and finding their
             * combo here builds no key.
             */
            private var single = arrayOfNulls<ComboAt>(0)
            private var pos = 0L

            /** The title line being written: one buffer for every title of the service. */
            private val line = TitleLineWriter()

            fun run(): ServiceDigest? {
                parts.forEachIndexed { s, part ->
                    for (g in part.stamp.groups) {
                        if (g.s != service.id) continue
                        if (g.c > 0) files += CopiesFile(StreamingFiles.partFile(part.dir, g.key), g.c, s, groups.size, g.k)
                        groups += GroupRow(s, g.k, g.id, g.gi, g.n, g.f, g.l, g.st)
                    }
                }
                if (groups.isEmpty()) return null
                single = arrayOfNulls(groups.size * 2)
                val dir = StreamingFiles.serviceDir(generation, service.id)
                cache.underReadLock { if (!dir.mkdir()) throw IOException("a service folder could not be made") }
                val cursors = ArrayList<Cursor>()
                val runs = ArrayList<File>()
                try {
                    // More files than may be open at once: the first cursorMax become one run
                    // file, in the same order, until few enough are left.
                    val most = maxOf(2, cursorMax)
                    var pending: List<CopiesFile> = files
                    while (pending.size > most) {
                        val run = File(generation, "run-${runs.size}.tmp")
                        runs += run
                        open(pending.subList(0, most), cursors)
                        val count = writeRun(cursors, run)
                        pending = pending.subList(most, pending.size) + CopiesFile(run, count, 0, 0, Kind.MOVIE, run = true)
                    }
                    open(pending, cursors)
                    BufferedOutputStream(LockedOutput(StreamingFiles.titlesFile(generation, service.id)), BUFFER).use { out ->
                        mergeCursors(cursors, out)
                    }
                } catch (e: DamagedCopies) {
                    // Its key names the items it was made from, so a sync that brings the same
                    // items back would keep it as it is. Gone, the part is no longer what its
                    // stamp says and the next build makes the category's copies again. This merge
                    // stops: a generation without the category's titles would hide that.
                    cache.underReadLock { e.file.delete() }
                    throw e
                } finally {
                    cursors.forEach { it.close() }
                    cache.underReadLock { runs.forEach { it.delete() } }
                }
                val orders = LinkedHashMap<String, Int>()
                val starts = LinkedHashMap<String, Int>()
                writeOrders(orders, starts)
                cache.underReadLock { StreamingFiles.syncDir(dir) }
                val digestCombos = combos.map { Combo(it.g, it.ge, it.k, it.n, it.rated, it.dated) }
                return ServiceDigest(service.id, groups, digestCombos, offsets.size, orders, starts)
            }

            /** Opens a cursor on each file that holds a copy. */
            private fun open(files: List<CopiesFile>, into: MutableList<Cursor>) {
                for (f in files) {
                    val cursor = try {
                        Cursor(f)
                    } catch (e: FileNotFoundException) {
                        continue    // its part went with its source's folder
                    }
                    if (cursor.head != null) into += cursor else cursor.close()
                }
            }

            /**
             * Merges the cursors into one run file in base order, each copy behind its source,
             * its group's ordinal and its kind; closes and empties them. Returns the copies written.
             * A run file is read back within this merge and deleted after it, so it is not synced.
             */
            private fun writeRun(cursors: MutableList<Cursor>, run: File): Int {
                var count = 0
                DataOutputStream(BufferedOutputStream(LockedOutput(run, sync = false), BUFFER)).use { out ->
                    val queue = PriorityQueue<Cursor>(maxOf(1, cursors.size), CURSOR_ORDER)
                    queue.addAll(cursors)
                    while (queue.isNotEmpty()) {
                        val c = queue.poll()
                        out.writeInt(c.source)
                        out.writeInt(c.ordinal)
                        out.writeBoolean(c.kind == Kind.SERIES)
                        c.head!!.write(out)
                        count++
                        c.advance()
                        if (c.head != null) queue.add(c) else c.close()
                    }
                }
                cursors.clear()
                return count
            }

            /**
             * Pulls blocks of equal base from every category in base order. Both kinds of one base
             * are taken together so the titles come out in (fkey, ryear, kind) order, the order
             * every rail breaks its ties in: a title's line number is then its tie rank.
             */
            private fun mergeCursors(cursors: List<Cursor>, out: OutputStream) {
                val queue = PriorityQueue<Cursor>(maxOf(1, cursors.size), CURSOR_ORDER)
                queue.addAll(cursors)
                val block = ArrayList<Entry>()
                while (queue.isNotEmpty()) {
                    val base = queue.peek().head!!.f
                    while (queue.isNotEmpty() && queue.peek().head!!.f == base) {
                        val c = queue.poll()
                        while (true) {
                            val h = c.head ?: break
                            if (h.f != base) break
                            block += Entry(c.source, h, c.ordinal, c.kind)
                            c.advance()
                        }
                        if (c.head != null) queue.add(c) else c.close()
                    }
                    writeBlock(block, out)
                    block.clear()
                }
            }

            private fun resolve(copies: List<Entry>): List<ResolvedKey> =
                TitleMerge.resolveBase(copies.map { KeyInput(it.copy.f, it.copy.t, it.copy.y, it.copy.py) })

            private fun writeBlock(block: List<Entry>, out: OutputStream) {
                // One copy is most blocks: it is its title, with nothing to group.
                if (block.size == 1) {
                    writeTitle(Title(block[0].kind, resolve(block)[0], arrayListOf(block[0])), out)
                    return
                }
                val titles = ArrayList<Title>(2)
                for (kind in KINDS) {
                    val copies = block.filter { it.kind == kind }
                    if (copies.isEmpty()) continue
                    val resolved = resolve(copies)
                    val byKey = LinkedHashMap<ResolvedKey, MutableList<Entry>>()
                    copies.forEachIndexed { i, e -> byKey.getOrPut(resolved[i]) { ArrayList(1) }.add(e) }
                    for ((key, members) in byKey) titles += Title(kind, key, members)
                }
                if (titles.size > 1) titles.sortWith(TITLE_ORDER)
                for (t in titles) writeTitle(t, out)
            }

            private fun writeTitle(t: Title, out: OutputStream) {
                val kind = t.kind
                for (e in t.copies) {
                    val g = groups[e.ordinal]
                    e.rank = TitleMerge.rank(g.l, FacetSet(g.f), e.source.toLong(), g.gi.toLong(), e.copy.o.toLong())
                    e.ref = ref(parts[e.source].sourceId, kind, e.copy.i)
                }
                if (t.copies.size > 1) t.copies.sortWith(COPY_ORDER)
                // The row keeps at most COPIES_MAX copies, every group's best first (TitleBounds.keep).
                // Everything below reads only what the row keeps: the combo, the facets, the refs.
                var copies = TitleBounds.keep(t.copies) { it.ordinal }
                val preferred = copies[0].copy
                val rating = TitleRules.rating(preferred.r)
                val name = TitleRules.shownName(preferred.n, t.key.fkey)

                // The caps of TitleBounds hold a line under TITLE_LINE_WRITE_MAX, and a test pins that
                // arithmetic. Should it ever be wrong, the worst-ranked copies go before a line may
                // outgrow the bound; a title whose best copy alone cannot fit is left out.
                // The line is a TitleRow of these copies (CopyRow each), as its serializer writes it.
                fun encode(kept: List<Entry>, combo: ComboAt) {
                    line.start(kind, t.key.fkey, t.key.ryear, name, combo.at)
                    for (e in kept) {
                        val c = e.copy
                        line.copy(e.ordinal, c.i, c.o, c.p, c.a, c.r, c.py, c.ne)
                    }
                    line.end()
                }
                var combo = comboOf(kind, copies)
                encode(copies, combo)
                while (!StreamingFiles.titleLineFits(line.size) && copies.size > 1) {
                    copies = copies.subList(0, copies.size - 1)
                    combo = comboOf(kind, copies)
                    encode(copies, combo)
                }
                if (!StreamingFiles.titleLineFits(line.size)) return
                countCombo(combo, kind, rating != null, preferred.a > 0)
                var facetBits = 0
                for (e in copies) facetBits = facetBits or groups[e.ordinal].f

                if (pos > Int.MAX_VALUE - line.size) throw IOException("a service's titles outgrew the offset range")
                val offset = pos.toInt()
                out.write(line.bytes, 0, line.size)
                pos += line.size

                if (offsets.size >= MAX_TITLES) throw IOException("a service holds more titles than an order can rank")
                offsets.add(offset)
                kinds.add(if (kind == Kind.MOVIE) MOVIE else SERIES)
                added.add(preferred.a)
                // 0 means no rating; a rating of r is round(r * 10) + 1 (1 to 101), so 0.0 stays below 0.1.
                ratings.add(if (rating == null) 0 else ((rating * 10).roundToInt().coerceIn(0, 100) + 1).toByte())
                facets.add(facetBits)

                // One record per (ref, service): a ref listed in two groups of the service is one title.
                var seen: HashSet<String>? = null
                for ((i, e) in copies.withIndex()) {
                    if (i > 0) {
                        val set = seen ?: HashSet<String>().also { s -> s.add(copies[0].ref); seen = s }
                        if (!set.add(e.ref)) continue
                    }
                    refs.add(StreamingFiles.refHash(e.ref), service.ordinal, offset)
                }
                // Every copy of a title shares its block's base, so one key record covers it.
                keys.add(StreamingFiles.keyHash(kind, preferred.f), service.ordinal, offset)
            }

            /**
             * The combo these copies count in: the one that exists, or the next index with what
             * makes it. Nothing is counted or made yet: a line that does not fit drops copies and
             * asks again, and a combo is made only for a title that is written.
             */
            private fun comboOf(kind: String, copies: List<Entry>): ComboAt {
                val slot = if (copies.size == 1) copies[0].ordinal * 2 + (if (copies[0].copy.ne) 1 else 0) else -1
                if (slot >= 0) single[slot]?.let { return it }
                // The sorted group ordinals of all the copies and of the English ones, and the combo's map key.
                val all = copies.map { it.ordinal }.distinct().sorted()
                val english = copies.filter { !it.copy.ne }.map { it.ordinal }.distinct().sorted()
                val key = buildString {
                    append(kind).append('|')
                    all.joinTo(this, ",")
                    append('|')
                    english.joinTo(this, ",")
                }
                val at = comboIndex[key] ?: return ComboAt(combos.size, key, all, english, slot)
                return ComboAt(at, null, all, english, slot).also { if (slot >= 0) single[slot] = it }
            }

            /** Counts a written title into its combo, made here at the index comboOf gave when it is new. */
            private fun countCombo(combo: ComboAt, kind: String, rated: Boolean, dated: Boolean) {
                if (combo.key != null) {
                    comboIndex[combo.key] = combos.size
                    combos += ComboCount(combo.g, combo.ge, kind)
                    if (combo.slot >= 0) single[combo.slot] = ComboAt(combo.at, null, combo.g, combo.ge, combo.slot)
                }
                val c = combos[combo.at]
                c.n++
                if (rated) c.rated++
                if (dated) c.dated++
            }

            /**
             * Writes every order of the service into orders.bin, one after another: `orders` takes
             * each one's entries and `starts` the entry it begins at. One file, so one sync, where
             * each order had a file and a sync of its own.
             */
            private fun writeOrders(orders: MutableMap<String, Int>, starts: MutableMap<String, Int>) {
                val n = offsets.size
                fun date(i: Int): Long = ((DATE_MAX - added[i].coerceIn(0L, DATE_MAX)) shl RANK_BITS) or i.toLong()
                fun rating(i: Int): Long = ((101 - ratings[i]).toLong() shl RANK_BITS) or i.toLong()

                // Which orders hold each title, one bit per order: every title, its kind, then a
                // bit per rail of RAILS, asked once per title rather than once per title and rail.
                val member = IntArray(n)
                for (i in 0 until n) {
                    val title = RailTitle(
                        if (kinds[i] == MOVIE) Kind.MOVIE else Kind.SERIES,
                        added[i],
                        if (ratings[i].toInt() == 0) null else (ratings[i] - 1) / 10.0,
                        FacetSet(facets[i]),
                    )
                    var bits = ALL_BIT or (if (kinds[i] == MOVIE) MOVIES_BIT else SERIES_BIT)
                    for (r in RAILS.indices) if (ServiceRows.inRail(RAILS[r], title)) bits = bits or (RAIL_BIT shl r)
                    member[i] = bits
                }

                // One array for every order's sort keys: an order holds at most every title.
                val sorted = LongArray(n)
                var position = 0
                DataOutputStream(BufferedOutputStream(LockedOutput(StreamingFiles.ordersFile(generation, service.id)), BUFFER)).use { out ->
                    fun write(id: String, always: Boolean, rated: Boolean, bit: Int) {
                        var m = 0
                        for (i in 0 until n) if (member[i] and bit != 0) sorted[m++] = if (rated) rating(i) else date(i)
                        if (m == 0 && !always) return
                        java.util.Arrays.sort(sorted, 0, m)
                        for (j in 0 until m) out.writeInt(offsets[(sorted[j] and RANK_MASK).toInt()])
                        orders[id] = m
                        starts[id] = position
                        position += m
                    }

                    write(StreamingFiles.ORDER_ALL, true, false, ALL_BIT)
                    write(StreamingFiles.ORDER_ALL_MOVIES, true, false, MOVIES_BIT)
                    write(StreamingFiles.ORDER_ALL_SERIES, true, false, SERIES_BIT)
                    for (r in RAILS.indices) {
                        val spec = RAILS[r]
                        // The four rails every service has are always written; a facet's only with a member.
                        write(spec.id, spec.facet == null, spec.sort == RowSort.RATING, RAIL_BIT shl r)
                    }
                }
            }
        }

        // ---- files -------------------------------------------------------------------------------

        /**
         * A file written through the cache's read lock one buffer at a time, so Clear cache never
         * lands in the middle of a write and never waits for a whole file (4.1). Closing syncs it to
         * disk first, unless told not to: nothing that names the file is written before its bytes
         * are there. `written` counts the bytes.
         */
        private inner class LockedOutput(file: File, private val sync: Boolean = true) : OutputStream() {
            private val out: FileOutputStream = cache.underReadLock { FileOutputStream(file) }
            private var closed = false
            var written = 0L
                private set

            override fun write(b: Int): Unit = cache.underReadLock {
                out.write(b)
                written++
            }

            override fun write(b: ByteArray, off: Int, len: Int): Unit = cache.underReadLock {
                out.write(b, off, len)
                written += len
            }

            override fun flush() = cache.underReadLock { out.flush() }

            override fun close() {
                if (closed) return
                closed = true
                cache.underReadLock {
                    try {
                        out.flush()
                        if (sync) out.fd.sync()
                    } finally {
                        out.close()
                    }
                }
            }
        }

        /** refs.bin or keys.bin records, kept as two parallel arrays and sorted once at the end. */
        private inner class Records {
            private val hashes = LongList()
            /** service ordinal in the high half, title offset in the low half: sorts by service, then offset. */
            private val places = LongList()

            fun add(hash: Long, service: Int, offset: Int) {
                hashes.add(hash)
                places.add((service.toLong() shl 32) or (offset.toLong() and 0xffffffffL))
            }

            fun write(file: File) {
                sortPairs(hashes.array, places.array, hashes.size)
                DataOutputStream(BufferedOutputStream(LockedOutput(file), BUFFER)).use { out ->
                    for (i in 0 until hashes.size) {
                        out.writeLong(hashes[i])
                        out.writeByte((places[i] ushr 32).toInt())
                        out.writeInt(places[i].toInt())
                    }
                }
            }
        }
    }

    /**
     * Reads a copies file, or a run file of several, one copy ahead. `source`, `ordinal` and
     * `kind` are the head's: a copies file's are its category's, a run file names them per copy.
     * Opening throws FileNotFoundException when the file is gone, and opening or advancing
     * DamagedCopies when the file does not hold the copies it should.
     */
    private class Cursor(of: CopiesFile) {
        private val file = of.file
        private val input = DataInputStream(BufferedInputStream(FileInputStream(of.file), CURSOR_BUFFER))
        private val run = of.run
        private var left = of.count
        var source = of.source
            private set
        var ordinal = of.ordinal
            private set
        var kind = of.kind
            private set
        var head: PartCopy? = null
            private set
        private var open = true

        init {
            advance()
        }

        fun advance() {
            head = null
            if (!open) return
            if (left <= 0) {
                close()
                return
            }
            left--
            try {
                if (run) {
                    source = input.readInt()
                    ordinal = input.readInt()
                    kind = if (input.readBoolean()) Kind.SERIES else Kind.MOVIE
                }
                head = PartCopy.read(input)
            } catch (e: IOException) {
                // The stamp's length let the file through, so it ends before its count or holds
                // what is no copy only when its bytes are not the ones written.
                close()
                throw DamagedCopies(file)
            }
        }

        fun close() {
            if (!open) return
            open = false
            try {
                input.close()
            } catch (e: IOException) {
                // Nothing was written through it.
            }
        }
    }

    /** One copy in a merge block: its source, its group's ordinal in the service, its kind, and once ranked its rank and ref. */
    private class Entry(val source: Int, val copy: PartCopy, val ordinal: Int, val kind: String) {
        var rank = 0L
        var ref = ""
    }

    private class Title(val kind: String, val key: ResolvedKey, val copies: MutableList<Entry>)

    private class ComboCount(val g: List<Int>, val ge: List<Int>, val k: String) {
        var n = 0
        var rated = 0
        var dated = 0
    }

    /**
     * Where a title's copies count: the combo's index, and for a combo not made yet its map key
     * (null once it exists), with the group ordinals it will hold. `slot` is the title's place in
     * ServiceMerge.single, -1 for a title of several copies.
     */
    private class ComboAt(val at: Int, val key: String?, val g: List<Int>, val ge: List<Int>, val slot: Int)

    private companion object {
        val KINDS = listOf(Kind.MOVIE, Kind.SERIES)
        const val MOVIE: Byte = 0
        const val SERIES: Byte = 1
        const val BUFFER = 64 * 1024

        /** What a cursor reads ahead of one copies file. */
        const val CURSOR_BUFFER = 4 * 1024

        /**
         * Copies files one service's merge holds open at once: 1 MB of buffers, and well inside
         * the 1,024 files a process may have open on Fire OS 6. A real account names a service in
         * some forty categories.
         */
        const val CURSOR_MAX = 256

        /** Between a kind and a group id in a map key: neither holds it. */
        const val GROUP_SEPARATOR = '\u0000'

        val ITEMS = ListSerializer(PartItem.serializer())

        /** Order keys: the sort value above RANK_BITS bits of title index, so ties fall to the title's line. */
        const val RANK_BITS = 27
        const val RANK_MASK = (1L shl RANK_BITS) - 1
        const val MAX_TITLES = 1 shl RANK_BITS
        const val DATE_MAX = (1L shl 36) - 1

        /**
         * The rails with orders of their own (contract B 4.2), in the order they are written: the
         * four that every service has, then one per facet, written when it has a member.
         */
        val RAILS = listOf(
            RailSpec(ServiceRows.NEW, null, null, RowSort.ADDED),
            RailSpec(ServiceRows.TOP, null, null, RowSort.RATING),
            RailSpec(ServiceRows.NEW_MOVIES, Kind.MOVIE, null, RowSort.ADDED),
            RailSpec(ServiceRows.NEW_SERIES, Kind.SERIES, null, RowSort.ADDED),
        ) + ServiceRows.ROW_FACETS.map { RailSpec(ServiceRows.FACET_PREFIX + it.id, null, it, RowSort.ADDED) }

        /** A title's bits in writeOrders: every title, its kind, and from RAIL_BIT up one per rail of RAILS. */
        const val ALL_BIT = 1
        const val MOVIES_BIT = 2
        const val SERIES_BIT = 4
        const val RAIL_BIT = 8

        val COPY_ORDER_IN_FILE: Comparator<PartCopy> = Comparator { a, b -> a.f.compareTo(b.f) }

        /** Cursors by base, then movie before series, so both kinds of one base leave the queue together. */
        val CURSOR_ORDER: Comparator<Cursor> = Comparator { a, b ->
            val f = a.head!!.f.compareTo(b.head!!.f)
            if (f != 0) f else a.kind.compareTo(b.kind)
        }

        /** The rails' tie order (query.rs:745-760): fkey, then ryear, then kind. */
        val TITLE_ORDER: Comparator<Title> = Comparator { a, b ->
            val f = a.key.fkey.compareTo(b.key.fkey)
            when {
                f != 0 -> f
                a.key.ryear != b.key.ryear -> a.key.ryear.compareTo(b.key.ryear)
                else -> a.kind.compareTo(b.kind)
            }
        }

        /** The preferred copy first: the lowest (rank, ref). */
        val COPY_ORDER: Comparator<Entry> = Comparator { a, b ->
            if (a.rank != b.rank) a.rank.compareTo(b.rank) else a.ref.compareTo(b.ref)
        }

        /**
         * `s` as it comes back from UTF-8: a surrogate without its pair becomes '?'. A copy's
         * strings reach the title line and the hashes through UTF-8, and the merge sorts and
         * groups copies by them before that, so they are made what they will be here, once.
         */
        fun wellFormed(s: String): String {
            var i = 0
            while (i < s.length && !Character.isSurrogate(s[i])) i++
            if (i == s.length) return s
            val out = StringBuilder(s.length).append(s, 0, i)
            while (i < s.length) {
                val c = s[i]
                if (Character.isHighSurrogate(c) && i + 1 < s.length && Character.isLowSurrogate(s[i + 1])) {
                    out.append(c).append(s[i + 1])
                    i += 2
                } else {
                    out.append(if (Character.isSurrogate(c)) '?' else c)
                    i++
                }
            }
            return out.toString()
        }

        fun generationNumber(name: String): Int? =
            if (name.length > 1 && name[0] == 'g' && name.substring(1).all { it in '0'..'9' }) name.substring(1).toIntOrNull() else null

        fun existingGenerations(root: File): List<Int> =
            root.list()?.mapNotNull { generationNumber(it.removeSuffix(".tmp")) } ?: emptyList()

        /** Heapsort of two parallel arrays by (a, b), signed: no boxing and no recursion, whatever the size. */
        fun sortPairs(a: LongArray, b: LongArray, n: Int) {
            fun less(i: Int, j: Int) = a[i] < a[j] || (a[i] == a[j] && b[i] < b[j])
            fun swap(i: Int, j: Int) {
                val x = a[i]; a[i] = a[j]; a[j] = x
                val y = b[i]; b[i] = b[j]; b[j] = y
            }
            fun sift(start: Int, end: Int) {
                var root = start
                while (true) {
                    var child = 2 * root + 1
                    if (child >= end) return
                    if (child + 1 < end && less(child, child + 1)) child++
                    if (!less(root, child)) return
                    swap(root, child)
                    root = child
                }
            }
            for (i in n / 2 - 1 downTo 0) sift(i, n)
            for (end in n - 1 downTo 1) {
                swap(0, end)
                sift(0, end)
            }
        }
    }
}

/**
 * How long a titles.jsonl line can get (the format is in StreamingFiles.kt). The reader gives up
 * on a line after StreamingFiles.TITLE_LINE_MAX (64 KB) and the generation is then marked damaged
 * and rebuilt, so a line the build writes must never come near it, whatever the cache holds: one
 * item with a name of 100,000 characters, or hundreds of same-named items in one service.
 *
 * Two things grow a line, and each has a cap here. Sizes are UTF-8 bytes after JSON escaping,
 * counted with the most a character can take (6 bytes for an escaped control character), so the
 * bound holds for any text.
 *
 * - The strings of a copy. A display name or a merge key over 512 bytes is cut at a character
 *   boundary (a real title is under 200; a name of thousands of characters is no title), the name
 *   with an ellipsis. A poster address over 1,024 bytes is dropped and the card draws its
 *   placeholder (real ones are under 300; a URL cannot be cut and still work). A rating over 32
 *   bytes is dropped (it is no number the rules read). An item whose id is over 256 bytes is not
 *   indexed: an id cannot be cut and still open the item, and real ids are numbers or short
 *   hashes. Category names are not cut: they never reach a title line (they are in the summary)
 *   and the parental locks and hidden lists key on them exactly.
 * - The copies of a title. A row keeps at most 32: the best-ranked copy of each category the
 *   title sits in, in rank order, then the best-ranked of the rest. A real title has a few copies
 *   (one per playlist and category that lists it), so this only bites on a broken catalog. A
 *   title then shows in every category it would have shown in, and its preferred copy, name,
 *   date and rating are the ones it would have had; what it loses is the worst-ranked duplicates.
 *   A card's count of copies counts the visible copies the row kept, so it reads at most 32, and
 *   a dropped copy's ref is in no refs.bin record (Continue watching still finds the title by
 *   its name through keys.bin).
 *
 * With those caps a line is at most about 46 KB (32 copies of about 1.4 KB, a key and a name of
 * about 0.5 KB each): under StreamingFiles.TITLE_LINE_WRITE_MAX (48 KB), which the writer checks
 * every line against, and 18 KB under what the reader reads.
 *
 * Every cut is made once, when a part is written, so the part's hash, the merge's blocks, the
 * row and the name a card shows agree. keys.bin hashes key(base) (StreamingFiles.keyHash cuts),
 * so a lookup with the uncut base of a saved item's name finds the title the cut key was written
 * under. The cuts are idempotent: cutting a cut value changes nothing.
 */
object TitleBounds {
    const val NAME_BYTES = 512
    const val KEY_BYTES = 512
    const val ID_BYTES = 256
    const val POSTER_BYTES = 1024
    const val RATING_BYTES = 32
    const val COPIES_MAX = 32

    private const val ELLIPSIS = "…"
    private const val ELLIPSIS_BYTES = 3

    /** The display name a card shows: cut to NAME_BYTES with an ellipsis when longer. */
    fun name(display: String): String {
        if (fits(display, NAME_BYTES)) return display
        return display.substring(0, prefix(display, NAME_BYTES - ELLIPSIS_BYTES)).trimEnd() + ELLIPSIS
    }

    /** A merge key (KeyInput.base), cut to its first KEY_BYTES. Keys that agree that far are one title. */
    fun key(base: String): String = if (fits(base, KEY_BYTES)) base else base.substring(0, prefix(base, KEY_BYTES))

    /** Whether an item's id is short enough to index. */
    fun idFits(id: String): Boolean = fits(id, ID_BYTES)

    /** A poster address, or "" when it is too long to keep. */
    fun poster(url: String): String = if (fits(url, POSTER_BYTES)) url else ""

    /** A rating as the provider gave it, or "" when it is too long to be one. */
    fun rating(text: String): String = if (fits(text, RATING_BYTES)) text else ""

    /**
     * Whether `s` takes at most `budget` bytes. A character takes six at most, so nearly every
     * string of a catalog is short enough to fit without being read.
     */
    private fun fits(s: String, budget: Int): Boolean = s.length * 6L <= budget || jsonBytes(s) <= budget

    /**
     * The copies a row keeps, from copies sorted preferred first: all of them up to COPIES_MAX;
     * past that the first copy of each group (as `group` names it), then the first of the rest,
     * COPIES_MAX in all, in their given order. The preferred copy is always kept.
     */
    fun <T> keep(sorted: List<T>, group: (T) -> Int): List<T> {
        if (sorted.size <= COPIES_MAX) return sorted
        val chosen = BooleanArray(sorted.size)
        var count = 0
        val seen = HashSet<Int>()
        for (i in sorted.indices) {
            if (count == COPIES_MAX) break
            if (seen.add(group(sorted[i]))) {
                chosen[i] = true
                count++
            }
        }
        for (i in sorted.indices) {
            if (count == COPIES_MAX) break
            if (!chosen[i]) {
                chosen[i] = true
                count++
            }
        }
        return sorted.filterIndexed { i, _ -> chosen[i] }
    }

    /** At most how many bytes `s` takes as a JSON string's content in UTF-8. */
    fun jsonBytes(s: String): Long {
        var total = 0L
        var i = 0
        while (i < s.length) {
            val cp = s.codePointAt(i)
            total += charBytes(cp)
            i += Character.charCount(cp)
        }
        return total
    }

    /** The length in chars of the longest prefix of `s` that fits in `budget` bytes, never inside a surrogate pair. */
    private fun prefix(s: String, budget: Int): Int {
        var total = 0L
        var i = 0
        while (i < s.length) {
            val cp = s.codePointAt(i)
            total += charBytes(cp)
            if (total > budget) return i
            i += Character.charCount(cp)
        }
        return i
    }

    /** Escaped control characters (and DEL, to be safe) take up to 6 bytes ("\u0001"); a quote or backslash 2. */
    private fun charBytes(cp: Int): Int = when {
        cp < 0x20 || cp == 0x7f -> 6
        cp == '"'.code || cp == '\\'.code -> 2
        cp < 0x80 -> 1
        cp < 0x800 -> 2
        cp < 0x10000 -> 3
        else -> 4
    }
}

/** A growable IntArray: the merge's per-title columns without a boxed Integer per title. */
internal class IntList(capacity: Int = 1024) {
    var array = IntArray(capacity)
        private set
    var size = 0
        private set

    fun add(v: Int) {
        if (size == array.size) array = array.copyOf(array.size * 2)
        array[size++] = v
    }

    operator fun get(i: Int): Int = array[i]
}

/** A growable LongArray. */
internal class LongList(capacity: Int = 1024) {
    var array = LongArray(capacity)
        private set
    var size = 0
        private set

    fun add(v: Long) {
        if (size == array.size) array = array.copyOf(array.size * 2)
        array[size++] = v
    }

    operator fun get(i: Int): Long = array[i]

    fun sort() = java.util.Arrays.sort(array, 0, size)
}

/** A growable ByteArray. */
internal class ByteList(capacity: Int = 1024) {
    private var array = ByteArray(capacity)
    var size = 0
        private set

    fun add(v: Byte) {
        if (size == array.size) array = array.copyOf(array.size * 2)
        array[size++] = v
    }

    operator fun get(i: Int): Byte = array[i]
}
