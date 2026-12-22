// Search matching and ranking (home area), a port of roku/app/components/lib/Search.brs. The
// Catalog calls CatalogSearch for `Catalog.search`; keep the object's name.
//
// Matching ports the desktop core's search: every query word must start a word of the name
// (word-prefix match); when no item of any kind matches that way, names that merely contain every
// word are returned instead. Ranking is in tiers (see [CatalogSearch.score]); ties go to the
// shorter name, then to catalog order. Names and queries are compared lowercased, with Latin
// accents folded and punctuation turned into single spaces ([CatalogSearch.normalize]).
//
// The keys on the screen are letters, digits and space, so a query word may also run over the
// punctuation inside a name: "greys" is Grey's, "spiderman" Spider-Man, "swat" S.W.A.T. Such
// joined words rank below every word-prefix match (see [CatalogSearch.joined]).
//
// Each source's search.txt (Cache.kt: kind \t id \t groupIndex \t name) is read as a byte stream
// and each name is folded into one reused buffer, so a line costs no allocation until it matches;
// a match keeps only its rank and where its line starts. The files are read in shares, one
// thread each. The lines that hold every word of the query somewhere are kept as they are
// (their bytes, [CatalogSearch.KEPT_BYTES] at most): a next query that can only match among
// them, the same text with a letter or a word more, is asked of those lines alone and reads no
// file. The lines of the best matches are read again at the end, what the caller hides is left
// out, and only then their items are cut out of the group files (Cache, Reads by id).
package com.philly.tsrustiptv.core

import java.io.File
import java.io.FileInputStream
import java.io.RandomAccessFile
import java.util.concurrent.ExecutionException
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong

object CatalogSearch : SearchEngine {

    // ---- text ------------------------------------------------------------------------------------

    /** Letters folded to ASCII and the punctuation outside ASCII that names often hold. */
    private val foldPairs = listOf(
        "àáâãäåāăąÀÁÂÃÄÅĀĂĄ" to "a", "çćčÇĆČ" to "c", "ďđĎĐ" to "d", "èéêëēėęěÈÉÊËĒĖĘĚ" to "e",
        "ğĞ" to "g", "ìíîïīıįÌÍÎÏĪİĮ" to "i", "łľŁĽ" to "l", "ñńňÑŃŇ" to "n",
        "òóôõöøōőÒÓÔÕÖØŌŐ" to "o", "řŘ" to "r", "śšşșŚŠŞȘ" to "s", "ťţțŤŢȚ" to "t",
        "ùúûüūůűųÙÚÛÜŪŮŰŲ" to "u", "ýÿÝŸ" to "y", "źżžŹŻŽ" to "z", "ßẞ" to "ss", "æÆ" to "ae",
        "œŒ" to "oe", "‘’‚‛“”„«»‹›–—―•·…★☆♦♥™®©°‐‑ʼ′´" to " ",
    )

    /** Punctuation that stands inside a word or a title's name; people type such a name without it. */
    private const val JOINTS = "'`-./*&,‘’‛ʼ′´‐‑–·"
    private val asciiJoint = BooleanArray(128) { it.toChar() in JOINTS }

    private val foldLow = arrayOfNulls<String>(0x250)
    private val foldHigh = HashMap<Int, String>()

    /** ASCII as it is matched: letters lowercased, digits kept, everything else a space. */
    private val ascii = CharArray(128) { c ->
        when (c.toChar()) {
            in 'a'..'z', in '0'..'9' -> c.toChar()
            in 'A'..'Z' -> (c + 32).toChar()
            else -> ' '
        }
    }

    init {
        for ((chars, target) in foldPairs) {
            for (ch in chars) if (ch.code < foldLow.size) foldLow[ch.code] = target else foldHigh[ch.code] = target
        }
    }

    /** What a character past ASCII folds to, or null when it is kept (lowercased). */
    private fun folded(cp: Int): String? = if (cp < foldLow.size) foldLow[cp] else foldHigh[cp]

