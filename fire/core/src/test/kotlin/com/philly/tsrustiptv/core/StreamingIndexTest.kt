package com.philly.tsrustiptv.core

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.io.File
import java.io.RandomAccessFile

/** The index as App builds it, over a TestApp: no Catalog, Http or provider reaches it (contract B 8). */
internal fun streamingIndexOf(
    app: TestApp,
    sync: StateFlow<SyncProgress?> = app.catalog.syncProgress,
    revision: StateFlow<Int> = MutableStateFlow(0),
    willFill: (String) -> Boolean = { false },
    clock: () -> Long = System::currentTimeMillis,
    indexerActive: () -> Boolean = { false },
): StreamingIndex = StreamingIndex(app.store, app.cache, app.parental, sync, app.catalog.cleared, revision, willFill, clock = clock, indexerActive = indexerActive)

/** Every title of one order, page by page, checking that each cursor moves forward and the last is null. */
internal suspend fun StreamingIndex.pageAll(service: ServiceId, rail: String, limit: Int = 7): List<StreamingTitle> {
    val out = ArrayList<StreamingTitle>()
    var from: Int? = 0
    var pages = 0
    while (from != null) {
        val page = page(service, rail, from, limit)
        assertTrue("a page holds at most its limit", page.titles.size <= limit)
        page.next?.let { assertTrue("the cursor moves forward", it > from) }
        out += page.titles
        from = page.next
        assertTrue("paging ends", ++pages < 100_000)
    }
    return out
}

/**
 * Checks that every count a screen shows for `service` is the number of titles it can page
 * through: the rails, the per-kind totals, the wall tile; that no title shows twice in an order;
 * and that the featured titles are visible, unlocked ones. Returns the service's titles.
 */
internal suspend fun StreamingIndex.assertCountsMatchPages(service: ServiceId): List<StreamingTitle> {
    val rails = rails(service)
    val all = pageAll(service, StreamingFiles.ORDER_ALL)
    val keys = all.map { it.key }
    assertEquals("no title twice in all", keys.size, keys.toSet().size)
    assertEquals("all", rails.movies + rails.series, all.size)
    assertEquals("all-movies", rails.movies, pageAll(service, StreamingFiles.ORDER_ALL_MOVIES).size)
    assertEquals("all-series", rails.series, pageAll(service, StreamingFiles.ORDER_ALL_SERIES).size)
    assertEquals(all.isEmpty(), rails.empty)
    for (rail in rails.rails) {
        val titles = pageAll(service, rail.spec.id, limit = 5)
        assertEquals("the count of ${rail.spec.id}", rail.count, titles.size)
        assertTrue("every title of ${rail.spec.id} is in all", keys.toSet().containsAll(titles.map { it.key }))
    }
    val featured = featured(service)
    assertTrue(featured.size <= 8)
    assertTrue("featured titles are listed ones", keys.toSet().containsAll(featured.map { it.key }))
    assertTrue("never a locked featured title", featured.none { it.locked })
    wall().tiles.firstOrNull { it.service == service }?.let { tile ->
        assertEquals("the wall's movies", rails.movies, tile.movies)
        assertEquals("the wall's series", rails.series, tile.series)
    }
    return all
}

/**
 * The index at run time (contract B 4.5, 4.6, 5, 8 and 10): start-up load, refresh and its triggers,
 * every query over complete sources, an on-demand source half fetched and a source with a missing
 * groups file, and no request on the fake HTTP layer after any of them.
 */
class StreamingIndexTest {
    @Before fun quickRetries() {
        XtreamProvider.retryDelayMs = 0
    }

    private val netflix = ServiceId.NETFLIX

    private fun names(titles: List<StreamingTitle>): List<String> = titles.map { it.name }

    private fun generations(app: TestApp): List<String> =
        StreamingFiles.root(app.cache).list()?.filter { it.matches(Regex("g\\d+")) }?.sorted() ?: emptyList()

    // ---- the wall, rails and pages -----------------------------------------------------------------

    @Test fun theWallListsServicesWithTitlesMostFirst() = runBlocking {
        val app = TestApp()
        StreamingFixtures.small(app)
        val index = streamingIndexOf(app)
        val report = index.refresh()
        assertTrue(report.merged)
        assertTrue(index.status.value.ready)

        val wall = index.wall()
        assertFalse("nothing can still arrive", wall.pending)
        val counts = wall.tiles.associate { it.service to it.movies + it.series }
        assertEquals("ServiceId.wallOrder of the counts", ServiceId.wallOrder(counts), wall.tiles.map { it.service })
        assertTrue("every tile has a title", wall.tiles.all { it.movies + it.series > 0 && !it.pending })

        val tile = wall.tiles.first { it.service == netflix }
        // Velmor Tide, Quillan Rise, Orvane, Tessaly Drift, Pimble Lane, Pimble Lane 2, Saltmere; the
        // DE - title and GR - NETFLIX are out under English only.
        assertEquals(7, tile.movies)
        assertEquals(2, tile.series)
        assertEquals(netflix, wall.tiles.first().service)
        assertTrue("Viaplay keeps its tile", wall.tiles.any { it.service == ServiceId.VIAPLAY })
        assertTrue(app.http.calls.isEmpty())
    }

    @Test fun railCountsAreTheTitlesTheirPagesHold() = runBlocking {
        val app = TestApp()
        StreamingFixtures.small(app)
        val index = streamingIndexOf(app)
        index.refresh()
        for (tile in index.wall().tiles) index.assertCountsMatchPages(tile.service)

        // Four rated titles (no Top), no facet with six: New and the two halves.
        assertEquals(listOf(ServiceRows.NEW, ServiceRows.NEW_SERIES, ServiceRows.NEW_MOVIES), index.rails(netflix).rails.map { it.spec.id })
        // New: dated titles newest first.
        val new = index.pageAll(netflix, ServiceRows.NEW)
        assertEquals(new.sortedByDescending { it.added }.map { it.key }, new.map { it.key })
        assertTrue(new.all { it.added > 0 })
        assertTrue(app.http.calls.isEmpty())
    }

    @Test fun aLargeCatalogPagesToTheEndOfEveryOrder() = runBlocking {
        val app = TestApp()
        val large = StreamingFixtures.large(app, sources = 2, perSource = 3_000, groups = 20, bigGroup = 600)
        val index = streamingIndexOf(app)
        assertTrue(index.refresh().merged)
        var titles = 0
        for (service in ServiceId.entries) titles += index.assertCountsMatchPages(service).size
        assertEquals("every merged title is listed once", large.expectedTitles, titles)
        val all = index.pageAll(netflix, StreamingFiles.ORDER_ALL, limit = 200)
        assertEquals(large.expectedNetflix, all.size)
        assertTrue(app.http.calls.isEmpty())
    }

