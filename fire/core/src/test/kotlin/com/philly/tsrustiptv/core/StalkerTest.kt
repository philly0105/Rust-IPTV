package com.philly.tsrustiptv.core

import com.philly.tsrustiptv.core.ProviderFakes.code
import com.philly.tsrustiptv.core.ProviderFakes.j
import com.philly.tsrustiptv.core.ProviderFakes.queryParam
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * Port of roku/tests/stalker.test.brs: endpoint discovery, request building, answer
 * classification, playback commands, the session (probe, handshake, profile, re-handshake), a
 * whole sync, details, stream links, catch-up, the guide and the account, against
 * roku/tests/fixtures/stalker/portal.json.
 */
class StalkerTest {
    private val stk = StalkerProvider
    private val none: JsonElement? = null

    @Before fun freshStart() {
        XtreamProvider.retryDelayMs = 0
        StalkerProvider.forgetSessions()
    }

    private fun source(id: String = "stk1") = Source(id = id, type = "stalker", portal = "http://portal.example/c/", mac = "00:1a:79:ab:cd:ef")

    private fun o(text: String) = j(text).obj()

    private class Fixture {
        val app = TestApp()
        val portal = FakePortal(app.http)
        val env get() = app.env
        val cache get() = app.cache
    }

    private fun Fixture.sync(s: Source) = StalkerProvider.sync(s, env) { _, _, _ -> }

    private fun Fixture.url(s: Source, kind: String, item: Playable, start: Long? = null, duration: Int? = null) =
        StalkerProvider.streamUrl(s, StreamRequest(kind, item, start, duration), env)

    @Test fun addresses() {
        val expected = listOf(
            "http://portal.example/portal.php", "http://portal.example/server/load.php",
            "http://portal.example/stalker_portal/server/load.php", "http://portal.example/c/portal.php",
        )
        assertEquals(expected, stk.endpointCandidates("http://portal.example/c"))
        assertEquals(expected, stk.endpointCandidates("http://portal.example"))
        assertEquals(expected, stk.endpointCandidates("http://portal.example/c///"))
        assertEquals(expected, stk.endpointCandidates("http://portal.example/c?key=value"))
        assertEquals(
            "a pasted load.php comes first",
            listOf(
                "http://portal.example/server/load.php", "http://portal.example/portal.php",
                "http://portal.example/stalker_portal/server/load.php", "http://portal.example/c/portal.php",
            ),
            stk.endpointCandidates("http://portal.example/server/load.php"),
        )
        assertEquals(
            listOf(
                "http://portal.example/cp/api.php", "http://portal.example/cp/portal.php", "http://portal.example/cp/server/load.php",
                "http://portal.example/cp/stalker_portal/server/load.php", "http://portal.example/cp/c/portal.php",
            ),
            stk.endpointCandidates("http://portal.example/cp/api.php"),
        )
        assertEquals("http://portal.example/tenant/c/server/load.php", stk.endpointCandidates("http://portal.example/tenant/c/portal.php")[1])
        assertEquals(
            "stalker_portal is never nested",
            listOf("http://portal.example/stalker_portal/portal.php", "http://portal.example/stalker_portal/server/load.php", "http://portal.example/stalker_portal/c/portal.php"),
            stk.endpointCandidates("http://portal.example/stalker_portal/c"),
        )
        assertEquals(
            listOf("http://portal.example/stalker_portal/server/load.php", "http://portal.example/stalker_portal/portal.php", "http://portal.example/stalker_portal/c/portal.php"),
            stk.endpointCandidates("http://portal.example/stalker_portal/server/load.php"),
        )
        assertEquals("http://portal.example:8080/portal.php", stk.endpointCandidates("http://portal.example:8080/portal.php?sn=1#frag")[0])
        assertEquals("no scheme is refused", 0, stk.endpointCandidates("portal.example/c").size)
        assertEquals(0, stk.endpointCandidates("   ").size)
        assertEquals(0, stk.endpointCandidates("file:///tmp/c").size)

        val ep = "http://h/stalker_portal/server/load.php"
        assertEquals("/stalker_portal", stk.installBase(ep))
        assertEquals("", stk.installBase("http://h/portal.php"))
        assertEquals("/x/c", stk.installBase("http://h/x/c/index.html"))
        assertEquals("http://h/stalker_portal/misc/logos/7.png", stk.absolutize(ep, "/stalker_portal/misc/logos/7.png"))
        assertEquals("http://h/stalker_portal/7.png", stk.absolutize(ep, "7.png"))
        assertEquals("HTTP://cdn/x.png", stk.absolutize(ep, "HTTP://cdn/x.png"))
        assertEquals("https://cdn/x.png", stk.absolutize("https://h/portal.php", "//cdn/x.png"))
        assertEquals("", stk.absolutize(ep, "0"))
        assertEquals("", stk.absolutize(ep, "null"))
        assertEquals("", stk.absolutize(ep, "rtmp://x/y"))
        assertEquals("", stk.absolutize(ep, none))
    }

