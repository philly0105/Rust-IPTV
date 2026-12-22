package com.philly.tsrustiptv.core

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import okhttp3.OkHttpClient
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import kotlin.concurrent.thread

/** Port of roku/tests/catalog-task.test.brs, driven through the demo source. */
class CatalogTest {
    private fun code(o: Outcome<*>): ErrorCode? = o.errOrNull()?.code

    @Test fun demoSourceEndToEnd() = runBlocking {
        val app = TestApp()
        val cat = app.catalog

        val groups = cat.groups("demo", Kind.LIVE).getOrNull()!!
        assertEquals("synced on the first read", 3, groups.size)
        assertEquals(2, groups[2].index)
        assertEquals("News", groups[0].name)
        val src = app.store.source("demo")!!
        assertTrue(src.lastSync > 0)
        assertEquals(7, src.counts.live)
        assertEquals(SyncProgress("demo", "done", 1, 1, false), cat.syncProgress.value)

        val sports = cat.channels("demo", 1).getOrNull()!!
        assertEquals(2, sports.size)
        assertEquals("hd", sports[0].quality)
        assertEquals(ErrorCode.NOT_FOUND, code(cat.items("demo", Kind.LIVE, 9)))

        assertEquals(2, cat.groups("demo", Kind.MOVIE).getOrNull()!!.size)
        assertEquals(1, cat.groups("demo", Kind.SERIES).getOrNull()!!.size)
        assertEquals(4, cat.movies("demo", 0).getOrNull()!!.size)
        assertEquals("d-s-1", cat.series("demo", 0).getOrNull()!![0].id)
        assertEquals("d-m-7", cat.recent("demo").getOrNull()!!.movie[0].item.id)

        assertTrue(cat.movieInfo("demo", "d-m-3").getOrNull()!!.plot.contains("dragon"))
        assertNotNull("movie info is cached", app.cache.readMovieInfo("demo", "d-m-3"))
        val info = cat.seriesInfo("demo", "d-s-1").getOrNull()!!
        assertEquals(2, info.seasons.size)
        assertEquals(2, info.seasons[1].episodes.size)
        assertNotNull(app.cache.readSeriesInfo("demo", "d-s-1"))
        assertEquals(ErrorCode.NOT_FOUND, code(cat.seriesInfo("demo", "nope")))

        val channel = cat.channels("demo", 0).getOrNull()!![0]
        val address = cat.streamUrl("demo", Kind.LIVE, channel).getOrNull()!!
        assertEquals("hls", address.format)
        assertTrue(address.url.startsWith("https://"))
        val episode = info.seasons[0].episodes[0]
        assertEquals("hls", cat.streamUrl("demo", Kind.EPISODE, episode).getOrNull()!!.format)
        assertEquals(ErrorCode.NOT_FOUND, code(cat.streamUrl("demo", Kind.LIVE, Channel(id = "x"))))
        assertEquals(1, cat.account("demo").getOrNull()!!.maxConnections)
        val epg = cat.shortEpg("demo", channel).getOrNull()!!
        assertEquals(4, epg.size)
        assertTrue(epg[0].start <= nowSec() && epg[0].stop > nowSec())
        assertTrue(cat.search("news", 5).isOk)

        // itemsByRef finds items through search.txt, in the order asked, skipping unknown ids.
        val ids = listOf(sports[1].id, "nope", channel.id)
        val hits = cat.itemsByRef("demo", Kind.LIVE, ids).getOrNull()!!
        assertEquals(2, hits.size)
        assertEquals(ids[0], hits[0].item.id)
        assertEquals(1, hits[0].groupIndex)
        assertEquals("Sports", hits[0].group)
        assertEquals("News", hits[1].group)

        // Fresh catalog: a non-forced sync answers from meta without syncing again.
        val before = app.store.source("demo")!!.lastSync
        app.store.updateSource("demo") { it.copy(lastSync = before - 60) }
        assertEquals(7, cat.sync("demo").getOrNull()!!.movie)
        assertEquals(before - 60, app.store.source("demo")!!.lastSync)
        assertTrue(cat.sync("demo", force = true).isOk)
        assertTrue(app.store.source("demo")!!.lastSync >= before)

        // Errors.
        assertEquals(ErrorCode.NOT_FOUND, code(cat.groups("missing", Kind.LIVE)))
        app.store.saveSource(Source(id = "x1", type = "unbuilt", name = "X"))
        assertEquals("a provider's error passes through", ErrorCode.UNSUPPORTED, code(cat.groups("x1", Kind.LIVE)))
        assertEquals("error", cat.syncProgress.value?.stage)
        assertFalse(cat.syncProgress.value!!.active)

        // A category file can disappear while the meta stays: the groups come back with a sync.
        app.cache.file("demo", "movie-groups.json").delete()
        assertTrue(app.cache.hasCatalog("demo"))
        assertEquals(2, cat.groups("demo", Kind.MOVIE).getOrNull()!!.size)

        // forget clears a deleted source's cache, and only a deleted one's.
        assertEquals(ErrorCode.NOT_FOUND, code(cat.forget("demo")))
        app.cache.writeText("gone", "search.txt", "x")
        assertTrue(cat.forget("gone").isOk)
        assertEquals("", app.cache.readText("gone", "search.txt"))
    }