    @Test fun pagesClampTheirLimitAndEndWithANullCursor() = runBlocking {
        val app = TestApp()
        StreamingFixtures.large(app, sources = 1, perSource = 2_000, groups = 10, bigGroup = 400)
        val index = streamingIndexOf(app)
        index.refresh()
        assertEquals("a limit under one asks for one", 1, index.page(netflix, StreamingFiles.ORDER_ALL, 0, 0).titles.size)
        val big = index.page(netflix, StreamingFiles.ORDER_ALL, 0, 10_000)
        assertEquals(STREAMING_PAGE_MAX, big.titles.size)
        assertEquals(STREAMING_PAGE_MAX, big.next)
        val total = index.rails(netflix).let { it.movies + it.series }
        val last = index.page(netflix, StreamingFiles.ORDER_ALL, total - 3, 40)
        assertEquals(3, last.titles.size)
        assertNull(last.next)
        assertEquals(TitlePage(emptyList(), null), index.page(netflix, StreamingFiles.ORDER_ALL, total + 10, 40))
        assertEquals("an order the service does not have", TitlePage(emptyList(), null), index.page(netflix, "facet-pixar"))
        assertEquals(TitlePage(emptyList(), null), index.page(ServiceId.CRUNCHYROLL, StreamingFiles.ORDER_ALL))
        assertTrue(app.http.calls.isEmpty())
    }

    @Test fun mergedCopiesShowOnce() = runBlocking {
        val app = TestApp()
        val small = StreamingFixtures.small(app)
        val index = streamingIndexOf(app)
        index.refresh()
        val movies = index.pageAll(netflix, StreamingFiles.ORDER_ALL_MOVIES)
        val velmor = movies.single { it.name == "Velmor Tide" }
        assertEquals("three copies in two sources", 3, velmor.copies)
        assertEquals("2019", velmor.year)
        assertEquals(1, movies.count { it.name.startsWith("Quillan Rise") })
        assertEquals("the origin tag merges with the untagged copy", 2, movies.first { it.name.startsWith("Quillan Rise") }.copies)
        val orvane = movies.single { it.name == "Orvane" }
        assertEquals("provider years a year apart are one title", 2, orvane.copies)
        assertEquals("2012", orvane.year)
        assertTrue(velmor.copy.ref in setOf(small.ref("velmor"), small.ref("velmorDv"), small.ref("velmorB")))
        assertTrue("the poster is the shown copy's", velmor.poster.endsWith("/${velmor.copy.id}.jpg"))
        // The series of the same name is another title.
        assertEquals(1, index.pageAll(netflix, StreamingFiles.ORDER_ALL_SERIES).count { it.name == "Velmor Tide" })
        val saltmere = movies.single { it.name == "Saltmere" }
        assertEquals(QualityBadge.DOLBY_VISION, saltmere.badge)
        assertTrue(app.http.calls.isEmpty())
    }

    // ---- pending ------------------------------------------------------------------------------------

    @Test fun tilesArePendingOnlyWhileAPassOrSyncCanFillThem() = runBlocking {
        val app = TestApp()
        val lazy = StreamingFixtures.lazyXtream(app)
        var fills = true
        val index = streamingIndexOf(app, willFill = { fills })
        assertTrue(index.refresh().merged)
        val summary = StreamingFiles.loadCurrent(app.cache)!!.second
        val withUnknown = summary.services.filter { d -> d.groups.any { it.st == StreamingFiles.UNKNOWN } }.map { it.id }.toSet()
        assertTrue(lazy.unknown.isNotEmpty() && withUnknown.isNotEmpty())

        val wall = index.wall()
        assertTrue(wall.pending)
        for (tile in wall.tiles) assertEquals(tile.service.id, tile.service.id in withUnknown, tile.pending)
        for (id in withUnknown) assertTrue(index.rails(ServiceId.parse(id)!!).pending)

        fills = false
        val settled = index.wall()
        assertFalse(settled.pending)
        assertTrue(settled.tiles.none { it.pending })
        assertTrue(ServiceId.entries.none { index.rails(it).pending })

        // Every query over every service of a half-fetched on-demand source asks nothing.
        for (service in ServiceId.entries) {
            index.assertCountsMatchPages(service)
            index.continueWatching(service)
            index.myList(service)
        }
        assertTrue(app.http.calls.isEmpty())
    }

    @Test fun aSyncBetweenItsCommitsShowsAsLoading() = runBlocking {
        val app = TestApp()
        StreamingFixtures.small(app)
        // A Stalker sync between its two commits: meta.json written, the movie groups not yet.
        assertTrue(app.cache.file("sa", "movie-groups.json").delete())
        val progress = MutableStateFlow<SyncProgress?>(null)
        val index = streamingIndexOf(app, sync = progress)
        index.refresh()
        val quiet = index.wall()
        assertFalse(quiet.pending)
        val movies = index.pageAll(netflix, StreamingFiles.ORDER_ALL_MOVIES)
        assertEquals("only the other source's films", setOf("sb"), movies.map { it.copy.sourceId }.toSet())
        assertEquals(2, index.rails(netflix).series)

        progress.value = SyncProgress("sa", "movies", 1, 2, active = true)
        assertTrue(index.wall().pending)
        assertTrue("an empty service may still fill", index.rails(ServiceId.CRUNCHYROLL).pending)
        progress.value = SyncProgress("sa", "done", 1, 1, active = false)
        assertFalse(index.wall().pending)
        assertTrue(app.http.calls.isEmpty())
    }

    @Test fun beforeAnythingIsBuiltTheWallIsLoading() = runBlocking {
        val app = TestApp()
        StreamingFixtures.small(app)
        val index = streamingIndexOf(app)
        assertFalse(index.status.value.ready)
        assertEquals(Wall(emptyList(), pending = true), index.wall())
        assertEquals(ServiceRails(netflix, emptyList(), 0, 0, pending = true, empty = true), index.rails(netflix))
        assertEquals(TitlePage(emptyList(), null), index.page(netflix, StreamingFiles.ORDER_ALL))
        assertTrue(index.featured(netflix).isEmpty())
        assertTrue(index.servicesOf(ref("sa", Kind.MOVIE, "101")).isEmpty())
    }

