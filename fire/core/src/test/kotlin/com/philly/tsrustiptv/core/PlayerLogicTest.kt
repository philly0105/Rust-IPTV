package com.philly.tsrustiptv.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The player cases of roku/tests/live.test.brs and relay.test.brs, and the direct-first plan with
 * its relay fallback (docs/design.md, Playback).
 */
class PlayerLogicTest {
    private val chans = listOf(Channel("a", "A"), Channel("b", "B"), Channel("c", "C"))
    private fun prog(start: Long, stop: Long, title: String = "") = Programme(start, stop, title)

    // ---- the small rules -----------------------------------------------------------------------

    @Test fun items() {
        assertEquals("A", PlayerLogic.itemName(Channel("a", "A")))
        assertEquals("Film", PlayerLogic.itemName(Movie("m", "Film")))
        assertEquals("Pilot", PlayerLogic.itemName(Episode("e", title = "Pilot")))
        assertEquals("", PlayerLogic.itemName(null))
        assertEquals(2, PlayerLogic.indexOfId(chans, "c"))
        assertEquals(-1, PlayerLogic.indexOfId(chans, "z"))
        assertEquals(chans to 1, PlayerLogic.locate(chans, 1, chans[1]))
        assertEquals("a wrong index is looked up", chans to 2, PlayerLogic.locate(chans, 0, chans[2]))
        val lone = Channel("x", "X")
        assertEquals("an item outside the list plays alone", listOf<Playable>(lone) to 0, PlayerLogic.locate(chans, 1, lone))
        assertEquals(listOf<Playable>(lone) to 0, PlayerLogic.locate(emptyList(), 5, lone))
    }

    @Test fun resume() {
        assertEquals(120, PlayerLogic.resumeFrom(120, Entry("r", p = 50, d = 1000)))
        assertEquals(50, PlayerLogic.resumeFrom(0, Entry("r", p = 50, d = 1000)))
        assertEquals("watched starts over", 0, PlayerLogic.resumeFrom(0, Entry("r", p = 950, d = 1000)))
        assertEquals(0, PlayerLogic.resumeFrom(0, null))
        assertEquals("unknown duration", 30, PlayerLogic.resumeFrom(0, Entry("r", p = 30, d = 0)))
        assertEquals("play from start", 0, PlayerLogic.resumeFrom(0, Entry("r", p = 50, d = 1000), fromStart = true))
        assertEquals("marked watched by hand", 0, PlayerLogic.resumeFrom(0, Entry("r", p = 50, d = 1000), watched = true))
        assertEquals("a given position still wins", 120, PlayerLogic.resumeFrom(120, Entry("r", p = 50, d = 1000), fromStart = true))
        assertTrue(PlayerLogic.saveDue(100, 110))
        assertFalse(PlayerLogic.saveDue(100, 109))
    }

    @Test fun upNext() {
        assertTrue(PlayerLogic.upNextDue(981, 1000))
        assertFalse(PlayerLogic.upNextDue(979, 1000))
        assertFalse("needs a duration", PlayerLogic.upNextDue(10, 0))
        assertFalse("needs a position", PlayerLogic.upNextDue(0, 15))
        assertEquals(2, PlayerLogic.nextIndex(3, 1))
        assertEquals(-1, PlayerLogic.nextIndex(3, 2))
        assertEquals(-1, PlayerLogic.nextIndex(1, -1))
        assertEquals(7, PlayerLogic.countdown(100, 103))
        assertEquals(0, PlayerLogic.countdown(100, 130))
    }

    @Test fun episodeKeys() {
        val e = Episode("e2", num = 2, title = "Second")
        assertEquals("s|series|9" to "S1 E2", PlayerLogic.episodeKeys("s", e, "s|series|9", null, null, 1))
        assertEquals("s|series|7" to "S3 E2", PlayerLogic.episodeKeys("s", e, null, Series("7", "Show"), null, 3))
        assertEquals("s|series|5" to "E2", PlayerLogic.episodeKeys("s", e, "", null, "5", null))
        assertEquals(null to "S1 E2", PlayerLogic.episodeKeys("s", e, null, null, null, 1))
        assertEquals("Show S1 E2", PlayerLogic.savedName("Show", e, namesShow = true, label = "S1 E2"))
        assertEquals("Second", PlayerLogic.savedName("Second", e, namesShow = false, label = "S1 E2"))
        assertEquals("Second", PlayerLogic.savedName("", e, namesShow = false, label = "S1 E2"))
        assertEquals("Film", PlayerLogic.savedName("Film", Movie("m", "Film"), namesShow = true, label = ""))
        assertEquals("S1 E2 · Second", PlayerLogic.episodeSubtitle(1, e))
        assertEquals("S1 E3", PlayerLogic.episodeSubtitle(1, Episode("e3", num = 3)))
    }

    @Test fun seeking() {
        assertEquals(40, PlayerLogic.seekTarget(30, 10, 100))
        assertEquals("not into the last 5 s", 95, PlayerLogic.seekTarget(90, 30, 100))
        assertEquals(0, PlayerLogic.seekTarget(5, -10, 100))
        assertEquals("unknown duration", 130, PlayerLogic.seekTarget(100, 30, 0))
        assertEquals(10, PlayerLogic.seekStep(10, 0))
        assertEquals(10, PlayerLogic.seekStep(10, 1400))
        assertEquals("held: faster", 30, PlayerLogic.seekStep(10, 1500))
        assertEquals(180, PlayerLogic.seekStep(30, 4000))
    }

