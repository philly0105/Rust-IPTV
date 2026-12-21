package com.philly.tsrustiptv.core

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.zip.GZIPOutputStream

/**
 * Port of roku/tests/m3u-catalog.test.brs and m3u-sync.test.brs: classification, series detection
 * and grouping, titles, a whole import of the fixture playlist through the Cache, an M3U source
 * end to end through the Catalog, plus what differs here: gzipped playlists and a 200,000-entry
 * playlist.
 */
class M3uTest {
    private fun qt(s: String) = "\"$s\""

    private fun code(o: Outcome<*>): ErrorCode? = o.errOrNull()?.code

    private fun entry(name: String, url: String, group: String) = M3uEntry().also {
        it.name = name
        it.url = url
        it.group = group
    }

    /** The first entry of a playlist fragment. */
    private fun first(text: String): M3uEntry = M3uParser.parseText("#EXTM3U\n$text\n").entries[0]

    private fun gzip(bytes: ByteArray): ByteArray = ByteArrayOutputStream().also { out -> GZIPOutputStream(out).use { it.write(bytes) } }.toByteArray()

    private val sample: ByteArray get() = Fixtures.bytes("m3u/sample.m3u")

    private fun m3uSource(id: String, epgUrl: String = "", userAgent: String = "") =
        Source(id = id, type = "m3u", name = id, url = "http://playlist.example/$id/get.php", epgUrl = epgUrl, userAgent = userAgent)

    /** Writes a playlist to a work folder and imports it for `sourceId`. */
    private fun importPlaylist(app: TestApp, sourceId: String, playlist: ByteArray, progress: SyncReporter? = null): Outcome<Counts> {
        val dir = Fixtures.tempDir("m3u-work")
        val file = File(dir, "playlist.m3u").apply { writeBytes(playlist) }
        val out = M3u.importFile(app.store.source(sourceId)!!, file, dir, app.env, progress, 4096)
        assertFalse("the download is removed", file.exists())
        return out
    }

    private fun importPlaylist(app: TestApp, sourceId: String, playlist: String): Outcome<Counts> = importPlaylist(app, sourceId, playlist.toByteArray())

    @Test fun classification() {
        assertEquals("live by default", "live", M3u.classify(entry("Ch", "http://h/live/1.m3u8", "News")))
        assertEquals("xtream movie path", "movie", M3u.classify(entry("M", "http://h/movie/u/p/1.ts", "")))
        assertEquals("xtream series path", "movie", M3u.classify(entry("S", "http://h:8080/series/u/p/1.mp4", "")))
        assertEquals("mkv file", "movie", M3u.classify(entry("M", "http://h/a/film.MKV?x=1", "")))
        assertEquals("mp4 in a vod group", "movie", M3u.classify(entry("M", "http://h/a/film.mp4", "VOD | Action")))
        assertEquals("mp4 in a film group", "movie", M3u.classify(entry("M", "http://h/a/film.mp4", "Films")))
        assertEquals("mp4 elsewhere is live", "live", M3u.classify(entry("Loop", "http://h/a/loop.mp4", "Kids")))
        assertEquals("radio", M3u.classify(entry("R", "http://h/r.mp3", "").also { it.radio = true }))
        assertEquals("/a/b.ts", M3u.urlPathLower("HTTP://Host:80/A/B.TS?Q=1#F"))
        assertEquals("no path", "", M3u.urlPathLower("http://host"))
        assertEquals("mkv", M3u.urlExt("http://h/a/b.MKV?t=1"))
        assertEquals("no ext", "", M3u.urlExt("http://h/a/b"))
        assertEquals("long ext", "", M3u.urlExt("http://h/a/b.toolong"))
    }

    @Test fun episodeMarkers() {
        val mk = M3u.marker("Dark S01E02")!!
        assertEquals(1 to 2, mk.season to mk.episode)
        assertEquals("S01E02", "Dark S01E02".substring(mk.start, mk.finish))
        val cases = listOf(
            Triple("Dark S01 E02", 1, 2), Triple("Dark s1.e2", 1, 2), Triple("Dark S01 Ep 03", 1, 3), Triple("Dark - S02-E10 - Title", 2, 10),
            Triple("Dark 1x02", 1, 2), Triple("Dark 10x115 Finale", 10, 115), Triple("Dark Season 3 Episode 4", 3, 4),
            Triple("The Show S00E01 Special", 0, 1), Triple("Show S01E01E02", 1, 1),
        )
        for ((title, season, episode) in cases) {
            val found = M3u.marker(title)
            assertNotNull("marker in $title", found)
            assertEquals("numbers of $title", season to episode, found!!.season to found.episode)
        }
        for (title in listOf("Heat (1995)", "4x4 Off-road", "1920x1080 Demo", "Mission: Impossible", "SE7EN", "Bus 1x2", "Episodes S01", "PS5E02 review")) {
            assertNull("no marker in $title", M3u.marker(title))
        }
    }