    // ---- start-up, refresh and the triggers -------------------------------------------------------

    @Test fun aRestartLoadsTheGenerationOnDiskWithoutAMerge() = runBlocking {
        val app = TestApp()
        StreamingFixtures.small(app)
        val first = streamingIndexOf(app)
        first.refresh()
        val n = StreamingFiles.readCurrent(app.cache)!!
        val before = generations(app)

        val second = streamingIndexOf(app)
        val job = launch(Dispatchers.Default) { second.run() }
        try {
            withTimeout(5000) { while (!second.status.value.ready) delay(10) }
            assertEquals("the generation's number", n, second.status.value.generation)
            assertEquals(9, second.wall().tiles.first { it.service == netflix }.let { it.movies + it.series })
            // The start-up refresh finds nothing changed.
            delay(1500)
            withTimeout(5000) { while (second.status.value.building) delay(10) }
            assertEquals(n, StreamingFiles.readCurrent(app.cache))
            assertEquals(before, generations(app))
            assertEquals(n, second.status.value.generation)
        } finally {
            job.cancel()
        }
        val again = first.refresh()
        assertFalse("an unchanged library merges nothing", again.merged)
        assertEquals(0, again.partsBuilt)
        assertTrue(app.http.calls.isEmpty())
    }

    @Test fun theGenerationRisesWithEachSwap() = runBlocking {
        val app = TestApp()
        StreamingFixtures.small(app)
        val index = streamingIndexOf(app)
        index.refresh()
        val g1 = index.status.value.generation
        assertTrue(g1 > 0)
        StreamingFixtures.writeSource(app, "sc", movies = listOf(FixtureGroup(StreamingFixtures.category(Kind.MOVIE, "APPLE+ MOVIES"), listOf(FixtureTitle("1", "Wendrel Moor", added = 1_700_009_000)))))
        val report = index.refresh()
        assertTrue(report.merged)
        assertEquals(1, report.partsBuilt)
        val g2 = index.status.value.generation
        assertTrue(g2 > g1)
        assertTrue(index.pageAll(ServiceId.APPLE_TV_PLUS, StreamingFiles.ORDER_ALL).any { it.name == "Wendrel Moor" })
        assertTrue(app.http.calls.isEmpty())
    }

    @Test fun clearCacheDropsTheSummaryAtOnce() = runBlocking {
        val app = TestApp()
        StreamingFixtures.small(app)
        val index = streamingIndexOf(app)
        index.refresh()
        val before = index.status.value.generation
        assertTrue(index.wall().tiles.isNotEmpty())

        app.catalog.clearAll()
        assertEquals(Wall(emptyList(), pending = true), index.wall())
        assertFalse(index.status.value.ready)
        assertTrue("screens reload", index.status.value.generation > before)
        assertTrue(index.pageAll(netflix, StreamingFiles.ORDER_ALL).isEmpty())

        // The next refresh starts from nothing: the re-synced cache.
        StreamingFixtures.small(app)
        assertTrue(index.refresh().merged)
        assertTrue(index.status.value.ready)
        assertTrue(index.status.value.generation > before)
        assertEquals(9, index.wall().tiles.first { it.service == netflix }.let { it.movies + it.series })
        assertTrue(app.http.calls.isEmpty())
    }

    @Test fun theLoopDropsOnClearAndRebuildsOnItsTriggers() = runBlocking {
        val app = TestApp()
        StreamingFixtures.small(app)
        val revision = MutableStateFlow(0)
        val index = streamingIndexOf(app, revision = revision)
        val job = launch(Dispatchers.Default) { index.run() }
        try {
            withTimeout(10_000) { while (!index.status.value.ready) delay(10) }
            val built = index.status.value.generation

            // Clear cache: not ready at once, without any query asking.
            app.catalog.clearAll()
            withTimeout(2000) { while (index.status.value.ready) delay(10) }

            // A sync ended: here the background pass's revision stands in for it.
            StreamingFixtures.small(app)
            revision.value++
            withTimeout(10_000) { while (index.rails(netflix).movies != 7) delay(20) }
            assertTrue(index.status.value.ready)
            assertTrue(index.status.value.generation > built)

            // A source deleted: its titles leave reads at once, the next refresh merges without it.
            withTimeout(10_000) { while (index.status.value.building) delay(10) }
            val g = index.status.value.generation
            app.store.deleteSource("sb")
            assertTrue(index.pageAll(netflix, StreamingFiles.ORDER_ALL).none { it.copy.sourceId == "sb" })
            assertTrue(app.catalog.forget("sb").isOk)
            withTimeout(10_000) { while (index.status.value.generation == g) delay(10) }
            assertEquals(listOf("sa"), StreamingFiles.loadCurrent(app.cache)!!.second.sources)
        } finally {
            job.cancel()
        }
        assertTrue(app.http.calls.isEmpty())
    }

    @Test fun aRunningBackgroundPassRefreshesEveryTwoMinutesAndAtItsEnd() = runBlocking {
        val app = TestApp()
        StreamingFixtures.small(app)
        val revision = MutableStateFlow(0)
        val now = java.util.concurrent.atomic.AtomicLong(1_000_000L)
        val active = java.util.concurrent.atomic.AtomicBoolean(true)
        val index = streamingIndexOf(app, revision = revision, clock = now::get, indexerActive = active::get)
        val job = launch(Dispatchers.Default) { index.run() }
        // A category the pass fetched: the next refresh merges a new generation.
        var id = 100
        suspend fun fetchOne() {
            withTimeout(10_000) { while (index.status.value.building) delay(10) }
            app.cache.writeLazyItems("sb", Kind.MOVIE, 2, listOf(Movie("${id++}", "Ostrel Vane $id", added = 1_700_003_000)))
            revision.value++
        }
        try {
            // Start-up refreshes at once, pass or no pass.
            withTimeout(10_000) { while (!index.status.value.ready) delay(10) }
            val built = index.status.value.generation

            // The pass moves: nothing is rebuilt while less than two minutes have gone by.
            fetchOne()
            delay(2500)
            assertEquals("the pass's step waits", built, index.status.value.generation)
            now.addAndGet(119_000)
            delay(1500)
            assertEquals("still inside the two minutes", built, index.status.value.generation)

            // Two minutes after the last refresh it is.
            now.addAndGet(1_000)
            withTimeout(10_000) { while (index.status.value.generation == built) delay(10) }
            val second = index.status.value.generation

            // The next step waits again, and the end of the pass does not.
            fetchOne()
            delay(2500)
            assertEquals(second, index.status.value.generation)
            active.set(false)
            withTimeout(10_000) { while (index.status.value.generation == second) delay(10) }
        } finally {
            job.cancel()
        }
        assertTrue(app.http.calls.isEmpty())
    }