    @Test fun zapping() {
        assertEquals("up wraps", 4, zapIndex(0, PlayerLogic.ZAP_UP, 5))
        assertEquals("down wraps", 0, zapIndex(4, PlayerLogic.ZAP_DOWN, 5))
        assertEquals("channel up is the next channel", 1, zapIndex(0, PlayerLogic.CHANNEL_UP, 5))
        assertEquals(4, zapIndex(0, PlayerLogic.CHANNEL_DOWN, 5))
    }

    @Test fun guideData() {
        val p = prog(100, 200, "A")
        assertEquals(0.5f, PlayerLogic.progressOf(p, 150), 0.001f)
        assertEquals(0f, PlayerLogic.progressOf(p, 50), 0.001f)
        assertEquals(0f, PlayerLogic.progressOf(null, 50), 0.001f)
        assertEquals(0f, PlayerLogic.progressOf(prog(100, 100), 100), 0.001f)
        assertEquals("", PlayerLogic.timeRange(null, true))
        assertEquals("", PlayerLogic.timeRange(prog(0, 0), true))
        assertTrue(PlayerLogic.timeRange(prog(3600, 5400), true).matches(Regex("\\d\\d:\\d\\d - \\d\\d:\\d\\d")))
        assertEquals(2, PlayerLogic.minutesLeft(prog(0, 600), 500))
        assertEquals(0, PlayerLogic.minutesLeft(prog(100, 600), 50))
        assertEquals(0, PlayerLogic.minutesLeft(prog(100, 600), 700))

        val now = 1_000_000L
        val archive = Channel("a", archive = true, archiveDays = 2)
        assertTrue(PlayerLogic.canCatchUp(archive, prog(now - 3600, now - 1800), now))
        assertFalse("not started", PlayerLogic.canCatchUp(archive, prog(now + 60, now + 600), now))
        assertFalse("outside the window", PlayerLogic.canCatchUp(archive, prog(now - 3 * 86400, now - 3 * 86400 + 60), now))
        assertFalse("no archive", PlayerLogic.canCatchUp(Channel("b"), prog(now - 3600, now - 1800), now))
        assertTrue("no window given: a day", PlayerLogic.canCatchUp(Channel("c", archive = true), prog(now - 3600, now), now))
        assertTrue("hours win", PlayerLogic.canCatchUp(Channel("d", archive = true, archiveHours = 2), prog(now - 3600, now), now))
        assertFalse(PlayerLogic.canCatchUp(Channel("d", archive = true, archiveHours = 2), prog(now - 3 * 3600, now), now))

        val list = listOf(prog(0, 100), prog(100, 200), prog(200, 300))
        assertEquals(1, PlayerLogic.nowIndex(list, 150))
        assertEquals(-1, PlayerLogic.nowIndex(list, 300))
        assertEquals(1..15, PlayerLogic.window(5, 100, 4, 10))
        assertEquals(0..2, PlayerLogic.window(0, 3, 4, 10))
        assertTrue(PlayerLogic.window(0, 0, 4, 10).isEmpty())
    }

    @Test fun nowCache() {
        val cache = mapOf(
            "a" to NowEntry(at = 1000, now = prog(900, 2000, "A")),
            "b" to NowEntry(at = 100, now = prog(900, 2000)),
            "c" to NowEntry(at = 1000, now = prog(900, 1050)),
        )
        val stale = PlayerLogic.staleChannels(chans + Channel("d"), 0..9, cache, nowSec = 1100, maxAge = 600)
        assertEquals("old, ended and missing are stale", listOf("b", "c", "d"), stale.map { it.id })
        assertEquals(emptyList<Channel>(), PlayerLogic.staleChannels(chans, 0..0, cache, 1100, 600))

        val entry = NowEntry(0, prog(0, 100, "A"), prog(100, 200, "B"))
        assertEquals("A", PlayerLogic.cachedNow(entry, 50)?.title)
        assertEquals("rolls to next", "B", PlayerLogic.cachedNow(entry, 150)?.title)
        assertNull(PlayerLogic.cachedNow(entry, 250))
        assertEquals("B", PlayerLogic.cachedNext(entry, 50)?.title)
        assertNull("once started", PlayerLogic.cachedNext(entry, 150))
        assertNull(PlayerLogic.cachedNow(null, 1))
    }

    @Test fun catchupSpan() {
        val p = prog(1000, 4600)
        assertEquals(1000L to 3600, PlayerLogic.catchupSpan(null, null, p))
        assertEquals(500L to 60, PlayerLogic.catchupSpan(500, 60, p))
        assertEquals(0L to 0, PlayerLogic.catchupSpan(null, null, null))
    }

    @Test fun sleep() {
        assertEquals(listOf(0, 15, 30, 60, 90), PlayerLogic.sleepChoices)
        assertEquals(0f, PlayerLogic.sleepFade(31), 0.001f)
        assertEquals(0.5f, PlayerLogic.sleepFade(15), 0.001f)
        assertEquals(1f, PlayerLogic.sleepFade(0), 0.001f)
        assertEquals(15, PlayerLogic.sleepMinutes(14 * 60 + 1))
        assertEquals("the last minute counts seconds", 0, PlayerLogic.sleepMinutes(45))
    }