    @Test fun seriesDetection() {
        var d = M3u.detect(first("#EXTINF:-1 group-title=" + qt("EN | Drama") + ",EN - Dark (2017) S01 E02 - Lies\nhttp://h:8080/series/u/p/5002.mkv"))!!
        assertEquals("show before marker", "EN - Dark (2017)", d.show)
        assertEquals(1 to 2, d.season to d.episode)
        assertEquals("title after marker", "Lies", d.title)
        d = M3u.detect(first("#EXTINF:-1,Dark Pilot\nhttp://h:8080/series/u/p/5001.mp4"))!!
        assertEquals("series url without marker", "Dark Pilot", d.show)
        assertFalse(d.numbered)
        assertNotNull("marker on a file url", M3u.detect(first("#EXTINF:-1,Dark 1x03\nhttp://h/dark.103.mkv")))
        assertNull("plain movie", M3u.detect(first("#EXTINF:-1,Heat (1995)\nhttp://h:8080/movie/u/p/1.mkv")))
        d = M3u.detect(first("#EXTINF:-1 tvg-name=" + qt("Dark S01E01") + " group-title=" + qt("G") + ",S01E01 Secrets\nhttp://h/series/u/p/1.mp4"))!!
        assertEquals("show from tvg-name", "Dark", d.show)
        d = M3u.detect(first("#EXTINF:-1 group-title=" + qt("Dark") + ",S01E01\nhttp://h/series/u/p/1.mp4"))!!
        assertEquals("show from group", "Dark", d.show)
        assertEquals("title is the name when nothing follows", "S01E01", d.title)
        d = M3u.detect(first("#EXTINF:-1 tvg-name=" + qt("Dark (2017)") + " group-title=" + qt("Drama") + ",S01E01 - Secrets\nhttp://h/series/u/p/1.mp4"))!!
        assertEquals("plain tvg-name names the show", "Dark (2017)", d.show)
        d = M3u.detect(first("#EXTINF:-1 tvg-name=" + qt("Secrets") + " group-title=" + qt("Drama") + ",S01E01 - Secrets\nhttp://h/series/u/p/1.mp4"))!!
        assertEquals("tvg-name repeating the title does not", "Drama", d.show)
    }

    @Test fun titles() {
        val cases = listOf(
            Triple("The Matrix (1999)", "The Matrix", 1999), Triple("The Matrix [4K] (1999)", "The Matrix", 1999),
            Triple("The Matrix - 1999", "The Matrix", 1999), Triple("Dune Part Two (2024) [MULTI-SUB] FHD", "Dune Part Two", 2024),
            Triple("Inception 1080p HEVC", "Inception", 0), Triple("Heat (VOSTFR) (1995)", "Heat", 1995),
            Triple("EN - The Matrix (1999)", "The Matrix", 1999), Triple("|EN| The Matrix", "The Matrix", 0),
            Triple("[FR] Amélie (2001)", "Amélie", 2001), Triple("EN: Up (2009)", "Up", 2009),
            Triple("4K-EN - Oppenheimer (2023)", "Oppenheimer", 2023), Triple("CSI: Miami", "CSI: Miami", 0),
            Triple("24: Legacy", "24: Legacy", 0), Triple("Blade Runner 2049", "Blade Runner 2049", 0), Triple("1917 (2019)", "1917", 2019),
            Triple("HD", "HD", 0), Triple("Movie (3000)", "Movie (3000)", 0), Triple("Spaced – 1999", "Spaced", 1999),
        )
        for ((title, base, year) in cases) {
            val tb = M3u.titleBase(title)
            assertEquals("base of $title", base, tb.base)
            assertEquals("year of $title", year, tb.year)
        }
        assertEquals(listOf("US", "UK"), M3u.countryTags("The Office [us] [4K] [UK]"))
        assertEquals("a leading tag is a prefix", emptyList<String>(), M3u.countryTags("[US] The Office"))
        assertEquals("dark", M3u.showTitle("EN - Dark (2017)").norm)
        assertEquals("the office (us)", M3u.showTitle("The Office [US]").norm)
    }

    @Test fun episodeIdsDoNotFollowPlaylistOrder() {
        fun row(name: String, seed: String = "S1E2") = M3uEpisodeRow(k = 0, s = 1, n = 2, nm = name, sd = seed)
        fun idsByName(eps: List<M3uEpisodeRow>): Map<String, String> = eps.map { it.nm }.zip(M3u.episodeIds(eps, "s1")).toMap()
        val en = row("EN - Dark S01E02")
        val de = row("DE - Dark S01E02")
        val fr = row("FR - Dark S01E02")
        val all = idsByName(listOf(en, de, fr))
        assertEquals("three versions, three ids", 3, all.values.toSet().size)
        assertEquals("reordered keeps ids", all, idsByName(listOf(fr, en, de)))
        for (rest in listOf(listOf(en, de), listOf(fr, de), listOf(de))) {
            for ((name, id) in idsByName(rest)) assertEquals("a version leaving keeps $name", all[name], id)
        }
        assertEquals("an episode alone has the seed hash", M3u.hash16("s1\nS1E2"), idsByName(listOf(en))["EN - Dark S01E02"])
        val twins = M3u.episodeIds(listOf(row("Same", "x"), row("Same", "x")), "s1")
        assertNotEquals("same names get distinct ids", twins[0], twins[1])
    }

    @Test fun hashesAreTheStartOfSha256() {
        assertEquals("ba7816bf8f01cfea", M3u.hash16("abc"))
        assertEquals("ba7816bf", M3u.hash8("abc"))
        assertEquals("000000000000002a", M3u.hex16(42))
        val set = LongSet()
        assertTrue(set.add(0))
        assertFalse(set.add(0))
        for (i in 1L..5000) assertTrue(set.add(i * 0x9E3779B97F4A7C15uL.toLong()))
        for (i in 1L..5000) assertFalse(set.add(i * 0x9E3779B97F4A7C15uL.toLong()))
    }