    @Test fun theFirstTitlesOfEachKindShowDuringThePass() = runBlocking {
        // A new account: the sync wrote the category lists, the pass brings the titles a kind at a time.
        val app = TestApp()
        val category = { kind: String, name: String -> FixtureGroup(StreamingFixtures.category(kind, name), null) }
        StreamingFixtures.writeSource(
            app, "sb",
            movies = listOf(category(Kind.MOVIE, "NETFLIX MOVIES"), category(Kind.MOVIE, "APPLE+ MOVIES")),
            series = listOf(category(Kind.SERIES, "NETFLIX REALITY")),
        )
        val revision = MutableStateFlow(0)
        val now = java.util.concurrent.atomic.AtomicLong(1_000_000L)
        val index = streamingIndexOf(app, revision = revision, willFill = { true }, clock = now::get, indexerActive = { true })
        val job = launch(Dispatchers.Default) { index.run() }
        suspend fun shown() = index.wall().tiles.sumOf { it.movies } to index.wall().tiles.sumOf { it.series }
        try {
            withTimeout(10_000) { while (!index.status.value.ready || index.status.value.building) delay(10) }
            assertEquals(0 to 0, shown())

            // The clock stands still: no wait of the throttle can have run out.
            app.cache.writeLazyItems("sb", Kind.SERIES, 0, listOf(Series("1", "Tarn Hollow", added = 1_700_003_000)))
            revision.value++
            withTimeout(10_000) { while (shown() != 0 to 1) delay(10) }
            app.cache.writeLazyItems("sb", Kind.MOVIE, 0, listOf(Movie("1", "Ostrel Vane", added = 1_700_003_000)))
            revision.value++
            withTimeout(10_000) { while (shown() != 1 to 1) delay(10) }

            // Both kinds show titles: what else the pass brings waits for the two minutes.
            withTimeout(10_000) { while (index.status.value.building) delay(10) }
            app.cache.writeLazyItems("sb", Kind.MOVIE, 1, listOf(Movie("2", "Wendrel Moor", added = 1_700_003_000)))
            revision.value++
            delay(2500)
            assertEquals(1 to 1, shown())
            now.addAndGet(120_000)
            withTimeout(10_000) { while (shown() != 2 to 1) delay(10) }
        } finally {
            job.cancel()
        }
        assertTrue(app.http.calls.isEmpty())
    }

    @Test fun aStorageFailureIsReportedAndTheOldGenerationKeepsAnswering() = runBlocking {
        val app = TestApp()
        StreamingFixtures.small(app)
        val index = streamingIndexOf(app)
        index.refresh()
        val g = index.status.value.generation
        val n = StreamingFiles.readCurrent(app.cache)!!
        // A new source, and a folder where the swap must write current.tmp as a file. Writing a
        // file over a folder fails on every platform, unlike deleting a file someone holds open,
        // which only Windows refuses.
        StreamingFixtures.writeSource(app, "sc", movies = listOf(FixtureGroup(StreamingFixtures.category(Kind.MOVIE, "APPLE+ MOVIES"), listOf(FixtureTitle("1", "Wendrel Moor")))))
        val inTheWay = File(StreamingFiles.root(app.cache), StreamingFiles.CURRENT_TMP)
        assertTrue(inTheWay.mkdir())
        File(inTheWay, "kept").writeText("x")
        val report = index.refresh()
        assertFalse(report.merged)
        val status = index.status.value
        assertEquals("storage", status.lastError)
        assertFalse(status.building)
        assertTrue("the last generation keeps answering", status.ready)
        assertEquals(g, status.generation)
        assertEquals("current.txt still names it", n, StreamingFiles.readCurrent(app.cache))
        assertEquals(9, index.wall().tiles.first { it.service == netflix }.let { it.movies + it.series })
        assertTrue(index.pageAll(ServiceId.APPLE_TV_PLUS, StreamingFiles.ORDER_ALL).isEmpty())
        assertFalse("answering is no damage", StreamingFiles.isDamaged(app.cache, n))

        assertTrue(inTheWay.deleteRecursively())
        assertTrue(index.refresh().merged)
        assertNull(index.status.value.lastError)
        assertTrue(index.pageAll(ServiceId.APPLE_TV_PLUS, StreamingFiles.ORDER_ALL).any { it.name == "Wendrel Moor" })
        assertTrue(app.http.calls.isEmpty())
    }

    @Test fun aQueryOnAGenerationDeletedUnderItReloadsCurrent() = runBlocking {
        val app = TestApp()
        StreamingFixtures.small(app)
        val stale = streamingIndexOf(app)
        stale.refresh()
        val n = StreamingFiles.readCurrent(app.cache)!!
        // Two more swaps by another builder: the generation `stale` holds is deleted.
        val other = StreamingFixtures.builder(app)
        StreamingFixtures.writeSource(app, "sc", movies = listOf(FixtureGroup(StreamingFixtures.category(Kind.MOVIE, "APPLE+ MOVIES"), listOf(FixtureTitle("1", "Wendrel Moor")))))
        assertTrue(other.build().merged)
        StreamingFixtures.writeSource(app, "sd", movies = listOf(FixtureGroup(StreamingFixtures.category(Kind.MOVIE, "APPLE+ MOVIES"), listOf(FixtureTitle("1", "Orlen Bask")))))
        assertTrue(other.build().merged)
        assertFalse(StreamingFiles.generation(app.cache, n).exists())

        // Netflix is in the generation `stale` loaded, so this read finds its files gone.
        assertEquals(9, stale.pageAll(netflix, StreamingFiles.ORDER_ALL).size)
        val apple = stale.pageAll(ServiceId.APPLE_TV_PLUS, StreamingFiles.ORDER_ALL).map { it.name }
        assertTrue(apple.containsAll(listOf("Wendrel Moor", "Orlen Bask")))
        assertTrue(stale.status.value.generation >= n + 2)
        assertTrue(app.http.calls.isEmpty())
    }

    // ---- Continue watching, My List ---------------------------------------------------------------