    /** What a tab reads again comes from memory, shared, until a writer changes it. */
    @Test fun aSecondReadIsSharedAndFollowsEveryChange() = runBlocking {
        val app = TestApp()
        val cat = app.catalog
        val groups = cat.groups("demo", Kind.LIVE).getOrNull()!!
        assertSame("the group list is worked out once", groups, cat.groups("demo", Kind.LIVE).getOrNull())
        val news = cat.items("demo", Kind.LIVE, 0).getOrNull()!!
        assertSame("a category opened again is not decoded again", news, cat.items("demo", Kind.LIVE, 0).getOrNull())
        for (list in listOf<List<*>>(groups, news)) {
            @Suppress("UNCHECKED_CAST")
            val changed = try {
                (list as MutableList<Any?>).clear()
                true
            } catch (e: UnsupportedOperationException) {
                false
            }
            assertFalse("a shared list refuses changes", changed)
        }

        // The Categories setting and a sync are both seen.
        val w = app.cache.beginSync("demo")
        w.putGroups(Kind.LIVE, listOf(Group("a", "News", 1, Kind.LIVE), Group("b", "DE | Sport", 1, Kind.LIVE)))
        w.putItems(Kind.LIVE, 0, listOf(Channel(id = "n1", name = "New one")))
        w.putItems(Kind.LIVE, 1, listOf(Channel(id = "n2", name = "Neu")))
        w.putGroups(Kind.MOVIE, listOf(Group("m", "Films", 1, Kind.MOVIE)))
        w.putItems(Kind.MOVIE, 0, listOf(Movie(id = "n1", name = "A film with a channel's id")))
        assertTrue(w.commit(Counts(live = 2, movie = 1)))
        assertEquals(listOf("News"), cat.groups("demo", Kind.LIVE).getOrNull()!!.map { it.name })
        assertEquals("New one", cat.items("demo", Kind.LIVE, 0).getOrNull()!!.single().name)
        app.store.setSetting("groupLanguage", "all")
        val all = cat.groups("demo", Kind.LIVE).getOrNull()!!
        assertEquals(listOf("News", "DE | Sport"), all.map { it.name })
        assertSame(all, cat.groups("demo", Kind.LIVE).getOrNull())

        // Saved refs of every kind in one call, with and without the group their entry remembers.
        val wanted = listOf(ItemWant(Kind.MOVIE, "n1"), ItemWant(Kind.LIVE, "n2", 1), ItemWant(Kind.LIVE, "gone", 0), ItemWant(Kind.LIVE, "n1", 7))
        val hits = cat.itemsByRefs("demo", wanted).getOrNull()!!
        assertEquals(listOf("demo|movie|n1", "demo|live|n2", "demo|live|n1"), hits.map { it.ref })
        assertEquals(listOf("Films", "DE | Sport", "News"), hits.map { it.group })
        assertEquals(listOf(0, 1, 0), hits.map { it.groupIndex })
        assertEquals("A film with a channel's id", hits[0].item.name)
        assertEquals(ErrorCode.NOT_FOUND, code(cat.itemsByRefs("missing", wanted)))
    }

    @Test fun categoriesSettingAndSearchHook() = runBlocking {
        var asked = ""
        val engine = SearchEngine { query, sources, limit, _, keep ->
            asked = "$query/${sources.size}/$limit"
            listOf("demo|live|d-l-1" to "News", "demo|live|d-l-6" to "Kids", "demo|live|x" to "DE | Sport")
                .filter { keep(it.first, it.second) }
                .map { ItemHit(it.first, Kind.LIVE, "n", "demo", 0, it.second, Channel(id = it.first)) }
        }
        val app = TestApp(searchEngine = engine)
        app.store.setHidden("demo|live|d-l-6", "Demo Kids", true)
        assertEquals(listOf("demo|live|d-l-1"), app.catalog.search("news", 0).getOrNull()!!.map { it.ref })
        assertEquals("news/1/50", asked)

        // A sync that names groups in other languages: English only by default.
        val w = app.cache.beginSync("demo")
        w.putGroups(Kind.LIVE, listOf(Group("a", "UK | Sports"), Group("b", "DE | Sport"), Group("c", "Kids ⁴ᴷ")))
        w.commit(Counts())
        assertEquals(listOf("UK | Sports" to 0, "Kids" to 2), app.catalog.groups("demo", Kind.LIVE).getOrNull()!!.map { it.name to it.index })
        app.store.setSetting("groupLanguage", "all")
        assertEquals(3, app.catalog.groups("demo", Kind.LIVE).getOrNull()!!.size)
        assertEquals(2, app.catalog.search("news").getOrNull()!!.size)
    }

