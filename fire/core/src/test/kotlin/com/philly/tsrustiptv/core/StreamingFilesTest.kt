package com.philly.tsrustiptv.core

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.io.DataOutputStream
import java.io.File
import java.io.FileOutputStream
import kotlin.random.Random

/** The index's file formats and readers (contract B 4.2): hashes, line codecs, binary search, offsets. */
class StreamingFilesTest {
    /** FNV-1a 64 the slow way, over the bytes Java writes, to hold the streaming encoder to it. */
    private fun reference(text: String): Long {
        var h = -0x340d631b7bdddcdbL
        for (b in text.toByteArray(Charsets.UTF_8)) h = (h xor (b.toLong() and 0xff)) * 0x100000001b3L
        return h
    }

    @Test fun fnv64KnownValues() {
        // The published FNV-1a 64 test vectors.
        assertEquals(0xcbf29ce484222325uL.toLong(), fnv64(""))
        assertEquals(0xaf63dc4c8601ec8cuL.toLong(), fnv64("a"))
        assertEquals(0x85944171f73967e8uL.toLong(), fnv64("foobar"))
    }

    @Test fun fnv64HashesTheUtf8BytesOfAnyText() {
        val samples = listOf(
            "sa|movie|101", "é", "漢字", "🎬 film", "lone \uD800 high", "lone \uDC00 low", "end \uD800",
            "\u0001", "\u00A0\u2009\u202F", "Ω≈ç√∫", "\uFFFF",
        )
        for (s in samples) assertEquals(s, reference(s), fnv64(s))
        val random = Random(7)
        repeat(2000) {
            val s = String(CharArray(random.nextInt(0, 24)) { random.nextInt(0, 0x10000).toChar() })
            assertEquals(reference(s), fnv64(s))
        }
    }

    @Test fun keyHashIsTheKindAndBaseJoinedBySeparatorTwo() {
        assertEquals(fnv64("movie\u0002velmor tide"), StreamingFiles.keyHash(Kind.MOVIE, "velmor tide"))
        assertEquals(fnv64("series\u0002\u0001sa|series|7"), StreamingFiles.keyHash(Kind.SERIES, "\u0001sa|series|7"))
        assertEquals(fnv64("sa|movie|101"), StreamingFiles.refHash("sa|movie|101"))
    }

    @Test fun fingerprintFieldsNeverRunTogether() {
        val a = Fnv64().field("ab").field("c").value
        val b = Fnv64().field("a").field("bc").value
        assertFalse(a == b)
        assertFalse(Fnv64().field(null as String?).value == Fnv64().field("").value)
        assertFalse(Fnv64().field(null as Boolean?).value == Fnv64().field(false).value)
        assertEquals(Fnv64().field(5).value, Fnv64().field(5L).value)
    }

    @Test fun partCopiesComeBackFromTheirFileAsWritten() {
        fun fields(c: PartCopy) = listOf(c.f, c.n, c.y, c.t, c.py, c.o, c.i, c.p, c.a, c.r, c.ne)
        val copies = listOf(
            PartCopy("velmor tide", "Velmor Tide", 0, null, 0, 3, "101", "", 0, "", false),
            PartCopy("\u0001sa|series|7", "Brennhal", 2019, "US", 2020, 9, "7", "p.jpg", 1_700_000_000, "7.5", true),
            // What a provider may send: a line break, a quote, another script, a character outside the basic plane, the longest name.
            PartCopy("οδός\n\"東京\" 🎬", "Οδός\n\"東京\" 🎬", 1900, "JP", 2100, Int.MAX_VALUE, "id\t\u0000", "https://img.example/p?a=1&b=2", Long.MAX_VALUE, "9.9", true),
            PartCopy(TitleBounds.key("é".repeat(600)), TitleBounds.name("東".repeat(600)), 0, null, 0, 0, "\"".repeat(128), "\u0001".repeat(170), -1, "\\".repeat(16), false),
        )
        val bytes = java.io.ByteArrayOutputStream()
        DataOutputStream(bytes).use { out -> copies.forEach { it.write(out) } }
        val input = java.io.DataInputStream(bytes.toByteArray().inputStream())
        for (c in copies) assertEquals(fields(c), fields(PartCopy.read(input)))
        // The end of the file, and a copy cut short, are an IOException to whoever reads on.
        try {
            PartCopy.read(input)
            fail("read past the end")
        } catch (e: java.io.IOException) {
            // As it should.
        }
        val cut = java.io.DataInputStream(bytes.toByteArray().copyOf(20).inputStream())
        try {
            PartCopy.read(cut)
            fail("read a copy cut short")
        } catch (e: java.io.IOException) {
            // As it should.
        }
    }

