// Reads by id (docs/design.md, Cache, Reads by id): how Cache.find gets a handful of titles
// without decoding their group files and without reading search.txt from the start.
//
// IdIndex is `ids.idx` beside search.txt: one 16-byte record per search.txt line, grouped by the
// top bits of a hash of the line's kind and id, so an id is found with two short reads. A record
// holds the group index and how far into its group's lines the line stood, which is close to how
// far into the group file the item stands. It is built from search.txt alone (at a sync's commit,
// or by the first read that finds none, as for a cache an earlier version wrote), names the
// search.txt bytes it covers, and lines appended since (on-demand groups) are read as a tail.
//
// ItemSlices cuts single items out of a group file: it looks for `{"id":"<id>"` near where the
// record says, then further out, then in the whole file, and hands back the bytes of that one
// object. `id` is the first key the encoder writes and a quote inside a JSON string is always
// escaped, so those bytes can only be the start of an item.
package com.philly.tsrustiptv.core

import kotlinx.serialization.builtins.serializer
import java.io.Closeable
import java.io.DataOutputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileNotFoundException
import java.io.FileOutputStream
import java.io.RandomAccessFile
import java.nio.ByteBuffer

/**
 * One id being looked for. `kind` is the position in [Kind.catalog]; `hint` the index of the group
 * the asker names, or -1; `strict` asks for the item in that group and no other.
 */
internal class IdAsk(val kind: Int, val id: String, val hint: Int = -1, val strict: Boolean = false) {
    val idBytes: ByteArray = id.toByteArray(Charsets.UTF_8)
    val hash: Long = IdIndex.hash(kind, idBytes, 0, idBytes.size)

    /** Where search.txt lists it. */
    val spots = ArrayList<IdIndex.Spot>()

    /** The groups to read it from, in order. */
    var tries: List<IdIndex.Spot> = emptyList()
    var item: CatalogItem? = null
    var group = -1

    /** Answered for good without an item: the named group was looked through. */
    var settled = false
}

internal object IdIndex {
    const val NAME = "ids.idx"

    /** Appended search.txt lines read one by one before the index is built again. */
    const val TAIL_MAX = 256 * 1024L

    private const val MAGIC = 0x54534944
    private const val VERSION = 1

    // magic, version, the search.txt bytes covered (long), their edge hash (long), records, bucket bits
    private const val HEADER = 32
    private const val RECORD = 16
    private const val EDGE = 4096
    private const val GROUP_MASK = 0x3FFFFFFF

    /** search.txt bytes per partition of a build: what is sorted in memory at once. */
    private const val PART_BYTES = 2L shl 20

    /** The buffer of each spool file of a build. */
    private const val SPOOL = 1 shl 14

    /** Group indexes past this get no place in their group (the read then looks through the file). */
    private const val ORDINAL_GROUPS = 1 shl 16

    private const val TAB = '\t'.code.toByte()
    private const val NL = '\n'.code.toByte()
    private val kinds = Kind.catalog.map { it.toByteArray(Charsets.UTF_8) }

    /**
     * A line of search.txt for an id: its group, and `frac`, the share of the group's lines before
     * it scaled to 2^31 (-1 when unknown).
     */
    class Spot(val group: Int, val frac: Int)

    /** FNV-1a over the kind and the id's bytes, then mixed so the top bits spread. */
    fun hash(kind: Int, b: ByteArray, from: Int, to: Int): Long {
        var h = (0xcbf29ce484222325UL.toLong() xor kind.toLong()) * 0x100000001b3L
        for (i in from until to) h = (h xor (b[i].toLong() and 0xFF)) * 0x100000001b3L
        h = (h xor (h ushr 33)) * 0xff51afd7ed558ccdUL.toLong()
        h = (h xor (h ushr 33)) * 0xc4ceb9fe1a85ec53UL.toLong()
        return h xor (h ushr 33)
    }