    /** A provider that counts calls and can hold a sync open. */
    private class SlowProvider : UnsupportedProvider() {
        val running = AtomicInteger()
        val most = AtomicInteger()
        val syncs = AtomicInteger()
        var gate: CountDownLatch? = null
        var entered = CountDownLatch(1)

        private fun <T> counted(block: () -> T): T {
            most.accumulateAndGet(running.incrementAndGet()) { a, b -> maxOf(a, b) }
            try {
                return block()
            } finally {
                running.decrementAndGet()
            }
        }

        override fun sync(source: Source, env: ProviderEnv, progress: SyncReporter): Outcome<Counts> = counted {
            syncs.incrementAndGet()
            entered.countDown()
            gate?.await(10, TimeUnit.SECONDS)
            val w = env.cache.beginSync(source.id)
            w.putGroups(Kind.MOVIE, listOf(Group("g", "G", 1, Kind.MOVIE), Group("lazy", "Later", -1, Kind.MOVIE, lazy = true)))
            w.putItems(Kind.MOVIE, 0, listOf(Movie(id = "m1", name = "One")))
            w.commit(Counts(movie = 1)) { it.copy(lazy = true) }
            Outcome.Ok(Counts(movie = 1))
        }

        override fun account(source: Source, env: ProviderEnv): Outcome<Account?> = counted {
            Thread.sleep(30)
            Outcome.Ok(null)
        }

        override fun movieInfo(source: Source, id: String, env: ProviderEnv): Outcome<MovieInfo> = counted {
            if (id == "boom") error("provider bug") else Outcome.Ok(MovieInfo(plot = "P", ext = "mkv"))
        }

        override fun streamUrl(source: Source, request: StreamRequest, env: ProviderEnv): Outcome<StreamAddress> =
            Outcome.Ok(StreamAddress("http://x/" + request.item.id + "." + (request.item as Movie).ext, "mkv"))

        override fun loadGroup(source: Source, kind: String, groupIndex: Int, env: ProviderEnv): Outcome<List<CatalogItem>> = counted {
            if (groupIndex != 1) return@counted err(ErrorCode.NOT_FOUND, "no such group")
            val items = listOf(Movie(id = "m2", name = "Two"))
            env.cache.writeLazyItems(source.id, kind, groupIndex, items)
            Outcome.Ok(items)
        }
    }

    @Test fun providerCallsRunOneAtATimeAndCachedReadsDoNotWait() = runBlocking(Dispatchers.Default) {
        val slow = SlowProvider()
        val app = TestApp(ProviderRegistry(mapOf("slow" to slow, "demo" to DemoProvider)))
        app.store.saveSource(Source(id = "s", type = "slow"))
        app.catalog.groups("demo", Kind.LIVE)

        // Ten provider calls from ten coroutines never overlap.
        val calls = (1..10).map { async { app.catalog.account("s") } }
        calls.forEach { it.await() }
        assertEquals(1, slow.most.get())

        // While a sync is held open, cached reads of another source still answer.
        slow.gate = CountDownLatch(1)
        val sync = async { app.catalog.sync("s", force = true) }
        assertTrue(slow.entered.await(5, TimeUnit.SECONDS))
        withTimeout(5000) {
            assertEquals(3, app.catalog.groups("demo", Kind.LIVE).getOrNull()!!.size)
            assertEquals(2, app.catalog.channels("demo", 1).getOrNull()!!.size)
            assertTrue(app.catalog.streamUrl("demo", Kind.LIVE, DemoProvider.live()[0].second[0]).isOk)
        }
        // A provider call queues behind the sync.
        val queued = async { app.catalog.account("s") }
        delay(100)
        assertFalse(queued.isCompleted)
        slow.gate!!.countDown()
        assertTrue(sync.await().isOk)
        assertTrue(queued.await().isOk)
        assertEquals(1, slow.most.get())

        // Two readers of a source with no catalog cause one sync, not two.
        app.cache.clearSource("s")
        app.store.updateSource("s") { it.copy(lastSync = 0) }
        val before = slow.syncs.get()
        val a = async { app.catalog.items("s", Kind.MOVIE, 0) }
        val b = async { app.catalog.items("s", Kind.MOVIE, 0) }
        assertEquals(1, a.await().getOrNull()!!.size)
        assertEquals(1, b.await().getOrNull()!!.size)
        assertEquals(before + 1, slow.syncs.get())

        // An on-demand group is fetched the first time and read from the cache after.
        assertEquals("m2", app.catalog.items("s", Kind.MOVIE, 1).getOrNull()!![0].id)
        assertEquals("m2", app.cache.items("s", Kind.MOVIE, 1)!![0].id)
        assertEquals(ErrorCode.NOT_FOUND, code(app.catalog.items("s", Kind.MOVIE, 5)))

        // A title rebuilt from a saved ref takes its extension from the details.
        val rebuilt = Movie(id = "m9", needsInfo = true)
        assertEquals("http://x/m9.mkv", app.catalog.streamUrl("s", Kind.MOVIE, rebuilt).getOrNull()!!.url)

        // An exception inside a provider is an answer, and the worker keeps working.
        assertEquals(ErrorCode.UNKNOWN, code(app.catalog.movieInfo("s", "boom")))
        assertNull(app.cache.readMovieInfo("s", "boom"))
        assertTrue(app.catalog.movieInfo("s", "fine").isOk)
    }