    @Test fun titleLinesAreWrittenAsTheSerializerWritesThem() {
        // The merge writes each line through TitleLineWriter; the readers decode it as a TitleRow.
        // The bytes must be the ones Model.json and UTF-8 give for the same row.
        val writer = TitleLineWriter()
        fun written(row: TitleRow): ByteArray {
            writer.start(row.k, row.key, row.y, row.n, row.x)
            for (c in row.c) writer.copy(c.g, c.i, c.o, c.p, c.a, c.r, c.py, c.ne)
            writer.end()
            return writer.bytes.copyOf(writer.size)
        }
        fun expected(row: TitleRow): ByteArray = (Model.json.encodeToString(TitleRow.serializer(), row) + "\n").toByteArray(Charsets.UTF_8)
        fun check(row: TitleRow) {
            if (!expected(row).contentEquals(written(row))) {
                fail("the line differs for $row:\n${String(expected(row))}${String(written(row))}")
            }
        }

        // Every character of the basic plane on its own, in a key, a name and a copy's strings:
        // the escapes, the UTF-8 lengths and a surrogate without its pair.
        for (code in 0..0xFFFF) {
            val s = "a${code.toChar()}b"
            check(TitleRow(Kind.MOVIE, s, 0, s, 0, listOf(CopyRow(0, s, 0, s, 0, s))))
        }
        // The fields at and away from their defaults, and numbers at their edges.
        val ints = listOf(0, 1, 9, 10, 99, 100, 2019, 65_535, Int.MAX_VALUE, -1, Int.MIN_VALUE)
        val longs = listOf(0L, 1L, 10L, 1_700_000_000L, 999_999_999_999L, Long.MAX_VALUE, -1L, Long.MIN_VALUE)
        for (n in ints) for (a in longs) {
            check(TitleRow(Kind.SERIES, "k", n, "n", n, listOf(CopyRow(n, "i", n, "", a, "", n, n % 2 == 0), CopyRow(n, "", n, "p", a, "r", n, n % 2 != 0))))
        }
        check(TitleRow(Kind.MOVIE, "", 0, "", 0, emptyList()))
        // Random rows of random strings: pairs, lone surrogates, controls, quotes, long runs.
        val random = Random(20261220)
        val alphabet = listOf("a", "Z", " ", "\"", "\\", "/", "\n", "\t", "\b", "\u000c", "\r", "\u0000", "\u001f", "\u007f", "\u0080", "é", "\u07ff", "\u0800", "東", "\uFFFF", "🎬", "\uD83C", "\uDFAC", "\u2028")
        fun text(): String = buildString { repeat(random.nextInt(40)) { append(if (random.nextInt(6) == 0) random.nextInt(0x10000).toChar().toString() else alphabet.random(random)) } }
        repeat(20_000) {
            val copies = List(random.nextInt(4)) {
                CopyRow(random.nextInt(50), text(), random.nextInt(5000), if (random.nextBoolean()) text() else "", if (random.nextBoolean()) random.nextLong() else 0, if (random.nextBoolean()) text() else "", if (random.nextBoolean()) 1900 + random.nextInt(200) else 0, random.nextBoolean())
            }
            check(TitleRow(if (random.nextBoolean()) Kind.MOVIE else Kind.SERIES, text(), if (random.nextBoolean()) 1900 + random.nextInt(200) else 0, text(), random.nextInt(1000), copies))
        }
        // The longest strings the build lets through, 32 copies: the buffer grows and is reused.
        val big = TitleRow(Kind.MOVIE, "\u0001".repeat(512), 2019, "\u0001".repeat(512), 7, List(32) { CopyRow(it, "\"".repeat(128), it, "\u0001".repeat(170), 5, "\\".repeat(16), 2019, true) })
        check(big)
        check(TitleRow(Kind.MOVIE, "after", 0, "the big one", 1, listOf(CopyRow(0, "1", 0))))
    }

