package com.philly.tsrustiptv.core.bench

import com.philly.tsrustiptv.core.Cache
import com.philly.tsrustiptv.core.Catalog
import com.philly.tsrustiptv.core.Fixtures
import com.philly.tsrustiptv.core.Kind
import com.philly.tsrustiptv.core.Outcome
import com.philly.tsrustiptv.core.Parental
import com.philly.tsrustiptv.core.Store
import com.philly.tsrustiptv.core.StreamingBuilder
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * The benchmark's library and runner on a small library (`:core:bench` runs the full one). A later
 * measurement is only comparable with the baseline while the library is the same and every
 * operation still answers, so both are checked here.
 */
class BenchLibraryTest {
    private val sizes = BenchSizes.small()

    private class Opened(val lib: BenchLibrary) {
        val store = Store(lib.storeDir, async = false)
        val cache = Cache(lib.cacheDir)
    }

    private fun library(): Opened = Opened(BenchLibrary.ensure(Fixtures.tempDir("bench"), sizes))

    @Test fun aLibraryHoldsWhatItsSizesSay() = runBlocking {
        val o = library()
        val facts = o.lib.facts(o.store, o.cache)
        val xt = facts.sources.first { it.id == BenchLibrary.XT }
        val m3u = facts.sources.first { it.id == BenchLibrary.M3U }
        assertEquals("xtream", xt.type)
        assertEquals("m3u", m3u.type)

        assertEquals(sizes.xtLive, xt.kinds.getValue(Kind.LIVE).items)
        assertEquals(sizes.xtLiveGroups, xt.kinds.getValue(Kind.LIVE).groups)
        assertEquals(sizes.xtMovieGroups, xt.kinds.getValue(Kind.MOVIE).groups)
        assertEquals(sizes.xtSeriesGroups, xt.kinds.getValue(Kind.SERIES).groups)
        // A few titles are listed in a second category too.
        assertTrue(xt.kinds.getValue(Kind.MOVIE).items in sizes.xtMovies..sizes.xtMovies * 105 / 100)
        assertTrue(xt.kinds.getValue(Kind.SERIES).items in sizes.xtSeries..sizes.xtSeries * 105 / 100)

        assertEquals(sizes.m3uLive, m3u.kinds.getValue(Kind.LIVE).items)
        assertEquals(sizes.m3uLiveGroups, m3u.kinds.getValue(Kind.LIVE).groups)
        assertEquals(sizes.m3uMovies, m3u.kinds.getValue(Kind.MOVIE).items)
        assertEquals(sizes.m3uMovieGroups, m3u.kinds.getValue(Kind.MOVIE).groups)
        // Two shows of one name and year in one group are one series to the importer.
        assertTrue(m3u.kinds.getValue(Kind.SERIES).items in sizes.m3uSeries * 9 / 10..sizes.m3uSeries)
        assertEquals(sizes.m3uSeriesGroups, m3u.kinds.getValue(Kind.SERIES).groups)

        for (source in listOf(xt, m3u)) {
            for (kind in listOf(Kind.MOVIE, Kind.SERIES)) {
                val k = source.kinds.getValue(kind)
                assertTrue("${source.id} $kind: ${k.serviceGroups} of ${k.groups} groups name a service", k.serviceGroups * 100 / k.groups in 22..40)
                assertTrue("${source.id} $kind: ${k.shownGroups} of ${k.groups} groups are English", k.shownGroups * 100 / k.groups in 45..65)
            }
            assertTrue(source.kinds.getValue(Kind.LIVE).shownGroups * 100 / source.kinds.getValue(Kind.LIVE).groups in 40..60)
            assertTrue(source.searchLines > 0)
        }

        assertTrue(facts.storeLists.getValue(Store.FAVORITES) >= 150)
        assertEquals(50, facts.storeLists.getValue(Store.HISTORY))
        assertTrue(facts.storeLists.getValue(Store.POSITIONS) >= 80)
        assertTrue(facts.storeLists.getValue(Store.MYLIST) >= 100)
        assertTrue(facts.storeLists.getValue(Store.WATCHED) >= 300)
        assertTrue("the playlist's guide address was saved", o.store.source(BenchLibrary.M3U)!!.epgUrl.isNotEmpty())

        // The Streaming index finds services in it.
        val catalog = Catalog(o.store, o.cache, o.lib.http(), Parental(o.store))
        val report = StreamingBuilder(o.store, o.cache, catalog.cleared).build()
        assertTrue(report.merged)
        assertEquals(2, report.partsBuilt)
        assertTrue(report.titles > sizes.xtMovies / 5)
    }

    @Test fun theSameSeedWritesTheSameLibrary() {
        val a = library()
        val b = library()
        for (source in listOf(BenchLibrary.XT, BenchLibrary.M3U)) {
            assertEquals(a.cache.file(source, "search.txt").readText(), b.cache.file(source, "search.txt").readText())
            assertEquals(a.cache.file(source, "movie-groups.json").readText(), b.cache.file(source, "movie-groups.json").readText())
            assertEquals(a.cache.file(source, "movie-g-0.json").readText(), b.cache.file(source, "movie-g-0.json").readText())
        }
        assertEquals(a.lib.playlist.readText(), b.lib.playlist.readText())
        assertEquals(a.store.list(Store.FAVORITES).map { it.r }, b.store.list(Store.FAVORITES).map { it.r })
        assertEquals(a.store.list(Store.POSITIONS).map { it.r }, b.store.list(Store.POSITIONS).map { it.r })

        // A library that is there is not written again.
        val marker = File(a.lib.dir, "library.txt").lastModified()
        BenchLibrary.ensure(a.lib.dir, sizes)
        assertEquals(marker, File(a.lib.dir, "library.txt").lastModified())
    }