    @Test fun spoolFiles() {
        val dir = Fixtures.tempDir("m3u-spool")
        val texts = listOf("", "plain", "a, b\nc\r\td", "Télé Café 日本 Ünï", "😀 two halves", "x".repeat(70_000))
        M3uSpool(dir).use { spool ->
            // A work file left by an import before is written over, not added to.
            spool.file.writeText("left over")
            val a = spool.part()
            val b = spool.part()
            a.int(7)
            a.string(texts[0])
            b.long(Long.MIN_VALUE)
            spool.flush()
            assertEquals("what waited is in the work file", 16L, spool.file.length())
            a.int(-2)
            spool.flush()
            a.long(-0x0123456789ABCDEFL)
            b.int(Int.MAX_VALUE)
            spool.flush()
            // The rest stays in memory: a part is read from its pieces of the file, then from there.
            for (t in texts) a.string(t)
            M3uSpoolReader(a.open()).use { r ->
                assertEquals(7, r.int())
                assertEquals("", r.string())
                assertEquals("a part's pieces in the order written", -2, r.int())
                assertEquals(-0x0123456789ABCDEFL, r.long())
                assertEquals("text comes back as written, longer than a read buffer too", texts, texts.map { r.string() })
            }
            M3uSpoolReader(b.open()).use { r ->
                assertEquals(Long.MIN_VALUE, r.long())
                assertEquals(Int.MAX_VALUE, r.int())
            }
            // Far more than is kept in memory: it is written out on the way.
            val big = spool.part()
            repeat(100) { big.string(texts[5]) }
            assertTrue("written before the end", spool.file.length() > 4_000_000)
            M3uSpoolReader(big.open()).use { r -> repeat(100) { assertEquals(70_000, r.string().length) } }
            // Rows that end early are a broken work file, not the end of the rows.
            M3uSpoolReader(b.open()).use { r ->
                assertEquals(Long.MIN_VALUE, r.long())
                assertEquals(Int.MAX_VALUE, r.int())
                assertTrue(runCatching { r.int() }.exceptionOrNull() is java.io.IOException)
            }
        }
        assertTrue("closed: the work folder can go", dir.deleteRecursively())
        // What fits in memory makes no work file.
        val small = Fixtures.tempDir("m3u-spool")
        M3uSpool(small).use { spool ->
            val part = spool.part()
            part.string("stays in memory")
            M3uSpoolReader(part.open()).use { assertEquals("stays in memory", it.string()) }
            assertFalse(spool.file.exists())
        }
    }

