package com.philly.tsrustiptv.core

import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Port of roku/tests/relay.test.brs: the settings, and the catalog's relay calls over FakeHttp. */
class RelayTest {
    /** Builds Xtream-shaped addresses without a request, as the real provider will. */
    private object FakeXtream : UnsupportedProvider() {
        override val streamUrlIsLocal: Boolean get() = true

        override fun streamUrl(source: Source, request: StreamRequest, env: ProviderEnv): Outcome<StreamAddress> {
            val (folder, ext) = when (val item = request.item) {
                is Channel -> "live" to "ts"
                is Movie -> "movie" to item.ext
                is Episode -> "series" to item.ext.ifEmpty { "mp4" }
            }
            val url = "${source.server}/$folder/${source.username}/${source.password}/${request.item.id}.$ext"
            return Outcome.Ok(StreamAddress(url, streamFormat(url)))
        }
    }

    private val app = TestApp(ProviderRegistry(mapOf("xtream" to FakeXtream, "demo" to DemoProvider))).also {
        it.store.saveSource(Source(id = "wx", type = "xtream", name = "My Panel", server = "http://panel.example:8080", username = "demo", password = "secret"))
    }
    private val movie = Movie(id = "42", ext = "mkv")

    private fun code(o: Outcome<*>): ErrorCode? = o.errOrNull()?.code

    @Test fun settings() {
        val sources = app.store.sources()
        assertNull(Relay.config(null, sources))
        val cfg = Relay.config(RelayRaw(url = " http://10.0.0.5:8090// ", key = "k1", sourceName = "my panel"), sources)!!
        assertEquals(RelaySettings("http://10.0.0.5:8090", "k1", "wx"), cfg)
        assertEquals("wx", Relay.config(RelayRaw("https://r.example", "k", sourceId = "wx"), sources)!!.sourceId)
        assertNull("unknown id", Relay.config(RelayRaw("https://r.example", "k", sourceId = "nope", sourceName = "My Panel"), sources))
        assertNull("not xtream", Relay.config(RelayRaw("https://r.example", "k", sourceName = "Demo"), sources))
        assertNull("no key", Relay.config(RelayRaw("https://r.example", sourceId = "wx"), sources))
        assertNull("bad url", Relay.config(RelayRaw("ftp://r.example", "k", sourceId = "wx"), sources))
        assertEquals("copy", Relay.mode(null))
        assertEquals("compat", Relay.mode("compat"))
    }

    @Test fun calls() = runBlocking {
        val cat = app.catalog
        assertEquals("off without settings", ErrorCode.UNSUPPORTED, code(cat.relayStart("wx", Kind.MOVIE, movie)))
        assertEquals(0, app.http.calls.size)

        app.relay = RelaySettings("http://10.0.0.5:8090", "k 1", "wx")
        assertEquals("another source is refused", ErrorCode.UNSUPPORTED, code(cat.relayStart("demo", Kind.MOVIE, movie)))
        assertEquals("live has its own call", ErrorCode.UNSUPPORTED, code(cat.relayStart("wx", Kind.LIVE, movie)))
        assertEquals(0, app.http.calls.size)

        app.http.on("/start", body = """{"playlist":"/s/ab12/index.m3u8","offset":600,"duration":5400.5,"mode":"copy","sid":"ab12","audio":"aac"}""")
        val s = cat.relayStart("wx", Kind.MOVIE, movie, ss = 600, mode = "copy").getOrNull()!!
        assertEquals(RelayStream("http://10.0.0.5:8090/s/ab12/index.m3u8", "hls", 600, 5400, "copy", "ab12"), s)
        val call = app.http.calls[0]
        assertEquals(80000, call.opts.timeoutMs)
        assertEquals("http://10.0.0.5:8090/start?key=k%201&u=" + urlEncode("http://panel.example:8080/movie/demo/secret/42.mkv") + "&ss=600&mode=copy", call.url)

        app.http.on("/start", body = """{"playlist":"/s/cd34/index.m3u8"}""")
        val e = cat.relayStart("wx", Kind.EPISODE, Episode(id = "7"), ss = 30, mode = "compat").getOrNull()!!
        assertEquals("the sid comes from the playlist", "cd34", e.sid)
        assertEquals(30, e.offset)
        assertEquals("compat", e.mode)
        assertTrue(app.http.calls[1].url.contains(urlEncode("/series/demo/secret/7.mp4")))
        assertTrue(app.http.calls[1].url.endsWith("&mode=compat"))

        app.http.on("/start", body = """{"error":"probe"}""")
        assertEquals(ErrorCode.FORMAT, code(cat.relayStart("wx", Kind.MOVIE, movie)))
        app.http.fail("/start", ErrorCode.NETWORK, "timed out")
        val down = cat.relayStart("wx", Kind.MOVIE, movie).errOrNull()!!
        assertEquals(ErrorCode.NETWORK, down.code)
        assertEquals("relay: timed out", down.message)

        app.http.calls.clear()
        app.http.on("/ping", body = """{"ok":true}""")
        app.http.on("/stop", body = """{"ok":true}""")
        assertTrue(cat.relayPing("wx", "ab12").isOk)
        assertEquals("http://10.0.0.5:8090/ping?key=k%201&sid=ab12", app.http.calls[0].url)
        assertEquals(10000, app.http.calls[0].opts.timeoutMs)
        assertTrue(cat.relayStop("wx").isOk)
        assertEquals("http://10.0.0.5:8090/stop?key=k%201&sid=", app.http.calls[1].url)
        app.http.on("/ping", body = """{"ok":false}""")
        assertEquals(ErrorCode.NOT_FOUND, code(cat.relayPing("wx", "old")))
        app.http.on("/ping", status = 404, body = """{"ok":false}""")
        assertEquals("the relay answers 404 for an ended session", ErrorCode.NOT_FOUND, code(cat.relayPing("wx", "old")))
        app.http.on("/stop", status = 403, body = """{"error":"key"}""")
        assertEquals(ErrorCode.AUTH, code(cat.relayStop("wx", "ab12")))

        app.http.on("/start", body = """{"playlist":"/s/ef56/index.m3u8","mode":"live"}""")
        val live = cat.relayLive("wx", Channel(id = "13")).getOrNull()!!
        assertEquals("live", live.mode)
        val last = app.http.calls.last().url
        assertTrue(last.contains(urlEncode("/live/demo/secret/13.ts")))
        assertTrue(last.endsWith("&ss=0&mode=live"))
        assertEquals(ErrorCode.UNSUPPORTED, code(cat.relayLive("demo", Channel(id = "13"))))
    }
}
