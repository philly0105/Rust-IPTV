package com.philly.tsrustiptv.core

import com.philly.tsrustiptv.core.ProviderFakes.code
import com.philly.tsrustiptv.core.ProviderFakes.j
import com.philly.tsrustiptv.core.ProviderFakes.queryParam
import com.sun.net.httpserver.HttpServer
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test
import java.io.ByteArrayOutputStream
import java.io.File
import java.net.InetSocketAddress
import java.util.zip.GZIPOutputStream

/**
 * Port of roku/tests/xtream.test.brs: URL building, lenient readers, base64 guide text,
 * normalisation, and a whole sync, details and account against the fixtures of
 * roku/tests/fixtures/xtream.
 */
class XtreamTest {
    private val xt = XtreamProvider
    private val none: JsonElement? = null

    @Before fun noRetryPause() {
        XtreamProvider.retryDelayMs = 0
    }

    private fun source(id: String = "xt1") =
        Source(id = id, type = "xtream", server = "http://panel.example:8080/", username = " demo ", password = "p@ss/w")

    private fun p(v: String) = JsonPrimitive(v)
    private fun p(v: Number) = JsonPrimitive(v)

    @Test fun servers() {
        val cases = listOf(
            " https://example.com/ " to "https://example.com",
            "https://example.com/base/" to "https://example.com/base",
            "https://example.com/get.php?username=user&password=pass&type=m3u_plus" to "https://example.com",
            "https://example.com/base/player_api.php?username=user&password=pass" to "https://example.com/base",
            "http://Example.com:8080//" to "http://example.com:8080",
            "http://h:8080/PLAYER_API.PHP" to "http://h:8080",
            "h.example:25461" to "http://h.example:25461",
            "h:8080/get.php" to "http://h:8080",
            "http://h/a/b/get.php/" to "http://h/a/b",
            "http://h:80/x#frag" to "http://h/x",
        )
        for ((raw, want) in cases) assertEquals("server $raw", want, xt.normalizeServer(raw))
        for (bad in listOf("", "   ", "ftp://example.com", "file://example.com/portal", "http://u:p@example.com")) {
            assertEquals("bad server $bad", "", xt.normalizeServer(bad))
        }
        var s = source()
        val cfg = xt.config(s).getOrNull()!!
        assertEquals("demo", cfg.user)
        assertEquals("the password is sent as typed", "p@ss/w", cfg.pass)
        assertEquals("VLC/3.0.18 LibVLC/3.0.18", cfg.ua)
        s = s.copy(userAgent = "MyPlayer/1.0")
        assertEquals("MyPlayer/1.0", xt.config(s).getOrNull()!!.ua)
        assertEquals(ErrorCode.AUTH, code(xt.config(s.copy(password = "  "))))
        assertEquals(ErrorCode.FORMAT, code(xt.config(s.copy(password = "p", server = "not a url at all"))))
    }

    @Test fun urls() {
        var cfg = XtreamProvider.Config("http://h:8080/base", "demo", "p@ss/w")
        assertEquals("http://h:8080/base/live/demo/p%40ss%2Fw/101.m3u8", xt.streamPath(cfg, "live", "101", "m3u8"))
        cfg = XtreamProvider.Config("http://h:8080/base", "u", "p")
        assertEquals("http://h:8080/base/movie/u/p/201.mkv", xt.streamPath(cfg, "movie", "201", "mkv"))
        assertEquals("http://h:8080/base/series/u/p/3001.mp4", xt.streamPath(cfg, "series", "3001", "mp4"))
        assertEquals("http://h:8080/base/timeshift/u/p/1/2026-10-11:02-30/101.m3u8", xt.timeshiftUrl(cfg, 0, "2026-10-11:02-30", "101", "m3u8"))
        cfg = XtreamProvider.Config("http://h:8080/base", "u", " p ")
        assertEquals("password spaces kept", "http://h:8080/base/live/u/%20p%20/101.ts", xt.streamPath(cfg, "live", "101", "ts"))
        assertEquals("a-b_c.d~e!$'()*", xt.encodeSegment("a-b_c.d~e!$'()*"))
        assertEquals("a%20b%2Bc%3Ad", xt.encodeSegment("a b+c:d"))
        assertEquals("%C3%A9", xt.encodeSegment("é"))
        assertEquals(
            "http://h/player_api.php?username=u%20s&password=a%26b&action=get_vod_info&vod_id=9",
            xt.apiUrl(XtreamProvider.Config("http://h", "u s", "a&b"), "get_vod_info", listOf("vod_id" to "9")),
        )
        assertEquals("http://h/player_api.php?username=u&password=p", xt.apiUrl(XtreamProvider.Config("http://h", "u", "p"), ""))
        assertEquals("http://panel.example:8080/xmltv.php?username=demo&password=p%40ss%2Fw", xt.xmltvUrl(source()))
        assertEquals("", xt.xmltvUrl(source().copy(server = "")))

        val t0 = Xt.epoch(2026, 10, 11, 23, 5, 0, "")
        assertEquals("2026-10-11:23-05", xt.catchupStamp(t0, 0))
        assertEquals("2026-10-12:01-05", xt.catchupStamp(t0, 7200))
        assertEquals("2026-10-11:18-05", xt.catchupStamp(t0, -18000))
        assertEquals("an absurd offset counts as none", "2026-10-11:23-05", xt.catchupStamp(t0, 999999))

        assertEquals("mkv", Xt.cleanExt(" .MKV "))
        assertEquals("", Xt.cleanExt(""))
        assertEquals("", Xt.cleanExt("m p4"))
        assertEquals("", Xt.cleanExt(none))
        assertEquals("", Xt.cleanExt("abcdefghi"))
        // Fire TV asks live as MPEG-TS; catch-up keeps the Roku order.
        assertEquals("ts", xt.liveExtension(emptyList()))
        assertEquals("ts", xt.liveExtension(listOf("ts", "m3u8")))
        assertEquals("m3u8", xt.liveExtension(listOf("M3U8")))
        assertEquals("rtmp", xt.liveExtension(listOf("rtmp")))
        assertEquals("m3u8", xt.catchupExtension(emptyList()))
        assertEquals("m3u8", xt.catchupExtension(listOf("ts", "m3u8")))
        assertEquals("ts", xt.catchupExtension(listOf("TS")))
        assertEquals("rtmp", xt.catchupExtension(listOf("rtmp")))
    }

