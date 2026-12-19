package com.philly.tsrustiptv.core

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.async
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.currentTime
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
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
 * The featured title's details gate (contract B 7, criterion 4): no request before the rest, at
 * most one polite request per title, none for a locked title or an M3U copy, none that cancels the
 * background pass. Requests are counted on the fake HTTP layer behind a fake Xtream panel.
 */
// The virtual clock of kotlinx-coroutines-test (advanceTimeBy, currentTime, runCurrent) is what
// lets these tests count the rest without sleeping it.
@OptIn(ExperimentalCoroutinesApi::class)
class FeaturedDetailsTest {
    @Before fun quickRetries() {
        XtreamProvider.retryDelayMs = 0
    }

    private class Panel(val app: TestApp, val panel: FakePanel) {
        fun infoCalls(): Int = panel.callsTo("get_vod_info") + panel.callsTo("get_series_info")
        fun calls(): Int = app.http.calls.size
    }

    /** A synced Xtream source "wx" behind a fake panel, its sync's calls forgotten. */
    private suspend fun panel(): Panel {
        val app = TestApp()
        val panel = FakePanel(app.http, worker = true)
        app.store.saveSource(Source(id = "wx", type = "xtream", name = "Panel", server = "http://panel.example:8080", username = "demo", password = "secret"))
        assertTrue(app.catalog.sync("wx", force = true).isOk)
        app.http.calls.clear()
        return Panel(app, panel)
    }

    private fun title(sourceId: String, kind: String, id: String, group: String = "NETFLIX MOVIES", locked: Boolean = false): StreamingTitle =
        StreamingTitle(
            service = ServiceId.NETFLIX,
            kind = kind,
            key = "$kind|invented|0",
            name = if (locked) "" else "Invented Title",
            year = "",
            poster = "",
            rating = "",
            added = 0,
            badge = null,
            locked = locked,
            copy = TitleCopy(sourceId, kind, id, "g1", 0, group),
            copies = 1,
        )

    private fun details(p: Panel, restMs: Long = FEATURED_REST_MS) =
        FeaturedDetails(p.app.catalog, p.app.cache, p.app.parental, p.app.store, restMs)

    // ---- the rest -----------------------------------------------------------------------------------

    @Test fun noRequestBeforeTheRestThenExactlyOne() = runTest {
        val p = panel()
        val gate = details(p)
        val film = title("wx", Kind.MOVIE, "301")
        assertNull("nothing cached yet", gate.cached(film))

        val asked = async { gate.afterRest(film) }
        advanceTimeBy(FEATURED_REST_MS - 1)
        runCurrent()
        assertEquals("still resting", 0, p.calls())
        val info = asked.await()
        assertNotNull(info)
        assertEquals(1, p.infoCalls())
        assertEquals(1, p.calls())
        assertTrue(info!!.plot.isNotEmpty())

        // The second rest on the same title asks nothing; the details are cached for the screen.
        assertNull(gate.afterRest(film))
        assertEquals(info, gate.cached(film))
        assertEquals(1, p.calls())
    }

    @Test fun aSeriesAsksForItsSeriesDetails() = runTest {
        val p = panel()
        val gate = details(p)
        val show = title("wx", Kind.SERIES, "401", group = "NETFLIX SERIES")
        val info = gate.afterRest(show)
        assertNotNull(info)
        assertEquals(1, p.panel.callsTo("get_series_info"))
        assertEquals(1, p.calls())
        assertTrue("seasons counted", info!!.seasons > 0)
        assertEquals(0, info.durationSecs)
        assertEquals(FEATURED_REST_MS, currentTime)
    }

    @Test fun cachedDetailsAnswerWithoutAWaitOrARequest() = runTest {
        val p = panel()
        val gate = details(p)
        p.app.cache.writeMovieInfo("wx", "301", MovieInfo(plot = "An invented plot.", backdrop = "https://img.example/b.jpg", duration = 5400))
        val film = title("wx", Kind.MOVIE, "301")
        val info = gate.afterRest(film)
        assertEquals(FeaturedInfo(plot = "An invented plot.", backdrop = "https://img.example/b.jpg", durationSecs = 5400), info)
        assertEquals(0L, currentTime)
        assertEquals(0, p.calls())
    }