    @Test fun wholeImportOfTheFixture() {
        val app = TestApp()
        val cache = app.cache
        app.store.saveSource(m3uSource("m1", userAgent = "SrcAgent/2"))
        val stages = HashSet<String>()
        var calls = 0
        val res = importPlaylist(app, "m1", sample) { stage, _, _ ->
            calls++
            stages.add(stage)
        }
        assertEquals(Counts(live = 13, movie = 3, series = 4), res.getOrNull())
        assertTrue("progress reported", calls >= 4)
        assertEquals(setOf("live", "movie", "series"), stages)
        assertEquals(4, cache.meta("m1")!!.counts.series)

        val groups = cache.groups("m1", Kind.LIVE)!!
        assertEquals("live groups in playlist order", listOf("News, UK", "Sports", "Sports Extra", "Monde", "Uncategorized", "Radio", "Loops"), groups.map { it.name })
        assertEquals(listOf(4, 2, 1, 2, 2, 1, 1), groups.map { it.count })
        assertEquals(M3u.hash8("News, UK"), groups[0].id)
        assertEquals("uncategorized id", M3u.hash8(""), groups[4].id)
        assertEquals(Kind.LIVE, groups[0].kind)
        fun live(g: Int) = cache.items("m1", Kind.LIVE, g)!!.map { it as Channel }
        val news = live(0)
        val bbc = news[0]
        assertEquals("BBC One HD", bbc.name)
        assertEquals(101, bbc.num)
        assertEquals("bbc1.uk", bbc.epgId)
        assertEquals("http://img.example/bbc1.png", bbc.logo)
        assertEquals(groups[0].id, bbc.groupId)
        assertEquals("hd", bbc.quality)
        assertTrue(bbc.archive)
        assertEquals(7, bbc.archiveDays)
        assertEquals(Catchup("xc", ""), bbc.catchup)
        assertEquals("header shift default", "+1", bbc.tvgShift)
        assertEquals(M3u.hash16(bbc.url + "\n" + bbc.name), bbc.id)
        val sky = news[1]
        assertEquals("counter number", 2, sky.num)
        assertEquals("own shift", "-2", sky.tvgShift)
        assertEquals("append", sky.catchup?.type)
        assertEquals("days default to one", 1, sky.archiveDays)
        assertEquals("tvg-rec days", 3, news[2].archiveDays)
        assertFalse("rtmp shift is no archive", news[3].archive)
        assertNull("no catch-up kept", news[3].catchup)
        assertEquals(0, news[3].archiveDays)
        val sports = live(1)
        assertEquals("vlcopt headers", StreamHeaders(userAgent = "FixtureAgent/1.0", referrer = "http://referer.example/"), sports[0].headers)
        assertEquals("chno over counter", 7, sports[1].num)
        assertEquals("kodi format", "dash", sports[1].fmt)
        assertEquals("pipe headers", StreamHeaders(userAgent = "Pipe Agent", referrer = "http://pipe.example/"), live(2)[0].headers)
        assertEquals("utf-8 name kept", "Télé Café 日本 Ünï", live(3)[0].name)
        assertEquals("radio flag", true, live(5)[0].radio)
        assertNull(bbc.radio)
        assertEquals("last number", 13, live(4)[1].num)

        assertEquals(listOf("VOD | Movies", "Cinema"), cache.groups("m1", Kind.MOVIE)!!.map { it.name })
        val movies = cache.items("m1", Kind.MOVIE, 0)!!.map { it as Movie }
        assertEquals("Heat (1995)", movies[0].name)
        assertEquals("1995", movies[0].year)
        assertEquals("mkv", movies[0].ext)
        assertEquals("http://img.example/heat.jpg", movies[0].poster)
        assertEquals("1999", movies[1].year)
        assertEquals("mp4", movies[1].ext)
        assertEquals("plain film", "", (cache.items("m1", Kind.MOVIE, 1)!![0] as Movie).year)

        val seriesGroups = cache.groups("m1", Kind.SERIES)!!
        assertEquals(listOf("Series | Drama", "Series | Comedy"), seriesGroups.map { it.name })
        assertEquals("shows per group", listOf(2, 2), seriesGroups.map { it.count })
        val drama = cache.items("m1", Kind.SERIES, 0)!!.map { it as Series }
        val dark = drama[0]
        assertEquals("show title as written first", "Dark (2017)", dark.name)
        assertEquals("2017", dark.year)
        assertEquals("http://img.example/dark.jpg", dark.poster)
        assertTrue("series id starts with its group id", dark.id.startsWith(seriesGroups[0].id) && dark.id.length == 16)
        assertEquals("Talk Show", drama[1].name)
        assertEquals("local versions stay apart", listOf("The Office [US]", "The Office [UK]"), cache.items("m1", Kind.SERIES, 1)!!.map { it.name })

        fun info(sourceId: String, id: String) = M3uProvider.seriesInfo(app.store.source(sourceId)!!, id, app.env)
        val darkInfo = info("m1", dark.id).getOrNull()!!
        val seasons = darkInfo.seasons
        assertEquals(2, seasons.size)
        assertEquals("Season 1", seasons[0].name)
        assertEquals(listOf(1, 2), seasons.map { it.num })
        val s1 = seasons[0].episodes
        assertEquals("season 1 in episode order", listOf(1, 2), s1.map { it.num })
        assertEquals(listOf("Secrets", "Lies"), s1.map { it.title })
        assertEquals(2400, s1[0].duration)
        assertEquals("mkv", s1[0].ext)
        assertEquals("http://panel.example:8080/series/user/pass/5001.mkv", s1[0].url)
        assertEquals("still same as poster left out", "", s1[0].still)
        assertEquals("own still", "http://img.example/dark-s2.jpg", seasons[1].episodes[0].still)
        assertEquals("episode title is the name when nothing follows", "Dark (2017) S02E01", seasons[1].episodes[0].title)
        assertTrue("episode ids differ", s1[0].id != s1[1].id && s1[0].id.length == 16)
        assertEquals("2017", darkInfo.year)
        val talk = info("m1", drama[1].id).getOrNull()!!.seasons
        assertEquals("unnumbered in playlist order", listOf(1, 2), talk[0].episodes.map { it.num })
        assertEquals(1, talk[0].num)
        assertEquals("missing series", ErrorCode.NOT_FOUND, code(info("m1", dark.id + "x")))
        assertEquals("missing group", ErrorCode.NOT_FOUND, code(info("m1", "zzzzzzzz00000000")))

        // Re-importing keeps every id.
        val darkEp = s1[0].id
        assertTrue(importPlaylist(app, "m1", sample).isOk)
        assertEquals("channel id stable", bbc.id, cache.items("m1", Kind.LIVE, 0)!![0].id)
        assertEquals("series id stable", dark.id, cache.items("m1", Kind.SERIES, 0)!![0].id)
        assertEquals("episode id stable", darkEp, info("m1", dark.id).getOrNull()!!.seasons[0].episodes[0].id)

        // Episode ids don't follow the URL (rotating tokens).
        app.store.saveSource(m3uSource("m2"))
        importPlaylist(app, "m2", "#EXTM3U\n#EXTINF:-1 group-title=" + qt("Series | Drama") + ",Dark (2017) S01E01\nhttp://panel.example:8080/series/NEW/TOKEN/5001.mkv\n")
        val two = cache.items("m2", Kind.SERIES, 0)!![0]
        assertEquals("same show, same id", dark.id, two.id)
        assertEquals("same episode, same id", darkEp, info("m2", two.id).getOrNull()!!.seasons[0].episodes[0].id)

        // Stream addresses.
        val src = app.store.source("m1")!!
        fun stream(kind: String, item: Playable, start: Long? = null, duration: Int? = null) =
            M3uProvider.streamUrl(src, StreamRequest(kind, item, start, duration), app.env)
        assertEquals(
            StreamAddress("http://panel.example:8080/live/user/pass/101.m3u8", "hls", StreamHeaders(userAgent = "SrcAgent/2")),
            stream(Kind.LIVE, bbc).getOrNull(),
        )
        var address = stream(Kind.LIVE, sports[0]).getOrNull()!!
        assertEquals("channel headers over the source's", StreamHeaders(userAgent = "FixtureAgent/1.0", referrer = "http://referer.example/"), address.headers)
        assertEquals("ts", address.format)
        assertEquals("kodi dash format", "dash", stream(Kind.LIVE, sports[1]).getOrNull()!!.format)
        address = stream(Kind.LIVE, bbc, 1791712800, 5400).getOrNull()!!
        assertEquals("xc catch-up url", "http://panel.example:8080/timeshift/user/pass/90/2026-10-11:10-00/101.m3u8", address.url)
        assertEquals("hls", address.format)
        assertEquals("no catch-up", ErrorCode.UNSUPPORTED, code(stream(Kind.LIVE, news[3], 1791712800, 5400)))
        address = stream(Kind.MOVIE, movies[0], 1791712800).getOrNull()!!
        assertEquals("movie ignores start", movies[0].url, address.url)
        assertEquals("mkv", address.format)
        assertEquals("episode stream", s1[0].url, stream(Kind.EPISODE, s1[0]).getOrNull()!!.url)
        assertEquals("no url", ErrorCode.NOT_FOUND, code(stream(Kind.LIVE, Channel(id = "x"))))
        val bare = M3uProvider.streamUrl(m3uSource("z"), StreamRequest(Kind.LIVE, Channel(id = "c", url = "http://h/a.mp4")), app.env).getOrNull()!!
        assertNull("no headers at all", bare.headers)
        assertEquals("mp4", bare.format)

        // The rest of the provider.
        assertEquals("", M3uProvider.movieInfo(src, movies[0].id, app.env).getOrNull()!!.plot)
        assertEquals(Outcome.Ok(null), M3uProvider.account(src, app.env))
        assertEquals(0, M3uProvider.shortEpg(src, bbc, app.env).getOrNull()!!.size)
        assertEquals("no address", ErrorCode.FORMAT, code(M3uProvider.sync(src.copy(url = " "), app.env) { _, _, _ -> }))
    }

