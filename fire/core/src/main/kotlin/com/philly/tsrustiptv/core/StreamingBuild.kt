// The Streaming index build (streaming area, contract B 4.4 and 4.7): one part per source from the
// catalog cache, then a k-way merge of every source's part into one generation. It reads the
// Cache and the Store only; nothing here can reach a provider, so building costs no request.
//
// Memory stays bounded whatever the library's size (4.7): one decoded group file, one service's
// copies from one source, and during the merge one block of equal title keys across sources plus
// about 18 bytes per title of the service being merged and 16 bytes per ref and key record. No
// title list of a whole source is ever held. The heap test builds 200,000 titles in 48 MB, from four
// sources and from one.
//
// What is on disk is what was written (4.4): every file is synced before anything vouches for it.
// A part's .jsonl files are synced before its stamp, which records their lengths and a hash of
// their bytes; a part whose files no longer have those lengths is rebuilt. A generation's files are
// synced before it is renamed into place, and current.txt before it names it. Whether a merge is
// due is read from the disk alone: the parts' hashes against the ones the generation was merged
// from, never a clock.
//
// No title line outgrows what the reader reads (TitleBounds below): a line the reader gave up on
// would mark the generation damaged, and the rebuild would write the same line again.
package com.philly.tsrustiptv.core

