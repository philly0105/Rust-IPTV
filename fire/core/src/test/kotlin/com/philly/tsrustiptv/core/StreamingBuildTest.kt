package com.philly.tsrustiptv.core

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.builtins.ListSerializer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test
import java.io.File

/**
 * The index build through StreamingBuilder.build() (contract B 4.4, 10): parts, the merge, the
 * files of a generation, and what happens when the cache changes under it. Every generation a test
 * makes is checked whole against the reference merge of TitleMergeTest (mergeAll) run straight over
 * the cache, and every test ends with no request on the fake HTTP layer.
 */
class StreamingBuildTest {
    @Before fun quickRetries() {
        XtreamProvider.retryDelayMs = 0
    }

    // ---- reading a generation back ---------------------------------------------------------------

    private class Line(val offset: Int, val row: TitleRow)

    private class Generation(val n: Int, val dir: File, val summary: IndexSummary) {
        fun digest(service: ServiceId): ServiceDigest? = summary.services.firstOrNull { it.id == service.id }

        fun lines(service: ServiceId): List<Line> {
            val file = StreamingFiles.titlesFile(dir, service.id)
            if (!file.isFile) return emptyList()
            val bytes = file.readBytes()
            val out = ArrayList<Line>()
            var start = 0
            for (i in bytes.indices) {
                if (bytes[i] == '\n'.code.toByte()) {
                    out += Line(start, Model.json.decodeFromString(TitleRow.serializer(), String(bytes, start, i - start, Charsets.UTF_8)))
                    start = i + 1
                }
            }
            assertEquals("every line ends with a newline", bytes.size, start)
            return out
        }

        fun rows(service: ServiceId): List<TitleRow> = lines(service).map { it.row }

        /** An order's title offsets: its entries of the service's orders file, from where the digest says it starts. */
        fun offsets(service: ServiceId, orderId: String): IntArray? {
            val d = digest(service) ?: return null
            val entries = d.orders[orderId] ?: return null
            return StreamingFiles.readOrder(StreamingFiles.ordersFile(dir, service.id), d.at.getValue(orderId), entries)
        }

        /** The shown names along an order. */
        fun order(service: ServiceId, orderId: String): List<String> {
            val byOffset = lines(service).associate { it.offset to it.row }
            return (offsets(service, orderId) ?: return emptyList()).map { byOffset.getValue(it).n }
        }

        fun refOf(service: ServiceId, row: TitleRow, copy: CopyRow): String {
            val g = digest(service)!!.groups[copy.g]
            return ref(summary.sources[g.s], g.k, copy.i)
        }
    }

    private fun current(app: TestApp): Generation {
        val loaded = StreamingFiles.loadCurrent(app.cache)
        assertNotNull("a generation is on disk", loaded)
        val (n, summary) = loaded!!
        return Generation(n, StreamingFiles.generation(app.cache, n), summary)
    }

    private fun assertNoRequests(app: TestApp) = assertEquals("the index asked a provider", emptyList<FakeHttp.Call>(), app.http.calls.toList())

    private fun itemYear(item: CatalogItem): String = when (item) {
        is Movie -> item.year
        is Series -> item.year
        else -> ""
    }

    /** One title of the reference merge: its key, its refs with the preferred copy first, its shown name. */
    private data class RefTitle(val k: String, val key: String, val y: Int, val refs: List<String>, val n: String)

    private fun itemPoster(item: CatalogItem): String = when (item) {
        is Movie -> item.poster
        is Series -> item.poster
        else -> ""
    }

    private fun itemRating(item: CatalogItem): String = when (item) {
        is Movie -> item.rating
        is Series -> item.rating
        else -> ""
    }

    /**
     * The reference merge of one service straight from the cache: mergeAll per kind over every copy,
     * with the cuts of TitleBounds (an item whose id is too long is no copy; the name and key cut
     * as the build cuts them) and the copies a row keeps chosen here on their own terms.
     */
    private fun reference(app: TestApp, sources: List<String>, service: ServiceId): List<RefTitle> {
        val out = ArrayList<RefTitle>()
        for (kind in listOf(Kind.MOVIE, Kind.SERIES)) {
            val copies = ArrayList<TestCopy>()
            sources.forEachIndexed { s, id ->
                val groups = app.cache.groups(id, kind) ?: return@forEachIndexed
                for (m in StreamingGroups.matched(groups, kind)) {
                    if (m.match.service != service) continue
                    val items = app.cache.items(id, kind, m.group.index) ?: continue
                    items.forEachIndexed { o, item ->
                        if (item.id.isEmpty() || isSeparatorName(item.name) || !TitleBounds.idFits(item.id)) return@forEachIndexed
                        val rank = TitleMerge.rank(m.match.lang, m.match.facets, s.toLong(), m.group.index.toLong(), o.toLong())
                        val name = TitleRules.name(item.name).let { n ->
                            n.copy(key = if (n.key.isEmpty()) "" else TitleBounds.key(n.key), display = TitleBounds.name(n.display))
                        }
                        copies += TestCopy(ref(id, kind, item.id), name, itemYear(item), rank)
                    }
                }
            }
            for (t in mergeAll(copies)) {
                out += RefTitle(kind, t.fkey, t.ryear, kept(t.copies).map { it.ref }, TitleRules.shownName(t.copies[0].name.display, t.fkey))
            }
        }
        return out.sortedWith(compareBy({ it.k }, { it.key }, { it.y }))
    }

    /**
     * The copies a row keeps, from copies in (rank, ref) order: up to COPIES_MAX, the first of each
     * category (its source and category position, read from the rank's bits) before the rest.
     */
    private fun kept(copies: List<TestCopy>): List<TestCopy> {
        val max = TitleBounds.COPIES_MAX
        if (copies.size <= max) return copies
        fun category(c: TestCopy) = (c.rank shr 24) and ((1L shl 34) - 1)
        val firsts = copies.distinctBy(::category).take(max)
        val chosen = java.util.Collections.newSetFromMap(java.util.IdentityHashMap<TestCopy, Boolean>()).apply { addAll(firsts) }
        for (c in copies) if (chosen.size < max) chosen.add(c)
        return copies.filter { it in chosen }
    }

    private val tieOrder = compareBy<TitleRow>({ it.key }, { it.y }, { it.k })

    private val byDate = Comparator<TitleRow> { a, b ->
        val x = a.c[0].a
        val y = b.c[0].a
        when {
            x == y -> tieOrder.compare(a, b)
            x == 0L -> 1
            y == 0L -> -1
            else -> y.compareTo(x)
        }
    }

    private val byRating = compareByDescending<TitleRow> { TitleRules.rating(it.c[0].r) }.then(tieOrder)

    /**
     * Checks a whole generation against the cache it was built from: the summary's sources, every
     * service's titles against the reference merge, copies pointing at their cached items, the line
     * order, combos, every order file, refs.bin and keys.bin. Returns it.
     */
    private fun verify(app: TestApp): Generation {
        val gen = current(app)
        val sources = app.store.sources().map { it.id }.filter { app.cache.meta(it) != null }
        assertEquals(sources, gen.summary.sources)
        assertEquals(STREAMING_INDEX_VERSION, gen.summary.v)
        var refRecords = 0
        var keyRecords = 0
        val refsFile = StreamingFiles.refsFile(gen.dir)
        val keysFile = StreamingFiles.keysFile(gen.dir)
        assertEquals("services in ServiceId order", gen.summary.services.map { it.id }, ServiceId.entries.map { it.id }.filter { id -> gen.summary.services.any { it.id == id } })
        for (service in ServiceId.entries) {
            val digest = gen.digest(service)
            val expected = reference(app, sources, service)
            if (digest == null) {
                assertTrue("${service.id} has titles but no digest", expected.isEmpty())
                assertFalse(StreamingFiles.serviceDir(gen.dir, service.id).exists())
                continue
            }
            val lines = gen.lines(service)
            val rows = lines.map { it.row }
            assertEquals(digest.titles, rows.size)
            assertEquals("${service.id}: titles in tie order", rows.sortedWith(tieOrder), rows)

            val got = rows.map { r -> RefTitle(r.k, r.key, r.y, r.c.map { gen.refOf(service, r, it) }, r.n) }
                .sortedWith(compareBy({ it.k }, { it.key }, { it.y }))
            assertEquals("${service.id}: the merge", expected, got)

            // Every copy points at its item, by group index and position, in the cache as it is now.
            for (r in rows) for (c in r.c) {
                val g = digest.groups[c.g]
                val src = gen.summary.sources[g.s]
                assertEquals(g.k, r.k)
                assertEquals(g.id, app.cache.groups(src, g.k)!![g.gi].id)
                val item = app.cache.items(src, g.k, g.gi)!![c.o]
                assertEquals(c.i, item.id)
                assertEquals(TitleBounds.poster(itemPoster(item)), c.p)
                assertEquals(TitleBounds.rating(itemRating(item)), c.r)
            }

            // Combos count every title once, by the groups of all its copies and of its English ones.
            assertEquals(rows.size, digest.combos.sumOf { it.n })
            for ((x, combo) in digest.combos.withIndex()) {
                val members = rows.filter { it.x == x }
                assertEquals(combo.n, members.size)
                assertEquals(combo.rated, members.count { TitleRules.rating(it.c[0].r) != null })
                assertEquals(combo.dated, members.count { it.c[0].a > 0 })
                for (m in members) {
                    assertEquals(combo.k, m.k)
                    assertEquals(combo.g, m.c.map { it.g }.distinct().sorted())
                    assertEquals(combo.ge, m.c.filter { !it.ne }.map { it.g }.distinct().sorted())
                }
            }

            // Order files: membership by ServiceRows.inRail, sorted by date or rating, ties by key, year, kind.
            fun railTitle(r: TitleRow) = RailTitle(r.k, r.c[0].a, TitleRules.rating(r.c[0].r), FacetSet(r.c.fold(0) { acc, c -> acc or digest.groups[c.g].f }))
            val expectedOrders = LinkedHashMap<String, List<TitleRow>>()
            expectedOrders[StreamingFiles.ORDER_ALL] = rows.sortedWith(byDate)
            expectedOrders[StreamingFiles.ORDER_ALL_MOVIES] = rows.filter { it.k == Kind.MOVIE }.sortedWith(byDate)
            expectedOrders[StreamingFiles.ORDER_ALL_SERIES] = rows.filter { it.k == Kind.SERIES }.sortedWith(byDate)
            val specs = listOf(
                RailSpec("new", null, null, RowSort.ADDED), RailSpec("top", null, null, RowSort.RATING),
                RailSpec("new-movies", Kind.MOVIE, null, RowSort.ADDED), RailSpec("new-series", Kind.SERIES, null, RowSort.ADDED),
            )
            for (spec in specs) expectedOrders[spec.id] = rows.filter { ServiceRows.inRail(spec, railTitle(it)) }.sortedWith(if (spec.sort == RowSort.RATING) byRating else byDate)
            for (facet in ServiceRows.ROW_FACETS) {
                val spec = RailSpec("facet-${facet.id}", null, facet, RowSort.ADDED)
                val members = rows.filter { ServiceRows.inRail(spec, railTitle(it)) }
                if (members.isNotEmpty()) expectedOrders[spec.id] = members.sortedWith(byDate)
            }
            assertEquals(expectedOrders.keys, digest.orders.keys)
            assertTrue("no year orders", digest.orders.keys.none { it.startsWith("year-") })
            val names = StreamingFiles.serviceDir(gen.dir, service.id).list()!!.toSet()
            assertEquals(setOf(StreamingFiles.TITLES, StreamingFiles.ORDERS), names)
            // The orders lie one after another in orders.bin, in the digest's order, and fill it.
            var next = 0
            for ((id, entries) in digest.orders) {
                assertEquals("${service.id} $id starts where the one before ends", next, digest.at[id])
                next += entries
            }
            assertEquals(digest.orders.keys, digest.at.keys)
            assertEquals(next, StreamingFiles.orderSize(StreamingFiles.ordersFile(gen.dir, service.id)))
            val offsetOf = lines.associate { it.row to it.offset }
            for ((id, members) in expectedOrders) {
                assertEquals("${service.id} $id", members.size, digest.orders[id])
                assertEquals("${service.id} $id", members.map { offsetOf.getValue(it) }, gen.offsets(service, id)!!.toList())
            }

            // refs.bin finds each copy's title in this service; keys.bin finds each title by its block key.
            for (line in lines) {
                val r = line.row
                val refs = r.c.map { gen.refOf(service, r, it) }.distinct()
                refRecords += refs.size
                for (ref in refs) {
                    assertTrue(StreamingFiles.findRecords(refsFile, StreamingFiles.refHash(ref))!!.contains(IndexRecord(service.ordinal, line.offset)))
                }
                val g = digest.groups[r.c[0].g]
                val item = app.cache.items(gen.summary.sources[g.s], g.k, g.gi)!![r.c[0].o]
                val base = TitleMerge.keyInput(TitleRules.name(item.name), refs[0], itemYear(item)).base
                assertTrue(StreamingFiles.findRecords(keysFile, StreamingFiles.keyHash(r.k, base))!!.contains(IndexRecord(service.ordinal, line.offset)))
                keyRecords++
            }
        }
        assertEquals(refRecords * 13L, refsFile.length())
        assertEquals(keyRecords * 13L, keysFile.length())
        assertNoTemporaryFolders(app)
        return gen
    }

