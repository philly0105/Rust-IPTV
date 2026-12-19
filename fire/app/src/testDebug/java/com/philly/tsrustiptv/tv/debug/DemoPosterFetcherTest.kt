package com.philly.tsrustiptv.tv.debug

import com.philly.tsrustiptv.tv.debug.DemoPosterFetcher.Companion.scaleFor
import org.junit.Assert.assertEquals
import org.junit.Test

/** The sample's art is drawn at the size a request asks for (DemoPosterFetcher.scaleFor). */
class DemoPosterFetcherTest {
    @Test fun coversTheBox() {
        // A 110x165 dp card at 2x: 220x330 of a 360x540 poster, the same shape.
        assertEquals(330f / 540f, scaleFor(220, 330, 360, 540), 1e-6f)
        // A wide box takes the larger of the two scales, so a crop to fill leaves no gap.
        assertEquals(300f / 360f, scaleFor(300, 100, 360, 540), 1e-6f)
        assertEquals(0.5f, scaleFor(180, 100, 360, 540), 1e-6f)
        assertEquals(0.5f, scaleFor(100, 270, 360, 540), 1e-6f)
    }

    @Test fun neverAboveOne() {
        assertEquals(1f, scaleFor(720, 1080, 360, 540), 0f)
        assertEquals(1f, scaleFor(4000, 10, 360, 540), 0f)
    }

    @Test fun anUnsetSideIsIgnored() {
        assertEquals(0.5f, scaleFor(180, -1, 360, 540), 1e-6f)
        assertEquals(0.5f, scaleFor(-1, 270, 360, 540), 1e-6f)
        assertEquals(1f, scaleFor(-1, -1, 360, 540), 0f)
        assertEquals(1f, scaleFor(0, 0, 360, 540), 0f)
    }
}