    @Test fun continueWatchingAndMyListBelongToTheirService() = runBlocking {
        val app = TestApp()
        val small = StreamingFixtures.small(app)
        val index = streamingIndexOf(app)
        index.refresh()
        app.store.setPosition(small.ref("velmorB"), "Velmor Tide (2019)", 600, 6000)
        app.store.setPosition(ref("sa", Kind.EPISODE, "e1"), "Velmor Tide S1 E2", 300, 1200, s = small.ref("velmorSeries"), e = "S1 E2")
        app.store.setPosition(ref("sa", Kind.EPISODE, "e2"), "Velmor Tide S1 E3", 100, 1200, s = small.ref("velmorSeries"), e = "S1 E3")
        app.store.setPosition(small.ref("gallow"), "Gallow Reach", 50, 100)

        val cw = index.continueWatching(netflix)
        assertEquals("one card per title, newest first", listOf("Velmor Tide", "Velmor Tide"), cw.map { it.title.name })
        val episode = cw[0]
        assertEquals(Kind.SERIES, episode.title.kind)
        assertEquals("S1 E3", episode.label)
        assertEquals(100f / 1200f, episode.progress, 1e-6f)
        assertEquals(ref("sa", Kind.EPISODE, "e2"), episode.entry.r)
        val film = cw[1]
        assertEquals(Kind.MOVIE, film.title.kind)
        assertEquals("the copy the position belongs to", small.ref("velmorB"), film.title.copy.ref)
        assertEquals(0.1f, film.progress, 1e-6f)
        assertEquals("", film.label)
        assertEquals(listOf("Gallow Reach"), index.continueWatching(ServiceId.SHOWTIME).map { it.title.name })
        assertTrue(index.continueWatching(ServiceId.HBO_MAX).isEmpty())
        assertEquals(1, index.continueWatching(netflix, limit = 1).size)

        app.store.toggleMyList(small.ref("corrin"), "Corrin Vale")
        app.store.toggleMyList(small.ref("harrow"), "Harrow Fen")
        assertEquals(listOf("Corrin Vale"), index.myList(ServiceId.DISNEY_PLUS).map { it.title.name })
        val mine = index.myList(netflix)
        assertEquals(listOf("Harrow Fen"), mine.map { it.title.name })
        assertEquals(0f, mine[0].progress)
        assertTrue(app.http.calls.isEmpty())
    }

    @Test fun aSavedTitleOutsideAnyServiceCategoryIsMatchedByItsFullName() = runBlocking {
        val app = TestApp()
        StreamingFixtures.small(app)
        val long = "Zorvanel Quintessa Marrowind Hallowmere (2004)"
        StreamingFixtures.writeSource(
            app, "sc",
            movies = listOf(
                FixtureGroup(StreamingFixtures.category(Kind.MOVIE, "NETFLIX MOVIES"), listOf(FixtureTitle("n1", long, added = 1_700_005_000))),
                FixtureGroup(StreamingFixtures.category(Kind.MOVIE, "IR - PERSIAN SUB/DUB"), listOf(FixtureTitle("p1", long))),
            ),
        )
        val index = streamingIndexOf(app)
        index.refresh()
        val saved = ref("sc", Kind.MOVIE, "p1")
        app.store.setPosition(saved, long, 700, 7000)
        assertTrue("the Store cuts the saved name", app.store.position(saved)!!.n.length <= 40)
        assertTrue("refs.bin does not hold it", index.servicesOf(saved).isEmpty())

        val cw = index.continueWatching(netflix)
        assertEquals(listOf("Zorvanel Quintessa Marrowind Hallowmere"), cw.map { it.title.name })
        assertEquals(saved, cw[0].entry.r)
        assertEquals(ref("sc", Kind.MOVIE, "n1"), cw[0].title.copy.ref)

        // The match is kept for the generation: the cache's search index is not read again.
        assertTrue(app.cache.file("sc", "search.txt").delete())
        assertEquals(1, index.continueWatching(netflix).size)
        // A new generation asks the cache again, which no longer finds the title.
        StreamingFixtures.writeSource(app, "sd", movies = listOf(FixtureGroup(StreamingFixtures.category(Kind.MOVIE, "APPLE+ MOVIES"), listOf(FixtureTitle("1", "Orlen Bask")))))
        assertTrue(index.refresh().merged)
        assertTrue(index.continueWatching(netflix).isEmpty())
        assertTrue(app.http.calls.isEmpty())
    }

    /** Two films saved from a category that feeds no service, each offered by Netflix under the same name. */
    private fun savedOutsideAService(app: TestApp): List<String> {
        StreamingFixtures.small(app)
        StreamingFixtures.writeSource(
            app, "sc",
            movies = listOf(
                FixtureGroup(
                    StreamingFixtures.category(Kind.MOVIE, "NETFLIX MOVIES"),
                    listOf(FixtureTitle("n1", "Zorvanel Quintessa (2004)", added = 1_700_005_000), FixtureTitle("n2", "Marrowind Hallowmere (2011)", added = 1_700_005_100)),
                ),
                FixtureGroup(
                    StreamingFixtures.category(Kind.MOVIE, "IR - PERSIAN SUB/DUB"),
                    listOf(FixtureTitle("p1", "Zorvanel Quintessa (2004)"), FixtureTitle("p2", "Marrowind Hallowmere (2011)")),
                ),
            ),
        )
        app.store.setPosition(ref("sc", Kind.MOVIE, "p1"), "Zorvanel Quintessa (2004)", 700, 7000)
        app.store.toggleMyList(ref("sc", Kind.MOVIE, "p2"), "Marrowind Hallowmere (2011)")
        return listOf("Zorvanel Quintessa", "Marrowind Hallowmere")
    }

    @Test fun savedTitlesLookedUpAheadCostTheFirstPageNoCacheRead() = runBlocking {
        val app = TestApp()
        val (watched, listed) = savedOutsideAService(app)
        val index = streamingIndexOf(app)
        index.refresh()
        index.fillSavedAhead()
        // The cache no longer finds either title: the rows still do, from what was asked ahead.
        assertTrue(app.cache.file("sc", "search.txt").delete())
        assertEquals(listOf(watched), index.continueWatching(netflix).map { it.title.name })
        assertEquals(listOf(listed), index.myList(netflix).map { it.title.name })
        assertTrue(app.http.calls.isEmpty())
    }