    private fun assertNoTemporaryFolders(app: TestApp) {
        for (s in app.store.sources()) assertFalse("a part left half built", StreamingFiles.partTmp(app.cache, s.id).exists())
        val left = StreamingFiles.root(app.cache).list()?.filter { it.endsWith(".tmp") } ?: emptyList()
        assertEquals("a generation or pointer left half written", emptyList<String>(), left)
    }

    private fun build(app: TestApp): BuildReport = runBlocking { StreamingFixtures.builder(app).build() }

    /** The copies file of a source's first category that feeds `service` and holds a copy. */
    private fun copiesFile(app: TestApp, source: String, service: ServiceId): File {
        val part = StreamingFiles.partDir(app.cache, source)
        val group = StreamingFiles.readStamp(part)!!.groups.first { it.s == service.id && it.c > 0 }
        return StreamingFiles.partFile(part, group.key)
    }

    /** Checks that a part's folder holds its stamp and the copies files the stamp names, each of its length, and nothing else. */
    private fun assertPartIsWhatItsStampSays(app: TestApp, source: String): PartStamp {
        val part = StreamingFiles.partDir(app.cache, source)
        val stamp = StreamingFiles.readStamp(part)!!
        val named = HashSet<String>()
        for (g in stamp.groups) {
            assertEquals("${g.n}: a file exactly when it has a copy", g.c > 0, g.len > 0)
            if (g.len == 0L) continue
            val file = StreamingFiles.partFile(part, g.key)
            assertEquals(g.n, g.len, file.length())
            named += file.name
        }
        assertEquals(named + StreamingFiles.STAMP, part.list()!!.toSet())
        return stamp
    }

    // ---- the small catalog -----------------------------------------------------------------------

    @Test fun theSmallCatalogBuildsWhatTheReferenceMergeGives() {
        val app = TestApp()
        val small = StreamingFixtures.small(app)
        val report = build(app)
        assertEquals(2, report.partsBuilt)
        assertEquals(0, report.partsDeleted)
        assertTrue(report.merged)
        assertFalse(report.outOfMemory)
        val gen = verify(app)
        assertEquals(gen.summary.services.sumOf { it.titles }, report.titles)
        assertEquals(1, gen.n)

        val netflix = gen.rows(ServiceId.NETFLIX)
        fun row(name: String, kind: String = Kind.MOVIE) = netflix.single { it.n == name && it.k == kind }
        fun refs(r: TitleRow) = r.c.map { gen.refOf(ServiceId.NETFLIX, r, it) }

        // One film from three categories of two sources: the plain English copy of the first source leads.
        val velmor = row("Velmor Tide")
        assertEquals(2019, velmor.y)
        assertEquals(listOf(small.ref("velmor"), small.ref("velmorB"), small.ref("velmorDv")), refs(velmor))
        // The series of the same name is its own title.
        assertEquals(listOf(small.ref("velmorSeries")), refs(row("Velmor Tide", Kind.SERIES)))
        // A lone origin tag merges with the untagged copy; provider years one apart are one title.
        assertEquals(listOf(small.ref("quillan"), small.ref("quillanUs")), refs(row("Quillan Rise")))
        assertEquals(2012, row("Orvane").y)
        assertEquals(listOf(small.ref("orvane"), small.ref("orvaneB")), refs(row("Orvane")))
        // The heading row added nothing; the unmatched category fed no service.
        assertTrue(netflix.none { it.n.contains("NEW") })
        assertTrue(gen.summary.services.flatMap { s -> s.groups }.none { it.n == "IR - PERSIAN SUB/DUB" })

        // The brand-only Marvel category feeds Disney+ with its facet.
        val disney = gen.digest(ServiceId.DISNEY_PLUS)!!
        assertEquals(listOf("DISNEY+ MOVIES", "MARVEL MOVIES (MULTI)"), disney.groups.map { it.n })
        assertEquals(listOf("Ironvault Saga"), gen.order(ServiceId.DISNEY_PLUS, "facet-marvel"))
        // Viaplay, Showtime, HBO Max and Prime Video each have their digest.
        for (s in listOf(ServiceId.VIAPLAY, ServiceId.SHOWTIME, ServiceId.HBO_MAX, ServiceId.PRIME_VIDEO)) assertNotNull(s.id, gen.digest(s))
        assertNull(gen.digest(ServiceId.CRUNCHYROLL))
        assertNoRequests(app)
    }

    // ---- the whole output, pinned ----------------------------------------------------------------

    /**
     * What a generation holds for the queries, hashed in four pieces whatever files hold it: the
     * summary's services, every title line, every order and the two record files.
     */
    private fun contentHashes(gen: Generation): Map<String, String> {
        fun sha() = java.security.MessageDigest.getInstance("SHA-256")
        fun hex(d: java.security.MessageDigest) = d.digest().take(8).joinToString("") { "%02x".format(it) }
        val summary = sha()
        val titles = sha()
        val orders = sha()
        val records = sha()
        summary.update(gen.summary.sources.joinToString("\n").toByteArray())
        for (digest in gen.summary.services) {
            val service = ServiceId.entries.first { it.id == digest.id }
            summary.update(Model.json.encodeToString(ServiceDigest.serializer(), digest.copy(orders = emptyMap(), at = emptyMap())).toByteArray())
            summary.update(digest.orders.entries.joinToString(",") { "${it.key}=${it.value}" }.toByteArray())
            titles.update(StreamingFiles.titlesFile(gen.dir, digest.id).readBytes())
            for (id in digest.orders.keys) {
                orders.update(id.toByteArray())
                for (offset in gen.offsets(service, id)!!) orders.update(java.nio.ByteBuffer.allocate(4).putInt(offset).array())
            }
        }
        records.update(StreamingFiles.refsFile(gen.dir).readBytes())
        records.update(StreamingFiles.keysFile(gen.dir).readBytes())
        return linkedMapOf("summary" to hex(summary), "titles" to hex(titles), "orders" to hex(orders), "records" to hex(records))
    }

    /**
     * Two sources whose titles carry what the title rules strip (language prefixes, years, origin
     * tags, quality words), with names repeating across categories and sources so copies merge.
     */
    private fun noisySources(app: TestApp) {
        val prefixes = listOf("", "", "", "EN - ", "|FR| ", "4K - ", "NF - ", "DE: ", "[MULTI] ", "EN | ")
        val tails = listOf("", "", " (2019)", " - 2018", " (US)", " (2017) (GB)", " FHD", " [4K]", " 1080p HEVC", "  (HD)", " - 2016 (US) FHD", " (CA)")
        val random = java.util.Random(77)
        for (source in listOf("na", "nb")) {
            var t = 0
            fun titles(kind: String, n: Int) = (0 until n).map {
                t++
                val name = prefixes[random.nextInt(prefixes.size)] + StreamingFixtures.title(700_000L + random.nextInt(400)) + tails[random.nextInt(tails.size)]
                FixtureTitle(
                    "${kind[0]}$t", name, year = if (t % 4 == 0) "${2015 + t % 5}" else "", rating = if (t % 3 == 0) "" else "${t % 9 + 1}.${t % 10}",
                    added = if (t % 5 == 0) 0 else 1_690_000_000L + random.nextInt(1_000_000), poster = if (t % 6 == 0) "" else "https://img.example/$source/$t.jpg",
                )
            }
            StreamingFixtures.writeSource(
                app, source,
                movies = listOf(
                    FixtureGroup("NETFLIX MOVIES", titles(Kind.MOVIE, 300)), FixtureGroup("NETFLIX KIDS", titles(Kind.MOVIE, 120)),
                    FixtureGroup("NETFLIX MOVIES ⁴ᴷ ³⁸⁴⁰ᴾ ᴰᵒˡᵇʸ ⱽᶦˢᶦᵒⁿ", titles(Kind.MOVIE, 80)), FixtureGroup("DISNEY+ MOVIES", titles(Kind.MOVIE, 150)),
                    FixtureGroup("AMAZON MOVIES", titles(Kind.MOVIE, 150)), FixtureGroup("GR - NETFLIX", titles(Kind.MOVIE, 40)),
                ),
                series = listOf(FixtureGroup("NETFLIX  SERIES", titles(Kind.SERIES, 200)), FixtureGroup("HBO MAX SERIES", titles(Kind.SERIES, 100))),
            )
        }
    }

    @Test fun theIndexOfAFixedLibraryIsWhatItWasBeforeTheBuildWasMadeFaster() {
        // The hashes below were taken from the build as it was before the title rules got their
        // prechecks and the parts their per-category files: a faster build must write the same
        // titles, orders and records for the same library. A change that means to alter the index
        // (new rules, a new line format) takes new hashes here, on purpose.
        val app = TestApp()
        StreamingFixtures.small(app)
        noisySources(app)
        StreamingFixtures.large(app, sources = 4, perSource = 3_000, groups = 40, bigGroup = 400)
        assertTrue(build(app).merged)
        val gen = verify(app)
        assertEquals(
            mapOf("summary" to "d3083fdd694e0e84", "titles" to "0414a3d115118bf7", "orders" to "4c6b6e672d7e74d0", "records" to "9fc8cababe268cf6"),
            contentHashes(gen),
        )
        assertNoRequests(app)
    }

    // ---- reading an items file -------------------------------------------------------------------

    private fun serializerItems(bytes: ByteArray): List<PartItem>? = try {
        Model.json.decodeFromString(ListSerializer(PartItem.serializer()), String(bytes, Charsets.UTF_8))
    } catch (e: Exception) {
        null
    }