    @Test fun cancellingDuringTheWaitAsksNothing() = runTest {
        val p = panel()
        val gate = details(p)
        val film = title("wx", Kind.MOVIE, "301")
        val asked = async { gate.afterRest(film) }
        advanceTimeBy(1000)
        asked.cancel()
        advanceTimeBy(10_000)
        runCurrent()
        assertEquals(0, p.calls())
        // Focus coming back rests again and asks once.
        assertNotNull(gate.afterRest(film))
        assertEquals(1, p.calls())
    }

    @Test fun cancellingDuringTheRequestLetsTheNextRestAskOnceMore() = runBlocking(Dispatchers.Default) {
        val p = panel()
        val gate = details(p, restMs = 20)
        val started = CountDownLatch(1)
        val asks = AtomicInteger()
        p.app.http.on("action=get_vod_info") {
            if (asks.incrementAndGet() == 1) {
                started.countDown()
                Thread.sleep(30_000)    // interrupted when the request is aborted
            }
            HttpResult(200, Fixtures.text("xtream/vod-info.json"), null)
        }
        val film = title("wx", Kind.MOVIE, "301")
        val first = launch { gate.afterRest(film) }
        assertTrue(started.await(5, TimeUnit.SECONDS))
        withTimeout(5000) { first.cancelAndJoin() }
        assertNull("nothing was answered", p.app.cache.readMovieInfo("wx", "301"))

        assertNotNull(withTimeout(5000) { gate.afterRest(film) })
        assertEquals("exactly one more request", 2, asks.get())
        assertEquals(2, p.calls())
    }

    // ---- locks ----------------------------------------------------------------------------------------

    @Test fun aLockedTitleAsksNothingInAskMode() = runTest {
        val p = panel()
        val gate = details(p)
        p.app.parental.setPin("4826")
        p.app.store.setSetting("parentalMode", "ask")
        p.app.cache.writeMovieInfo("wx", "302", MovieInfo(plot = "Kept behind the PIN."))
        p.app.store.setLocked(ref("wx", Kind.MOVIE, "302"), "Invented Title", true)

        val byRef = title("wx", Kind.MOVIE, "302")
        assertNull(gate.cached(byRef))
        assertNull(gate.afterRest(byRef))
        assertNull("as the index sends it", gate.afterRest(title("wx", Kind.MOVIE, "303", locked = true)))
        // A locked group locks its titles.
        p.app.store.setLocked(Parental.groupKey("wx", Kind.MOVIE, "NETFLIX KIDS"), "NETFLIX KIDS", true)
        assertNull(gate.afterRest(title("wx", Kind.MOVIE, "304", group = "NETFLIX KIDS")))
        assertEquals("no wait, no request", 0L, currentTime)
        assertEquals(0, p.calls())

        // After the PIN the same title may ask.
        assertTrue(p.app.parental.checkPin("4826"))
        assertEquals("Kept behind the PIN.", gate.cached(byRef)?.plot)
        assertNotNull(gate.afterRest(title("wx", Kind.MOVIE, "304", group = "NETFLIX KIDS")))
        assertEquals(1, p.calls())
    }

    @Test fun aTitleLockedAgainAfterTheSessionEndsAsksNothingInHideMode() = runTest {
        val p = panel()
        val gate = details(p)
        p.app.parental.setPin("4826")
        p.app.store.setSetting("parentalMode", "hide")
        p.app.store.setLocked(ref("wx", Kind.MOVIE, "305"), "Invented Title", true)
        assertTrue(p.app.parental.checkPin("4826"))
        p.app.parental.lock()
        assertNull(gate.afterRest(title("wx", Kind.MOVIE, "305")))
        assertEquals(0, p.calls())
    }

    @Test fun aLockSetDuringTheRestStopsTheRequest() = runTest {
        val p = panel()
        val gate = details(p)
        p.app.parental.setPin("4826")
        p.app.store.setSetting("parentalMode", "ask")
        val film = title("wx", Kind.MOVIE, "306")
        val asked = async { gate.afterRest(film) }
        advanceTimeBy(500)
        p.app.store.setLocked(film.copy.ref, "Invented Title", true)
        assertNull(asked.await())
        assertEquals(0, p.calls())
    }