    @Test fun thePanelAnswersHoldTheAccountsLibrary() = runBlocking {
        val o = library()
        val store = Store(Fixtures.tempDir("scratch-store"), async = false)
        val cache = Cache(Fixtures.tempDir("scratch-cache"))
        val catalog = Catalog(store, cache, o.lib.http(), Parental(store))
        val id = BenchLibrary.SCRATCH_XT
        store.saveSource(o.lib.scratchXtream())
        assertTrue(catalog.sync(id, force = true) is Outcome.Ok)
        assertTrue(catalog.indexWhole(id, Kind.SERIES) is Outcome.Ok)
        assertTrue(catalog.indexWhole(id, Kind.MOVIE) is Outcome.Ok)
        for (kind in listOf(Kind.MOVIE, Kind.SERIES)) {
            val written = o.cache.groups(BenchLibrary.XT, kind)!!
            val synced = cache.groups(id, kind)!!
            assertEquals(written.map { it.name to it.count }, synced.map { it.name to it.count })
            for (gi in listOf(0, written.size / 2, written.size - 1)) {
                assertEquals(
                    o.cache.items(BenchLibrary.XT, kind, gi)!!.sortedBy { it.id },
                    cache.items(id, kind, gi)!!.sortedBy { it.id },
                )
            }
        }
        val live = o.lib.layout.xtLive.indices.maxByOrNull { o.lib.layout.xtLive[it].size }!!
        assertEquals(o.cache.items(BenchLibrary.XT, Kind.LIVE, live), catalog.items(id, Kind.LIVE, live).getOrNull())
    }

    @Test fun theRunnerMeasuresEveryOperation() {
        val dir = Fixtures.tempDir("bench-run")
        val out = File(dir, "results.json")
        val md = File(dir, "results.md")
        val options = BenchOptions(File(dir, "library"), out, md, label = "test", sizes = sizes, quick = true, log = {})
        val entry = BenchRunner.run(options)
        val operations = entry.getValue("operations").jsonArray.map { it.jsonObject }
        val failed = operations.filter { it["failed"] != null }.map { "${it["name"]}: ${it["failed"]}" }
        assertTrue("failed: $failed", failed.isEmpty())
        assertTrue("stopped early: ${entry["stoppedEarly"]}", entry["stoppedEarly"] == null)
        val names = operations.map { (it.getValue("name") as JsonPrimitive).content }
        for (name in listOf(
            "start.graph", "start.streaming-adopt", "home.load", "library.load", "live.groups", "live.group.first", "live.group.largest",
            "live.favorites", "movies.groups", "movies.open.continue", "movies.open.first", "movies.open.largest", "movies.sort",
            "movies.playlist.all", "movies.playlist.all.sort", "series.groups", "series.open.continue", "series.open.largest", "series.sort",
            "series.playlist.all", "search.3", "search.6", "search.words", "search.typing", "search.next", "refs.find20", "detail.movie", "detail.series",
            "detail.series.playlist", "streaming.wall", "streaming.service", "streaming.service.first", "streaming.grid.first", "streaming.grid.scroll",
            "streaming.resolve", "streaming.build.nochange", "streaming.build.resync", "streaming.build.category", "streaming.build.scratch",
            "guide.ingest", "guide.open", "guide.window",
            "live.nownext", "m3u.parse", "m3u.sync", "m3u.resync", "xtream.sync.first", "xtream.index.series", "xtream.index.movies",
            "xtream.group.live", "xtream.resync", "xtream.index.live", "xtream.resync.changed", "xtream.index.resumed",
        )) {
            assertTrue("no operation $name", name in names)
        }
        for (op in operations) {
            assertTrue("${op["name"]} has no run", (op.getValue("runs") as JsonPrimitive).content.toInt() > 0)
            assertTrue("${op["name"]} has no result", (op.getValue("result") as JsonPrimitive).content.isNotEmpty())
        }

        // A second run of another label is added beside the first; the same label replaces its entry.
        BenchRunner.run(BenchOptions(File(dir, "library"), out, md, label = "again", sizes = sizes, only = listOf("home"), quick = true, log = {}))
        BenchRunner.run(BenchOptions(File(dir, "library"), out, md, label = "again", sizes = sizes, only = listOf("home"), quick = true, log = {}))
        val root = kotlinx.serialization.json.Json.parseToJsonElement(out.readText()).jsonObject
        assertEquals(listOf("test", "again"), root.getValue("runs").jsonArray.map { (it.jsonObject.getValue("label") as JsonPrimitive).content })
        val table = md.readText()
        assertTrue(table.contains("| `home.load` |"))
        assertTrue(table.contains("| `xtream.resync` |"))
    }
}
