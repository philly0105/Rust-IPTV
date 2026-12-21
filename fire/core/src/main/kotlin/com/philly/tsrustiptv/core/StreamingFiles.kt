// The Streaming index on disk (streaming area, contract B 4.1 and 4.2): the formats of a source's
// part and of a merged generation, where each file lives, and the readers the queries use.
//
// Under the cache root:
//   {source}/svc-part/stamp.json          PartStamp: what the part was built from
//   {source}/svc-part/c-{key}.bin         one matched category's copies (PartCopy), sorted by f
//   {source}/svc-part/stamp.tmp           a stamp on its way to replace stamp.json
//   ~services/current.txt                 "g{n}": the generation readers use
//   ~services/g{n}/summary.json           IndexSummary, kept in memory by the index
//   ~services/g{n}/s-{service}/titles.jsonl        TitleRow lines
//   ~services/g{n}/s-{service}/orders.bin          every order of the service, one after another:
//                                                  Int byte offsets into titles.jsonl
//   ~services/g{n}/refs.bin, keys.bin     13-byte records sorted by hash, then service
//   ~services/g{n}/damaged                present when a reader found the generation's files damaged
//   ~services/g{n}.tmp/                   a generation being built
//
// A copies file is named by a hash of what its copies were made from (the category's items file,
// byte for byte, and the names the language rule reads), so a category whose items come back the
// same after a sync keeps its file and is not read through the title rules again.
//
// Every file is synced to disk before anything that vouches for it is written: a part's copies
// files before its stamp, a generation's files before current.txt names it. A power cut can then
// lose only work that nothing points at yet.
//
// A titles.jsonl line is at most TITLE_LINE_WRITE_MAX bytes (48 KB), its newline included, and the
// reader reads up to TITLE_LINE_MAX (64 KB). The build cuts what a line carries to get there
// (TitleBounds in StreamingBuild.kt): names and keys to 512 bytes, posters over 1 KB, ratings over
// 32 bytes and items with ids over 256 bytes left out, and at most 32 copies per title.
//
// "~services" can never be a source folder: safeName writes "~" only before two hex digits.
package com.philly.tsrustiptv.core

import kotlinx.serialization.Serializable
import java.io.ByteArrayOutputStream
import java.io.Closeable
import java.io.DataInput
import java.io.DataOutput
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.io.RandomAccessFile

/**
 * Goes up whenever a file format below changes; a generation or part of another version is rebuilt.
 * 3: parts and lines carry the values TitleBounds cut, and keys.bin hashes the cut key.
 * 4: a part is one copies file per category, named by what it was made from, and a service's
 * orders are one file.
 */
const val STREAMING_INDEX_VERSION = 4

/** svc-part/stamp.json: what one source's part was built from. */
@Serializable
data class PartStamp(
    val v: Int,                 // STREAMING_INDEX_VERSION
    val rules: Int,             // ServiceDetect.VERSION * 1000 + TitleRules.VERSION
    val syncedAt: Long,         // meta.syncedAt read before and after the build
    val fp: Long,               // fingerprint of the cache as it was: while it is the same, nothing is read
    val builtAt: Long,          // nowSec(), information only: no decision reads it
    val groups: List<PartGroup>,
    /**
     * A hash of the groups as a merge reads them: each one's names, place, service and state, and
     * the key of its copies. The fingerprint, the items files' sizes and times, syncedAt and
     * builtAt stay out, so a part that comes back the same after a sync hashes as it did.
     */
    val hash: Long = 0,
    /** The year the title rules counted as now when the copies were made: a build of another year makes them all again. */
    val year: Int = 0,
)

/** One matched category of the source. */
@Serializable
data class PartGroup(
    val k: String,              // Kind.MOVIE or Kind.SERIES
    val id: String,             // Group.id (stable across syncs)
    val gi: Int,                // Group.index when built
    val n: String,              // Group.name, cleaned: the parental and hidden key name
    val raw: String? = null,    // Group.raw
    val s: String,              // ServiceMatch.service.id
    val f: Int = 0,             // ServiceMatch.facets.bits
    val l: String? = null,      // ServiceMatch.lang
    val st: String,             // "items" | "empty" | "unknown"
    val c: Int = 0,             // copies in its file
    /** Names its copies file c-{key}.bin: a hash of what the copies were made from. 0 without an items file. */
    val key: Long = 0,
    /** Bytes of that file, 0 when the category has no copy and so no file. A file of another length is not this part's. */
    val len: Long = 0,
    /** The items file's length and time when the key was taken, -1 without one: a file that still has both is not read again. */
    val size: Long = -1,
    val time: Long = -1,
)

