' @libs: Util.brs Model.brs Cache.brs Store.brs Http.brs M3u.brs
' Tests for the M3U catalog in lib/M3u.brs: classification, series detection and grouping, titles
' (ports of the importer.rs, series.rs and catalog/title.rs tests), and a whole import of
' tests/fixtures/m3u/sample.m3u through Cache.brs, then seriesInfo and streamUrl on it.

sub Main()
    t = newTest()
    m.m3uNoNative = true
    m.stFakeRegistry = {}
    LF = Chr(10)

    ' --- classification ---
    eq(t, "live by default", m3u_classify(entry("Ch", "http://h/live/1.m3u8", "News")), "live")
    eq(t, "xtream movie path", m3u_classify(entry("M", "http://h/movie/u/p/1.ts", "")), "movie")
    eq(t, "xtream series path", m3u_classify(entry("S", "http://h:8080/series/u/p/1.mp4", "")), "movie")
    eq(t, "mkv file", m3u_classify(entry("M", "http://h/a/film.MKV?x=1", "")), "movie")
    eq(t, "mp4 in a vod group", m3u_classify(entry("M", "http://h/a/film.mp4", "VOD | Action")), "movie")
    eq(t, "mp4 in a film group", m3u_classify(entry("M", "http://h/a/film.mp4", "Films")), "movie")
    eq(t, "mp4 elsewhere is live", m3u_classify(entry("Loop", "http://h/a/loop.mp4", "Kids")), "live")
    radio = entry("R", "http://h/r.mp3", "")
    radio.radio = true
    eq(t, "radio", m3u_classify(radio), "radio")
    eq(t, "path lower", m3u_urlPathLower("HTTP://Host:80/A/B.TS?Q=1#F"), "/a/b.ts")
    eq(t, "no path", m3u_urlPathLower("http://host"), "")
    eq(t, "url ext", m3u_urlExt("http://h/a/b.MKV?t=1"), "mkv")
    eq(t, "no ext", m3u_urlExt("http://h/a/b"), "")
    eq(t, "long ext", m3u_urlExt("http://h/a/b.toolong"), "")

    ' --- episode markers (finds_episode_markers) ---
    mk = m3u_marker("Dark S01E02")
    eq(t, "marker numbers", [mk.season, mk.episode], [1, 2])
    eq(t, "marker range", Mid("Dark S01E02", mk.start + 1, mk.finish - mk.start), "S01E02")
    cases = [["Dark S01 E02", 1, 2], ["Dark s1.e2", 1, 2], ["Dark S01 Ep 03", 1, 3], ["Dark - S02-E10 - Title", 2, 10], ["Dark 1x02", 1, 2], ["Dark 10x115 Finale", 10, 115], ["Dark Season 3 Episode 4", 3, 4], ["The Show S00E01 Special", 0, 1], ["Show S01E01E02", 1, 1]]
    for each c in cases
        mk = m3u_marker(c[0])
        ok(t, "marker in " + c[0], mk <> invalid)
        if mk <> invalid then eq(t, "numbers of " + c[0], [mk.season, mk.episode], [c[1], c[2]])
    end for
    for each title in ["Heat (1995)", "4x4 Off-road", "1920x1080 Demo", "Mission: Impossible", "SE7EN", "Bus 1x2", "Episodes S01", "PS5E02 review"]
        isInvalid(t, "no marker in " + title, m3u_marker(title))
    end for

    ' --- detection (detects_series_urls_and_marked_titles, plain_tvg_name_names_the_show) ---
    d = m3u_detect(first("#EXTINF:-1 group-title=" + qt("EN | Drama") + ",EN - Dark (2017) S01 E02 - Lies" + LF + "http://h:8080/series/u/p/5002.mkv"))
    eq(t, "show before marker", d.show, "EN - Dark (2017)")
    eq(t, "numbers", [d.season, d.episode], [1, 2])
    eq(t, "title after marker", d.title, "Lies")
    d = m3u_detect(first("#EXTINF:-1,Dark Pilot" + LF + "http://h:8080/series/u/p/5001.mp4"))
    eq(t, "series url without marker", d.show, "Dark Pilot")
    ok(t, "not numbered", not d.numbered)
    ok(t, "marker on a file url", m3u_detect(first("#EXTINF:-1,Dark 1x03" + LF + "http://h/dark.103.mkv")) <> invalid)
    isInvalid(t, "plain movie", m3u_detect(first("#EXTINF:-1,Heat (1995)" + LF + "http://h:8080/movie/u/p/1.mkv")))
    d = m3u_detect(first("#EXTINF:-1 tvg-name=" + qt("Dark S01E01") + " group-title=" + qt("G") + ",S01E01 Secrets" + LF + "http://h/series/u/p/1.mp4"))
    eq(t, "show from tvg-name", d.show, "Dark")
    d = m3u_detect(first("#EXTINF:-1 group-title=" + qt("Dark") + ",S01E01" + LF + "http://h/series/u/p/1.mp4"))
    eq(t, "show from group", d.show, "Dark")
    eq(t, "title is the name when nothing follows", d.title, "S01E01")
    d = m3u_detect(first("#EXTINF:-1 tvg-name=" + qt("Dark (2017)") + " group-title=" + qt("Drama") + ",S01E01 - Secrets" + LF + "http://h/series/u/p/1.mp4"))
    eq(t, "plain tvg-name names the show", d.show, "Dark (2017)")
    d = m3u_detect(first("#EXTINF:-1 tvg-name=" + qt("Secrets") + " group-title=" + qt("Drama") + ",S01E01 - Secrets" + LF + "http://h/series/u/p/1.mp4"))
    eq(t, "tvg-name repeating the title does not", d.show, "Drama")

    ' --- titles (catalog/title.rs) ---
    tbCases = [["The Matrix (1999)", "The Matrix", 1999], ["The Matrix [4K] (1999)", "The Matrix", 1999], ["The Matrix - 1999", "The Matrix", 1999], ["Dune Part Two (2024) [MULTI-SUB] FHD", "Dune Part Two", 2024], ["Inception 1080p HEVC", "Inception", 0], ["Heat (VOSTFR) (1995)", "Heat", 1995], ["EN - The Matrix (1999)", "The Matrix", 1999], ["|EN| The Matrix", "The Matrix", 0], ["[FR] Amélie (2001)", "Amélie", 2001], ["EN: Up (2009)", "Up", 2009], ["4K-EN - Oppenheimer (2023)", "Oppenheimer", 2023], ["CSI: Miami", "CSI: Miami", 0], ["24: Legacy", "24: Legacy", 0], ["Blade Runner 2049", "Blade Runner 2049", 0], ["1917 (2019)", "1917", 2019], ["HD", "HD", 0], ["Movie (3000)", "Movie (3000)", 0], ["Spaced – 1999", "Spaced", 1999]]
    for each c in tbCases
        tb = m3u_titleBase(c[0])
        eq(t, "base of " + c[0], tb.base, c[1])
        eq(t, "year of " + c[0], tb.year, c[2])
    end for
    eqJson(t, "country tags", m3u_countryTags("The Office [us] [4K] [UK]"), ["US", "UK"])
    eqJson(t, "a leading tag is a prefix", m3u_countryTags("[US] The Office"), [])

    ' --- episode ids (episode_ids_do_not_follow_playlist_order) ---
    en = { sd: "S1E2", nm: "EN - Dark S01E02" }
    de = { sd: "S1E2", nm: "DE - Dark S01E02" }
    fr = { sd: "S1E2", nm: "FR - Dark S01E02" }
    all = idsByName([u_copy(en), u_copy(de), u_copy(fr)])
    eq(t, "three versions, three ids", all.Count(), 3)
    eqJson(t, "reordered keeps ids", idsByName([u_copy(fr), u_copy(en), u_copy(de)]), all)
    for each rest in [[en, de], [fr, de], [de]]
        copies = []
        for each e in rest
            copies.Push(u_copy(e))
        end for
        kept = idsByName(copies)
        for each k in kept
            eq(t, "a version leaving keeps " + k, kept[k], all[k])
        end for
    end for
    alone = idsByName([u_copy(en)])
    eq(t, "an episode alone has the seed hash", alone.Lookup("EN - Dark S01E02"), m3u_hash16("s1" + LF + "S1E2"))
    twins = [{ sd: "x", nm: "Same" }, { sd: "x", nm: "Same" }]
    m3u_assignEpisodeIds(twins, "s1")
    ok(t, "same names get distinct ids", twins[0].id <> twins[1].id)

    ' --- spool files ---
    CreateDirectory("tmp:/m3u-spool")
    b = m3u_newBuilder("sp", "tmp:/m3u-spool")
    m3u_spool(b, "live-0", { n: 1 })
    m3u_spool(b, "live-0", { n: 2 })
    m3u_flush(b)
    m3u_spool(b, "live-0", { n: 3, s: "a, b" })
    m3u_spool(b, "live-1", { n: 4 })
    m3u_flush(b)
    eqJson(t, "spool appends in order", m3u_readSpool(b, "live-0"), [{ n: 1 }, { n: 2 }, { n: 3, s: "a, b" }])
    eq(t, "second spool", m3u_readSpool(b, "live-1").Count(), 1)
    eq(t, "unwritten spool", m3u_readSpool(b, "live-9").Count(), 0)
    ok(t, "spool ok", b.ok)

    ' --- a whole import of the fixture ---
    st_saveSource({ id: "m1", type: "m3u", name: "Fixture", url: "http://playlist.example/get.php", epgUrl: "", userAgent: "SrcAgent/2" })
    progress = { calls: 0, stages: {}, report: fakeReport }
    res = importFixture("m1", "pkg:/tests/fixtures/m3u/sample.m3u", progress)
    ok(t, "import ok", res.ok)
    eqJson(t, "counts", res.data.counts, { live: 13, movie: 3, series: 4 })
    ok(t, "progress reported", progress.calls >= 4)
    ok(t, "progress stages", progress.stages.DoesExist("live") and progress.stages.DoesExist("movie") and progress.stages.DoesExist("series"))
    eq(t, "catalog meta", cache_meta("m1").counts.series, 4)
    ok(t, "work files gone", not u_fileExists("tmp:/m3u-test-work/playlist.m3u"))

    groups = cache_groups("m1", "live")
    eqJson(t, "live groups in playlist order", names(groups), ["News, UK", "Sports", "Sports Extra", "Monde", "Uncategorized", "Radio", "Loops"])
    eqJson(t, "group counts", counts(groups), [4, 2, 1, 2, 2, 1, 1])
    eq(t, "group id", groups[0].id, m3u_hash8("News, UK"))
    eq(t, "uncategorized id", groups[4].id, m3u_hash8(""))
    eq(t, "group kind", groups[0].kind, "live")
    news = cache_items("m1", "live", 0)
    bbc = news[0]
    eq(t, "bbc name", bbc.name, "BBC One HD")
    eq(t, "bbc number", bbc.num, 101)
    eq(t, "bbc epg id", bbc.epgId, "bbc1.uk")
    eq(t, "bbc logo", bbc.logo, "http://img.example/bbc1.png")
    eq(t, "bbc group id", bbc.groupId, groups[0].id)
    eq(t, "bbc quality", bbc.quality, "hd")
    ok(t, "bbc archive", bbc.archive)
    eq(t, "bbc archive days", bbc.archiveDays, 7)
    eqJson(t, "bbc catch-up", bbc.catchup, { source: "", type: "xc" })
    eq(t, "header shift default", bbc.tvgShift, "+1")
    eq(t, "bbc id", bbc.id, m3u_hash16(bbc.url + LF + bbc.name))
    sky = news[1]
    eq(t, "counter number", sky.num, 2)
    eq(t, "own shift", sky.tvgShift, "-2")
    eq(t, "append catch-up", sky.catchup.type, "append")
    eq(t, "days default to one", sky.archiveDays, 1)
    eq(t, "tvg-rec days", news[2].archiveDays, 3)
    ok(t, "rtmp shift is no archive", not news[3].archive)
    ok(t, "no catch-up kept", not news[3].DoesExist("catchup"))
    eq(t, "rtmp archive days", news[3].archiveDays, 0)
    sports = cache_items("m1", "live", 1)
    eqJson(t, "vlcopt headers", sports[0].headers, { referrer: "http://referer.example/", userAgent: "FixtureAgent/1.0" })
    eq(t, "chno over counter", sports[1].num, 7)
    eq(t, "kodi format", sports[1].fmt, "dash")
    eqJson(t, "pipe headers", cache_items("m1", "live", 2)[0].headers, { referrer: "http://pipe.example/", userAgent: "Pipe Agent" })
    monde = cache_items("m1", "live", 3)
    ok(t, "utf-8 name kept", monde[0].name = "Télé Café 日本 Ünï")
    eq(t, "radio flag", cache_items("m1", "live", 5)[0].radio, true)
    eq(t, "last number", cache_items("m1", "live", 4)[1].num, 13)

    movieGroups = cache_groups("m1", "movie")
    eqJson(t, "movie groups", names(movieGroups), ["VOD | Movies", "Cinema"])
    movies = cache_items("m1", "movie", 0)
    eq(t, "heat", movies[0].name, "Heat (1995)")
    eq(t, "heat year", movies[0].year, "1995")
    eq(t, "heat ext", movies[0].ext, "mkv")
    eq(t, "heat poster", movies[0].poster, "http://img.example/heat.jpg")
    eq(t, "matrix year", movies[1].year, "1999")
    eq(t, "matrix ext", movies[1].ext, "mp4")
    eq(t, "plain film", cache_items("m1", "movie", 1)[0].year, "")

    seriesGroups = cache_groups("m1", "series")
    eqJson(t, "series groups", names(seriesGroups), ["Series | Drama", "Series | Comedy"])
    eqJson(t, "shows per group", counts(seriesGroups), [2, 2])
    drama = cache_items("m1", "series", 0)
    dark = drama[0]
    eq(t, "show title as written first", dark.name, "Dark (2017)")
    eq(t, "show year", dark.year, "2017")
    eq(t, "show poster", dark.poster, "http://img.example/dark.jpg")
    ok(t, "series id starts with its group id", Left(dark.id, 8) = seriesGroups[0].id and Len(dark.id) = 16)
    eq(t, "talk show", drama[1].name, "Talk Show")
    comedy = cache_items("m1", "series", 1)
    eqJson(t, "local versions stay apart", [comedy[0].name, comedy[1].name], ["The Office [US]", "The Office [UK]"])

    info = m3u_seriesInfo(st_source("m1"), dark.id)
    ok(t, "series info", info.ok)
    seasons = info.data.seasons
    eq(t, "two seasons", seasons.Count(), 2)
    eq(t, "season name", seasons[0].name, "Season 1")
    eq(t, "season numbers", [seasons[0].num, seasons[1].num], [1, 2])
    s1 = seasons[0].episodes
    eq(t, "season 1 in episode order", [s1[0].num, s1[1].num], [1, 2])
    eq(t, "episode titles", [s1[0].title, s1[1].title], ["Secrets", "Lies"])
    eq(t, "episode duration", s1[0].duration, 2400)
    eq(t, "episode ext", s1[0].ext, "mkv")
    eq(t, "episode url", s1[0].url, "http://panel.example:8080/series/user/pass/5001.mkv")
    eq(t, "still same as poster left out", s1[0].still, "")
    eq(t, "own still", seasons[1].episodes[0].still, "http://img.example/dark-s2.jpg")
    eq(t, "episode title is the name when nothing follows", seasons[1].episodes[0].title, "Dark (2017) S02E01")
    ok(t, "episode ids differ", s1[0].id <> s1[1].id and Len(s1[0].id) = 16)
    eq(t, "series info year", info.data.year, "2017")
    talk = m3u_seriesInfo(st_source("m1"), drama[1].id).data.seasons
    eq(t, "unnumbered in playlist order", [talk[0].episodes[0].num, talk[0].episodes[1].num], [1, 2])
    eq(t, "unnumbered season", talk[0].num, 1)
    eq(t, "missing series", m3u_seriesInfo(st_source("m1"), dark.id + "x").error.code, "notFound")
    eq(t, "missing group", m3u_seriesInfo(st_source("m1"), "zzzzzzzz00000000").error.code, "notFound")

    ' Re-importing keeps every id.
    darkEp = s1[0].id
    res = importFixture("m1", "pkg:/tests/fixtures/m3u/sample.m3u", invalid)
    ok(t, "second import", res.ok)
    eq(t, "channel id stable", cache_items("m1", "live", 0)[0].id, bbc.id)
    eq(t, "series id stable", cache_items("m1", "series", 0)[0].id, dark.id)
    eq(t, "episode id stable", m3u_seriesInfo(st_source("m1"), dark.id).data.seasons[0].episodes[0].id, darkEp)

    ' Episode ids don't follow the URL (rotating tokens).
    st_saveSource({ id: "m2", type: "m3u", name: "Two", url: "http://p/2", epgUrl: "" })
    WriteAsciiFile("tmp:/m3u-two.m3u", "#EXTM3U" + LF + "#EXTINF:-1 group-title=" + qt("Series | Drama") + ",Dark (2017) S01E01" + LF + "http://panel.example:8080/series/NEW/TOKEN/5001.mkv" + LF)
    res = importFixture("m2", "tmp:/m3u-two.m3u", invalid)
    two = cache_items("m2", "series", 0)[0]
    eq(t, "same show, same id", two.id, dark.id)
    eq(t, "same episode, same id", m3u_seriesInfo(st_source("m2"), two.id).data.seasons[0].episodes[0].id, darkEp)

    ' Guide URL from the header.
    src = st_source("m1")
    eq(t, "epg url taken", src.epgUrl, "http://epg.example/guide.xml")
    eq(t, "epg url marked as the playlist's", src.epgAuto, m3u_hash8("http://epg.example/guide.xml"))
    st_saveSource({ id: "m3", type: "m3u", name: "Three", url: "http://p/3", epgUrl: "http://mine.example/guide.xml" })
    res = importFixture("m3", "pkg:/tests/fixtures/m3u/sample.m3u", invalid)
    eq(t, "user's epg url kept", st_source("m3").epgUrl, "http://mine.example/guide.xml")
    WriteAsciiFile("tmp:/m3u-epg.m3u", "#EXTM3U x-tvg-url=" + qt("http://epg.example/new.xml") + LF + "#EXTINF:-1,A" + LF + "http://h/a.m3u8" + LF)
    importFixture("m1", "tmp:/m3u-epg.m3u", invalid)
    eq(t, "playlist's epg url follows the playlist", st_source("m1").epgUrl, "http://epg.example/new.xml")
    st_updateSource("m1", { epgUrl: "http://typed.example/x.xml" })
    importFixture("m1", "pkg:/tests/fixtures/m3u/sample.m3u", invalid)
    eq(t, "a typed epg url is never replaced", st_source("m1").epgUrl, "http://typed.example/x.xml")
    eq(t, "pick skips gzip", m3u_pickEpgUrl(["http://a/g.xml.gz?x=1", "http://a/g.xml"]), "http://a/g.xml")
    eq(t, "pick gzip when alone", m3u_pickEpgUrl(["http://a/g.xml.gz"]), "http://a/g.xml.gz")
    eq(t, "pick none", m3u_pickEpgUrl([]), "")

    ' Failures keep the previous catalog.
    WriteAsciiFile("tmp:/m3u-empty.m3u", "#EXTM3U" + LF)
    res = importFixture("m1", "tmp:/m3u-empty.m3u", invalid)
    eq(t, "empty playlist", res.error.code, "parse")
    eq(t, "previous catalog kept", cache_meta("m1").counts.live, 13)
    WriteAsciiFile("tmp:/m3u-html.m3u", "<html><body>Forbidden</body></html>" + LF)
    res = importFixture("m1", "tmp:/m3u-html.m3u", invalid)
    eq(t, "not a playlist", res.error.code, "format")
    gz = CreateObject("roByteArray")
    gz.FromHexString("1F8B08000000")
    gz.WriteFile("tmp:/m3u-gz.m3u")
    eq(t, "gzip playlist", importFixture("m1", "tmp:/m3u-gz.m3u", invalid).error.code, "format")

    ' --- stream URLs ---
    src = st_source("m1")
    news = cache_items("m1", "live", 0)
    res = m3u_streamUrl(src, { kind: "live", item: news[0] })
    eqJson(t, "live stream", res.data, { format: "hls", headers: { userAgent: "SrcAgent/2" }, url: "http://panel.example:8080/live/user/pass/101.m3u8" })
    sports = cache_items("m1", "live", 1)
    res = m3u_streamUrl(src, { kind: "live", item: sports[0] })
    eqJson(t, "channel headers over the source's", res.data.headers, { referrer: "http://referer.example/", userAgent: "FixtureAgent/1.0" })
    eq(t, "ts format", res.data.format, "ts")
    eq(t, "kodi dash format", m3u_streamUrl(src, { kind: "live", item: sports[1] }).data.format, "dash")
    res = m3u_streamUrl(src, { kind: "live", item: news[0], start: 1791712800, duration: 5400 })
    eq(t, "xc catch-up url", res.data.url, "http://panel.example:8080/timeshift/user/pass/90/2026-10-11:10-00/101.m3u8")
    eq(t, "catch-up format", res.data.format, "hls")
    eq(t, "no catch-up", m3u_streamUrl(src, { kind: "live", item: news[3], start: 1791712800, duration: 5400 }).error.code, "unsupported")
    movie = cache_items("m1", "movie", 0)[0]
    res = m3u_streamUrl(src, { kind: "movie", item: movie, start: 1791712800 })
    eq(t, "movie ignores start", res.data.url, movie.url)
    eq(t, "mkv format", res.data.format, "mkv")
    ep = m3u_seriesInfo(src, cache_items("m1", "series", 0)[0].id).data.seasons[0].episodes[0]
    eq(t, "episode stream", m3u_streamUrl(src, { kind: "episode", item: ep }).data.url, ep.url)
    eq(t, "no url", m3u_streamUrl(src, { kind: "live", item: { id: "x" } }).error.code, "notFound")
    eq(t, "no headers at all", m3u_streamUrl({ id: "z" }, { kind: "live", item: { url: "http://h/a.mp4" } }).data.headers.Count(), 0)

    ' --- the rest of the provider ---
    ok(t, "movie info", m3u_movieInfo(src, movie.id).ok)
    eq(t, "movie info empty plot", m3u_movieInfo(src, movie.id).data.plot, "")
    eq(t, "account", m3u_account(src).data.Count(), 0)
    eq(t, "short epg", m3u_shortEpg(src, news[0]).data.Count(), 0)
    eq(t, "no address", m3u_sync({ id: "q", url: " " }, invalid).error.code, "format")

    finish(t)