    /**
     * Lowercase, Latin accents folded, and every run of punctuation one space. Tabs and line
     * breaks are kept.
     */
    fun fold(text: String): String {
        val sb = StringBuilder(text.length)
        var i = 0
        while (i < text.length) {
            val cp = text.codePointAt(i)
            i += Character.charCount(cp)
            if (cp == '\t'.code || cp == '\n'.code) {
                sb.appendCodePoint(cp)
            } else if (cp < 128) {
                appendFolded(sb, ascii[cp])
            } else {
                val lower = Character.toLowerCase(cp)
                val f = folded(cp) ?: folded(lower)
                if (f == null) sb.appendCodePoint(lower) else for (ch in f) appendFolded(sb, ch)
            }
        }
        return sb.toString()
    }

    private fun appendFolded(sb: StringBuilder, ch: Char) {
        if (ch != ' ' || sb.isEmpty() || sb[sb.length - 1] != ' ') sb.append(ch)
    }

    /** The form names and queries are matched in: [fold], single spaces, trimmed. */
    fun normalize(text: String): String =
        fold(text).split(' ', '\t', '\n').filter { it.isNotEmpty() }.joinToString(" ")

    // ---- query -----------------------------------------------------------------------------------

    /** One query word: itself, with a space in front (word start), and between spaces (whole). */
    class Word internal constructor(val w: String) {
        internal val plain = w.toCharArray()
        internal val start = " $w".toCharArray()
        internal val whole = " $w ".toCharArray()
    }

    /** A query taken apart. `probe` is its longest word, tested first. */
    class Query internal constructor(val phrase: String, val words: List<Word>, val probe: String) {
        /** The probe when it is ASCII (lowercase letters and digits, as [normalize] leaves them), else null. */
        internal val probeAscii = if (probe.all { it.code < 128 }) probe.toByteArray(Charsets.US_ASCII) else null
        internal val spaced = " $phrase".toCharArray()
        internal val whole = " $phrase ".toCharArray()
    }

    /** The query's words (at most 16), or null when it has none. */
    fun query(query: String): Query? {
        val phrase = normalize(query)
        if (phrase.isEmpty()) return null
        val words = phrase.split(' ').filter { it.isNotEmpty() }.take(16)
        if (words.isEmpty()) return null
        var probe = ""
        for (w in words) if (w.length > probe.length) probe = w
        return Query(phrase, words.map { Word(it) }, probe)
    }

    // ---- matching --------------------------------------------------------------------------------

    /**
     * How well a name matches, 0 for no match. `name` is " normalized name ".
     *   100  the name is the query
     *    85  the name starts with the query and holds every word whole ("bbc one" for "BBC One HD")
     *    75  the name starts with the query
     *    65  the name holds the query as a phrase and every word whole
     *    55  the name holds the query as a phrase at a word start
     *    50  every word is a whole word of the name
     *    40  every word starts a word of the name
     *    30  the same, some word only once the punctuation inside the name is left out ("greys")
     *    20  the same, some word only as whole words of the name written together ("starwars")
     *     2  every word starts words written together or is somewhere in the name
     *     1  every word is somewhere in the name
     *    -1  no match, but one a longer query can become ("thea" for "The Artist")
     * 2 and 1 are only used when nothing scores 40 or more. `joints` tells which spaces of the name
     * stand for punctuation inside a word; null when none does.
     */
    fun score(name: String, q: Query): Int = score(name.toCharArray(), name.length, null, q)

    /** The least score of a name whose words all start with the query's: what 2 and 1 give way to. */
    private const val STRONG = 40
    private const val JOINED = 30
    private const val TOGETHER = 20
    private const val BEGUN = 2
    private const val INSIDE = 1
    private const val HELD = -1

    internal fun score(name: CharArray, len: Int, joints: BooleanArray?, q: Query): Int {
        var least = STRONG
        var wholeAll = true
        for (w in q.words) {
            if (indexOf(name, len, w.start) >= 0) {
                if (wholeAll && indexOf(name, len, w.whole) < 0) wholeAll = false
                continue
            }
            var s = joined(name, len, joints, w.plain)
            if (s < INSIDE && indexOf(name, len, w.plain) >= 0) s = INSIDE
            if (s == 0) return 0
            least = minOf(least, s)
        }
        if (least < STRONG) return least
        if (len == q.whole.size && startsWith(name, len, q.whole)) return 100
        val score = if (wholeAll) 50 else 40
        if (startsWith(name, len, q.spaced)) return score + 35
        if (indexOf(name, len, q.spaced) >= 0) return score + 15
        return score
    }