    @Test fun titleRowRoundTripsWithDefaultsLeftOut() {
        val row = TitleRow(Kind.MOVIE, "velmor tide", 2019, "Velmor Tide", 0, listOf(CopyRow(1, "101", 0), CopyRow(0, "9", 2, "p", 5, "7.4", 2019, true)))
        val text = Model.json.encodeToString(TitleRow.serializer(), row)
        assertTrue(text.contains("""{"g":1,"i":"101","o":0}"""))
        assertEquals(row, Model.json.decodeFromString(TitleRow.serializer(), text))
        val bare = TitleRow(Kind.SERIES, "k", n = "K", x = 2, c = emptyList())
        assertEquals("""{"k":"series","key":"k","n":"K","x":2,"c":[]}""", Model.json.encodeToString(TitleRow.serializer(), bare))
        val group = GroupRow(0, Kind.MOVIE, "137", 6, "NETFLIX MOVIES", st = StreamingFiles.ITEMS)
        assertEquals("""{"s":0,"k":"movie","id":"137","gi":6,"n":"NETFLIX MOVIES","st":"items"}""", Model.json.encodeToString(GroupRow.serializer(), group))
    }

    private fun records(file: File, rows: List<Triple<Long, Int, Int>>) {
        DataOutputStream(FileOutputStream(file)).use { out ->
            for ((h, s, o) in rows.sortedWith(compareBy({ it.first }, { it.second }, { it.third }))) {
                out.writeLong(h)
                out.writeByte(s)
                out.writeInt(o)
            }
        }
    }

    @Test fun recordsAreFoundByBinarySearch() {
        val dir = Fixtures.tempDir("svc")
        val file = File(dir, StreamingFiles.REFS)
        val random = Random(11)
        val rows = ArrayList<Triple<Long, Int, Int>>()
        repeat(5000) { rows += Triple(random.nextLong(), random.nextInt(0, 12), random.nextInt(0, Int.MAX_VALUE)) }
        // One ref held by two services, the extremes of the signed order, and offsets past 2^31 / 2.
        rows += Triple(42L, 0, 10)
        rows += Triple(42L, 7, 20)
        rows += Triple(Long.MIN_VALUE, 3, 1)
        rows += Triple(Long.MAX_VALUE, 11, Int.MAX_VALUE)
        records(file, rows)
        assertEquals(rows.size * 13L, file.length())

        for ((h, s, o) in rows.shuffled(random).take(500)) {
            assertTrue(IndexRecord(s, o) in StreamingFiles.findRecords(file, h)!!)
        }
        assertEquals(listOf(IndexRecord(0, 10), IndexRecord(7, 20)), StreamingFiles.findRecords(file, 42L))
        assertEquals(listOf(IndexRecord(3, 1)), StreamingFiles.findRecords(file, Long.MIN_VALUE))
        assertEquals(listOf(IndexRecord(11, Int.MAX_VALUE)), StreamingFiles.findRecords(file, Long.MAX_VALUE))
        assertEquals(emptyList<IndexRecord>(), StreamingFiles.findRecords(file, 43L))

        val empty = File(dir, StreamingFiles.KEYS).apply { writeBytes(ByteArray(0)) }
        assertEquals(emptyList<IndexRecord>(), StreamingFiles.findRecords(empty, 42L))
        assertNull("a missing file asks the caller to reload", StreamingFiles.findRecords(File(dir, "gone.bin"), 42L))
    }

    /** What a lookup must answer, straight from the rows written: every record of each hash, in file order. */
    private fun expected(rows: List<Triple<Long, Int, Int>>, hashes: Collection<Long>): Map<Long, List<IndexRecord>> =
        rows.sortedWith(compareBy({ it.first }, { it.second }, { it.third }))
            .filter { it.first in hashes }
            .groupBy({ it.first }, { IndexRecord(it.second, it.third) })

    private fun found(file: File, hashes: Collection<Long>): Map<Long, List<IndexRecord>> {
        val lookup = StreamingFiles.findRecords(file, hashes)
        assertTrue("$lookup", lookup is StreamingFiles.RecordLookup.Found)
        return (lookup as StreamingFiles.RecordLookup.Found).records
    }

