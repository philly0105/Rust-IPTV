package com.philly.tsrustiptv.core

import com.philly.tsrustiptv.core.ProviderFakes.code
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.delay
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
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * Port of roku/tests/providers-worker.test.brs: the providers as the Catalog drives them (sync,
 * on-demand groups, stream addresses, details cached by the worker, account, guide listing) and
 * the background index of XtreamIndexer. Where the Roku test searched, this reads the search index
 * the cache keeps (`findByIds`): matching is the home area's.
 */
class ProvidersWorkerTest {
    @Before fun freshStart() {
        XtreamProvider.retryDelayMs = 0
        StalkerProvider.forgetSessions()
    }

    private class Worker {
        val app = TestApp()
        val portal = FakePortal(app.http).also { it.anyEndpoint = true }
        val panel = FakePanel(app.http, worker = true)
        var now = 1_000_000L
        val indexer = XtreamIndexer(app.catalog, app.store, app.cache, clock = { now })

        init {
            app.store.saveSource(Source(id = "wx", type = "xtream", name = "Panel", server = "http://panel.example:8080", username = "demo", password = "secret"))
            app.store.saveSource(Source(id = "ws", type = "stalker", name = "Portal", portal = "http://portal.example/stalker_portal/c/", mac = "00:1A:79:AB:CD:EF"))
        }

        fun indexed(kind: String, id: String): Int = app.cache.findByIds("wx", kind, listOf(id)).size
    }

    @Test fun xtreamThroughTheCatalog() = runBlocking {
        val w = Worker()
        val cat = w.app.catalog
        val synced = cat.sync("wx", force = true).getOrNull()!!
        // On demand: the sync fetches category lists only, so the counts aren't known yet.
        assertEquals(-1, synced.live)
        assertEquals(-1, w.app.store.source("wx")!!.counts.movie)
        assertEquals(0, w.panel.callsTo("get_live_streams"))
        assertTrue(w.app.store.source("wx")!!.lastSync > 0)
        assertEquals("News", cat.groups("wx", Kind.LIVE).getOrNull()!![0].name)
        val ch = cat.channels("wx", 0).getOrNull()!![0]
        assertEquals("101", ch.id)
        assertEquals("the group is fetched on demand", 1, w.panel.callsTo("get_live_streams"))
        assertEquals(2, w.app.cache.groups("wx", Kind.LIVE)!![0].count)
        cat.channels("wx", 0)
        assertEquals("a fetched group is cached", 1, w.panel.callsTo("get_live_streams"))
        assertEquals("a fetched group is in the search index", 1, w.indexed(Kind.LIVE, "101"))

        var calls = w.app.http.calls.size
        val address = cat.streamUrl("wx", Kind.LIVE, ch).getOrNull()!!
        assertEquals("http://panel.example:8080/live/demo/secret/101.ts", address.url)
        assertEquals("a stream address needs no request", calls, w.app.http.calls.size)

        assertEquals("Jane Doe", cat.movieInfo("wx", "301").getOrNull()!!.director)
        assertNotNull("details are cached by the worker", w.app.cache.readMovieInfo("wx", "301"))
        assertEquals("Morning News", cat.shortEpg("wx", ch).getOrNull()!![0].title)
        assertEquals(2, cat.account("wx").getOrNull()!!.maxConnections)

        // The background index loads visible series before the remaining live groups.
        val idx = w.indexer
        idx.plan()
        val order = idx.order(listOf(Group("a", "Netflix"), Group("b", "DE - Series"), Group("c", "English Series")), Kind.SERIES)
        assertEquals("main English series first, the foreign group skipped", listOf(2, 0), order)
        assertEquals("wx", idx.current?.sourceId)
        assertEquals("series come first", Kind.SERIES, idx.current?.kind)
        for (i in 0..10) {
            if (!idx.active) break
            idx.step()
        }
        assertFalse("the background index finished", idx.active)
        assertEquals(true, w.app.cache.meta("wx")!!.liveIndexed)
        assertEquals("english", w.app.cache.meta("wx")!!.seriesIndexed)
        // Groups are fetched one by one, so a channel listed in two groups counts in both.
        assertEquals(5, w.app.store.source("wx")!!.counts.live)
        assertEquals(5, w.app.cache.meta("wx")!!.counts.live)
        assertEquals("indexed channels can be found", 1, w.indexed(Kind.LIVE, "201"))
        assertTrue("series are indexed without browsing", w.panel.callsTo("get_series") > 0)
        assertEquals("an unopened series can be found", "401", w.app.cache.findByIds("wx", Kind.SERIES, listOf("401")).single().item.id)
        assertTrue(idx.revision.value >= 2)
        idx.plan()
        assertFalse("a finished index stays idle", idx.active)

        // A re-sync keeps the fetched groups and their search lines.
        calls = w.panel.callsTo("get_live_streams")
        assertEquals(5, cat.sync("wx", force = true).getOrNull()!!.live)
        assertEquals(calls, w.panel.callsTo("get_live_streams"))
        assertEquals(1, w.indexed(Kind.LIVE, "101"))
        assertEquals(1, w.indexed(Kind.SERIES, "401"))
        // The new catalog's groups are all there, so the next pass only records that.
        idx.plan()
        calls = w.app.http.calls.size
        for (i in 0..5) idx.step()
        assertFalse(idx.active)
        assertEquals(calls, w.app.http.calls.size)
        assertEquals(true, w.app.cache.meta("wx")!!.liveIndexed)
    }

