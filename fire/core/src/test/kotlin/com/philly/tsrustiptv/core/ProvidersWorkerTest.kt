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
import java.util.concurrent.atomic.AtomicInteger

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
        assertTrue("the whole lists come first, live ahead of series", idx.current!!.whole && idx.current!!.kind == Kind.LIVE)
        for (i in 0..15) {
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
        w.app.cache.updateMeta("wx") { it.copy(wholeIndexed = listOf(Kind.LIVE, Kind.SERIES, Kind.MOVIE)) }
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
     * added see titles nobody opened. A category already fetched is brought up to the list.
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
        // NETFLIX KIDS was opened before, and the panel has another title there by now.
        assertTrue(w.app.cache.writeLazyItems("wx", Kind.SERIES, kids, listOf(Series(id = "77", name = "NF - Opened Before", groupId = "213"))))

        val idx = w.indexer
        idx.plan()
        assertTrue("the whole live list comes first", idx.current!!.whole && idx.current!!.kind == Kind.LIVE)
        idx.step()
        val live = w.panel.calls.filter { ProviderFakes.queryParam(it.url, "action") == "get_live_streams" }
        assertEquals("one request for every live channel", listOf(""), live.map { ProviderFakes.queryParam(it.url, "category_id") })
        assertEquals(listOf(Kind.LIVE), w.app.cache.meta("wx")!!.wholeIndexed)
        assertEquals(Kind.SERIES, idx.current?.kind)
        assertTrue("then the whole series list", idx.current!!.whole)
        idx.step()
        val asked = w.panel.calls.filter { ProviderFakes.queryParam(it.url, "action") == "get_series" }
        assertEquals("one request", 1, asked.size)
        assertEquals("for the whole list", "", ProviderFakes.queryParam(asked[0].url, "category_id"))
        assertEquals(listOf(Kind.LIVE, Kind.SERIES), w.app.cache.meta("wx")!!.wholeIndexed)
        assertTrue("the next pass is the movies' whole list", idx.current!!.whole && idx.current!!.kind == Kind.MOVIE)
        assertTrue(idx.revision.value >= 1)

        val st = cat.search("stranger things", 30).getOrNull()!!
        val nf = st.single { it.ref == "wx|series|1" }
        assertEquals("NF - Stranger Things (2016) (US)", nf.name)
        assertEquals("NETFLIX  SERIES", nf.group)
        assertTrue("the 4K Netflix version", st.any { it.ref == "wx|series|2" && it.group.startsWith("NETFLIX SERIES") })
        assertTrue(st.any { it.ref == "wx|series|3" })
        assertEquals("listed in two categories, found once", 1, cat.search("squid game", 30).getOrNull()!!.count { it.ref == "wx|series|4" })
        assertEquals("a category fetched before follows the list", listOf("6"), w.app.cache.items("wx", Kind.SERIES, kids)!!.map { it.id })
        assertTrue(cat.search("kept out", 30).getOrNull()!!.any { it.ref == "wx|series|6" })
        assertTrue("and what it lost is out of the index", cat.search("opened before", 30).getOrNull()!!.isEmpty())
        assertTrue(cat.search("lost somewhere", 30).getOrNull()!!.isEmpty())
        assertEquals(40000, w.app.cache.items("wx", Kind.SERIES, seriesGroups.indexOfFirst { it.id == "156" })!!.size - 1)
        val empty = seriesGroups.indexOfFirst { it.id == "2072" }
        assertFalse("a category the list has nothing for stays unfetched", w.app.cache.hasItems("wx", Kind.SERIES, empty))
        assertFalse(w.app.cache.file("wx", "xt-spill-series").exists())
        assertFalse(w.app.cache.file("wx", "xt-whole-series.json").exists())
        assertFalse(w.app.cache.file("wx", "xt-whole-series.tmp").exists())

        idx.step()
        assertEquals(listOf(Kind.LIVE, Kind.SERIES, Kind.MOVIE), w.app.cache.meta("wx")!!.wholeIndexed)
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
        assertEquals(listOf(Kind.LIVE, Kind.SERIES, Kind.MOVIE), w.app.cache.meta("wx")!!.wholeIndexed)
        assertTrue(cat.search("stranger things", 30).getOrNull()!!.any { it.ref == "wx|series|1" })
        idx.plan()
        assertTrue(idx.current?.whole == false)

        // The relay searches its own source: no whole lists for it.
        w.app.cache.updateMeta("wx") { it.copy(wholeIndexed = null) }
        w.app.relay = RelaySettings("http://10.0.0.5:8090", "k", "wx")
        idx.plan()
        assertTrue(idx.current?.whole == false)
    }

    /** A panel that refuses the live list in one piece, and only that: the other lists still come, and live by category. */
    @Test fun aRefusedListIsNotARefusedAccount() = runBlocking {
        for (status in listOf(401, 403)) {
            val w = Worker()
            assertTrue(w.app.catalog.sync("wx", force = true).isOk)
            w.app.http.on("action=get_live_streams") { call ->
                when (val category = ProviderFakes.queryParam(call.url, "category_id")) {
                    "" -> HttpResult(status, "", httpErrorFor(status))
                    "3" -> HttpResult(200, "[]", null)
                    else -> HttpResult(200, Fixtures.text("xtream/live-streams-$category.json"), null)
                }
            }
            val idx = w.indexer
            idx.plan()
            var steps = 0
            while (idx.active && steps++ < 30) {
                idx.step()
                w.now += 31_000
            }
            assertFalse(idx.active)
            assertEquals(listOf(Kind.SERIES, Kind.MOVIE), w.app.cache.meta("wx")!!.wholeIndexed)
            assertEquals(1, w.indexed(Kind.MOVIE, "301"))
            assertEquals(1, w.indexed(Kind.LIVE, "101"))
            val live = w.app.http.calls.filter { it.url.contains("action=get_live_streams") }.map { ProviderFakes.queryParam(it.url, "category_id") }
            assertEquals("the list is asked for once, then each category", listOf("", "1", "2", "3"), live)
        }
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
        idx.step() // the live list: the panel answers at once
        idx.step() // the series list too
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
        assertEquals("not done", listOf(Kind.LIVE, Kind.SERIES), w.app.cache.meta("wx")!!.wholeIndexed)
        assertEquals("tried again later", Kind.MOVIE, idx.current?.kind)
        assertEquals(0, idx.current!!.fails)
        assertTrue(idx.current!!.waitUntil > now)
    }

    /**
     * A per-category panel for the relay plan: a list request with a category_id answers one
     * invented title of that category, so each fetch fills exactly the category it asked for.
     * Counts the requests, the most running at once and the requests an abort interrupted.
     */
    private class CategoryLists(http: FakeHttp) {
        val asked: MutableList<Pair<String, String>> = java.util.Collections.synchronizedList(ArrayList())
        val running = AtomicInteger()
        val most = AtomicInteger()
        val aborted = AtomicInteger()

        /** Category ids that answer 404, which the provider does not retry. */
        val missing: MutableSet<String> = java.util.concurrent.ConcurrentHashMap.newKeySet()

        /** A category id whose request hangs until it is aborted; `blocked` opens when it starts. */
        @Volatile var block: String? = null
        @Volatile var blocked: CountDownLatch? = null
        private val ids = AtomicInteger()

        init {
            http.on("category_id=") { call ->
                val action = ProviderFakes.queryParam(call.url, "action")
                val cat = ProviderFakes.queryParam(call.url, "category_id")
                asked.add(action to cat)
                most.accumulateAndGet(running.incrementAndGet(), ::maxOf)
                try {
                    if (cat == block) {
                        blocked?.countDown()
                        try {
                            Thread.sleep(30000)
                        } catch (e: InterruptedException) {
                            aborted.incrementAndGet()
                            throw e
                        }
                    }
                    if (cat in missing) return@on HttpResult(404, "", httpErrorFor(404))
                    val n = ids.incrementAndGet()
                    val row = if (action == "get_series") {
                        """{"series_id":$n,"name":"Invented Show $n","category_id":"$cat"}"""
                    } else {
                        """{"stream_id":$n,"name":"Invented Film $n","category_id":"$cat","container_extension":"mp4"}"""
                    }
                    HttpResult(200, "[$row]", null)
                } finally {
                    running.decrementAndGet()
                }
            }
        }

        fun seriesCalls(): Int = asked.count { it.first == "get_series" }
    }

    /** The relay source "wx" with the account's real category lists, synced, its series pass done. */
    private suspend fun relayWorker(seriesDone: Boolean = true): Pair<Worker, CategoryLists> {
        val w = Worker()
        w.panel.bodies["get_vod_categories"] = Fixtures.text("xtream/netflix/movie-categories.json")
        w.panel.bodies["get_series_categories"] = Fixtures.text("xtream/netflix/series-categories.json")
        val lists = CategoryLists(w.app.http)
        w.app.relay = RelaySettings("http://10.0.0.5:8090", "k", "wx")
        assertTrue(w.app.catalog.sync("wx", force = true).isOk)
        assertTrue(w.app.catalog.relaySearches("wx"))
        if (seriesDone) w.app.cache.updateMeta("wx") { it.copy(seriesIndexed = "english") }
        return w to lists
    }

    private fun groupAt(w: Worker, entry: Pair<String, Int>): Group = w.app.cache.groups("wx", entry.first)!![entry.second]

    private fun requestOf(w: Worker, entry: Pair<String, Int>): Pair<String, String> =
        (if (entry.first == Kind.MOVIE) "get_vod_streams" else "get_series") to groupAt(w, entry).id

    /**
     * The relay source's service categories, with the account's real category lists: only the
     * matched categories Streaming shows, movies in list order, then the service series the
     * series pass's English rule left out. No look-alike, no category of another language.
     */
    @Test fun theRelayPlanAsksOnlyForMatchedShownCategories() = runBlocking {
        val (w, _) = relayWorker()
        val idx = w.indexer
        idx.plan()
        assertTrue("after the series pass", idx.current!!.matched)
        assertEquals(Kind.MOVIE, idx.current!!.kind)
        val order = idx.matchedOrder("wx")
        assertTrue(order.size in 1..MATCHED_MAX)
        assertEquals("each category once", order.size, order.toSet().size)
        val movies = order.takeWhile { it.first == Kind.MOVIE }
        assertEquals("movies first, then series", order.size - movies.size, order.count { it.first == Kind.SERIES })
        assertEquals("in list order", movies.map { it.second }.sorted(), movies.map { it.second })

        val movieNames = movies.map { groupAt(w, it).name }
        val movieRaw = movies.map { groupAt(w, it).raw ?: groupAt(w, it).name }
        for (name in listOf("NETFLIX MOVIES", "DISNEY+ MOVIES", "APPLE+ MOVIES", "VIAPLAY MOVIES", "DISCOVERY+ MOVIES")) {
            assertTrue(name, name in movieNames)
        }
        assertTrue("the 4K category, found by its provider name", "NETFLIX MOVIES ⁴ᴷ ³⁸⁴⁰ᴾ ᴰᵒˡᵇʸ ⱽᶦˢᶦᵒⁿ" in movieRaw)
        for (name in listOf("PARAMOUNT PICTURES", "DE - NETFLIX PRODUKTION", "FR - NETFLIX FILMS", "GR - HBO MAX", "JP - NETFLIX")) {
            assertFalse(name, name in movieNames)
        }
        for (entry in order) {
            val g = groupAt(w, entry)
            val match = ServiceDetect.category(g.raw, g.name, g.is4k, entry.first)
            assertNotNull("${g.name} feeds a service", match)
            assertTrue("${g.name} is shown in English", StreamingGroups.shown(match!!.lang, "english"))
        }
        val series = order.drop(movies.size).map { groupAt(w, it).name }
        assertTrue("the series pass hid it, Streaming shows it", "VIAPLAY SERIES" in series)
        assertTrue("only what the series pass left out", series.none { isEnglishGroup(it) })
        println("relay plan, english: ${movies.size} movie and ${series.size} series categories")

        // Every language: the list is longer than the budget and is cut to it.
        w.app.store.setSetting("groupLanguage", "all")
        idx.plan()
        val all = idx.matchedOrder("wx")
        assertEquals(MATCHED_MAX, all.size)
        assertTrue("every series category was in the series pass", all.all { it.first == Kind.MOVIE })
        assertEquals(all.map { it.second }.sorted(), all.map { it.second })
    }

    /**
     * The request budget: one request per matched category, one at a time, then the pass is
     * recorded and not repeated, not even after a re-sync. A non-relay source never gets it.
     */
    @Test fun theRelayPlanFetchesEachCategoryOnceOneAtATime() = runBlocking(Dispatchers.Default) {
        val (w, lists) = relayWorker(seriesDone = false)
        val idx = w.indexer
        // The relay source's plans in order: no whole lists, series, service categories, live.
        idx.plan()
        assertFalse(idx.current!!.whole)
        assertFalse(idx.current!!.matched)
        assertEquals(Kind.SERIES, idx.current!!.kind)
        assertTrue(idx.willFill("wx"))
        w.app.cache.updateMeta("wx") { it.copy(seriesIndexed = "english") }
        idx.plan()
        assertTrue(idx.current!!.matched)
        assertEquals(5000L, idx.current!!.idleMs)
        assertTrue(idx.willFill("wx"))
        val order = idx.matchedOrder("wx")
        // One category was opened by hand before: it is skipped, and it still counts in the budget.
        val opened = order[1]
        assertTrue(w.app.catalog.items("wx", opened.first, opened.second).isOk)
        lists.asked.clear()
        w.app.http.calls.clear()

        var steps = 0
        while (idx.current?.matched == true && steps < 200) {
            idx.step()
            steps++
        }
        assertEquals("then live", Kind.LIVE, idx.current?.kind)
        assertEquals("english", w.app.cache.meta("wx")!!.matchedIndexed)
        assertFalse(idx.willFill("wx"))
        val expected = order.filter { it != opened }.map { requestOf(w, it) }
        assertEquals("one request per category, in order", expected, lists.asked.toList())
        assertEquals("nothing else was asked", expected.size, w.app.http.calls.size)
        assertEquals("one at a time", 1, lists.most.get())
        assertTrue(lists.seriesCalls() >= 1)
        for (entry in order) assertTrue(w.app.cache.hasItems("wx", entry.first, entry.second))
        assertTrue("a waiting search hears of it", idx.revision.value >= 2)

        // A re-sync keeps the categories and the record: the pass is not repeated.
        assertTrue(w.app.catalog.sync("wx", force = true).isOk)
        assertEquals("english", w.app.cache.meta("wx")!!.matchedIndexed)
        // It found the categories as they were, so the series record stands as well: neither
        // that pass nor the service categories run again, and live is next as it was.
        assertEquals("english", w.app.cache.meta("wx")!!.seriesIndexed)
        idx.plan()
        assertEquals(Kind.LIVE, idx.current?.kind)
        assertFalse(idx.current!!.matched)
        for (entry in order) assertTrue(w.app.cache.hasItems("wx", entry.first, entry.second))

        // Every language is another round, inside the same budget: only the new categories.
        lists.asked.clear()
        w.app.store.setSetting("groupLanguage", "all")
        w.app.cache.updateMeta("wx") { it.copy(seriesIndexed = "all") }
        idx.plan()
        assertTrue(idx.current!!.matched)
        assertTrue(idx.willFill("wx"))
        steps = 0
        while (idx.current?.matched == true && steps < 200) {
            idx.step()
            steps++
        }
        assertEquals("all", w.app.cache.meta("wx")!!.matchedIndexed)
        assertTrue(lists.asked.size in 1..MATCHED_MAX)
        assertTrue("the English round's categories are not asked again", lists.asked.none { it in expected })
        assertEquals(1, lists.most.get())

        // Without the relay the source gets its whole lists, never this plan.
        w.app.relay = null
        w.app.cache.updateMeta("wx") { it.copy(wholeIndexed = listOf(Kind.LIVE, Kind.SERIES, Kind.MOVIE), matchedIndexed = null, liveIndexed = null) }
        idx.plan()
        assertEquals(Kind.LIVE, idx.current?.kind)
        assertFalse(idx.current!!.matched)
        assertFalse(idx.willFill("wx"))
    }

    /** A category that keeps failing is asked three times, then skipped; the pass is not recorded. */
    @Test fun theRelayPlanSkipsACategoryAfterThreeFailures() = runBlocking {
        val (w, lists) = relayWorker()
        val idx = w.indexer
        idx.plan()
        val order = idx.matchedOrder("wx")
        val bad = groupAt(w, order[0]).id
        lists.missing.add(bad)
        var steps = 0
        while (idx.current?.matched == true && steps < 300) {
            idx.step()
            w.now += 31_000
            steps++
        }
        assertEquals("three tries, no more", 3, lists.asked.count { it.second == bad })
        assertEquals("the others once each", order.size - 1, lists.asked.count { it.second != bad })
        assertNull("not recorded: a later round tries it again", w.app.cache.meta("wx")!!.matchedIndexed)
        assertFalse("no more rounds until the next sync", idx.willFill("wx"))
        assertEquals("the source moves on to its live pass", "wx", idx.current?.sourceId)
        assertEquals(Kind.LIVE, idx.current?.kind)

        // A refused account stops it at once, and willFill says so.
        w.app.http.on("category_id=") { HttpResult(401, "", httpErrorFor(401)) }
        idx.plan()
        assertEquals(Kind.LIVE, idx.current!!.kind)
        idx.step()
        assertNull(idx.current)
        assertFalse(idx.willFill("wx"))
    }

    /**
     * A fetch of the relay plan gives way: to a browsing request at once, to playback when the
     * indexer sees the app is no longer idle. The request is aborted, and the category is asked
     * again after 5 s idle without counting as a failure.
     */
    @Test fun theRelayPlanGivesWay() = runBlocking(Dispatchers.Default) {
        val (w, lists) = relayWorker()
        var idle = Long.MAX_VALUE
        var now = 1_000_000L
        val idx = XtreamIndexer(w.app.catalog, w.app.store, w.app.cache, idleFor = { idle }, clock = { now }, tickMs = 5)
        idx.plan()
        val first = idx.matchedOrder("wx")[0]
        val firstId = groupAt(w, first).id

        // A browsing request arrives while the fetch runs.
        lists.block = firstId
        lists.blocked = CountDownLatch(1)
        val step = launch { idx.step() }
        assertTrue(lists.blocked!!.await(5, TimeUnit.SECONDS))
        assertEquals("Jane Doe", withTimeout(5000) { w.app.catalog.movieInfo("wx", "301") }.getOrNull()!!.director)
        withTimeout(5000) { step.join() }
        assertEquals(1, lists.aborted.get())
        assertFalse(w.app.cache.hasItems("wx", first.first, first.second))
        assertEquals("the same category again", 0, idx.current!!.next)
        assertEquals("not a failure", 0, idx.current!!.fails)
        assertEquals(now + 5000, idx.current!!.waitUntil)

        // A stream starts while the fetch runs.
        now += 5001
        lists.blocked = CountDownLatch(1)
        val again = launch { idx.step() }
        assertTrue(lists.blocked!!.await(5, TimeUnit.SECONDS))
        idle = 0
        withTimeout(5000) { again.join() }
        assertEquals(2, lists.aborted.get())
        assertFalse(w.app.cache.hasItems("wx", first.first, first.second))
        assertEquals(0, idx.current!!.next)
        assertEquals(0, idx.current!!.fails)

        // A second give-way in a row waits 30 s, not 5 (aFetchThatKeepsGivingWayBacksOff).
        assertEquals(now + 30_000, idx.current!!.waitUntil)

        // Idle again: the same category comes in.
        lists.block = null
        idle = Long.MAX_VALUE
        now += 30_001
        idx.step()
        assertTrue(w.app.cache.hasItems("wx", first.first, first.second))
        assertEquals(3, lists.asked.count { it.second == firstId })
        assertEquals("one at a time throughout", 1, lists.most.get())
        assertNull(w.app.cache.meta("wx")!!.matchedIndexed)
    }

    /**
     * The relay plan through `run`, as the app drives it: nothing is asked before 5 s idle, and
     * the pass ends with every category in.
     */
    @Test fun theRelayPlanWaitsForTheAppToBeIdle() = runBlocking(Dispatchers.Default) {
        val (w, lists) = relayWorker()
        w.app.cache.updateMeta("wx") { it.copy(liveIndexed = true) }
        val idle = java.util.concurrent.atomic.AtomicLong(0)
        val idx = XtreamIndexer(w.app.catalog, w.app.store, w.app.cache, idleFor = { idle.get() }, tickMs = 5)
        val job = launch { idx.run() }
        delay(300)
        assertEquals("the app is busy: nothing asked", 0, lists.asked.size)
        idle.set(4999)
        delay(300)
        assertEquals("under 5 s idle: nothing asked", 0, lists.asked.size)
        idle.set(5000)
        withTimeout(10_000) {
            while (w.app.cache.meta("wx")?.matchedIndexed == null) delay(10)
        }
        job.cancelAndJoin()
        assertEquals(1, lists.most.get())
        assertFalse(idx.active)
    }

    /** A refused account stops the pass until the source syncs again; then it finishes. */
    @Test fun aRefusedAccountWaitsForItsNextSync() = runBlocking(Dispatchers.Default) {
        val (w, _) = relayWorker()
        w.app.cache.updateMeta("wx") { it.copy(liveIndexed = true) }
        w.app.http.on("category_id=") { HttpResult(401, "", httpErrorFor(401)) }
        val idx = XtreamIndexer(w.app.catalog, w.app.store, w.app.cache, idleFor = { Long.MAX_VALUE }, tickMs = 5)
        val job = launch { idx.run() }
        withTimeout(5000) {
            while (idx.willFill("wx")) delay(10)
        }
        assertFalse(idx.active)
        val refused = w.app.http.calls.count { it.url.contains("category_id=") }
        delay(200)
        assertEquals("nothing more is asked", refused, w.app.http.calls.count { it.url.contains("category_id=") })

        // New credentials: the sync ends and the pass picks up where it stopped.
        val fresh = CategoryLists(w.app.http)
        assertTrue(w.app.catalog.sync("wx", force = true).isOk)
        w.app.cache.updateMeta("wx") { it.copy(seriesIndexed = "english", liveIndexed = true) }
        withTimeout(10_000) {
            while (w.app.cache.meta("wx")?.matchedIndexed == null) delay(10)
        }
        job.cancelAndJoin()
        assertTrue(fresh.asked.isNotEmpty())
        assertFalse(idx.willFill("wx"))
    }

    /**
     * willFill, which Streaming reads to tell "still loading" from "no titles": true while a pass
     * may still fill the source's categories, false once none will.
     */
    @Test fun willFillTellsWhetherAPassIsStillToCome() = runBlocking {
        val w = Worker()
        val idx = w.indexer
        assertFalse("not saved", idx.willFill("nope"))
        assertFalse("not on demand", idx.willFill("ws"))
        assertFalse("no catalog yet", idx.willFill("wx"))
        assertTrue(w.app.catalog.sync("wx", force = true).isOk)
        assertTrue("the whole lists are to come", idx.willFill("wx"))

        // The series and movie lists fail three times while the series pass is not done: still true.
        w.panel.fail["get_series"] = 404
        w.panel.fail["get_vod_streams"] = 404
        idx.plan()
        var steps = 0
        while (idx.current?.whole == true && steps < 20) {
            idx.step()
            w.now += 31_000
            steps++
        }
        assertFalse("both whole lists gave up", idx.current?.whole == true)
        assertEquals("the live list came in", listOf(Kind.LIVE), w.app.cache.meta("wx")!!.wholeIndexed)
        assertTrue("the series pass still runs", idx.willFill("wx"))
        w.app.cache.updateMeta("wx") { it.copy(seriesIndexed = "english") }
        assertFalse("nothing left that fills categories (live does not count)", idx.willFill("wx"))

        // The Categories setting changes: the series pass runs again.
        w.app.store.setSetting("groupLanguage", "all")
        assertTrue(idx.willFill("wx"))
        w.app.store.setSetting("groupLanguage", "english")

        // The relay source also waits for its service categories.
        w.app.relay = RelaySettings("http://10.0.0.5:8090", "k", "wx")
        assertTrue(idx.willFill("wx"))
        w.app.cache.updateMeta("wx") { it.copy(matchedIndexed = "english") }
        assertFalse(idx.willFill("wx"))
        // Any thread may ask.
        w.app.cache.updateMeta("wx") { it.copy(matchedIndexed = null) }
        assertTrue(kotlinx.coroutines.withContext(Dispatchers.IO) { idx.willFill("wx") })
    }

    /**
     * A refused source ahead of a working one: the working one's passes start at once, and the
     * refused one is asked nothing more until its own sync ends, whatever else replans meanwhile
     * (another source's sync, a Categories change) and whatever Search asks to fetch later.
     */
    @Test fun aRefusedSourceIsAskedNothingWhileTheNextGetsItsPasses() = runBlocking(Dispatchers.Default) {
        val w = Worker()
        w.app.store.saveSource(Source(id = "wy", type = "xtream", name = "Second panel", server = "http://panel2.example:8080", username = "demo2", password = "secret2"))
        assertTrue(w.app.catalog.sync("wx", force = true).isOk)
        assertTrue(w.app.catalog.sync("wy", force = true).isOk)
        // From here the first panel refuses the account; the second still answers.
        val first = "//panel.example:8080/"
        w.app.http.on(first) { HttpResult(401, "", httpErrorFor(401)) }
        val synced = w.app.http.calls.count { it.url.contains(first) }
        fun refused() = w.app.http.calls.count { it.url.contains(first) } - synced
        val movieGroup = w.app.cache.groups("wx", Kind.MOVIE)!![0].id
        val idx = XtreamIndexer(w.app.catalog, w.app.store, w.app.cache, idleFor = { Long.MAX_VALUE }, tickMs = 5)
        val job = launch { idx.run() }
        withTimeout(10_000) {
            while (w.app.cache.meta("wy")?.liveIndexed != true) delay(10)
        }
        assertEquals("the first source is asked for a list and for the account, and refuses both", 2, refused())
        assertFalse(idx.willFill("wx"))
        assertEquals("english", w.app.cache.meta("wy")!!.seriesIndexed)
        assertEquals(listOf(Kind.LIVE, Kind.SERIES, Kind.MOVIE), w.app.cache.meta("wy")!!.wholeIndexed)

        // Another source's sync ends, and Search asks for one of the refused source's categories.
        idx.fetchLater("wx", Kind.MOVIE, movieGroup)
        assertTrue(w.app.catalog.sync("wy", force = true).isOk)
        withTimeout(10_000) {
            while (w.app.cache.meta("wy")?.seriesIndexed != "english" || idx.active) delay(10)
        }
        delay(200)
        assertEquals("nothing more after another source's sync", 2, refused())

        // The Categories setting changes: the second source's series pass runs again.
        w.app.store.setSetting("groupLanguage", "all")
        withTimeout(10_000) {
            while (w.app.cache.meta("wy")?.seriesIndexed != "all") delay(10)
        }
        job.cancelAndJoin()
        assertEquals("nothing more after a Categories change", 2, refused())
        idx.plan()
        assertTrue(idx.current?.sourceId != "wx")
        assertFalse(idx.willFill("wx"))
    }

    /**
     * After a matched round that could not finish, the source's live pass is planned and runs,
     * willFill turns false, and a replan does not ask the failed category again. The source's next
     * sync allows exactly one more round: three requests for the category that still fails, none
     * for the ones already cached.
     */
    @Test fun anIncompleteMatchedRoundMovesOnUntilTheNextSync() = runBlocking(Dispatchers.Default) {
        val (w, lists) = relayWorker()
        // The last sync to end is another source's, so starting `run` below clears nothing of wx.
        assertTrue(w.app.catalog.sync("ws", force = true).isOk)
        val idle = java.util.concurrent.atomic.AtomicLong(Long.MAX_VALUE)
        val idx = XtreamIndexer(w.app.catalog, w.app.store, w.app.cache, idleFor = { idle.get() }, clock = { w.now }, tickMs = 5)
        idx.plan()
        assertTrue(idx.current!!.matched)
        val order = idx.matchedOrder("wx")
        val bad = requestOf(w, order[0])
        lists.missing.add(bad.second)
        val revision = idx.revision.value
        var steps = 0
        while (idx.current?.matched == true && steps < 300) {
            idx.step()
            w.now += 31_000
            steps++
        }
        assertEquals("three tries", 3, lists.asked.count { it == bad })
        assertEquals("the others once each", order.drop(1).map { requestOf(w, it) }, lists.asked.filter { it != bad })
        assertNull("not recorded", w.app.cache.meta("wx")!!.matchedIndexed)
        assertTrue("Streaming hears of it", idx.revision.value > revision)
        assertFalse("its missing categories no longer show as loading", idx.willFill("wx"))
        assertEquals("the same source's live pass is next", "wx", idx.current?.sourceId)
        assertEquals(Kind.LIVE, idx.current?.kind)

        // The live pass runs to the end.
        steps = 0
        while (idx.active && steps < 100) {
            idx.step()
            w.now += 31_000
            steps++
        }
        assertEquals(true, w.app.cache.meta("wx")!!.liveIndexed)
        assertTrue(lists.asked.any { it.first == "get_live_streams" })

        // A replan does not ask the failed category again.
        val asked = lists.asked.size
        idx.plan()
        assertFalse(idx.active)
        for (i in 0..5) {
            idx.step()
            w.now += 31_000
        }
        assertEquals(asked, lists.asked.size)

        // Nor does `run` starting, nor its replans, until the source's own sync ends.
        idle.set(0) // `run` hears the sync but fetches nothing itself
        val job = launch { idx.run() }
        delay(200)
        assertNull(idx.current)
        assertEquals(asked, lists.asked.size)
        assertTrue(w.app.catalog.sync("wx", force = true).isOk)
        withTimeout(5000) {
            while (idx.current == null) delay(10)
        }
        job.cancelAndJoin()

        // One more round: the failed category three more times, nothing for the cached ones.
        w.app.cache.updateMeta("wx") { it.copy(seriesIndexed = "english", liveIndexed = true) }
        idle.set(Long.MAX_VALUE)
        idx.plan()
        assertTrue(idx.current!!.matched)
        assertTrue(idx.willFill("wx"))
        lists.asked.clear()
        steps = 0
        while (idx.current?.matched == true && steps < 300) {
            idx.step()
            w.now += 31_000
            steps++
        }
        assertEquals(listOf(bad, bad, bad), lists.asked.toList())
        assertNull(w.app.cache.meta("wx")!!.matchedIndexed)
        assertFalse(idx.willFill("wx"))
        assertNull(idx.current)
        idx.plan()
        assertNull("and no round after that", idx.current)
    }

    /**
     * A matched fetch that gives way again and again backs off: 5 s, 30 s, then 120 s from then
     * on, and the next category starts at 5 s again once one comes in. Each give-way is a request
     * started and aborted, so browsing while the pass runs must not repeat it every 5 s.
     */
    @Test fun aFetchThatKeepsGivingWayBacksOff() = runBlocking(Dispatchers.Default) {
        val (w, lists) = relayWorker()
        var now = 1_000_000L
        val idx = XtreamIndexer(w.app.catalog, w.app.store, w.app.cache, idleFor = { Long.MAX_VALUE }, clock = { now }, tickMs = 5)
        idx.plan()
        val order = idx.matchedOrder("wx")
        val first = requestOf(w, order[0])
        val second = requestOf(w, order[1])
        w.app.http.calls.clear()

        // Starts the plan's fetch, opens a title page that is not cached while it runs, and
        // answers how long the indexer then waits.
        suspend fun giveWay(page: Int): Long {
            lists.blocked = CountDownLatch(1)
            val step = launch { idx.step() }
            assertTrue(lists.blocked!!.await(5, TimeUnit.SECONDS))
            assertTrue(withTimeout(5000) { w.app.catalog.movieInfo("wx", "9$page") }.isOk)
            withTimeout(5000) { step.join() }
            return idx.current!!.waitUntil - now
        }

        lists.block = first.second
        val waits = ArrayList<Long>()
        for (page in 0 until 6) {
            waits.add(giveWay(page))
            // Nothing is asked before the wait is over.
            val asked = lists.asked.size
            now = idx.current!!.waitUntil - 1
            idx.step()
            assertEquals("asked during the wait", asked, lists.asked.size)
            now++
        }
        // Asked at 0 s, 5 s and 35 s, then every 2 minutes: three times in the first minute, where
        // the old 5 s retry asked twelve times.
        assertEquals(listOf(5000L, 30_000L, 120_000L, 120_000L, 120_000L, 120_000L), waits)
        assertEquals(6, lists.aborted.get())
        assertEquals("not a failure", 0, idx.current!!.fails)
        assertEquals("the same category throughout", 0, idx.current!!.next)

        // The category comes in; the next one that gives way waits 5 s again.
        lists.block = null
        idx.step()
        assertEquals(1, idx.current!!.next)
        lists.block = second.second
        assertEquals(5000L, giveWay(6))
        assertEquals(List(7) { first } + second, lists.asked.toList())
        assertEquals("nothing but the category requests and the title pages", 8 + 7, w.app.http.calls.count { it.url.contains("category_id=") || it.url.contains("get_vod_info") })
        assertEquals("one at a time throughout", 1, lists.most.get())
    }

    /**
     * On the relay source a series round that could not finish gives up as an incomplete matched
     * round does: the service categories and then live follow at once, willFill turns false, and
     * nothing asks the failed category again until the source's next sync, which allows exactly
     * one more round: three requests for it, none for the categories already cached.
     */
    @Test fun anIncompleteSeriesRoundOnTheRelaySourceLetsTheServiceCategoriesFollow() = runBlocking(Dispatchers.Default) {
        val (w, lists) = relayWorker(seriesDone = false)
        // The last sync to end is another source's, so starting `run` below clears nothing of wx.
        assertTrue(w.app.catalog.sync("ws", force = true).isOk)
        val idle = java.util.concurrent.atomic.AtomicLong(Long.MAX_VALUE)
        val idx = XtreamIndexer(w.app.catalog, w.app.store, w.app.cache, idleFor = { idle.get() }, clock = { w.now }, tickMs = 5)
        idx.plan()
        assertEquals(Kind.SERIES, idx.current!!.kind)
        assertFalse(idx.current!!.matched)
        val seriesGroups = w.app.cache.groups("wx", Kind.SERIES)!!
        val seriesOrder = idx.order(seriesGroups, Kind.SERIES)
        val bad = "get_series" to seriesGroups[seriesOrder[0]].id
        lists.missing.add(bad.second)
        fun inSeries() = idx.current?.let { it.kind == Kind.SERIES && !it.matched } == true
        val revision = idx.revision.value
        var steps = 0
        while (inSeries() && steps < 300) {
            idx.step()
            w.now += 31_000
            steps++
        }
        assertEquals("three tries", 3, lists.asked.count { it == bad })
        assertEquals("the others once each", seriesOrder.drop(1).map { "get_series" to seriesGroups[it].id }, lists.asked.filter { it != bad })
        assertNull("not recorded", w.app.cache.meta("wx")!!.seriesIndexed)
        assertTrue("Streaming hears of it", idx.revision.value > revision)
        assertEquals("the same source's service categories are next", "wx", idx.current?.sourceId)
        assertTrue(idx.current!!.matched)
        assertTrue("its service categories are still to come", idx.willFill("wx"))

        // The service categories come in, then live.
        val matched = idx.matchedOrder("wx")
        lists.asked.clear()
        steps = 0
        while (idx.current?.matched == true && steps < 300) {
            idx.step()
            w.now += 31_000
            steps++
        }
        assertEquals("one request per service category", matched.map { requestOf(w, it) }, lists.asked.toList())
        assertEquals("english", w.app.cache.meta("wx")!!.matchedIndexed)
        assertFalse("nothing shows as loading any more", idx.willFill("wx"))
        assertEquals(Kind.LIVE, idx.current?.kind)
        steps = 0
        while (idx.active && steps < 100) {
            idx.step()
            w.now += 31_000
            steps++
        }
        assertEquals(true, w.app.cache.meta("wx")!!.liveIndexed)
        assertFalse(bad in lists.asked)

        // A replan, and `run` starting with its replans, ask nothing until the source syncs.
        val asked = lists.asked.size
        idx.plan()
        assertNull(idx.current)
        idle.set(0) // `run` hears the sync but fetches nothing itself
        val job = launch { idx.run() }
        delay(200)
        assertNull(idx.current)
        assertEquals(asked, lists.asked.size)
        assertTrue(w.app.catalog.sync("wx", force = true).isOk)
        withTimeout(5000) {
            while (idx.current == null) delay(10)
        }
        job.cancelAndJoin()
        assertEquals("one more series round", Kind.SERIES, idx.current!!.kind)
        assertFalse(idx.current!!.matched)
        assertTrue(idx.willFill("wx"))

        // That round asks the failed category three times and nothing else; then nothing is left.
        lists.asked.clear()
        w.app.http.calls.clear()
        idle.set(Long.MAX_VALUE)
        steps = 0
        while (idx.active && steps < 300) {
            idx.step()
            w.now += 31_000
            steps++
        }
        assertEquals(listOf(bad, bad, bad), lists.asked.toList())
        assertEquals("not one request more", 3, w.app.http.calls.size)
        assertFalse(idx.willFill("wx"))
        idx.plan()
        assertNull("and no round after that", idx.current)
    }

    /**
     * Any source whose series round could not finish stops showing as loading until its next
     * sync. A source that is not the relay's is still skipped until the next replan, as before
     * Streaming (indexerWaitsOutNetworkTroubleAndSkipsAfterThreeFailures pins its requests).
     */
    @Test fun anIncompleteSeriesRoundStopsShowingAsLoading() = runBlocking {
        val w = Worker()
        val idx = w.indexer
        assertTrue(w.app.catalog.sync("wx", force = true).isOk)
        w.app.cache.updateMeta("wx") { it.copy(wholeIndexed = listOf(Kind.LIVE, Kind.SERIES, Kind.MOVIE)) }
        idx.plan()
        assertTrue(idx.willFill("wx"))
        w.panel.fail["get_series"] = 404
        var steps = 0
        while (idx.active && steps < 50) {
            idx.step()
            w.now += 31_000
            steps++
        }
        assertNull(w.app.cache.meta("wx")!!.seriesIndexed)
        assertNull("skipped until the next replan", idx.current)
        assertFalse(idx.willFill("wx"))
        idx.plan()
        assertEquals("the next replan tries the series again, as before", Kind.SERIES, idx.current?.kind)
        // Another Categories language is another round, and its categories load again.
        w.app.store.setSetting("groupLanguage", "all")
        assertTrue(idx.willFill("wx"))
    }
}