    /**
     * How well `w` matches words of the name written together, from the start of one of them on;
     * 0 when it does not. Two words that only happen to stand next to each other must not answer
     * for a short query ("ent" for "EN-The Ring", "thea" for "The Artist"), so:
     *  - over punctuation alone, fewer than 4 letters must be all of what the spaces around it
     *    enclose ("911" for 9-1-1), and 4 or more may stop anywhere;
     *  - over a space, 4 letters or more that end where a word ends are [TOGETHER], and 5 or more
     *    that stop inside one are [BEGUN].
     * Anything else is [HELD]: a letter more can make it a match, so the line is kept for that.
     */
    private fun joined(name: CharArray, len: Int, joints: BooleanArray?, w: CharArray): Int {
        var best = 0
        var p = 1
        while (p < len) {
            var i = p
            var j = 0
            var crossed = false
            var spaced = false
            while (j < w.size && i < len) {
                if (name[i] == ' ') {
                    crossed = true
                    if (joints == null || !joints[i]) spaced = true
                } else if (name[i] == w[j]) {
                    j++
                } else {
                    break
                }
                i++
            }
            if (j == w.size && crossed) {
                val wordEnds = name[i] == ' '
                val s = when {
                    spaced -> if (wordEnds && w.size >= 4) TOGETHER else if (w.size >= 5) BEGUN else HELD
                    w.size >= 4 -> JOINED
                    wordEnds && (joints == null || !joints[i] && !joints[p - 1]) -> JOINED
                    else -> HELD
                }
                if (best == 0 || s > best) best = s
            }
            while (p < len && name[p] != ' ') p++
            p++
        }
        return best
    }

    private fun startsWith(hay: CharArray, len: Int, needle: CharArray): Boolean {
        if (needle.size > len) return false
        for (i in needle.indices) if (hay[i] != needle[i]) return false
        return true
    }

    private fun indexOf(hay: CharArray, len: Int, needle: CharArray): Int {
        val n = needle.size
        if (n == 0) return 0
        val first = needle[0]
        val last = len - n
        var i = 0
        while (i <= last) {
            if (hay[i] == first) {
                var j = 1
                while (j < n && hay[i + j] == needle[j]) j++
                if (j == n) return i
            }
            i++
        }
        return -1
    }

    /** The ranking key of a match: higher scores first, then shorter names, then catalog order. */
    fun rankKey(score: Int, nameLen: Int, order: Int): Long =
        ((100 - score).toLong() shl 48) or (nameLen.coerceIn(0, 9999).toLong() shl 32) or (order.toLong() and 0xFFFFFFFFL)

    // ---- search ----------------------------------------------------------------------------------

    private val kindNames = Kind.catalog.map { it.toByteArray(Charsets.US_ASCII) }

    /** Lines kept for the next query may take this much memory, their bytes and places together. */
    private const val KEPT_BYTES = 1L shl 20

    /** Threads of the pool: with the caller's own, three read at once at most. */
    private const val POOL = 2

    /**
     * How many threads read the index at once: one core stays with the screen. Tests raise it to
     * cut the files in more places.
     */
    @Volatile
    internal var scanThreads = (Runtime.getRuntime().availableProcessors() - 1).coerceIn(1, POOL + 1)

    /** A thread's share of the lines is at least this many bytes; less is not worth a second thread. */
    @Volatile
    internal var shareMin = 256 * 1024

    /** Times a search read the index files themselves. Tests read it: a letter more must not. */
    internal val indexReads = AtomicInteger()

    /** Bytes held for the next query now. Tests read it. */
    internal fun keptBytes(): Long = memo?.kept?.sumOf { it.held() } ?: 0L

    private val pool by lazy {
        ThreadPoolExecutor(POOL, POOL, 30, TimeUnit.SECONDS, LinkedBlockingQueue()) { r -> Thread(r, "search").apply { isDaemon = true } }
            .apply { allowCoreThreadTimeOut(true) }
    }

