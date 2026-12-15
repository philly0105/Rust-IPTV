package com.philly.tsrustiptv.core

import com.philly.tsrustiptv.core.ProviderFakes.code
import kotlinx.coroutines.Dispatchers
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
}
