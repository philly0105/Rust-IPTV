package com.philly.tsrustiptv.core

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.job
import kotlinx.coroutines.joinAll
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.withContext
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Collections
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import kotlin.random.Random

/**
 * Live TV's now/next lines (LiveGuide) against a fake guide, in virtual time: what is read at
 * once, the order and the pace of the provider fetches, and what a focus move, a jump and a drop
 * leave behind. The last test asks the guide service itself, through the provider queue.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class LiveGuideTest {
    private val channels = List(200) { Channel(id = "c$it", name = "Channel $it") }

    /** A guide that holds the listings of `cached` (read in `readMs`) and fetches any other in `fetchMs`. */
    private class FakeGuide(val cached: MutableSet<String> = HashSet(), val fetchMs: Long = 100, val readMs: Long = 0) {
        val reads = ArrayList<List<String>>()
        val started = ArrayList<String>()
        val fetched = ArrayList<String>()
        var open = 0
        var most = 0
        var failing = false

        suspend fun ask(asked: List<Channel>, fetch: Boolean): Map<String, NowNext>? {
            if (failing) return null
            if (!fetch) {
                reads += asked.map { it.id }
                if (readMs > 0) delay(readMs)
                return asked.filter { it.id in cached }.associate { it.id to on(it.id) }
            }
            started += asked.map { it.id }
            open++
            most = maxOf(most, open)
            try {
                delay(fetchMs)
            } finally {
                open--
            }
            fetched += asked.map { it.id }
            cached += asked.map { it.id }
            return asked.associate { it.id to on(it.id) }
        }

        private fun on(id: String) = NowNext(Programme(0, Long.MAX_VALUE, "On $id"))
    }

    /** The screen's side: its list, where focus is, and the lines its rows show. */
    private class Screen(scope: TestScope, var list: LiveList, val guide: FakeGuide) {
        var focus = 0
        val lines = HashMap<String, NowEntry>()
        val rows = LiveGuide(scope, lines, { list.items }, { focus }, { scope.testScheduler.currentTime }, guide = guide::ask)

        /** The ids of the rows that show a programme. */
        fun shown(): Set<String> = lines.filterValues { it.now != null }.keys

        /** Focus moves to a row, as a key press does. */
        fun moveTo(index: Int) {
            focus = index
            rows.rest()
            rows.ask()
        }
    }

    private fun ids(range: IntRange): List<String> = range.map { "c$it" }

    @Test fun whatTheGuideHoldsShowsAtOnceNearestFirst() = runTest {
        val s = Screen(this, LiveList(channels), FakeGuide(cached = ids(0..199).toHashSet()))
        s.focus = 10
        s.rows.rest()
        s.rows.ask()
        assertEquals("asked rows are marked before any answer", ids(6..22).toSet(), s.lines.keys)
        runCurrent()
        assertEquals("the rows around the focused one, no rest for what is cached", ids(6..22).toSet(), s.shown())
        assertEquals(
            "read in parts, the focused row and its neighbours first",
            listOf(listOf("c10", "c11", "c9", "c12", "c8", "c13"), listOf("c7", "c14", "c6", "c15", "c16", "c17"), listOf("c18", "c19", "c20", "c21", "c22")),
            s.guide.reads,
        )
        advanceUntilIdle()
        assertTrue("nothing is asked of the provider", s.guide.started.isEmpty())

        s.rows.ask()
        runCurrent()
        assertEquals("answered rows are not asked again", 3, s.guide.reads.size)
    }

    @Test fun theFocusedRowIsFetchedFirstOnceTheRowsStandStill() = runTest {
        val s = Screen(this, LiveList(channels), FakeGuide())
        s.focus = 10
        s.rows.rest()
        s.rows.ask()
        advanceTimeBy(LiveGuide.REST_MS - 1)
        runCurrent()
        assertTrue("no request while the rows may still move", s.guide.started.isEmpty())
        advanceTimeBy(1)
        runCurrent()
        assertEquals(listOf("c10"), s.guide.started)
        advanceTimeBy(100)
        runCurrent()
        assertEquals("its line shows with its own answer, not with the batch", setOf("c10"), s.shown())
        assertEquals("and the next request is the row below", listOf("c10", "c11"), s.guide.started)
        advanceUntilIdle()
        assertEquals(
            "outwards from the focused row",
            listOf("c10", "c11", "c9", "c12", "c8", "c13", "c7", "c14", "c6", "c15", "c16", "c17", "c18", "c19", "c20", "c21", "c22"),
            s.guide.fetched,
        )
        assertEquals("never two requests at a time", 1, s.guide.most)
        assertEquals(ids(6..22).toSet(), s.shown())
    }

    @Test fun rowsWithAGuideIdAreFetchedFirst() = runTest {
        // Every third channel has a guide id: c0, c3, c6, ...
        val mixed = channels.mapIndexed { i, c -> if (i % 3 == 0) c.copy(epgId = "guide$i") else c }
        val s = Screen(this, LiveList(mixed), FakeGuide())
        s.moveTo(10)
        advanceUntilIdle()
        assertEquals(
            "the focused row, those with a guide id, then the rest: none is skipped",
            listOf("c10", "c9", "c12", "c6", "c15", "c18", "c21", "c11", "c8", "c13", "c7", "c14", "c16", "c17", "c19", "c20", "c22"),
            s.guide.fetched,
        )
        assertEquals(ids(6..22).toSet(), s.shown())
        assertEquals(1, s.guide.most)
    }

    /** The player gets the list as it is: a channel can be in it twice. It shows ten rows below the focused one. */
    @Test fun aChannelListedTwiceGetsItsLine() = runTest {
        val twice = channels.take(30) + channels[5]
        val guide = FakeGuide()
        val lines = HashMap<String, NowEntry>()
        var focus = 4
        val rows = LiveGuide(this, lines, { twice }, { focus }, { testScheduler.currentTime }, after = 10, guide = guide::ask)
        rows.ask()
        advanceUntilIdle()
        assertEquals(ids(0..14).toSet(), lines.filterValues { it.now != null }.keys)
        focus = 30
        lines.clear()
        rows.ask()
        advanceUntilIdle()
        assertEquals("at its other row too", ids(26..29).toSet() + "c5", lines.filterValues { it.now != null }.keys)
        assertEquals(guide.fetched.distinct(), guide.fetched)
    }

    /** The groups column of Live TV and the Guide: what a walk down it opens, and when. */
    @Test fun aGroupOnDiskOpensAfterAShortRest() = runTest {
        val opened = ArrayList<Pair<Int, Long>>()
        val looked = ArrayList<Int>()
        val onDisk = setOf(1, 2, 3, 4, 5, 6, 7, 8, 30)
        var timer: Job? = null
        fun focus(group: Int) {
            timer?.cancel()
            timer = launch {
                Live.restOnGroup(400, held = { looked += group; group in onDisk }) { opened += group to testScheduler.currentTime }
            }
        }
        // A held key repeats every 50 ms.
        for (group in 0..29) {
            focus(group)
            advanceTimeBy(50)
        }
        assertTrue("nothing opens on the way, and no file is looked for", opened.isEmpty() && looked.isEmpty())
        var from = testScheduler.currentTime
        focus(30)
        advanceTimeBy(101)
        assertEquals("on disk", listOf(30 to from + 100), opened)
        assertTrue("the rest goes on for what the group asks of the provider", timer!!.isActive)
        advanceUntilIdle()
        assertEquals("opened once", 1, opened.size)
        assertEquals(from + 400, testScheduler.currentTime)

        opened.clear()
        from = testScheduler.currentTime
        focus(40)
        advanceTimeBy(300)
        focus(41)
        advanceUntilIdle()
        assertEquals("one to fetch waits as before, one passed is not fetched", listOf(41 to from + 700), opened)
    }

    @Test fun aMoveOfOneRowStrandsNothing() = runTest {
        val s = Screen(this, LiveList(channels), FakeGuide())
        s.moveTo(10)
        advanceTimeBy(LiveGuide.REST_MS + 50)
        runCurrent()
        assertEquals("the focused row's request is in flight", listOf("c10"), s.guide.started)

        s.moveTo(11)
        advanceTimeBy(50)
        runCurrent()
        assertEquals("the request in flight ends and its line shows", setOf("c10"), s.shown())
        assertEquals("the next waits for the rows to stand still", listOf("c10"), s.guide.started)
        advanceTimeBy(LiveGuide.REST_MS - 50)
        runCurrent()
        assertEquals("then goes on from where focus is", listOf("c10", "c11"), s.guide.started)
        advanceUntilIdle()
        assertEquals("every row of the window got its line, the new one at its end too", ids(7..23).toSet(), s.shown())
        assertEquals("the row that left the window was let go", null, s.lines["c6"])
        assertEquals(1, s.guide.most)
    }

    @Test fun aHeldKeyAsksTheProviderNothingUntilItStops() = runTest {
        val s = Screen(this, LiveList(channels), FakeGuide())
        for (row in 0..60) {
            s.moveTo(row)
            advanceTimeBy(60)
            runCurrent()
        }
        assertTrue("rows passed over are not fetched", s.guide.started.isEmpty())
        advanceTimeBy(LiveGuide.REST_MS)
        runCurrent()
        assertEquals("the row focus stopped on is the first", listOf("c60"), s.guide.started)
        advanceUntilIdle()
        assertEquals("only the rows around it were fetched", ids(56..72).toSet(), s.guide.fetched.toSet())
        assertEquals("rows passed over keep no mark: they are asked when they come back", ids(56..72).toSet(), s.lines.keys)
    }

    @Test fun aFetchForARowLeftBehindIsGivenUp() = runTest {
        val s = Screen(this, LiveList(channels), FakeGuide(fetchMs = 5_000))
        s.moveTo(10)
        advanceTimeBy(LiveGuide.REST_MS + 100)
        runCurrent()
        assertEquals(listOf("c10"), s.guide.started)

        s.moveTo(100)
        runCurrent()
        assertEquals("the request for the row far behind is dropped", 0, s.guide.open)
        assertNull("and its row unmarked", s.lines["c10"])
        advanceTimeBy(LiveGuide.REST_MS)
        runCurrent()
        assertEquals("the focused row does not wait for it", listOf("c10", "c100"), s.guide.started)
        assertNull("rows of the old window are let go", s.lines["c12"])
        advanceUntilIdle()
        assertFalse("c10" in s.guide.fetched)
        assertEquals(ids(96..112).toSet(), s.shown())

        s.moveTo(10)
        advanceUntilIdle()
        assertTrue("back there, the row is asked again", "c10" in s.shown())
        assertEquals(1, s.guide.most)
    }

    @Test fun aDropUnmarksTheWaitingRowsAtOnce() = runTest {
        val s = Screen(this, LiveList(channels), FakeGuide(cached = hashSetOf("c3")))
        s.moveTo(0)
        advanceTimeBy(LiveGuide.REST_MS + 250)
        runCurrent()
        assertEquals("the cached row and two fetched ones show", setOf("c3", "c0", "c1"), s.shown())

        s.rows.drop()
        assertEquals("no mark is left on a row without an answer", setOf("c3", "c0", "c1"), s.lines.keys)
        advanceUntilIdle()
        assertEquals("the request in flight was cancelled, none followed", listOf("c0", "c1"), s.guide.fetched)
        assertEquals(0, s.guide.open)

        s.rows.rest()
        s.rows.ask()
        advanceUntilIdle()
        assertEquals("asked again, the rows fill", ids(0..12).toSet(), s.shown())
    }

    @Test fun aRowHiddenWhileItWaitsIsLetGo() = runTest {
        val s = Screen(this, LiveList(channels.take(5)), FakeGuide())
        s.moveTo(0)
        advanceTimeBy(LiveGuide.REST_MS + 50)
        runCurrent()
        s.list = s.list.without("c1")
        advanceUntilIdle()
        assertEquals(listOf("c0", "c2", "c3", "c4"), s.guide.fetched)
        assertNull(s.lines["c1"])
    }

    @Test fun aGuideThatFailsIsNotAskedAgain() = runTest {
        val guide = FakeGuide()
        val s = Screen(this, LiveList(channels.take(3) + Channel(id = "", name = "No id")), guide)
        guide.failing = true
        s.moveTo(0)
        advanceUntilIdle()
        assertEquals("the rows stay marked as asked, a channel without an id is never asked", ids(0..2).toSet(), s.lines.keys)
        assertTrue(s.shown().isEmpty())
        guide.failing = false
        s.rows.ask()
        advanceUntilIdle()
        assertTrue("not asked again while the mark is fresh", guide.reads.isEmpty() && guide.started.isEmpty())
    }

    /** Rows whose programme just ended, the next one known, and a guide that must ask the provider. */
    private fun rolling(s: Screen): Long {
        val now = nowSec()
        for (c in s.list.items) s.lines[c.id] = NowEntry(now - 700, Programme(now - 3600, now - 5, "Old"), Programme(now - 5, now + 3600, "Known"))
        return now
    }

    @Test fun aKnownProgrammeStaysWhileItsRowIsAsked() = runTest {
        val s = Screen(this, LiveList(channels.take(13)), FakeGuide(fetchMs = 500))
        val now = rolling(s)
        s.moveTo(0)
        advanceTimeBy(LiveGuide.REST_MS + 700)
        runCurrent()
        assertEquals("the first answer is there", setOf("On c0"), s.lines.values.mapNotNull { it.now?.title }.filter { it != "Old" }.toSet())
        assertEquals("every other row still shows what it knows", 12, s.lines.values.count { Live.cachedNow(it, now)?.title == "Known" })
        s.rows.ask()
        runCurrent()
        assertEquals("rows on their way are not asked again", 3, s.guide.reads.size)

        s.rows.drop()
        assertEquals("nor blanked when the asking stops", 12, s.lines.values.count { Live.cachedNow(it, now)?.title == "Known" })
        assertTrue(s.lines.values.none { it.asked })
        s.moveTo(0)
        advanceUntilIdle()
        assertEquals("asked again, they fill", ids(0..12).toSet(), s.lines.filterValues { it.now?.title?.startsWith("On") == true }.keys)
    }

    @Test fun aRowWithoutAnAnswerIsLoadingNotEmpty() = runTest {
        val guide = FakeGuide(fetchMs = 500)
        val s = Screen(this, LiveList(channels.take(2)), guide)
        val row = channels[0]
        assertTrue("before it is asked", Live.guideComing(row, s.lines[row.id]))
        s.moveTo(0)
        runCurrent()
        assertTrue("while it is asked", Live.guideComing(row, s.lines[row.id]))
        advanceUntilIdle()
        assertFalse("answered", Live.guideComing(row, s.lines[row.id]))
        assertFalse("answered with nothing", Live.guideComing(row, NowEntry(nowSec())))
        assertFalse("a channel without an id is never asked", Live.guideComing(Channel(id = ""), null))
    }

    @Test fun aGuideThatFailsKeepsWhatIsKnown() = runTest {
        val guide = FakeGuide()
        val s = Screen(this, LiveList(channels.take(3)), guide)
        val now = rolling(s)
        guide.failing = true
        s.moveTo(0)
        advanceUntilIdle()
        assertEquals(3, s.lines.values.count { !it.asked && Live.cachedNow(it, now)?.title == "Known" })
        guide.failing = false
        s.rows.ask()
        advanceUntilIdle()
        assertTrue("not asked again at once", guide.reads.isEmpty() && guide.started.isEmpty())
    }

    /** A guide download that ends (XMLTV) answers rows that had been told "nothing" minutes ago. */
    @Test fun aNewGuideIsAskedForEveryRow() = runTest {
        var title: String? = null
        val lines = HashMap<String, NowEntry>()
        var focus = 0
        val rows = LiveGuide(this, lines, { channels }, { focus }, { testScheduler.currentTime }) { asked, _ ->
            asked.associate { it.id to NowNext(title?.let { t -> Programme(0, Long.MAX_VALUE, t) }) }
        }
        rows.ask()
        runCurrent()
        title = "New"
        rows.ask()
        runCurrent()
        assertNull("an answer holds for ten minutes", lines["c0"]!!.now)

        rows.renew()
        rows.ask()
        runCurrent()
        assertEquals(ids(0..12).toSet(), lines.filterValues { it.now?.title == "New" }.keys)

        title = "Newer"
        focus = 100
        rows.renew()
        rows.ask()
        runCurrent()
        assertEquals("a row out of sight keeps its line until it is asked", "New", lines["c0"]!!.now!!.title)
        focus = 0
        rows.ask()
        runCurrent()
        assertEquals("when it comes back", "Newer", lines["c0"]!!.now!!.title)
    }

    /**
     * Random moves, jumps, a held key, ticks, drops, new guides, hidden rows and a list put in
     * another order, with reads and requests of every length: once the screen is left alone no row keeps a mark
     * without an answer, the rows around focus all show their line, no channel was fetched twice
     * and the provider never saw two requests at once.
     */
    @Test fun nothingIsStrandedWhateverHappens() {
        for (seed in 1..200) strandedNowhere(seed)
    }

    private fun strandedNowhere(seed: Int) = runTest {
        val random = Random(seed)
        val guide = FakeGuide(
            cached = channels.take(120).filter { random.nextInt(3) == 0 }.mapTo(HashSet()) { it.id },
            fetchMs = listOf(20L, 100L, 900L)[random.nextInt(3)],
            readMs = listOf(0L, 5L, 40L)[random.nextInt(3)],
        )
        val s = Screen(this, LiveList(channels.take(120)), guide)
        repeat(300) {
            when (random.nextInt(10)) {
                0, 1, 2 -> s.moveTo((s.focus + random.nextInt(-3, 4)).coerceIn(0, s.list.size - 1))
                3 -> s.moveTo(random.nextInt(s.list.size))
                // A held key: rows pass, the ask waits for focus to stop.
                4 -> {
                    s.focus = (s.focus + 1).coerceAtMost(s.list.size - 1)
                    s.rows.rest()
                }
                // The 30 s tick.
                5 -> s.rows.ask()
                6 -> s.rows.drop()
                7 -> if (s.list.size > 40) {
                    s.list = s.list.without(s.list.items[random.nextInt(s.list.size)].id)
                    s.focus = s.focus.coerceAtMost(s.list.size - 1)
                }
                8 -> {
                    s.list = s.list.reordered(s.list.items.map { it.id }.shuffled(random))
                    s.moveTo(s.focus)
                }
                // A guide download ended.
                9 -> {
                    s.rows.renew()
                    s.rows.ask()
                }
            }
            advanceTimeBy(listOf(0L, 10L, 60L, 200L, 500L)[random.nextInt(5)])
            runCurrent()
        }
        s.moveTo(s.focus)
        advanceUntilIdle()
        assertTrue("seed $seed: two requests at once", guide.most <= 1)
        assertEquals("seed $seed: rows marked as asked and never answered", emptySet<String>(), s.lines.filterValues { it.asked || it.now == null }.keys)
        val around = Live.window(s.focus, s.list.size, LiveGuide.BEFORE, LiveGuide.AFTER).map { s.list.items[it].id }
        assertEquals("seed $seed: rows around focus without their line", emptyList<String>(), around.filter { it !in s.shown() })
        assertEquals("seed $seed: a channel fetched twice", guide.fetched.distinct(), guide.fetched)
    }

    /** Listings from a provider that counts its open requests; the request for `hold` hangs until it is aborted. */
    private class HeldListings : UnsupportedProvider() {
        val asked: MutableList<String> = Collections.synchronizedList(ArrayList())
        val open = AtomicInteger()
        val most = AtomicInteger()

        @Volatile var hold = ""
        val held = CountDownLatch(1)

        override fun shortEpg(source: Source, channel: Channel, env: ProviderEnv): Outcome<List<Programme>> {
            asked += channel.id
            most.accumulateAndGet(open.incrementAndGet()) { a, b -> maxOf(a, b) }
            try {
                if (channel.id == hold) {
                    held.countDown()
                    Thread.sleep(60_000)
                }
                val now = nowSec()
                return Outcome.Ok(listOf(Programme(now - 600, now + 600, "On ${channel.id}"), Programme(now + 600, now + 1200, "Later")))
            } finally {
                open.decrementAndGet()
            }
        }
    }

    /**
     * The same through the guide service and the provider queue, asked as LiveState asks: one
     * listing a request, the focused row first, and a request given up for a row left behind is
     * aborted at the provider before the next one starts and leaves nothing cached.
     */
    @Test fun overTheGuideService() = runBlocking {
        val provider = HeldListings()
        val app = TestApp(ProviderRegistry(mapOf("xtream" to provider)))
        val epg = EpgService(app.catalog, app.cache, app.store, app.http).apply { autoIngest = false }
        app.store.saveSource(Source(id = "s", type = "xtream"))
        val list = LiveList(channels.take(40))
        var focus = 10
        val lines = HashMap<String, NowEntry>()
        val jobs = Job(coroutineContext.job)
        val rows = LiveGuide(CoroutineScope(coroutineContext + jobs), lines, { list.items }, { focus }, { 0L }) { asked, fetch ->
            epg.nowNext("s", asked, fetch, fetchMax = 1).getOrNull()
        }
        suspend fun idle() {
            while (jobs.children.any()) jobs.children.toList().joinAll()
        }
        fun shown(): Set<String> = lines.filterValues { it.now != null }.keys

        provider.hold = "c10"
        rows.ask()
        assertTrue(withContext(Dispatchers.IO) { provider.held.await(20, TimeUnit.SECONDS) })
        assertEquals("the focused row is the first request", listOf("c10"), provider.asked.toList())

        focus = 30
        rows.ask()
        idle()
        assertEquals(
            "the request left behind is given up, then the rows here, outwards",
            listOf("c10", "c30", "c31", "c29", "c32", "c28", "c33", "c27", "c34", "c26", "c35", "c36", "c37", "c38", "c39"),
            provider.asked.toList(),
        )
        assertEquals("never two requests at the provider", 1, provider.most.get())
        assertEquals(ids(26..39).toSet(), shown())
        assertEquals("the rows left behind keep no mark", ids(26..39).toSet(), lines.keys)
        assertNull("an aborted request caches no listing", epg.cachedListing("s", "c10", nowSec()))

        provider.hold = ""
        focus = 10
        rows.ask()
        idle()
        assertEquals("back there, every row is asked and answered", ids(6..22).toSet() + ids(26..39), shown())
        assertEquals(1, provider.most.get())
        val requests = provider.asked.size

        rows.drop()
        lines.clear()
        rows.ask()
        idle()
        assertEquals("cached listings are read, not fetched again", requests, provider.asked.size)
        assertEquals(ids(6..22).toSet(), shown())
        jobs.cancel()
    }
}