    private fun shown(items: List<PartItem>?): String? =
        items?.joinToString("\n") { listOf(it.id, it.name, it.poster, it.year, it.rating, it.added.toString()).joinToString("\u0001") }

    /** What PartItemReader read is what the serializer reads; it may give a file up, never read it differently. */
    private fun assertReadAsTheSerializerReads(bytes: ByteArray): Boolean {
        // The buffer a build reads into is longer than the file and holds what the last file left.
        val buffer = bytes + "\"}],{\"id\":\"left\"}]".toByteArray()
        val read = PartItemReader(buffer, bytes.size).items() ?: return false
        val expected = serializerItems(bytes)
        if (expected == null || shown(expected) != shown(read)) {
            fail("read differently from the serializer: ${String(bytes, Charsets.UTF_8)}\nserializer: ${shown(expected)}\nreader:     ${shown(read)}")
        }
        return true
    }

    @Test fun anItemsFileIsReadAsTheSerializerReadsIt() {
        val random = java.util.Random(20261220)
        val alphabet = listOf(
            "a", "Z", "7", " ", "\"", "\\", "/", "\n", "\t", "\b", "\u000c", "\r", "\u0000", "\u001f", "\u007f", "\u0080", "é", "\u07ff", "\u0800",
            "東", "\uFFFF", "🎬", "\uD83C", "\uDFAC", "\u2028", "{", "}", "[", "]", ",", ":", "null", "true", "\\u0041", "id",
        )
        fun text(max: Int = 24): String = buildString { repeat(random.nextInt(max)) { append(alphabet[random.nextInt(alphabet.size)]) } }
        fun maybe(): String = if (random.nextBoolean()) text() else ""
        // Any number of up to 18 digits: the reader leaves a longer one to the serializer (a
        // date in seconds has ten).
        fun added(): Long = when (random.nextInt(5)) {
            0 -> 0
            1 -> random.nextLong() / 10
            2 -> 999_999_999_999_999_999L
            3 -> -random.nextInt(1000).toLong()
            else -> 1_600_000_000L + random.nextInt(100_000_000)
        }
        fun movies(n: Int): ByteArray = Model.json.encodeToString(
            ListSerializer(Movie.serializer()),
            List(n) {
                Movie(
                    text(), maybe(), maybe(), maybe(), maybe(), maybe(), added(), maybe(), if (random.nextBoolean()) text() else null,
                    cmd = if (random.nextInt(4) == 0) text() else null, hasFiles = if (random.nextInt(4) == 0) random.nextBoolean() else null,
                )
            },
        ).toByteArray()
        fun series(n: Int): ByteArray = Model.json.encodeToString(
            ListSerializer(Series.serializer()),
            List(n) { Series(text(), maybe(), maybe(), maybe(), maybe(), maybe(), added(), if (random.nextInt(3) == 0) random.nextInt() else null) },
        ).toByteArray()

        // What the cache writes is read here, every file of it: the serializer's own output for
        // movies and series of any text, with and without each field.
        repeat(3_000) {
            val bytes = if (it % 2 == 0) movies(random.nextInt(5)) else series(random.nextInt(5))
            assertTrue("a file the cache wrote was given up: ${String(bytes, Charsets.UTF_8)}", assertReadAsTheSerializerReads(bytes))
        }
        // A catalog's items files, as the fixtures write them through the cache.
        val app = TestApp()
        StreamingFixtures.small(app)
        noisySources(app)
        var files = 0
        for (source in app.store.sources()) {
            for (file in app.cache.dir(source.id).listFiles { f -> f.name.startsWith("movie-g-") || f.name.startsWith("series-g-") }.orEmpty()) {
                assertTrue(file.name, assertReadAsTheSerializerReads(file.readBytes()))
                files++
            }
        }
        assertTrue(files > 20)

        // Files in other shapes: each is read as the serializer reads it or given up, and the
        // ones the serializer refuses are given up.
        val shapes = listOf(
            "[]", "[{}]", "", "[", "]", "{}", "null", "[null]", "[[]]", "[] ", " []", "[]]", "\uFEFF[]",
            """[{"id":"1"}]""", """[{"id":"1"},{"id":"2","name":"b"}]""", """[{"id":"1"},]""", """[{"id":"1",}]""", """[{"id":"1"}{"id":"2"}]""",
            """[{"name":"no id"}]""", """[{"id":"1","id":"2"}]""", """[{"id":"1","name":"a","name":"b"}]""", """[{"id":"1","x":1,"x":2}]""",
            """[{"id": "1"}]""", """[ {"id":"1"}]""", """[{"id":"1"} ]""", "[{\"id\":\"1\"}]\n", "[{\"id\":\"1\",\n\"name\":\"a\"}]",
            """[{"i\u0064":"1"}]""", """[{"id":"1","n\u0061me":"a"}]""", """[{"id":"1","name":"\u0041\n\"\\\/"}]""", """[{"id":"1","name":"\q"}]""",
            """[{"id":"1","url":"\q"}]""", """[{"id":"1","url":"a\"b"}]""", """[{"id":"1","name":"\ud83c"}]""", """[{"id":"1","name":"\u00"}]""",
            """[{"id":"1","name":null}]""", """[{"id":null}]""", """[{"id":1}]""", """[{"id":"1","name":7}]""", """[{"id":"1","year":2019}]""",
            """[{"id":"1","added":5}]""", """[{"id":"1","added":-5}]""", """[{"id":"1","added":0}]""", """[{"id":"1","added":-0}]""",
            """[{"id":"1","added":05}]""", """[{"id":"1","added":"5"}]""", """[{"id":"1","added":5.0}]""", """[{"id":"1","added":5e3}]""",
            """[{"id":"1","added":999999999999999999}]""", """[{"id":"1","added":9223372036854775807}]""", """[{"id":"1","added":9223372036854775808}]""", """[{"id":"1","added":-9223372036854775808}]""",
            """[{"id":"1","added":-}]""", """[{"id":"1","added":}]""", """[{"id":"1","added":null}]""", """[{"id":"1","added":true}]""",
            """[{"id":"1","headers":{"userAgent":"x"}}]""", """[{"id":"1","headers":{"userAgent":}}]""", """[{"id":"1","list":[1,2]}]""", """[{"id":"1","x":{}}]""",
            """[{"id":"1","x":true}]""", """[{"id":"1","x":false}]""", """[{"id":"1","x":null}]""", """[{"id":"1","x":tru}]""", """[{"id":"1","x":nullx}]""",
            """[{"id":"1","x":12}]""", """[{"id":"1","x":-12}]""", """[{"id":"1","x":1.5}]""", """[{"id":"1","x":abc}]""", """[{"id":"1","x":}]""",
            """[{"id":"1","":"empty name"}]""", """[{"id":"1" "name":"a"}]""", """[{"id":"1","name"}]""", """[{"id":"1","name":}]""", """[{"id":"1","name":"a}]""",
            """[{"id":"1","name":"a\"}]""", """[{"id":"1","name":"a\\"}]""", """[{id:"1"}]""", """[{"id":'1'}]""", """{"id":"1"}""", """["id"]""",
            "[{\"id\":\"1\",\"name\":\"a\tb\nc\u0000d\"}]", "[{\"id\":\"1\",\"x\":\"a\tb\nc\"}]", "[{\"id\":\"1\",\"a\tb\":\"c\"}]",
        ).map { it.toByteArray() } + listOf(
            // Bytes that are no UTF-8, in a kept string, a skipped one and a member name.
            "[{\"id\":\"1\",\"name\":\"a".toByteArray() + byteArrayOf(0xE2.toByte(), 0x82.toByte()) + "\"}]".toByteArray(),
            "[{\"id\":\"1\",\"name\":\"".toByteArray() + byteArrayOf(0xF0.toByte(), 0x9F.toByte(), 0x8E.toByte()) + "\"}]".toByteArray(),
            "[{\"id\":\"1\",\"name\":\"".toByteArray() + byteArrayOf(0xC0.toByte(), 0xA2.toByte(), 0xFF.toByte(), 0x80.toByte()) + "b\"}]".toByteArray(),
            "[{\"id\":\"1\",\"url\":\"".toByteArray() + byteArrayOf(0xFF.toByte()) + "\"}]".toByteArray(),
            "[{\"id\":\"1\",\"".toByteArray() + byteArrayOf(0xE2.toByte()) + "\":\"v\"}]".toByteArray(),
        )
        for (bytes in shapes) assertReadAsTheSerializerReads(bytes)
        for (shape in listOf("[]", """[{"id":"1"},{"id":"2","name":"b"}]""", """[{"id":"1","added":-5}]""", """[{"id":"1","x":true}]""")) {
            assertTrue(shape, assertReadAsTheSerializerReads(shape.toByteArray()))
        }

        // Every file above cut short at each length, and with bytes changed, put in and taken out:
        // a damaged file is the serializer's to refuse.
        val marks = "[]{}\",:\\ \n0123456789-.eutrnfalsid".toByteArray()
        val seeds = shapes + List(60) { if (it % 2 == 0) movies(1 + random.nextInt(3)) else series(1 + random.nextInt(3)) }
        var damaged = 0
        var readDamaged = 0
        for (seed in seeds) {
            for (cut in 0 until seed.size) {
                damaged++
                if (assertReadAsTheSerializerReads(seed.copyOf(cut))) readDamaged++
            }
            repeat(400) {
                var bytes = seed
                repeat(1 + random.nextInt(3)) {
                    val at = if (bytes.isEmpty()) 0 else random.nextInt(bytes.size)
                    val byte = if (random.nextInt(4) == 0) random.nextInt(256).toByte() else marks[random.nextInt(marks.size)]
                    bytes = when (if (bytes.isEmpty()) 1 else random.nextInt(3)) {
                        0 -> bytes.copyOf().also { it[at] = byte }
                        1 -> bytes.copyOfRange(0, at) + byte + bytes.copyOfRange(at, bytes.size)
                        else -> bytes.copyOfRange(0, at) + bytes.copyOfRange(at + 1, bytes.size)
                    }
                }
                damaged++
                if (assertReadAsTheSerializerReads(bytes)) readDamaged++
            }
        }
        assertTrue("$damaged damaged files", damaged > 50_000)
        assertTrue("some damage leaves a file the reader still reads ($readDamaged)", readDamaged > 1_000)
    }

    @Test fun aCategorysCopiesAreNamedByItsOwnItemsWhateverWasReadBeforeIt() {
        // One buffer holds every items file a build reads, so a short file is read after a long
        // one into bytes the long one left. The same category must get the same key (a hash of its
        // items) and the same copies behind a long category as alone.
        val app = TestApp()
        val short = FixtureGroup("DISNEY+ MOVIES", listOf(FixtureTitle("4", "Corrin Vale", added = 6), FixtureTitle("5", "Ammoran Vell (2019)", rating = "6.1")), id = "c")
        val long = FixtureGroup("AMAZON MOVIES", (0 until 400).map { FixtureTitle("a$it", StreamingFixtures.title(900_000L + it), added = 9) }, id = "l")
        StreamingFixtures.writeSource(app, "behind", listOf(long, short))
        StreamingFixtures.writeSource(app, "alone", listOf(short))
        assertEquals(3, build(app).categoriesBuilt)
        verify(app)
        val behind = assertPartIsWhatItsStampSays(app, "behind").groups.single { it.id == "c" }
        val alone = assertPartIsWhatItsStampSays(app, "alone").groups.single { it.id == "c" }
        assertEquals(alone.key, behind.key)
        assertEquals(alone.len, behind.len)
        assertTrue(
            StreamingFiles.partFile(StreamingFiles.partDir(app.cache, "alone"), alone.key).readBytes()
                .contentEquals(StreamingFiles.partFile(StreamingFiles.partDir(app.cache, "behind"), behind.key).readBytes()),
        )
        assertNoRequests(app)
    }