    /** The checks made by hand for every row answer as the patterns they stand in for. */
    @Test fun handChecksAnswerAsTheirPatterns() {
        val random = java.util.Random(5)
        fun text(alphabet: String, max: Int): String = buildString { repeat(random.nextInt(max + 1)) { append(alphabet[random.nextInt(alphabet.length)]) } }
        var numbers = 0
        repeat(200_000) {
            val s = text("+-..eE0123456789 a", 7)
            val expected = Xt.floatText.matches(s)
            if (expected) numbers++
            assertEquals(s, expected, Xt.isFloatText(s))
        }
        assertTrue("$numbers numbers among them", numbers > 5000)
        for (s in listOf("7.5", "7.", ".5", "-0", "+1e9", "1E-3", "", ".", "e5", "1e", "1e+", "--1", "1.2.3", "٣", "7.5\n")) assertEquals(s, Xt.floatText.matches(s), Xt.isFloatText(s))

        val separator = Regex("^\\s*[#=*~_]{3,}|[#=*~_]{3,}\\s*$")
        var headings = 0
        repeat(100_000) {
            val s = text("#=*~_  \taB1", 9)
            val expected = separator.containsMatchIn(s)
            if (expected) headings++
            assertEquals(s, expected, isSeparatorName(s))
        }
        assertTrue("$headings headings among them", headings > 5000)

        for (s in listOf("", "201", " 19", "2019", "2019-05-01", "01/05/1999", "x2019", "20190", "N/A", "0000-00-00", " 2019 ")) {
            assertEquals(s, Regex("(?:^|[^0-9])((?:19|20)[0-9]{2}|2100)(?=[^0-9]|$)").find(s.trim())?.groupValues?.get(1)?.toIntOrNull() ?: 0, Xt.year(s))
        }
    }

    @Test fun readers() {
        assertEquals("101", Xt.s(p(101)))
        assertEquals("", Xt.s(p("  ")))
        assertEquals("1", Xt.s(JsonPrimitive(true)))
        assertEquals("", Xt.s(j("[1]")))
        assertEquals(12, Xt.i(p("12")))
        assertEquals(12, Xt.i(p("12.0")))
        assertEquals(0, Xt.i(p("")))
        assertEquals(0, Xt.i(p("N/A")))
        assertEquals(7.5, Xt.f("7,5"), 0.0001)
        assertEquals(0.0, Xt.f("N/A"), 0.0)
        assertTrue(Xt.b(p("1")))
        assertFalse(Xt.b(p(0)))
        assertTrue(Xt.b(p("TRUE")))
        assertFalse(Xt.b(p("no")))
        assertEquals(1, Xt.list(j("""{"0": {"a": 1}}""")).size)
        assertEquals(0, Xt.list(none).size)
        assertEquals(0, Xt.list(JsonPrimitive(false)).size)
        assertEquals(listOf("a", "2"), Xt.strings(j("""["a", 2, null, ""]""")))
        assertEquals(listOf("a.jpg"), Xt.strings(p("a.jpg")))
        assertEquals("https://a/b.jpg", Xt.firstHttp(j("""["", "x.jpg", "https://a/b.jpg"]""")))

        assertEquals(1700000000L, Xt.secs("1700000000"))
        assertEquals(1700000000L, Xt.secs("1700000000123"))
        assertEquals(1700000000L, Xt.secs(p(1700000000123)))
        assertEquals(0L, Xt.secs("soon"))
        assertEquals(0L, Xt.secs(p(-5)))
        assertEquals(1577923200L, Xt.whenSecs(p("2020-01-02")))

        assertEquals(1700000000L, Xt.parseDate("2023-11-14 22:13:20"))
        assertEquals(1700000000L, Xt.parseDate("2023-11-14T22:13:20Z"))
        assertEquals(1700000000L, Xt.parseDate("2023-11-14T23:13:20+01:00"))
        assertEquals(1700000000L, Xt.parseDate("2023-11-14T17:43:20-0430"))
        assertEquals(1699999980L, Xt.parseDate("2023-11-14 22:13"))
        assertEquals(1577923200L, Xt.parseDate("2020-01-02"))
        assertEquals(1700000000L, Xt.parseDate("14.11.2023 22:13:20"))
        assertEquals(0L, Xt.parseDate("0000-00-00 00:00:00"))
        assertEquals(0L, Xt.parseDate("nope"))
        assertEquals(0L, Xt.parseDate("2023-13-01"))

        assertEquals(3600L, xt.serverOffset(p(1700000000), p("2023-11-14 23:13:20")))
        assertEquals(0L, xt.serverOffset(p(1700000000), p("2023-11-14 22:13:41")))
        assertEquals(-19800L, xt.serverOffset(p(1700000000), p("2023-11-14 16:43:20")))
        assertEquals(0L, xt.serverOffset(none, p("2023-11-14 23:13:20")))
        assertEquals(0L, xt.serverOffset(p(1700000000), p("junk")))

        assertEquals(2019, Xt.year("2019-05-01"))
        assertEquals(1999, Xt.year("01/05/1999"))
        assertEquals(0, Xt.year("12345"))
        assertEquals(2004, Xt.yearOf(p(2004)))
        assertEquals(5405, Xt.duration("01:30:05"))
        assertEquals(90, Xt.duration("1:30"))
        assertEquals(5700, Xt.duration("95 min"))
        assertEquals(0, Xt.duration(""))
        assertEquals(0, Xt.duration("1:-30"))
        assertEquals("7", Xt.ratingText(p("N/A"), p("3.5")))
        assertEquals("8.3", Xt.ratingText(p("8.25")))
        assertEquals("10", Xt.ratingText(p(12)))
        assertEquals("", Xt.ratingText(p(""), p("")))
        assertEquals("Al Pacino, Robert De Niro", Xt.nameList("Al Pacino, Robert De Niro; al pacino,  ", 30))
        assertEquals("a, b", Xt.nameList("a,b,c", 2))
        assertEquals("Action, Crime, Drama", Xt.genres("Action / Crime|Drama"))
    }