    @Test fun requests() {
        assertEquals("a%20b%26c%2Fd*'()%C3%A9", stk.encodeComponent("a b&c/d*'()é"))
        assertEquals("ffmpeg%20http://h:80/ch?x=1%20", stk.encodeCmd("ffmpeg http://h:80/ch?x=1%20"))
        assertEquals("a%26b%23c%3Bd", stk.encodeCmd("a&b#c;d"))
        val url = stk.requestUrl("http://h/portal.php?old=1", listOf("type" to "itv", "action" to "create_link", "cmd" to "ffmpeg http://x/1", "series" to ""))
        assertEquals("http://h/portal.php?type=itv&action=create_link&cmd=ffmpeg%20http://x/1&series=&JsHttpRequest=1-xml", url)
        assertEquals("http://h/p.php?JsHttpRequest=1-xml", stk.requestUrl("http://h/p.php", listOf("JsHttpRequest" to "1-xml")))
        assertEquals("A9993E364706816ABA3E25717850C26C9CD0D89D", stk.sha1Upper("abc"))
        assertEquals("the prehash is of the upper-case MAC", stk.sha1Upper("00:1A:79:AB:CD:EF"), stk.prehash(" 00:1a:79:ab:cd:ef "))
        assertEquals(40, stk.randomHex40().length)
        val h = stk.headers("00:1A", "tok")
        assertEquals("mac=00:1A; stb_lang=en; timezone=Europe/Paris", h["Cookie"])
        assertEquals("Bearer tok", h["Authorization"])
        assertEquals("Model: MAG250; Link: WiFi", h["X-User-Agent"])
        assertFalse(stk.headers("m", "").containsKey("Authorization"))

        assertEquals("empty", stk.classify("  \n").kind)
        assertEquals("auth", stk.classify("Authorization failed. 75").kind)
        assertEquals("auth", stk.classify("authorization failed").kind)
        assertEquals("auth", stk.classify("Access denied.").kind)
        assertEquals("auth", stk.classify("Unauthorized request.").kind)
        assertEquals("html", stk.classify("<html><h1>502 Bad Gateway</h1></html>").kind)
        assertEquals("t", stk.classify("""{"js":{"token":"t"}}""").js.obj()["token"].text())
        assertEquals("auth", stk.classify("""{"js":"Authorization failed. 75"}""").kind)
        assertEquals("auth", stk.classify("""{"js":{"error":"Invalid token"}}""").kind)
        assertEquals("js", stk.classify("""{"js":{"error":"nothing_to_play"}}""").kind)
        assertEquals("other", stk.classify("""{"data":[]}""").kind)
        assertEquals("other", stk.classify("garbage").kind)
        assertEquals("js", stk.classify("﻿{\"js\":[]}").kind)
        assertTrue(stk.isAuthPhrase("Invalid token"))
        assertFalse(stk.isAuthPhrase("nothing_to_play"))
        assertFalse("a long page is no refusal", stk.isAuthBody("Access denied " + "x".repeat(80)))
    }

    @Test fun commands() {
        assertEquals("http://cdn.example/a.ts", stk.normalizeCmd("ffrt3 http://cdn.example/a.ts"))
        assertEquals("http://h/x.m3u8", stk.normalizeCmd("ffmpeg http://h/x.m3u8"))
        assertEquals("another scheme is kept", "ffrt4://ch/live/1/index.m3u8", stk.normalizeCmd("ffrt4://ch/live/1/index.m3u8"))
        assertEquals("/media/file_1.mpg", stk.normalizeCmd("ffmpeg /media/file_1.mpg"))
        assertEquals("?token=abc", stk.normalizeCmd("ffmpeg ?token=abc"))
        assertEquals("", stk.normalizeCmd("   "))
        val ep = "http://h:8080/stalker_portal/server/load.php"
        assertEquals("http://cdn/1.ts?t=1", stk.resolvePlayback(ep, "ffmpeg http://x/1", "ffmpeg http://cdn/1.ts?t=1"))
        assertEquals("http://h:8080/stalker_portal/media/1.mpg", stk.resolvePlayback(ep, "x", "/media/1.mpg"))
        assertEquals("http://x/1?token=abc", stk.resolvePlayback(ep, "ffmpeg http://x/1", "?token=abc"))
        assertEquals("http://h:8080/stalker_portal/ch/1?token=abc", stk.resolvePlayback(ep, "auto /ch/1", "?token=abc"))
        assertTrue(stk.isPlayableHttp("http://a/b"))
        assertFalse(stk.isPlayableHttp("http:///b"))
        assertFalse(stk.isPlayableHttp("rtmp://a/b"))
        assertEquals("http://cdn/1", stk.staticUrl(o("""{"use_http_tmp_link":"0","use_load_balancing":0}"""), "ffmpeg http://cdn/1"))
        assertEquals("", stk.staticUrl(o("""{"use_http_tmp_link":"1"}"""), "ffmpeg http://cdn/1"))
        assertEquals("no flags, no plain link", "", stk.staticUrl(o("{}"), "ffmpeg http://cdn/1"))
        assertEquals("", stk.staticUrl(o("""{"use_http_tmp_link":0}"""), "ffmpeg http://localhost/ch/1"))
        assertEquals("", stk.staticUrl(o("""{"use_http_tmp_link":0}"""), "ffmpeg http://127.0.0.1/ch/1"))
        assertEquals("", stk.staticUrl(o("""{"use_http_tmp_link":0}"""), "ffrt4://ch/1"))
        assertEquals("hls", stk.format("http://a/b.m3u8?x"))
        assertEquals("hls", stk.format("http://a/play?extension=m3u8&token=1"))
        assertEquals("ts", stk.format("http://a/b.ts"))
        assertTrue(stk.flag(JsonPrimitive("1")))
        assertFalse(stk.flag(JsonPrimitive("0")))
        assertFalse(stk.flag(JsonPrimitive("false")))
        assertFalse(stk.flag(none))
        assertTrue(stk.flag(JsonPrimitive(2)))
    }

