package com.philly.tsrustiptv.core

import kotlinx.serialization.json.JsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** Port of roku/tests/http-demo.test.brs, plus FakeHttp. */
class HttpDemoTest {
    @Test fun errorMapping() {
        assertEquals(ErrorCode.NETWORK, httpErrorFor(0, "Couldn't resolve host").code)
        assertTrue(httpErrorFor(0, "timeout").message.contains("timeout"))
        assertEquals(ErrorCode.AUTH, httpErrorFor(401).code)
        assertEquals(ErrorCode.AUTH, httpErrorFor(403).code)
        assertEquals(ErrorCode.NOT_FOUND, httpErrorFor(404).code)
        assertEquals(ErrorCode.LIMIT, httpErrorFor(429).code)
        assertEquals(ErrorCode.NETWORK, httpErrorFor(500).code)
    }

    @Test fun fakeHttpAnswersRoutesAndRecordsCalls() {
        val http = FakeHttp()
        http.on("/json", body = """{"a":[1,2]}""")
        http.on("/gone", status = 404, body = "gone")
        http.on("/text", body = "plain")
        http.fail("/down")

        val json = http.getJson("http://x/json?u=1", HttpOptions(userAgent = "UA", timeoutMs = 5000))
        assertTrue(json.ok)
        assertEquals(2, (json.data as JsonObject)["a"].arr().size)
        assertEquals("UA", http.calls[0].opts.userAgent)
        assertEquals(5000, http.calls[0].opts.timeoutMs)

        val gone = http.get("http://x/gone")
        assertFalse(gone.ok)
        assertEquals(404, gone.status)
        assertEquals("the body is kept for an error status", "gone", gone.body)
        assertEquals(ErrorCode.NOT_FOUND, gone.error?.code)

        assertEquals(ErrorCode.FORMAT, http.getJson("http://x/text").error?.code)
        assertEquals(ErrorCode.NETWORK, http.get("http://x/down").error?.code)
        assertEquals(ErrorCode.NETWORK, http.get("http://x/nowhere").error?.code)

        // The route added last wins.
        http.on("/text", body = "newer")
        assertEquals("newer", http.get("http://x/text").body)

        val dest = File(Fixtures.tempDir(), "sub/out.txt")
        var seen = 0L
        assertTrue(http.download("http://x/text", dest, onProgress = { read, _ -> seen = read }).ok)
        assertEquals("newer", dest.readText())
        assertEquals(5L, seen)
        http.onBytes("/bin", byteArrayOf(1, 2, 3))
        assertTrue(http.download("http://x/bin", dest).ok)
        assertEquals(3L, dest.length())
        assertFalse(http.download("http://x/gone", File(dest.parentFile, "no.txt")).ok)
        assertFalse(File(dest.parentFile, "no.txt").exists())
        assertEquals(9, http.calls.size)
    }

    @Test fun okHttpRefusesWhatIsNotAnAddressWithoutEchoingIt() {
        val res = OkHttpHttp(okhttp3.OkHttpClient()).get("not a url with secret")
        assertEquals(ErrorCode.FORMAT, res.error?.code)
        assertFalse(res.error!!.message.contains("secret"))
    }

    @Test fun demoFixtures() {
        val live = DemoProvider.live()
        assertEquals(3, live.size)
        for ((group, items) in live) {
            assertEquals(Kind.LIVE, group.kind)
            assertEquals(items.size, group.count)
            for (ch in items) {
                assertTrue(ch.url!!.startsWith("https://"))
                assertEquals(group.id, ch.groupId)
            }
        }
        assertEquals(7, live.sumOf { it.second.size })
        assertTrue(live[0].second[0].archive)
        assertEquals("hd", live[1].second[0].quality)
        for (mv in DemoProvider.movies().flatMap { it.second }) {
            assertEquals("mp4", streamFormat(mv.url!!))
            assertTrue(mv.poster.isNotEmpty())
        }
        val app = TestApp()
        val shows = DemoProvider.seriesList()[0].second
        assertEquals(2, shows.size)
        for (show in shows) {
            val info = DemoProvider.seriesInfo(demoSource(), show.id, app.env).getOrNull()!!
            assertTrue(info.seasons[0].episodes.isNotEmpty())
        }
        val progs = DemoProvider.programmes("d-l-1", 1700001000, 3)
        assertEquals(3, progs.size)
        assertEquals(0L, progs[0].start % 1800)
        assertTrue(progs[0].start <= 1700001000 && progs[0].stop > 1700001000)
        assertEquals(progs[0].stop, progs[1].start)
    }

    @Test fun demoSyncWritesThroughTheCacheAndReportsProgress() {
        val app = TestApp()
        var calls = 0
        val res = DemoProvider.sync(demoSource(), app.env) { _, _, _ -> calls++ }
        assertEquals(Counts(live = 7, movie = 7, series = 2), res.getOrNull())
        assertTrue(calls >= 3)
        assertEquals(2, app.cache.groups("demo", Kind.MOVIE)!!.size)
        assertNull(DemoProvider.movieInfo(demoSource(), "nope", app.env).getOrNull())
    }
}
