package com.philly.tsrustiptv.core

import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The Streaming index build of a 200,000-title catalog in a fixed heap (contract B 4.7, success
 * criterion 3). Runs only in `:core:heapTest`, a JVM of 48 MB that stores strings two bytes per
 * character as Fire OS 6 does; `:core:test` leaves it out. The heap holds the test harness, the
 * store, the catalog writer and the build together, which is less than a quarter of what a Fire TV
 * app has left after the player's buffer.
 *
 * Two shapes, because each catches what the other cannot: four sources of 50,000 titles give the
 * merge work across sources, and one source of 200,000 titles fails a builder that holds a whole
 * source's copies (one source of the four-source catalog fits in 48 MB even then).
 */
class StreamingIndexHeapTest {
    @Test fun twoHundredThousandTitlesFromFourSourcesBuildInAFixedHeap() = heapCase("four sources", sources = 4, perSource = 50_000)

    @Test fun twoHundredThousandTitlesFromOneSourceBuildInAFixedHeap() = heapCase("one source", sources = 1, perSource = 200_000)

    private fun heapCase(label: String, sources: Int, perSource: Int) = runBlocking {
        // Under any other heap, or with one byte per character, the test would prove nothing, so it fails instead.
        assertTrue("run through :core:heapTest (48 MB heap)", Runtime.getRuntime().maxMemory() <= 52L shl 20)
        assertTrue(
            "run through :core:heapTest (-XX:-CompactStrings)",
            java.lang.management.ManagementFactory.getRuntimeMXBean().inputArguments.contains("-XX:-CompactStrings"),
        )

        val app = TestApp()
        val started = System.nanoTime()
        val large = StreamingFixtures.large(app, sources = sources, perSource = perSource, groups = 100, bigGroup = 5_000)
        val written = System.nanoTime()
        val report = StreamingFixtures.builder(app).build()
        val built = System.nanoTime()

        assertFalse("the build ran out of memory", report.outOfMemory)
        assertEquals(sources, report.partsBuilt)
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
            "heap test, $label: ${report.titles} titles, catalog written in ${(written - started) / 1_000_000} ms, " +
                "index built in ${(built - written) / 1_000_000} ms in a ${Runtime.getRuntime().maxMemory() / (1 shl 20)} MB heap",
        )
    }
}