    @Test fun profiles() {
        val mac = "00:1A:79:00:00:01"
        assertNull(stk.checkProfile(o("""{"status":0,"id":"1"}"""), mac))
        assertNull(stk.checkProfile(o("""{"id":"1"}"""), mac))
        assertNull(stk.checkProfile(o("""{"status":0,"msg":"Welcome"}"""), mac))
        assertEquals(ErrorCode.AUTH, stk.checkProfile(o("""{"status":"1"}"""), mac)!!.code)
        assertTrue(stk.checkProfile(o("""{"status":1,"msg":"Device ID mismatch"}"""), mac)!!.message.contains("device ids"))
        assertEquals("Your account is blocked", stk.checkProfile(o("""{"block_msg":"Your account is blocked"}"""), mac)!!.message)
        val m1 = stk.checkProfile(o("""{"status":1,"msg":"MAC address 00:1a:79:00:00:01 is not registered"}"""), mac)!!.message
        assertEquals("a sentence naming the MAC is dropped", "this MAC address is not registered on the portal", m1)
        val m2 = stk.checkProfile(o("""{"status":1,"msg":"MAC 00-1A-79-00-00-01 unknown","block_msg":"<b>Call</b> us"}"""), mac)!!.message
        assertEquals("this MAC address is not registered on the portal. Portal message: Call us", m2)
        assertTrue(stk.mentionsMac("mac 00-1a-79-00-00-01", mac))
        assertFalse(stk.mentionsMac("hello", mac))
        assertEquals("Daily news", stk.stripMarkup("<b>Daily</b>   news "))
        assertEquals("A", stk.combineMessages(JsonPrimitive("A"), JsonPrimitive("A"), ""))
        assertEquals(3, stk.seasonFromName("Season 3"))
        assertEquals(2, stk.seasonFromName("Сезон 2"))
        assertEquals(4, stk.seasonFromName("S04"))
        assertEquals(0, stk.seasonFromName("Specials"))
        assertEquals(5, stk.seasonFromName("İİ Season 5"))
    }

    @Test fun items() {
        val ep = "http://h/stalker_portal/server/load.php"
        var v = o(
            """{"id": "7", "name": "One", "number": "3", "logo": "/stalker_portal/misc/logos/7.png", "cmd": "ffmpeg http://x/7",
                "tv_archive": 1, "tv_archive_duration": "48", "xmltv_id": "one.uk", "use_http_tmp_link": "0"}""",
        )
        var ch = stk.channelItem(ep, v, "2")!!
        assertEquals(3, ch.num)
        assertEquals("http://h/stalker_portal/misc/logos/7.png", ch.logo)
        assertEquals(2, ch.archiveDays)
        assertEquals(48, ch.archiveHours)
        assertEquals("one.uk", ch.epgId)
        assertEquals("ffmpeg http://x/7", ch.cmd)
        assertEquals(true, ch.direct)
        ch = stk.channelItem(ep, j("""{"id": 1, "tv_archive": 1, "tv_archive_duration": 9999999}"""), "x")!!
        assertEquals("archive clamped", 366, ch.archiveDays)
        assertEquals("Channel 1", ch.name)
        assertNull("no command, no plain link", ch.direct)
        assertNull(stk.channelItem(ep, j("""{"name": "x"}"""), "x"))

        val cats = stk.categories(Xt.list(j("""[{"id": "*", "title": "All"}, {"id": 3, "title": " News "}, {"id": "3", "title": "dup"}, {"id": "4"}]""")))
        assertEquals(2, cats.size)
        assertEquals("News", cats[0].name)
        assertEquals("4", cats[1].name)
        assertEquals(2, stk.rows(j("""{"data": [1, 2]}""")).size)
        assertEquals(1, stk.rows(j("""{"data": {"a": 1}}""")).size)
        assertEquals(0, stk.rows(JsonPrimitive(false)).size)

        v = o(
            """{"id": "9", "name": "Heat (1995)", "screenshot_uri": "/stalker_portal/screenshots/9.jpg", "rating_imdb": "8.3",
                "year": "1995-12-15", "time": "170", "added": "2021-03-04 12:13:14", "genres_str": "Action, Crime",
                "actors": "Al Pacino, Robert De Niro", "category_id": "5", "description": "Plot."}""",
        )
        val mv = stk.movieItem(ep, v, "9", "5")
        assertEquals("http://h/stalker_portal/screenshots/9.jpg", mv.poster)
        assertEquals("8.3", mv.rating)
        assertEquals("1995", mv.year)
        assertEquals(Xt.epoch(2021, 3, 4, 12, 13, 14, ""), mv.added)
        val d = stk.detailOf(ep, v)
        assertEquals(10200, d.duration)
        assertEquals("Action, Crime", d.genre)
        assertEquals("Al Pacino, Robert De Niro", d.cast)
        assertEquals("Plot.", d.plot)
        assertEquals("a rating over 10 is dropped", "", stk.rating(o("""{"rating_imdb": "11"}""")))
        assertEquals("6.5", stk.rating(o("""{"rating_imdb": "N/A", "rating": "6,5"}""")))
        assertEquals("2019", stk.year(o("""{"year": "20190501"}""")))
        assertEquals("5", stk.vodId(o("""{"movie_id": 5}""")))
        assertEquals(listOf(1, 2), stk.seriesNumbers(o("""{"series": [1, "2", null]}""")))

        var p = stk.programme(j("""{"id": "1", "name": "News", "descr": "<b>Daily</b> news", "start_timestamp": 1600000000, "stop_timestamp": "1600003600"}"""))
        assertEquals(Programme(1600000000, 1600003600, "News", "Daily news"), p)
        p = stk.programme(j("""{"name": "A", "time": "2021-01-01 10:00:00", "duration": 1800}"""))!!
        assertEquals(1800L, p.stop - p.start)
        assertNull(stk.programme(j("""{"name": "x"}""")))
        p = stk.programme(j("""{"name": "A", "start_timestamp": 1700000000, "stop_timestamp": 1000}"""))!!
        assertEquals("a backwards slot collapses", p.start, p.stop)
        assertEquals("Untitled", stk.programme(j("""{"start_timestamp": 1700000000}"""))!!.title)
    }