    @Test fun speed() {
        assertEquals(listOf(0.5f, 0.75f, 1f, 1.25f, 1.5f, 2f), PlayerLogic.speedChoices)
        assertEquals(listOf("0.5x", "0.75x", "1x", "1.25x", "1.5x", "2x"), PlayerLogic.speedChoices.map { PlayerLogic.speedText(it) })
    }

    @Test fun streamErrors() {
        assertEquals(StreamError.AUTH, PlayerLogic.streamError(401, PlayerFault.NETWORK))
        assertEquals(StreamError.REFUSED, PlayerLogic.streamError(403, PlayerFault.NETWORK))
        assertEquals(StreamError.NOT_FOUND, PlayerLogic.streamError(404, PlayerFault.NETWORK))
        assertEquals(StreamError.NOT_FOUND, PlayerLogic.streamError(410, PlayerFault.PARSE))
        assertEquals(StreamError.LIMIT, PlayerLogic.streamError(458, PlayerFault.OTHER))
        assertEquals(StreamError.UNSUPPORTED, PlayerLogic.streamError(0, PlayerFault.PARSE))
        assertEquals(StreamError.UNSUPPORTED, PlayerLogic.streamError(0, PlayerFault.DECODER))
        assertEquals(StreamError.DRM, PlayerLogic.streamError(0, PlayerFault.DRM))
        assertEquals(StreamError.NETWORK, PlayerLogic.streamError(0, PlayerFault.NETWORK))
        assertEquals(StreamError.NETWORK, PlayerLogic.streamError(503, PlayerFault.OTHER))
        assertEquals(StreamError.UNKNOWN, PlayerLogic.streamError(0, PlayerFault.OTHER))
        assertTrue(PlayerLogic.isRefusal(StreamError.LIMIT))
        assertFalse(PlayerLogic.isRefusal(StreamError.NETWORK))
        assertEquals(StreamError.NETWORK, PlayerLogic.streamError(ErrorCode.NETWORK))
        assertEquals(StreamError.UNSUPPORTED, PlayerLogic.streamError(ErrorCode.UNSUPPORTED))
        assertEquals(StreamError.UNKNOWN, PlayerLogic.streamError(ErrorCode.STORAGE))
    }

    @Test fun failedLoadsBeforeAndAfterTheStreamPlayed() {
        // A refusal is final whatever the stream is and whenever it comes.
        for (status in listOf(401, 403, 404, 429, 458, 509)) {
            for (progressive in listOf(true, false)) {
                for (played in listOf(true, false)) {
                    assertTrue("$status $progressive $played", PlayerLogic.answerIsFinal(status, progressive, played))
                }
            }
        }
        // A channel that is down: the plan retries with a fresh address, the platform player doesn't.
        assertTrue(PlayerLogic.answerIsFinal(503, progressive = true, played = false))
        assertTrue(PlayerLogic.answerIsFinal(502, progressive = true, played = false))
        assertFalse("a stream that has played reconnects as before", PlayerLogic.answerIsFinal(503, progressive = true, played = true))
        assertFalse("HLS and DASH keep their own handling", PlayerLogic.answerIsFinal(503, progressive = false, played = false))
        assertFalse(PlayerLogic.answerIsFinal(503, progressive = false, played = true))

        assertEquals("before it has played: asked once more, then reported", 1, PlayerLogic.loadRetries(played = false, own = 3))
        assertEquals(1, PlayerLogic.loadRetries(played = false, own = 6))
        assertEquals("afterwards the platform player's own count", 3, PlayerLogic.loadRetries(played = true, own = 3))
        assertEquals(6, PlayerLogic.loadRetries(played = true, own = 6))
    }

    @Test fun searchTitle() {
        assertEquals("Heat", PlayerLogic.searchTitle("EN - Heat (1995)"))
        assertEquals("Heat", PlayerLogic.searchTitle("  Heat [1995] "))
        assertEquals("The Matrix", PlayerLogic.searchTitle("4K-EN | The Matrix"))
        assertEquals("Up", PlayerLogic.searchTitle("Up"))
    }

    @Test fun tracks() {
        assertEquals("English", PlayerLogic.languageName("eng"))
        assertEquals("German", PlayerLogic.languageName("DE"))
        assertEquals("region tags fall back to the language", "English", PlayerLogic.languageName("en-US"))
        assertEquals("XX", PlayerLogic.languageName("xx"))
        assertEquals("", PlayerLogic.languageName(null))
        assertEquals("", PlayerLogic.languageName("und"))
        assertEquals("English, AAC", PlayerLogic.trackLabel(TrackInfo("eng", "", "audio/mp4a-latm")))
        assertEquals("English, Commentary, AC-3, 5.1", PlayerLogic.trackLabel(TrackInfo("en", "Commentary", "audio/ac3", 6)))
        assertEquals("a label that repeats the language is left out", "Spanish", PlayerLogic.trackLabel(TrackInfo("spa", "Spanish")))
        assertEquals("", PlayerLogic.trackLabel(TrackInfo()))
    }

