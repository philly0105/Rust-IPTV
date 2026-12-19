package com.philly.tsrustiptv.tv.ui.streaming

import org.junit.Assert.assertEquals
import org.junit.Test

/** The entrance's own clock: how far one frame moves it (Entrance.kt). */
class EntranceTest {
    private fun step(ms: Double): Float = entranceStep(1_000_000_000L, 1_000_000_000L + (ms * 1_000_000).toLong())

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
}