    @Test fun session() {
        val f = Fixture()
        var s = source()
        val sess = stk.session(s, f.cache)
        assertTrue(stk.ensure(f.env, sess).ok)
        assertEquals("http://portal.example/stalker_portal/server/load.php", sess.endpoint)
        assertEquals("TOKEN1", sess.token)
        assertEquals("abc123", sess.random)
        val hs = f.portal.callsTo("handshake")
        assertEquals(1, hs.size)
        assertEquals(stk.sha1Upper("00:1A:79:AB:CD:EF"), queryParam(hs[0].url, "prehash"))
        assertEquals("", queryParam(hs[0].url, "token"))
        assertEquals(StalkerProvider.MAG_USER_AGENT, hs[0].opts.userAgent)
        assertEquals("mac=00:1a:79:ab:cd:ef; stb_lang=en; timezone=Europe/Paris", hs[0].opts.headers["Cookie"])
        val prof = f.portal.callsTo("get_profile")
        assertEquals("Bearer TOKEN1", prof[0].opts.headers["Authorization"])
        assertEquals("MAG250", queryParam(prof[0].url, "stb_type"))
        val metrics = o(queryParam(prof[0].url, "metrics"))
        assertEquals("abc123", metrics["random"].text())
        assertEquals("MAG250", metrics["model"].text())
        assertEquals("candidates probed", 3, f.portal.callsTo("get_genres").size)

        // A fresh start reuses the saved login.
        stk.forgetSessions()
        f.app.http.calls.clear()
        val sess2 = stk.session(s, f.cache)
        assertEquals(sess.endpoint, sess2.endpoint)
        assertEquals("TOKEN1", sess2.token)
        assertTrue(stk.ensure(f.env, sess2).ok)
        assertEquals("no new login", 0, f.app.http.calls.size)

        // A changed MAC starts over.
        s = s.copy(mac = "00:1A:79:00:00:02")
        assertEquals("", stk.session(s, f.cache).endpoint)
        s = s.copy(mac = "")
        assertEquals(ErrorCode.AUTH, stk.ensure(f.env, stk.session(s, f.cache)).error?.code)

        // A refused call re-handshakes once and asks again.
        f.portal.reset()
        s = source()
        val ch = Channel(id = "10")
        f.portal.authOnce["itv/get_short_epg"] = 1
        assertTrue(stk.shortListing(s, ch, f.env).isOk)
        assertEquals(1, f.portal.callsTo("handshake").size)
        assertEquals(2, f.portal.callsTo("get_short_epg").size)
        f.portal.authOnce["itv/get_short_epg"] = 5
        assertEquals("refused after a fresh login", ErrorCode.AUTH, code(stk.shortListing(s, ch, f.env)))

        // A token-free panel: get_genres answers without a token, no handshake.
        f.portal.reset()
        f.portal.anyEndpoint = true
        f.portal.fixture.remove("itv/get_genres&notoken")
        val free = stk.session(source("stk-free"), f.cache)
        assertTrue(stk.ensure(f.env, free).ok)
        assertEquals("http://portal.example/portal.php", free.endpoint)
        assertEquals("", free.token)
        assertEquals(0, f.portal.callsTo("handshake").size)
    }

    @Test fun sync() {
        val f = Fixture()
        val s = source()
        var reports = 0
        val stages = HashSet<String>()
        val res = stk.sync(s, f.env) { stage, _, _ ->
            reports++
            stages.add(stage)
        }
        assertEquals(Counts(live = 4, movie = 2, series = 3), res.getOrNull())
        assertTrue(reports >= 6)
        assertTrue(stages.containsAll(listOf("live", "movie", "series")))

        var groups = f.cache.groups(s.id, Kind.LIVE)!!
        assertEquals(4, groups.size)
        assertEquals("News", groups[0].name)
        assertEquals("Uncategorized", groups[2].name)
        assertEquals("Radio", groups[3].name)
        val station = f.cache.items(s.id, Kind.LIVE, 3)!![0] as Channel
        assertEquals("radio:10", station.id)
        assertEquals(true, station.radio)
        assertFalse(station.archive)
        val news = f.cache.items(s.id, Kind.LIVE, 0)!!.map { it as Channel }
        assertEquals("10", news[0].id)
        assertEquals("http://portal.example/stalker_portal/misc/logos/10.png", news[0].logo)
        assertNull("a temporary link is not direct", news[0].direct)
        val sports = f.cache.items(s.id, Kind.LIVE, 1)!!.map { it as Channel }
        assertEquals("the duplicate channel is dropped", 1, sports.size)
        assertEquals("http://portal.example/stalker_portal/11.png", sports[0].logo)
        assertEquals(true, sports[0].direct)
        assertEquals(1, (f.cache.items(s.id, Kind.LIVE, 2)!![0] as Channel).archiveDays)
        assertEquals("the channels are in the search index", 1, f.cache.findByIds(s.id, Kind.LIVE, listOf("11")).size)

        groups = f.cache.groups(s.id, Kind.MOVIE)!!
        assertEquals("the empty category is dropped", 1, groups.size)
        val movies = f.cache.items(s.id, Kind.MOVIE, 0)!!.map { it as Movie }
        assertEquals(2, movies.size)
        assertEquals("/media/900.mpg", movies[0].cmd)
        assertEquals(true, movies[0].hasFiles)
        assertNull(movies[0].url)
        assertEquals("902", movies[1].id)
        assertEquals("Second Film", movies[1].name)
        assertEquals("a plain link plays as it is", "http://cdn.example/vod/902.mp4", movies[1].url)
        val pages = f.portal.callsTo("get_ordered_list").filter { queryParam(it.url, "type") == "vod" }
        assertEquals(3, pages.size)
        assertEquals("0", queryParam(pages[0].url, "genre"))
        assertEquals("added", queryParam(pages[0].url, "sortby"))

        groups = f.cache.groups(s.id, Kind.SERIES)!!
        assertEquals(2, groups.size)
        assertEquals("Shows", groups[0].name)
        assertEquals("Action", groups[1].name)
        assertEquals("vod:901", f.cache.items(s.id, Kind.SERIES, 1)!![0].id)
        assertEquals("http://img.example/700.jpg", (f.cache.items(s.id, Kind.SERIES, 0)!![0] as Series).poster)

        val d = stk.detail(f.cache, s.id, Kind.MOVIE, "900")!!
        assertEquals("Plot.", d.plot)
        assertEquals("Michael Mann", d.director)
        assertEquals("A show listed with the movies.", stk.detail(f.cache, s.id, Kind.SERIES, "vod:901")!!.plot)
        assertNull(stk.detail(f.cache, s.id, Kind.MOVIE, "nope"))
        assertFalse("no part files left", f.cache.file(s.id, "stk-movie-${stk.shard("900")}.part").exists())

        // A refresh whose movie categories fail keeps the last movies and their details.
        f.portal.reset()
        f.portal.status["vod/get_categories"] = 500
        var again = f.sync(s).getOrNull()!!
        assertEquals(2, again.movie)
        assertEquals("series rebuilt without those listed with the movies", 1, again.series)
        assertEquals("Plot.", stk.detail(f.cache, s.id, Kind.MOVIE, "900")!!.plot)

        // A portal without get_all_channels pages through the channel list.
        f.portal.reset()
        f.portal.status["itv/get_all_channels"] = 404
        f.portal.override["itv/get_ordered_list"] = """{"js":{"total_items":1,"data":[{"id":"50","name":"Paged","tv_genre_id":"1"}]}}"""
        again = f.sync(s).getOrNull()!!
        assertEquals("the paged channel and the station", 2, again.live)

        // A portal without radio.
        f.portal.reset()
        f.portal.status["radio/get_ordered_list"] = 404
        assertEquals(3, f.sync(s).getOrNull()!!.live)
    }