/**
 * One copy of svc-part/c-{key}.bin. The file holds its category's copies sorted by `f` with
 * String.compareTo, each as these fields in this order through DataOutput (strings as writeUTF
 * writes them; TitleBounds keeps every one far below its 64 KB). The kind and the category are
 * the file's, so a copy names neither.
 */
class PartCopy(
    val f: String,              // KeyInput.base: TitleName.key, or TAG_SEPARATOR + ref when the key is empty
    val n: String,              // TitleName.display
    val y: Int,                 // KeyInput.year, 0 for none
    val t: String?,             // KeyInput.tag
    val py: Int,                // KeyInput.pyear, 0 for none
    val o: Int,                 // item position in its group file
    val i: String,              // item id
    val p: String,              // poster
    val a: Long,                // added
    val r: String,              // rating as the provider gave it
    val ne: Boolean,            // per-title English verdict
) {
    fun write(out: DataOutput) {
        out.writeUTF(f)
        out.writeUTF(n)
        out.writeInt(y)
        // A tag is two capitals, never empty: "" stands for none.
        out.writeUTF(t ?: "")
        out.writeInt(py)
        out.writeInt(o)
        out.writeUTF(i)
        out.writeUTF(p)
        out.writeLong(a)
        out.writeUTF(r)
        out.writeBoolean(ne)
    }

    companion object {
        /**
         * The next copy of a copies file. Throws IOException at its end or on bytes that are no
         * copy. No copy is made of an item without an id, so one read without is none: a file of
         * zeros (its length on disk and its bytes not) would read as copies of empty strings.
         */
        fun read(input: DataInput): PartCopy {
            val copy = PartCopy(
                f = input.readUTF(),
                n = input.readUTF(),
                y = input.readInt(),
                t = input.readUTF().ifEmpty { null },
                py = input.readInt(),
                o = input.readInt(),
                i = input.readUTF(),
                p = input.readUTF(),
                a = input.readLong(),
                r = input.readUTF(),
                ne = input.readBoolean(),
            )
            if (copy.i.isEmpty()) throw IOException("a copy without an id")
            return copy
        }
    }
}

/** g{n}/summary.json: everything the wall and the rail list need. Loaded into memory. */
@Serializable
data class IndexSummary(
    val v: Int,                         // STREAMING_INDEX_VERSION
    val builtAt: Long,                  // information only: whether a merge is due reads `parts`
    val sources: List<String>,          // source ids merged, store order at build time
    val services: List<ServiceDigest>,  // only services with at least one matched group
    val parts: List<MergedPart> = emptyList(),  // in merge order, one per entry of `sources`
)

/** One part a generation was merged from: its source and its stamp's hash. */
@Serializable
data class MergedPart(
    val s: String,                      // source id
    val h: Long,                        // PartStamp.hash
)

@Serializable
data class ServiceDigest(
    val id: String,                     // ServiceId.id
    val groups: List<GroupRow>,         // every matched group feeding the service, any state
    val combos: List<Combo>,            // titles counted by the set of groups their copies sit in
    val titles: Int,                    // lines in titles.jsonl
    val orders: Map<String, Int>,       // order id -> its entries in orders.bin
    val at: Map<String, Int> = emptyMap(),  // order id -> the entry of orders.bin it starts at
)

@Serializable
data class GroupRow(
    val s: Int,                         // index into IndexSummary.sources
    val k: String,
    val id: String,
    val gi: Int,
    val n: String,                      // cleaned name
    val f: Int = 0,                     // facet bits
    val l: String? = null,              // ServiceMatch.lang
    val st: String,                     // "items" | "empty" | "unknown"
)

@Serializable
data class Combo(
    val g: List<Int>,                   // sorted group ordinals (positions in ServiceDigest.groups) of all the title's copies
    val ge: List<Int>,                  // the same for its copies with ne == false (English-only counts)
    val k: String,
    val n: Int,                         // titles
    val rated: Int,                     // titles whose preferred copy has a rating (TitleRules.rating != null)
    val dated: Int,                     // titles whose preferred copy has added > 0
)

/** g{n}/s-{serviceId}/titles.jsonl: one line per merged title, in (key, year, kind) order. */
@Serializable
data class TitleRow(
    val k: String,                      // Kind.MOVIE or Kind.SERIES
    val key: String,                    // ResolvedKey.fkey
    val y: Int = 0,                     // ResolvedKey.ryear
    val n: String,                      // TitleRules.shownName(display of the preferred copy, fkey)
    val x: Int,                         // index into ServiceDigest.combos
    val c: List<CopyRow>,               // preferred copy first, then by (rank, ref)
)