    @Test fun aCancelledCallerFreesTheQueue() = runBlocking(Dispatchers.Default) {
        val slow = SlowProvider()
        val app = TestApp(ProviderRegistry(mapOf("slow" to slow)))
        app.store.saveSource(Source(id = "s", type = "slow"))
        slow.gate = CountDownLatch(1)
        val job = launch { app.catalog.sync("s", force = true) }
        assertTrue(slow.entered.await(5, TimeUnit.SECONDS))
        withTimeout(5000) { job.cancelAndJoin() }
        slow.gate = null
        withTimeout(5000) { assertTrue(app.catalog.account("s").isOk) }
    }

    /** Syncs live only and counts syncs; `commit` false answers Ok without writing anything. */
    private class LiveOnlyProvider(private val commit: Boolean) : UnsupportedProvider() {
        val syncs = AtomicInteger()

        override fun sync(source: Source, env: ProviderEnv, progress: SyncReporter): Outcome<Counts> {
            syncs.incrementAndGet()
            if (commit) {
                val w = env.cache.beginSync(source.id)
                w.putGroups(Kind.LIVE, listOf(Group("g", "G", 0, Kind.LIVE)))
                w.commit(Counts(movie = -1))
            }
            return Outcome.Ok(Counts(movie = -1))
        }
    }

    @Test fun aKindTheProviderDidNotWriteDoesNotSyncOnEveryRead() = runBlocking {
        for (commit in listOf(true, false)) {
            val p = LiveOnlyProvider(commit)
            val app = TestApp(ProviderRegistry(mapOf("p" to p)))
            app.store.saveSource(Source(id = "s", type = "p"))
            repeat(3) { assertEquals("commit=$commit", emptyList<Group>(), app.catalog.groups("s", Kind.MOVIE).getOrNull()) }
            assertEquals("one sync, commit=$commit", 1, p.syncs.get())
        }
    }

    @Test fun aCancelledSyncDoesNotStayActive() = runBlocking(Dispatchers.Default) {
        val entered = CountDownLatch(1)
        val p = object : UnsupportedProvider() {
            override fun sync(source: Source, env: ProviderEnv, progress: SyncReporter): Outcome<Counts> {
                progress.report("live", 10, 100)
                entered.countDown()
                CountDownLatch(1).await()
                return Outcome.Ok(Counts())
            }
        }
        val app = TestApp(ProviderRegistry(mapOf("p" to p)))
        app.store.saveSource(Source(id = "s", type = "p"))
        val job = launch { app.catalog.sync("s", force = true) }
        assertTrue(entered.await(5, TimeUnit.SECONDS))
        assertTrue(app.catalog.syncProgress.value!!.active)
        withTimeout(5000) { job.cancelAndJoin() }
        assertEquals(SyncProgress("s", "error", 0, 0, false), app.catalog.syncProgress.value)
    }

    @Test fun aCancelledCallerAbortsARequestWaitingForItsAnswer() = runBlocking(Dispatchers.Default) {
        // A server that takes the connection and never answers: a socket read an interrupt can't wake.
        val server = ServerSocket(0, 50, InetAddress.getLoopbackAddress())
        val sockets = java.util.Collections.synchronizedList(ArrayList<Socket>())
        val accepted = CountDownLatch(1)
        thread(isDaemon = true) {
            try {
                while (true) {
                    sockets.add(server.accept())
                    accepted.countDown()
                }
            } catch (e: Exception) {
                // closed
            }
        }
        val p = object : UnsupportedProvider() {
            override fun account(source: Source, env: ProviderEnv): Outcome<Account?> {
                val res = env.http.request("http://127.0.0.1:${server.localPort}/silent", HttpOptions(timeoutMs = 60000))
                return res.error ?: Outcome.Ok(null)
            }
        }
        val store = Store(Fixtures.tempDir("store"), async = false)
        val catalog = Catalog(store, Cache(Fixtures.tempDir("cache")), OkHttpHttp(OkHttpClient()), Parental(store), ProviderRegistry(mapOf("p" to p)))
        store.saveSource(Source(id = "s", type = "p"))
        try {
            val job = launch { catalog.account("s") }
            assertTrue(accepted.await(5, TimeUnit.SECONDS))
            delay(300)
            withTimeout(5000) { job.cancelAndJoin() }
            withTimeout(5000) { assertTrue("the queue is free", catalog.forget("gone").isOk) }

            // clearAll does the same without cancelling the caller, who gets CANCELLED.
            val call = async { catalog.account("s") }
            withTimeout(5000) { while (sockets.size < 2) delay(20) }
            delay(300)
            withTimeout(5000) { catalog.clearAll() }
            assertEquals(ErrorCode.CANCELLED, code(withTimeout(5000) { call.await() }))
        } finally {
            server.close()
            sockets.forEach { it.close() }
        }
    }