    /** get_all_channels is read a row at a time from a file, and still as leniently as a whole answer. */
    @Test fun channelListsReadLeniently() {
        val f = Fixture()
        val s = source()
        val row = """{"id":"10","name":"A","tv_genre_id":"1"}"""
        fun live(body: String): Int {
            f.portal.reset()
            f.portal.override["itv/get_all_channels"] = body
            val counts = f.sync(s).getOrNull()!!
            assertFalse("the answer's file is gone", f.cache.file(s.id, "stk-channels.tmp").exists())
            return counts.live
        }
        // Each count includes the one radio station.
        assertEquals("data keyed by id", 3, live("""{"js":{"total_items":2,"data":{"10":$row,"11":{"id":11,"name":"B"}}}}"""))
        assertEquals("js as the list", 2, live("""{"js":[$row]}"""))
        assertEquals("a byte order mark, keys in any order", 2, live("﻿{\"js\":{\"data\":[$row],\"total_items\":\"1\"}}"))
        assertEquals("strings holding brackets", 3, live("""{"js":{"data":[{"id":"1","name":"a]}\"["},{"id":"2","name":"\\"}]}}"""))
        // No rows, a page, or rows that aren't JSON: the list is paged instead (none here).
        assertEquals(1, live("""{"js":{"data":null}}"""))
        assertEquals(1, live("""{"js":{"data":false}}"""))
        assertEquals(1, live("<html><body>502</body></html>"))
        assertEquals(1, live("""{"js":{"data":[$row,{"id":]}}"""))
        assertEquals(1, live("""{"js":{"data":[$row]}} trailing"""))
        assertEquals(1, live("""{"data":[$row]}"""))

        // A refusal, even after the rows, logs in again and asks again.
        f.portal.reset()
        f.portal.authOnce["itv/get_all_channels"] = 1
        assertEquals(4, f.sync(s).getOrNull()!!.live)
        assertEquals(2, f.portal.callsTo("get_all_channels").size)
        f.portal.reset()
        f.portal.override["itv/get_all_channels"] = """{"js":{"data":[$row],"error":"Invalid token"}}"""
        assertEquals(ErrorCode.AUTH, code(f.sync(s)))
    }

    /**
     * F1: a portal with 20,000 channels in full Ministra rows (about 47 fields and a cmds entry)
     * is read a row at a time. The heap it holds at once is sampled as the rows are read: about
     * 9 MB. Parsed as one tree it was 207 MB on the test JVM.
     */
    @Test fun aBigChannelListIsNotHeldAtOnce() {
        val f = Fixture()
        val s = source()
        val count = 20_000
        val big = BigAnswer(f.app.http, "action=get_all_channels", count, """{"js":{"total_items":$count,"max_page_items":14,"selected_item":0,"cur_page":0,"data":[""", "]}}") { i ->
            val id = 10000 + i
            val cmd = "ffmpeg http://localhost/ch/${id}_"
            """{"id":"$id","name":"Channel $i HD","number":"${i + 1}","censored":"0","cmd":"$cmd","cost":"0","count":"0","status":"1","hd":"1",""" +
                """"tv_genre_id":"${i % 30 + 1}","base_ch":"1","xmltv_id":"ch$i.example","service_id":"","bonus_ch":"0","volume_correction":"0",""" +
                """"mc_cmd":"","enable_tv_archive":"1","wowza_tmp_link":"0","wowza_dvr":"0","use_http_tmp_link":"1","monitoring_status":"1",""" +
                """"enable_monitoring":"0","enable_wowza_load_balancing":"0","cmd_1":"","cmd_2":"","cmd_3":"","logo":"/stalker_portal/misc/logos/320/$id.png",""" +
                """"correct_time":"0","nimble_dvr":"0","allow_pvr":"0","allow_local_pvr":"0","allow_remote_pvr":"0","modified":"2024-01-01 00:00:00",""" +
                """"allow_local_timeshift":"1","nginx_secure_link":"0","tv_archive_duration":"168","locked":0,"lock":0,"fav":0,"archive":1,""" +
                """"genres_str":"","cur_playing":"[No channel info]","epg":[],"open":1,"use_load_balancing":0,"pvr":0,""" +
                """"cmds":[{"id":"$id","ch_id":"$id","priority":"0","url":"$cmd","status":"1","use_http_tmp_link":"1","wowza_tmp_link":"0",""" +
                """"user_agent_filter":"","use_load_balancing":"0","changed":"2024-01-01 00:00:00","enable_monitoring":"0",""" +
                """"enable_balancer_monitoring":"0","nginx_secure_link":"0","flussonic_tmp_link":"0"}]}"""
        }
        val heap = HeapPeak()
        val res = StalkerProvider.sync(s, ProviderEnv(big, f.cache, f.app.store)) { stage, done, _ ->
            if (stage == Kind.LIVE && done > 0 && done % 2000 == 0) heap.sample()
        }
        assertEquals("the channels and the station", count + 1, res.getOrNull()!!.live)
        assertFalse(f.cache.file(s.id, "stk-channels.tmp").exists())
        println("StalkerTest: 20,000 channels, ${heap.megabytes} MB held at most")
        assertTrue("held ${heap.megabytes} MB", heap.megabytes < 40)
    }