end sub

function qt(s as string) as string
    return Chr(34) + s + Chr(34)
end function

function entry(name as string, url as string, group as string) as object
    e = m3u_newEntry()
    e.name = name
    e.url = url
    e.group = group
    return e
end function

' The first entry of a playlist fragment.
function first(text as string) as object
    return m3u_parseText("#EXTM3U" + Chr(10) + text + Chr(10)).entries[0]
end function

' { entry name: id } after m3u_assignEpisodeIds.
function idsByName(eps as object) as object
    m3u_assignEpisodeIds(eps, "s1")
    out = {}
    out.SetModeCaseSensitive()
    for each e in eps
        out[e.nm] = e.id
    end for
    return out
end function

' Copies a playlist to a work file and imports it for `sourceId`.
function importFixture(sourceId as string, from as string, progress as dynamic) as object
    dir = "tmp:/m3u-test-work"
    cache_deleteTree(dir)
    CreateDirectory(dir)
    CopyFile(from, dir + "/playlist.m3u")
    return m3u_importFile(st_source(sourceId), dir + "/playlist.m3u", dir, progress, 4096)
end function

sub fakeReport(stage as string, done as integer, total as integer)
    m.calls = m.calls + 1
    m.stages[stage] = true
end sub

function names(groups as object) as object
    out = []
    for each g in groups
        out.Push(g.name)
    end for
    return out
end function

function counts(groups as object) as object
    out = []
    for each g in groups
        out.Push(g.count)
    end for
    return out
end function