    @Test fun clearAllStopsTheSyncInFlightAndWipesTheCache() = runBlocking(Dispatchers.Default) {
        val slow = SlowProvider()
        val app = TestApp(ProviderRegistry(mapOf("slow" to slow)))
        app.store.saveSource(Source(id = "s", type = "slow"))
        app.cache.writeText("other", "x.txt", "1")
        slow.gate = CountDownLatch(1)
        val sync = async { app.catalog.sync("s", force = true) }
        assertTrue(slow.entered.await(5, TimeUnit.SECONDS))
        withTimeout(5000) { app.catalog.clearAll() }
        assertEquals("the caller is answered, not cancelled", ErrorCode.CANCELLED, code(sync.await()))
        assertEquals("", app.cache.readText("other", "x.txt"))
        assertFalse("nothing committed after the wipe", app.cache.hasCatalog("s"))
        assertFalse(app.catalog.syncProgress.value!!.active)
        slow.gate = null
        assertTrue("later calls run", app.catalog.sync("s", force = true).isOk)
    }

    @Test fun clearAllCancelsTheSyncsAlreadyQueued() = runBlocking(Dispatchers.Default) {
        val slow = SlowProvider()
        val app = TestApp(ProviderRegistry(mapOf("slow" to slow)))
        app.store.saveSource(Source(id = "s", type = "slow"))
        app.store.saveSource(Source(id = "t", type = "slow"))
        slow.gate = CountDownLatch(1)
        val first = async { app.catalog.sync("s", force = true) }
        assertTrue(slow.entered.await(5, TimeUnit.SECONDS))
        val queued = listOf(async { app.catalog.sync("s", force = true) }, async { app.catalog.sync("t", force = true) })
        delay(200)
        withTimeout(5000) { app.catalog.clearAll() }
        assertEquals(ErrorCode.CANCELLED, code(first.await()))
        queued.forEach { assertEquals("queued before the wipe", ErrorCode.CANCELLED, code(withTimeout(5000) { it.await() })) }
        assertEquals("the queued syncs never ran", 1, slow.syncs.get())
        assertFalse(app.cache.hasCatalog("s"))
        assertFalse(app.cache.hasCatalog("t"))
        slow.gate = null
        assertTrue("later calls run", app.catalog.sync("t", force = true).isOk)
    }

    @Test fun anAnswerTooBigForTheHeapIsAFailedCall() = runBlocking {
        val p = object : UnsupportedProvider() {
            override fun sync(source: Source, env: ProviderEnv, progress: SyncReporter): Outcome<Counts> = throw OutOfMemoryError("test")
        }
        val app = TestApp(ProviderRegistry(mapOf("p" to p)))
        app.store.saveSource(Source(id = "s", type = "p"))
        assertEquals(ErrorCode.UNKNOWN, code(app.catalog.sync("s", force = true)))
        assertFalse(app.catalog.syncProgress.value!!.active)
    }

    @Test fun xtreamSeriesDetailsOfTheEarlierFormatAreAskedForOnce() = runBlocking {
        var answer: Outcome<SeriesInfo> = Outcome.Ok(SeriesInfo(name = "Show", poster = "http://p/1.jpg", v = 1))
        val calls = AtomicInteger()
        val p = object : UnsupportedProvider() {
            override fun seriesInfo(source: Source, id: String, env: ProviderEnv): Outcome<SeriesInfo> {
                calls.incrementAndGet()
                return answer
            }
        }
        val app = TestApp(ProviderRegistry(mapOf("xtream" to p, "stalker" to p)))
        app.store.saveSource(Source(id = "x", type = "xtream"))
        app.store.saveSource(Source(id = "k", type = "stalker"))
        val old = SeriesInfo(plot = "old")
        for (id in listOf("1", "2", "3")) app.cache.writeSeriesInfo("x", id, old)
        app.cache.writeSeriesInfo("k", "1", old)

        // Fetched again, then answered from the cache.
        assertTrue(app.catalog.seriesInfoOutdated("x", old))
        assertEquals("Show", app.catalog.seriesInfo("x", "1").getOrNull()!!.name)
        assertEquals("Show", app.catalog.seriesInfo("x", "1").getOrNull()!!.name)
        assertEquals(1, calls.get())

        // The panel dropped it: the old details stay, asked for once only.
        answer = err(ErrorCode.NOT_FOUND)
        assertEquals("old", app.catalog.seriesInfo("x", "2").getOrNull()!!.plot)
        assertEquals("old", app.catalog.seriesInfo("x", "2").getOrNull()!!.plot)
        assertEquals(2, calls.get())
        assertFalse(app.catalog.seriesInfoOutdated("x", app.cache.readSeriesInfo("x", "2")!!))

        // Offline: the old details serve, and are asked for again next time.
        answer = err(ErrorCode.NETWORK)
        assertEquals("old", app.catalog.seriesInfo("x", "3").getOrNull()!!.plot)
        assertEquals("old", app.catalog.seriesInfo("x", "3").getOrNull()!!.plot)
        assertEquals(4, calls.get())

        // Other source types never had the fields' format change.
        assertFalse(app.catalog.seriesInfoOutdated("k", old))
        assertEquals("old", app.catalog.seriesInfo("k", "1").getOrNull()!!.plot)
        assertEquals(4, calls.get())
    }