    @Test fun base64() {
        assertEquals("Morning News", Xt.b64Text("TW9ybmluZyBOZXdz"))
        assertEquals("Morning News", Xt.b64Text("TW9ybmluZyBOZXdz\n"))
        assertEquals("Café", Xt.b64Text("Q2Fmw6k"))
        assertEquals("Café", Xt.b64Text("Q2Fmw6k="))
        assertEquals("Plain title!", Xt.b64Text("Plain title!"))
        assertEquals("Morning News", Xt.b64Text("TW9ybmlu\r\nZyBOZXdz"))
        assertEquals("Morning News", Xt.b64Text("Morning News"))
        assertEquals("binary stays as it is", "AAEC", Xt.b64Text("AAEC"))
        assertEquals("bad UTF-8 stays as it is", "News", Xt.b64Text("News"))
        assertEquals("", Xt.b64Text("  "))
        assertEquals("", Xt.b64Text(none))
        assertEquals("abcde", Xt.b64Text("abcde"))
        assertEquals("TR", Xt.b64Text("TR"))
    }

    @Test fun items() {
        var rows = Fixtures.json("xtream/live-streams-1.json") as JsonArray
        var ch = xt.liveItem(rows[0], "1")!!
        assertEquals("101", ch.id)
        assertEquals(1, ch.num)
        assertEquals("http://logos.example/bbc1.png", ch.logo)
        assertEquals("bbc1.uk", ch.epgId)
        assertTrue(ch.archive)
        assertEquals(3, ch.archiveDays)
        assertEquals("hd", ch.quality)
        assertNull("no address is stored", ch.url)
        ch = xt.liveItem(rows[1], "1")!!
        assertEquals("102", ch.id)
        assertEquals("", ch.logo)
        assertFalse(ch.archive)
        assertEquals("1", xt.itemCategory(rows[1].obj()))
        assertTrue(xt.inCategory(rows[1].obj(), "4"))
        assertNull(xt.liveItem(rows[2], "1"))
        assertNull(xt.liveItem(rows[3], "1"))
        rows = Fixtures.json("xtream/live-streams-2.json") as JsonArray
        ch = xt.liveItem(rows[0], "2")!!
        assertEquals("archive clamped", 366, ch.archiveDays)
        assertEquals("a relative logo is dropped", "", ch.logo)
        assertEquals("fhd", ch.quality)
        assertEquals("an archive without depth is a day", 1, xt.liveItem(rows[2], "2")!!.archiveDays)
        assertEquals("0", xt.itemCategory(j("""{"name": "x"}""").obj()))

        val vods = Fixtures.json("xtream/vod-streams.json") as JsonArray
        var mv = xt.movieItem(vods[0], "10")!!
        assertEquals("Film A (2019)", mv.name)
        assertEquals("7", mv.rating)
        assertEquals("mkv", mv.ext)
        assertEquals("2019", mv.year)
        assertEquals(1700000000L, mv.added)
        assertEquals("http://posters.example/a.jpg", mv.poster)
        mv = xt.movieItem(vods[1], "99")!!
        assertEquals("Film B", mv.name)
        assertEquals("https://posters.example/b.jpg", mv.poster)
        assertEquals("7.3", mv.rating)
        assertEquals("mp4", mv.ext)
        assertEquals(1577923200L, xt.movieItem(vods[3], "98")!!.added)
        val shows = Fixtures.json("xtream/series.json") as JsonArray
        var sr = xt.seriesItem(shows[0], "20")!!
        assertEquals("401", sr.id)
        assertEquals("2018", sr.year)
        assertEquals("8.2", sr.rating)
        assertEquals(1700000000L, sr.added)
        sr = xt.seriesItem(shows[1], "0")!!
        assertEquals("Second Show", sr.name)
        assertEquals("2021", sr.year)

        val cats = xt.categories(Fixtures.json("xtream/live-categories.json"))
        assertEquals("duplicates and id-less ones dropped", 3, cats.size)
        assertEquals("2", cats[1].id)
        assertEquals("Category 3", cats[2].name)
        assertEquals(2, xt.categories(Fixtures.json("xtream/vod-categories.json")).size)
        assertEquals(0, xt.categories(null).size)
    }

    @Test fun epg() {
        val listings = Fixtures.json("xtream/short-epg.json").obj()["epg_listings"]
        val progs = xt.mapEpg(listings, 3600, 10)
        assertEquals(3, progs.size)
        assertEquals(1700001000L, progs[0].start)
        assertEquals("Morning News", progs[0].title)
        assertEquals(1700002800L, progs[0].stop)
        assertEquals("Today's headlines.", progs[0].desc)
        assertEquals("a duplicate start keeps the first", "Next Show", progs[1].title)
        assertEquals("local time moved by the offset", 1700004600L, progs[2].start)
        assertEquals(1700006400L, progs[2].stop)
        assertEquals("Plain title!", progs[2].title)
        assertEquals("Not base64 at all.", progs[2].desc)
        assertEquals(2, xt.mapEpg(listings, 3600, 2).size)
        assertEquals(0, xt.mapEpg(JsonPrimitive("nope"), 0, 4).size)
    }