    @Test fun guideAddressFromTheHeader() {
        val app = TestApp()
        fun epg(id: String) = app.store.source(id)!!.epgUrl
        app.store.saveSource(m3uSource("m1"))
        importPlaylist(app, "m1", sample)
        // The first address listed: a gzipped guide is read here (the Roku channel skips it).
        assertEquals("http://epg.example/guide.xml.gz", epg("m1"))
        assertEquals("marked as the playlist's", M3u.hash8("http://epg.example/guide.xml.gz"), app.store.source("m1")!!.epgAuto)

        app.store.saveSource(m3uSource("m3", epgUrl = "http://mine.example/guide.xml"))
        importPlaylist(app, "m3", sample)
        assertEquals("user's guide address kept", "http://mine.example/guide.xml", epg("m3"))

        importPlaylist(app, "m1", "#EXTM3U x-tvg-url=" + qt("http://epg.example/new.xml") + "\n#EXTINF:-1,A\nhttp://h/a.m3u8\n")
        assertEquals("the playlist's guide address follows the playlist", "http://epg.example/new.xml", epg("m1"))
        app.store.updateSource("m1") { it.copy(epgUrl = "http://typed.example/x.xml") }
        importPlaylist(app, "m1", sample)
        assertEquals("a typed guide address is never replaced", "http://typed.example/x.xml", epg("m1"))

        assertEquals("http://a/g.xml.gz?x=1", M3u.pickEpgUrl(listOf("http://a/g.xml.gz?x=1", "http://a/g.xml")))
        assertEquals("", M3u.pickEpgUrl(emptyList()))
    }

    @Test fun failuresKeepThePreviousCatalog() {
        val app = TestApp()
        app.store.saveSource(m3uSource("m1"))
        assertTrue(importPlaylist(app, "m1", sample).isOk)
        assertEquals("empty playlist", ErrorCode.PARSE, code(importPlaylist(app, "m1", "#EXTM3U\n")))
        assertEquals("not a playlist", ErrorCode.FORMAT, code(importPlaylist(app, "m1", "<html><body>Forbidden</body></html>\n")))
        assertEquals("an empty file", ErrorCode.FORMAT, code(importPlaylist(app, "m1", ByteArray(0))))
        assertEquals("a cut-off gzip file", ErrorCode.FORMAT, code(importPlaylist(app, "m1", byteArrayOf(0x1F, 0x8B.toByte(), 8, 0, 0, 0))))
        assertEquals("a damaged gzip file", ErrorCode.FORMAT, code(importPlaylist(app, "m1", gzip(sample).also { it[it.size / 2] = (it[it.size / 2] + 1).toByte() }.copyOf(200))))
        assertEquals("UTF-16", ErrorCode.FORMAT, code(importPlaylist(app, "m1", byteArrayOf(0xFF.toByte(), 0xFE.toByte(), 0x23, 0, 0x45, 0))))
        val dir = Fixtures.tempDir("m3u-work")
        assertEquals("a missing file", ErrorCode.STORAGE, code(M3u.importFile(app.store.source("m1")!!, File(dir, "none.m3u"), dir, app.env, null)))
        assertEquals("previous catalog kept", 13, app.cache.meta("m1")!!.counts.live)
        assertEquals(7, app.cache.groups("m1", Kind.LIVE)!!.size)

        // A cancelled caller interrupts the worker: the import stops and nothing is committed.
        Thread.currentThread().interrupt()
        try {
            importPlaylist(app, "m1", "#EXTM3U\n#EXTINF:-1,A\nhttp://h/a.m3u8\n")
            throw AssertionError("the import went on")
        } catch (e: InterruptedException) {
            // Expected.
        } finally {
            Thread.interrupted()
        }
        assertEquals(13, app.cache.meta("m1")!!.counts.live)
        assertFalse("staged catalog dropped", File(app.cache.root, "m1~new").exists())
    }

    @Test fun gzippedPlaylistsAreRead() {
        val app = TestApp()
        app.store.saveSource(m3uSource("m1"))
        // Told by its first bytes: the file is named playlist.m3u like any other download.
        assertEquals(Counts(live = 13, movie = 3, series = 4), importPlaylist(app, "m1", gzip(sample)).getOrNull())
        assertEquals("Télé Café 日本 Ünï", app.cache.items("m1", Kind.LIVE, 3)!![0].name)
        // A file that only looks gzipped by name is read as it is.
        app.store.saveSource(m3uSource("m2").copy(url = "http://playlist.example/list.m3u.gz"))
        app.http.on("list.m3u.gz", body = Fixtures.text("m3u/sample.m3u"))
        assertEquals(13, runBlocking { app.catalog.sync("m2") }.getOrNull()!!.live)
    }