    private fun Fixture.indexLines(s: Source): List<String> {
        val lines = ArrayList<String>()
        cache.forEachIndexLine(s.id) { lines.add(it) }
        return lines
    }

    /** Vod categories 5 (the fixture's), then three that fail: the section fails after one category. */
    private fun Fixture.failMoviesPartway() {
        portal.override["vod/get_categories"] = """{"js":[{"id":"5","title":"Action"},{"id":"81","title":"A"},{"id":"82","title":"B"},{"id":"83","title":"C"}]}"""
        for (c in listOf("81", "82", "83")) app.http.fail("category=$c&")
    }

    /** F39: on a first sync, a movie section that fails part way leaves no movies anywhere. */
    @Test fun aFailedMovieSectionLeavesNothingBehind() {
        val f = Fixture()
        val s = source()
        f.failMoviesPartway()
        val res = f.sync(s).getOrNull()!!
        assertEquals(-1, res.movie)
        assertEquals(emptyList<Group>(), f.cache.groups(s.id, Kind.MOVIE))
        assertTrue("no movie in the search index", f.indexLines(s).none { it.startsWith("movie\t") })
        assertTrue("none in Recently added", f.cache.recent(s.id).movie.isEmpty())
        assertTrue("no orphan group files", f.cache.dir(s.id).listFiles()!!.none { it.name.startsWith("movie-g-") })
        assertEquals("the series still sync", 1, res.series)
    }

    /** F39: a refresh whose movie section fails part way keeps the last movies, indexed once. */
    @Test fun aFailedMovieSectionKeepsTheLastMoviesOnce() {
        val f = Fixture()
        val s = source()
        assertEquals(2, f.sync(s).getOrNull()!!.movie)
        f.portal.reset()
        f.failMoviesPartway()
        assertEquals(2, f.sync(s).getOrNull()!!.movie)
        val lines = f.indexLines(s).filter { it.startsWith("movie\t") }
        assertEquals(listOf("movie\t900\t0\tHeat (1995)", "movie\t902\t0\tSecond Film"), lines)
        assertEquals(listOf("900"), f.cache.recent(s.id).movie.map { it.item.id })
        assertEquals(0, f.cache.recent(s.id).movie[0].groupIndex)
        assertEquals(1, f.cache.groups(s.id, Kind.MOVIE)!!.size)
    }

    /** F39: while movies and series are fetched, a first sync's Movies and Series read as not there yet, not as empty. */
    @Test fun moviesAreMissingNotEmptyWhileTheyAreFetched() {
        val f = Fixture()
        val s = source()
        var during: List<Group>? = listOf(Group("x", "unset"))
        var liveDuring: List<Group>? = null
        f.app.http.on("type=vod&action=get_categories") {
            during = f.cache.groups(s.id, Kind.MOVIE)
            liveDuring = f.cache.groups(s.id, Kind.LIVE)
            HttpResult(200, """{"js":[{"id":"5","title":"Action"}]}""", null)
        }
        assertTrue(f.sync(s).isOk)
        assertEquals("the channels are in", 4, liveDuring?.size)
        assertNull(during)
        assertEquals(1, f.cache.groups(s.id, Kind.MOVIE)!!.size)
    }