    @Test fun sync() {
        val app = TestApp()
        val panel = FakePanel(app.http)
        val s = source()
        var reports = 0
        val stages = HashSet<String>()
        val res = xt.sync(s, app.env) { stage, _, _ ->
            reports++
            stages.add(stage)
        }
        // On demand: live and movies get their category lists only (-1: not counted yet); series
        // has no categories, so its whole list comes now.
        assertEquals(Counts(live = -1, movie = -1, series = 2), res.getOrNull())
        assertEquals(true, app.cache.meta(s.id)!!.lazy)
        assertTrue(reports >= 4)
        assertTrue(stages.containsAll(listOf("connect", "live", "movie", "series")))

        val first = panel.calls[0]
        assertEquals("the account comes first", "", queryParam(first.url, "action"))
        assertEquals("VLC/3.0.18 LibVLC/3.0.18", first.opts.userAgent)
        assertEquals("demo", queryParam(first.url, "username"))
        assertEquals(0, panel.callsTo("get_live_streams"))
        assertEquals(0, panel.callsTo("get_vod_streams"))
        assertEquals(1, panel.callsTo("get_series"))

        var groups = app.cache.groups(s.id, Kind.LIVE)!!
        assertEquals(3, groups.size)
        assertEquals("News", groups[0].name)
        assertEquals(-1, groups[0].count)
        assertEquals(true, groups[0].lazy)
        assertEquals(1, groups[1].index)
        assertNull("no items before opening", app.cache.items(s.id, Kind.LIVE, 1))

        val items = xt.loadGroup(s, Kind.LIVE, 1, app.env).getOrNull()!!
        // Groups are fetched one by one, so a channel the panel lists in two categories is in both.
        assertEquals(listOf("201", "101", "202"), items.map { it.id })
        assertEquals("2", items[0].groupId)
        assertEquals(1, panel.callsTo("get_live_streams"))
        assertEquals(3, app.cache.groups(s.id, Kind.LIVE)!![1].count)
        assertEquals(3, app.cache.items(s.id, Kind.LIVE, 1)!!.size)
        assertEquals("an empty category", 0, xt.loadGroup(s, Kind.LIVE, 2, app.env).getOrNull()!!.size)
        assertEquals(ErrorCode.NOT_FOUND, code(xt.loadGroup(s, Kind.LIVE, 9, app.env)))

        // The panel ignores category_id for movies: one answer fills every movie group.
        assertTrue(xt.loadGroup(s, Kind.MOVIE, 0, app.env).isOk)
        assertEquals(1, panel.callsTo("get_vod_streams"))
        groups = app.cache.groups(s.id, Kind.MOVIE)!!
        assertEquals("Uncategorized", groups.last().name)
        assertEquals(2, app.cache.items(s.id, Kind.MOVIE, groups.size - 1)!!.size)
        assertNotNull(app.cache.items(s.id, Kind.MOVIE, 1))
        groups = app.cache.groups(s.id, Kind.SERIES)!!
        assertEquals(1, groups.size)
        assertEquals("The Show", app.cache.items(s.id, Kind.SERIES, 0)!![0].name)

        val meta = xt.meta(app.cache, s.id)
        assertEquals(3600L, meta.offset)
        assertEquals(listOf("m3u8", "ts", "rtmp"), meta.formats)
        assertTrue(app.cache.hasCatalog(s.id))
        for (c in panel.calls) assertTrue(c.url.startsWith("http://panel.example:8080/player_api.php"))

        // A refresh where the movie categories come back as a login page keeps the last movies.
        panel.reset()
        panel.bodies["get_vod_categories"] = "<html><body>Please log in</body></html>"
        val again = xt.sync(s, app.env) { _, _, _ -> }.getOrNull()!!
        assertEquals(4, again.movie)
        assertEquals(3, app.cache.groups(s.id, Kind.MOVIE)!!.size)
        assertEquals("a loaded live group is kept", 3, app.cache.items(s.id, Kind.LIVE, 1)!!.size)
        assertEquals(3, app.cache.groups(s.id, Kind.LIVE)!![1].count)
        assertEquals(0, panel.callsTo("get_vod_streams"))
        assertEquals("kept groups stay in the search index", 1, app.cache.findByIds(s.id, Kind.LIVE, listOf("201")).size)
    }