    @Test fun aGermanTitleInsideAnEnglishCategoryIsMarkedNonEnglish() {
        val app = TestApp()
        val small = StreamingFixtures.small(app)
        build(app)
        val gen = current(app)
        val digest = gen.digest(ServiceId.NETFLIX)!!
        // The German title by its own name; Kelaros Night by its Greek category (the category half,
        // read once per group). Every other copy is English.
        val nonEnglish = setOf(small.ref("brennhal"), small.ref("kelaros"))
        for (r in gen.rows(ServiceId.NETFLIX)) for (c in r.c) {
            val ref = gen.refOf(ServiceId.NETFLIX, r, c)
            assertEquals(ref, ref in nonEnglish, c.ne)
        }
        val brennhal = gen.rows(ServiceId.NETFLIX).single { r -> r.c.any { gen.refOf(ServiceId.NETFLIX, r, it) == small.ref("brennhal") } }
        assertEquals("Brennhal Ufer", brennhal.n)
        val combo = digest.combos[brennhal.x]
        assertEquals("counted under all", 1, combo.g.size)
        assertEquals("left out of the English-only count", emptyList<Int>(), combo.ge)
        // The category of a title outside the English scope keeps its language for the read rules.
        val greek = digest.groups.single { it.n == "GR - NETFLIX" }.l
        assertEquals("el", greek)
        assertFalse(ServiceLanguage.inEnglishScope(greek))
        assertNoRequests(app)
    }

    @Test fun ordersOfOneKindAndTheUhdRailWithADolbyVisionOnlyCategory() {
        val app = TestApp()
        StreamingFixtures.small(app)
        build(app)
        val gen = current(app)
        val netflix = ServiceId.NETFLIX
        assertEquals(listOf("Harrow Fen", "Velmor Tide"), gen.order(netflix, StreamingFiles.ORDER_ALL_SERIES))
        assertEquals(
            listOf("Saltmere", "Kelaros Night", "Pimble Lane", "Pimble Lane 2", "Brennhal Ufer", "Quillan Rise", "Velmor Tide", "Orvane", "Tessaly Drift"),
            gen.order(netflix, StreamingFiles.ORDER_ALL_MOVIES),
        )
        // NETFLIX DOLBY VISION names no 4K, yet Dolby Vision counts as 4K: Velmor Tide is in through it.
        val dvOnly = gen.digest(netflix)!!.groups.single { it.n == "NETFLIX DOLBY VISION" }
        assertTrue(ServiceFacet.DOLBY_VISION in FacetSet(dvOnly.f))
        assertFalse(ServiceFacet.UHD in FacetSet(dvOnly.f))
        assertEquals(listOf("Saltmere", "Velmor Tide"), gen.order(netflix, "facet-uhd"))
        assertEquals(listOf("Pimble Lane", "Pimble Lane 2"), gen.order(netflix, "facet-kids"))
        // Undated titles stay out of New; unrated ones out of Top.
        assertFalse("Tessaly Drift" in gen.order(netflix, "new"))
        assertFalse("Orvane" in gen.order(netflix, "new"))
        assertEquals(listOf("Velmor Tide", "Quillan Rise", "Velmor Tide", "Orvane"), gen.order(netflix, "top"))
        assertEquals(listOf("Harrow Fen", "Velmor Tide"), gen.order(netflix, "new-series"))
        assertTrue(gen.digest(netflix)!!.orders.keys.none { it.startsWith("year-") })
        assertNoRequests(app)
    }

    @Test fun orderTiesFallToKeyThenYearThenKind() {
        val app = TestApp()
        val t = 1_700_000_000L
        StreamingFixtures.writeSource(
            app, "ties",
            movies = listOf(
                FixtureGroup("NETFLIX MOVIES", listOf(
                    FixtureTitle("1", "Bramble Coss", rating = "7", added = t),
                    FixtureTitle("2", "Avalo Peak (2005)", rating = "7", added = t),
                    FixtureTitle("3", "Avalo Peak (1990)", rating = "7", added = t),
                    FixtureTitle("4", "Corvin Hale", rating = "9.5"),
                    FixtureTitle("5", "Dask Merrow", rating = "7", added = t + 1),
                )),
            ),
            series = listOf(
                FixtureGroup("NETFLIX  SERIES", listOf(FixtureTitle("6", "Avalo Peak (1990)", rating = "7", added = t))),
            ),
        )
        build(app)
        val gen = verify(app)
        val tie = listOf("Avalo Peak" to Kind.MOVIE, "Avalo Peak" to Kind.SERIES, "Avalo Peak" to Kind.MOVIE, "Bramble Coss" to Kind.MOVIE)
        val rows = gen.lines(ServiceId.NETFLIX).associate { it.offset to it.row }
        fun named(order: String) = gen.offsets(ServiceId.NETFLIX, order)!!.map { rows.getValue(it) }
        // Equal dates: key, then year (1990 before 2005), then kind (movie before series).
        val new = named("new")
        assertEquals(listOf("Dask Merrow" to Kind.MOVIE) + tie, new.map { it.n to it.k })
        assertEquals(listOf(1990, 1990, 2005), new.drop(1).take(3).map { it.y })
        // Equal ratings fall the same way; the undated title is in Top by its rating.
        assertEquals(listOf("Corvin Hale" to Kind.MOVIE) + tie.take(2) + listOf("Avalo Peak" to Kind.MOVIE, "Bramble Coss" to Kind.MOVIE, "Dask Merrow" to Kind.MOVIE), named("top").map { it.n to it.k })
        // In All the undated title comes last.
        assertEquals("Corvin Hale", named(StreamingFiles.ORDER_ALL).last().n)
        assertNoRequests(app)
    }

    // ---- states of a category --------------------------------------------------------------------

    @Test fun categoriesAreItemsEmptyOrUnknown() {
        val app = TestApp()
        StreamingFixtures.writeSource(
            app, "lz", type = "xtream", lazy = true,
            movies = listOf(
                FixtureGroup("NETFLIX MOVIES", listOf(FixtureTitle("1", "Velmor Tide", added = 5))),
                FixtureGroup("NETFLIX KIDS", null, wholeEmpty = true),
                FixtureGroup("DISNEY+ MOVIES", null),
                FixtureGroup("VIAPLAY MOVIES", emptyList()),
            ),
        )
        val report = build(app)
        assertEquals(1, report.titles)
        val stamp = StreamingFiles.readStamp(StreamingFiles.partDir(app.cache, "lz"))!!
        assertEquals(
            listOf("NETFLIX MOVIES" to "items", "NETFLIX KIDS" to "empty", "DISNEY+ MOVIES" to "unknown", "VIAPLAY MOVIES" to "items"),
            stamp.groups.sortedBy { it.gi }.map { it.n to it.st },
        )
        assertEquals(listOf(1, 0, 0, 0), stamp.groups.sortedBy { it.gi }.map { it.c })
        val gen = verify(app)
        assertEquals(listOf("items", "empty"), gen.digest(ServiceId.NETFLIX)!!.groups.map { it.st })
        // A service whose only category is unknown or empty keeps its digest, with no title yet.
        val disney = gen.digest(ServiceId.DISNEY_PLUS)!!
        assertEquals(0, disney.titles)
        assertEquals("unknown", disney.groups.single().st)
        assertEquals(0, gen.digest(ServiceId.VIAPLAY)!!.titles)
        assertNoRequests(app)
    }

    @Test fun aLazyXtreamSourceIsIndexedFromItsCacheAlone() = runBlocking {
        val app = TestApp()
        val lazy = StreamingFixtures.lazyXtream(app)
        assertTrue(lazy.fetched.isNotEmpty() && lazy.empty.isNotEmpty() && lazy.unknown.isNotEmpty())
        val report = StreamingFixtures.builder(app).build()
        assertEquals(1, report.partsBuilt)
        assertEquals(lazy.fetched.size * 3, StreamingFiles.readStamp(StreamingFiles.partDir(app.cache, lazy.sourceId))!!.groups.sumOf { it.c })
        val gen = verify(app)
        val states = gen.summary.services.flatMap { d -> d.groups.map { (it.k to it.gi) to it.st } }.toMap()
        assertEquals(lazy.fetched.size + lazy.empty.size + lazy.unknown.size, states.size)
        for (at in lazy.fetched) assertEquals("items", states[at])
        for (at in lazy.empty) assertEquals("empty", states[at])
        for (at in lazy.unknown) assertEquals("unknown", states[at])
        assertNoRequests(app)
    }

    @Test fun aMissingGroupsFileContributesNoGroups() {
        val app = TestApp()
        StreamingFixtures.small(app)
        build(app)
        // A Stalker sync between its two commits leaves the movie list missing.
        assertTrue(app.cache.file("sa", "movie-groups.json").delete())
        val report = build(app)
        assertEquals(1, report.partsBuilt)
        assertTrue(report.merged)
        val stamp = StreamingFiles.readStamp(StreamingFiles.partDir(app.cache, "sa"))!!
        assertTrue(stamp.groups.none { it.k == Kind.MOVIE })
        assertTrue(stamp.groups.any { it.k == Kind.SERIES })
        verify(app)
        assertNoRequests(app)
    }

    @Test fun aBuildRunsOnItsOwnThreadOfTheLowestPriority() = runBlocking {
        val app = TestApp()
        StreamingFixtures.small(app)
        val threads = java.util.concurrent.ConcurrentHashMap.newKeySet<Pair<String, Int>>()
        // The gate is asked between categories and between services, on the thread that builds.
        // (Under test the coroutine's name follows the thread's, after a space.)
        val report = StreamingFixtures.builder(app, gate = { threads += Thread.currentThread().let { it.name.substringBefore(' ') to it.priority } }).build()
        assertTrue(report.merged)
        assertEquals(setOf("streaming-build" to Thread.MIN_PRIORITY), threads.toSet())
        verify(app)
        assertNoRequests(app)
    }

    // ---- the cache changing between builds -------------------------------------------------------

    @Test fun anUnchangedSecondBuildRebuildsNothing() {
        val app = TestApp()
        StreamingFixtures.small(app)
        build(app)
        val before = current(app)
        assertEquals(BuildReport(0, 0, merged = false, titles = 0, outOfMemory = false), build(app))
        assertEquals(before.n, current(app).n)
        // A new builder (the app restarted) agrees.
        assertEquals(BuildReport(0, 0, merged = false, titles = 0, outOfMemory = false), build(app))

        // One category opened by hand: only that source's part is built again, and of it only that category.
        app.cache.writeLazyItems("sb", Kind.MOVIE, 2, listOf(Movie("14", "Ostrel Vane", added = 1_700_003_000)))
        val report = build(app)
        assertEquals(1, report.partsBuilt)
        assertEquals(1, report.categoriesBuilt)
        assertTrue(report.merged)
        val gen = verify(app)
        assertEquals(2, gen.n)
        assertTrue(gen.rows(ServiceId.PRIME_VIDEO).any { it.n == "Ostrel Vane" })
        assertNoRequests(app)
    }