@Serializable
data class CopyRow(
    val g: Int,                         // group ordinal in ServiceDigest.groups
    val i: String,                      // item id
    val o: Int,                         // item position in its group file
    val p: String = "",
    val a: Long = 0,
    val r: String = "",
    val py: Int = 0,
    val ne: Boolean = false,
)

/**
 * Writes a titles.jsonl line byte for byte as Model.json encodes a TitleRow and UTF-8 writes it
 * (fields at their default left out, kotlinx's escapes, '?' for a surrogate without its pair),
 * into one buffer that every line reuses. The merge writes a line per title, and the row, its
 * copies and the encoder's strings were a third of what a merge allocated. StreamingFilesTest
 * holds the bytes to the serializer's on generated rows.
 */
internal class TitleLineWriter {
    /** The line so far: the first [size] bytes. */
    var bytes = ByteArray(1024)
        private set
    var size = 0
        private set
    private var copies = 0

    /** Starts a line with the row's own fields; [copy] adds each copy, [end] closes it. */
    fun start(kind: String, key: String, year: Int, name: String, combo: Int) {
        size = 0
        copies = 0
        ascii("{\"k\":")
        string(kind)
        ascii(",\"key\":")
        string(key)
        if (year != 0) {
            ascii(",\"y\":")
            number(year.toLong())
        }
        ascii(",\"n\":")
        string(name)
        ascii(",\"x\":")
        number(combo.toLong())
        ascii(",\"c\":[")
    }

    fun copy(g: Int, i: String, o: Int, p: String, a: Long, r: String, py: Int, ne: Boolean) {
        if (copies++ > 0) byte(','.code)
        ascii("{\"g\":")
        number(g.toLong())
        ascii(",\"i\":")
        string(i)
        ascii(",\"o\":")
        number(o.toLong())
        if (p.isNotEmpty()) {
            ascii(",\"p\":")
            string(p)
        }
        if (a != 0L) {
            ascii(",\"a\":")
            number(a)
        }
        if (r.isNotEmpty()) {
            ascii(",\"r\":")
            string(r)
        }
        if (py != 0) {
            ascii(",\"py\":")
            number(py.toLong())
        }
        if (ne) ascii(",\"ne\":true")
        byte('}'.code)
    }

    /** Closes the line with its newline. */
    fun end() = ascii("]}\n")

    private fun room(more: Int) {
        if (size + more > bytes.size) bytes = bytes.copyOf(maxOf(bytes.size * 2, size + more))
    }

    private fun byte(b: Int) {
        room(1)
        bytes[size++] = b.toByte()
    }

    private fun ascii(text: String) {
        room(text.length)
        for (c in text) bytes[size++] = c.code.toByte()
    }

    private fun number(value: Long) {
        // Negative numbers are no part of a row the build makes; they go the plain way.
        if (value < 0) {
            ascii(value.toString())
            return
        }
        var digits = 1
        var rest = value
        while (rest >= 10) {
            rest /= 10
            digits++
        }
        room(digits)
        var at = size + digits
        rest = value
        do {
            bytes[--at] = ('0'.code + (rest % 10).toInt()).toByte()
            rest /= 10
        } while (rest > 0)
        size += digits
    }