    @Test fun streamInfo() {
        assertEquals("H.264", PlayerLogic.codecName("video/avc"))
        assertEquals("H.264", PlayerLogic.codecName("mpeg4 avc"))
        assertEquals("HEVC", PlayerLogic.codecName("video/hevc"))
        assertEquals("AAC", PlayerLogic.codecName("audio/mp4a-latm"))
        assertEquals("E-AC-3", PlayerLogic.codecName("audio/eac3"))
        assertEquals("AC-3", PlayerLogic.codecName("audio/ac3"))
        assertEquals("DTS", PlayerLogic.codecName("audio/vnd.dts"))
        assertEquals("", PlayerLogic.codecName("none"))
        assertEquals("WMV3", PlayerLogic.codecName("wmv3"))
        assertEquals("4.2 Mbps", PlayerLogic.bitrateText(4_249_000))
        assertEquals("850 kbps", PlayerLogic.bitrateText(850_400))
        assertEquals("", PlayerLogic.bitrateText(0))
        val rows = PlayerLogic.streamInfo(StreamFacts(1920, 1080, "video/avc", "audio/mp4a-latm", 5_000_000, 0, "hls"))
        assertEquals(listOf("1920 x 1080", "H.264", "AAC", "5.0 Mbps", "", "HLS"), rows)
        assertEquals(listOf("", "", "", "", "", ""), PlayerLogic.streamInfo(StreamFacts()))
    }

    @Test fun relayRules() {
        val relay = RelaySettings("http://10.0.0.5:8090", "k", "wx")
        assertTrue(PlayerLogic.relayApplies(relay, "wx", "vod", Kind.MOVIE))
        assertTrue(PlayerLogic.relayApplies(relay, "wx", "vod", Kind.EPISODE))
        assertTrue(PlayerLogic.relayApplies(relay, "wx", "live", Kind.LIVE))
        assertFalse("catch-up stays direct", PlayerLogic.relayApplies(relay, "wx", "catchup", Kind.LIVE))
        assertFalse("another source", PlayerLogic.relayApplies(relay, "other", "vod", Kind.MOVIE))
        assertFalse("no relay", PlayerLogic.relayApplies(null, "wx", "vod", Kind.MOVIE))
        assertTrue(PlayerLogic.relayEndedEarly(100, 3600))
        assertFalse(PlayerLogic.relayEndedEarly(3590, 3600))
        assertFalse("unknown length", PlayerLogic.relayEndedEarly(100, 0))
        assertTrue(PlayerLogic.relayAnswered(err(ErrorCode.NETWORK, "relay: HTTP 502")))
        assertFalse(PlayerLogic.relayAnswered(err(ErrorCode.NETWORK, "relay: no answer")))
    }

    // ---- the plan ------------------------------------------------------------------------------

    private val stop = PlayerAction.StopPlayer
    private fun stream(sid: String, offset: Int, mode: String, duration: Int = 3600) =
        RelayStream("http://relay/s/$sid/index.m3u8", "hls", offset, duration, mode, sid)

    /** Everything a list starts comes after everything it stops. */
    private fun assertStopsFirst(actions: List<PlayerAction>) {
        val firstStart = actions.indexOfFirst { it is PlayerAction.Direct || it is PlayerAction.RelayStart || it is PlayerAction.PlayRelay }
        val lastStop = actions.indexOfLast { it is PlayerAction.StopPlayer || it is PlayerAction.RelayStop }
        if (firstStart >= 0 && actions[firstStart] !is PlayerAction.PlayRelay) {
            assertTrue("the stream is released before a start: $actions", actions.indexOf(stop) in 0 until firstStart)
        }
        if (firstStart >= 0) assertTrue("stops come before starts: $actions", lastStop < firstStart)
    }

    @Test fun startsDirect() {
        val plan = PlaybackPlan("vod", relay = true)
        assertEquals(listOf(stop, PlayerAction.Direct(120)), plan.start(120))
        assertFalse(plan.onRelay)
        assertEquals(130, plan.position(130))
        assertEquals(7200, plan.duration(7200))
    }

    @Test fun movieErrorGoesToTheRelayThenCompat() {
        val plan = PlaybackPlan("vod", relay = true)
        plan.start(0)
        plan.playing()
        // The direct stream is released first, then the relay is asked from where the movie was.
        val toRelay = plan.error(StreamError.UNKNOWN, 300)
        assertEquals(listOf(stop, PlayerAction.RelayStart(300, "copy")), toRelay)
        assertStopsFirst(toRelay)
        assertTrue(plan.onRelay)
        assertEquals("while the relay loads, the position is what was asked", 300, plan.position(0))

        assertEquals(listOf<PlayerAction>(PlayerAction.PlayRelay(stream("s1", 300, "copy"))), plan.relayStarted(stream("s1", 300, "copy")))
        plan.playing()
        assertEquals("title position = offset + playlist time", 320, plan.position(20))
        assertEquals("the relay reports the title's length", 3600, plan.duration(90))

        // Copy errors: the session is stopped, then compat starts from the same place, once.
        val compat = plan.error(StreamError.UNKNOWN, 340)
        assertEquals(
            listOf(stop, PlayerAction.RelayStop("s1"), PlayerAction.Status(PlayerNote.COMPAT), PlayerAction.RelayStart(340, "compat")),
            compat,
        )
        assertStopsFirst(compat)
        plan.relayStarted(stream("s2", 340, "compat"))
        assertFalse(plan.compatWorked)
        plan.playing()
        assertTrue(plan.compatWorked)

        // Compat errors: one restart in the same mode, then the message.
        val again = plan.error(StreamError.NETWORK, 400)
        assertEquals(
            listOf(stop, PlayerAction.RelayStop("s2"), PlayerAction.Status(PlayerNote.RETRYING), PlayerAction.RelayStart(400, "compat")),
            again,
        )
        assertStopsFirst(again)
        plan.relayStarted(stream("s3", 400, "compat"))
        plan.playing()
        assertEquals(listOf(stop, PlayerAction.RelayStop("s3"), PlayerAction.Fail(StreamError.NETWORK)), plan.error(StreamError.NETWORK, 450))
        assertEquals("the position survives the end of the session", 450, plan.position(0))
    }