    @Test fun stalkerThroughTheCatalog() = runBlocking {
        val w = Worker()
        val cat = w.app.catalog
        assertTrue(cat.sync("ws", force = true).isOk)
        assertEquals(3, w.app.store.source("ws")!!.counts.series)
        val mv = cat.movies("ws", 0).getOrNull()!![0]
        assertEquals("900", mv.id)
        assertFalse("a portal's stream address is a request", StalkerProvider.streamUrlIsLocal)
        assertEquals("http://portal.example/stalker_portal/media/play.mp4", cat.streamUrl("ws", Kind.MOVIE, mv).getOrNull()!!.url)
        assertEquals(2, cat.seriesInfo("ws", "700").getOrNull()!!.seasons.size)
        assertEquals("Michael Mann", cat.movieInfo("ws", "900").getOrNull()!!.director)
        assertEquals("Active", cat.account("ws").getOrNull()!!.status)
        w.indexer.plan()
        assertFalse("only on-demand catalogs are indexed", w.indexer.active)
    }

    @Test fun indexerWaitsOutNetworkTroubleAndSkipsAfterThreeFailures() = runBlocking {
        val w = Worker()
        val idx = w.indexer
        assertTrue(w.app.catalog.sync("wx", force = true).isOk)
        // The category passes (wholeListPass covers the whole lists).
        w.app.cache.updateMeta("wx") { it.copy(wholeIndexed = listOf(Kind.SERIES, Kind.MOVIE)) }
        idx.plan()
        w.panel.fail["get_series"] = 0
        idx.step()
        val asked = w.panel.callsTo("get_series")
        assertTrue(asked > 0)
        idx.step()
        assertEquals("nothing is asked during the wait", asked, w.panel.callsTo("get_series"))
        // Two series groups, three tries each, then the pass ends without marking the index done.
        for (i in 0..7) {
            w.now += 31_000
            idx.step()
        }
        assertFalse(idx.active)
        assertNull(w.app.cache.meta("wx")!!.seriesIndexed)

        // A refused account stops the index at once.
        w.panel.reset()
        w.panel.fail["get_series"] = 401
        idx.plan()
        idx.step()
        assertFalse(idx.active)
        assertEquals(ErrorCode.AUTH, code(w.app.catalog.series("wx", 0)))
    }

    @Test fun indexerRunsOnItsOwn() = runBlocking(Dispatchers.Default) {
        val w = Worker()
        assertTrue(w.app.catalog.sync("wx", force = true).isOk)
        val idx = XtreamIndexer(w.app.catalog, w.app.store, w.app.cache, idleFor = { Long.MAX_VALUE }, tickMs = 5)
        val job = launch { idx.run() }
        withTimeout(10_000) {
            while (w.app.cache.meta("wx")?.liveIndexed != true) delay(10)
        }
        job.cancelAndJoin()
        assertEquals("english", w.app.cache.meta("wx")!!.seriesIndexed)
        assertEquals(5, w.app.store.source("wx")!!.counts.live)

        // Turning the Categories setting to all languages starts the series over.
        w.app.store.setSetting("groupLanguage", "all")
        idx.plan()
        assertEquals(Kind.SERIES, idx.current?.kind)
    }