    /** Port of roku/tests/m3u-sync.test.brs. */
    @Test fun sourceEndToEndThroughTheCatalog() = runBlocking {
        val app = TestApp()
        val cat = app.catalog
        app.store.saveSource(m3uSource("p1", userAgent = "Agent/1").copy(url = "http://playlist.example/get.php?type=m3u_plus"))
        app.http.on("get.php", body = Fixtures.text("m3u/sample.m3u"))

        val groups = cat.groups("p1", Kind.LIVE).getOrNull()!!
        assertEquals("first read syncs", 1, app.http.calls.size)
        assertEquals("download sends the source's user agent", "Agent/1", app.http.calls[0].opts.userAgent)
        assertEquals(7, groups.size)
        var src = app.store.source("p1")!!
        assertTrue(src.lastSync > 0)
        assertEquals(Counts(live = 13, movie = 3, series = 4), src.counts)
        assertEquals("http://epg.example/guide.xml.gz", src.epgUrl)
        assertFalse("download work folder removed", M3u.workDir(app.cache, "p1").exists())

        val sports = cat.channels("p1", 1).getOrNull()!!
        assertEquals(2, sports.size)
        val espn = sports[0]
        assertEquals("ESPN", espn.name)
        val address = cat.streamUrl("p1", Kind.LIVE, espn).getOrNull()!!
        assertEquals("ts", address.format)
        assertEquals("FixtureAgent/1.0", address.headers?.userAgent)

        assertEquals(2, cat.groups("p1", Kind.SERIES).getOrNull()!!.size)
        val shows = cat.series("p1", 0).getOrNull()!!
        val info = cat.seriesInfo("p1", shows[0].id).getOrNull()!!
        assertEquals(2, info.seasons.size)
        assertNull("m3u series info not cached (a re-sync may add episodes)", app.cache.readSeriesInfo("p1", shows[0].id))
        val ep = info.seasons[0].episodes[0]
        assertEquals("mkv", cat.streamUrl("p1", Kind.EPISODE, ep).getOrNull()!!.format)
        assertTrue(cat.movieInfo("p1", "x").isOk)
        assertNull(cat.account("p1").getOrNull())
        assertTrue(cat.search("espn", 5).isOk)

        // A failed download keeps the catalog and says why.
        app.http.fail("get.php")
        assertEquals("with the download's error", ErrorCode.NETWORK, code(cat.sync("p1", force = true)))
        assertEquals("catalog kept", 7, app.cache.groups("p1", Kind.LIVE)!!.size)
        assertFalse(M3u.workDir(app.cache, "p1").exists())
        app.http.on("get.php", status = 404)
        assertEquals(ErrorCode.NOT_FOUND, code(cat.sync("p1", force = true)))

        // A gzipped answer syncs the same.
        app.http.onBytes("get.php", gzip(sample))
        assertEquals(13, cat.sync("p1", force = true).getOrNull()!!.live)
        assertEquals("downloaded again", 4, app.http.calls.size)

        // Stream addresses and series info answer while a sync is downloading (no request).
        val entered = CountDownLatch(1)
        val release = CountDownLatch(1)
        app.http.on("get.php") {
            entered.countDown()
            release.await(20, TimeUnit.SECONDS)
            HttpResult(200, Fixtures.text("m3u/sample.m3u"), null)
        }
        val running = async(Dispatchers.Default) { cat.sync("p1", force = true) }
        assertTrue(entered.await(10, TimeUnit.SECONDS))
        withTimeout(5000) {
            assertTrue(cat.streamUrl("p1", Kind.LIVE, espn).isOk)
            assertEquals(2, cat.seriesInfo("p1", shows[0].id).getOrNull()!!.seasons.size)
        }
        release.countDown()
        assertTrue(running.await().isOk)
        src = app.store.source("p1")!!
        assertEquals(13, src.counts.live)
    }

