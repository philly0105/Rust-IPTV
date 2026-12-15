// Search matching and ranking (home area), a port of roku/app/components/lib/Search.brs. The
// Catalog calls CatalogSearch for `Catalog.search`; keep the object's name.
//
// Matching ports the desktop core's search: every query word must start a word of the name
// (word-prefix match); when no item of any kind matches that way, names that merely contain every
// word are returned instead. Ranking is in tiers (see [CatalogSearch.score]); ties go to the
// shorter name, then to catalog order. Names and queries are compared lowercased, with Latin
// accents folded and punctuation turned into single spaces ([CatalogSearch.normalize]).
//
// Each source's search.txt (Cache.kt: kind \t id \t groupIndex \t name) is read as a byte stream
// and each name is folded into one reused buffer, so a line costs no allocation until it matches;
// a match keeps only its rank and where its line starts. The lines of the best matches are read
// again at the end and their items come from the group files, the last few of which stay in
// memory between searches (typing a longer query usually asks for the same groups).
package com.philly.tsrustiptv.core

import java.io.File
import java.io.FileInputStream
import java.io.RandomAccessFile

object CatalogSearch : SearchEngine {

    // ---- text ------------------------------------------------------------------------------------

    /** Letters folded to ASCII and the punctuation outside ASCII that names often hold. */
    private val foldPairs = listOf(
        "àáâãäåāăąÀÁÂÃÄÅĀĂĄ" to "a", "çćčÇĆČ" to "c", "ďđĎĐ" to "d", "èéêëēėęěÈÉÊËĒĖĘĚ" to "e",
        "ğĞ" to "g", "ìíîïīıįÌÍÎÏĪİĮ" to "i", "łľŁĽ" to "l", "ñńňÑŃŇ" to "n",
        "òóôõöøōőÒÓÔÕÖØŌŐ" to "o", "řŘ" to "r", "śšşșŚŠŞȘ" to "s", "ťţțŤŢȚ" to "t",
        "ùúûüūůűųÙÚÛÜŪŮŰŲ" to "u", "ýÿÝŸ" to "y", "źżžŹŻŽ" to "z", "ßẞ" to "ss", "æÆ" to "ae",
        "œŒ" to "oe", "‘’‚‛“”„«»‹›–—―•·…★☆♦♥™®©°" to " ",
    )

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
        internal val probeChars = probe.toCharArray()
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
     *     1  every word is somewhere in the name (only used when nothing scores 40 or more)
     */
    fun score(name: String, q: Query): Int = score(name.toCharArray(), name.length, q)