    @Test fun movieStallAndUndecodableGoToTheRelay() {
        val stalled = PlaybackPlan("vod", relay = true)
        stalled.start(60)
        assertEquals(listOf(stop, PlayerAction.RelayStart(60, "copy")), stalled.stalled(60))
        stalled.relayStarted(stream("s1", 60, "copy"))
        // A relayed stream that stalls gets compat too.
        assertEquals(
            listOf(stop, PlayerAction.RelayStop("s1"), PlayerAction.Status(PlayerNote.COMPAT), PlayerAction.RelayStart(60, "compat")),
            stalled.stalled(0),
        )

        val silent = PlaybackPlan("vod", relay = true)
        silent.start(0)
        silent.playing()
        assertEquals(listOf(stop, PlayerAction.RelayStart(12, "copy")), silent.undecodable(12))
        silent.relayStarted(stream("s1", 12, "copy"))
        silent.playing()
        // The relay's copy still can't be decoded (AC-3 on a device without it): compat converts it.
        assertEquals(
            listOf(stop, PlayerAction.RelayStop("s1"), PlayerAction.Status(PlayerNote.COMPAT), PlayerAction.RelayStart(15, "compat")),
            silent.undecodable(15),
        )
        silent.relayStarted(stream("s2", 15, "compat"))
        silent.playing()
        assertEquals(listOf<PlayerAction>(PlayerAction.OfferOthers), silent.undecodable(16))
    }

    @Test fun otherSourcesNeverUseTheRelay() {
        val plan = PlaybackPlan("vod", relay = false)
        plan.start(0)
        // Two retries with a fresh address, spaced, then the message.
        assertEquals(listOf(stop, PlayerAction.Status(PlayerNote.RETRYING), PlayerAction.Wait(1_000), PlayerAction.Direct(50)), plan.error(StreamError.NETWORK, 50))
        assertEquals(
            listOf(stop, PlayerAction.Status(PlayerNote.RETRYING), PlayerAction.Wait(2_000), PlayerAction.Direct(50)),
            plan.error(StreamError.NETWORK, 50),
        )
        assertEquals(listOf(stop, PlayerAction.Fail(StreamError.NETWORK)), plan.error(StreamError.NETWORK, 50))
        assertEquals(emptyList<PlayerAction>(), plan.stalled(50))
        assertEquals(listOf<PlayerAction>(PlayerAction.OfferOthers), plan.undecodable(50))
        assertFalse(plan.onRelay)

        val unsupported = PlaybackPlan("vod", relay = false)
        unsupported.start(0)
        assertEquals("a format problem isn't retried", listOf(stop, PlayerAction.Fail(StreamError.UNSUPPORTED)), unsupported.error(StreamError.UNSUPPORTED, 0))
    }

    @Test fun providerRefusalsStayDirect() {
        for (error in listOf(StreamError.AUTH, StreamError.REFUSED, StreamError.NOT_FOUND, StreamError.LIMIT)) {
            val plan = PlaybackPlan("vod", relay = true)
            plan.start(0)
            if (error == StreamError.REFUSED || error == StreamError.LIMIT) {
                assertEquals(listOf(stop, PlayerAction.Status(PlayerNote.RETRYING), PlayerAction.Wait(1_000), PlayerAction.Direct(0)), plan.error(error, 0))
                plan.error(error, 0)
            } else {
                assertEquals(listOf(stop, PlayerAction.Status(PlayerNote.RETRYING), PlayerAction.Direct(0)), plan.error(error, 0))
            }
            assertEquals("$error", listOf(stop, PlayerAction.Fail(error)), plan.error(error, 0))
            assertFalse(plan.onRelay)
        }
        val drm = PlaybackPlan("live", relay = true)
        drm.start(0)
        assertEquals(listOf(stop, PlayerAction.Fail(StreamError.DRM)), drm.error(StreamError.DRM, 0))
    }

    @Test fun wrongTypeIsTriedAsTheOtherOnce() {
        val plan = PlaybackPlan("vod", relay = true)
        plan.start(30)
        assertEquals(listOf(stop, PlayerAction.Direct(30, otherType = true)), plan.error(StreamError.UNSUPPORTED, 30, parse = true))
        // The other type didn't parse either: the fallback goes on.
        assertEquals(listOf(stop, PlayerAction.RelayStart(30, "copy")), plan.error(StreamError.UNSUPPORTED, 30, parse = true))
    }