    @Test fun aSavedTitleCachedAfterTheLookAheadIsStillFound() = runBlocking {
        // An on-demand category that feeds no service is not in the cache when the generation is
        // loaded and the saved titles are looked up ahead. Fetching it later builds no new
        // generation, so what the look-ahead did not find must not stand for the page's answer.
        val app = TestApp()
        StreamingFixtures.small(app)
        StreamingFixtures.writeSource(
            app, "sc",
            movies = listOf(
                FixtureGroup(StreamingFixtures.category(Kind.MOVIE, "NETFLIX MOVIES"), listOf(FixtureTitle("n1", "Zorvanel Quintessa (2004)", added = 1_700_005_000))),
                FixtureGroup(StreamingFixtures.category(Kind.MOVIE, "IR - PERSIAN SUB/DUB"), null),
            ),
            type = "xtream", lazy = true,
        )
        app.store.setPosition(ref("sc", Kind.MOVIE, "p1"), "Zorvanel Quintessa (2004)", 700, 7000)
        val index = streamingIndexOf(app)
        index.refresh()
        index.fillSavedAhead()
        assertTrue(app.cache.writeLazyItems("sc", Kind.MOVIE, 1, listOf(Movie(id = "p1", name = "Zorvanel Quintessa (2004)", groupId = "movie-1"))))
        assertFalse("the category feeds no service: no new generation", index.refresh().merged)
        assertEquals(listOf("Zorvanel Quintessa"), index.continueWatching(netflix).map { it.title.name })
    }

    @Test fun theLoopLooksSavedTitlesUpAheadOncePerGeneration() = runBlocking {
        val app = TestApp()
        val (watched, listed) = savedOutsideAService(app)
        val revision = MutableStateFlow(0)
        val index = streamingIndexOf(app, revision = revision)
        val job = launch(Dispatchers.Default) { index.run() }
        try {
            withTimeout(10_000) { while (index.savedAhead.get() == 0) delay(10) }
            assertTrue(index.status.value.ready)
            // Several ticks later it was not asked again.
            delay(2500)
            assertEquals(1, index.savedAhead.get())
            assertTrue(app.cache.file("sc", "search.txt").delete())
            assertEquals(listOf(watched), index.continueWatching(netflix).map { it.title.name })
            assertEquals(listOf(listed), index.myList(netflix).map { it.title.name })

            // A new generation forgets what the last one found, and is asked once itself.
            StreamingFixtures.writeSource(app, "sd", movies = listOf(FixtureGroup(StreamingFixtures.category(Kind.MOVIE, "APPLE+ MOVIES"), listOf(FixtureTitle("1", "Orlen Bask")))))
            revision.value++
            withTimeout(10_000) { while (index.savedAhead.get() == 1) delay(10) }
            assertTrue("the cache no longer finds them", index.continueWatching(netflix).isEmpty())
        } finally {
            job.cancel()
        }
        assertTrue(app.http.calls.isEmpty())
    }

    @Test fun aSavedNameOverTheKeyLimitFindsItsOwnTitleAmongSameYearCandidates() = runBlocking {
        val app = TestApp()
        StreamingFixtures.small(app)
        // Three titles share a name of 600 characters and a year and differ only by origin tag, so
        // they are three rows in one block of keys.bin, each holding the key cut to 512 bytes.
        val name = StreamingFixtures.longName(600, 7)
        assertTrue(TitleBounds.jsonBytes(name) > TitleBounds.KEY_BYTES)
        StreamingFixtures.writeSource(
            app, "sc",
            movies = listOf(
                FixtureGroup(
                    StreamingFixtures.category(Kind.MOVIE, "NETFLIX MOVIES"),
                    listOf(
                        FixtureTitle("fr", "$name (2004) (FR)", added = 1_700_005_000),
                        FixtureTitle("gb", "$name (2004) (GB)", added = 1_700_005_100),
                        FixtureTitle("us", "$name (2004) (US)", added = 1_700_005_200),
                    ),
                ),
                FixtureGroup(StreamingFixtures.category(Kind.MOVIE, "IR - PERSIAN SUB/DUB"), listOf(FixtureTitle("p1", "$name (2004) (US)"))),
            ),
        )
        val index = streamingIndexOf(app)
        index.refresh()
        assertEquals(3, index.pageAll(netflix, StreamingFiles.ORDER_ALL_MOVIES).count { it.copy.sourceId == "sc" })

        val saved = ref("sc", Kind.MOVIE, "p1")
        app.store.setPosition(saved, "$name (2004) (US)", 700, 7000)
        assertTrue("refs.bin does not hold it", index.servicesOf(saved).isEmpty())

        // The (US) title is the last of the three in key order, so a match that fell back to the
        // first candidate would answer the (FR) one.
        val cw = index.continueWatching(netflix)
        assertEquals(1, cw.size)
        assertEquals(saved, cw[0].entry.r)
        assertEquals(ref("sc", Kind.MOVIE, "us"), cw[0].title.copy.ref)
        assertTrue(app.http.calls.isEmpty())
    }

    // ---- servicesOf, resolve ------------------------------------------------------------------------

    @Test fun servicesOfAnswersFromTheRefIndex() = runBlocking {
        val app = TestApp()
        val small = StreamingFixtures.small(app)
        val index = streamingIndexOf(app)
        index.refresh()
        assertEquals(listOf(netflix), index.servicesOf(small.ref("velmor")))
        assertEquals(listOf(netflix), index.servicesOf(small.ref("velmorSeries")))
        assertEquals(listOf(ServiceId.DISNEY_PLUS), index.servicesOf(small.ref("ironvault")))
        assertEquals(listOf(ServiceId.HBO_MAX), index.servicesOf(small.ref("cobble")))
        assertTrue(index.servicesOf(ref("sa", Kind.MOVIE, "801")).isEmpty())
        assertTrue(index.servicesOf("not a ref").isEmpty())
        app.store.deleteSource("sb")
        assertTrue("a deleted source's refs leave at once", index.servicesOf(small.ref("cobble")).isEmpty())
        assertTrue(app.http.calls.isEmpty())
    }

