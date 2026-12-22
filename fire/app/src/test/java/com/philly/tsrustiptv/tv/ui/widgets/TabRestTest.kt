package com.philly.tsrustiptv.tv.ui.widgets

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** How long the tab bar waits before it opens the tab focus moved to, by the presses before it. */
class TabRestTest {
    /** The rest after each of the presses made at `times`, in milliseconds. */
    private fun rests(vararg times: Long): List<Long> {
        val rest = TabRest()
        return times.map {
            rest.onStep(it)
            rest.ms
        }
    }

    @Test fun aLonePressOpensItsTabSoon() {
        assertEquals(listOf(200L), rests(5_000))
        assertEquals("the first press after start", listOf(200L), rests(0))
        assertEquals("presses with a pause between them", listOf(200L, 200L), rests(5_000, 7_000))
    }

    @Test fun walkingTheBarOpensNoTabOnTheWay() {
        val times = longArrayOf(5_000, 5_300, 5_600, 5_950, 6_250)
        val rests = rests(*times)
        for (i in 1 until times.size - 1) assertTrue("press $i", times[i] + rests[i] > times[i + 1])
    }

    @Test fun aHeldKeyOpensNoTabAfterItsFirst() {
        // The first repeat comes after 400 ms, the others every 50.
        assertEquals(listOf(200L, 450L, 450L, 450L), rests(5_000, 5_400, 5_450, 5_500))
    }
}