    /** A JSON string: quotes, kotlinx's escapes (StringOps.kt: ESCAPE_STRINGS), UTF-8. */
    private fun string(s: String) {
        // At most six bytes per character (an escaped control character), and the two quotes.
        room(s.length * 6 + 2)
        val b = bytes
        var n = size
        b[n++] = '"'.code.toByte()
        var i = 0
        while (i < s.length) {
            val c = s[i]
            val cp = c.code
            when {
                cp == '"'.code || cp == '\\'.code -> {
                    b[n++] = '\\'.code.toByte()
                    b[n++] = cp.toByte()
                }
                cp < 0x20 -> {
                    b[n++] = '\\'.code.toByte()
                    val short = when (cp) {
                        0x08 -> 'b'
                        0x09 -> 't'
                        0x0a -> 'n'
                        0x0c -> 'f'
                        0x0d -> 'r'
                        else -> 'u'
                    }
                    b[n++] = short.code.toByte()
                    if (short == 'u') {
                        b[n++] = '0'.code.toByte()
                        b[n++] = '0'.code.toByte()
                        b[n++] = HEX[cp shr 4].code.toByte()
                        b[n++] = HEX[cp and 0xf].code.toByte()
                    }
                }
                cp < 0x80 -> b[n++] = cp.toByte()
                cp < 0x800 -> {
                    b[n++] = (0xc0 or (cp shr 6)).toByte()
                    b[n++] = (0x80 or (cp and 0x3f)).toByte()
                }
                Character.isHighSurrogate(c) && i + 1 < s.length && Character.isLowSurrogate(s[i + 1]) -> {
                    val full = Character.toCodePoint(c, s[i + 1])
                    b[n++] = (0xf0 or (full shr 18)).toByte()
                    b[n++] = (0x80 or ((full shr 12) and 0x3f)).toByte()
                    b[n++] = (0x80 or ((full shr 6) and 0x3f)).toByte()
                    b[n++] = (0x80 or (full and 0x3f)).toByte()
                    i++
                }
                Character.isSurrogate(c) -> b[n++] = '?'.code.toByte()
                else -> {
                    b[n++] = (0xe0 or (cp shr 12)).toByte()
                    b[n++] = (0x80 or ((cp shr 6) and 0x3f)).toByte()
                    b[n++] = (0x80 or (cp and 0x3f)).toByte()
                }
            }
            i++
        }
        b[n++] = '"'.code.toByte()
        size = n
    }

    private companion object {
        const val HEX = "0123456789abcdef"
    }
}

/** One refs.bin or keys.bin record without its hash: which service holds the title, and where. */
data class IndexRecord(val service: Int, val offset: Int)

/**
 * FNV-1a 64 over the UTF-8 bytes of `text` (a lone surrogate counts as '?', as String.toByteArray
 * writes it). Its values are stored in refs.bin and keys.bin, so it must never change. Not
 * M3u.hash64, which is SHA-256.
 */
fun fnv64(text: String): Long = Fnv64().text(text).value

/**
 * FNV-1a 64, fed piece by piece without building the whole text, for fingerprints over many
 * fields. [text] feeds exactly the bytes fnv64 hashes; the field helpers add a separator byte
 * after each value so two fields never read as one.
 */
internal class Fnv64 {
    var value: Long = OFFSET
        private set

    fun byte(b: Int): Fnv64 {
        value = (value xor (b and 0xff).toLong()) * PRIME
        return this
    }

    fun text(s: String): Fnv64 {
        var i = 0
        val n = s.length
        while (i < n) {
            val c = s[i]
            val cp = c.code
            when {
                cp < 0x80 -> byte(cp)
                cp < 0x800 -> {
                    byte(0xc0 or (cp shr 6))
                    byte(0x80 or (cp and 0x3f))
                }
                Character.isHighSurrogate(c) && i + 1 < n && Character.isLowSurrogate(s[i + 1]) -> {
                    val full = Character.toCodePoint(c, s[i + 1])
                    byte(0xf0 or (full shr 18))
                    byte(0x80 or ((full shr 12) and 0x3f))
                    byte(0x80 or ((full shr 6) and 0x3f))
                    byte(0x80 or (full and 0x3f))
                    i++
                }
                Character.isSurrogate(c) -> byte('?'.code)
                else -> {
                    byte(0xe0 or (cp shr 12))
                    byte(0x80 or ((cp shr 6) and 0x3f))
                    byte(0x80 or (cp and 0x3f))
                }
            }
            i++
        }
        return this
    }

    fun field(s: String?): Fnv64 = (if (s == null) byte(NULL) else text(s)).byte(SEP)

    fun field(n: Long): Fnv64 {
        for (shift in 56 downTo 0 step 8) byte((n shr shift).toInt())
        return byte(SEP)
    }

    fun field(n: Int): Fnv64 = field(n.toLong())

    fun field(b: Boolean?): Fnv64 = byte(if (b == null) NULL else if (b) 1 else 0).byte(SEP)

    /** Feeds a whole file's bytes, the first `n` of `b`; a length field after them keeps two files apart. */
    fun bytes(b: ByteArray, n: Int): Fnv64 {
        var v = value
        for (i in 0 until n) v = (v xor (b[i].toLong() and 0xff)) * PRIME
        value = v
        return field(n.toLong())
    }

    private companion object {
        const val OFFSET = -0x340d631b7bdddcdbL   // 0xcbf29ce484222325
        const val PRIME = 0x100000001b3L
        const val SEP = 0x1f
        const val NULL = 0x1e
    }
}