    /** A series page shows the kept details at once and asks for old ones again behind them. */
    @Test fun oldSeriesDetailsAreAskedForAgainFromTheirPageOnly() = runBlocking {
        fun show(episodes: Int) = SeriesInfo(name = "Show", v = 1, seasons = listOf(Season(1, "Season 1", (1..episodes).map { Episode("e$it", it) })))
        var answer: Outcome<SeriesInfo> = Outcome.Ok(show(3))
        val calls = AtomicInteger()
        val p = object : UnsupportedProvider() {
            override fun seriesInfo(source: Source, id: String, env: ProviderEnv): Outcome<SeriesInfo> {
                calls.incrementAndGet()
                return answer
            }
        }
        val app = TestApp(ProviderRegistry(mapOf("xtream" to p, "stalker" to p)))
        app.store.saveSource(Source(id = "x", type = "xtream"))
        app.store.saveSource(Source(id = "k", type = "stalker"))
        val file = app.cache.file("x", "info-series-1.json")
        fun age(hours: Int) = assertTrue(file.setLastModified(System.currentTimeMillis() - hours * 3_600_000L))
        app.cache.writeSeriesInfo("x", "1", show(2))
        age(11)
        assertNull("recent: nothing is asked", app.catalog.seriesInfoAgain("x", "1"))
        assertNull("nothing kept: the page itself asks", app.catalog.seriesInfoAgain("x", "2"))
        assertEquals(0, calls.get())

        age(13)
        assertEquals("the kept ones answer at once", show(2), app.catalog.seriesInfo("x", "1").getOrNull())
        assertFalse("and Home is not told they are out of date", app.catalog.seriesInfoOutdated("x", show(2)))
        assertEquals(0, calls.get())
        assertEquals(show(3), app.catalog.seriesInfoAgain("x", "1"))
        assertEquals(show(3), app.catalog.seriesInfo("x", "1").getOrNull())
        assertNull(app.catalog.seriesInfoAgain("x", "1"))
        assertEquals(1, calls.get())

        // The same again: no news, and recent from here on.
        age(13)
        assertNull(app.catalog.seriesInfoAgain("x", "1"))
        assertNull(app.catalog.seriesInfoAgain("x", "1"))
        assertEquals(2, calls.get())

        // A failure keeps them, and the next page asks again.
        age(13)
        answer = err(ErrorCode.NETWORK)
        repeat(2) { assertNull(app.catalog.seriesInfoAgain("x", "1")) }
        assertEquals(4, calls.get())

        // Gone from the panel, or a page of details without its episodes: kept, and left alone for a while.
        for (bad in listOf(err(ErrorCode.NOT_FOUND), Outcome.Ok(show(0)))) {
            age(13)
            answer = bad
            repeat(2) { assertNull(app.catalog.seriesInfoAgain("x", "1")) }
        }
        assertEquals(6, calls.get())
        assertEquals(show(3), app.catalog.seriesInfo("x", "1").getOrNull())

        app.cache.writeSeriesInfo("k", "1", show(2))
        assertTrue(app.cache.file("k", "info-series-1.json").setLastModified(1000))
        assertNull("Xtream only", app.catalog.seriesInfoAgain("k", "1"))
        assertEquals(6, calls.get())
    }

    /** Builds addresses without a request, as Xtream does. */
    private object LocalXtream : UnsupportedProvider() {
        override val streamUrlIsLocal: Boolean get() = true

        override fun streamUrl(source: Source, request: StreamRequest, env: ProviderEnv): Outcome<StreamAddress> =
            Outcome.Ok(StreamAddress("http://panel/live/" + request.item.id + ".ts", "ts"))
    }