    private fun interface Line {
        fun line(buf: ByteArray, kind: Int, idFrom: Int, idTo: Int, group: Int)
    }

    /** The lines of search.txt in [from, to), without a String per line. */
    private fun lines(search: File, from: Long, to: Long, each: Line) {
        FileInputStream(search).use { input ->
            // Not through the channel: that one closes itself under a thread a cancelled caller interrupted.
            var skip = from
            while (skip > 0) skip -= input.skip(skip).also { if (it <= 0) return }
            var buf = ByteArray(1 shl 16)
            var filled = 0
            var left = to - from
            while (true) {
                val n = if (left > 0) input.read(buf, filled, minOf((buf.size - filled).toLong(), left).toInt()) else -1
                if (n > 0) {
                    filled += n
                    left -= n
                }
                var ls = 0
                while (ls < filled) {
                    var le = ls
                    while (le < filled && buf[le] != NL) le++
                    // The last line of the range may come without a line break.
                    if (le == filled && n >= 0) break
                    if (le > ls) line(buf, ls, le, each)
                    ls = le + 1
                }
                if (n < 0) return
                // Keep the unfinished line; a line longer than the buffer gets a bigger one.
                val rest = (filled - ls).coerceAtLeast(0)
                if (rest == buf.size) buf = buf.copyOf(buf.size * 2) else if (ls > 0) System.arraycopy(buf, ls, buf, 0, rest)
                filled = rest
            }
        }
    }

    /** kind \t id \t groupIndex \t name, as [parseIndexLine] reads it. */
    private fun line(buf: ByteArray, from: Int, to: Int, each: Line) {
        var a = from
        while (a < to && buf[a] != TAB) a++
        var b = a + 1
        while (b < to && buf[b] != TAB) b++
        var c = b + 1
        while (c < to && buf[c] != TAB) c++
        if (a == from || c >= to || b == a + 1) return
        var kind = kinds.size - 1
        while (kind >= 0 && !same(buf, from, a, kinds[kind])) kind--
        if (kind < 0) return
        // Anything but a number reads as group 0, as in parseIndexLine.
        var group = 0L
        for (i in b + 1 until c) {
            val d = buf[i] - '0'.code
            if (d !in 0..9) {
                group = 0
                break
            }
            group = group * 10 + d
            if (group > GROUP_MASK) return
        }
        each.line(buf, kind, a + 1, b, group.toInt())
    }

    /** True when buf[from, to) is `bytes`. */
    private fun same(buf: ByteArray, from: Int, to: Int, bytes: ByteArray): Boolean {
        if (to - from != bytes.size) return false
        for (i in bytes.indices) if (buf[from + i] != bytes[i]) return false
        return true
    }

    /** A hash of the last bytes of search.txt before `covered`: tells an appended file from another one. */
    private fun edge(search: File, covered: Long): Long {
        val from = (covered - EDGE).coerceAtLeast(0)
        val bytes = ByteArray((covered - from).toInt())
        RandomAccessFile(search, "r").use {
            it.seek(from)
            it.readFully(bytes)
        }
        var h = 0xcbf29ce484222325UL.toLong()
        for (x in bytes) h = (h xor (x.toLong() and 0xFF)) * 0x100000001b3L
        return h
    }

    /** The smallest power of two that is at least `n`, as its exponent, within `min..max`. */
    private fun bitsFor(n: Long, min: Int, max: Int): Int {
        var bits = min
        while (bits < max && (1L shl bits) < n) bits++
        return bits
    }