    /** Item lists are read a row at a time from a file, and still as leniently as a whole answer. */
    @Test fun listAnswersReadLeniently() {
        val app = TestApp()
        val panel = FakePanel(app.http)
        var n = 0
        fun seriesOf(body: String): Int? {
            val s = source("lenient${n++}")
            panel.bodies["get_series"] = body
            val counts = xt.sync(s, app.env) { _, _, _ -> }.getOrNull()!!
            assertFalse("the answer's file is gone", app.cache.file(s.id, "xt-list.tmp").exists())
            return counts.series.takeIf { it >= 0 }
        }
        val rows = Fixtures.json("xtream/series.json") as JsonArray
        assertEquals(2, seriesOf(rows.toString()))
        assertEquals("an object keyed by index", 2, seriesOf("""{"0": ${rows[0]}, "1": ${rows[1]}}"""))
        assertEquals("a byte order mark", 2, seriesOf("﻿  $rows\n"))
        assertEquals("false is an empty list", 0, seriesOf("false"))
        assertEquals("a lone string too", 0, seriesOf("\"none\""))
        assertEquals("so is nothing", 0, seriesOf(""))
        assertEquals("ids as numbers, junk entries skipped", 1, seriesOf("""[{"series_id": 7, "name": "N", "rating": "N/A"}, 5, "x", null, []]"""))
        assertEquals(
            "brackets and quotes inside strings",
            2,
            seriesOf("""[{"series_id": "1", "name": "a]b\"}c{["}, {"series_id": "2", "name": "\\", "cover": ["", "http://x/y.jpg"]}]"""),
        )
        // A page, null or text that isn't JSON fails the kind, which then keeps nothing (-1).
        assertNull(seriesOf("<html><body>Please log in</body></html>"))
        assertNull(seriesOf("null"))
        assertNull(seriesOf("nonsense"))
        assertNull(seriesOf("""[{"series_id": "1"}] trailing"""))
        assertNull(seriesOf("""[{"series_id": "1"}, {"series_id": ]"""))
        assertNull(seriesOf("""[{"series_id": "1"}"""))
    }

    /**
     * F1: a 50,000-title whole list (a panel without categories) is read a row at a time. The
     * heap it holds at once is sampled as the rows are read: about 20 MB, mostly the finished
     * items. Parsed as one tree it was 133 MB on the test JVM.
     */
    @Test fun aWholeListIsNotHeldAtOnce() {
        val app = TestApp()
        val panel = FakePanel(app.http)
        panel.bodies["get_vod_categories"] = "[]"
        val count = 50_000
        val big = BigAnswer(app.http, "action=get_vod_streams", count, "[", "]") { i ->
            val id = 100000 + i
            """{"num":${i + 1},"name":"Movie $i (2019)","stream_type":"movie","stream_id":"$id","stream_icon":"http://img.example/posters/$id.jpg",""" +
                """"rating":"7.5","rating_5based":3.8,"added":"${1700000000 + i}","is_adult":"0","category_id":"${i % 40}","category_ids":[${i % 40}],""" +
                """"container_extension":"mkv","custom_sid":"","direct_source":""}"""
        }
        val s = source()
        val heap = HeapPeak()
        val res = xt.sync(s, ProviderEnv(big, app.cache, app.store)) { stage, done, _ ->
            if (stage == Kind.MOVIE && done > 0 && done % 5000 == 0) heap.sample()
        }
        assertEquals(count, res.getOrNull()!!.movie)
        assertEquals(count, app.cache.items(s.id, Kind.MOVIE, 0)!!.size)
        assertFalse(app.cache.file(s.id, "xt-list.tmp").exists())
        println("XtreamTest: 50,000-row list, ${heap.megabytes} MB held at most")
        assertTrue("held ${heap.megabytes} MB", heap.megabytes < 60)
    }

    /** A cancel while a whole list is read stops the sync and leaves no staging folder behind. */
    @Test fun aCancelDuringAWholeListDropsTheStagedCatalog() {
        val app = TestApp()
        val panel = FakePanel(app.http)
        panel.bodies["get_vod_categories"] = "[]"
        val big = BigAnswer(app.http, "action=get_vod_streams", 2000, "[", "]") { i -> """{"stream_id":"${i + 1}","name":"Movie $i"}""" }
        val s = source()
        try {
            xt.sync(s, ProviderEnv(big, app.cache, app.store)) { stage, done, _ ->
                if (stage == Kind.MOVIE && done == 500) Thread.currentThread().interrupt()
            }
            fail("the interrupt should end the sync")
        } catch (e: InterruptedException) {
            // expected
        } finally {
            Thread.interrupted()
        }
        assertFalse("staged catalog dropped", File(app.cache.root, "${s.id}~new").exists())
        assertFalse(app.cache.file(s.id, "xt-list.tmp").exists())
    }