    @Test fun liveRetriesDirectThenTheRelay() {
        var now = 0L
        val plan = PlaybackPlan("live", relay = true, clock = { now })
        plan.start(0)
        val retry = plan.error(StreamError.NETWORK, 0)
        assertEquals(listOf(stop, PlayerAction.Status(PlayerNote.RETRYING), PlayerAction.Wait(1_000), PlayerAction.Direct(0)), retry)
        assertStopsFirst(retry)
        now = 19_000
        val toRelay = plan.stalled(0)
        assertEquals(listOf(stop, PlayerAction.RelayStart(0, "live")), toRelay)
        assertStopsFirst(toRelay)
        plan.relayStarted(stream("L1", 0, "live", duration = 0))
        plan.playing()
        // The relayed channel drops: one restart, then the message.
        assertEquals(listOf(stop, PlayerAction.RelayStop("L1"), PlayerAction.Status(PlayerNote.RETRYING), PlayerAction.RelayStart(0, "live")), plan.ended(0))
        plan.relayStarted(stream("L2", 0, "live", duration = 0))
        assertEquals(listOf(stop, PlayerAction.RelayStop("L2"), PlayerAction.Fail(StreamError.NETWORK)), plan.error(StreamError.NETWORK, 0))

        // A format the device can't read skips the pointless second direct try.
        val ts = PlaybackPlan("live", relay = true)
        ts.start(0)
        assertEquals(listOf(stop, PlayerAction.RelayStart(0, "live")), ts.error(StreamError.UNSUPPORTED, 0))
    }

    private class Tuned(val plays: Boolean, val ms: Long, val requests: Int)

    /**
     * A tune while the provider is out for its first `outageMs`: every request before that fails
     * `answerMs` after it was sent, with HTTP `status` (0: no connection). The platform player
     * reports each failure at once, as `answerIsFinal` makes it do for a progressive stream.
     */
    private fun tune(outageMs: Long, status: Int, mode: String = "live", relay: Boolean = false, answerMs: Long = 60): Tuned {
        var now = 0L
        var requests = 0
        val plan = PlaybackPlan(mode, relay, clock = { now })
        var actions = plan.start(0)
        while (true) {
            assertStopsFirst(actions)
            for (action in actions) when (action) {
                is PlayerAction.Wait -> now += action.ms
                is PlayerAction.Direct -> {
                    requests++
                    now += answerMs
                    if (now >= outageMs) return Tuned(true, now, requests)
                }
                is PlayerAction.Fail, is PlayerAction.RelayStart -> return Tuned(false, now, requests)
                else -> {}
            }
            assertTrue(PlayerLogic.answerIsFinal(status, progressive = true, played = false))
            actions = plan.error(PlayerLogic.streamError(status, PlayerFault.NETWORK), 0)
        }
    }

    @Test fun shortOutagesAreRiddenOut() {
        for (status in listOf(0, 502, 503)) {
            for (mode in listOf("live", "vod", "catchup")) {
                for (outage in listOf(500L, 1_000L, 2_000L)) {
                    assertTrue("$status $mode $outage", tune(outage, status, mode).plays)
                }
            }
            // Down for good: said after about 3 s and three requests.
            val dead = tune(Long.MAX_VALUE, status)
            assertFalse(dead.plays)
            assertTrue("$status ${dead.ms}", dead.ms in 2_500..3_500)
            assertEquals(3, dead.requests)
            // The relay would meet the same outage, so it is asked only once the retries are used up.
            assertTrue(tune(2_000, status, "live", relay = true).plays)
            assertTrue(tune(2_000, status, "vod", relay = true).plays)
        }
        // A host that never answers isn't waited for three times over.
        assertEquals(2, tune(Long.MAX_VALUE, 0, answerMs = 8_000).requests)
    }

    @Test fun aSlotFreedLateIsWaitedFor() {
        for (status in listOf(403, 429, 458, 509)) {
            assertTrue("$status", tune(500, status).plays)
            assertTrue("$status", tune(2_000, status).plays)
            assertEquals("$status: a real refusal costs few requests", 3, tune(Long.MAX_VALUE, status).requests)
        }
        // These don't heal by waiting: one more ask with a fresh address, at once.
        for (status in listOf(401, 404, 410)) {
            val none = tune(Long.MAX_VALUE, status)
            assertEquals("$status", 2, none.requests)
            assertTrue("$status", none.ms < 500)
        }
    }

    @Test fun aDropIsAskedPastAtOnceThenSpaced() {
        var now = 0L
        val retries = StreamRetries { now }
        assertEquals(listOf(0L, 1_000L, 2_000L, null), List(4) { retries.next(StreamError.NETWORK, dropped = true) })
        retries.reset()
        // The provider may still count the stream that dropped.
        assertEquals(listOf(1_000L, 2_000L, null), List(3) { retries.next(StreamError.LIMIT, dropped = true) })
        retries.reset()
        assertEquals(1_000L, retries.next(StreamError.NETWORK))
        now = 5_000
        assertNull("the retries belong to the first failure", retries.next(StreamError.NETWORK))
        retries.reset()
        assertNull(retries.next(StreamError.UNSUPPORTED))
        assertNull(retries.next(StreamError.DRM))
    }