    @Test fun aBatchLookupFindsWhatSingleLookupsFind() {
        val dir = Fixtures.tempDir("svc")
        val file = File(dir, StreamingFiles.REFS)
        val random = Random(23)
        val rows = ArrayList<Triple<Long, Int, Int>>()
        // Big enough that a few hashes are searched block by block and many are read in one pass.
        repeat(60_000) { rows += Triple(random.nextLong(), random.nextInt(0, 12), random.nextInt(0, Int.MAX_VALUE)) }
        // A hash held by more records than a block, so its run crosses block edges.
        repeat(StreamingFiles.BLOCK_RECORDS * 2 + 7) { rows += Triple(99L, it % 12, it) }
        rows += Triple(Long.MIN_VALUE, 3, 1)
        rows += Triple(Long.MAX_VALUE, 11, Int.MAX_VALUE)
        records(file, rows)
        val sorted = rows.sortedWith(compareBy({ it.first }, { it.second }, { it.third }))
        val first = sorted.first().first
        val last = sorted.last().first
        val present = rows.map { it.first }.distinct()
        val held = present.toHashSet()
        val absent = List(50) { random.nextLong() }.filter { it !in held } + listOf(0L, 98L, 100L).filter { it !in held }

        val asks = listOf(
            listOf(first),
            listOf(last),
            listOf(99L),
            listOf(43L),
            listOf(first, last, 99L, 43L),
            // Repeated hashes are one lookup and one map entry.
            listOf(first, first, 99L, 99L, last),
            // Ten hashes in about 120 blocks: each is searched block by block.
            present.shuffled(random).take(6) + absent.take(4),
            // Many hashes: one pass over the whole file.
            present.shuffled(random).take(5000) + absent + listOf(first, last, 99L),
            present,
            absent,
            emptyList(),
        )
        for (ask in asks) {
            val batch = found(file, ask)
            assertEquals("${ask.size} hashes", expected(rows, ask.toHashSet()), batch)
            // The single lookup agrees on each hash; a sample of the long asks keeps the test quick.
            for (h in ask.toSet().take(300)) assertEquals(batch[h].orEmpty(), StreamingFiles.findRecords(file, h))
        }
        assertEquals(StreamingFiles.BLOCK_RECORDS * 2 + 7, found(file, listOf(99L))[99L]!!.size)

        // An empty table holds nothing; a missing one asks the caller to reload.
        val empty = File(dir, StreamingFiles.KEYS).apply { writeBytes(ByteArray(0)) }
        assertEquals(emptyMap<Long, List<IndexRecord>>(), found(empty, listOf(first, 42L)))
        assertEquals(emptyList<IndexRecord>(), StreamingFiles.findRecords(empty, first))
        val gone = File(dir, "gone.bin")
        assertTrue(StreamingFiles.findRecords(gone, listOf(42L)) === StreamingFiles.RecordLookup.Missing)
        assertNull(StreamingFiles.findRecords(gone, 42L))
    }

    @Test fun aTableThatIsNotWholeRecordsIsTornForBothLookups() {
        val dir = Fixtures.tempDir("svc")
        val file = File(dir, StreamingFiles.REFS)
        val rows = List(2000) { Triple(it * 7L, it % 12, it) }
        records(file, rows)
        for (extra in 1 until StreamingFiles.RECORD_BYTES) {
            val torn = File(dir, "torn-$extra.bin").apply { writeBytes(file.readBytes() + ByteArray(extra) { 0x55 }) }
            assertTrue(StreamingFiles.findRecords(torn, listOf(0L, 7L)) === StreamingFiles.RecordLookup.Torn)
            // Asking for nothing still says the file is not the one the build wrote.
            assertTrue(StreamingFiles.findRecords(torn, emptyList()) === StreamingFiles.RecordLookup.Torn)
            assertNull(StreamingFiles.findRecords(torn, 7L))
        }
        // A file shorter than one record is torn too.
        val stub = File(dir, "stub.bin").apply { writeBytes(ByteArray(5)) }
        assertTrue(StreamingFiles.findRecords(stub, listOf(0L)) === StreamingFiles.RecordLookup.Torn)
        assertEquals(listOf(IndexRecord(1, 1)), StreamingFiles.findRecords(file, 7L))
    }

