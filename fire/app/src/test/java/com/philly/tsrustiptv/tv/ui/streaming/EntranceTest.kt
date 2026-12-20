package com.philly.tsrustiptv.tv.ui.streaming

import com.philly.tsrustiptv.tv.ui.streaming.look.Entrances
import com.philly.tsrustiptv.tv.ui.streaming.look.Looks
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The entrance's own clock (Entrance.kt): how far a frame moves it, where it rests, how it ends. */
class EntranceTest {
    private fun step(ms: Double): Float = entranceStep(1_000_000_000L, 1_000_000_000L + (ms * 1_000_000).toLong())

    /** A clock and a frame source that advances by `ms` per call. */
    private class Run(duration: Int = 1000, rest: Float = 0.8f, reveal: Float = 0.8f, limit: Float = REST_LIMIT_MS) {
        val clock = EntranceClock(duration, rest, reveal, limit)
        var now = 5_000_000_000L
        var frames = 0

        init {
            clock.frame(now, false)
        }

        fun frame(ms: Double, whole: Boolean = false): EntranceClock {
            now += (ms * 1_000_000).toLong()
            frames++
            clock.frame(now, whole)
            return clock
        }

        /** Frames of `ms` until the phase changes from `phase`, at most `max`. */
        fun runWhile(phase: EntrancePhase, ms: Double, whole: Boolean = false, max: Int = 10_000) {
            var n = 0
            while (clock.phase == phase && n++ < max) frame(ms, whole)
        }
    }

    @Test fun aFrameOnTimeCountsInFull() {
        assertEquals(16.667f, step(16.667), 0.001f)
        assertEquals(50f, step(50.0), 0.001f)
    }

    @Test fun tenFramesASecondRunAtTrueLength() {
        // A frame at 10 fps lands on the sixth or seventh 60 Hz vsync: 100 to 117 ms apart.
        assertEquals(100f, step(100.0), 0.001f)
        assertEquals(116.7f, step(116.7), 0.01f)
        assertEquals(1100f, (1..11).sumOf { step(100.0).toDouble() }.toFloat(), 0.01f)
    }

    @Test fun aStallCountsAsOneStepAtMost() {
        assertEquals(ENTRANCE_STEP_MS, step(120.0), 0.001f)
        assertEquals(ENTRANCE_STEP_MS, step(3_000.0), 0.001f)
        assertEquals(ENTRANCE_STEP_MS, entranceStep(0L, Long.MAX_VALUE), 0.001f)
        // One stall uses up at most a tenth of the longest entrance (1,200 ms).
        assertEquals(true, ENTRANCE_STEP_MS <= 1200f / 10f)
    }

    @Test fun timeNeverRunsBackwards() {
        assertEquals(0f, step(0.0), 0.0f)
        assertEquals(0f, entranceStep(2_000_000_000L, 1_000_000_000L), 0.0f)
    }

    @Test fun itStartsAtOnce() {
        val run = Run()
        // The frame that composes the clock draws 0; the very next frame moves.
        assertEquals(0f, run.clock.progress, 0f)
        assertEquals(EntrancePhase.OPENING, run.clock.phase)
        // The page builds beneath the opening from the start.
        assertEquals(EntranceStage.OPENING, run.clock.stage)
        run.frame(16.0)
        assertEquals(0.016f, run.clock.progress, 0.0001f)
        assertEquals(EntranceStage.OPENING, run.clock.stage)
    }

    @Test fun aPageWholeBeforeTheRestPlaysStraightOnAtTheLooksOwnLength() {
        val run = Run(duration = 1000, rest = 0.8f, reveal = 0.8f)
        // The page was built beneath the opening: 63 frames of 16 ms are the 1000 ms, with no rest.
        while (run.clock.phase != EntrancePhase.DONE) {
            run.frame(16.0, whole = true)
            assertTrue("rested at frame ${run.frames}", run.clock.phase != EntrancePhase.RESTING)
        }
        assertEquals(63, run.frames)
        assertEquals(1f, run.clock.progress, 0f)
    }

