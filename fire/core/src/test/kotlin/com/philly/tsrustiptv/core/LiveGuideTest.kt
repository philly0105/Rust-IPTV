package com.philly.tsrustiptv.core

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.delay
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Live TV's now/next lines (LiveGuide) against a fake guide, in virtual time: what is read at
 * once, the order and the pace of the provider fetches, and what a focus move, a jump and a drop
 * leave behind.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class LiveGuideTest {
    private val channels = List(200) { Channel(id = "c$it", name = "Channel $it") }

    /** A guide that holds the listings of `cached` and fetches any other in `fetchMs`. */
    private class FakeGuide(val cached: MutableSet<String> = HashSet(), val fetchMs: Long = 100) {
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
        val rows = LiveGuide(scope, lines, { list }, { focus }, { scope.testScheduler.currentTime }, guide::ask)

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
}