    /** Matches of one kind, in the order their lines were read. */
    private class Matches(size: Int = 16) {
        /** [rankKey]s, without an order until [ranked] numbers them. */
        var keys = LongArray(size)

        /** The source's position in the list (high 16 bits) and the line's offset in its file. */
        var at = LongArray(size)
        var n = 0

        fun add(score: Int, nameLen: Int, place: Long) {
            if (n == keys.size) {
                keys = keys.copyOf(n * 2)
                at = at.copyOf(n * 2)
            }
            keys[n] = rankKey(score, nameLen, 0)
            at[n] = place
            n++
        }
    }

    /**
     * The shares' matches of one kind as one list, best first. Each gets its number in the order
     * the index lists it (the shares follow each other), which is what decides between equals.
     */
    private fun ranked(shares: List<Matches>): Matches {
        val all = Matches(shares.sumOf { it.n })
        for (m in shares) {
            for (i in 0 until m.n) {
                all.keys[all.n] = m.keys[i] or all.n.toLong()
                all.at[all.n] = m.at[i]
                all.n++
            }
        }
        all.keys.sort(0, all.n)
        return all
    }

    /**
     * Lines kept from a search, as the index holds them, each ended by a line break, with the
     * place of each ([Matches.at]). `room` is what all the shares of one search may still take.
     */
    private class Kept(private val room: AtomicLong) {
        var bytes = ByteArray(0)
        var size = 0
        var at = LongArray(0)
        var n = 0

        /** The bytes this holds on to. */
        fun held(): Long = bytes.size + at.size * 8L

        /** Adds the line at from[start, end); false when the room is used up. */
        fun add(from: ByteArray, start: Int, end: Int, place: Long): Boolean {
            val len = end - start + 1
            if (size + len > bytes.size) {
                val more = maxOf(bytes.size / 2, len, 4096)
                if (room.addAndGet(-more.toLong()) < 0) return false
                bytes = bytes.copyOf(bytes.size + more)
            }
            if (n == at.size) {
                val more = maxOf(n / 2, 64)
                if (room.addAndGet(-more * 8L) < 0) return false
                at = at.copyOf(n + more)
            }
            System.arraycopy(from, start, bytes, size, len - 1)
            bytes[size + len - 1] = '\n'.code.toByte()
            size += len
            at[n++] = place
            return true
        }
    }

    /** What a source's index was like before a search read it; `path` is "" for a source with none. */
    private data class Seen(val sourceId: String, val path: String, val generation: Long, val length: Long, val modified: Long)

    /**
     * What the last search left for the next: its words, what every source's index was like, and
     * the lines a longer query can match. Good for as long as the indexes are still like that.
     */
    private class Memo(val words: List<String>, val seen: List<Seen>, val kept: List<Kept>)

    @Volatile
    private var memo: Memo? = null

    /** What the threads of one search share. */
    private class Shared(val q: Query) {
        @Volatile
        var anyStrong = false

        /** False once the lines to keep were more than their room: then none is kept. */
        @Volatile
        var keeping = true

        /** The search was dropped or failed: every thread stops at its next look. */
        @Volatile
        var stopped = false
        val room = AtomicLong(KEPT_BYTES)

        fun check() {
            if (stopped || Thread.currentThread().isInterrupted) throw InterruptedException()
        }
    }

    /** What one thread found in its share of the lines. */
    private class Share(room: AtomicLong) {
        /** Scores of [TOGETHER] and more, shown whatever else is found. */
        val near = Array(kindNames.size) { Matches() }

        /** Scores of [BEGUN] and less, shown when no thread found a strong one. */
        val loose = Array(kindNames.size) { Matches() }
        var kept: Kept? = Kept(room)
    }

    /** A result line that may be shown, before its item is read. `key` is its ref and group index. */
    private class Line(val kind: Int, val sourceId: String, val ref: String, val key: String, val p: IndexLine, val groupName: String)

    /** How many items of the last results stay at hand. */
    private const val SHOWN_ITEMS = 256

    /** An item a result showed, good while its source's index is where it was and its catalog has not changed. */
    private class Shown(val item: CatalogItem, val path: String, val generation: Long)