/** Where the index's files live, and the small readers over them. Paths are never logged. */
object StreamingFiles {
    const val ROOT = "~services"
    const val PART = "svc-part"

    /** Where a part of format 3 was built before it was renamed to svc-part. A build removes what one left. */
    const val PART_TMP = "svc-part.tmp"
    const val STAMP = "stamp.json"
    const val STAMP_TMP = "stamp.tmp"
    const val CURRENT = "current.txt"
    const val CURRENT_TMP = "current.tmp"
    const val SUMMARY = "summary.json"
    const val TITLES = "titles.jsonl"
    const val ORDERS = "orders.bin"
    const val REFS = "refs.bin"
    const val KEYS = "keys.bin"
    const val DAMAGED = "damaged"

    /** Bytes per refs.bin and keys.bin record: hash (Long), service ordinal (Byte), title offset (Int). */
    const val RECORD_BYTES = 13

    /** Records read at once from refs.bin or keys.bin: 6.5 KB. */
    const val BLOCK_RECORDS = 512

    /**
     * Bytes a title line may take from its offset, its newline included. A real line is a few
     * hundred bytes; a line that runs on past this is not what the build wrote (a zero-filled
     * titles.jsonl has no newline at all), so the reader stops here instead of reading to the end.
     */
    const val TITLE_LINE_MAX = 64 * 1024

    /**
     * The most bytes the build writes on one title line, its newline included: three quarters of
     * TITLE_LINE_MAX, so no line it wrote is ever near the reader's edge. TitleBounds keeps a line
     * under about 46 KB.
     */
    const val TITLE_LINE_WRITE_MAX = 48 * 1024

    /** The writer's check, made on every title line before it is written. */
    fun titleLineFits(bytes: Int): Boolean = bytes <= TITLE_LINE_WRITE_MAX

    /** Every title, by date (B's own order; also the few-titles layout and See all of one kind). */
    const val ORDER_ALL = "all"
    const val ORDER_ALL_MOVIES = "all-movies"
    const val ORDER_ALL_SERIES = "all-series"

    /** The part states of a matched group. */
    const val ITEMS = "items"
    const val EMPTY = "empty"
    const val UNKNOWN = "unknown"

    /** PartStamp.rules for the rules in this build. */
    val RULES: Int get() = ServiceDetect.VERSION * 1000 + TitleRules.VERSION

    fun root(cache: Cache): File = File(cache.root, ROOT)

    fun generation(cache: Cache, n: Int): File = File(root(cache), "g$n")

    fun generationTmp(cache: Cache, n: Int): File = File(root(cache), "g$n.tmp")

    fun serviceDir(generation: File, serviceId: String): File = File(generation, "s-$serviceId")

    fun titlesFile(generation: File, serviceId: String): File = File(serviceDir(generation, serviceId), TITLES)

    fun ordersFile(generation: File, serviceId: String): File = File(serviceDir(generation, serviceId), ORDERS)

    fun refsFile(generation: File): File = File(generation, REFS)

    fun keysFile(generation: File): File = File(generation, KEYS)

    fun summaryFile(generation: File): File = File(generation, SUMMARY)

    fun partDir(cache: Cache, sourceId: String): File = File(cache.dir(sourceId), PART)

    fun partTmp(cache: Cache, sourceId: String): File = File(cache.dir(sourceId), PART_TMP)

    /** A category's copies file: `key` as 16 hex digits. */
    fun partFile(part: File, key: Long): File = File(part, "c-" + java.lang.Long.toHexString(key).padStart(16, '0') + ".bin")

    /**
     * The keys.bin hash of a title's block key: its kind and its KeyInput.base as TitleBounds.key
     * cuts it, so the uncut base of a saved item's name finds the title its cut key was written under.
     */
    fun keyHash(kind: String, base: String): Long = Fnv64().text(kind).byte(2).text(TitleBounds.key(base)).value

    /** The refs.bin hash of a copy's ref. */
    fun refHash(ref: String): Long = fnv64(ref)

    /** The generation current.txt names, or null when there is none or it is unreadable. */
    fun readCurrent(cache: Cache): Int? = cache.underReadLock {
        try {
            val f = File(root(cache), CURRENT)
            if (!f.isFile) return@underReadLock null
            val text = f.readText().trim()
            if (!text.startsWith("g")) null else text.substring(1).toIntOrNull()?.takeIf { it > 0 }
        } catch (e: IOException) {
            null
        }
    }