    /**
     * The whole-list pass, with the account's real Netflix categories (fixtures/xtream/netflix):
     * one request per kind fills every category not fetched yet, so Search, browsing and Recently
     * added see titles nobody opened. A category already fetched is left as it is.
     */
    @Test fun wholeListPass() = runBlocking {
        val w = Worker()
        val cat = w.app.catalog
        w.panel.bodies["get_series_categories"] = Fixtures.text("xtream/netflix/series-categories.json")
        w.panel.bodies["get_vod_categories"] = Fixtures.text("xtream/netflix/movie-categories.json")
        // Rows past the spill threshold, so the sorting goes through the spill files more than once.
        val filler = (1..40000).joinToString(",") { """{"series_id":${100000 + it},"name":"EN - Filler Show $it","category_id":"156"}""" }
        w.panel.bodies["get_series"] = """[
            {"series_id":1,"name":"NF - Stranger Things (2016) (US)","category_id":"138","last_modified":"1765000000"},
            {"series_id":2,"name":"4K-NF - Stranger Things (2016) (US)","category_id":"427"},
            {"series_id":3,"name":"EN - Stranger Things (2016) (US)","category_id":"156"},
            {"series_id":4,"name":"NF - Squid Game (2021) (KR)","category_id":"386","category_ids":["386","138"]},
            {"series_id":4,"name":"NF - Squid Game (2021) (KR)","category_id":"386"},
            {"series_id":5,"name":"NF - Lost Somewhere","category_id":"99999"},
            {"series_id":6,"name":"NF - Kept Out","category_id":"213"},
            $filler]"""
        w.panel.bodies["get_vod_streams"] = """[
            {"stream_id":10,"name":"NF - One Last Adventure: The Making of Stranger Things 5 (2026)","category_id":"1661","added":"1765000000","container_extension":"mkv"},
            {"stream_id":11,"name":"NF - Squid Game in Conversation (2025)","category_id":"1661"}]"""
        assertTrue(cat.sync("wx", force = true).isOk)
        val seriesGroups = w.app.cache.groups("wx", Kind.SERIES)!!
        val kids = seriesGroups.indexOfFirst { it.id == "213" }
        // NETFLIX KIDS was opened before: the pass leaves it alone.
        assertTrue(w.app.cache.writeLazyItems("wx", Kind.SERIES, kids, listOf(Series(id = "77", name = "NF - Opened Before", groupId = "213"))))

        val idx = w.indexer
        idx.plan()
        assertEquals(Kind.SERIES, idx.current?.kind)
        assertTrue("the whole series list comes first", idx.current!!.whole)
        idx.step()
        val asked = w.panel.calls.filter { ProviderFakes.queryParam(it.url, "action") == "get_series" }
        assertEquals("one request", 1, asked.size)
        assertEquals("for the whole list", "", ProviderFakes.queryParam(asked[0].url, "category_id"))
        assertEquals(listOf(Kind.SERIES), w.app.cache.meta("wx")!!.wholeIndexed)
        assertTrue("the next pass is the movies' whole list", idx.current!!.whole && idx.current!!.kind == Kind.MOVIE)
        assertTrue(idx.revision.value >= 1)

        val st = cat.search("stranger things", 30).getOrNull()!!
        val nf = st.single { it.ref == "wx|series|1" }
        assertEquals("NF - Stranger Things (2016) (US)", nf.name)
        assertEquals("NETFLIX  SERIES", nf.group)
        assertTrue("the 4K Netflix version", st.any { it.ref == "wx|series|2" && it.group.startsWith("NETFLIX SERIES") })
        assertTrue(st.any { it.ref == "wx|series|3" })
        assertEquals("listed in two categories, found once", 1, cat.search("squid game", 30).getOrNull()!!.count { it.ref == "wx|series|4" })
        assertEquals("a category fetched before is kept", listOf("77"), w.app.cache.items("wx", Kind.SERIES, kids)!!.map { it.id })
        assertTrue(cat.search("kept out", 30).getOrNull()!!.none { it.ref == "wx|series|6" })
        assertTrue(cat.search("lost somewhere", 30).getOrNull()!!.isEmpty())
        assertEquals(40000, w.app.cache.items("wx", Kind.SERIES, seriesGroups.indexOfFirst { it.id == "156" })!!.size - 1)
        val empty = seriesGroups.indexOfFirst { it.id == "2072" }
        assertFalse("a category the list has nothing for stays unfetched", w.app.cache.hasItems("wx", Kind.SERIES, empty))
        assertFalse(w.app.cache.file("wx", "xt-spill").exists())
        assertFalse(w.app.cache.file("wx", "xt-list.tmp").exists())

        idx.step()
        assertEquals(listOf(Kind.SERIES, Kind.MOVIE), w.app.cache.meta("wx")!!.wholeIndexed)
        assertTrue("then the category passes", idx.current?.whole == false)
        val movie = cat.search("stranger things", 30).getOrNull()!!.single { it.kind == Kind.MOVIE }
        assertEquals("NETFLIX DOCU-MOVIES", movie.group)
        assertEquals("mkv", (movie.item as Movie).ext)
        assertEquals("Recently added sees it", "10", cat.recent("wx").getOrNull()!!.movie.first().item.id)
        // Browsing: the Netflix category is listed and opens from the cache.
        val docu = cat.groups("wx", Kind.MOVIE).getOrNull()!!.single { it.name == "NETFLIX DOCU-MOVIES" }
        val calls = w.app.http.calls.size
        assertEquals(listOf("10", "11"), cat.movies("wx", docu.index).getOrNull()!!.map { it.id })
        assertEquals("no request", calls, w.app.http.calls.size)

        // A re-sync keeps the categories and the record of the pass.
        assertTrue(cat.sync("wx", force = true).isOk)
        assertEquals(listOf(Kind.SERIES, Kind.MOVIE), w.app.cache.meta("wx")!!.wholeIndexed)
        assertTrue(cat.search("stranger things", 30).getOrNull()!!.any { it.ref == "wx|series|1" })
        idx.plan()
        assertTrue(idx.current?.whole == false)

        // The relay searches its own source: no whole lists for it.
        w.app.cache.updateMeta("wx") { it.copy(wholeIndexed = null) }
        w.app.relay = RelaySettings("http://10.0.0.5:8090", "k", "wx")
        idx.plan()
        assertTrue(idx.current?.whole == false)
    }