    @Test fun theRelaySourceWaitsForARelayStopButNotForSyncs() = runBlocking(Dispatchers.Default) {
        val slow = SlowProvider()
        val app = TestApp(ProviderRegistry(mapOf("slow" to slow, "xtream" to LocalXtream)))
        app.store.saveSource(Source(id = "s", type = "slow"))
        app.store.saveSource(Source(id = "wx", type = "xtream"))
        app.relay = RelaySettings("http://relay", "k", "wx")
        val stopGate = CountDownLatch(1)
        app.http.on("/ping", body = """{"ok":true}""")
        app.http.on("/stop") {
            stopGate.await(10, TimeUnit.SECONDS)
            HttpResult(200, """{"ok":true}""", null)
        }
        app.http.on("/start", body = """{"playlist":"/s/ab/index.m3u8"}""")
        val channel = Channel(id = "1")

        // A sync of another source holds the provider queue.
        slow.gate = CountDownLatch(1)
        val sync = async { app.catalog.sync("s", force = true) }
        assertTrue(slow.entered.await(5, TimeUnit.SECONDS))
        withTimeout(5000) {
            assertTrue(app.catalog.relayPing("wx", "ab").isOk)
            assertEquals("http://panel/live/1.ts", app.catalog.streamUrl("wx", Kind.LIVE, channel).getOrNull()!!.url)
            assertEquals("ab", app.catalog.relayLive("wx", channel).getOrNull()!!.sid)
        }

        // A direct start still waits for a relay stop in flight.
        val stop = async { app.catalog.relayStop("wx") }
        withTimeout(5000) { while (app.http.calls.none { it.url.contains("/stop") }) delay(10) }
        val address = async { app.catalog.streamUrl("wx", Kind.LIVE, channel) }
        delay(200)
        assertFalse(address.isCompleted)
        stopGate.countDown()
        withTimeout(5000) {
            assertTrue(stop.await().isOk)
            assertTrue(address.await().isOk)
        }
        assertFalse("all of it ran beside the sync", sync.isCompleted)
        slow.gate!!.countDown()
        assertTrue(sync.await().isOk)
    }

    @Test fun aRelayStartAnsweredForACancelledCallerIsStopped() = runBlocking(Dispatchers.Default) {
        val app = TestApp(ProviderRegistry(mapOf("xtream" to LocalXtream)))
        app.store.saveSource(Source(id = "wx", type = "xtream"))
        app.relay = RelaySettings("http://relay", "k", "wx")
        app.http.on("/stop", body = """{"ok":true}""")
        app.http.on("/start", body = """{"playlist":"/s/ab/index.m3u8"}""")
        fun stops() = app.http.calls.filter { it.url.contains("/stop") }.map { it.url.substringAfter("sid=") }

        // A caller that waits for its answer keeps the session.
        assertEquals("ab", app.catalog.relayStart("wx", Kind.MOVIE, Movie(id = "1", ext = "mkv")).getOrNull()!!.sid)
        assertEquals(emptyList<String>(), stops())

        for (live in listOf(false, true)) {
            app.http.calls.clear()
            val answer = CountDownLatch(1)
            app.http.on("/start") {
                answer.await(10, TimeUnit.SECONDS)
                HttpResult(200, """{"playlist":"/s/cd/index.m3u8"}""", null)
            }
            val job = launch {
                if (live) app.catalog.relayLive("wx", Channel(id = "1")) else app.catalog.relayStart("wx", Kind.MOVIE, Movie(id = "1", ext = "mkv"))
            }
            withTimeout(5000) { while (app.http.calls.none { it.url.contains("/start") }) delay(10) }
            job.cancel()
            delay(100)
            assertFalse("the start is not aborted, live=$live", job.isCompleted)
            answer.countDown()
            withTimeout(5000) { job.join() }
            // The job ends only after the relay lock is let go, so the stop went first.
            assertEquals("live=$live", listOf("cd"), stops())
        }
    }

    /** A store, cache and catalog with the worker panel's source "wx" synced (category lists only). */
    private suspend fun panelApp(): Pair<TestApp, FakePanel> {
        val app = TestApp()
        val panel = FakePanel(app.http, worker = true)
        app.store.saveSource(Source(id = "wx", type = "xtream", name = "Panel", server = "http://panel.example:8080", username = "demo", password = "secret"))
        assertTrue(app.catalog.sync("wx", force = true).isOk)
        return app to panel
    }