    /** A generation's summary, or null when missing, unreadable or of another format version. */
    fun readSummary(cache: Cache, n: Int): IndexSummary? = readJson(summaryFile(generation(cache, n)))?.let {
        try {
            Model.json.decodeFromString(IndexSummary.serializer(), it).takeIf { s -> s.v == STREAMING_INDEX_VERSION }
        } catch (e: Exception) {
            null
        }
    }

    /**
     * The generation on disk and its summary, or null when there is no usable one (contract B 4.6):
     * none named, a summary that is missing, unreadable or of another version, or a generation a
     * reader marked damaged. The builder merges again whenever this is null.
     */
    fun loadCurrent(cache: Cache): Pair<Int, IndexSummary>? {
        val n = readCurrent(cache) ?: return null
        if (isDamaged(cache, n)) return null
        val summary = readSummary(cache, n) ?: return null
        return n to summary
    }

    /**
     * Marks generation `n` unusable: a query found a file that does not read back as the summary
     * says. loadCurrent then answers null for it, so the next build merges a new generation. A
     * generation that is already gone (Clear cache, or an old one deleted after a swap) needs no
     * mark, and the folder is never recreated. When the mark cannot be written (a full disk),
     * current.txt is removed instead while it still names `n`, which loadCurrent also reads as no
     * generation. Never throws: the caller is a query on its way to answering "nothing loaded".
     */
    fun markDamaged(cache: Cache, n: Int) {
        try {
            cache.underReadLock {
                val gen = generation(cache, n)
                if (!gen.isDirectory) return@underReadLock
                try {
                    writeSynced(File(gen, DAMAGED), ByteArray(0))
                } catch (e: IOException) {
                    val pointer = File(root(cache), CURRENT)
                    val names = try {
                        pointer.isFile && pointer.readText().trim() == "g$n"
                    } catch (e2: IOException) {
                        false
                    }
                    if (names) pointer.delete()
                }
            }
        } catch (e: Exception) {
            // Nothing more can be done from here; the runtime has already dropped the generation.
        }
    }

    /** Whether generation `n` carries the damaged mark. */
    fun isDamaged(cache: Cache, n: Int): Boolean = cache.underReadLock { File(generation(cache, n), DAMAGED).exists() }

    /** A part's stamp, or null when missing, unreadable or of another format version. */
    fun readStamp(part: File): PartStamp? = readJson(File(part, STAMP))?.let {
        try {
            Model.json.decodeFromString(PartStamp.serializer(), it).takeIf { s -> s.v == STREAMING_INDEX_VERSION }
        } catch (e: Exception) {
            null
        }
    }

    /** Entries in an orders file, or null when the file is missing. */
    fun orderSize(file: File): Int? = if (file.isFile) (file.length() / 4).toInt() else null

    /**
     * Up to `count` title offsets of an orders file from its entry `from`; fewer at the file's end,
     * empty past it, null when the file is missing (the caller reloads current.txt and retries
     * once). An order is the `ServiceDigest.orders` entries from `ServiceDigest.at`: the caller
     * adds the order's start to `from` and asks for no more than the order has left.
     */
    fun readOrder(file: File, from: Int, count: Int): IntArray? {
        if (from < 0 || count < 0) return IntArray(0)
        return try {
            RandomAccessFile(file, "r").use { raf ->
                val total = (raf.length() / 4).toInt()
                if (from >= total || count == 0) return@use IntArray(0)
                val n = minOf(count, total - from)
                val bytes = ByteArray(n * 4)
                raf.seek(from * 4L)
                raf.readFully(bytes)
                IntArray(n) { i ->
                    val at = i * 4
                    ((bytes[at].toInt() and 0xff) shl 24) or ((bytes[at + 1].toInt() and 0xff) shl 16) or
                        ((bytes[at + 2].toInt() and 0xff) shl 8) or (bytes[at + 3].toInt() and 0xff)
                }
            }
        } catch (e: IOException) {
            null
        }
    }

    /**
     * Every record of refs.bin or keys.bin with this hash, in file order: the batch lookup below
     * asked for one hash. Null when the file is missing, unreadable or not whole records.
     */
    fun findRecords(file: File, hash: Long): List<IndexRecord>? = when (val found = findRecords(file, listOf(hash))) {
        is RecordLookup.Found -> found.records[hash].orEmpty()
        RecordLookup.Missing, RecordLookup.Torn -> null
    }