    @Test fun aReSyncThatMovesGroupIndexesLeavesEveryCopyOnItsItem() {
        val app = TestApp()
        val a = FixtureGroup("NETFLIX MOVIES", listOf(FixtureTitle("1", "Velmor Tide", added = 3), FixtureTitle("2", "Harrow Fen", added = 4)), id = "a")
        val b = FixtureGroup("NETFLIX KIDS", listOf(FixtureTitle("3", "Pimble Lane", added = 5)), id = "b")
        val c = FixtureGroup("DISNEY+ MOVIES", listOf(FixtureTitle("4", "Corrin Vale", added = 6)), id = "c")
        StreamingFixtures.writeSource(app, "rs", listOf(a, b, c))
        build(app)
        verify(app)

        // The provider adds a category in front and reorders the rest; items move inside a group too.
        val fresh = FixtureGroup("VIAPLAY MOVIES", listOf(FixtureTitle("5", "Nordvik Haze", added = 7)), id = "d")
        val a2 = a.copy(items = listOf(FixtureTitle("9", "Saltmere", added = 8)) + a.items!!)
        StreamingFixtures.writeSource(app, "rs", listOf(fresh, c, a2, b))
        app.cache.updateMeta("rs") { it.copy(syncedAt = it.syncedAt + 60) }
        val report = build(app)
        assertEquals(1, report.partsBuilt)
        val gen = verify(app)
        val velmor = gen.rows(ServiceId.NETFLIX).single { it.n == "Velmor Tide" }
        val group = gen.digest(ServiceId.NETFLIX)!!.groups[velmor.c[0].g]
        assertEquals("a" to 2, group.id to group.gi)
        assertEquals("one title was put in front of it", 1, velmor.c[0].o)
        assertNoRequests(app)
    }

    @Test fun aSyncDuringThePartBuildsItAgainFromTheNewCatalog() {
        val app = TestApp()
        StreamingFixtures.small(app)
        var calls = 0
        val report = runBlocking {
            StreamingFixtures.builder(app) {
                if (++calls == 1) {
                    // The source re-syncs between two of its groups and its categories move.
                    StreamingFixtures.writeSource(
                        app, "sa",
                        listOf(
                            FixtureGroup("NETFLIX KIDS", listOf(FixtureTitle("301", "Pimble Lane", added = 9))),
                            FixtureGroup("NETFLIX MOVIES", listOf(FixtureTitle("777", "Gorran Mist", added = 10))),
                        ),
                    )
                    app.cache.updateMeta("sa") { it.copy(syncedAt = it.syncedAt + 60) }
                }
            }.build()
        }
        assertEquals(2, report.partsBuilt)
        val gen = verify(app)
        assertEquals(setOf("Gorran Mist", "Pimble Lane", "Velmor Tide", "Quillan Rise", "Orvane", "Saltmere"), gen.rows(ServiceId.NETFLIX).map { it.n }.toSet())
        assertNoRequests(app)
    }

    @Test fun reorderedSourcesMergeAgainWithoutRebuildingParts() {
        val app = TestApp()
        StreamingFixtures.small(app)
        build(app)
        val sa = app.store.source("sa")!!
        app.store.deleteSource("sa")
        app.store.saveSource(sa)
        val report = build(app)
        assertEquals(0, report.partsBuilt)
        assertTrue(report.merged)
        val gen = verify(app)
        assertEquals(listOf("sb", "sa"), gen.summary.sources)
        // Source order is part of a copy's rank: the second source's copy leads now.
        val velmor = gen.rows(ServiceId.NETFLIX).single { it.n == "Velmor Tide" && it.k == Kind.MOVIE }
        assertEquals("sb", gen.summary.sources[gen.digest(ServiceId.NETFLIX)!!.groups[velmor.c[0].g].s])
        assertNoRequests(app)
    }

    @Test fun aDeletedSourceLeavesTheMergeAndItsPartGoesWithForget() = runBlocking {
        val app = TestApp()
        StreamingFixtures.small(app)
        StreamingFixtures.builder(app).build()
        app.store.deleteSource("sb")
        val report = StreamingFixtures.builder(app).build()
        assertEquals(0, report.partsBuilt)
        assertTrue(report.merged)
        val gen = verify(app)
        assertEquals(listOf("sa"), gen.summary.sources)
        assertTrue(gen.summary.services.flatMap { it.groups }.all { it.s == 0 })
        assertNull(gen.digest(ServiceId.HBO_MAX))
        assertTrue("the part stays until forget", StreamingFiles.partDir(app.cache, "sb").isDirectory)

        assertTrue(app.catalog.forget("sb").isOk)
        assertFalse(app.cache.dir("sb").exists())
        assertEquals(BuildReport(0, 0, merged = false, titles = 0, outOfMemory = false), StreamingFixtures.builder(app).build())
        assertFalse("a build never recreates a deleted source's folder", app.cache.dir("sb").exists())
        assertNoRequests(app)
    }

    @Test fun clearCacheDropsTheIndexAndTheNextBuildStartsFromTheReSyncedCache() = runBlocking {
        val app = TestApp()
        StreamingFixtures.small(app)
        StreamingFixtures.builder(app).build()
        val clearedBefore = app.catalog.cleared.value
        app.catalog.clearAll()
        assertEquals(clearedBefore + 1, app.catalog.cleared.value)
        assertFalse(StreamingFiles.root(app.cache).exists())
        assertFalse(StreamingFiles.partDir(app.cache, "sa").exists())

        // Nothing cached: an empty generation, so the index is ready with no tile.
        val empty = StreamingFixtures.builder(app).build()
        assertTrue(empty.merged)
        assertEquals(0, empty.titles)
        assertEquals(0, empty.partsBuilt)
        assertEquals(emptyList<ServiceDigest>(), verify(app).summary.services)

        StreamingFixtures.small(app)
        val rebuilt = StreamingFixtures.builder(app).build()
        assertEquals(2, rebuilt.partsBuilt)
        assertTrue(rebuilt.titles > 0)
        verify(app)
        assertNoRequests(app)
    }

    @Test fun resetDropsTheIndexAndTheNextBuildStartsOver() = runBlocking {
        val app = TestApp()
        StreamingFixtures.small(app)
        StreamingFixtures.builder(app).build()
        // Settings' Reset forgets every source and wipes the cache.
        app.store.clearAll()
        app.catalog.clearAll()
        val report = StreamingFixtures.builder(app).build()
        assertTrue(report.merged)
        assertEquals(0, report.titles)
        val gen = verify(app)
        assertEquals(emptyList<String>(), gen.summary.sources)

        StreamingFixtures.small(app)
        assertEquals(2, StreamingFixtures.builder(app).build().partsBuilt)
        verify(app)
        assertNoRequests(app)
    }

    @Test fun aClearDuringThePartsLeavesNoNewGeneration() = runBlocking {
        val app = TestApp()
        StreamingFixtures.small(app)
        var calls = 0
        val report = StreamingFixtures.builder(app) { if (++calls == 2) app.catalog.clearAll() }.build()
        assertFalse(report.merged)
        assertFalse(report.outOfMemory)
        assertFalse(StreamingFiles.root(app.cache).exists())
        assertFalse(app.cache.dir("sa").exists())
        assertFalse(app.cache.dir("sb").exists())
        assertNoRequests(app)
    }

    @Test fun aClearDuringTheMergeLeavesNoNewGeneration() = runBlocking {
        val app = TestApp()
        StreamingFixtures.small(app)
        StreamingFixtures.builder(app).build()
        val first = current(app)
        // sb changes; its part has 3 categories, then the merge calls the gate once per service.
        app.cache.writeLazyItems("sb", Kind.MOVIE, 2, listOf(Movie("14", "Ostrel Vane", added = 1_700_003_000)))
        var calls = 0
        val parts = StreamingGroups.matched(app.cache.groups("sb", Kind.MOVIE)!!, Kind.MOVIE).size +
            StreamingGroups.matched(app.cache.groups("sb", Kind.SERIES)!!, Kind.SERIES).size
        val report = StreamingFixtures.builder(app) { if (++calls == parts + 4) app.catalog.clearAll() }.build()
        assertTrue("the gate was reached in the merge", calls >= parts + 4)
        assertFalse(report.merged)
        assertNull("no generation survives a clear", StreamingFiles.loadCurrent(app.cache))
        assertFalse(StreamingFiles.generation(app.cache, first.n + 1).exists())
        assertFalse(StreamingFiles.root(app.cache).exists())
        assertNoRequests(app)
    }

    // ---- failures --------------------------------------------------------------------------------

    @Test fun runningOutOfMemoryKeepsTheLastGenerationAndTheNextBuildMerges() = runBlocking {
        val app = TestApp()
        StreamingFixtures.small(app)
        StreamingFixtures.builder(app).build()
        val first = current(app)
        app.cache.writeLazyItems("sb", Kind.MOVIE, 2, listOf(Movie("14", "Ostrel Vane", added = 1_700_003_000)))
        var calls = 0
        var failing = true
        val builder = StreamingFixtures.builder(app) {
            // In the merge, after sb's part was rebuilt (its three categories).
            if (failing && ++calls == 6) throw OutOfMemoryError("test")
        }
        val report = builder.build()
        assertTrue(report.outOfMemory)
        assertFalse(report.merged)
        assertEquals(1, report.partsBuilt)
        assertEquals("the last generation stays", first.n, current(app).n)
        assertNoTemporaryFolders(app)

        failing = false
        val again = builder.build()
        assertEquals("the part is not built twice", 0, again.partsBuilt)
        assertTrue("the owed merge runs", again.merged)
        assertTrue(verify(app).rows(ServiceId.PRIME_VIDEO).any { it.n == "Ostrel Vane" })
        assertNoRequests(app)
    }

    @Test fun anInterruptedMergeIsMadeUpAfterARestart() = runBlocking {
        // No pause between the builds: the part and the summary may share a second, and nothing
        // compares their times.
        interruptedMergeThenRestart { summary, _ -> summary }
    }

    @Test fun anInterruptedMergeIsMadeUpWhenThePartAndTheSummaryShareASecond() = runBlocking {
        interruptedMergeThenRestart { summary, stamp -> summary.copy(builtAt = stamp.builtAt) }
    }

    @Test fun anInterruptedMergeIsMadeUpWhenTheClockWentBack() = runBlocking {
        // A Fire TV that boots with a stale clock: the summary on disk was written "later" than the
        // part rebuilt now.
        interruptedMergeThenRestart { summary, stamp -> summary.copy(builtAt = stamp.builtAt + 600) }
    }