    @Test fun aTitleLineIsReadNoFurtherThanTheLimit() {
        val dir = Fixtures.tempDir("svc")
        val max = StreamingFiles.TITLE_LINE_MAX

        // A title whose line and newline take exactly the limit reads; one byte more and it does not decode.
        val row = TitleRow(Kind.MOVIE, "a", n = "", x = 0, c = listOf(CopyRow(0, "1", 0)))
        val bare = Model.json.encodeToString(TitleRow.serializer(), row).toByteArray(Charsets.UTF_8).size
        val fits = row.copy(n = "v".repeat(max - 1 - bare))
        val over = row.copy(n = "v".repeat(max - bare))
        val file = File(dir, StreamingFiles.TITLES)
        val second: Int
        FileOutputStream(file).use { out ->
            val a = (Model.json.encodeToString(TitleRow.serializer(), fits) + "\n").toByteArray(Charsets.UTF_8)
            assertEquals(max, a.size)
            out.write(a)
            second = a.size
            out.write((Model.json.encodeToString(TitleRow.serializer(), over) + "\n").toByteArray(Charsets.UTF_8))
            out.write((Model.json.encodeToString(TitleRow.serializer(), row) + "\n").toByteArray(Charsets.UTF_8))
        }
        TitleLines(file).use { lines ->
            assertEquals(fits, lines.title(0))
            assertTrue(lines.bytesAsked <= max)
            val before = lines.bytesAsked
            assertNull("a line past the limit counts as one that does not decode", lines.title(second))
            assertNull(lines.line(second))
            assertTrue(lines.bytesAsked - before <= 2L * max)
            // The reader is not stuck: the line after it reads.
            assertEquals(row, lines.title(second + max + 1))
        }

        // A zero-filled file of the large fixture's size, and one endless line: null after the limit.
        val zeros = File(dir, "zeros.jsonl").apply { writeBytes(ByteArray(1_200_000)) }
        val endless = File(dir, "endless.jsonl").apply { writeBytes(ByteArray(1_200_000) { 'x'.code.toByte() }) }
        for (f in listOf(zeros, endless)) {
            TitleLines(f).use { lines ->
                assertNull(f.name, lines.line(0))
                assertEquals(f.name, max.toLong(), lines.bytesAsked)
                assertNull(f.name, lines.title(500_000))
                assertEquals(f.name, 2L * max, lines.bytesAsked)
            }
            assertNull(f.name, StreamingFiles.readTitle(f, 0))
        }

        // A last line without its newline still reads when the file ends inside the limit, even at its edge.
        val edge = File(dir, "edge.jsonl").apply { writeBytes(ByteArray(max) { 'y'.code.toByte() }) }
        TitleLines(edge).use { lines ->
            assertEquals("y".repeat(max), lines.line(0))
            assertEquals(max.toLong(), lines.bytesAsked)
            assertEquals("y".repeat(10), lines.line(max - 10))
        }
    }

    @Test fun titleLinesReadUtf8AtAnOffset() {
        val dir = Fixtures.tempDir("svc")
        val file = File(dir, StreamingFiles.TITLES)
        val rows = listOf(
            TitleRow(Kind.MOVIE, "a", n = "Ångström Véla", x = 0, c = listOf(CopyRow(0, "1", 0))),
            // Longer than the reader's 4 KB chunk, with multi-byte characters across its edge.
            TitleRow(Kind.MOVIE, "b", n = "漢字🎬".repeat(700), x = 0, c = listOf(CopyRow(0, "2", 1))),
            TitleRow(Kind.SERIES, "c", 2001, "Zelmo \u00A0Dusk", 1, listOf(CopyRow(1, "3", 0, ne = true))),
        )
        val offsets = ArrayList<Int>()
        FileOutputStream(file).use { out ->
            var pos = 0
            for (r in rows) {
                offsets += pos
                val bytes = (Model.json.encodeToString(TitleRow.serializer(), r) + "\n").toByteArray(Charsets.UTF_8)
                out.write(bytes)
                pos += bytes.size
            }
        }
        TitleLines(file).use { lines ->
            // Out of order on purpose: each read seeks.
            for (i in listOf(2, 0, 1, 2)) assertEquals(rows[i], lines.title(offsets[i]))
            assertNull(lines.line(file.length().toInt()))
            assertNull(lines.line(-1))
        }
        assertEquals(rows[1], StreamingFiles.readTitle(file, offsets[1]))
        assertNull(StreamingFiles.readTitle(File(dir, "gone.jsonl"), 0))

        // The last line without its newline still reads.
        val cut = File(dir, "cut.jsonl").apply { writeText(Model.json.encodeToString(TitleRow.serializer(), rows[0])) }
        assertEquals(rows[0], StreamingFiles.readTitle(cut, 0))
    }