    /**
     * The records of every hash in `hashes`, from one open of refs.bin or keys.bin: a query asks
     * all its refs at once, so its cost does not grow with the number it looks up. Each lookup
     * reads a whole block of records rather than one value per seek, and when the lookups are
     * many the file is read once from start to end instead, whichever reads less. Repeated
     * hashes are looked up once.
     */
    fun findRecords(file: File, hashes: Collection<Long>): RecordLookup {
        val raf = try {
            RandomAccessFile(file, "r")
        } catch (e: IOException) {
            return RecordLookup.Missing
        }
        return try {
            raf.use {
                val length = raf.length()
                // A torn record means the file is not the one the build wrote.
                if (length % RECORD_BYTES != 0L) return RecordLookup.Torn
                RecordLookup.Found(RecordReader(raf, length / RECORD_BYTES).find(hashes))
            }
        } catch (e: IOException) {
            RecordLookup.Missing
        }
    }

    /** What a batch lookup in refs.bin or keys.bin found. */
    sealed class RecordLookup {
        /** The records of each hash found, in file order; a hash with none is absent from the map. */
        class Found(val records: Map<Long, List<IndexRecord>>) : RecordLookup()

        /** The file is missing or could not be read: the generation may have been swapped or cleared. */
        object Missing : RecordLookup()

        /** The file's length is not a whole number of records, so it is not the file the build wrote. */
        object Torn : RecordLookup()
    }

    /**
     * The one place that knows a record's layout: a big-endian Long hash, a service ordinal byte
     * and a big-endian Int title offset, sorted by hash as a signed Long, then service.
     */
    private class RecordReader(private val raf: RandomAccessFile, private val total: Long) {
        private val block = ByteArray(BLOCK_RECORDS * RECORD_BYTES)
        private val value = ByteArray(8)

        fun find(hashes: Collection<Long>): Map<Long, List<IndexRecord>> {
            if (hashes.isEmpty() || total == 0L) return emptyMap()
            val sorted = distinctSorted(hashes)
            val blocks = (total + BLOCK_RECORDS - 1) / BLOCK_RECORDS
            // A search reads about log2(blocks) single hashes and one block; a scan reads every block.
            val perSearch = 64 - java.lang.Long.numberOfLeadingZeros(blocks) + 1
            if (sorted.size.toLong() * perSearch >= blocks) return scan(sorted)
            val out = HashMap<Long, List<IndexRecord>>()
            for (h in sorted) search(h).takeIf { it.isNotEmpty() }?.let { out[h] = it }
            return out
        }

        private fun scan(sorted: LongArray): Map<Long, List<IndexRecord>> {
            val out = HashMap<Long, MutableList<IndexRecord>>()
            var next = 0
            var start = 0L
            while (start < total && next < sorted.size) {
                val n = readBlock(start)
                for (i in 0 until n) {
                    val hash = longAt(block, i * RECORD_BYTES)
                    while (next < sorted.size && sorted[next] < hash) next++
                    if (next >= sorted.size) break
                    if (sorted[next] == hash) out.getOrPut(hash) { ArrayList(2) } += recordAt(block, i * RECORD_BYTES)
                }
                start += n
            }
            return out
        }

        private fun search(hash: Long): List<IndexRecord> {
            var lo = 0L
            var hi = total
            while (hi - lo > BLOCK_RECORDS) {
                val mid = (lo + hi) ushr 1
                raf.seek(mid * RECORD_BYTES)
                raf.readFully(value)
                if (longAt(value, 0) < hash) lo = mid + 1 else hi = mid
            }
            // The first record not below `hash` is in [lo, hi]; its equals follow it, rarely past one block.
            val out = ArrayList<IndexRecord>(2)
            var start = lo
            while (start < total) {
                val n = readBlock(start)
                for (i in 0 until n) {
                    val h = longAt(block, i * RECORD_BYTES)
                    if (h > hash) return out
                    if (h == hash) out += recordAt(block, i * RECORD_BYTES)
                }
                start += n
            }
            return out
        }

        /** Reads up to one block of records from record `start` into `block`; answers how many. */
        private fun readBlock(start: Long): Int {
            val n = minOf(BLOCK_RECORDS.toLong(), total - start).toInt()
            raf.seek(start * RECORD_BYTES)
            raf.readFully(block, 0, n * RECORD_BYTES)
            return n
        }

        private fun distinctSorted(hashes: Collection<Long>): LongArray {
            val all = hashes.toLongArray().also { it.sort() }
            var n = 0
            for (i in all.indices) if (i == 0 || all[i] != all[n - 1]) all[n++] = all[i]
            return all.copyOf(n)
        }