    /**
     * Builds, rebuilds sb's part and dies in the merge (an OutOfMemoryError from the gate stands in
     * for the kill), lets `summaryTime` rewrite the times of the summary on disk, then starts a fresh
     * builder, as after a restart: it must make the merge up without rebuilding the part.
     */
    private suspend fun interruptedMergeThenRestart(summaryTime: (IndexSummary, PartStamp) -> IndexSummary) {
        val app = TestApp()
        StreamingFixtures.small(app)
        StreamingFixtures.builder(app).build()
        val first = current(app)
        app.cache.writeLazyItems("sb", Kind.MOVIE, 2, listOf(Movie("14", "Ostrel Vane", added = 1_700_003_000)))
        var calls = 0
        val report = StreamingFixtures.builder(app) { if (++calls == 6) throw OutOfMemoryError("test") }.build()
        assertTrue(report.outOfMemory)
        assertEquals(1, report.partsBuilt)
        assertEquals("the merge did not finish", first.n, current(app).n)

        val stamp = StreamingFiles.readStamp(StreamingFiles.partDir(app.cache, "sb"))!!
        val summary = summaryTime(first.summary, stamp)
        StreamingFiles.summaryFile(first.dir).writeText(Model.json.encodeToString(IndexSummary.serializer(), summary))

        val again = StreamingFixtures.builder(app).build()
        assertEquals(0, again.partsBuilt)
        assertTrue("the owed merge after a restart", again.merged)
        val gen = verify(app)
        assertTrue(gen.rows(ServiceId.PRIME_VIDEO).any { it.n == "Ostrel Vane" })
        // And then it is settled: one more build owes nothing.
        assertFalse(StreamingFixtures.builder(app).build().merged)
        assertEquals(gen.n, current(app).n)
        assertNoRequests(app)
    }

    // ---- what a re-sync, a damaged part and the rating byte do (review round 1) -----------------

    @Test fun aReSyncThatChangesNothingMergesNothing() {
        val app = TestApp()
        val groups = listOf(
            FixtureGroup("NETFLIX MOVIES", listOf(FixtureTitle("1", "Velmor Tide", rating = "7.5", added = 3), FixtureTitle("2", "Harrow Fen", added = 4)), id = "a"),
            FixtureGroup("DISNEY+ MOVIES", listOf(FixtureTitle("4", "Corrin Vale", added = 6)), id = "c"),
        )
        StreamingFixtures.writeSource(app, "rs", groups)
        build(app)
        val before = verify(app)

        // The same catalog again, as a 12-hour re-sync writes it: new files, a new syncedAt.
        StreamingFixtures.writeSource(app, "rs", groups)
        app.cache.updateMeta("rs") { it.copy(syncedAt = it.syncedAt + 60) }
        val report = build(app)
        assertEquals("the part's stamp is written again (its fingerprint holds syncedAt and the files' times)", 1, report.partsBuilt)
        assertEquals("but every category's items are the ones its copies were made from", 0, report.categoriesBuilt)
        assertFalse("and the part hashes as it did, so nothing is merged", report.merged)
        assertEquals(before.n, current(app).n)
        verify(app)
        assertPartIsWhatItsStampSays(app, "rs")

        // One title's rating changes: that is a change.
        StreamingFixtures.writeSource(app, "rs", listOf(groups[0].copy(items = listOf(groups[0].items!![0].copy(rating = "7.6"), groups[0].items!![1])), groups[1]))
        app.cache.updateMeta("rs") { it.copy(syncedAt = it.syncedAt + 60) }
        val changed = build(app)
        assertEquals("the category with the new rating, and not the other", 1, changed.categoriesBuilt)
        assertTrue(changed.merged)
        assertEquals(before.n + 1, verify(app).n)
        assertPartIsWhatItsStampSays(app, "rs")
        assertNoRequests(app)
    }

    @Test fun aCategoryThatMovesOrIsRenamedForAnotherServiceKeepsItsCopies() {
        val app = TestApp()
        val netflix = FixtureGroup("NETFLIX MOVIES", listOf(FixtureTitle("1", "Velmor Tide", added = 3), FixtureTitle("2", "Harrow Fen", added = 4)), id = "a")
        val disney = FixtureGroup("DISNEY+ MOVIES", listOf(FixtureTitle("4", "Corrin Vale", added = 6)), id = "c")
        StreamingFixtures.writeSource(app, "mv", listOf(netflix, disney))
        assertEquals(2, build(app).categoriesBuilt)
        val first = verify(app)

        // The categories change places and one that feeds nothing comes first: the indexes move,
        // the items do not.
        val plain = FixtureGroup("IR - PERSIAN SUB/DUB", listOf(FixtureTitle("9", "Ammoran Vell")), id = "p")
        StreamingFixtures.writeSource(app, "mv", listOf(plain, disney, netflix))
        val moved = build(app)
        assertEquals(1, moved.partsBuilt)
        assertEquals("no copies are made again", 0, moved.categoriesBuilt)
        assertTrue("a category's place is part of a copy's rank, so the part's hash moved", moved.merged)
        val gen = verify(app)
        assertEquals(first.n + 1, gen.n)
        assertEquals(listOf(2), gen.digest(ServiceId.NETFLIX)!!.groups.map { it.gi })

        // A category that went leaves its copies file with it.
        StreamingFixtures.writeSource(app, "mv", listOf(plain, disney))
        val gone = build(app)
        assertEquals(0, gone.categoriesBuilt)
        assertTrue(gone.merged)
        assertNull(verify(app).digest(ServiceId.NETFLIX))
        assertEquals(1, assertPartIsWhatItsStampSays(app, "mv").groups.size)
        assertNoRequests(app)
    }

    @Test fun aNewYearMakesEveryCategorysCopiesAgain() = runBlocking {
        // The title rules read a year up to two years past this one, so a name's answer can change
        // when the year does. The items files are as they were, sizes and times: the stamp of
        // last year must not hand their copies on.
        val app = TestApp()
        StreamingFixtures.small(app)
        var now = System.currentTimeMillis()
        fun builder() = StreamingBuilder(app.store, app.cache, app.catalog.cleared, clock = { now })
        assertTrue(builder().build().merged)
        val first = verify(app)
        val sources = listOf("sa", "sb")
        val categories = sources.sumOf { s -> assertPartIsWhatItsStampSays(app, s).groups.count { it.st == StreamingFiles.ITEMS } }
        assertTrue(categories > 0)
        assertEquals("the same year: nothing is read", 0, builder().build().partsBuilt)

        now += 366L * 86_400_000
        val report = builder().build()
        assertEquals("every category with items", categories, report.categoriesBuilt)
        val gen = verify(app)
        for (s in sources) assertPartIsWhatItsStampSays(app, s)
        // The rules themselves read the real clock, so the titles came out as they were.
        assertEquals(contentHashes(first), contentHashes(gen))
        assertEquals("and the year after that one is settled", 0, builder().build().partsBuilt)
        assertNoRequests(app)
    }

    @Test fun twoCategoriesWithTheSameItemsUnderTheSameNameEachHaveTheirCopies() {
        val app = TestApp()
        val items = listOf(FixtureTitle("1", "Velmor Tide", added = 3))
        // The provider lists the category twice, under two ids.
        StreamingFixtures.writeSource(app, "tw", listOf(FixtureGroup("NETFLIX MOVIES", items, id = "a"), FixtureGroup("NETFLIX MOVIES", items, id = "b")))
        build(app)
        val gen = verify(app)
        val stamp = assertPartIsWhatItsStampSays(app, "tw")
        assertEquals("the id is part of the key, so each has a file of its own", 2, stamp.groups.map { it.key }.toSet().size)
        assertEquals(1, gen.rows(ServiceId.NETFLIX).size)
        assertEquals(2, gen.rows(ServiceId.NETFLIX).single().c.size)
        assertNoRequests(app)
    }

    @Test fun moreCategoriesThanAMergeHoldsOpenGoThroughRunFilesToTheSameIndex() = runBlocking {
        // The pinned library again, merged with two copies files open at a time: every service
        // with three or more goes through run files, some of them runs of runs.
        val plain = TestApp()
        val narrow = TestApp()
        for (app in listOf(plain, narrow)) {
            StreamingFixtures.small(app)
            noisySources(app)
            StreamingFixtures.large(app, sources = 4, perSource = 3_000, groups = 40, bigGroup = 400)
        }
        assertTrue(StreamingFixtures.builder(plain).build().merged)
        assertTrue(StreamingBuilder(narrow.store, narrow.cache, narrow.catalog.cleared, cursorMax = 2).build().merged)
        val gen = verify(narrow)
        assertEquals(contentHashes(current(plain)), contentHashes(gen))
        assertEquals("no run file stays", emptyList<String>(), gen.dir.list()!!.filter { it.startsWith("run-") })
        assertNoRequests(narrow)
    }

    @Test fun anXtreamReSyncThatChangesNothingMergesNothing() = runBlocking {
        val app = TestApp()
        val lazy = StreamingFixtures.lazyXtream(app)
        StreamingFixtures.builder(app).build()
        val before = verify(app)
        val groupsBefore = listOf(Kind.MOVIE, Kind.SERIES).associateWith { app.cache.groups(lazy.sourceId, it) }

        // The provider answers exactly as before. The sync's own requests are the test's, not the index's.
        assertTrue(app.catalog.sync(lazy.sourceId, force = true).isOk)
        assertEquals(groupsBefore, listOf(Kind.MOVIE, Kind.SERIES).associateWith { app.cache.groups(lazy.sourceId, it) })
        app.http.calls.clear()
        val report = StreamingFixtures.builder(app).build()
        assertEquals("every category it kept still has its copies", 0, report.categoriesBuilt)
        assertFalse("an unchanged re-sync merges nothing (B 4.5)", report.merged)
        assertEquals(before.n, current(app).n)
        verify(app)
        assertNoRequests(app)
    }

    @Test fun aRatingOfZeroSortsBelowPointOne() {
        val app = TestApp()
        val t = 1_700_000_000L
        StreamingFixtures.writeSource(
            app, "zr",
            movies = listOf(
                FixtureGroup("NETFLIX MOVIES", listOf(
                    // "0.04" rounds to a rating of 0.0, which is a rating (TitleRules.rating is not null).
                    FixtureTitle("1", "Arate Plomb", rating = "0.04", added = t),
                    FixtureTitle("2", "Brate Plomb", rating = "0.1", added = t),
                    FixtureTitle("3", "Crate Plomb", rating = "10", added = t),
                    FixtureTitle("4", "Drate Plomb", rating = "Infinity", added = t),
                    FixtureTitle("5", "Erate Plomb", rating = "9.96", added = t),
                    FixtureTitle("6", "Frate Plomb", rating = "0", added = t),
                    FixtureTitle("7", "Grate Plomb", added = t),
                )),
            ),
        )
        assertEquals(0.0, TitleRules.rating("0.04")!!, 0.0)
        build(app)
        val gen = verify(app)
        // 10, Infinity (10) and 9.96 (10.0) tie and fall to the key; 0.1 before 0.0; "0" is no
        // rating (TitleRules.rating wants more than 0), so it and the unrated title stay out.
        assertEquals(
            listOf("Crate Plomb", "Drate Plomb", "Erate Plomb", "Brate Plomb", "Arate Plomb"),
            gen.order(ServiceId.NETFLIX, "top"),
        )
        assertNoRequests(app)
    }

    @Test fun aPartFileEmptiedBehindAnIntactStampIsRebuilt() {
        val app = TestApp()
        StreamingFixtures.small(app)
        build(app)
        val first = verify(app)
        val before = first.rows(ServiceId.NETFLIX).size
        // A power cut left the file empty while stamp.json still reads.
        copiesFile(app, "sa", ServiceId.NETFLIX).writeBytes(ByteArray(0))
        // Another source changes, so a merge runs and reads every part.
        app.cache.writeLazyItems("sb", Kind.MOVIE, 2, listOf(Movie("14", "Ostrel Vane", added = 1_700_003_000)))
        val report = build(app)
        assertEquals("the damaged part and the changed one", 2, report.partsBuilt)
        assertEquals("of each, the one category", 2, report.categoriesBuilt)
        assertTrue(report.merged)
        val gen = verify(app)
        assertEquals("no Netflix title lost", before, gen.rows(ServiceId.NETFLIX).size)
        assertPartIsWhatItsStampSays(app, "sa")
        assertNoRequests(app)
    }