    /**
     * The items of the last results by [Line.key], the least recently shown dropped first: a
     * letter more mostly shows titles the letter before showed, and those are not read again.
     */
    private val shown = object : LinkedHashMap<String, Shown>(SHOWN_ITEMS * 2, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, Shown>?): Boolean = size > SHOWN_ITEMS
    }

    /**
     * True when every name `q` matches is among those kept for `before`: each word of `before`
     * begins a word of `q`. Where the longer word is found inside a name or over words written
     * together, its beginning is found from the same place, so [score] was not 0. (A piece from
     * the middle would not do: joined words only count from the start of a word.)
     */
    private fun narrows(before: List<String>, q: Query): Boolean = before.all { b -> q.words.any { it.w.startsWith(b) } }

    override fun search(
        query: String,
        sources: List<Source>,
        limit: Int,
        cache: Cache,
        keep: (ref: String, groupName: String) -> Boolean,
    ): List<ItemHit> {
        val q = query(query) ?: return emptyList()
        if (limit <= 0) return emptyList()
        val files = arrayOfNulls<File>(sources.size)
        val lengths = LongArray(sources.size)
        // Taken before anything is read, so a write that lands during the search shows next time.
        val seen = ArrayList<Seen>(sources.size)
        for ((si, source) in sources.withIndex()) {
            val generation = if (source.id.isEmpty()) 0 else cache.generation(source.id)
            // A source without meta.json has no (whole) catalog.
            val f = if (source.id.isEmpty() || !cache.hasCatalog(source.id)) null else cache.file(source.id, "search.txt")
            val length = f?.length() ?: 0
            seen.add(Seen(source.id, f?.path ?: "", generation, length, f?.lastModified() ?: 0))
            if (length > 0) {
                files[si] = f
                lengths[si] = length
            }
        }
        val shared = Shared(q)
        val last = memo
        val shares = if (last != null && last.seen == seen && narrows(last.words, q)) {
            again(shared, last.kept)
        } else {
            // The lines kept before give their room to this search's.
            memo = null
            indexReads.incrementAndGet()
            read(shared, files, lengths)
        }
        // Lines that found no room leave what was kept before in place: after a narrowed search
        // that still answers for this text, after a read of the files there is nothing.
        if (shared.keeping) memo = Memo(q.words.map { it.w }, seen, shares.mapNotNull { it.kept })
        val strong = shared.anyStrong
        val found = List(kindNames.size) { k ->
            val near = shares.map { it.near[k] }
            ranked(if (strong) near else near + shares.map { it.loose[k] })
        }

        val out = List(kindNames.size) { ArrayList<ItemHit>() }
        // An item listed in two groups (groups fetched one by one) is one result.
        val taken = List(kindNames.size) { HashSet<String>() }
        // A line the index holds twice (a group fetched twice) is looked at once.
        val asked = List(kindNames.size) { HashSet<String>() }
        val next = IntArray(kindNames.size)
        val lines = LineReader(files)
        val groupNames = HashMap<String, List<Group>>()
        try {
            // In rounds: the best lines that may be shown, as many as are still missing of each
            // kind, then their items in one read per source. A line whose group no longer holds
            // its item leaves a place for the next round.
            while (true) {
                val round = ArrayList<Line>()
                val items = HashMap<String, CatalogItem>()
                val wanted = LinkedHashMap<Int, ArrayList<ItemWant>>()
                for ((k, kind) in Kind.catalog.withIndex()) {
                    val m = found[k]
                    val refs = HashSet<String>()
                    while (next[k] < m.n && refs.size < limit - out[k].size) {
                        if (next[k] and 0xFF == 0) shared.check()
                        val at = m.at[(m.keys[next[k]++] and 0xFFFFFFFFL).toInt()]
                        val si = (at ushr 48).toInt()
                        val sid = sources[si].id
                        val p = lines.read(si, at and 0xFFFFFFFFFFFFL)?.let { parseIndexLine(it) } ?: continue
                        if (p.kind != kind) continue
                        val ref = ref(sid, kind, p.id)
                        val key = "$ref\t${p.groupIndex}"
                        if (ref in taken[k] || !asked[k].add(key)) continue
                        val groups = groupNames.getOrPut("$sid|$kind") { cache.groups(sid, kind) ?: emptyList() }
                        val groupName = groups.getOrNull(p.groupIndex)?.name ?: ""
                        if (!keep(ref, groupName)) continue
                        refs.add(ref)
                        round.add(Line(k, sid, ref, key, p, groupName))
                        val had = synchronized(shown) { shown[key] }
                        if (had != null && had.path == seen[si].path && had.generation == seen[si].generation) {
                            items[key] = had.item
                        } else {
                            wanted.getOrPut(si) { ArrayList() }.add(ItemWant(kind, p.id, p.groupIndex))
                        }
                    }
                }
                if (round.isEmpty()) break
                shared.check()
                for ((si, wants) in wanted) {
                    for (hit in cache.find(sources[si].id, wants)) {
                        // Only the group a line names counts: an item found elsewhere is not that line's.
                        val key = "${hit.ref}\t${hit.groupIndex}"
                        items[key] = hit.item
                        // With the generation from before the read: a write since then asks again.
                        synchronized(shown) { shown[key] = Shown(hit.item, seen[si].path, seen[si].generation) }
                    }
                }
                for (l in round) {
                    val item = items[l.key] ?: continue
                    if (!taken[l.kind].add(l.ref)) continue
                    out[l.kind].add(ItemHit(l.ref, l.p.kind, l.p.name, l.sourceId, l.p.groupIndex, l.groupName, item))
                }
            }
        } finally {
            lines.close()
        }
        return out.flatten()
    }

    /** Reads every index file from the start, in shares of about the same size, one thread each. */
    private fun read(shared: Shared, files: Array<File?>, lengths: LongArray): List<Share> {
        val total = lengths.sum()
        val count = (total / shareMin).coerceIn(1, scanThreads.toLong()).toInt()
        // A share is a stretch of the files laid end to end; the last reads on to the end of the
        // last file, whatever was added to it since.
        val tasks = ArrayList<(Scan) -> Unit>()
        for (share in 0 until count) {
            val from = total * share / count
            val to = if (share == count - 1) Long.MAX_VALUE else total * (share + 1) / count
            tasks.add { scan ->
                var base = 0L
                for ((si, f) in files.withIndex()) {
                    if (f == null) continue
                    val end = base + lengths[si]
                    if (from < end && to > base) {
                        try {
                            scan.file(f, si, maxOf(from - base, 0), if (to >= end) Long.MAX_VALUE else to - base)
                        } catch (e: java.io.IOException) {
                            // The catalog was swapped while it was read: what was found so far stands
                            // for this answer, but is not all a next letter could match.
                            shared.keeping = false
                        }
                    }
                    base = end
                }
            }
        }
        return together(shared, tasks)
    }

    /** Asks the query of the lines the last search kept, on several threads when they are many. */
    private fun again(shared: Shared, kept: List<Kept>): List<Share> {
        val tasks = ArrayList<(Scan) -> Unit>()
        if (kept.sumOf { it.size } < shareMin) {
            tasks.add { scan -> for (lines in kept) scan.kept(lines) }
        } else {
            for (lines in kept) tasks.add { scan -> scan.kept(lines) }
        }
        return together(shared, tasks)
    }

    /**
     * Runs each task with a scan of its own, the last on this thread and the others on the pool,
     * and answers what they found in the tasks' order. When this thread is interrupted (a newer
     * search replaced this one) the others stop within a few thousand lines.
     */
    private fun together(shared: Shared, tasks: List<(Scan) -> Unit>): List<Share> {
        val scans = tasks.map { Scan(shared) }
        var done = false
        try {
            val others = (0 until tasks.size - 1).map { i -> pool.submit(Runnable { tasks[i](scans[i]) }) }
            tasks.last()(scans.last())
            for (other in others) other.get()
            done = true
        } catch (e: ExecutionException) {
            throw e.cause ?: e
        } finally {
            if (!done) shared.stopped = true
        }
        return scans.map { it.found }
    }

    /** Reads lines, of an index file or kept ones, and collects what matches. */
    private class Scan(private val shared: Shared) {
        val found = Share(shared.room)
        private val q = shared.q
        private val probe = q.probeAscii
        private var buf = ByteArray(0)
        private var name = CharArray(512)

        /** Per space of `name`, whether it stands for [JOINTS] and nothing else. */
        private var joints = BooleanArray(512)
        private var lineCount = 0

        /**
         * The lines of `f` that start in [from, to). A share that starts inside the file starts
         * at the first line that begins in it: the byte before `from` tells whether one begins
         * right there.
         */
        fun file(f: File, source: Int, from: Long, to: Long) {
            if (buf.isEmpty()) buf = ByteArray(1 shl 16)
            FileInputStream(f).use { input ->
                var start = maxOf(from - 1, 0) // the file offset of buf[0]
                if (start > 0) input.channel.position(start)
                var skip = from > 0
                var filled = 0
                while (true) {
                    val n = input.read(buf, filled, buf.size - filled)
                    if (n > 0) filled += n
                    var ls = 0
                    while (true) {
                        var le = ls
                        while (le < filled && buf[le] != '\n'.code.toByte()) le++
                        // The last line of the file may come without a line break.
                        if (le == filled && n >= 0) break
                        if (skip) {
                            skip = false
                        } else {
                            if (start + ls >= to) return
                            if (le > ls) line(buf, ls, le, (source.toLong() shl 48) or (start + ls))
                        }
                        if (++lineCount and 0xFFF == 0) shared.check()
                        ls = le + 1
                        if (ls >= filled) break
                    }
                    if (n < 0) return
                    // Keep the unfinished line; a line longer than the buffer gets a bigger one.
                    val rest = (filled - ls).coerceAtLeast(0)
                    if (rest == buf.size) {
                        buf = buf.copyOf(buf.size * 2)
                    } else if (ls > 0) {
                        System.arraycopy(buf, ls, buf, 0, rest)
                        start += ls
                    }
                    filled = rest
                }
            }
        }

        /** Lines an earlier search kept, each still at its place in the index. */
        fun kept(lines: Kept) {
            val bytes = lines.bytes
            var ls = 0
            for (i in 0 until lines.n) {
                var le = ls
                while (bytes[le] != '\n'.code.toByte()) le++
                line(bytes, ls, le, lines.at[i])
                if (++lineCount and 0xFFF == 0) shared.check()
                ls = le + 1
            }
        }

        private fun line(bytes: ByteArray, from: Int, to: Int, place: Long) {
            val tab = '\t'.code.toByte()
            var a = from
            while (a < to && bytes[a] != tab) a++
            var b = a + 1
            while (b < to && bytes[b] != tab) b++
            var c = b + 1
            while (c < to && bytes[c] != tab) c++
            if (c >= to) return
            if (probe != null && lacksProbe(bytes, c + 1, to, probe)) return
            val kind = kindOf(bytes, from, a)
            if (kind < 0) return
            val len = foldName(bytes, c + 1, to)
            val score = score(name, len, joints, q)
            if (score == 0) return
            if (score >= TOGETHER) {
                if (score >= STRONG && !shared.anyStrong) shared.anyStrong = true
                found.near[kind].add(score, len, place)
            } else if (score != HELD && !shared.anyStrong) {
                found.loose[kind].add(score, len, place)
            }
            // The next query, a letter longer, can only match lines that did not score 0.
            val kept = found.kept ?: return
            if (!shared.keeping || !kept.add(bytes, from, to, place)) {
                shared.keeping = false
                found.kept = null
            }
        }

        /**
         * True when the name at bytes[from, to) is all ASCII and does not hold the probe, whatever
         * the case of its letters, not even over words written together ([joined]). Folding such
         * a name changes its letters' case and its punctuation only, so it cannot match, and most
         * lines of an index are left at that: one pass over the bytes, nothing folded. A name
         * with any other byte answers false and is folded and scored.
         */
        private fun lacksProbe(bytes: ByteArray, from: Int, to: Int, probe: ByteArray): Boolean {
            val first = probe[0].toInt().toChar()
            val last = to - probe.size
            var i = from
            while (i < to) {
                val b = bytes[i].toInt()
                if (b < 0) return false
                if (i <= last && ascii[b] == first) {
                    var j = 1
                    var k = i + 1
                    while (j < probe.size && k < to) {
                        val next = bytes[k].toInt()
                        if (next < 0) return false
                        val ch = ascii[next]
                        if (ch.code == probe[j].toInt()) {
                            j++
                        } else if (ch != ' ' || i > from && ascii[bytes[i - 1].toInt()] != ' ') {
                            break // another letter, or a gap in a match that began inside a word
                        }
                        k++
                    }
                    if (j == probe.size) return false
                }
                i++
            }
            return true
        }

        private fun kindOf(bytes: ByteArray, from: Int, to: Int): Int {
            for ((k, kindName) in kindNames.withIndex()) {
                if (kindName.size != to - from) continue
                var same = true
                for (i in kindName.indices) if (bytes[from + i] != kindName[i]) same = false
                if (same) return k
            }
            return -1
        }

        /**
         * Folds the UTF-8 name at bytes[from, to) into `name` as " normalized name " and marks its
         * `joints`; its length.
         */
        private fun foldName(bytes: ByteArray, from: Int, to: Int): Int {
            val need = (to - from) * 2 + 2
            if (name.size < need) {
                name = CharArray(need)
                joints = BooleanArray(need)
            }
            val out = name
            val joint = joints
            var n = 0
            joint[n] = false
            out[n++] = ' '
            var i = from
            while (i < to) {
                val b = bytes[i].toInt()
                if (b >= 0) {
                    i++
                    val ch = ascii[b]
                    if (ch != ' ') {
                        out[n++] = ch
                    } else if (out[n - 1] != ' ') {
                        joint[n] = asciiJoint[b]
                        out[n++] = ch
                    } else if (!asciiJoint[b]) {
                        joint[n - 1] = false
                    }
                    continue
                }
                // A UTF-8 sequence of 2 to 4 bytes; a broken one counts as one unknown character.
                val size = when {
                    b and 0xE0 == 0xC0 -> 2
                    b and 0xF0 == 0xE0 -> 3
                    b and 0xF8 == 0xF0 -> 4
                    else -> 1
                }
                var cp = 0xFFFD
                if (size > 1 && i + size <= to) {
                    cp = b and (0xFF shr (size + 1))
                    for (j in 1 until size) cp = (cp shl 6) or (bytes[i + j].toInt() and 0x3F)
                    i += size
                } else {
                    i++
                }
                val lower = Character.toLowerCase(cp)
                val f = folded(cp) ?: folded(lower)
                if (f != null) {
                    for (ch in f) {
                        if (ch != ' ') {
                            out[n++] = ch
                        } else if (out[n - 1] != ' ') {
                            joint[n] = cp.toChar() in JOINTS
                            out[n++] = ch
                        } else if (cp.toChar() !in JOINTS) {
                            joint[n - 1] = false
                        }
                    }
                } else if (Character.isValidCodePoint(lower)) {
                    n += Character.toChars(lower, out, n)
                }
            }
            if (out[n - 1] != ' ') out[n++] = ' '
            // The end of the name ends its last word, whatever was written there.
            joint[n - 1] = false
            return n
        }
    }

    /** Reads single lines of the index files again, by offset. */
    private class LineReader(private val files: Array<File?>) {
        private val open = arrayOfNulls<RandomAccessFile>(files.size)
        private var buf = ByteArray(512)

        fun read(source: Int, offset: Long): String? = try {
            val raf = open[source] ?: RandomAccessFile(files[source] ?: return null, "r").also { open[source] = it }
            raf.seek(offset)
            var filled = 0
            var end = -1
            while (end < 0) {
                if (filled == buf.size) buf = buf.copyOf(buf.size * 2)
                val n = raf.read(buf, filled, buf.size - filled)
                if (n <= 0) break
                for (i in filled until filled + n) {
                    if (buf[i] == '\n'.code.toByte()) {
                        end = i
                        break
                    }
                }
                filled += n
            }
            String(buf, 0, if (end < 0) filled else end, Charsets.UTF_8)
        } catch (e: java.io.IOException) {
            null
        }

        fun close() {
            for (raf in open) {
                try {
                    raf?.close()
                } catch (e: java.io.IOException) {
                    // Nothing was written.
                }
            }
        }
    }
}