    @Test fun details() {
        val app = TestApp()
        val panel = FakePanel(app.http)
        val s = source()
        val info = xt.movieInfo(s, "301", app.env).getOrNull()!!
        assertEquals("Two men, one city.", info.plot)
        assertEquals("Al Pacino, Robert De Niro", info.cast)
        assertEquals("Jane Doe", info.director)
        assertEquals("Action, Crime, Drama", info.genre)
        assertEquals("http://posters.example/a-bg.jpg", info.backdrop)
        assertEquals(5405, info.duration)
        assertEquals("7.9", info.rating)
        assertEquals("2019", info.year)
        assertEquals("mkv", info.ext)
        assertEquals("http://posters.example/a-big.jpg", info.poster)
        assertEquals("301", queryParam(panel.calls[0].url, "vod_id"))
        assertEquals(ErrorCode.NOT_FOUND, code(xt.buildMovieInfo(j("""{"info":[],"movie_data":[]}"""))))
        assertEquals("mp4", xt.buildMovieInfo(j("""{"info":[],"movie_data":{"container_extension":"mp4"}}""")).getOrNull()!!.ext)

        val show = xt.seriesInfo(s, "401", app.env).getOrNull()!!
        assertEquals("A show about things.", show.plot)
        assertEquals("A, B", show.cast)
        assertEquals("8.2", show.rating)
        assertEquals("2018", show.year)
        assertEquals("http://posters.example/show-bg.jpg", show.backdrop)
        assertEquals("kept for a series the catalog no longer lists", "The Show", show.name)
        assertEquals("http://posters.example/show.jpg", show.poster)
        assertEquals(2, show.seasons.size)
        assertEquals(1, show.seasons[0].num)
        assertEquals("Season 1", show.seasons[0].name)
        assertEquals("Season Two", show.seasons[1].name)
        assertEquals("duplicates dropped", 1, show.seasons[0].episodes.size)
        val ep = show.seasons[0].episodes[0]
        assertEquals("3001", ep.id)
        assertEquals("mkv", ep.ext)
        assertEquals("It starts.", ep.plot)
        assertEquals(2700, ep.duration)
        val eps = show.seasons[1].episodes
        assertEquals("episodes sorted", "3003", eps[0].id)
        assertEquals("Episode 1", eps[0].title)
        assertEquals(1500, eps[1].duration)
        assertEquals("http://posters.example/e4.jpg", eps[1].still)

        val built = xt.buildSeriesInfo(j("""{"info":[],"episodes":[[{"id":"1","season":3,"episode_num":2}],{"id":"9"}]}""")).getOrNull()!!
        assertEquals(1, built.seasons[0].num)
        assertEquals(3, built.seasons[1].num)
        assertEquals(2, built.seasons[1].episodes[0].num)
        assertEquals(ErrorCode.NOT_FOUND, code(xt.buildSeriesInfo(j("""{"info":[],"episodes":[]}"""))))

        assertEquals(Account(status = "Active", expires = 1999999999, maxConnections = 2, activeConnections = 1), xt.account(s, app.env).getOrNull())

        val ch = Channel(id = "101")
        assertEquals(3, xt.shortListing(s, ch, app.env).getOrNull()!!.size)
        var last = panel.calls.last()
        assertEquals("101", queryParam(last.url, "stream_id"))
        assertEquals("4", queryParam(last.url, "limit"))
        assertEquals(3, xt.dataTable(s, ch, app.env).getOrNull()!!.size)
        last = panel.calls.last()
        assertEquals("get_simple_data_table", queryParam(last.url, "action"))
        assertEquals("", queryParam(last.url, "limit"))
        assertTrue(xt.shortEpg(s, ch, app.env).getOrNull()!!.isNotEmpty())
        // A panel that answers the data table with its login page still has the short EPG.
        panel.bodies["get_simple_data_table"] = "<html><body>Login</body></html>"
        assertTrue(xt.shortEpg(s, ch, app.env).getOrNull()!!.isNotEmpty())
        assertEquals("get_short_epg", queryParam(panel.calls.last().url, "action"))
        panel.bodies.clear()
        panel.fail["get_simple_data_table"] = 401
        assertEquals("an auth error is not tried again", ErrorCode.AUTH, code(xt.shortEpg(s, ch, app.env)))
        val w = xt.window(listOf(Programme(0, 10), Programme(100000, 103600), Programme(500000, 503600)), 100000)
        assertEquals("now - 1 day .. now + 3 days", 1, w.size)
    }

    @Test fun streams() {
        val app = TestApp()
        val s = source()
        fun url(kind: String, item: Playable, start: Long? = null, duration: Int? = null) =
            xt.streamUrl(s, StreamRequest(kind, item, start, duration), app.env)
        app.cache.writeText(s.id, "xt-meta.json", """{"offset":3600,"formats":["m3u8"]}""")
        val ch = Channel(id = "101", archive = true, archiveDays = 3)
        var res = url(Kind.LIVE, ch).getOrNull()!!
        assertEquals("HLS when the account allows nothing else", "http://panel.example:8080/live/demo/p%40ss%2Fw/101.m3u8", res.url)
        assertEquals("hls", res.format)
        assertNull("no headers by default", res.headers)
        app.cache.writeText(s.id, "xt-meta.json", """{"offset":3600,"formats":[]}""")
        res = url(Kind.LIVE, ch).getOrNull()!!
        assertEquals("http://panel.example:8080/live/demo/p%40ss%2Fw/101.ts", res.url)
        assertEquals("ts", res.format)

        val now = nowSec()
        val start = now - 7200
        res = url(Kind.LIVE, ch, start, 1800).getOrNull()!!
        assertEquals("http://panel.example:8080/timeshift/demo/p%40ss%2Fw/30/" + xt.catchupStamp(start, 3600) + "/101.m3u8", res.url)
        assertEquals(ErrorCode.NOT_FOUND, code(url(Kind.LIVE, ch, now - 4 * 86400, 1800)))
        assertEquals(ErrorCode.NOT_FOUND, code(url(Kind.LIVE, ch, now + 3600, 1800)))
        assertEquals("catch-up needs a length", ErrorCode.FORMAT, code(url(Kind.LIVE, ch, start)))
        assertEquals(ErrorCode.UNSUPPORTED, code(url(Kind.LIVE, Channel(id = "5"), start, 60)))

        res = url(Kind.MOVIE, Movie(id = "301", ext = "mkv")).getOrNull()!!
        assertEquals("http://panel.example:8080/movie/demo/p%40ss%2Fw/301.mkv", res.url)
        assertEquals("mkv", res.format)
        assertEquals("http://panel.example:8080/movie/demo/p%40ss%2Fw/302.mp4", url(Kind.MOVIE, Movie(id = "302")).getOrNull()!!.url)
        assertEquals("http://panel.example:8080/series/demo/p%40ss%2Fw/3001.mkv", url(Kind.EPISODE, Episode(id = "3001", ext = "mkv")).getOrNull()!!.url)
        assertEquals(ErrorCode.NOT_FOUND, code(url(Kind.MOVIE, Movie(id = ""))))
        assertEquals(ErrorCode.UNSUPPORTED, code(url("radio", Movie(id = "1"))))
        val named = xt.streamUrl(s.copy(userAgent = "MyPlayer/1.0"), StreamRequest(Kind.MOVIE, Movie(id = "1")), app.env).getOrNull()!!
        assertEquals(StreamHeaders(userAgent = "MyPlayer/1.0"), named.headers)
        assertEquals("stream addresses need no request", 0, app.http.calls.size)
        assertTrue(xt.streamUrlIsLocal)
    }