    @Test fun details() {
        val f = Fixture()
        val s = source()
        assertTrue(f.sync(s).isOk)
        val movie = stk.movieInfo(s, "900", f.env).getOrNull()!!
        assertEquals(10200, movie.duration)
        assertEquals("Al Pacino, Robert De Niro", movie.cast)
        assertEquals("1995", movie.year)
        assertEquals("8.3", movie.rating)
        assertEquals(ErrorCode.NOT_FOUND, code(stk.movieInfo(s, "nope", f.env)))

        var info = stk.seriesInfo(s, "700", f.env).getOrNull()!!
        assertEquals("A series.", info.plot)
        assertEquals("A, B", info.cast)
        assertEquals("only seasons with a command", 2, info.seasons.size)
        assertEquals(1, info.seasons[0].num)
        assertEquals("Сезон 1", info.seasons[0].name)
        assertEquals(3, info.seasons[0].episodes.size)
        val ep = info.seasons[1].episodes[1]
        assertEquals("s|700:2|2", ep.id)
        assertEquals("2", ep.series)
        assertEquals("/media/700_2.mpg", ep.cmd)
        assertEquals("Episode 2", ep.title)

        info = stk.seriesInfo(s, "vod:901", f.env).getOrNull()!!
        assertEquals("A show listed with the movies.", info.plot)
        assertEquals(1, info.seasons.size)
        var eps = info.seasons[0].episodes
        assertEquals(2, eps.size)
        assertEquals("episodes sorted", "v|s1|e1", eps[0].id)
        assertEquals(2700, eps[0].duration)
        assertEquals("http://portal.example/stalker_portal/screenshots/e1.jpg", eps[0].still)
        assertEquals("Episode 1", eps[0].title)
        assertEquals("e2", eps[1].mediaId)
        assertEquals(true, eps[1].hasFiles)
        assertEquals("0", eps[1].series)

        // A row with its own episode numbers is one season, built from what the sync stored.
        f.app.http.calls.clear()
        info = stk.seriesInfo(s, "vod:903", f.env).getOrNull()!!
        assertEquals(1, info.seasons.size)
        eps = info.seasons[0].episodes
        assertEquals(2, eps.size)
        assertEquals("2", eps[1].series)
        assertEquals("/media/903.mpg", eps[1].cmd)
        assertEquals("s|903|2", eps[1].id)
        assertEquals("needs no request", 0, f.app.http.calls.size)
    }

    @Test fun streams() {
        val f = Fixture()
        val s = source()
        fun lastLink() = f.portal.callsTo("create_link").last().url
        val ch = Channel(id = "10", name = "News One", cmd = "ffmpeg http://localhost/ch/10_", archive = true, archiveDays = 2)
        var res = f.url(s, Kind.LIVE, ch).getOrNull()!!
        assertEquals("http://cdn.example/play/10.m3u8?token=abc", res.url)
        assertEquals("hls", res.format)
        assertNull("another host gets no headers", res.headers)
        assertEquals("itv", queryParam(lastLink(), "type"))
        assertEquals("ffmpeg http://localhost/ch/10_", queryParam(lastLink(), "cmd"))
        assertEquals("", queryParam(lastLink(), "series"))

        val station = Channel(id = "radio:10", cmd = "ffmpeg http://localhost/radio/10", radio = true)
        res = f.url(s, Kind.LIVE, station).getOrNull()!!
        assertEquals("http://radio.example/10.mp3", res.url)
        assertEquals("mp3", res.format)
        assertEquals("radio", queryParam(lastLink(), "type"))
        assertEquals("a station has no guide", 0, stk.shortListing(s, station, f.env).getOrNull()!!.size)
        assertEquals(0, stk.shortEpg(s, station, f.env).getOrNull()!!.size)

        f.app.http.calls.clear()
        res = f.url(s, Kind.LIVE, Channel(id = "11", cmd = "ffrt http://cdn.example/live/11.m3u8", direct = true)).getOrNull()!!
        assertEquals("http://cdn.example/live/11.m3u8", res.url)
        assertEquals("a plain link needs no request", 0, f.app.http.calls.size)
        res = f.url(s, Kind.MOVIE, Movie(id = "902", cmd = "ffmpeg http://cdn.example/vod/902.mp4", url = "http://cdn.example/vod/902.mp4")).getOrNull()!!
        assertEquals("http://cdn.example/vod/902.mp4", res.url)
        assertEquals(0, f.app.http.calls.size)

        res = f.url(s, Kind.MOVIE, Movie(id = "900", cmd = "/media/900.mpg", hasFiles = true)).getOrNull()!!
        assertEquals("resolved on the portal", "http://portal.example/stalker_portal/media/play.mp4", res.url)
        assertEquals("mp4", res.format)
        assertEquals(StreamHeaders(StalkerProvider.MAG_USER_AGENT, "http://portal.example/", "http://portal.example"), res.headers)
        assertEquals("the movie's first file", "/media/file_77.mpg", queryParam(lastLink(), "cmd"))

        assertTrue(f.url(s, Kind.EPISODE, Episode(id = "s|700:2|2", cmd = "/media/700_2.mpg", series = "2")).isOk)
        assertEquals("2", queryParam(lastLink(), "series"))
        f.url(s, Kind.EPISODE, Episode(id = "v|s1|e2", cmd = "/media/e2.mpg", series = "0", mediaId = "e2", hasFiles = true))
        assertEquals("/media/file_88.mpg", queryParam(lastLink(), "cmd"))
        assertEquals("", queryParam(lastLink(), "series"))

        f.portal.override["itv/create_link"] = """{"js":{"error":"nothing_to_play","cmd":""}}"""
        assertEquals(ErrorCode.NOT_FOUND, code(f.url(s, Kind.LIVE, ch)))
        f.portal.override["itv/create_link"] = """{"js":{"error":"limit"}}"""
        assertEquals(ErrorCode.LIMIT, code(f.url(s, Kind.LIVE, ch)))
        f.portal.override["itv/create_link"] = """{"js":{"cmd":"ffrt4://nope"}}"""
        assertEquals(ErrorCode.NETWORK, code(f.url(s, Kind.LIVE, ch)))
        assertEquals("no command", ErrorCode.NOT_FOUND, code(f.url(s, Kind.LIVE, Channel(id = "1"))))
        assertEquals(ErrorCode.UNSUPPORTED, code(f.url(s, "radio", ch)))

        // Catch-up: the day table's programme at that time, then tv_archive/create_link.
        val now = nowSec()
        val start = now - 3600
        f.portal.override["epg/get_simple_data_table"] = """{"js":{"total_items":2,"data":[
            {"id":"554","name":"Before","start_timestamp":${start - 7200},"stop_timestamp":${start - 3600}},
            {"id":"555","name":"Show","start_timestamp":${start - 30},"stop_timestamp":${start + 1800}}]}}"""
        res = f.url(s, Kind.LIVE, ch, start, 1800).getOrNull()!!
        assertEquals("http://archive.example/555.ts", res.url)
        assertEquals("ts", res.format)
        assertEquals("tv_archive", queryParam(lastLink(), "type"))
        assertEquals("auto /media/555.mpg", queryParam(lastLink(), "cmd"))
        assertEquals(Xt.utcDate(start), queryParam(f.portal.callsTo("get_simple_data_table")[0].url, "date"))
        assertEquals(ErrorCode.NOT_FOUND, code(f.url(s, Kind.LIVE, ch, now - 3 * 86400, 60)))
        assertEquals(ErrorCode.NOT_FOUND, code(f.url(s, Kind.LIVE, ch, now + 60, 60)))
        // A 3-hour archive refuses a programme 10 hours old before asking the portal.
        val short = ch.copy(archiveDays = 1, archiveHours = 3)
        f.app.http.calls.clear()
        assertEquals(ErrorCode.NOT_FOUND, code(f.url(s, Kind.LIVE, short, now - 10 * 3600, 60)))
        assertEquals(0, f.app.http.calls.size)
        assertEquals(ErrorCode.UNSUPPORTED, code(f.url(s, Kind.LIVE, Channel(id = "11"), start)))
        f.portal.override["epg/get_simple_data_table"] = """{"js":{"data":[]}}"""
        f.portal.override["itv/get_simple_data_table"] = """{"js":{"data":[]}}"""
        assertEquals("nothing archived", ErrorCode.NOT_FOUND, code(f.url(s, Kind.LIVE, ch, start)))
        assertFalse(stk.streamUrlIsLocal)
    }