    @Test fun aPageWholeForOneFrameAtTheRestStillRests() {
        val run = Run(duration = 1000, rest = 0.5f)
        repeat(24) { run.frame(20.0) }
        // The frame that reaches the rest is the first to report the page whole: one frame is not two.
        run.frame(20.0, whole = true)
        assertEquals(EntrancePhase.RESTING, run.clock.phase)
        assertEquals(0.5f, run.clock.progress, 0f)
        run.frame(20.0, whole = true)
        assertEquals(EntrancePhase.CLOSING, run.clock.phase)
    }

    @Test fun aLongFrameAtTheRestHoldsThePictureThere() {
        val run = Run(duration = 1000, rest = 0.5f)
        repeat(24) { run.frame(20.0, whole = true) }
        assertEquals(0.48f, run.clock.progress, 0.0001f)
        // Whole for long, but this frame came late: the hand-over does not start on it.
        run.frame(80.0, whole = true)
        assertEquals(EntrancePhase.RESTING, run.clock.phase)
        assertEquals(0.5f, run.clock.progress, 0f)
        run.frame(20.0, whole = true)
        assertEquals(EntrancePhase.CLOSING, run.clock.phase)
    }

    @Test fun itOpensToTheRestAndHoldsThereWhileThePageIsNotWhole() {
        val run = Run(duration = 1000, rest = 0.8f)
        run.runWhile(EntrancePhase.OPENING, 16.0)
        assertEquals(EntrancePhase.RESTING, run.clock.phase)
        assertEquals(EntranceStage.RESTING, run.clock.stage)
        // No step carries past the rest.
        assertEquals(0.8f, run.clock.progress, 0f)
        repeat(60) { run.frame(16.0) }
        assertEquals(EntrancePhase.RESTING, run.clock.phase)
        assertEquals(0.8f, run.clock.progress, 0f)
    }

    @Test fun aStallCannotJumpPastTheRest() {
        val run = Run(duration = 1000, rest = 0.1f)
        run.frame(3_000.0)
        assertEquals(EntrancePhase.RESTING, run.clock.phase)
        assertEquals(0.1f, run.clock.progress, 0f)
    }

    @Test fun theRestEndsOnceThePageHasBeenWholeForTwoFrames() {
        val run = Run(duration = 1000, rest = 0.5f)
        run.runWhile(EntrancePhase.OPENING, 20.0)
        run.frame(20.0, whole = true)
        assertEquals(EntrancePhase.RESTING, run.clock.phase)
        // A frame that is not whole starts the count again.
        run.frame(20.0, whole = false)
        run.frame(20.0, whole = true)
        assertEquals(EntrancePhase.RESTING, run.clock.phase)
        run.frame(20.0, whole = true)
        assertEquals(EntrancePhase.CLOSING, run.clock.phase)
        // The frame that ends the rest does not move the picture; the next one moves by its own time.
        assertEquals(0.5f, run.clock.progress, 0f)
        run.frame(20.0, whole = true)
        assertEquals(0.52f, run.clock.progress, 0.0001f)
    }

    @Test fun theRestEndsOnAQuietFrame() {
        val run = Run(duration = 1000, rest = 0.5f)
        run.runWhile(EntrancePhase.OPENING, 20.0)
        // Whole, but the frames are long: work is still landing, so the picture keeps resting.
        repeat(4) { run.frame(300.0, whole = true) }
        assertEquals(EntrancePhase.RESTING, run.clock.phase)
        run.frame(QUIET_MS.toDouble() + 1.0, whole = true)
        assertEquals(EntrancePhase.RESTING, run.clock.phase)
        run.frame(QUIET_MS.toDouble(), whole = true)
        assertEquals(EntrancePhase.CLOSING, run.clock.phase)
    }