    @Test fun failures() {
        val app = TestApp()
        val panel = FakePanel(app.http)
        val s = source("xt2")
        fun sync() = xt.sync(s, app.env) { _, _, _ -> }

        panel.bodies["account"] = """{"user_info":{"auth":0}}"""
        assertEquals(ErrorCode.AUTH, code(sync()))
        assertFalse(app.cache.hasCatalog(s.id))

        panel.reset()
        panel.bodies["account"] = """{"user_info":{"auth":1,"status":"Expired","exp_date":"1600000000"}}"""
        assertEquals(ErrorCode.EXPIRED, code(sync()))
        assertEquals("an expired account still answers", "Expired", xt.account(s, app.env).getOrNull()!!.status)

        panel.reset()
        panel.bodies["account"] = "<html>nginx</html>"
        assertEquals(ErrorCode.FORMAT, code(sync()))
        panel.reset()
        panel.bodies["account"] = "{}"
        assertEquals("not an Xtream panel", ErrorCode.FORMAT, code(sync()))

        panel.reset()
        panel.fail["account"] = 404
        assertEquals(ErrorCode.NOT_FOUND, code(sync()))

        // A first good sync, then a refresh that loses the network half way: the old catalog stays.
        panel.reset()
        assertTrue(sync().isOk)
        panel.reset()
        panel.fail["get_vod_categories"] = 0
        assertEquals(ErrorCode.NETWORK, code(sync()))
        assertEquals(3, app.cache.groups(s.id, Kind.LIVE)!!.size)
        assertEquals(2, app.cache.groups(s.id, Kind.MOVIE)!!.size)
        assertEquals("retried once", 2, panel.callsTo("get_vod_categories"))

        panel.reset()
        panel.fail["get_live_categories"] = 401
        assertEquals(ErrorCode.AUTH, code(sync()))

        panel.reset()
        for (action in listOf("get_live_categories", "get_vod_categories", "get_series_categories", "get_live_streams", "get_vod_streams", "get_series")) {
            panel.fail[action] = 404
        }
        app.cache.clearSource(s.id)
        assertEquals("nothing served", ErrorCode.NOT_FOUND, code(sync()))

        panel.reset()
        panel.fail["get_series_info"] = 503
        assertEquals(ErrorCode.NETWORK, code(xt.seriesInfo(s, "1", app.env)))
        assertEquals("a busy panel is asked again", 2, panel.callsTo("get_series_info"))
    }

    @Test fun retriesOnlyWhatMayAnswerNextTime() {
        fun failed(status: Int, error: Outcome.Err) = HttpResult(status, "", error)
        assertTrue(xt.retryable(failed(503, httpErrorFor(503))))
        assertTrue(xt.retryable(failed(0, httpErrorFor(0, "ConnectException"))))
        assertFalse(xt.retryable(failed(404, httpErrorFor(404))))
        assertFalse(xt.retryable(failed(0, httpErrorFor(0, "timed out"))))
        assertFalse(xt.retryable(failed(0, httpErrorFor(0, "UnknownHostException"))))
        assertFalse(xt.retryable(failed(0, err(ErrorCode.CANCELLED, "cancelled"))))
    }

    /** Fire TV reads gzipped answers: OkHttp inflates what a panel sends with Content-Encoding. */
    @Test fun gzippedAnswersAreRead() {
        val zipped = ByteArrayOutputStream().also { out -> GZIPOutputStream(out).use { it.write(Fixtures.bytes("xtream/account.json")) } }.toByteArray()
        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        server.createContext("/player_api.php") { exchange ->
            exchange.responseHeaders.add("Content-Encoding", "gzip")
            exchange.sendResponseHeaders(200, zipped.size.toLong())
            exchange.responseBody.use { it.write(zipped) }
        }
        server.start()
        try {
            val app = TestApp()
            val env = ProviderEnv(OkHttpHttp(okhttp3.OkHttpClient()), app.cache, app.store)
            val s = source().copy(server = "http://127.0.0.1:${server.address.port}")
            assertEquals(2, xt.account(s, env).getOrNull()!!.maxConnections)
        } finally {
            server.stop(0)
        }
    }