    @Test fun aCopiesFileOfZerosOfTheRightLengthStopsTheMergeAndIsMadeAgain() {
        val app = TestApp()
        StreamingFixtures.small(app)
        build(app)
        val first = verify(app)
        // Storage that lost a file's bytes and kept its length: zeros where the copies were. The
        // stamp's length still matches, and zeros read as copies of empty strings.
        val file = copiesFile(app, "sa", ServiceId.NETFLIX)
        file.writeBytes(ByteArray(file.length().toInt()))
        // Another source changes, so a merge runs and reads every part.
        app.cache.writeLazyItems("sb", Kind.MOVIE, 2, listOf(Movie("14", "Ostrel Vane", added = 1_700_003_000)))
        try {
            build(app)
            fail("a merge went through a copies file of zeros")
        } catch (e: java.io.IOException) {
            // StreamingIndex.refresh() reports it as a storage error and keeps the generation.
        }
        assertEquals("the generation before it stays", first.n, current(app).n)
        assertFalse("the file is gone, so its part is no longer whole", file.exists())
        assertEquals(emptyList<String>(), StreamingFiles.root(app.cache).list()!!.filter { it.endsWith(".tmp") })

        // The next build makes that category's copies from its items, which never changed, and merges.
        val report = build(app)
        assertEquals(1, report.partsBuilt)
        assertEquals(1, report.categoriesBuilt)
        assertTrue(report.merged)
        val gen = verify(app)
        assertTrue(gen.rows(ServiceId.NETFLIX).none { r -> r.key.isEmpty() || r.c.any { it.i.isEmpty() } })
        assertTrue(gen.rows(ServiceId.PRIME_VIDEO).any { it.n == "Ostrel Vane" })
        assertPartIsWhatItsStampSays(app, "sa")
        assertNoRequests(app)
    }

    @Test fun aPartFileCutShortOrMissingIsRebuiltAndTheGenerationStays() {
        val app = TestApp()
        StreamingFixtures.small(app)
        build(app)
        val first = verify(app)
        val netflix = copiesFile(app, "sa", ServiceId.NETFLIX)

        // Shortened by its last copy's end: the stamp's length no longer matches.
        netflix.writeBytes(netflix.readBytes().let { it.copyOf(it.size - 3) })
        val shortened = build(app)
        assertEquals(1, shortened.partsBuilt)
        assertEquals(1, shortened.categoriesBuilt)
        // The part comes back with the copies the generation was merged from, so it stays.
        assertFalse(shortened.merged)
        assertEquals(first.n, verify(app).n)

        // The same with a file gone.
        assertTrue(copiesFile(app, "sa", ServiceId.VIAPLAY).delete())
        val gone = build(app)
        assertEquals(1, gone.partsBuilt)
        assertEquals(1, gone.categoriesBuilt)
        assertPartIsWhatItsStampSays(app, "sa")
        assertEquals(first.n, verify(app).n)
        assertNoRequests(app)
    }

    @Test fun aStampHoldsEachCategorysCopiesFileItsLengthAndAHashOfTheGroups() {
        val app = TestApp()
        StreamingFixtures.small(app)
        build(app)
        val gen = verify(app)
        for (source in listOf("sa", "sb")) {
            val stamp = assertPartIsWhatItsStampSays(app, source)
            // A category with an items file has a key and that file's size and time; the copies
            // files are as many as the categories that hold a copy.
            for (g in stamp.groups) {
                val items = app.cache.file(source, "${g.k}-g-${g.gi}.json")
                assertEquals(g.n, items.length(), g.size)
                assertEquals(g.n, items.lastModified(), g.time)
                assertTrue(g.n, g.key != 0L)
            }
            assertEquals(stamp.groups.count { it.c > 0 }, stamp.groups.filter { it.c > 0 }.map { it.key }.toSet().size)
        }
        // The generation names every part it was merged from, with its hash, in store order.
        assertEquals(
            listOf("sa", "sb").map { MergedPart(it, StreamingFiles.readStamp(StreamingFiles.partDir(app.cache, it))!!.hash) },
            gen.summary.parts,
        )
        assertTrue(gen.summary.parts.map { it.h }.toSet().size == 2)
        assertNoRequests(app)
    }

    @Test fun aGenerationMarkedDamagedIsMergedAgain() {
        val app = TestApp()
        StreamingFixtures.small(app)
        build(app)
        val first = verify(app)
        StreamingFiles.markDamaged(app.cache, first.n)
        assertNull(StreamingFiles.loadCurrent(app.cache))
        val report = build(app)
        assertEquals("the parts are sound", 0, report.partsBuilt)
        assertTrue(report.merged)
        val gen = verify(app)
        assertEquals(first.n + 1, gen.n)
        assertFalse(StreamingFiles.isDamaged(app.cache, gen.n))
        assertFalse(build(app).merged)
        assertNoRequests(app)
    }

    @Test fun cancellingABuildLeavesNoHalfBuiltFolder() = runBlocking {
        val app = TestApp()
        StreamingFixtures.small(app)
        val reached = CompletableDeferred<Unit>()
        val never = CompletableDeferred<Unit>()
        var calls = 0
        val job = async {
            StreamingFixtures.builder(app) {
                if (++calls == 2) {
                    reached.complete(Unit)
                    never.await()
                }
            }.build()
        }
        withTimeout(10_000) { reached.await() }
        // The first category's copies are written; no stamp vouches for them yet.
        val part = StreamingFiles.partDir(app.cache, "sa")
        assertEquals(1, part.list()!!.size)
        assertFalse(File(part, StreamingFiles.STAMP).exists())
        job.cancel()
        try {
            job.await()
            fail("the build finished")
        } catch (e: kotlinx.coroutines.CancellationException) {
            // As it should.
        }
        assertNoTemporaryFolders(app)
        assertEquals("the copies it had written are gone", emptyList<String>(), part.list()!!.toList())
        assertNull(StreamingFiles.loadCurrent(app.cache))
        // The next build does the whole job.
        assertEquals(2, StreamingFixtures.builder(app).build().partsBuilt)
        verify(app)
        assertNoRequests(app)
    }

    @Test fun onlyTheCurrentAndThePreviousGenerationStay() {
        val app = TestApp()
        StreamingFixtures.small(app)
        build(app)
        for (n in 0 until 3) {
            app.cache.writeLazyItems("sb", Kind.MOVIE, 2, listOf(Movie("1$n", "Ostrel Vane $n", added = 1_700_003_000L + n)))
            assertTrue(build(app).merged)
        }
        assertEquals(4, current(app).n)
        val left = StreamingFiles.root(app.cache).list()!!.sorted()
        assertEquals(listOf("current.txt", "g3", "g4"), left)
        verify(app)
        assertNoRequests(app)
    }

    @Test fun aGenerationOfAnotherFormatIsReplaced() {
        val app = TestApp()
        StreamingFixtures.small(app)
        build(app)
        val gen = current(app)
        StreamingFiles.summaryFile(gen.dir).writeText(Model.json.encodeToString(IndexSummary.serializer(), gen.summary.copy(v = STREAMING_INDEX_VERSION + 1)))
        val report = build(app)
        assertTrue("an unreadable generation counts as none", report.merged)
        assertEquals(0, report.partsBuilt)
        assertEquals(2, verify(app).n)
        // A stamp of another format version: that part is built again.
        val stamp = File(StreamingFiles.partDir(app.cache, "sa"), StreamingFiles.STAMP)
        stamp.writeText(stamp.readText().replace("\"v\":$STREAMING_INDEX_VERSION", "\"v\":${STREAMING_INDEX_VERSION + 1}"))
        val again = build(app)
        assertEquals(1, again.partsBuilt)
        assertEquals("none of its copies is trusted", StreamingFiles.readStamp(StreamingFiles.partDir(app.cache, "sa"))!!.groups.count { it.key != 0L }, again.categoriesBuilt)
        verify(app)
        assertNoRequests(app)
    }

    @Test fun whatAPartOfTheFormatBeforeLeftBehindGoesWithTheFirstBuild() {
        val app = TestApp()
        StreamingFixtures.small(app)
        // Format 3: a file of lines per service beside a stamp of that version, and the folder a
        // part was being built in when the app was last closed.
        val part = StreamingFiles.partDir(app.cache, "sa").apply { mkdir() }
        File(part, StreamingFiles.STAMP).writeText("""{"v":3,"rules":${StreamingFiles.RULES},"syncedAt":1,"fp":2,"builtAt":3,"groups":[],"hash":4,"lengths":{"netflix":9}}""")
        File(part, "netflix.jsonl").writeText("{\"k\":\"movie\"}\n")
        val building = StreamingFiles.partTmp(app.cache, "sa").apply { mkdir() }
        File(building, "disney-plus.jsonl").writeText("{\"k\":\"movie\"}\n")

        assertEquals(2, build(app).partsBuilt)
        verify(app)
        assertPartIsWhatItsStampSays(app, "sa")
        assertFalse(building.exists())
        assertNoRequests(app)
    }

    // ---- no title line past the reader's limit (TitleBounds) -------------------------------------

    /**
     * Reads every line of every titles.jsonl of every generation on disk, asserts each is at most
     * TITLE_LINE_WRITE_MAX bytes with its newline and reads back whole through the reader the
     * queries use, and returns the longest.
     */
    private fun assertEveryLineFits(app: TestApp): Int {
        val generations = StreamingFiles.root(app.cache).listFiles()!!.filter { it.isDirectory && it.name.matches(Regex("g\\d+")) }
        assertTrue("a generation is on disk", generations.isNotEmpty())
        var longest = 0
        var lines = 0
        for (gen in generations) {
            for (dir in gen.listFiles()!!.filter { it.name.startsWith("s-") }) {
                val file = File(dir, StreamingFiles.TITLES)
                val bytes = file.readBytes()
                TitleLines(file).use { reader ->
                    var start = 0
                    for (i in bytes.indices) {
                        if (bytes[i] != '\n'.code.toByte()) continue
                        val length = i + 1 - start
                        assertTrue("a line of $length bytes in ${gen.name}/${dir.name}", length <= StreamingFiles.TITLE_LINE_WRITE_MAX)
                        assertNotNull("the reader reads the line at $start", reader.title(start))
                        longest = maxOf(longest, length)
                        lines++
                        start = i + 1
                    }
                    assertEquals("every line ends with a newline", bytes.size, start)
                }
            }
        }
        assertTrue(lines > 0)
        assertTrue(StreamingFiles.TITLE_LINE_WRITE_MAX < StreamingFiles.TITLE_LINE_MAX)
        return longest
    }