    @Test fun anUnchangedPlaylistIsNotImportedAgain() = runBlocking {
        val app = TestApp()
        val cat = app.catalog
        val cache = app.cache
        app.store.saveSource(m3uSource("p1").copy(url = "http://playlist.example/get.php"))
        val text = Fixtures.text("m3u/sample.m3u")
        app.http.on("get.php", body = text)
        val counts = Counts(live = 13, movie = 3, series = 4)
        val dir = cache.dir("p1")
        fun files(): Map<String, Long> = dir.listFiles()!!.filter { it.isFile }.associate { it.name to it.lastModified() }

        /** Syncs, and says whether the catalog was written again. */
        suspend fun imported(want: Counts = counts): Boolean {
            val before = cache.generation("p1")
            val had = app.store.source("p1")!!.counts
            val calls = app.http.calls.size
            assertEquals(want, cat.sync("p1", force = true).getOrNull())
            assertEquals("one download a sync", calls + 1, app.http.calls.size)
            assertFalse("work folder removed", M3u.workDir(cache, "p1").exists())
            val written = cache.generation("p1") != before
            // What tells the worker that no screen has a list to read again: no catalog file
            // written, and the counts the source already had.
            if (!written) assertEquals("a playlist passed over answers the source's counts", had, want)
            return written
        }

        assertTrue("the first sync imports", imported())
        val stamp = cache.decode("p1", M3u.STAMP_FILE, M3uStamp.serializer())!!
        assertEquals(64, stamp.digest.length)
        assertEquals(cache.meta("p1")!!.syncedAt, stamp.syncedAt)
        assertEquals(1, stamp.episodeFiles)
        val written = files()
        val meta = cache.meta("p1")
        val channel = cache.items("p1", Kind.LIVE, 0)!![0]
        val streaming = streamingIndexOf(app)
        assertEquals("the Streaming index reads the catalog", 1, streaming.refresh().partsBuilt)
        val generation = streaming.status.value.generation

        // The same bytes again: downloaded, and nothing else. No file is touched and nothing staged.
        val told = app.store.sourcesChanged.value
        val change = app.store.changes.value
        assertFalse("the same playlist is not imported", imported())
        assertFalse(imported())
        assertEquals("no screen is told to load its lists again", told, app.store.sourcesChanged.value)
        assertEquals(change, app.store.changes.value)
        assertEquals("no file written", written, files())
        assertEquals(meta, cache.meta("p1"))
        assertFalse(File(cache.root, "p1~new").exists())
        assertEquals(channel, cache.items("p1", Kind.LIVE, 0)!![0])
        assertTrue("the sync still counts as one", app.store.source("p1")!!.lastSync > 0)
        // The Streaming index, which looks again after every sync, finds nothing to build.
        streaming.refresh().let { assertTrue("built $it", it.partsBuilt == 0 && it.categoriesBuilt == 0 && !it.merged) }
        assertEquals("the Streaming screens keep what they show", generation, streaming.status.value.generation)

        // The guide address is looked after as an import does: emptied by the user, it is the playlist's again.
        app.store.updateSource("p1") { it.copy(epgUrl = "", epgAuto = "") }
        assertFalse(imported())
        assertEquals("http://epg.example/guide.xml.gz", app.store.source("p1")!!.epgUrl)

        // One byte more is another playlist; then the first one again is another again.
        app.http.on("get.php", body = "$text#EXTINF:-1 group-title=\"News, UK\",Late arrival\nhttp://panel.example:8080/live/user/pass/999.ts\n")
        assertTrue("a changed playlist is imported", imported(counts.copy(live = 14)))
        assertFalse(imported(counts.copy(live = 14)))
        app.http.on("get.php", body = text)
        assertTrue(imported())
        assertFalse(imported())

        // A catalog file that went missing comes back with an import: the stamp alone is not believed.
        for (name in listOf("movie-g-1.json", "series-groups.json", "episode-g-0.json", "search.txt", "meta.json")) {
            assertTrue(File(dir, name).delete())
            assertTrue("imported again without $name", imported())
            assertTrue(File(dir, name).isFile)
            assertFalse(imported())
        }

        // So does one that is cut short, as a power cut can leave a file: the stamp holds the size of the files it was written for.
        for (name in listOf("live-g-0.json", "live-groups.json", "episode-g-0.json", "search.txt")) {
            val whole = File(dir, name).readBytes()
            File(dir, name).writeBytes(if (name == "search.txt") whole.copyOf(whole.size - 40) else ByteArray(0))
            assertTrue("imported again over a short $name", imported())
            assertArrayEquals(name, whole, File(dir, name).readBytes())
            assertFalse(imported())
        }
        assertTrue(cache.decode("p1", M3u.STAMP_FILE, M3uStamp.serializer())!!.bytes > 0)

        // A stamp of another importer, of another year or for another catalog is not believed either.
        fun restamp(change: (M3uStamp) -> M3uStamp) {
            val now = cache.decode("p1", M3u.STAMP_FILE, M3uStamp.serializer())!!
            assertTrue(cache.writeText("p1", M3u.STAMP_FILE, Model.json.encodeToString(M3uStamp.serializer(), change(now))))
        }
        restamp { it.copy(v = it.v - 1) }
        assertTrue("another importer's stamp", imported())
        restamp { it.copy(year = it.year - 1) }
        assertTrue("last year's stamp", imported())
        restamp { it.copy(syncedAt = it.syncedAt - 5) }
        assertTrue("another catalog's stamp", imported())
        assertFalse(imported())

        // An import that is not remembered (no digest) takes the stamp of the one before it away.
        val work = Fixtures.tempDir("m3u-work")
        val file = File(work, "playlist.m3u").apply { writeText("#EXTM3U\n#EXTINF:-1,A\nhttp://h/a.m3u8\n") }
        assertEquals(Counts(live = 1), M3u.importFile(app.store.source("p1")!!, file, work, app.env, null).getOrNull())
        assertFalse(File(dir, M3u.STAMP_FILE).exists())
        assertTrue("the fixture replaces what that import wrote", imported())

        // Clear cache: the stamp goes with the catalog.
        cache.clearSource("p1")
        assertTrue(imported())
        assertFalse(imported())

        // A gzipped playlist is known by the bytes as they were sent.
        app.http.onBytes("get.php", gzip(sample))
        assertTrue(imported())
        assertFalse(imported())
    }

    /**
     * A playlist that did not change is passed over only while the catalog in the cache is the one
     * this importer would write, and [M3u.IMPORT_VERSION] is all that says so. The catalog files of
     * the fixture are held to the version here: a change to a rule of the import, or to what the
     * cache writes for an item, a group or a search line, shows up as another hash. The version
     * and the hash then go up together, so every playlist is imported once more.
     */
    @Test fun theImportVersionNamesWhatAnImportWrites() {
        val app = TestApp()
        app.store.saveSource(m3uSource("v1"))
        assertTrue(importPlaylist(app, "v1", sample).isOk)
        val dir = app.cache.dir("v1")
        val files = dir.list()!!.filter { it.endsWith("-groups.json") || it.contains("-g-") || it == "search.txt" || it == "recent.json" }.sorted()
        assertEquals("3 group lists, 11 groups, 1 episode file, search.txt and recent.json", 17, files.size)
        val wrote = M3u.hash16(files.joinToString("\n") { it + " " + M3u.fileDigest(File(dir, it)) })
        assertEquals(
            "the import writes another catalog of the same playlist: raise M3u.IMPORT_VERSION and put it here with the new hash",
            "1 71967d4a777748b1", "${M3u.IMPORT_VERSION} $wrote",
        )
    }