    /**
     * A background category fetch (`yields`) gives way to any other provider call: the request is
     * aborted, it answers CANCELLED, and nothing is written. Alone, it runs to the end.
     */
    @Test fun aYieldingFetchGivesWayToAnyOtherProviderCall() = runBlocking(Dispatchers.Default) {
        val (app, panel) = panelApp()
        val films = app.cache.groups("wx", Kind.MOVIE)!![0]
        val started = CountDownLatch(1)
        val aborted = CountDownLatch(1)
        app.http.on("action=get_vod_streams") {
            started.countDown()
            try {
                Thread.sleep(30000)
            } catch (e: InterruptedException) {
                aborted.countDown()
                throw e
            }
            HttpResult(200, "[]", null)
        }
        val fetch = async { app.catalog.items("wx", Kind.MOVIE, 0, yields = true) }
        assertTrue(started.await(5, TimeUnit.SECONDS))
        assertEquals("Jane Doe", withTimeout(5000) { app.catalog.movieInfo("wx", "301") }.getOrNull()!!.director)
        assertEquals(ErrorCode.CANCELLED, code(withTimeout(5000) { fetch.await() }))
        assertTrue("the request was aborted", aborted.await(5, TimeUnit.SECONDS))
        assertFalse(app.cache.hasItems("wx", Kind.MOVIE, 0))

        // With nothing else asking, the same fetch answers and is cached like a category opened by hand.
        app.http.on("action=get_vod_streams") { HttpResult(200, """[{"stream_id":7,"name":"Invented Film","category_id":"${films.id}"}]""", null) }
        assertEquals(listOf("7"), app.catalog.items("wx", Kind.MOVIE, 0, yields = true).getOrNull()!!.map { it.id })
        assertTrue(app.cache.hasItems("wx", Kind.MOVIE, 0))
        val calls = panel.calls.size
        assertEquals("then read from the cache", listOf("7"), app.catalog.items("wx", Kind.MOVIE, 0, yields = true).getOrNull()!!.map { it.id })
        assertEquals(calls, panel.calls.size)
    }

    /**
     * A polite request (a featured title's details) waits behind the background whole-list pass
     * instead of cancelling it: the pass answers Ok, then the details are asked, one after the other.
     */
    @Test fun aPoliteRequestWaitsBehindTheWholeListAndLetsItFinish() = runBlocking(Dispatchers.Default) {
        val (app, panel) = panelApp()
        val films = app.cache.groups("wx", Kind.MOVIE)!![0]
        val started = CountDownLatch(1)
        val release = CountDownLatch(1)
        app.http.on("action=get_vod_streams") {
            started.countDown()
            release.await(10, TimeUnit.SECONDS)
            HttpResult(200, """[{"stream_id":7,"name":"Invented Film","category_id":"${films.id}"}]""", null)
        }
        val whole = async { app.catalog.indexWhole("wx", Kind.MOVIE) }
        assertTrue(started.await(5, TimeUnit.SECONDS))
        val movie = async { app.catalog.movieInfo("wx", "301", polite = true) }
        val series = async { app.catalog.seriesInfo("wx", "401", polite = true) }
        delay(300)
        assertFalse("the details wait their turn", movie.isCompleted || series.isCompleted)
        assertFalse("the pass is not cancelled", whole.isCompleted)
        assertEquals(0, panel.callsTo("get_vod_info") + panel.callsTo("get_series_info"))
        release.countDown()
        assertEquals("the pass finished", 1, withTimeout(5000) { whole.await() }.getOrNull())
        assertTrue(app.cache.hasItems("wx", Kind.MOVIE, 0))
        assertEquals("Jane Doe", withTimeout(5000) { movie.await() }.getOrNull()!!.director)
        assertTrue(withTimeout(5000) { series.await() }.isOk)
        val actions = panel.calls.map { ProviderFakes.queryParam(it.url, "action") }
        assertTrue("one after the other", actions.indexOf("get_vod_streams") < actions.indexOf("get_vod_info"))

        // Cached now: a polite call answers at once and asks nothing.
        val calls = panel.calls.size
        assertEquals("Jane Doe", app.catalog.movieInfo("wx", "301", polite = true).getOrNull()!!.director)
        assertEquals(calls, panel.calls.size)
    }

    /** A polite request also leaves a yielding category fetch running. */
    @Test fun aPoliteRequestLeavesAYieldingFetchRunning() = runBlocking(Dispatchers.Default) {
        val (app, _) = panelApp()
        val films = app.cache.groups("wx", Kind.MOVIE)!![0]
        val started = CountDownLatch(1)
        val release = CountDownLatch(1)
        app.http.on("action=get_vod_streams") {
            started.countDown()
            release.await(10, TimeUnit.SECONDS)
            HttpResult(200, """[{"stream_id":7,"name":"Invented Film","category_id":"${films.id}"}]""", null)
        }
        val fetch = async { app.catalog.items("wx", Kind.MOVIE, 0, yields = true) }
        assertTrue(started.await(5, TimeUnit.SECONDS))
        val details = async { app.catalog.movieInfo("wx", "301", polite = true) }
        delay(300)
        assertFalse(details.isCompleted || fetch.isCompleted)
        release.countDown()
        assertEquals(listOf("7"), withTimeout(5000) { fetch.await() }.getOrNull()!!.map { it.id })
        assertTrue(withTimeout(5000) { details.await() }.isOk)
    }

    @Test fun clearedGoesUpEachTimeTheCacheIsWiped() = runBlocking {
        val app = TestApp()
        assertEquals(0, app.catalog.cleared.value)
        app.cache.writeText("s", "x.txt", "1")
        app.catalog.clearAll()
        assertEquals(1, app.catalog.cleared.value)
        assertEquals("", app.cache.readText("s", "x.txt"))
        app.catalog.clearAll()
        assertEquals(2, app.catalog.cleared.value)
    }
}