    /**
     * Builds a hostile catalog through the index as the app runs it, then: the generation matches
     * the reference merge, every line fits, the runtime pages every order of every service to its
     * end with every count equal to what its list holds and marks nothing damaged, `more` checks
     * what the catalog is about, and a second build merges nothing. Returns the longest line.
     */
    private fun hostile(
        write: (TestApp) -> StreamingFixtures.Hostile,
        more: suspend (TestApp, StreamingIndex, Generation, StreamingFixtures.Hostile) -> Unit = { _, _, _, _ -> },
    ): Int = runBlocking {
        val app = TestApp()
        val hostile = write(app)
        val index = streamingIndexOf(app)
        val report = index.refresh()
        assertTrue(report.merged)
        assertFalse(report.outOfMemory)
        val gen = verify(app)
        val longest = assertEveryLineFits(app)
        val status = index.status.value
        assertTrue(status.ready)

        val wall = index.wall()
        assertEquals(gen.summary.services.filter { it.titles > 0 }.map { it.id }.toSet(), wall.tiles.map { it.service.id }.toSet())
        for (tile in wall.tiles) index.assertCountsMatchPages(tile.service)
        for (digest in gen.summary.services) {
            val service = ServiceId.parse(digest.id)!!
            for ((order, entries) in digest.orders) assertEquals("${digest.id} $order", entries, index.pageAll(service, order).size)
        }
        more(app, index, gen, hostile)

        assertFalse("the generation was read whole", StreamingFiles.isDamaged(app.cache, gen.n))
        assertTrue(index.status.value.ready)
        assertEquals("no reload: nothing was found damaged", status.generation, index.status.value.generation)
        assertFalse("a second build merges nothing", index.refresh().merged)
        assertEquals(gen.n, current(app).n)
        assertNoRequests(app)
        longest
    }

    private fun Generation.rowOf(service: ServiceId, ref: String): TitleRow =
        rows(service).single { r -> r.c.any { refOf(service, r, it) == ref } }

    @Test fun aNameOfAHundredThousandCharactersIsCutTheSameWayEverywhere() {
        hostile(StreamingFixtures::giantName) { app, index, gen, h ->
            val netflix = ServiceId.NETFLIX
            val film = gen.rowOf(netflix, h.ref("film"))
            assertTrue(film.n, film.n.endsWith("…"))
            assertTrue(TitleBounds.jsonBytes(film.n) <= TitleBounds.NAME_BYTES)
            assertTrue(TitleBounds.jsonBytes(film.key) <= TitleBounds.KEY_BYTES)
            assertTrue("the name keeps its start", film.n.startsWith(StreamingFixtures.longName(400, 1)))
            assertEquals("the year at the end of the whole name still counts", 2019, film.y)
            val show = gen.rowOf(netflix, h.ref("show"))
            assertTrue(TitleBounds.jsonBytes(show.n) <= TitleBounds.NAME_BYTES)

            // The card shows the cut name, and the same copy is in no other title.
            val card = index.pageAll(netflix, StreamingFiles.ORDER_ALL_MOVIES).single { it.key.contains(film.key) }
            assertEquals(film.n, card.name)
            assertEquals(listOf(netflix), index.servicesOf(h.ref("film")))

            // A copy from a category that feeds no service finds the film by its whole name:
            // keys.bin was written under the cut key, and the lookup cuts the same way.
            app.store.toggleMyList(h.ref("unmatched"), "Saved")
            assertEquals(listOf(film.n), index.myList(netflix, 10).map { it.title.name })
        }
    }

    @Test fun sixHundredCopiesOfOneTitleKeepEveryCategoryWithinTheCap() {
        hostile(StreamingFixtures::sameName) { _, index, gen, _ ->
            val netflix = ServiceId.NETFLIX
            val row = gen.rows(netflix).single { it.n == StreamingFixtures.SAME_NAME }
            assertEquals(TitleBounds.COPIES_MAX, row.c.size)
            val groups = gen.digest(netflix)!!.groups
            assertEquals("one copy at least from each of the six categories", groups.indices.toSet(), row.c.map { it.g }.toSet())
            assertEquals("every kept ref is distinct", row.c.size, row.c.map { gen.refOf(netflix, row, it) }.toSet().size)
            // The card counts the copies the row kept, and the Kids category's copy keeps it in Kids.
            val card = index.pageAll(netflix, StreamingFiles.ORDER_ALL).single { it.name == StreamingFixtures.SAME_NAME }
            assertEquals(TitleBounds.COPIES_MAX, card.copies)
            assertTrue(index.pageAll(netflix, "facet-kids").any { it.name == StreamingFixtures.SAME_NAME })
        }
    }

    @Test fun aPosterOfTenThousandCharactersIsDropped() {
        hostile(StreamingFixtures::giantPoster) { _, index, gen, h ->
            val netflix = ServiceId.NETFLIX
            val film = gen.rowOf(netflix, h.ref("film"))
            assertEquals("", film.c.single().p)
            val others = gen.rows(netflix).filter { r -> r.c.none { gen.refOf(netflix, r, it) == h.ref("film") } }
            assertEquals(6, others.size)
            assertTrue("the other films keep theirs", others.all { r -> r.c.all { it.p.isNotEmpty() } })
            assertEquals("", index.pageAll(netflix, StreamingFiles.ORDER_ALL).single { it.name == "Sollund Ferry" }.poster)
        }
    }

    @Test fun aCategoryNameOfFiveThousandCharactersIsKeptWhole() {
        hostile(StreamingFixtures::giantCategory) { app, index, gen, _ ->
            val netflix = ServiceId.NETFLIX
            // Never in a title line, and the parental rules key on it exactly, so it is not cut.
            val cached = app.cache.groups("gc", Kind.MOVIE)!!.single().name
            assertTrue(cached.length > 4_000)
            assertEquals(cached, gen.digest(netflix)!!.groups.single().n)
            assertEquals(7, index.rails(netflix).movies)
        }
    }

    @Test fun theLongestLineTheCapsAllowFitsAndReads() {
        val longest = hostile(StreamingFixtures::worstCopies) { _, _, gen, _ ->
            val row = gen.rows(ServiceId.NETFLIX).maxBy { it.c.size }
            assertEquals("the caps alone keep it in bounds: no copy was dropped for bytes", TitleBounds.COPIES_MAX, row.c.size)
        }
        assertTrue("the catalog reaches near the bound ($longest bytes)", longest > StreamingFiles.TITLE_LINE_WRITE_MAX * 3 / 4)
    }

    @Test fun theWorstRowTheCapsAllowIsUnderTheWriteBound() {
        // Every field at its widest, in the characters that escape to the most bytes.
        val key = "\"".repeat(TitleBounds.KEY_BYTES / 2)
        val name = "\"".repeat(TitleBounds.NAME_BYTES / 2)
        val id = "\\".repeat(TitleBounds.ID_BYTES / 2)
        val poster = Char(1).toString().repeat(TitleBounds.POSTER_BYTES / 6)
        val rating = "\"".repeat(TitleBounds.RATING_BYTES / 2)
        assertEquals(key, TitleBounds.key(key))
        assertEquals(name, TitleBounds.name(name))
        assertTrue(TitleBounds.idFits(id))
        assertEquals(poster, TitleBounds.poster(poster))
        assertEquals(rating, TitleBounds.rating(rating))
        val fkey = key + TitleRules.TAG_SEPARATOR + "US"
        val copy = CopyRow(Int.MAX_VALUE, id, Int.MAX_VALUE, poster, Long.MIN_VALUE, rating, 2100, ne = true)
        val row = TitleRow(Kind.SERIES, fkey, 9999, TitleRules.shownName(name, fkey), Int.MAX_VALUE, List(TitleBounds.COPIES_MAX) { copy })
        val bytes = (Model.json.encodeToString(TitleRow.serializer(), row) + "\n").toByteArray(Charsets.UTF_8).size
        assertTrue("$bytes bytes", StreamingFiles.titleLineFits(bytes))
    }

    @Test fun cutsNeverSplitACharacterAndChangeNothingTwice() {
        val face = "🎬"   // one character of two chars, four bytes
        val long = "Ab" + face.repeat(400)
        for (cut in listOf(TitleBounds.name(long), TitleBounds.key(long))) {
            assertTrue(TitleBounds.jsonBytes(cut) <= 512)
            val lone = cut.indices.any { i ->
                val c = cut[i]
                (Character.isHighSurrogate(c) && (i + 1 >= cut.length || !Character.isLowSurrogate(cut[i + 1]))) ||
                    (Character.isLowSurrogate(c) && (i == 0 || !Character.isHighSurrogate(cut[i - 1])))
            }
            assertFalse("no lone surrogate", lone)
        }
        assertTrue(TitleBounds.name(long).endsWith("…"))
        assertEquals(TitleBounds.name(long), TitleBounds.name(TitleBounds.name(long)))
        assertEquals(TitleBounds.key(long), TitleBounds.key(TitleBounds.key(long)))
        assertEquals(StreamingFiles.keyHash(Kind.MOVIE, TitleBounds.key(long)), StreamingFiles.keyHash(Kind.MOVIE, long))
        // Short values pass untouched.
        assertEquals("Velmor Tide", TitleBounds.name("Velmor Tide"))
        assertEquals("velmor tide", TitleBounds.key("velmor tide"))
        assertEquals(fnv64("movie\u0002velmor tide"), StreamingFiles.keyHash(Kind.MOVIE, "velmor tide"))
    }

    @Test fun aBoundIsTheSameWhetherAShortStringIsReadOrNot() {
        // A string short enough to fit whatever it holds is not read. Around every bound, in the
        // characters that take one, two, three, four (a pair) and six bytes, the answer is the
        // one the byte count gives.
        for (unit in listOf("a", "\"", "é", "東", "🎬", "\u0001")) {
            for (bound in listOf(TitleBounds.NAME_BYTES, TitleBounds.KEY_BYTES, TitleBounds.ID_BYTES, TitleBounds.POSTER_BYTES, TitleBounds.RATING_BYTES)) {
                val each = TitleBounds.jsonBytes(unit).toInt()
                for (count in listOf(0, 1, bound / 6 / unit.length - 1, bound / 6 / unit.length, bound / 6 / unit.length + 1, bound / each - 1, bound / each, bound / each + 1)) {
                    if (count < 0) continue
                    val s = unit.repeat(count)
                    val fits = TitleBounds.jsonBytes(s) <= bound
                    when (bound) {
                        TitleBounds.ID_BYTES -> assertEquals(s, fits, TitleBounds.idFits(s))
                        TitleBounds.POSTER_BYTES -> assertEquals(if (fits) s else "", TitleBounds.poster(s))
                        TitleBounds.RATING_BYTES -> assertEquals(if (fits) s else "", TitleBounds.rating(s))
                        // NAME_BYTES and KEY_BYTES are one number.
                        else -> {
                            assertEquals(s, fits, TitleBounds.name(s) == s)
                            assertEquals(s, fits, TitleBounds.key(s) == s)
                        }
                    }
                }
            }
        }
    }

    @Test fun aRowKeepsEachCategorysBestCopyThenTheBestOfTheRest() {
        // 90 copies in category 0, then one in each of categories 1 to 10, best first.
        val copies = List(90) { 0 to it } + List(10) { (it + 1) to (90 + it) }
        val kept = TitleBounds.keep(copies) { it.first }
        assertEquals(TitleBounds.COPIES_MAX, kept.size)
        assertEquals("the preferred copy stays first", copies[0], kept[0])
        assertEquals((0..10).toSet(), kept.map { it.first }.toSet())
        // Eleven categories' firsts, then 21 more from category 0: its best 22, in the given order.
        assertEquals((0 until 22).toList(), kept.filter { it.first == 0 }.map { it.second })
        assertEquals(kept.sortedBy { it.second }, kept)
        val few = copies.take(5)
        assertTrue(TitleBounds.keep(few) { it.first } === few)
    }
}