    @Test fun guideAndAccount() {
        val f = Fixture()
        val s = source()
        val ch = Channel(id = "10")
        val progs = stk.shortListing(s, ch, f.env).getOrNull()!!
        assertEquals(2, progs.size)
        assertEquals("Now-ish", progs[0].title)
        assertEquals(1893456000L, progs[0].start)
        assertEquals(1893459600L, progs[0].stop)
        assertEquals("Daily news", progs[1].desc)
        assertEquals("one per start", "Later", progs[1].title)
        val asked = f.portal.callsTo("get_short_epg")
        assertEquals("10", queryParam(asked[0].url, "ch_id"))
        assertEquals("10", queryParam(asked[0].url, "size"))
        assertEquals(0, stk.shortListing(s, Channel(id = ""), f.env).getOrNull()!!.size)
        assertEquals("no day table: the guide gets the short listing", 2, stk.shortEpg(s, ch, f.env).getOrNull()!!.size)

        f.app.http.calls.clear()
        f.portal.override["epg/get_simple_data_table"] = """{"js":{"total_items":1,"data":[{"id":"1","name":"Old","start_timestamp":1577836800,"stop_timestamp":1577840400}]}}"""
        assertEquals("the day table keeps the past", 1, stk.dataTable(s, ch, 1577836800, f.env).getOrNull()!!.size)
        assertEquals("2020-01-01", queryParam(f.portal.callsTo("get_simple_data_table")[0].url, "date"))
        assertEquals("the guide gets the day table", "Old", stk.shortEpg(s, ch, f.env).getOrNull()!![0].title)

        assertEquals(Account(status = "Active", expires = Xt.epoch(2031, 1, 1, 0, 0, 0, "")), stk.account(s, f.env).getOrNull())
        val fromProfile = stk.accountOf(o("{}"), o("""{"status":0,"account_info":{"expire_billing_date":"2030-01-01 00:00:00"}}"""))
        assertEquals(Account(status = "Active", expires = 1893456000), fromProfile)
        assertEquals("Blocked (3)", stk.accountOf(o("{}"), o("""{"status":3}""")).status)
    }

    @Test fun failures() {
        val f = Fixture()
        val s = source("stk-bad")

        // Nothing on the host answers like a portal.
        f.portal.anyEndpoint = true
        f.portal.override["itv/get_genres"] = "<html>Welcome to nginx</html>"
        assertEquals(ErrorCode.NOT_FOUND, code(f.sync(s)))
        assertEquals("every candidate tried", 4, f.portal.callsTo("get_genres").size)

        // The host doesn't answer at all: one candidate is enough.
        f.portal.reset()
        f.portal.status["itv/get_genres"] = 0
        f.portal.anyEndpoint = true
        assertEquals(ErrorCode.NETWORK, code(f.sync(s)))
        assertEquals(1, f.portal.callsTo("get_genres").size)

        // The handshake is refused.
        f.portal.reset()
        f.portal.override["stb/handshake"] = "Access denied."
        assertEquals(ErrorCode.AUTH, code(f.sync(s)))

        // The profile says the MAC isn't registered.
        f.portal.reset()
        f.portal.override["stb/get_profile"] = """{"js":{"status":1,"msg":"MAC address 00:1a:79:ab:cd:ef is not registered"}}"""
        val res = f.sync(s)
        assertEquals(ErrorCode.AUTH, code(res))
        assertFalse("the MAC is not in the message", res.errOrNull()!!.message.lowercase().contains("00:1a:79"))
        assertFalse(f.cache.hasCatalog(s.id))

        // A login portal (status 2) needs a user name sources here don't have.
        f.portal.reset()
        f.portal.override["stb/get_profile"] = """{"js":{"status":2}}"""
        assertEquals(ErrorCode.AUTH, code(f.sync(s)))

        // The channel list fails: nothing changes.
        f.portal.reset()
        f.portal.status["itv/get_all_channels"] = 0
        assertEquals(ErrorCode.NETWORK, code(f.sync(s)))
        assertFalse(f.cache.hasCatalog(s.id))
    }
}