    /** The whole list gives way: to a browsing request at once, to playback through the indexer. */
    @Test fun aWholeListGivesWay() = runBlocking(Dispatchers.Default) {
        val w = Worker()
        assertTrue(w.app.catalog.sync("wx", force = true).isOk)
        val started = CountDownLatch(1)
        w.app.http.on("action=get_vod_streams") {
            started.countDown()
            Thread.sleep(30000)
            HttpResult(200, "[]", null)
        }
        val whole = async { w.app.catalog.indexWhole("wx", Kind.MOVIE) }
        assertTrue(started.await(5, TimeUnit.SECONDS))
        assertEquals("Jane Doe", w.app.catalog.movieInfo("wx", "301").getOrNull()!!.director)
        assertEquals(ErrorCode.CANCELLED, code(whole.await()))

        var idle = Long.MAX_VALUE
        var now = 1_000_000L
        val idx = XtreamIndexer(w.app.catalog, w.app.store, w.app.cache, idleFor = { idle }, clock = { now }, tickMs = 5)
        idx.plan()
        idx.step() // the series list: the panel answers at once
        assertEquals(Kind.MOVIE, idx.current?.kind)
        val again = CountDownLatch(1)
        w.app.http.on("action=get_vod_streams") {
            again.countDown()
            Thread.sleep(30000)
            HttpResult(200, "[]", null)
        }
        val step = launch { idx.step() }
        assertTrue(again.await(5, TimeUnit.SECONDS))
        idle = 0 // a stream starts
        withTimeout(5000) { step.join() }
        assertEquals("not done", listOf(Kind.SERIES), w.app.cache.meta("wx")!!.wholeIndexed)
        assertEquals("tried again later", Kind.MOVIE, idx.current?.kind)
        assertEquals(0, idx.current!!.fails)
        assertTrue(idx.current!!.waitUntil > now)
    }
}