    /**
     * The whole-list pass marks the categories the list held nothing for, so Streaming can tell
     * "empty" from "never fetched". A failed or an interrupted pass marks nothing, and the mark is
     * no file: opening such a category still asks the panel.
     */
    @Test fun theWholeListMarksTheCategoriesItHadNothingFor() {
        val app = TestApp()
        val panel = FakePanel(app.http)
        panel.bodies["get_vod_categories"] =
            """[{"category_id":"1","category_name":"NETFLIX MOVIES"},{"category_id":"2","category_name":"Quiet Corner"},""" +
            """{"category_id":"3","category_name":"Empty Shelf"},{"category_id":"4","category_name":"Opened Before"}]"""
        panel.bodies["get_vod_streams"] =
            """[{"stream_id":1,"name":"Harbor Lights","category_id":"1"},{"stream_id":2,"name":"Paper Moons","category_id":"2"}]"""
        val s = source()
        assertTrue(xt.sync(s, app.env) { _, _, _ -> }.isOk)
        // Opened by hand and found empty: it has its file, so it is fetched, not marked.
        assertTrue(app.cache.writeLazyItems(s.id, Kind.MOVIE, 3, emptyList()))

        // Failed: nothing marked, nothing left behind.
        panel.fail["get_vod_streams"] = 404
        assertTrue(xt.indexWhole(s, Kind.MOVIE, app.env) is Outcome.Err)
        assertTrue(app.cache.groups(s.id, Kind.MOVIE)!!.all { it.wholeEmpty == null })
        assertFalse(app.cache.file(s.id, "xt-whole-movie.json").exists())
        panel.fail.clear()

        // Interrupted (the pass gave way): nothing written, nothing marked. The list had come in.
        Thread.currentThread().interrupt()
        val cut = try {
            xt.indexWhole(s, Kind.MOVIE, app.env)
        } catch (e: InterruptedException) {
            null
        } finally {
            Thread.interrupted()
        }
        assertTrue(cut == null || cut is Outcome.Err)
        assertTrue(app.cache.groups(s.id, Kind.MOVIE)!!.all { it.wholeEmpty == null })
        assertFalse(app.cache.hasItems(s.id, Kind.MOVIE, 0))

        // The pass again sorts the list it kept: the panel is not asked a second time.
        val lists = panel.callsTo("get_vod_streams")
        assertEquals(2, xt.indexWhole(s, Kind.MOVIE, app.env).getOrNull())
        assertEquals(lists, panel.callsTo("get_vod_streams"))
        assertFalse(app.cache.file(s.id, "xt-whole-movie.json").exists())
        assertFalse(app.cache.file(s.id, "xt-spill-movie").exists())
        val groups = app.cache.groups(s.id, Kind.MOVIE)!!
        assertEquals(listOf(null, null, true, null), groups.map { it.wholeEmpty })
        assertEquals(listOf(1, 1, -1, 0), groups.map { it.count })
        assertFalse("the mark is no file", app.cache.hasItems(s.id, Kind.MOVIE, 2))

        // Opening the marked category still asks the panel; its answer clears the mark.
        val asked = panel.callsTo("get_vod_streams")
        panel.bodies["get_vod_streams"] = """[{"stream_id":3,"name":"Late Arrival","category_id":"3"}]"""
        assertEquals(listOf("3"), xt.loadGroup(s, Kind.MOVIE, 2, app.env).getOrNull()!!.map { it.id })
        assertEquals(asked + 1, panel.callsTo("get_vod_streams"))
        assertNull(app.cache.groups(s.id, Kind.MOVIE)!![2].wholeEmpty)
    }

    /**
     * A re-sync takes `raw` from the panel's new names, carries the empty mark to a category's new
     * position, and keeps the record of the relay source's matched-category pass.
     */
    @Test fun aReSyncKeepsWhatStreamingNeeds() {
        val app = TestApp()
        val panel = FakePanel(app.http)
        val tagged = "NETFLIX MOVIES ⁴ᴷ ³⁸⁴⁰ᴾ ᴰᵒˡᵇʸ ⱽᶦˢᶦᵒⁿ"
        panel.bodies["get_vod_categories"] =
            """[{"category_id":"1","category_name":"$tagged"},{"category_id":"2","category_name":"Empty Shelf"},""" +
            """{"category_id":"3","category_name":"Quiet Corner"}]"""
        panel.bodies["get_vod_streams"] = """[{"stream_id":1,"name":"Harbor Lights","category_id":"1"}]"""
        val s = source()
        assertTrue(xt.sync(s, app.env) { _, _, _ -> }.isOk)
        var groups = app.cache.groups(s.id, Kind.MOVIE)!!
        assertEquals("NETFLIX MOVIES", groups[0].name)
        assertEquals(tagged, groups[0].raw)
        assertEquals(true, groups[0].is4k)
        assertNull(groups[1].raw)
        assertTrue(app.cache.writeLazyItems(s.id, Kind.MOVIE, 2, listOf(Movie(id = "9", name = "Paper Moons", groupId = "3"))))
        assertTrue(app.cache.markWholeEmpty(s.id, Kind.MOVIE, listOf(1)))
        assertTrue(app.cache.updateMeta(s.id) { it.copy(wholeIndexed = listOf(Kind.SERIES, Kind.MOVIE), matchedIndexed = "english") })

        // The panel reorders and renames its categories, and adds one.
        panel.bodies["get_vod_categories"] =
            """[{"category_id":"4","category_name":"New Arrivals"},{"category_id":"3","category_name":"Quiet Corner ᴴᴰ"},""" +
            """{"category_id":"2","category_name":"Empty Shelf"},{"category_id":"1","category_name":"NETFLIX MOVIES"}]"""
        assertTrue(xt.sync(s, app.env) { _, _, _ -> }.isOk)
        groups = app.cache.groups(s.id, Kind.MOVIE)!!
        assertEquals(listOf("4", "3", "2", "1"), groups.map { it.id })
        assertEquals("raw from the new names", listOf(null, "Quiet Corner ᴴᴰ", null, null), groups.map { it.raw })
        assertEquals("Quiet Corner", groups[1].name)
        assertEquals("the mark moves with its category", listOf(null, null, true, null), groups.map { it.wholeEmpty })
        assertEquals(listOf("9"), app.cache.items(s.id, Kind.MOVIE, 1)!!.map { it.id })
        assertFalse("a new category is unknown, not empty", app.cache.hasItems(s.id, Kind.MOVIE, 0))
        val meta = app.cache.meta(s.id)!!
        assertEquals("english", meta.matchedIndexed)
        assertEquals("the movie list is due again for the new category", listOf(Kind.SERIES), meta.wholeIndexed)
        assertEquals(0, panel.callsTo("get_vod_streams"))

        // A category that gained titles since (it has its file now) loses the mark at the next sync.
        assertTrue(app.cache.writeLazyItems(s.id, Kind.MOVIE, 2, listOf(Movie(id = "8", name = "Harbor Lights", groupId = "2"))))
        assertTrue(xt.sync(s, app.env) { _, _, _ -> }.isOk)
        assertNull(app.cache.groups(s.id, Kind.MOVIE)!![2].wholeEmpty)
        assertEquals(1, app.cache.groups(s.id, Kind.MOVIE)!![2].count)
    }
}
