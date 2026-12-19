package com.philly.tsrustiptv.core

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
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

    @Test fun partCopyRoundTripsWithDefaultsLeftOut() {
        val plain = PartCopy(k = Kind.MOVIE, f = "velmor tide", n = "Velmor Tide", g = 0, o = 3, i = "101")
        val text = Model.json.encodeToString(PartCopy.serializer(), plain)
        assertEquals("""{"k":"movie","f":"velmor tide","n":"Velmor Tide","g":0,"o":3,"i":"101"}""", text)
        assertEquals(plain, Model.json.decodeFromString(PartCopy.serializer(), text))
        // The build skips movie lines by this prefix without decoding them.
        assertTrue(text.startsWith("{\"k\":\"movie\""))

        val full = PartCopy(Kind.SERIES, "\u0001sa|series|7", "Brennhal", 2019, "US", 2020, 4, 9, "7", "p.jpg", 1_700_000_000, "7.5", ne = true)
        val fullText = Model.json.encodeToString(PartCopy.serializer(), full)
        assertTrue(fullText.contains("\"ne\":true"))
        assertTrue(fullText.contains("\\u0001"))
        assertFalse(fullText.contains("\n"))
        assertEquals(full, Model.json.decodeFromString(PartCopy.serializer(), fullText))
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
        val stamp = PartStamp(STREAMING_INDEX_VERSION, 1, 2, 3, 4, emptyList(), hash = 99, lengths = mapOf("netflix" to 1234L))
        val stampText = Model.json.encodeToString(PartStamp.serializer(), stamp)
        assertTrue(stampText.contains(""""lengths":{"netflix":1234}"""))
        assertEquals(stamp, Model.json.decodeFromString(PartStamp.serializer(), stampText))
        // The format changed in review round 1 (parts, lengths, hash): generations of the first format are rebuilt.
        assertTrue(STREAMING_INDEX_VERSION >= 2)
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
        assertEquals(File(cache.root, "~services/g2/s-netflix/order-facet-uhd.bin"), StreamingFiles.orderFile(g, "netflix", "facet-uhd"))
        assertEquals(File(cache.root, "~services/g2/s-disney-plus/titles.jsonl"), StreamingFiles.titlesFile(g, "disney-plus"))
        // No source folder can be named like the index's: safeName writes "~" only before hex digits.
        assertFalse(safeName("~services") == StreamingFiles.ROOT)
        assertEquals(ServiceDetect.VERSION * 1000 + TitleRules.VERSION, StreamingFiles.RULES)
    }
}