    /**
     * Writes the index of `search` to `out`. The records are spooled to a few files by the top bits
     * of their hash and each of those is put in bucket order in memory, so a build holds a share of
     * the lines at a time however long search.txt is. False, and no file, when a write failed.
     */
    fun build(search: File, out: File): Boolean {
        val dir = out.parentFile ?: return false
        val length = search.length()
        // About 16 records to a bucket at 40 bytes a line; a short line only makes buckets fuller.
        val bits = bitsFor(length / 640, 4, 18)
        val buckets = 1 shl bits
        val partBits = minOf(bitsFor((length + PART_BYTES - 1) / PART_BYTES, 0, 6), bits)
        val parts = 1 shl partBits
        val spools = Array(parts) { File(dir, "ids.tmp$it") }
        val tmp = File(dir, "ids.tmp")
        try {
            val starts = IntArray(buckets + 1)
            val ordinals = Array(kinds.size) { IntArray(64) }
            var count = 0
            val outs = spools.map { FileOutputStream(it) }
            try {
                val pending = Array(parts) { ByteBuffer.allocate(SPOOL) }
                lines(search, 0, length) { buf, kind, idFrom, idTo, group ->
                    val h = hash(kind, buf, idFrom, idTo)
                    var ordinal = -1
                    if (group < ORDINAL_GROUPS) {
                        if (group >= ordinals[kind].size) ordinals[kind] = ordinals[kind].copyOf(maxOf(group + 1, ordinals[kind].size * 2))
                        ordinal = ordinals[kind][group]++
                    }
                    starts[(h ushr (64 - bits)).toInt()]++
                    val part = if (partBits == 0) 0 else (h ushr (64 - partBits)).toInt()
                    val o = pending[part]
                    if (o.remaining() < RECORD) {
                        outs[part].write(o.array(), 0, o.position())
                        o.clear()
                    }
                    o.putLong(h).putInt((kind shl 30) or group).putInt(ordinal)
                    count++
                }
                for (part in 0 until parts) outs[part].write(pending[part].array(), 0, pending[part].position())
            } finally {
                outs.forEach { it.close() }
            }
            // Counts become each bucket's first record.
            var sum = 0
            for (i in 0 until buckets) {
                val n = starts[i]
                starts[i] = sum
                sum += n
            }
            starts[buckets] = sum
            DataOutputStream(FileOutputStream(tmp).buffered(1 shl 16)).use { o ->
                o.writeInt(MAGIC)
                o.writeInt(VERSION)
                o.writeLong(length)
                o.writeLong(edge(search, length))
                o.writeInt(count)
                o.writeInt(bits)
                for (v in starts) o.writeInt(v)
                val perPart = buckets / parts
                for (p in 0 until parts) {
                    val raw = spools[p].readBytes()
                    val first = p * perPart
                    val base = starts[first]
                    val placed = IntArray(perPart)
                    val sorted = ByteArray(raw.size)
                    val src = ByteBuffer.wrap(raw)
                    val dst = ByteBuffer.wrap(sorted)
                    var i = 0
                    while (i < raw.size) {
                        val h = src.getLong(i)
                        val kg = src.getInt(i + 8)
                        val ordinal = src.getInt(i + 12)
                        val bucket = (h ushr (64 - bits)).toInt()
                        val at = (starts[bucket] - base + placed[bucket - first]++) * RECORD
                        val of = if (ordinal < 0) 0 else ordinals[kg ushr 30][kg and GROUP_MASK]
                        dst.putLong(at, h)
                        dst.putInt(at + 8, kg)
                        dst.putInt(at + 12, if (of <= 0) -1 else ((ordinal.toLong() shl 31) / of).toInt())
                        i += RECORD
                    }
                    o.write(sorted)
                }
            }
            out.delete()
            return tmp.renameTo(out)
        } catch (e: Exception) {
            return false
        } finally {
            spools.forEach { it.delete() }
            tmp.delete()
        }
    }