    @Test fun orderFilesReadInRanges() {
        val dir = Fixtures.tempDir("svc")
        val file = File(dir, "order-all.bin")
        val values = intArrayOf(0, 77, 1 shl 20, Int.MAX_VALUE, 5)
        DataOutputStream(FileOutputStream(file)).use { out -> values.forEach(out::writeInt) }
        assertEquals(5, StreamingFiles.orderSize(file))
        assertArrayEquals(values, StreamingFiles.readOrder(file, 0, 100))
        assertArrayEquals(intArrayOf(1 shl 20, Int.MAX_VALUE), StreamingFiles.readOrder(file, 2, 2))
        assertArrayEquals(IntArray(0), StreamingFiles.readOrder(file, 5, 10))
        assertArrayEquals(IntArray(0), StreamingFiles.readOrder(file, 2, 0))
        assertNull(StreamingFiles.readOrder(File(dir, "order-gone.bin"), 0, 1))
        assertNull(StreamingFiles.orderSize(File(dir, "order-gone.bin")))
    }

    @Test fun theCurrentGenerationLoadsOnlyWhenWhole() {
        val cache = Cache(Fixtures.tempDir("cache"))
        assertNull(StreamingFiles.loadCurrent(cache))
        val root = StreamingFiles.root(cache).apply { mkdirs() }
        val summary = IndexSummary(STREAMING_INDEX_VERSION, 1_700_000_000, listOf("sa"), emptyList())
        StreamingFiles.generation(cache, 3).mkdirs()
        StreamingFiles.summaryFile(StreamingFiles.generation(cache, 3)).writeText(Model.json.encodeToString(IndexSummary.serializer(), summary))

        File(root, StreamingFiles.CURRENT).writeText("g3")
        assertEquals(3 to summary, StreamingFiles.loadCurrent(cache))
        File(root, StreamingFiles.CURRENT).writeText("g3\n")
        assertEquals(3, StreamingFiles.readCurrent(cache))

        File(root, StreamingFiles.CURRENT).writeText("g4")
        assertNull("the named generation is missing", StreamingFiles.loadCurrent(cache))
        for (junk in listOf("", "3", "gx", "g-1", "g0")) {
            File(root, StreamingFiles.CURRENT).writeText(junk)
            assertNull(junk, StreamingFiles.readCurrent(cache))
        }

        File(root, StreamingFiles.CURRENT).writeText("g3")
        StreamingFiles.summaryFile(StreamingFiles.generation(cache, 3)).writeText(
            Model.json.encodeToString(IndexSummary.serializer(), summary.copy(v = STREAMING_INDEX_VERSION + 1)),
        )
        assertNull("another format version counts as none", StreamingFiles.loadCurrent(cache))
        StreamingFiles.summaryFile(StreamingFiles.generation(cache, 3)).writeText("{not json")
        assertNull(StreamingFiles.loadCurrent(cache))
    }

    @Test fun aGenerationMarkedDamagedLoadsAsNone() {
        val cache = Cache(Fixtures.tempDir("cache"))
        val root = StreamingFiles.root(cache).apply { mkdirs() }
        val summary = IndexSummary(STREAMING_INDEX_VERSION, 1_700_000_000, listOf("sa"), emptyList(), listOf(MergedPart("sa", 7)))
        for (n in listOf(2, 3)) {
            StreamingFiles.generation(cache, n).mkdirs()
            StreamingFiles.summaryFile(StreamingFiles.generation(cache, n)).writeText(Model.json.encodeToString(IndexSummary.serializer(), summary))
        }
        File(root, StreamingFiles.CURRENT).writeText("g3")
        assertEquals(3 to summary, StreamingFiles.loadCurrent(cache))

        // Marking the previous generation leaves the current one answering.
        StreamingFiles.markDamaged(cache, 2)
        assertTrue(StreamingFiles.isDamaged(cache, 2))
        assertEquals(3 to summary, StreamingFiles.loadCurrent(cache))

        StreamingFiles.markDamaged(cache, 3)
        assertTrue(StreamingFiles.isDamaged(cache, 3))
        assertNull("a damaged generation counts as none", StreamingFiles.loadCurrent(cache))
        assertEquals("the pointer itself stays", 3, StreamingFiles.readCurrent(cache))
        // Twice is the same as once.
        StreamingFiles.markDamaged(cache, 3)
        assertNull(StreamingFiles.loadCurrent(cache))

        // A generation that is gone (Clear cache, or deleted after a swap) is not recreated by the mark.
        StreamingFiles.markDamaged(cache, 9)
        assertFalse(StreamingFiles.generation(cache, 9).exists())
        root.deleteRecursively()
        StreamingFiles.markDamaged(cache, 3)
        assertFalse(root.exists())
    }