    internal fun score(name: CharArray, len: Int, q: Query): Int {
        if (indexOf(name, len, q.probeChars) < 0) return 0
        var prefixAll = true
        var wholeAll = true
        for (w in q.words) {
            if (indexOf(name, len, w.plain) < 0) return 0
            if (indexOf(name, len, w.start) < 0) {
                prefixAll = false
            } else if (wholeAll && indexOf(name, len, w.whole) < 0) {
                wholeAll = false
            }
        }
        if (!prefixAll) return 1
        if (len == q.whole.size && startsWith(name, len, q.whole)) return 100
        val score = if (wholeAll) 50 else 40
        if (startsWith(name, len, q.spaced)) return score + 35
        if (indexOf(name, len, q.spaced) >= 0) return score + 15
        return score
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

    /** The matches of one kind: rank keys (their low 32 bits index `at`) and where each line is. */
    private class Matches {
        var keys = LongArray(64)

        /** The source's position in the list (high 16 bits) and the line's offset in its file. */
        var at = LongArray(64)
        var n = 0

        fun add(score: Int, nameLen: Int, source: Int, offset: Long) {
            if (n == keys.size) {
                keys = keys.copyOf(n * 2)
                at = at.copyOf(n * 2)
            }
            keys[n] = rankKey(score, nameLen, n)
            at[n] = (source.toLong() shl 48) or offset
            n++
        }
    }

    override fun search(
        query: String,
        sources: List<Source>,
        limit: Int,
        cache: Cache,
        keep: (ref: String, groupName: String) -> Boolean,
    ): List<ItemHit> {
        val q = query(query) ?: return emptyList()
        if (limit <= 0) return emptyList()
        val strong = List(kindNames.size) { Matches() }
        val loose = List(kindNames.size) { Matches() }
        val scan = Scan(q, strong, loose)
        val files = arrayOfNulls<File>(sources.size)
        for ((si, source) in sources.withIndex()) {
            // A source without meta.json has no (whole) catalog.
            if (source.id.isEmpty() || !cache.hasCatalog(source.id)) continue
            val f = cache.file(source.id, "search.txt")
            if (!f.isFile) continue
            files[si] = f
            try {
                scan.file(f, si)
            } catch (e: java.io.IOException) {
                // The catalog was swapped while it was read: what was found so far stands.
            }
        }
        val found = if (scan.anyStrong) strong else loose
        val out = ArrayList<ItemHit>()
        val lines = LineReader(files)
        val groupNames = HashMap<String, List<Group>>()
        try {
            for ((k, kind) in Kind.catalog.withIndex()) {
                val m = found[k]
                m.keys.sort(0, m.n)
                var taken = 0
                // An item listed in two groups (groups fetched one by one) is one result.
                val seen = HashSet<String>()
                for (i in 0 until m.n) {
                    if (taken >= limit) break
                    val at = m.at[(m.keys[i] and 0xFFFFFFFFL).toInt()]
                    val si = (at ushr 48).toInt()
                    val sid = sources[si].id
                    val p = lines.read(si, at and 0xFFFFFFFFFFFFL)?.let { parseIndexLine(it) } ?: continue
                    if (p.kind != kind) continue
                    val item = group(cache, sid, kind, p.groupIndex)?.byId?.get(p.id) ?: continue
                    val ref = ref(sid, kind, p.id)
                    if (ref in seen) continue
                    val groups = groupNames.getOrPut("$sid|$kind") { cache.groups(sid, kind) ?: emptyList() }
                    val groupName = groups.getOrNull(p.groupIndex)?.name ?: ""
                    if (!keep(ref, groupName)) continue
                    seen.add(ref)
                    out.add(ItemHit(ref, kind, p.name, sid, p.groupIndex, groupName, item))
                    taken++
                }
            }
        } finally {
            lines.close()
        }
        return out
    }

    /** Reads index files and collects what matches. */
    private class Scan(private val q: Query, private val strong: List<Matches>, private val loose: List<Matches>) {
        var anyStrong = false
        private var buf = ByteArray(1 shl 16)
        private var name = CharArray(512)

        fun file(f: File, source: Int) {
            FileInputStream(f).use { input ->
                var start = 0L // the file offset of buf[0]
                var filled = 0
                var lineCount = 0
                while (true) {
                    val n = input.read(buf, filled, buf.size - filled)
                    if (n > 0) filled += n
                    var ls = 0
                    while (true) {
                        var le = ls
                        while (le < filled && buf[le] != '\n'.code.toByte()) le++
                        // The last line of the file may come without a line break.
                        if (le == filled && n >= 0) break
                        if (le > ls) line(ls, le, source, start + ls)
                        if (++lineCount and 0xFFF == 0 && Thread.currentThread().isInterrupted) throw InterruptedException()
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

        private fun line(from: Int, to: Int, source: Int, offset: Long) {
            val tab = '\t'.code.toByte()
            var a = from
            while (a < to && buf[a] != tab) a++
            var b = a + 1
            while (b < to && buf[b] != tab) b++
            var c = b + 1
            while (c < to && buf[c] != tab) c++
            if (c >= to) return
            val kind = kindOf(from, a)
            if (kind < 0) return
            val len = foldName(c + 1, to)
            val score = score(name, len, q)
            if (score > 1) {
                anyStrong = true
                strong[kind].add(score, len, source, offset)
            } else if (score == 1 && !anyStrong) {
                loose[kind].add(score, len, source, offset)
            }
        }

        private fun kindOf(from: Int, to: Int): Int {
            for ((k, bytes) in kindNames.withIndex()) {
                if (bytes.size != to - from) continue
                var same = true
                for (i in bytes.indices) if (buf[from + i] != bytes[i]) same = false
                if (same) return k
            }
            return -1
        }

        /** Folds the UTF-8 name at buf[from, to) into `name` as " normalized name "; its length. */
        private fun foldName(from: Int, to: Int): Int {
            val need = (to - from) * 2 + 2
            if (name.size < need) name = CharArray(need)
            val out = name
            var n = 0
            out[n++] = ' '
            var i = from
            while (i < to) {
                val b = buf[i].toInt()
                if (b >= 0) {
                    i++
                    val ch = ascii[b]
                    if (ch != ' ' || out[n - 1] != ' ') out[n++] = ch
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
                    for (j in 1 until size) cp = (cp shl 6) or (buf[i + j].toInt() and 0x3F)
                    i += size
                } else {
                    i++
                }
                val lower = Character.toLowerCase(cp)
                val f = folded(cp) ?: folded(lower)
                if (f != null) {
                    for (ch in f) if (ch != ' ' || out[n - 1] != ' ') out[n++] = ch
                } else if (Character.isValidCodePoint(lower)) {
                    n += Character.toChars(lower, out, n)
                }
            }
            if (out[n - 1] != ' ') out[n++] = ' '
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

    // ---- open groups -----------------------------------------------------------------------------

    /** A group file held in memory: its items by id. `stamp` tells a rewritten file apart. */
    internal class OpenGroup(val key: String, val stamp: Long, val byId: Map<String, CatalogItem>, val size: Int)

    private const val MAX_GROUPS = 24

    /** Items the open groups may hold in all: one huge M3U group counts for what it holds. */
    private const val MAX_GROUP_ITEMS = 20000

    private val openGroups = ArrayList<OpenGroup>()

    /** A group's items from the last few group files opened, or null when it isn't cached. */
    private fun group(cache: Cache, sourceId: String, kind: String, groupIndex: Int): OpenGroup? {
        val f = cache.file(sourceId, "$kind-g-$groupIndex.json")
        val key = f.path
        val stamp = f.lastModified() xor (f.length() shl 40)
        synchronized(openGroups) {
            val at = openGroups.indexOfFirst { it.key == key }
            if (at >= 0) {
                val entry = openGroups.removeAt(at)
                if (entry.stamp == stamp) {
                    openGroups.add(0, entry)
                    return entry
                }
            }
        }
        val items = cache.items(sourceId, kind, groupIndex) ?: return null
        val entry = OpenGroup(key, stamp, items.associateBy { it.id }, items.size)
        synchronized(openGroups) {
            openGroups.removeAll { it.key == key }
            openGroups.add(0, entry)
            trimGroups(openGroups, MAX_GROUPS, MAX_GROUP_ITEMS)
        }
        return entry
    }

    /** Drops the least recently used groups past `maxGroups` or `maxItems` items; the newest stays. */
    internal fun trimGroups(list: MutableList<OpenGroup>, maxGroups: Int, maxItems: Int) {
        var total = list.sumOf { it.size }
        while (list.size > 1 && (list.size > maxGroups || total > maxItems)) {
            total -= list.removeAt(list.size - 1).size
        }
    }
}