import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.withContext
import java.io.BufferedOutputStream
import java.io.BufferedReader
import java.io.DataOutputStream
import java.io.File
import java.io.FileNotFoundException
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStreamReader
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
) {
    /**
     * Steps 1 and 2 below: builds the parts that changed and, when step 2 is due, merges and swaps
     * in a new generation (renames, writes current.txt, deletes old generations). Does not load the
     * summary into memory or touch any status: StreamingIndex.refresh() does that after it returns.
     * Catches OutOfMemoryError as 4.7 says and reports it.
     *
     * `titles` in the report counts the titles of the generation this build swapped in, 0 when it
     * merged nothing. A build abandoned because Clear cache or Reset wiped the cache under it
     * returns `merged = false` and leaves no new generation. A storage failure (disk full, a
     * folder that cannot be written) removes the build's temporary folders and throws the
     * IOException, so the caller can report "storage"; cancellation does the same with its own
     * exception.
     */
    suspend fun build(): BuildReport = withContext(buildThread) {
        val run = Run(cleared.value)
        try {
            run.go()
        } catch (e: OutOfMemoryError) {
            run.cleanUp()
            BuildReport(run.built, run.deleted, merged = false, titles = 0, outOfMemory = true)
        } catch (e: Abandoned) {
            run.cleanUp()
            BuildReport(run.built, run.deleted, merged = false, titles = 0, outOfMemory = false)
        } catch (e: IOException) {
            run.cleanUp()
            if (run.clearedMoved()) {
                BuildReport(run.built, run.deleted, merged = false, titles = 0, outOfMemory = false)
            } else {
                throw e
            }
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

    /** One matched group of a source in build order, with the kind of the list it came from. */
    private class Planned(val kind: String, val group: Group, val match: ServiceMatch)

    /** What step 1 found for a source before building: its matched groups in build order and the fingerprint. */
    private class Plan(val meta: Meta, val groups: List<Planned>, val fp: Long)

    private inner class Run(private val clearedAtStart: Int) {
        var built = 0
        var deleted = 0
        private val temporary = ArrayList<File>()

        fun clearedMoved(): Boolean = cleared.value != clearedAtStart

        private fun checkCleared() {
            if (clearedMoved()) throw Abandoned()
        }

        /** Deletes the temporary folders this run made. Never throws: it runs on the way out of a failure. */
        fun cleanUp() {
            for (dir in temporary) {
                try {
                    cache.underReadLock { dir.deleteRecursively() }
                } catch (e: Exception) {
                    // Left for the next build, which clears its temporary folders before use.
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
            checkCleared()
            val onDisk = StreamingFiles.loadCurrent(cache)
            // Due when the parts on disk (in store order, each with its hash) are not the ones the
            // generation was merged from, or when no usable generation is on disk. A part rebuilt
            // with the bytes it had (a re-sync that changed nothing) keeps its hash and merges
            // nothing; a merge the app was killed in is made up whatever the clock says.
            val merged = parts.map { MergedPart(it.sourceId, it.stamp.hash) }
            if (onDisk != null && onDisk.second.parts == merged) {
                return BuildReport(built, deleted, merged = false, titles = 0, outOfMemory = false)
            }
            val titles = merge(parts, onDisk?.first ?: 0)
            return BuildReport(built, deleted, merged = true, titles = titles, outOfMemory = false)
        }

        // ---- step 1: one source's part -----------------------------------------------------------

        /** The source's part, built when its cache changed; null when the source has no catalog. */
        private suspend fun part(sourceId: String): SourcePart? {
            val dir = StreamingFiles.partDir(cache, sourceId)
            val tmp = StreamingFiles.partTmp(cache, sourceId)
            var meta = cache.meta(sourceId)
            if (meta == null) {
                val had = cache.underReadLock {
                    tmp.deleteRecursively()
                    dir.exists().also { if (it) dir.deleteRecursively() }
                }
                if (had) deleted++
                return null
            }
            // A sync that commits while the part is built can move group indexes: build once more
            // from the new catalog, and keep the old part when even that one is overtaken.
            for (attempt in 0..1) {
                val plan = plan(sourceId, meta!!)
                // A part whose files are not the ones its stamp describes (emptied or cut short by a
                // power cut) is never trusted, nor kept as a fallback: merging it would drop titles
                // under a hash that says they are there.
                val old = StreamingFiles.readStamp(dir)?.takeIf { intact(dir, it) }
                if (old != null && old.fp == plan.fp && old.rules == StreamingFiles.RULES) {
                    return SourcePart(sourceId, dir, old)
                }
                val stamp = buildPart(sourceId, plan, tmp) ?: return old?.let { SourcePart(sourceId, dir, it) }
                val now = cache.meta(sourceId)
                if (now == null || now.syncedAt != plan.meta.syncedAt) {
                    cache.underReadLock { tmp.deleteRecursively() }
                    meta = now ?: return old?.let { SourcePart(sourceId, dir, it) }
                    continue
                }
                // The part's files were synced as they closed; the stamp vouches for them, so it
                // goes to disk after them and before the rename makes it the part.
                cache.underReadLock {
                    StreamingFiles.writeSynced(File(tmp, StreamingFiles.STAMP), Model.json.encodeToString(PartStamp.serializer(), stamp).toByteArray(Charsets.UTF_8))
                    StreamingFiles.syncDir(tmp)
                }
                checkCleared()
                cache.underReadLock {
                    if (dir.exists() && !dir.deleteRecursively()) throw IOException("an old part could not be removed")
                    if (!tmp.renameTo(dir)) throw IOException("a part could not be moved into place")
                    StreamingFiles.syncDir(cache.dir(sourceId))
                }
                temporary.remove(tmp)
                built++
                return SourcePart(sourceId, dir, stamp)
            }
            return StreamingFiles.readStamp(dir)?.takeIf { intact(dir, it) }?.let { SourcePart(sourceId, dir, it) }
        }

        /**
         * Whether every file of a part has the length its stamp gives. A service with groups but no
         * copies has no file, so a file with bytes in its place counts as damage too.
         */
        private fun intact(dir: File, stamp: PartStamp): Boolean = cache.underReadLock {
            stamp.groups.mapTo(HashSet()) { it.s }.all { service ->
                val file = StreamingFiles.partFile(dir, service)
                val length = if (file.isFile) file.length() else 0L
                length == (stamp.lengths[service] ?: 0L)
            }
        }

        /** The source's matched groups in build order (service, then kind, then index) and their fingerprint. */
        private fun plan(sourceId: String, meta: Meta): Plan {
            val fnv = Fnv64()
                .field(STREAMING_INDEX_VERSION)
                .field(StreamingFiles.RULES)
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
                    val stat = cache.underReadLock { if (file.isFile) longArrayOf(file.length(), file.lastModified()) else null }
                    fnv.field(g.id).field(g.index).field(g.raw ?: g.name).field(g.name).field(g.is4k).field(g.count)
                        .field(stat != null).field(stat?.get(0) ?: -1L).field(stat?.get(1) ?: -1L).field(g.wholeEmpty)
                    planned += Planned(kind, g, m.match)
                }
            }
            // Stable: equal services keep kind order, then index order.
            planned.sortBy { it.match.service.ordinal }
            return Plan(meta, planned, fnv.value)
        }

        /**
         * Writes the part into `tmp` and returns its stamp (not yet written), or null when the
         * source's folder is gone (a deleted source: the build never recreates its folder).
         */
        private suspend fun buildPart(sourceId: String, plan: Plan, tmp: File): PartStamp? {
            val made = cache.underReadLock {
                tmp.deleteRecursively()
                // mkdir, never mkdirs: a deleted source's folder must stay deleted.
                tmp.mkdir()
            }
            if (!made) {
                if (!cache.dir(sourceId).isDirectory) return null
                throw IOException("a part folder could not be made")
            }
            temporary += tmp
            try {
                return writePart(sourceId, plan, tmp)
            } catch (e: IOException) {
                if (!cache.dir(sourceId).isDirectory || store.source(sourceId) == null) {
                    cache.underReadLock { tmp.deleteRecursively() }
                    temporary.remove(tmp)
                    return null
                }
                throw e
            }
        }

        private suspend fun writePart(sourceId: String, plan: Plan, tmp: File): PartStamp {
            val groups = ArrayList<PartGroup>(plan.groups.size)
            val copies = ArrayList<PartCopy>()
            val hash = Fnv64()
            val lengths = LinkedHashMap<String, Long>()
            var service: ServiceId? = null
            for (p in plan.groups) {
                currentCoroutineContext().ensureActive()
                gate()
                currentCoroutineContext().ensureActive()
                if (p.match.service != service) {
                    service?.let { writeCopies(tmp, it, copies, hash, lengths) }
                    service = p.match.service
                }
                val g = p.group
                val items = cache.items(sourceId, p.kind, g.index)
                val state = when {
                    items != null -> StreamingFiles.ITEMS
                    g.wholeEmpty == true -> StreamingFiles.EMPTY
                    else -> StreamingFiles.UNKNOWN
                }
                var written = 0
                if (items != null) {
                    val position = groups.size
                    // The category half of the language verdict is read once per group (index.rs:733).
                    val category = ServiceLanguage.categoryVerdict(ServiceDetect.input(g.raw, g.name))
                    items.forEachIndexed { o, item ->
                        val copy = copyOf(sourceId, p.kind, item, position, o, category)
                        if (copy != null) {
                            copies += copy
                            written++
                        }
                    }
                }
                groups += PartGroup(p.kind, g.id, g.index, g.name, g.raw, p.match.service.id, p.match.facets.bits, p.match.lang, state, written)
            }
            service?.let { writeCopies(tmp, it, copies, hash, lengths) }
            // The groups are part of what a merge reads (names, indexes, facets, states), so the hash
            // covers them too; the fingerprint, syncedAt and builtAt stay out, so a part rebuilt from
            // an unchanged catalog hashes as it did.
            for (g in groups) hash.text(Model.json.encodeToString(PartGroup.serializer(), g)).byte(0x0a)
            return PartStamp(STREAMING_INDEX_VERSION, StreamingFiles.RULES, plan.meta.syncedAt, plan.fp, nowSec(), groups, hash.value, lengths)
        }

        /**
         * One item as a part line, or null for a heading row, an item without an id, or one whose id
         * is too long to index (TitleBounds). Every string is cut here, once, so the part, its hash,
         * the merge's blocks and keys.bin all see the same values.
         */
        private fun copyOf(sourceId: String, kind: String, item: CatalogItem, group: Int, o: Int, category: Int): PartCopy? {
            if (item.id.isEmpty() || !TitleBounds.idFits(item.id) || isHeading(item.name)) return null
            val (year, poster, rating, added) = when (item) {
                is Movie -> Fields(item.year, item.poster, item.rating, item.added)
                is Series -> Fields(item.year, item.poster, item.rating, item.added)
                is Channel -> return null
            }
            // The rules read the whole name, so its year and origin tag count wherever they sit.
            val name = TitleRules.name(item.name)
            // keyInput reads the ref only when the name has no key, so most titles build no ref.
            val ref = if (name.key.isEmpty()) ref(sourceId, kind, item.id) else ""
            val key = TitleMerge.keyInput(name, ref, year)
            val ne = ServiceLanguage.combine(ServiceLanguage.titleVerdict(item.name), category)
            return PartCopy(
                kind, TitleBounds.key(key.base), TitleBounds.name(name.display), key.year, key.tag, key.pyear, group, o,
                item.id, TitleBounds.poster(poster), added, TitleBounds.rating(rating), ne,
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

        /**
         * Sorts one service's copies by (k, f), writes them as {serviceId}.jsonl (synced, its bytes
         * fed to the part's hash and counted into `lengths`) and empties the list.
         */
        private fun writeCopies(tmp: File, service: ServiceId, copies: ArrayList<PartCopy>, hash: Fnv64, lengths: MutableMap<String, Long>) {
            if (copies.isEmpty()) return
            copies.sortWith(PART_ORDER)
            hash.field(service.id)
            val out = LockedOutput(StreamingFiles.partFile(tmp, service.id), hash)
            BufferedOutputStream(out, BUFFER).writer(Charsets.UTF_8).use { w ->
                for (c in copies) {
                    w.write(Model.json.encodeToString(PartCopy.serializer(), c))
                    w.write("\n")
                }
            }
            lengths[service.id] = out.written
            hash.field(out.written)
            copies.clear()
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
            /** [source][position in its PartStamp.groups] -> ordinal in [groups], -1 for another service. */
            private val ordinals = Array(parts.size) { s -> IntArray(parts[s].stamp.groups.size) { -1 } }

            // Per title, in titles.jsonl order: what the order files sort by.
            private val offsets = IntList()
            private val kinds = ByteList()
            private val added = LongList()
            private val ratings = ByteList()
            private val facets = IntList()

            private val comboIndex = HashMap<String, Int>()
            private val combos = ArrayList<ComboCount>()
            private var pos = 0L

            fun run(): ServiceDigest? {
                parts.forEachIndexed { s, part ->
                    part.stamp.groups.forEachIndexed { j, g ->
                        if (g.s == service.id) {
                            ordinals[s][j] = groups.size
                            groups += GroupRow(s, g.k, g.id, g.gi, g.n, g.f, g.l, g.st)
                        }
                    }
                }
                if (groups.isEmpty()) return null
                val dir = StreamingFiles.serviceDir(generation, service.id)
                cache.underReadLock { if (!dir.mkdir()) throw IOException("a service folder could not be made") }
                val cursors = ArrayList<Cursor>()
                try {
                    parts.forEachIndexed { s, part ->
                        if (ordinals[s].none { it >= 0 }) return@forEachIndexed
                        val file = StreamingFiles.partFile(part.dir, service.id)
                        for (kind in KINDS) {
                            val cursor = try {
                                Cursor(s, kind, file)
                            } catch (e: FileNotFoundException) {
                                break   // no titles from this source, or its part went with its folder
                            }
                            if (cursor.head != null) cursors += cursor else cursor.close()
                        }
                    }
                    BufferedOutputStream(LockedOutput(StreamingFiles.titlesFile(generation, service.id)), BUFFER).use { out ->
                        mergeCursors(cursors, out)
                    }
                } finally {
                    cursors.forEach { it.close() }
                }
                val orders = writeOrders()
                cache.underReadLock { StreamingFiles.syncDir(dir) }
                val digestCombos = combos.map { Combo(it.g, it.ge, it.k, it.n, it.rated, it.dated) }
                return ServiceDigest(service.id, groups, digestCombos, offsets.size, orders)
            }

            /**
             * Pulls blocks of equal base from every source in base order. Both kinds of one base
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
                            val ordinal = ordinals[c.source].getOrElse(h.g) { -1 }
                            if (ordinal >= 0) block += Entry(c.source, h, ordinal)
                            c.advance()
                        }
                        if (c.head != null) queue.add(c) else c.close()
                    }
                    if (block.isNotEmpty()) writeBlock(block, out)
                    block.clear()
                }
            }

            private fun writeBlock(block: List<Entry>, out: OutputStream) {
                val titles = ArrayList<Title>(2)
                for (kind in KINDS) {
                    val copies = block.filter { it.copy.k == kind }
                    if (copies.isEmpty()) continue
                    val resolved = TitleMerge.resolveBase(copies.map { KeyInput(it.copy.f, it.copy.t, it.copy.y, it.copy.py) })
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
                fun encode(kept: List<Entry>): ByteArray {
                    val row = TitleRow(kind, t.key.fkey, t.key.ryear, name, comboAt(kind, kept), kept.map { e ->
                        val c = e.copy
                        CopyRow(e.ordinal, c.i, c.o, c.p, c.a, c.r, c.py, c.ne)
                    })
                    return (Model.json.encodeToString(TitleRow.serializer(), row) + "\n").toByteArray(Charsets.UTF_8)
                }
                var bytes = encode(copies)
                while (!StreamingFiles.titleLineFits(bytes.size) && copies.size > 1) {
                    copies = copies.subList(0, copies.size - 1)
                    bytes = encode(copies)
                }
                if (!StreamingFiles.titleLineFits(bytes.size)) return
                countCombo(kind, copies, rating != null, preferred.a > 0)
                var facetBits = 0
                for (e in copies) facetBits = facetBits or groups[e.ordinal].f

                if (pos > Int.MAX_VALUE - bytes.size) throw IOException("a service's titles outgrew the offset range")
                val offset = pos.toInt()
                out.write(bytes)
                pos += bytes.size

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

            /** The sorted group ordinals of all the copies and of the English ones, and the combo's map key. */
            private fun comboKey(kind: String, copies: List<Entry>): Triple<String, List<Int>, List<Int>> {
                val all = copies.map { it.ordinal }.distinct().sorted()
                val english = copies.filter { !it.copy.ne }.map { it.ordinal }.distinct().sorted()
                val key = buildString {
                    append(kind).append('|')
                    all.joinTo(this, ",")
                    append('|')
                    english.joinTo(this, ",")
                }
                return Triple(key, all, english)
            }

            /** The combo index these copies will have, without counting them yet. */
            private fun comboAt(kind: String, copies: List<Entry>): Int = comboIndex[comboKey(kind, copies).first] ?: combos.size

            /** Counts a written title into its combo (made at the index comboAt gave). */
            private fun countCombo(kind: String, copies: List<Entry>, rated: Boolean, dated: Boolean) {
                val (key, all, english) = comboKey(kind, copies)
                val at = comboIndex.getOrPut(key) {
                    combos += ComboCount(all, english, kind)
                    combos.size - 1
                }
                val c = combos[at]
                c.n++
                if (rated) c.rated++
                if (dated) c.dated++
            }

            /** Writes every order file of the service; returns order id -> entries. */
            private fun writeOrders(): Map<String, Int> {
                val orders = LinkedHashMap<String, Int>()
                val n = offsets.size
                fun date(i: Int): Long = ((DATE_MAX - added[i].coerceIn(0L, DATE_MAX)) shl RANK_BITS) or i.toLong()
                fun rating(i: Int): Long = ((101 - ratings[i]).toLong() shl RANK_BITS) or i.toLong()
                fun title(i: Int) = RailTitle(
                    if (kinds[i] == MOVIE) Kind.MOVIE else Kind.SERIES,
                    added[i],
                    if (ratings[i].toInt() == 0) null else (ratings[i] - 1) / 10.0,
                    FacetSet(facets[i]),
                )

                fun write(id: String, always: Boolean, member: (Int) -> Boolean, sortKey: (Int) -> Long) {
                    val sorted = LongList()
                    for (i in 0 until n) if (member(i)) sorted.add(sortKey(i))
                    if (sorted.size == 0 && !always) return
                    sorted.sort()
                    val file = StreamingFiles.orderFile(generation, service.id, id)
                    DataOutputStream(BufferedOutputStream(LockedOutput(file), BUFFER)).use { out ->
                        for (j in 0 until sorted.size) out.writeInt(offsets[(sorted[j] and RANK_MASK).toInt()])
                    }
                    orders[id] = sorted.size
                }

                write(StreamingFiles.ORDER_ALL, true, { true }, ::date)
                write(StreamingFiles.ORDER_ALL_MOVIES, true, { kinds[it] == MOVIE }, ::date)
                write(StreamingFiles.ORDER_ALL_SERIES, true, { kinds[it] == SERIES }, ::date)
                for (spec in RAIL_ORDERS) {
                    write(spec.id, true, { ServiceRows.inRail(spec, title(it)) }, if (spec.sort == RowSort.RATING) ::rating else ::date)
                }
                for (facet in ServiceRows.ROW_FACETS) {
                    val spec = RailSpec(ServiceRows.FACET_PREFIX + facet.id, null, facet, RowSort.ADDED)
                    write(spec.id, false, { ServiceRows.inRail(spec, title(it)) }, ::date)
                }
                return orders
            }
        }

        // ---- files -------------------------------------------------------------------------------

        /**
         * A file written through the cache's read lock one buffer at a time, so Clear cache never
         * lands in the middle of a write and never waits for a whole file (4.1). Closing syncs it to
         * disk first: nothing that names the file is written before its bytes are there. `hash`, when
         * given, is fed every byte in the order written; `written` counts them.
         */
        private inner class LockedOutput(file: File, private val hash: Fnv64? = null) : OutputStream() {
            private val out: FileOutputStream = cache.underReadLock { FileOutputStream(file) }
            private var closed = false
            var written = 0L
                private set

            override fun write(b: Int): Unit = cache.underReadLock {
                out.write(b)
                hash?.byte(b)
                written++
            }

            override fun write(b: ByteArray, off: Int, len: Int): Unit = cache.underReadLock {
                out.write(b, off, len)
                if (hash != null) for (i in off until off + len) hash.byte(b[i].toInt())
                written += len
            }

            override fun flush() = cache.underReadLock { out.flush() }

            override fun close() {
                if (closed) return
                closed = true
                cache.underReadLock {
                    try {
                        out.flush()
                        out.fd.sync()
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

    /** Reads one kind's section of a part file, one copy ahead. */
    private class Cursor(val source: Int, private val kind: String, file: File) {
        private val reader: BufferedReader = BufferedReader(InputStreamReader(file.inputStream(), Charsets.UTF_8), BUFFER)
        var head: PartCopy? = null
            private set
        private var open = true

        init {
            advance()
        }

        fun advance() {
            head = null
            while (open) {
                val line = reader.readLine()
                if (line == null) {
                    close()
                    return
                }
                if (line.isEmpty()) continue
                // The movie section comes first (lines are sorted by kind): the series cursor
                // skips it without decoding, the movie cursor stops where it ends.
                if (kind == Kind.SERIES && line.startsWith(MOVIE_LINE)) continue
                val copy = try {
                    Model.json.decodeFromString(PartCopy.serializer(), line)
                } catch (e: Exception) {
                    continue    // a damaged line costs one copy, not the service
                }
                if (copy.k != kind) {
                    if (kind == Kind.MOVIE) close()
                    continue
                }
                head = copy
                return
            }
        }

        fun close() {
            if (!open) return
            open = false
            try {
                reader.close()
            } catch (e: IOException) {
                // Nothing was written through it.
            }
        }
    }

    private data class Fields(val year: String, val poster: String, val rating: String, val added: Long)

    /** One copy in a merge block: its source, its line, its group's ordinal in the service, and once ranked its rank and ref. */
    private class Entry(val source: Int, val copy: PartCopy, val ordinal: Int) {
        var rank = 0L
        var ref = ""
    }

    private class Title(val kind: String, val key: ResolvedKey, val copies: MutableList<Entry>)

    private class ComboCount(val g: List<Int>, val ge: List<Int>, val k: String) {
        var n = 0
        var rated = 0
        var dated = 0
    }

    private companion object {
        val KINDS = listOf(Kind.MOVIE, Kind.SERIES)
        const val MOVIE: Byte = 0
        const val SERIES: Byte = 1
        const val BUFFER = 64 * 1024

        /** How every part line of a movie starts: PartCopy's first field is its kind. */
        const val MOVIE_LINE = "{\"k\":\"movie\""

        /** Order keys: the sort value above RANK_BITS bits of title index, so ties fall to the title's line. */
        const val RANK_BITS = 27
        const val RANK_MASK = (1L shl RANK_BITS) - 1
        const val MAX_TITLES = 1 shl RANK_BITS
        const val DATE_MAX = (1L shl 36) - 1

        /** The rails with order files of their own (contract B 4.2); facet rails are added per facet. */
        val RAIL_ORDERS = listOf(
            RailSpec(ServiceRows.NEW, null, null, RowSort.ADDED),
            RailSpec(ServiceRows.TOP, null, null, RowSort.RATING),
            RailSpec(ServiceRows.NEW_MOVIES, Kind.MOVIE, null, RowSort.ADDED),
            RailSpec(ServiceRows.NEW_SERIES, Kind.SERIES, null, RowSort.ADDED),
        )

        val PART_ORDER: Comparator<PartCopy> = Comparator { a, b ->
            val k = a.k.compareTo(b.k)
            if (k != 0) k else a.f.compareTo(b.f)
        }

        /** Cursors by base, then movie before series, so both kinds of one base leave the queue together. */
        val CURSOR_ORDER: Comparator<Cursor> = Comparator { a, b ->
            val f = a.head!!.f.compareTo(b.head!!.f)
            if (f != 0) f else a.head!!.k.compareTo(b.head!!.k)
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
        if (jsonBytes(display) <= NAME_BYTES) return display
        return display.substring(0, prefix(display, NAME_BYTES - ELLIPSIS_BYTES)).trimEnd() + ELLIPSIS
    }

    /** A merge key (KeyInput.base), cut to its first KEY_BYTES. Keys that agree that far are one title. */
    fun key(base: String): String = if (jsonBytes(base) <= KEY_BYTES) base else base.substring(0, prefix(base, KEY_BYTES))

    /** Whether an item's id is short enough to index. */
    fun idFits(id: String): Boolean = jsonBytes(id) <= ID_BYTES

    /** A poster address, or "" when it is too long to keep. */
    fun poster(url: String): String = if (jsonBytes(url) <= POSTER_BYTES) url else ""

    /** A rating as the provider gave it, or "" when it is too long to be one. */
    fun rating(text: String): String = if (jsonBytes(text) <= RATING_BYTES) text else ""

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