    @Test fun theSummaryAndTheStampCarryWhatAMergeIsDecidedBy() {
        val summary = IndexSummary(STREAMING_INDEX_VERSION, 5, listOf("sa", "sb"), emptyList(), listOf(MergedPart("sa", -3), MergedPart("sb", Long.MAX_VALUE)))
        val text = Model.json.encodeToString(IndexSummary.serializer(), summary)
        assertTrue(text.contains("""{"s":"sa","h":-3}"""))
        assertEquals(summary, Model.json.decodeFromString(IndexSummary.serializer(), text))
        val group = PartGroup(Kind.MOVIE, "137", 6, "NETFLIX MOVIES", s = "netflix", st = StreamingFiles.ITEMS, c = 12, key = -77, len = 1234, size = 5000, time = 1_700_000_000_000)
        val stamp = PartStamp(STREAMING_INDEX_VERSION, 1, 2, 3, 4, listOf(group), hash = 99)
        val stampText = Model.json.encodeToString(PartStamp.serializer(), stamp)
        assertTrue(stampText.contains(""""key":-77,"len":1234,"size":5000,"time":1700000000000"""))
        assertEquals(stamp, Model.json.decodeFromString(PartStamp.serializer(), stampText))
        // A category without an items file names no copies file and no size.
        val none = PartGroup(Kind.MOVIE, "138", 7, "NETFLIX KIDS", s = "netflix", st = StreamingFiles.UNKNOWN)
        assertFalse(Model.json.encodeToString(PartGroup.serializer(), none).contains("key"))
        assertEquals(none, Model.json.decodeFromString(PartGroup.serializer(), Model.json.encodeToString(PartGroup.serializer(), none)))
        // 4: a part is one copies file per category and a service's orders are one file. Parts
        // and generations of the formats before it are rebuilt.
        assertEquals(4, STREAMING_INDEX_VERSION)
    }

    @Test fun aSyncedWriteLeavesTheWholeFile() {
        val dir = Fixtures.tempDir("svc")
        val file = File(dir, "current.tmp")
        StreamingFiles.writeSynced(file, "g12".toByteArray(Charsets.UTF_8))
        assertEquals("g12", file.readText())
        StreamingFiles.writeSynced(file, ByteArray(0))
        assertEquals(0L, file.length())
        // A folder sync never throws, wherever it runs and whether or not the folder exists.
        StreamingFiles.syncDir(dir)
        StreamingFiles.syncDir(File(dir, "gone"))
    }

    @Test fun pathsSitWhereTheContractPutsThem() {
        val cache = Cache(Fixtures.tempDir("cache"))
        assertEquals(File(cache.root, "~services"), StreamingFiles.root(cache))
        assertEquals(File(cache.dir("s|1"), "svc-part"), StreamingFiles.partDir(cache, "s|1"))
        assertEquals(File(cache.dir("s|1"), "svc-part.tmp"), StreamingFiles.partTmp(cache, "s|1"))
        val g = StreamingFiles.generation(cache, 2)
        assertEquals(File(cache.root, "~services/g2/s-netflix/orders.bin"), StreamingFiles.ordersFile(g, "netflix"))
        assertEquals(File(cache.dir("s|1"), "svc-part/c-00000000000000ff.bin"), StreamingFiles.partFile(StreamingFiles.partDir(cache, "s|1"), 255))
        assertEquals(File(cache.dir("s|1"), "svc-part/c-ffffffffffffffff.bin"), StreamingFiles.partFile(StreamingFiles.partDir(cache, "s|1"), -1))
        assertEquals(File(cache.root, "~services/g2/s-disney-plus/titles.jsonl"), StreamingFiles.titlesFile(g, "disney-plus"))
        // No source folder can be named like the index's: safeName writes "~" only before hex digits.
        assertFalse(safeName("~services") == StreamingFiles.ROOT)
        assertEquals(ServiceDetect.VERSION * 1000 + TitleRules.VERSION, StreamingFiles.RULES)
    }
}