    /**
     * The index of `search` ready to answer, or null when there is none, it is of another
     * search.txt, or too much was appended since it was built: build it and open again.
     * `checked`: nothing was written since the index was last found to be of this search.txt, so
     * the bytes of search.txt are not read for that again.
     */
    fun open(search: File, index: File, checked: Boolean): Reader? {
        val length = search.length()
        val raf = try {
            RandomAccessFile(index, "r")
        } catch (e: FileNotFoundException) {
            return null
        }
        var reader: Reader? = null
        try {
            if (raf.length() < HEADER) return null
            val head = ByteArray(HEADER)
            raf.readFully(head)
            val bb = ByteBuffer.wrap(head)
            val covered = bb.getLong(8)
            val count = bb.getInt(24)
            val bits = bb.getInt(28)
            if (bb.getInt(0) != MAGIC || bb.getInt(4) != VERSION || bits !in 4..18 || count < 0) return null
            if (covered < 0 || covered > length || length - covered > TAIL_MAX) return null
            if (raf.length() != HEADER + 4L * ((1 shl bits) + 1) + count.toLong() * RECORD) return null
            if (!checked && edge(search, covered) != bb.getLong(16)) return null
            reader = Reader(search, raf, covered, length, count, bits)
            return reader
        } finally {
            if (reader == null) raf.close()
        }
    }

    class Reader internal constructor(
        private val search: File,
        private val raf: RandomAccessFile,
        private val covered: Long,
        private val length: Long,
        private val count: Int,
        private val bits: Int,
    ) : Closeable {
        private val records = HEADER + 4L * ((1 shl bits) + 1)
        private var buf = ByteArray(1024)

        /** Fills each ask's `spots`: its records, then the lines appended since the build. */
        fun lookup(asks: Collection<IdAsk>) {
            for (a in asks) {
                raf.seek(HEADER + 4L * (a.hash ushr (64 - bits)).toInt())
                raf.readFully(buf, 0, 8)
                val range = ByteBuffer.wrap(buf, 0, 8)
                val from = range.getInt(0)
                val to = range.getInt(4)
                if (from < 0 || to <= from || to > count) continue
                val size = (to - from) * RECORD
                if (buf.size < size) buf = ByteArray(size)
                raf.seek(records + from.toLong() * RECORD)
                raf.readFully(buf, 0, size)
                val bucket = ByteBuffer.wrap(buf, 0, size)
                var i = 0
                while (i < size) {
                    val kg = bucket.getInt(i + 8)
                    if (bucket.getLong(i) == a.hash && kg ushr 30 == a.kind) a.spots.add(Spot(kg and GROUP_MASK, bucket.getInt(i + 12)))
                    i += RECORD
                }
            }
            if (length > covered) scan(search, covered, length, asks)
        }

        override fun close() = raf.close()
    }

    /** Fills `spots` from the lines of search.txt in [from, to) themselves. */
    fun scan(search: File, from: Long, to: Long, asks: Collection<IdAsk>) {
        val byHash = HashMap<Long, ArrayList<IdAsk>>()
        for (a in asks) byHash.getOrPut(a.hash) { ArrayList() }.add(a)
        lines(search, from, to) { buf, kind, idFrom, idTo, group ->
            val asked = byHash[hash(kind, buf, idFrom, idTo)] ?: return@lines
            for (a in asked) if (a.kind == kind && same(buf, idFrom, idTo, a.idBytes)) a.spots.add(Spot(group, -1))
        }
    }
}

/** One group file open to read single items out of it. */
internal class ItemSlices(file: File, private var buf: ByteArray) : Closeable {
    private val raf = RandomAccessFile(file, "r")
    private val length: Long = raf.length()

    /** The file offset of buf[0], and how much of buf is the file. */
    private var at = 0L
    private var filled = 0

    /**
     * True when the file is a list of objects as the cache's encoder writes them, `id` first: only
     * then does an item [find] did not find mean an item the file does not hold.
     */
    fun plain(): Boolean {
        if (length < START.size) return false
        load(0, START.size.toLong())
        return START.indices.all { buf[(0 - at).toInt() + it] == START[it] }
    }

    private fun load(from: Long, to: Long) {
        if (from >= at && to <= at + filled) return
        val size = (to - from).toInt()
        if (buf.size < size) buf = ByteArray(maxOf(size, CHUNK))
        raf.seek(from)
        raf.readFully(buf, 0, size)
        at = from
        filled = size
    }