    @Test fun aCopyHiddenSinceTheScreenLoadedAsksNothing() = runTest {
        val p = panel()
        val gate = details(p)
        // The screen loaded the title before the copy was hidden: the title it holds is stale.
        val film = title("wx", Kind.MOVIE, "308")
        p.app.store.setHidden(film.copy.ref, "Invented Title", true)
        assertNull(gate.afterRest(film))
        // A hidden group, and a hide set during the rest, with no PIN set at all.
        p.app.store.setHidden(Parental.groupKey("wx", Kind.MOVIE, "NETFLIX KIDS"), "NETFLIX KIDS", true)
        assertNull(gate.afterRest(title("wx", Kind.MOVIE, "309", group = "NETFLIX KIDS")))
        val later = title("wx", Kind.MOVIE, "310")
        val asked = async { gate.afterRest(later) }
        advanceTimeBy(500)
        p.app.store.setHidden(later.copy.ref, "Invented Title", true)
        assertNull(asked.await())
        assertEquals(0, p.calls())
    }

    // ---- what is never asked ---------------------------------------------------------------------------

    @Test fun anM3uCopyAsksNothing() = runTest {
        val app = TestApp()
        StreamingFixtures.writeSource(app, "sm", movies = listOf(FixtureGroup(StreamingFixtures.category(Kind.MOVIE, "NETFLIX MOVIES"), listOf(FixtureTitle("1", "Marrow Lantern")))))
        val gate = FeaturedDetails(app.catalog, app.cache, app.parental, app.store)
        assertNull(gate.afterRest(title("sm", Kind.MOVIE, "1")))
        assertNull("a deleted source", gate.afterRest(title("gone", Kind.MOVIE, "1")))
        assertEquals(0L, currentTime)
        assertTrue(app.http.calls.isEmpty())
    }

    // ---- the queue ----------------------------------------------------------------------------------------

    @Test fun theRequestWaitsBehindTheBackgroundPassAndLetsItFinish() = runBlocking(Dispatchers.Default) {
        val p = panel()
        val gate = details(p, restMs = 20)
        val started = CountDownLatch(1)
        val release = CountDownLatch(1)
        val films = p.app.cache.groups("wx", Kind.MOVIE)!![0]
        p.app.http.on("action=get_vod_streams") {
            started.countDown()
            release.await(10, TimeUnit.SECONDS)
            HttpResult(200, """[{"stream_id":7,"name":"Invented Film","category_id":"${films.id}"}]""", null)
        }
        val whole = async { p.app.catalog.indexWhole("wx", Kind.MOVIE) }
        assertTrue(started.await(5, TimeUnit.SECONDS))
        val asked = async { gate.afterRest(title("wx", Kind.MOVIE, "301")) }
        delay(400)
        assertFalse("the details wait their turn", asked.isCompleted)
        assertFalse("the pass is not cancelled", whole.isCompleted)
        assertEquals(0, p.infoCalls())
        release.countDown()
        assertEquals("the pass finished", 1, withTimeout(5000) { whole.await() }.getOrNull())
        assertNotNull(withTimeout(5000) { asked.await() })
        val actions = p.panel.calls.map { ProviderFakes.queryParam(it.url, "action") }
        assertTrue("one after the other", actions.indexOf("get_vod_streams") < actions.indexOf("get_vod_info"))
    }

    @Test fun oneRequestAtATimeAndOnePerTitle() = runBlocking(Dispatchers.Default) {
        val p = panel()
        val gate = details(p, restMs = 20)
        val inFlight = AtomicInteger()
        val most = AtomicInteger()
        val asks = AtomicInteger()
        p.app.http.on("action=get_vod_info") {
            asks.incrementAndGet()
            most.accumulateAndGet(inFlight.incrementAndGet(), ::maxOf)
            Thread.sleep(150)
            inFlight.decrementAndGet()
            HttpResult(200, Fixtures.text("xtream/vod-info.json"), null)
        }
        val film = title("wx", Kind.MOVIE, "301")
        val other = title("wx", Kind.MOVIE, "307")
        val calls = listOf(async { gate.afterRest(film) }, async { gate.afterRest(film) }, async { gate.afterRest(other) })
        val answers = withTimeout(10_000) { calls.map { it.await() } }
        assertTrue("the waiter for the same title gets the cached answer", answers.all { it != null })
        assertEquals("one request per title", 2, asks.get())
        assertEquals("never two at once", 1, most.get())
    }
}
