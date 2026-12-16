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

    /** A lazy Xtream catalog of `sourceId` with these groups, as an on-demand sync leaves it. */
    private fun lazyCatalog(app: TestApp, sourceId: String) {
        val w = app.cache.beginSync(sourceId)
        w.putGroups(Kind.LIVE, listOf(Group("3", "UK | News", -1, Kind.LIVE)))
        w.putGroups(Kind.MOVIE, listOf(Group("1", "EN - Action", -1, Kind.MOVIE), Group("9", "AR - أف", -1, Kind.MOVIE)))
        w.putGroups(Kind.SERIES, listOf(Group("4", "EN - Series", -1, Kind.SERIES)))
        assertTrue(w.commit(Counts(live = -1, movie = -1, series = -1)) { it.copy(lazy = true) })
    }

    @Test fun search() = runBlocking {
        lazyCatalog(app, "wx")
        app.relay = RelaySettings("http://10.0.0.5:8090", "k 1", "wx")
        app.http.on("/search", body = """{"state":"ready","results":{
            "live":[{"stream_id":7,"name":"UK: Batman TV","category_id":"3"}],
            "movie":[
              {"stream_id":5,"name":"TOP - The Batman (2022)","category_id":"9","category_ids":["9","1"],"stream_icon":"http://i/5.jpg","container_extension":"mkv"},
              {"stream_id":6,"name":"AR - Batman","category_id":"9"},
              {"stream_id":8,"name":"Lost Batman","category_id":"77"},
              {"stream_id":5,"name":"TOP - The Batman (2022)","category_id":"1"}],
            "series":[{"series_id":2,"name":"EN - Batman: TAS","category_id":"4","cover":"http://i/s.jpg"}]}}""")
        val hits = app.catalog.search("the batman", 30).getOrNull()!!
        val call = app.http.calls.last().url
        assertEquals("http://10.0.0.5:8090/search?key=" + urlEncode("k 1") + "&u=" + urlEncode("http://panel.example:8080/player_api.php?username=demo&password=secret") + "&q=" + urlEncode("the batman") + "&limit=150", call)
        assertEquals("hidden, unknown and repeated entries left out", listOf(Kind.LIVE, Kind.MOVIE, Kind.SERIES), hits.map { it.kind })
        val movie = hits[1]
        assertEquals("next shown category", "EN - Action", movie.group)
        assertEquals(0, movie.groupIndex)
        assertEquals("wx|movie|5", movie.ref)
        assertEquals("http://i/5.jpg", (movie.item as Movie).poster)
        assertEquals("mkv", (movie.item as Movie).ext)
        assertTrue(!app.catalog.relayBuilding)

        app.http.on("/search", body = """{"state":"building"}""")
        assertTrue("building falls back to the local index", app.catalog.search("the batman", 30).isOk)
        assertTrue(app.catalog.relayBuilding)
        app.http.on("/index", body = """{"state":"ready","age":0}""")
        assertTrue(app.catalog.relayIndexReady())
        assertTrue(!app.catalog.relayBuilding)
        assertTrue(app.http.calls.last().url.startsWith("http://10.0.0.5:8090/index?key="))

        app.http.fail("/search")
        assertTrue("relay down falls back", app.catalog.search("the batman", 30).isOk)
        assertTrue(!app.catalog.relayBuilding)
    }

    /**
     * The account's real categories and relay answers (fixtures/xtream/netflix: names, ids and
     * categories only): every Netflix title the relay finds reaches Search under its Netflix
     * category.
     */
    @Test fun netflixTitles() = runBlocking {
        val w = app.cache.beginSync("wx")
        w.putGroups(Kind.LIVE, listOf(Group("3", "UK | News", -1, Kind.LIVE)))
        for ((kind, file) in listOf(Kind.MOVIE to "movie", Kind.SERIES to "series")) {
            val cats = XtreamProvider.categories(Fixtures.json("xtream/netflix/$file-categories.json"))
            w.putGroups(kind, cats.map { Group(it.id, it.name, -1, kind, lazy = true) })
        }
        assertTrue(w.commit(Counts(live = -1, movie = -1, series = -1)) { it.copy(lazy = true) })
        app.relay = RelaySettings("http://10.0.0.5:8090", "k", "wx")
        for (kind in listOf(Kind.MOVIE, Kind.SERIES)) {
            val names = app.catalog.groups("wx", kind).getOrNull()!!.map { it.name }
            assertTrue("$kind: NETFLIX KIDS listed", "NETFLIX KIDS" in names)
            assertTrue("$kind: NETFLIX ASIA listed", "NETFLIX ASIA" in names)
        }

        app.http.on("/search", body = Fixtures.text("xtream/netflix/relay-stranger-things.json"))
        val found = app.catalog.search("stranger things", 30).getOrNull()!!.associate { "${it.kind}|${it.name}" to it.group }
        assertEquals("NETFLIX  SERIES", found["series|NF - Stranger Things (2016) (US)"])
        assertTrue(found["series|4K-NF - Stranger Things (2016) (US)"]!!.startsWith("NETFLIX SERIES"))
        assertEquals("NETFLIX KIDS", found["series|NF - Stranger Things: Tales from '85 (2026) (US)"])
        assertEquals("NETFLIX DOCU-MOVIES", found["movie|NF - One Last Adventure: The Making of Stranger Things 5 (2026)"])

        app.http.on("/search", body = Fixtures.text("xtream/netflix/relay-squid-game.json"))
        val nf = app.catalog.search("squid game", 30).getOrNull()!!.count { it.name.startsWith("NF - ") || it.name.startsWith("4K-NF - ") }
        assertEquals("every Netflix row shown", 4, nf)
    }

    @Test fun fetchLater() = runBlocking {
        val real = TestApp()
        real.store.saveSource(Source(id = "wx", type = "xtream", name = "My Panel", server = "http://panel.example:8080", username = "demo", password = "secret"))
        lazyCatalog(real, "wx")
        real.http.on("action=get_vod_streams", body = """[{"stream_id":5,"name":"TOP - The Batman (2022)","category_id":"1"}]""")
        val idx = XtreamIndexer(real.catalog, real.store, real.cache, idleFor = { Long.MAX_VALUE })
        idx.fetchLater("wx", Kind.MOVIE, "1")
        idx.fetchLater("wx", Kind.MOVIE, "1")
        idx.stepLater()
        assertTrue("category fetched", real.http.calls.any { "action=get_vod_streams&category_id=1" in it.url })
        assertTrue(real.cache.hasItems("wx", Kind.MOVIE, 0))
        assertEquals("title now in the index", 1, real.catalog.itemsByRef("wx", Kind.MOVIE, listOf("5")).getOrNull()!!.size)
        val calls = real.http.calls.size
        idx.stepLater()
        assertEquals("queued once", calls, real.http.calls.size)
    }
}