    @Test fun resolveFindsTheCachedItemAfterAResync() = runBlocking {
        val app = TestApp()
        StreamingFixtures.small(app)
        val index = streamingIndexOf(app)
        index.refresh()
        val velmor = index.pageAll(netflix, StreamingFiles.ORDER_ALL_MOVIES).single { it.name == "Velmor Tide" }
        val item = index.resolve(velmor.copy)
        assertNotNull(item)
        assertEquals(velmor.copy.id, item!!.id)
        assertTrue(item is Movie)

        // A re-sync that moves every category down by one: the copy's index is stale, its id is not.
        val copy = TitleCopy("sa", Kind.MOVIE, "101", "movie-0", 0, "NETFLIX MOVIES")
        StreamingFixtures.writeSource(
            app, "sa",
            movies = listOf(
                FixtureGroup(StreamingFixtures.category(Kind.MOVIE, "IR - PERSIAN SUB/DUB"), listOf(FixtureTitle("801", "Ammoran Vell")), id = "first"),
                FixtureGroup(StreamingFixtures.category(Kind.MOVIE, "NETFLIX MOVIES"), listOf(FixtureTitle("101", "Velmor Tide (2019)")), id = "movie-0"),
            ),
        )
        assertEquals("101", index.resolve(copy)?.id)
        assertEquals("an id no group has: the search index finds it", "101", index.resolve(copy.copy(groupId = "gone"))?.id)
        assertNull("gone from the cache", index.resolve(copy.copy(id = "999")))
        app.store.deleteSource("sa")
        assertNull("a deleted source", index.resolve(copy))
        assertTrue(app.http.calls.isEmpty())
    }

    @Test fun featuredTitlesAreVisibleUnlockedAndHavePosters() = runBlocking {
        val app = TestApp()
        StreamingFixtures.small(app)
        val index = streamingIndexOf(app)
        index.refresh()
        val featured = index.featured(netflix)
        assertTrue(featured.isNotEmpty())
        assertTrue(featured.size <= 8)
        assertTrue(featured.all { it.poster.isNotEmpty() && !it.locked && it.name.isNotEmpty() })
        assertEquals(featured.map { it.key }.distinct(), featured.map { it.key })
        // Rated and dated titles lead: the first is the head of top or of new.
        val heads = listOfNotNull(index.page(netflix, ServiceRows.TOP, 0, 1).titles.firstOrNull(), index.page(netflix, ServiceRows.NEW, 0, 1).titles.firstOrNull())
        assertTrue(featured.first().key in heads.map { it.key })
        assertTrue(index.featured(ServiceId.CRUNCHYROLL).isEmpty())
        assertTrue(app.http.calls.isEmpty())
    }

    // ---- what a query costs ---------------------------------------------------------------------------

    @Test fun hiddenLiveChannelsCostAQueryNothingAndHiddenTitlesOneOpenOfTheRefIndex() = runBlocking {
        val app = TestApp()
        StreamingFixtures.large(app, sources = 2, perSource = 3_000, groups = 20, bigGroup = 600)
        val index = streamingIndexOf(app)
        assertTrue(index.refresh().merged)
        app.parental.setPin("4826")
        app.store.setSetting("parentalMode", "hide")
        val wall = index.wall()
        val rails = index.rails(netflix)

        // The Store's caps: 1,000 hidden keys and 500 locks, here live channels and episodes, which
        // refs.bin never holds, and a source that is not saved.
        for (i in 0 until 1000) {
            val key = when (i % 3) {
                0 -> ref("big0", Kind.LIVE, "x$i")
                1 -> ref("big1", Kind.EPISODE, "x$i")
                else -> ref("gone", Kind.MOVIE, "x$i")
            }
            app.store.setHidden(key, "Invented", true)
        }
        for (i in 0 until 500) assertTrue(app.store.setLocked(ref("big1", Kind.LIVE, "y$i"), "Invented", true))
        assertEquals(1000, app.store.keys(Store.HIDDEN).size)

        val opens = index.recordFileOpens.get()
        assertEquals(wall, index.wall())
        assertEquals(rails, index.rails(netflix))
        assertEquals("no lookup for a ref refs.bin cannot hold", opens, index.recordFileOpens.get())
        // The same without the counter: with refs.bin gone the answers do not change.
        val refsFile = StreamingFiles.refsFile(StreamingFiles.generation(app.cache, StreamingFiles.readCurrent(app.cache)!!))
        val bytes = refsFile.readBytes()
        assertTrue(refsFile.delete())
        assertEquals(wall, index.wall())
        assertEquals(rails, index.rails(netflix))
        refsFile.writeBytes(bytes)

        // 300 hidden titles: each query opens refs.bin once, whatever their number.
        for (i in 0 until 1000 step 3) app.store.setHidden(ref("big0", Kind.LIVE, "x$i"), "Invented", false)
        val listed = index.pageAll(netflix, StreamingFiles.ORDER_ALL, limit = 200)
        for (t in listed.take(300)) app.store.setHidden(t.copy.ref, "Invented", true)
        val before = index.recordFileOpens.get()
        val fewer = index.wall().tiles.first { it.service == netflix }
        assertEquals(before + 1, index.recordFileOpens.get())
        index.rails(netflix)
        assertEquals(before + 2, index.recordFileOpens.get())
        assertTrue("the hidden titles left the counts", fewer.movies + fewer.series < rails.movies + rails.series)
        index.assertCountsMatchPages(netflix)

        // Continue watching places all of its entries with one open too.
        for (t in listed.drop(300).take(200)) app.store.setPosition(t.copy.ref, "Invented", 10, 100)
        val saved = index.recordFileOpens.get()
        assertEquals(20, index.continueWatching(netflix).size)
        assertEquals(saved + 1, index.recordFileOpens.get())
        assertTrue(app.http.calls.isEmpty())
    }

    // ---- a damaged generation -----------------------------------------------------------------------

    private fun currentDir(app: TestApp): File = StreamingFiles.generation(app.cache, StreamingFiles.readCurrent(app.cache)!!)

    @Test fun aShortOrderFileEndsThePagingAndTheGenerationIsRebuilt() = runBlocking {
        val app = TestApp()
        StreamingFixtures.large(app, sources = 1, perSource = 2_000, groups = 10, bigGroup = 400)
        val index = streamingIndexOf(app)
        index.refresh()
        val n = StreamingFiles.readCurrent(app.cache)!!
        val total = index.rails(netflix).let { it.movies + it.series }
        // Every order of the service is in orders.bin, and "all", every title by date, comes first.
        val orders = StreamingFiles.ordersFile(currentDir(app), netflix.id)
        RandomAccessFile(orders, "rw").use { it.setLength(total * 4L / 2) }

        // pageAll fails when a cursor does not move forward: the paging must end.
        val seen = index.pageAll(netflix, StreamingFiles.ORDER_ALL, limit = 40)
        assertTrue(seen.size < total)
        assertTrue("marked on disk", StreamingFiles.isDamaged(app.cache, n))
        assertFalse(index.status.value.ready)
        assertEquals("answers as with no generation", Wall(emptyList(), pending = true), index.wall())

        assertTrue(index.refresh().merged)
        assertTrue(StreamingFiles.readCurrent(app.cache)!! > n)
        assertTrue(index.status.value.ready)
        assertEquals(total, index.assertCountsMatchPages(netflix).size)
        assertTrue(app.http.calls.isEmpty())
    }

