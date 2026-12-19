package com.philly.tsrustiptv.core

import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The Streaming index build of a 200,000-title catalog in a fixed heap (contract B 4.7, success
 * criterion 3). Runs only in `:core:heapTest`, a JVM of 48 MB; `:core:test` leaves it out. The heap
 * holds the test harness, the store, the catalog writer and the build together, which is less than a
 * quarter of what a Fire TV app has left after the player's buffer.
 */
class StreamingIndexHeapTest {
    @Test fun twoHundredThousandTitlesFromFourSourcesBuildInAFixedHeap() = runBlocking {
        // Under any other heap the test would prove nothing, so it fails instead.
        assertTrue("run through :core:heapTest (48 MB heap)", Runtime.getRuntime().maxMemory() <= 52L shl 20)

        val app = TestApp()
        val started = System.nanoTime()
        val large = StreamingFixtures.large(app, sources = 4, perSource = 50_000, groups = 100, bigGroup = 5_000)
        val written = System.nanoTime()
        val report = StreamingFixtures.builder(app).build()
        val built = System.nanoTime()

        assertFalse("the build ran out of memory", report.outOfMemory)
        assertEquals(4, report.partsBuilt)
        assertTrue(report.merged)
        assertEquals(200_000, large.sources.size * large.perSource)
        assertEquals(large.expectedTitles, report.titles)

        val (_, summary) = StreamingFiles.loadCurrent(app.cache)!!
        assertEquals(large.sources, summary.sources)
        val netflix = summary.services.first { it.id == ServiceId.NETFLIX.id }
        assertEquals(large.expectedNetflix, netflix.titles)
        assertEquals("the biggest service holds 40 % of the service titles", large.expectedTitles * 4 / 10, netflix.titles)
        assertEquals(large.expectedTitles, summary.services.sumOf { it.titles })
        assertEquals(netflix.titles, netflix.combos.sumOf { it.n })
        assertEquals(netflix.titles, netflix.orders.getValue(StreamingFiles.ORDER_ALL))

        // A second build finds nothing changed and reads no item file.
        assertEquals(BuildReport(0, 0, merged = false, titles = 0, outOfMemory = false), StreamingFixtures.builder(app).build())

        assertTrue("the build made no request", app.http.calls.isEmpty())
        // Counts and durations only.
        println(
            "heap test: ${report.titles} titles, catalog written in ${(written - started) / 1_000_000} ms, " +
                "index built in ${(built - written) / 1_000_000} ms in a ${Runtime.getRuntime().maxMemory() / (1 shl 20)} MB heap",
        )
    }
}