    @Test fun theRestNeverOutlastsItsLimit() {
        val run = Run(duration = 1000, rest = 0.5f, limit = 2000f)
        run.runWhile(EntrancePhase.OPENING, 20.0)
        var rested = 0.0
        while (run.clock.phase == EntrancePhase.RESTING) {
            run.frame(250.0)
            rested += 250.0
            assertTrue("rested $rested ms", rested <= 2000.0)
        }
        assertEquals(2000.0, rested, 0.0)
        assertEquals(EntrancePhase.CLOSING, run.clock.phase)
        // Then it plays to the end over whatever the page has.
        run.runWhile(EntrancePhase.CLOSING, 20.0)
        assertEquals(EntrancePhase.DONE, run.clock.phase)
        assertEquals(1f, run.clock.progress, 0f)
    }

    @Test fun aFrameMovesItAtMostOneStepEitherSideOfTheRest() {
        val run = Run(duration = 1000, rest = 0.5f)
        run.frame(3_000.0)
        assertEquals(ENTRANCE_STEP_MS / 1000f, run.clock.progress, 0.0001f)
        run.runWhile(EntrancePhase.OPENING, 20.0)
        run.frame(20.0, whole = true)
        run.frame(20.0, whole = true)
        assertEquals(EntrancePhase.CLOSING, run.clock.phase)
        run.frame(5_000.0, whole = true)
        assertEquals(0.5f + ENTRANCE_STEP_MS / 1000f, run.clock.progress, 0.0001f)
    }

    @Test fun onTimeFramesPlayTheWholeLengthBesideTheRest() {
        val run = Run(duration = 1000, rest = 0.8f, reveal = 0.8f)
        // 50 frames of 16 ms open to 800 ms over a page not whole yet; two whole frames end the
        // rest; 13 more close it.
        run.runWhile(EntrancePhase.OPENING, 16.0)
        assertEquals(50, run.frames)
        run.runWhile(EntrancePhase.RESTING, 16.0, whole = true)
        assertEquals(52, run.frames)
        run.frame(16.0, whole = true)
        assertEquals(EntranceStage.SHOWING, run.clock.stage)
        run.runWhile(EntrancePhase.CLOSING, 16.0, whole = true)
        assertEquals(EntrancePhase.DONE, run.clock.phase)
        assertEquals(65, run.frames)
        assertEquals(EntranceStage.NONE, run.clock.stage)
    }

    @Test fun thePageIsCoveredUntilTheRevealPoint() {
        val run = Run(duration = 1000, rest = 0.6f, reveal = 0.7f)
        run.runWhile(EntrancePhase.OPENING, 20.0)
        run.frame(20.0, whole = true)
        run.frame(20.0, whole = true)
        assertEquals(EntranceStage.COVERED, run.clock.stage)
        while (run.clock.progress < 0.7f) {
            assertEquals(EntranceStage.COVERED, run.clock.stage)
            run.frame(20.0, whole = true)
        }
        assertEquals(EntranceStage.SHOWING, run.clock.stage)
    }

    @Test fun aKeyEndsItAnywhere() {
        val run = Run()
        run.frame(16.0)
        run.clock.stop()
        assertEquals(EntrancePhase.DONE, run.clock.phase)
        assertEquals(EntranceStage.NONE, run.clock.stage)
        val progress = run.clock.progress
        run.frame(16.0)
        assertEquals(progress, run.clock.progress, 0f)
    }

    @Test fun everyLookRestsBeforeItShowsThePage() {
        for (look in Looks.all) {
            val beats = Entrances.beats(look.id)
            val ms = look.entrance.durationMs
            // The host's own fade shows the page over the last FADE_MS, so a look shows it by then at the latest.
            val fade = 1f - FADE_MS / ms
            assertTrue("${look.id} rest ${beats.rest}", beats.rest > 0f)
            assertTrue("${look.id} rest ${beats.rest} after reveal ${beats.reveal}", beats.rest <= beats.reveal)
            assertTrue("${look.id} reveal ${beats.reveal} after the fade's start $fade", beats.reveal <= fade + 0.0001f)
            // At least half the choreography plays before the picture can rest for the page: the motion comes first.
            assertTrue("${look.id} rests at ${beats.rest}", beats.rest >= 0.5f)
        }
    }
}