    @Test fun anEmptiedZeroFilledOrDeletedTitleFileIsNoticedAndRebuiltAfterARestartToo() = runBlocking {
        for (damage in listOf("emptied", "zero-filled", "deleted")) {
            val app = TestApp()
            val small = StreamingFixtures.small(app)
            val index = streamingIndexOf(app)
            index.refresh()
            app.store.setHidden(small.ref("tessaly"), "Tessaly Drift", true)
            assertEquals(6, index.wall().tiles.first { it.service == netflix }.movies)
            val n = StreamingFiles.readCurrent(app.cache)!!
            val titles = StreamingFiles.titlesFile(currentDir(app), netflix.id)
            when (damage) {
                "emptied" -> RandomAccessFile(titles, "rw").use { it.setLength(0) }
                "zero-filled" -> titles.writeBytes(ByteArray(titles.length().toInt()))
                else -> assertTrue(titles.delete())
            }

            // The wall reads the hidden title's line to take it out of the counts, and notices.
            assertEquals(damage, Wall(emptyList(), pending = true), index.wall())
            assertTrue(damage, StreamingFiles.isDamaged(app.cache, n))
            assertFalse(damage, index.status.value.ready)
            assertEquals(damage, TitlePage(emptyList(), null), index.page(netflix, StreamingFiles.ORDER_ALL))
            assertTrue(damage, index.featured(netflix).isEmpty())

            // A restart does not trust it either: its first refresh merges a new generation.
            val restarted = streamingIndexOf(app)
            assertTrue(damage, restarted.refresh().merged)
            assertEquals(damage, 6, restarted.wall().tiles.first { it.service == netflix }.movies)
            assertEquals(damage, 8, restarted.assertCountsMatchPages(netflix).size)
            // The first index loads it at its next refresh, which has nothing left to merge.
            assertFalse(damage, index.refresh().merged)
            assertTrue(damage, index.status.value.ready)
            assertEquals(damage, 8, index.assertCountsMatchPages(netflix).size)
            assertTrue(damage, app.http.calls.isEmpty())
        }
    }

    @Test fun aTornRefsOrKeysFileIsNoticedAndTheGenerationRebuilt() = runBlocking {
        for (file in listOf(StreamingFiles.REFS, StreamingFiles.KEYS)) {
            val app = TestApp()
            StreamingFixtures.small(app)
            // A saved copy in a category that feeds no service is placed through keys.bin.
            val name = "Quellan Morrow Ashgrove (2003)"
            StreamingFixtures.writeSource(
                app, "sd",
                movies = listOf(
                    FixtureGroup(StreamingFixtures.category(Kind.MOVIE, "NETFLIX MOVIES"), listOf(FixtureTitle("n1", name, added = 1_700_005_000))),
                    FixtureGroup(StreamingFixtures.category(Kind.MOVIE, "IR - PERSIAN SUB/DUB"), listOf(FixtureTitle("p1", name))),
                ),
            )
            val index = streamingIndexOf(app)
            index.refresh()
            val n = StreamingFiles.readCurrent(app.cache)!!
            val listed = ref("sd", Kind.MOVIE, "n1")
            app.store.setPosition(ref("sd", Kind.MOVIE, "p1"), name, 700, 7000)
            assertEquals(file, listOf(netflix), index.servicesOf(listed))
            assertEquals(file, 1, index.continueWatching(netflix).size)

            // A record cut short: the file is not the one the build wrote.
            File(currentDir(app), file).appendBytes(ByteArray(5))
            if (file == StreamingFiles.REFS) {
                assertEquals(file, emptyList<ServiceId>(), index.servicesOf(listed))
            } else {
                assertTrue(file, index.continueWatching(netflix).isEmpty())
            }
            assertTrue(file, StreamingFiles.isDamaged(app.cache, n))
            assertFalse(file, index.status.value.ready)

            assertTrue(file, index.refresh().merged)
            assertEquals(file, listOf(netflix), index.servicesOf(listed))
            assertEquals(file, 1, index.continueWatching(netflix).size)
            assertTrue(file, app.http.calls.isEmpty())
        }
    }

    @Test fun theLoopRebuildsADamagedGenerationWithoutWaitingForThePoll() = runBlocking {
        val app = TestApp()
        StreamingFixtures.small(app)
        val index = streamingIndexOf(app)
        val job = launch(Dispatchers.Default) { index.run() }
        try {
            withTimeout(10_000) { while (!index.status.value.ready) delay(10) }
            delay(1500)
            withTimeout(10_000) { while (index.status.value.building) delay(10) }
            val n = StreamingFiles.readCurrent(app.cache)!!
            assertTrue(StreamingFiles.titlesFile(currentDir(app), netflix.id).delete())
            assertEquals(TitlePage(emptyList(), null), index.page(netflix, StreamingFiles.ORDER_ALL))

            // Well inside the 60 s poll: the damage itself is the trigger.
            withTimeout(10_000) {
                while (!(index.status.value.ready && StreamingFiles.readCurrent(app.cache)!! > n)) delay(20)
            }
            assertEquals(9, index.pageAll(netflix, StreamingFiles.ORDER_ALL).size)
        } finally {
            job.cancel()
        }
        assertTrue(app.http.calls.isEmpty())
    }

    @Test fun aServiceOfUndatedUnratedTitlesStillHasAFeaturedTitle() = runBlocking {
        val app = TestApp()
        StreamingFixtures.writeSource(app, "sc", movies = listOf(FixtureGroup(StreamingFixtures.category(Kind.MOVIE, "APPLE+ MOVIES"), listOf(FixtureTitle("1", "Wendrel Moor", poster = "https://img.example/1.jpg")))))
        val index = streamingIndexOf(app)
        index.refresh()
        assertTrue(index.rails(ServiceId.APPLE_TV_PLUS).rails.isEmpty())
        assertEquals(listOf("Wendrel Moor"), index.featured(ServiceId.APPLE_TV_PLUS).map { it.name })
        assertTrue(app.http.calls.isEmpty())
    }
}