    /** Reads the whole file at once when `asks` single reads would read about as much. */
    fun preload(asks: Int) {
        if (length <= PRELOAD_MAX && asks.toLong() * 2 * NEAR >= length) load(0, length)
    }

    /**
     * The JSON text of the item whose bytes start with `needle` ([needle]), or null when the file
     * holds none. `frac` is where to look first ([IdIndex.Spot.frac]), -1 for no idea.
     */
    fun find(needle: ByteArray, frac: Int): String? {
        var p = -1L
        if (frac >= 0 && length > 2 * NEAR) {
            val guess = (length * frac) ushr 31
            p = search(needle, guess - NEAR, guess + NEAR)
            if (p < 0 && length > 2 * FAR) p = search(needle, guess - FAR, guess + FAR)
        }
        if (p < 0) p = search(needle, 0, length)
        return if (p < 0) null else slice(p)
    }

    /** The offset of the first item in [from, to) that starts with `needle`, or -1. */
    private fun search(needle: ByteArray, from: Long, to: Long): Long {
        var pos = from.coerceAtLeast(0)
        val end = to.coerceAtMost(length)
        // A match is the needle and the byte that ends the id's value.
        val need = needle.size + 1
        val first = needle[0]
        while (pos < end) {
            val stop = minOf(length, end + need - 1, pos + CHUNK)
            if (stop - pos < need) return -1
            load(pos, stop)
            val last = (minOf(stop - need, end - 1) - at).toInt()
            var i = (pos - at).toInt()
            while (i <= last) {
                if (buf[i] == first && matches(i, needle)) return at + i
                i++
            }
            pos = at + last + 1
        }
        return -1
    }

    private fun matches(i: Int, needle: ByteArray): Boolean {
        for (k in 1 until needle.size) if (buf[i + k] != needle[k]) return false
        val next = buf[i + needle.size]
        return next == ','.code.toByte() || next == '}'.code.toByte()
    }

    /** The object that starts at file offset `p`, read on until its closing brace. */
    private fun slice(p: Long): String? {
        var stop = if (p >= at && p < at + filled) at + filled else minOf(length, p + 4096)
        while (true) {
            load(p, stop)
            val from = (p - at).toInt()
            val end = objectEnd(from, (stop - at).toInt())
            if (end > 0) return String(buf, from, end - from, Charsets.UTF_8)
            if (stop >= length || stop - p >= SLICE_MAX) return null
            stop = minOf(length, p + maxOf(4096, (stop - p) * 4))
        }
    }

    /** The index after the brace that closes the object at `from`, or -1 when `to` comes first. */
    private fun objectEnd(from: Int, to: Int): Int {
        var depth = 0
        var inString = false
        var escaped = false
        for (i in from until to) {
            val b = buf[i].toInt()
            if (inString) {
                if (escaped) escaped = false else if (b == '\\'.code) escaped = true else if (b == '"'.code) inString = false
            } else if (b == '"'.code) {
                inString = true
            } else if (b == '{'.code) {
                depth++
            } else if (b == '}'.code && --depth == 0) {
                return i + 1
            }
        }
        return -1
    }

    override fun close() = raf.close()

    companion object {
        private val START = "[{\"id\":".toByteArray()

        /** How much of a file is read at a time; the size of the buffer a reader is given. */
        const val CHUNK = 1 shl 16

        /** How far around the expected place an item is looked for first, then second. */
        private const val NEAR = 8 * 1024L
        private const val FAR = 128 * 1024L
        private const val PRELOAD_MAX = 1L shl 20
        private const val SLICE_MAX = 1L shl 20

        /** What an item with this id starts with in a group file. */
        fun needle(id: String): ByteArray =
            ("{\"id\":" + Model.json.encodeToString(String.serializer(), id)).toByteArray(Charsets.UTF_8)
    }
}