    @Test fun liveReconnectsAfterEachDrop() {
        var now = 0L
        val plan = PlaybackPlan("live", relay = false, clock = { now })
        plan.start(0)
        plan.playing()
        now = 60_000
        assertEquals(listOf(stop, PlayerAction.Status(PlayerNote.RETRYING), PlayerAction.Direct(0)), plan.ended(0))
        plan.playing()
        now = 120_000
        // It played for a minute again, so this drop gets its reconnect too.
        assertEquals(listOf(stop, PlayerAction.Status(PlayerNote.RETRYING), PlayerAction.Direct(0)), plan.error(StreamError.NETWORK, 0))
        plan.playing()
        now = 125_000
        // A stream that dies again within seconds isn't retried in a loop.
        assertEquals(listOf(stop, PlayerAction.Fail(StreamError.NETWORK)), plan.error(StreamError.NETWORK, 0))

        val stalls = PlaybackPlan("live", relay = false, clock = { now })
        stalls.start(0)
        assertEquals(listOf(stop, PlayerAction.Status(PlayerNote.RETRYING), PlayerAction.Direct(0)), stalls.stalled(0))
        assertEquals("without a relay a second stall keeps waiting", emptyList<PlayerAction>(), stalls.stalled(0))
    }

    @Test fun catchupStaysDirectAndEnds() {
        val plan = PlaybackPlan("catchup", relay = false)
        plan.start(0)
        plan.playing()
        assertNull("the programme is over", plan.ended(1800))
        assertEquals(emptyList<PlayerAction>(), plan.undecodable(5))
        val movie = PlaybackPlan("vod", relay = false)
        movie.start(0)
        assertNull(movie.ended(5400))
    }

    @Test fun relayStartFailures() {
        val plan = PlaybackPlan("vod", relay = true)
        plan.start(0)
        plan.error(StreamError.UNKNOWN, 200)
        // The relay couldn't convert it in copy mode: compat. The relay answered, so it holds nothing
        // of this app, and a wildcard stop could only end another device's session.
        val compat = plan.relayFailed(ErrorCode.NETWORK, answered = true)
        assertEquals(listOf(stop, PlayerAction.Status(PlayerNote.COMPAT), PlayerAction.RelayStart(200, "compat")), compat)
        assertStopsFirst(compat)
        // Giving up after an answered failure: the message, no stop.
        assertEquals(listOf(stop, PlayerAction.Fail(StreamError.NETWORK)), plan.relayFailed(ErrorCode.NETWORK, answered = true))
        assertEquals(200, plan.position(0))
        // Try again starts over direct; the ended session needs no second stop.
        assertEquals(listOf(stop, PlayerAction.Direct(200)), plan.start(200))

        val offline = PlaybackPlan("vod", relay = true)
        offline.start(0)
        offline.stalled(0)
        // Giving up says so at once; the stop of a start that never answered follows (a relay that
        // can't be reached is slow to refuse it).
        assertEquals(
            "a relay that can't be reached isn't asked twice",
            listOf(stop, PlayerAction.Fail(StreamError.NETWORK), PlayerAction.RelayStop("")),
            offline.relayFailed(ErrorCode.NETWORK, answered = false),
        )
    }

    @Test fun relayEarnsANewRestartAfterPlaying() {
        var now = 0L
        val live = PlaybackPlan("live", relay = true, clock = { now })
        live.start(0)
        live.error(StreamError.UNSUPPORTED, 0)
        live.relayStarted(stream("L1", 0, "live", duration = 0))
        live.playing()
        now = 60_000
        assertEquals(listOf(stop, PlayerAction.RelayStop("L1"), PlayerAction.Status(PlayerNote.RETRYING), PlayerAction.RelayStart(0, "live")), live.ended(0))
        live.relayStarted(stream("L2", 0, "live", duration = 0))
        live.playing()
        now = 120_000
        // It played for a minute again, so this drop gets its restart too.
        assertEquals(listOf(stop, PlayerAction.RelayStop("L2"), PlayerAction.Status(PlayerNote.RETRYING), PlayerAction.RelayStart(0, "live")), live.error(StreamError.NETWORK, 0))
        live.relayStarted(stream("L3", 0, "live", duration = 0))
        live.playing()
        now = 125_000
        // A session that dies again within seconds isn't restarted in a loop.
        assertEquals(listOf(stop, PlayerAction.RelayStop("L3"), PlayerAction.Fail(StreamError.NETWORK)), live.error(StreamError.NETWORK, 0))

        now = 0
        val movie = PlaybackPlan("vod", relay = true, startCompat = true, clock = { now })
        movie.start(0)
        movie.error(StreamError.UNKNOWN, 10)
        movie.relayStarted(stream("c1", 10, "compat"))
        movie.playing()
        now = 60_000
        assertEquals(listOf(stop, PlayerAction.RelayStop("c1"), PlayerAction.Status(PlayerNote.RETRYING), PlayerAction.RelayStart(70, "compat")), movie.stalled(70))
        movie.relayStarted(stream("c2", 70, "compat"))
        movie.playing()
        now = 120_000
        assertEquals(listOf(stop, PlayerAction.RelayStop("c2"), PlayerAction.Status(PlayerNote.RETRYING), PlayerAction.RelayStart(130, "compat")), movie.error(StreamError.NETWORK, 130))
        movie.relayStarted(stream("c3", 130, "compat"))
        movie.playing()
        now = 125_000
        assertEquals(listOf(stop, PlayerAction.RelayStop("c3"), PlayerAction.Fail(StreamError.NETWORK)), movie.error(StreamError.NETWORK, 135))
    }