        private fun longAt(b: ByteArray, at: Int): Long {
            var v = 0L
            for (i in 0 until 8) v = (v shl 8) or (b[at + i].toLong() and 0xff)
            return v
        }

        private fun recordAt(b: ByteArray, at: Int): IndexRecord {
            val service = b[at + 8].toInt() and 0xff
            val offset = ((b[at + 9].toInt() and 0xff) shl 24) or ((b[at + 10].toInt() and 0xff) shl 16) or
                ((b[at + 11].toInt() and 0xff) shl 8) or (b[at + 12].toInt() and 0xff)
            return IndexRecord(service, offset)
        }
    }

    /** One title line at a byte offset, or null when the file is missing or the offset is past its end. */
    fun readTitle(file: File, offset: Int): TitleRow? = try {
        TitleLines(file).use { it.title(offset) }
    } catch (e: IOException) {
        null
    }

    private fun readJson(f: File): String? = try {
        if (f.isFile) f.readText() else null
    } catch (e: IOException) {
        null
    }

    /** Writes a whole small file and syncs it to disk before returning. */
    internal fun writeSynced(file: File, bytes: ByteArray) {
        FileOutputStream(file).use { out ->
            out.write(bytes)
            out.flush()
            out.fd.sync()
        }
    }

    /**
     * Syncs a folder's entries (the names a rename just changed), where the platform allows it.
     * Linux JVMs do; Windows refuses to open a folder, and Android before API 26 has neither
     * File.toPath nor a way to open one. Best effort: the files inside are already synced, so a
     * lost rename leaves the previous state, which the next build repairs.
     */
    internal fun syncDir(dir: File) {
        if (!dirSyncWorks) return
        try {
            java.nio.channels.FileChannel.open(dir.toPath(), java.nio.file.StandardOpenOption.READ).use { it.force(true) }
        } catch (e: IOException) {
            // This folder could not be opened (Windows never can); the next one is tried again.
        } catch (e: LinkageError) {
            dirSyncWorks = false
        } catch (e: UnsupportedOperationException) {
            dirSyncWorks = false
        } catch (e: SecurityException) {
            dirSyncWorks = false
        }
    }

    @Volatile
    private var dirSyncWorks = true
}

/**
 * Reads titles.jsonl lines at byte offsets, for a query that reads many lines of one service. The
 * line is decoded as UTF-8 up to '\n' (RandomAccessFile.readLine would decode Latin-1). Opening
 * throws IOException when the file is missing.
 */
class TitleLines(file: File) : Closeable {
    private val raf = RandomAccessFile(file, "r")
    private val chunk = ByteArray(4096)
    private val line = ByteArrayOutputStream(512)

    /** Bytes this reader has asked the file for. Tests hold one line's reads to TITLE_LINE_MAX with it. */
    internal var bytesAsked = 0L
        private set

    /**
     * The raw line at `offset`, or null past the end of the file or when no line ends within
     * StreamingFiles.TITLE_LINE_MAX bytes of it. A line ends at '\n' or at the end of the file
     * (the last line may lack its newline). The reader never asks for more than the limit.
     */
    fun line(offset: Int): String? {
        val length = raf.length()
        if (offset < 0 || offset >= length) return null
        val window = minOf(StreamingFiles.TITLE_LINE_MAX.toLong(), length - offset).toInt()
        raf.seek(offset.toLong())
        line.reset()
        var read = 0
        while (read < window) {
            val want = minOf(chunk.size, window - read)
            bytesAsked += want
            val n = raf.read(chunk, 0, want)
            if (n <= 0) break
            val nl = indexOfNewline(chunk, n)
            if (nl >= 0) {
                line.write(chunk, 0, nl)
                return line.toString(Charsets.UTF_8.name())
            }
            line.write(chunk, 0, n)
            read += n
        }
        // No newline in the window: the line ran on past the limit, unless the file ended inside it.
        if (read >= window && window < length - offset) return null
        return line.toString(Charsets.UTF_8.name())
    }

    /** The title at `offset`, or null past the end, for a line past the limit, or for a line that does not decode. */
    fun title(offset: Int): TitleRow? {
        val text = line(offset) ?: return null
        return try {
            Model.json.decodeFromString(TitleRow.serializer(), text)
        } catch (e: Exception) {
            null
        }
    }

    override fun close() = raf.close()

    private fun indexOfNewline(bytes: ByteArray, n: Int): Int {
        for (i in 0 until n) if (bytes[i] == '\n'.code.toByte()) return i
        return -1
    }
}