    @Test fun bigPlaylistInReasonableTimeAndMemory() {
        val entries = 200_000
        val shows = 1000
        val app = TestApp()
        app.store.saveSource(m3uSource("big"))
        val dir = Fixtures.tempDir("m3u-big")
        val file = File(dir, "playlist.m3u")
        var live = 0
        var movies = 0
        var episodes = 0
        file.bufferedWriter().use { w ->
            w.write("#EXTM3U url-tvg=\"http://epg.example/big.xml.gz\"\n")
            for (i in 0 until entries) {
                when (i % 20) {
                    in 0..13 -> {
                        live++
                        w.write("#EXTINF:-1 tvg-id=\"ch$i.tv\" tvg-name=\"Channel $i\" tvg-logo=\"http://img.example/logos/channel-$i.png\" group-title=\"Group ${i % 300}\" catchup=\"shift\" catchup-days=\"3\",Channel $i HD\n")
                        if (i % 100 == 0) w.write("#EXTVLCOPT:http-user-agent=Agent/$i\n")
                        w.write("http://stream.example:8080/live/username/password/$i.ts\n")
                    }
                    in 14..16 -> {
                        movies++
                        w.write("#EXTINF:-1 tvg-logo=\"http://img.example/posters/movie-$i.jpg\" group-title=\"VOD | Movies ${i % 40}\",EN - Movie $i (${1990 + i % 30}) [4K]\n")
                        w.write("http://stream.example:8080/movie/username/password/$i.mkv\n")
                    }
                    else -> {
                        val show = episodes % shows
                        val n = episodes / shows
                        episodes++
                        w.write("#EXTINF:-1 tvg-logo=\"http://img.example/posters/show-$show.jpg\" group-title=\"Series ${show % 25}\",Show $show S%02dE%02d - Part $n\n".format(n / 10 + 1, n % 10 + 1))
                        w.write("http://stream.example:8080/series/username/password/$i.mp4\n")
                    }
                }
            }
        }
        val sizeMb = file.length() / (1024 * 1024)

        fun usedMb(): Long {
            System.gc()
            return (Runtime.getRuntime().totalMemory() - Runtime.getRuntime().freeMemory()) / (1024 * 1024)
        }
        val before = usedMb()
        var peak = before
        var calls = 0
        val started = System.nanoTime()
        val res = M3u.importFile(app.store.source("big")!!, file, dir, app.env, { _, _, _ -> if (++calls % 25 == 0) peak = maxOf(peak, usedMb()) })
        val seconds = (System.nanoTime() - started) / 1e9
        println("M3U import: $entries entries, $sizeMb MB, %.1f s, live heap grew at most ${peak - before} MB ($calls progress calls)".format(seconds))

        assertEquals(Counts(live = live, movie = movies, series = shows), res.getOrNull())
        assertEquals(140_000, live)
        val groups = app.cache.groups("big", Kind.LIVE)!!
        // Channels are 14 of every 20 entries, so 210 of the 300 group numbers get one.
        assertEquals(210, groups.size)
        assertEquals(live, groups.sumOf { it.count })
        val firstGroup = app.cache.items("big", Kind.LIVE, 0)!!.map { it as Channel }
        assertEquals(groups[0].count, firstGroup.size)
        assertEquals("Channel 0 HD", firstGroup[0].name)
        assertEquals("Agent/0", firstGroup[0].headers?.userAgent)
        assertEquals("Channel 300 HD", firstGroup[1].name)
        assertTrue(firstGroup[1].archive && firstGroup[1].archiveDays == 3 && firstGroup[1].quality == "hd")
        assertEquals(firstGroup.size, firstGroup.map { it.id }.toSet().size)
        assertEquals(6, app.cache.groups("big", Kind.MOVIE)!!.size)
        assertEquals(movies, app.cache.groups("big", Kind.MOVIE)!!.sumOf { it.count })
        val seriesGroups = app.cache.groups("big", Kind.SERIES)!!
        assertEquals(25, seriesGroups.size)
        val show = app.cache.items("big", Kind.SERIES, 24)!!.last() as Series
        assertEquals("Show 999", show.name)
        val info = M3uProvider.seriesInfo(app.store.source("big")!!, show.id, app.env).getOrNull()!!
        assertEquals(listOf(10, 10, 10), info.seasons.map { it.episodes.size })
        assertEquals("Part 29", info.seasons[2].episodes[9].title)
        assertEquals(episodes / M3u.EPISODES_PER_FILE, app.cache.dir("big").listFiles()!!.count { it.name.startsWith("episode-g-") })
        var indexed = 0
        app.cache.forEachIndexLine("big") {
            indexed++
            true
        }
        assertEquals(live + movies + shows, indexed)
        assertEquals("http://epg.example/big.xml.gz", app.store.source("big")!!.epgUrl)
        assertFalse(file.exists())

        assertTrue("took $seconds s", seconds < 120)
        assertTrue("live heap grew ${peak - before} MB for a $sizeMb MB playlist", peak - before < 96)
    }
}