    @Test fun relayEndingEarlyIsAnError() {
        val plan = PlaybackPlan("vod", relay = true)
        plan.start(0)
        plan.error(StreamError.UNKNOWN, 0)
        plan.relayStarted(stream("s1", 0, "copy"))
        plan.playing()
        assertEquals(
            listOf(stop, PlayerAction.RelayStop("s1"), PlayerAction.Status(PlayerNote.COMPAT), PlayerAction.RelayStart(900, "compat")),
            plan.ended(900),
        )
        plan.relayStarted(stream("s2", 900, "compat"))
        plan.playing()
        assertNull("the movie is over", plan.ended(3590))
    }

    @Test fun seeksInsideTheRelayPlaylistAreLocal() {
        val direct = PlaybackPlan("vod", relay = true)
        direct.start(0)
        assertEquals(listOf<PlayerAction>(PlayerAction.Seek(500)), direct.seek(500, 0))

        val plan = PlaybackPlan("vod", relay = true)
        plan.start(0)
        plan.error(StreamError.UNKNOWN, 600)
        plan.relayStarted(stream("s1", 600, "copy"))
        assertEquals("not while it loads", listOf(stop, PlayerAction.RelayStop("s1"), PlayerAction.RelayStart(650, "copy")), plan.seek(650, 0))
        plan.relayStarted(stream("s2", 650, "copy"))
        plan.playing()
        // 120 s of playlist: 650..770 of the title, less the 45 s at its growing end.
        assertEquals(listOf<PlayerAction>(PlayerAction.Seek(50)), plan.seek(700, 120))
        val ahead = plan.seek(740, 120)
        assertEquals(listOf(stop, PlayerAction.RelayStop("s2"), PlayerAction.RelayStart(740, "copy")), ahead)
        assertStopsFirst(ahead)
        plan.relayStarted(stream("s3", 740, "copy"))
        plan.playing()
        assertEquals("before the offset", listOf(stop, PlayerAction.RelayStop("s3"), PlayerAction.RelayStart(100, "copy")), plan.seek(100, 300))
        assertEquals(100, plan.position(0))
    }

    @Test fun stoppingEndsTheSessionOrItsPendingStart() {
        val plan = PlaybackPlan("vod", relay = true)
        assertEquals(listOf<PlayerAction>(stop), plan.stop())
        plan.start(0)
        plan.stalled(10)
        assertEquals("a start that hasn't answered is stopped too", listOf(stop, PlayerAction.RelayStop("")), plan.stop())
        assertEquals("only once", listOf<PlayerAction>(stop), plan.stop())

        plan.start(0)
        plan.stalled(10)
        plan.relayStarted(stream("s1", 10, "copy"))
        plan.playing()
        assertEquals(listOf(stop, PlayerAction.RelayStop("s1")), plan.stop(75))
        assertEquals(75, plan.position(0))
        // Starting again (the app came back) goes direct first.
        assertEquals(listOf(stop, PlayerAction.Direct(75)), plan.start(75))
        assertFalse(plan.onRelay)
    }

    @Test fun compatIsRememberedForTheTitle() {
        val plan = PlaybackPlan("vod", relay = true, startCompat = true)
        plan.start(0)
        assertEquals(listOf(stop, PlayerAction.RelayStart(40, "compat")), plan.error(StreamError.UNSUPPORTED, 40))
        plan.relayStarted(stream("s1", 40, "compat"))
        plan.playing()
        // Compat was the first attempt here, so its one restart is what is left.
        assertEquals(listOf(stop, PlayerAction.RelayStop("s1"), PlayerAction.Status(PlayerNote.RETRYING), PlayerAction.RelayStart(50, "compat")), plan.stalled(50))
    }

    @Test fun everyTransitionStopsBeforeItStarts() {
        val plan = PlaybackPlan("vod", relay = true)
        val all = ArrayList<List<PlayerAction>>()
        all += plan.start(0)
        all += plan.error(StreamError.UNSUPPORTED, 10, parse = true)
        all += plan.error(StreamError.UNKNOWN, 10)
        // The relay answers that start as failed: it holds nothing of this app any more.
        val answered = all.size
        all += plan.relayFailed(ErrorCode.NETWORK, answered = true)
        all += plan.relayStarted(stream("a", 10, "compat"))
        all += plan.seek(2000, 60)
        all += plan.relayStarted(stream("b", 2000, "compat"))
        all += plan.stalled(5)
        all += plan.relayStarted(stream("c", 2000, "compat"))
        all += plan.error(StreamError.NETWORK, 5)
        all += plan.start(2005)
        all += plan.stop()
        all.forEach { assertStopsFirst(it) }
        // And across the whole run: a relay start never follows a session that wasn't stopped.
        var open: String? = null
        var playerOpen = false
        for ((n, step) in all.withIndex()) for ((k, action) in step.withIndex()) {
            if (n == answered && k == 0) open = null
            when (action) {
                PlayerAction.StopPlayer -> playerOpen = false
                is PlayerAction.RelayStop -> open = null
                is PlayerAction.Direct -> {
                    assertNull("no relay session while a direct stream starts", open)
                    assertFalse(playerOpen)
                    playerOpen = true
                }
                is PlayerAction.RelayStart -> {
                    assertNull("no second relay session", open)
                    assertFalse("the direct stream is released before the relay is asked", playerOpen)
                    open = "pending"
                }
                is PlayerAction.PlayRelay -> open = action.stream.sid
                else -> {}
            }
        }
    }
}
