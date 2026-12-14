' @libs: Util.brs Model.brs Cache.brs Http.brs Xtream.brs
' Tests for lib/Xtream.brs: URL building, lenient readers, base64 EPG text, normalisation, and a
' whole sync, details and account against the JSON fixtures in tests/fixtures/xtream, with
' http_get mocked (the interpreter has no roUrlTransfer).

sub Main()
    t = newTest()
    testServers(t)
    testUrls(t)
    testReaders(t)
    testBase64(t)
    testItems(t)
    testEpg(t)
    testSync(t)
    testDetails(t)
    testStreams(t)
    testFailures(t)
    finish(t)
end sub

function xtSource() as object
    s = mdl_newSource("xtream")
    s.id = "xt1"
    s.server = "http://panel.example:8080/"
    s.username = " demo "
    s.password = "p@ss/w"
    return s
end function

' The fake panel: answers player_api.php from tests/fixtures/xtream by action (and category_id),
' records every request, and fails actions named in m.xtFail ({ action: status }).
sub useFakePanel()
    m.xtCalls = []
    m.xtFail = {}
    m.xtBodies = {}
    _brs_.mockFunction("http_get", function(url as string, opts = invalid as dynamic) as object
        m.xtCalls.Push({ url: url, opts: opts })
        action = fakeParam(url, "action")
        if action = "" then action = "account"
        if m.xtFail.DoesExist(action) then
            status = m.xtFail[action]
            return { ok: false, status: status, body: "", error: http_errorFor(status, "") }
        end if
        if m.xtBodies.DoesExist(action) then return { ok: true, status: 200, body: m.xtBodies[action], error: invalid }
        name = action
        if action = "get_live_categories" then name = "live-categories"
        if action = "get_live_streams" then name = "live-streams-" + fakeParam(url, "category_id")
        if action = "get_vod_categories" then name = "vod-categories"
        if action = "get_vod_streams" then name = "vod-streams"
        if action = "get_series" then name = "series"
        if action = "get_vod_info" then name = "vod-info"
        if action = "get_series_info" then name = "series-info"
        if action = "get_short_epg" or action = "get_simple_data_table" then name = "short-epg"
        body = u_readText("pkg:/tests/fixtures/xtream/" + name + ".json")
        if body = "" then body = "[]"
        return { ok: true, status: 200, body: body, error: invalid }
    end function)
end sub

function fakeParam(url as string, key as string) as string
    q = Mid(url, Instr(1, url, "?") + 1)
    for each pair in q.Split("&")
        if Left(pair, Len(key) + 1) = key + "=" then return u_decode(Mid(pair, Len(key) + 2))
    end for
    return ""
end function

function callsTo(action as string) as integer
    n = 0
    for each c in m.xtCalls
        if fakeParam(c.url, "action") = action then n = n + 1
    end for
    return n
end function

sub fakeReport(stage as string, done as integer, total as integer)
    m.calls = m.calls + 1
    m.stages[stage] = true
end sub

sub testServers(t as object)
    cases = [
        [" https://example.com/ ", "https://example.com"],
        ["https://example.com/base/", "https://example.com/base"],
        ["https://example.com/get.php?username=user&password=pass&type=m3u_plus", "https://example.com"],
        ["https://example.com/base/player_api.php?username=user&password=pass", "https://example.com/base"],
        ["http://Example.com:8080//", "http://example.com:8080"],
        ["http://h:8080/PLAYER_API.PHP", "http://h:8080"],
        ["h.example:25461", "http://h.example:25461"],
        ["h:8080/get.php", "http://h:8080"],
        ["http://h/a/b/get.php/", "http://h/a/b"],
        ["http://h:80/x#frag", "http://h/x"]
    ]
    for each c in cases
        eq(t, "server " + c[0], xt_normalizeServer(c[0]), c[1])
    end for
    for each bad in ["", "   ", "ftp://example.com", "file://example.com/portal", "http://u:p@example.com"]
        eq(t, "bad server " + bad, xt_normalizeServer(bad), "")
    end for
    s = xtSource()
    cfg = xt_config(s)
    ok(t, "config ok", cfg.ok)
    eq(t, "config user trimmed", cfg.user, "demo")
    eq(t, "config password as typed", cfg.pass, "p@ss/w")
    eq(t, "config default UA", cfg.ua, "VLC/3.0.18 LibVLC/3.0.18")
    s.userAgent = "MyPlayer/1.0"
    eq(t, "config source UA", xt_config(s).ua, "MyPlayer/1.0")
    s.password = "  "
    eq(t, "config no password", xt_config(s).error.code, "auth")
    s.password = "p"
    s.server = "not a url at all"
    eq(t, "config bad server", xt_config(s).error.code, "format")
end sub

sub testUrls(t as object)
    cfg = { server: "http://h:8080/base", user: "demo", pass: "p@ss/w" }
    eq(t, "live url", xt_streamPath(cfg, "live", "101", "m3u8"), "http://h:8080/base/live/demo/p%40ss%2Fw/101.m3u8")
    cfg = { server: "http://h:8080/base", user: "u", pass: "p" }
    eq(t, "movie url", xt_streamPath(cfg, "movie", "201", "mkv"), "http://h:8080/base/movie/u/p/201.mkv")
    eq(t, "episode url", xt_streamPath(cfg, "series", "3001", "mp4"), "http://h:8080/base/series/u/p/3001.mp4")
    eq(t, "timeshift url", xt_timeshiftUrl(cfg, 0, "2026-10-11:02-30", "101", "m3u8"), "http://h:8080/base/timeshift/u/p/1/2026-10-11:02-30/101.m3u8")
    cfg = { server: "http://h:8080/base", user: "u", pass: " p " }
    eq(t, "password spaces kept", xt_streamPath(cfg, "live", "101", "ts"), "http://h:8080/base/live/u/%20p%20/101.ts")
    eq(t, "segment keeps safe marks", xt_encodeSegment("a-b_c.d~e!$'()*"), "a-b_c.d~e!$'()*")
    eq(t, "segment escapes", xt_encodeSegment("a b+c:d"), "a%20b%2Bc%3Ad")
    eq(t, "segment utf8", xt_encodeSegment("é"), "%C3%A9")
    api = xt_apiUrl({ server: "http://h", user: "u s", pass: "a&b" }, "get_vod_info", { vod_id: "9" }, ["vod_id"])
    eq(t, "api url", api, "http://h/player_api.php?username=u%20s&password=a%26b&action=get_vod_info&vod_id=9")
    eq(t, "account url", xt_apiUrl({ server: "http://h", user: "u", pass: "p" }, "", {}, []), "http://h/player_api.php?username=u&password=p")
    s = xtSource()
    eq(t, "xmltv url", xt_xmltvUrl(s), "http://panel.example:8080/xmltv.php?username=demo&password=p%40ss%2Fw")
    s.server = ""
    eq(t, "xmltv url incomplete", xt_xmltvUrl(s), "")

    t0 = xt_epoch(2026, 10, 11, 23, 5, 0, "")
    eq(t, "stamp utc", xt_catchupStamp(t0, 0), "2026-10-11:23-05")
    eq(t, "stamp east", xt_catchupStamp(t0, 7200), "2026-10-12:01-05")
    eq(t, "stamp west", xt_catchupStamp(t0, -18000), "2026-10-11:18-05")
    eq(t, "stamp absurd offset", xt_catchupStamp(t0, 999999), "2026-10-11:23-05")

    eq(t, "ext clean", xt_cleanExt(" .MKV "), "mkv")
    eq(t, "ext empty", xt_cleanExt(""), "")
    eq(t, "ext spaces", xt_cleanExt("m p4"), "")
    eq(t, "ext invalid", xt_cleanExt(invalid), "")
    eq(t, "ext too long", xt_cleanExt("abcdefghi"), "")
    eq(t, "live ext unknown", xt_liveExtension([]), "m3u8")
    eq(t, "live ext listed", xt_liveExtension(["ts", "m3u8"]), "m3u8")
    eq(t, "live ext ts only", xt_liveExtension(["TS"]), "ts")
    eq(t, "live ext other", xt_liveExtension(["rtmp"]), "rtmp")
end sub

sub testReaders(t as object)
    eq(t, "s number", xt_s(101), "101")
    eq(t, "s blank", xt_s("  "), "")
    eq(t, "s bool", xt_s(true), "1")
    eq(t, "s array", xt_s([1]), "")
    eq(t, "i string", xt_i("12"), 12)
    eq(t, "i float string", xt_i("12.0"), 12)
    eq(t, "i empty", xt_i(""), 0)
    eq(t, "i junk", xt_i("N/A"), 0)
    eq(t, "f comma", xt_f("7,5"), 7.5)
    eq(t, "f n/a", xt_f("N/A"), 0)
    ok(t, "b string one", xt_b("1"))
    ok(t, "b zero", not xt_b(0))
    ok(t, "b true text", xt_b("TRUE"))
    ok(t, "b no", not xt_b("no"))
    eq(t, "list object keyed", xt_list({ "0": { a: 1 } }).Count(), 1)
    eq(t, "list null", xt_list(invalid).Count(), 0)
    eq(t, "list false", xt_list(false).Count(), 0)
    eqJson(t, "strings mixed", xt_strings(["a", 2, invalid, ""]), ["a", "2"])
    eqJson(t, "strings one", xt_strings("a.jpg"), ["a.jpg"])
    eq(t, "first http", xt_firstHttp(["", "x.jpg", "https://a/b.jpg"]), "https://a/b.jpg")

    eq(t, "secs string", xt_secs("1700000000"), 1700000000)
    eq(t, "secs millis string", xt_secs("1700000000123"), 1700000000)
    eq(t, "secs millis number", xt_secs(ParseJson("1700000000123")), 1700000000)
    eq(t, "secs junk", xt_secs("soon"), 0)
    eq(t, "secs negative", xt_secs(-5), 0)
    eq(t, "when date", xt_when("2020-01-02"), 1577923200)

    eq(t, "date space", xt_parseDate("2023-11-14 22:13:20"), 1700000000)
    eq(t, "date T Z", xt_parseDate("2023-11-14T22:13:20Z"), 1700000000)
    eq(t, "date offset", xt_parseDate("2023-11-14T23:13:20+01:00"), 1700000000)
    eq(t, "date offset no colon", xt_parseDate("2023-11-14T17:43:20-0430"), 1700000000)
    eq(t, "date minutes", xt_parseDate("2023-11-14 22:13"), 1699999980)
    eq(t, "date day", xt_parseDate("2020-01-02"), 1577923200)
    eq(t, "date dotted", xt_parseDate("14.11.2023 22:13:20"), 1700000000)
    eq(t, "date zeros", xt_parseDate("0000-00-00 00:00:00"), 0)
    eq(t, "date junk", xt_parseDate("nope"), 0)
    eq(t, "date bad month", xt_parseDate("2023-13-01"), 0)

    eq(t, "offset +1h", xt_serverOffset(1700000000, "2023-11-14 23:13:20"), 3600)
    eq(t, "offset rounds to 0", xt_serverOffset(1700000000, "2023-11-14 22:13:41"), 0)
    eq(t, "offset -5h30", xt_serverOffset(1700000000, "2023-11-14 16:43:20"), -19800)
    eq(t, "offset no stamp", xt_serverOffset(invalid, "2023-11-14 23:13:20"), 0)
    eq(t, "offset junk", xt_serverOffset(1700000000, "junk"), 0)

    eq(t, "year iso", xt_year("2019-05-01"), 2019)
    eq(t, "year slashes", xt_year("01/05/1999"), 1999)
    eq(t, "year too long", xt_year("12345"), 0)
    eq(t, "year of number", xt_yearOf(2004), 2004)
    eq(t, "duration hms", xt_duration("01:30:05"), 5405)
    eq(t, "duration ms", xt_duration("1:30"), 90)
    eq(t, "duration minutes", xt_duration("95 min"), 5700)
    eq(t, "duration empty", xt_duration(""), 0)
    eq(t, "duration negative part", xt_duration("1:-30"), 0)
    eq(t, "rating 5 based", xt_ratingText("N/A", "3.5"), "7")
    eq(t, "rating tenths", xt_ratingText("8.25", invalid), "8.3")
    eq(t, "rating capped", xt_ratingText(12, invalid), "10")
    eq(t, "rating none", xt_ratingText("", ""), "")
    eq(t, "names dedupe", xt_nameList("Al Pacino, Robert De Niro; al pacino,  ", 30), "Al Pacino, Robert De Niro")
    eq(t, "names cap", xt_nameList("a,b,c", 2), "a, b")
    eq(t, "genres", xt_genres("Action / Crime|Drama"), "Action, Crime, Drama")
end sub

sub testBase64(t as object)
    eq(t, "b64 title", xt_b64Text("TW9ybmluZyBOZXdz"), "Morning News")
    eq(t, "b64 newline", xt_b64Text("TW9ybmluZyBOZXdz" + Chr(10)), "Morning News")
    eq(t, "b64 unpadded utf8", xt_b64Text("Q2Fmw6k"), "Café")
    eq(t, "b64 padded utf8", xt_b64Text("Q2Fmw6k="), "Café")
    eq(t, "b64 plain text", xt_b64Text("Plain title!"), "Plain title!")
    eq(t, "b64 wrapped", xt_b64Text("TW9ybmlu" + Chr(13) + Chr(10) + "ZyBOZXdz"), "Morning News")
    eq(t, "b64 plain words", xt_b64Text("Morning News"), "Morning News")
    eq(t, "b64 binary kept", xt_b64Text("AAEC"), "AAEC")
    eq(t, "b64 bad utf8 kept", xt_b64Text("News"), "News")
    eq(t, "b64 blank", xt_b64Text("  "), "")
    eq(t, "b64 invalid", xt_b64Text(invalid), "")
    eq(t, "b64 bad length", xt_b64Text("abcde"), "abcde")
    eq(t, "b64 trailing bits", xt_b64Text("TR"), "TR")
end sub

sub testItems(t as object)
    rows = ParseJson(u_readText("pkg:/tests/fixtures/xtream/live-streams-1.json"))
    ch = xt_liveItem(rows[0], "1")
    eq(t, "live id", ch.id, "101")
    eq(t, "live num", ch.num, 1)
    eq(t, "live logo", ch.logo, "http://logos.example/bbc1.png")
    eq(t, "live epg", ch.epgId, "bbc1.uk")
    ok(t, "live archive", ch.archive)
    eq(t, "live archive days", ch.archiveDays, 3)
    eq(t, "live quality", ch.quality, "hd")
    isInvalid(t, "live no url stored", ch.url)
    ch = xt_liveItem(rows[1], "1")
    eq(t, "live id from string", ch.id, "102")
    eq(t, "live no logo", ch.logo, "")
    ok(t, "live no archive", not ch.archive)
    eq(t, "live category from list", xt_itemCategory(rows[1]), "1")
    ok(t, "live in second category", xt_inCategory(rows[1], "4"))
    isInvalid(t, "live garbage", xt_liveItem(rows[2], "1"))
    isInvalid(t, "live no id", xt_liveItem(rows[3], "1"))
    rows = ParseJson(u_readText("pkg:/tests/fixtures/xtream/live-streams-2.json"))
    ch = xt_liveItem(rows[0], "2")
    eq(t, "archive clamped", ch.archiveDays, 366)
    eq(t, "relative logo dropped", ch.logo, "")
    eq(t, "tagged quality", ch.quality, "fhd")
    eq(t, "archive without depth", xt_liveItem(rows[2], "2").archiveDays, 1)
    eq(t, "category default", xt_itemCategory({ name: "x" }), "0")

    vods = ParseJson(u_readText("pkg:/tests/fixtures/xtream/vod-streams.json"))
    mv = xt_movieItem(vods[0], "10")
    eq(t, "movie name", mv.name, "Film A (2019)")
    eq(t, "movie rating 5 based", mv.rating, "7")
    eq(t, "movie ext", mv.ext, "mkv")
    eq(t, "movie year", mv.year, "2019")
    eq(t, "movie added", mv.added, 1700000000)
    eq(t, "movie poster", mv.poster, "http://posters.example/a.jpg")
    mv = xt_movieItem(vods[1], "99")
    eq(t, "movie title fallback", mv.name, "Film B")
    eq(t, "movie cover fallback", mv.poster, "https://posters.example/b.jpg")
    eq(t, "movie comma rating", mv.rating, "7.3")
    eq(t, "movie dotted ext", mv.ext, "mp4")
    eq(t, "movie date added", xt_movieItem(vods[3], "98").added, 1577923200)
    shows = ParseJson(u_readText("pkg:/tests/fixtures/xtream/series.json"))
    sr = xt_seriesItem(shows[0], "20")
    eq(t, "series id", sr.id, "401")
    eq(t, "series year from release", sr.year, "2018")
    eq(t, "series rating", sr.rating, "8.2")
    eq(t, "series added", sr.added, 1700000000)
    sr = xt_seriesItem(shows[1], "0")
    eq(t, "series title fallback", sr.name, "Second Show")
    eq(t, "series year field", sr.year, "2021")

    cats = xt_categories(ParseJson(u_readText("pkg:/tests/fixtures/xtream/live-categories.json")))
    eq(t, "categories deduped", cats.Count(), 3)
    eq(t, "category id from number", cats[1].id, "2")
    eq(t, "category name fallback", cats[2].name, "Category 3")
    eq(t, "categories keyed object", xt_categories(ParseJson(u_readText("pkg:/tests/fixtures/xtream/vod-categories.json"))).Count(), 2)
    eq(t, "categories null", xt_categories(invalid).Count(), 0)
end sub

sub testEpg(t as object)
    data = ParseJson(u_readText("pkg:/tests/fixtures/xtream/short-epg.json"))
    progs = xt_mapEpg(data.epg_listings, 3600, 10)
    eq(t, "epg kept", progs.Count(), 3)
    eq(t, "epg sorted start", progs[0].start, 1700001000)
    eq(t, "epg millis start", progs[0].title, "Morning News")
    eq(t, "epg end timestamp", progs[0].stop, 1700002800)
    eq(t, "epg desc decoded", progs[0].desc, "Today's headlines.")
    eq(t, "epg duplicate start keeps first", progs[1].title, "Next Show")
    eq(t, "epg local time with offset", progs[2].start, 1700004600)
    eq(t, "epg local stop", progs[2].stop, 1700006400)
    eq(t, "epg plain title", progs[2].title, "Plain title!")
    eq(t, "epg plain desc", progs[2].desc, "Not base64 at all.")
    eq(t, "epg limit", xt_mapEpg(data.epg_listings, 3600, 2).Count(), 2)
    eq(t, "epg junk", xt_mapEpg("nope", 0, 4).Count(), 0)
end sub

sub testSync(t as object)
    useFakePanel()
    s = xtSource()
    cache_clearSource(s.id)
    reporter = { calls: 0, stages: {}, report: fakeReport }
    res = xt_sync(s, reporter)
    ok(t, "sync ok", res.ok)
    ' On demand: live and movies get their category lists only (-1: not counted yet); series has
    ' no categories, so its whole list comes now.
    eqJson(t, "sync counts", res.data.counts, { live: -1, movie: -1, series: 2 })
    ok(t, "sync marked lazy", res.data.lazy = true)
    ok(t, "progress reported", reporter.calls >= 4)
    st = reporter.stages
    ok(t, "progress stages", st.connect = true and st.live = true and st.movie = true and st.series = true)

    first = m.xtCalls[0]
    eq(t, "account first", fakeParam(first.url, "action"), "")
    eq(t, "VLC user agent", first.opts.userAgent, "VLC/3.0.18 LibVLC/3.0.18")
    eq(t, "user name trimmed in query", fakeParam(first.url, "username"), "demo")
    eq(t, "no live lists at sync", callsTo("get_live_streams"), 0)
    eq(t, "no vod list at sync", callsTo("get_vod_streams"), 0)
    eq(t, "series whole list", callsTo("get_series"), 1)

    groups = cache_groups(s.id, "live")
    eq(t, "live groups from categories", groups.Count(), 3)
    eq(t, "live group name", groups[0].name, "News")
    eq(t, "live group count unknown", groups[0].count, -1)
    ok(t, "live group lazy", groups[0].lazy = true)
    eq(t, "live group index", groups[1].index, 1)
    isInvalid(t, "no items before opening", cache_items(s.id, "live", 1))

    res = xt_loadGroup(s, "live", 1)
    ok(t, "group loads", res.ok)
    items = res.data
    ' Groups are fetched one by one, so a channel the panel lists in two categories is in both.
    eq(t, "group items", items.Count(), 3)
    eq(t, "sports channel", items[0].id, "201")
    eq(t, "channel of two categories", items[1].id, "101")
    eq(t, "radio kept in live", items[2].id, "202")
    eq(t, "items carry group id", items[0].groupId, "2")
    eq(t, "one category asked", callsTo("get_live_streams"), 1)
    eq(t, "count recorded", cache_groups(s.id, "live")[1].count, 3)
    eq(t, "items cached", cache_items(s.id, "live", 1).Count(), 3)
    res = xt_loadGroup(s, "live", 2)
    eq(t, "empty category", res.data.Count(), 0)

    ' The panel ignores category_id for movies: one answer fills every movie group.
    res = xt_loadGroup(s, "movie", 0)
    ok(t, "movie group loads", res.ok)
    eq(t, "vod list read once", callsTo("get_vod_streams"), 1)
    groups = cache_groups(s.id, "movie")
    eq(t, "uncategorized added last", groups[groups.Count() - 1].name, "Uncategorized")
    eq(t, "uncategorized items", cache_items(s.id, "movie", groups.Count() - 1).Count(), 2)
    ok(t, "other movie group written", cache_items(s.id, "movie", 1) <> invalid)
    groups = cache_groups(s.id, "series")
    eq(t, "series under uncategorized", groups.Count(), 1)
    eq(t, "series uncategorized items", cache_items(s.id, "series", 0)[0].name, "The Show")

    meta = xt_meta(s.id)
    eq(t, "meta offset", meta.offset, 3600)
    eqJson(t, "meta formats", meta.formats, ["m3u8", "ts", "rtmp"])
    ok(t, "catalog committed", cache_hasCatalog(s.id))
    for each c in m.xtCalls
        ok(t, "requests go to the panel", Left(c.url, 40) = "http://panel.example:8080/player_api.php")
    end for

    ' A refresh where the movie categories come back as a login page keeps the last movies.
    useFakePanel()
    m.xtBodies.get_vod_categories = "<html><body>Please log in</body></html>"
    res = xt_sync(s, invalid)
    ok(t, "partial refresh ok", res.ok)
    eq(t, "movies kept", res.data.counts.movie, 4)
    eq(t, "kept movie groups", cache_groups(s.id, "movie").Count(), 3)
    ok(t, "loaded live group kept", cache_items(s.id, "live", 1) <> invalid)
    eq(t, "vod list not asked", callsTo("get_vod_streams"), 0)
end sub

sub testDetails(t as object)
    useFakePanel()
    s = xtSource()
    res = xt_movieInfo(s, "301")
    ok(t, "movie info ok", res.ok)
    info = res.data
    eq(t, "movie plot", info.plot, "Two men, one city.")
    eq(t, "movie cast deduped", info.cast, "Al Pacino, Robert De Niro")
    eq(t, "movie director", info.director, "Jane Doe")
    eq(t, "movie genre", info.genre, "Action, Crime, Drama")
    eq(t, "movie backdrop", info.backdrop, "http://posters.example/a-bg.jpg")
    eq(t, "movie duration text", info.duration, 5405)
    eq(t, "movie rating", info.rating, "7.9")
    eq(t, "movie year", info.year, "2019")
    eq(t, "movie ext", info.ext, "mkv")
    eq(t, "movie poster", info.poster, "http://posters.example/a-big.jpg")
    eq(t, "vod id param", fakeParam(m.xtCalls[0].url, "vod_id"), "301")
    eq(t, "movie gone", xt_buildMovieInfo(ParseJson("{""info"":[],""movie_data"":[]}")).error.code, "notFound")
    eq(t, "movie info from data only", xt_buildMovieInfo(ParseJson("{""info"":[],""movie_data"":{""container_extension"":""mp4""}}")).data.ext, "mp4")

    res = xt_seriesInfo(s, "401")
    ok(t, "series info ok", res.ok)
    info = res.data
    eq(t, "series plot", info.plot, "A show about things.")
    eq(t, "series cast", info.cast, "A, B")
    eq(t, "series rating 5 based", info.rating, "8.2")
    eq(t, "series year", info.year, "2018")
    eq(t, "series backdrop string", info.backdrop, "http://posters.example/show-bg.jpg")
    eq(t, "seasons", info.seasons.Count(), 2)
    eq(t, "season order", info.seasons[0].num, 1)
    eq(t, "season default name", info.seasons[0].name, "Season 1")
    eq(t, "season named", info.seasons[1].name, "Season Two")
    eq(t, "season 1 deduped", info.seasons[0].episodes.Count(), 1)
    ep = info.seasons[0].episodes[0]
    eq(t, "episode id", ep.id, "3001")
    eq(t, "episode ext", ep.ext, "mkv")
    eq(t, "episode plot", ep.plot, "It starts.")
    eq(t, "episode duration text", ep.duration, 2700)
    eps = info.seasons[1].episodes
    eq(t, "episodes sorted", eps[0].id, "3003")
    eq(t, "episode title fallback", eps[0].title, "Episode 1")
    eq(t, "episode duration secs", eps[1].duration, 1500)
    eq(t, "episode still", eps[1].still, "http://posters.example/e4.jpg")

    raw = ParseJson("{""info"":[],""episodes"":[[{""id"":""1"",""season"":3,""episode_num"":2}],{""id"":""9""}]}")
    built = xt_buildSeriesInfo(raw).data
    eq(t, "list episodes season", built.seasons[0].num, 1)
    eq(t, "nested list season", built.seasons[1].num, 3)
    eq(t, "nested list episode", built.seasons[1].episodes[0].num, 2)
    eq(t, "series gone", xt_buildSeriesInfo(ParseJson("{""info"":[],""episodes"":[]}")).error.code, "notFound")

    res = xt_account(s)
    ok(t, "account ok", res.ok)
    eqJson(t, "account data", res.data, { activeConnections: 1, expires: 1999999999, maxConnections: 2, status: "Active" })

    res = xt_shortEpg(s, { id: "101" })
    ok(t, "short epg ok", res.ok)
    eq(t, "short epg limited", res.data.Count(), 3)
    last = m.xtCalls[m.xtCalls.Count() - 1]
    eq(t, "short epg stream", fakeParam(last.url, "stream_id"), "101")
    eq(t, "short epg limit", fakeParam(last.url, "limit"), "4")
    res = xt_dataTable(s, { id: "101" })
    eq(t, "data table", res.data.Count(), 3)
    last = m.xtCalls[m.xtCalls.Count() - 1]
    eq(t, "data table action", fakeParam(last.url, "action"), "get_simple_data_table")
    eq(t, "data table no limit", fakeParam(last.url, "limit"), "")
    res = xt_guideListing(s, { id: "101" })
    ok(t, "guide listing answers", res.ok and res.data.Count() > 0)
    ' A panel that answers the data table with its login page still has the short EPG.
    m.xtBodies["get_simple_data_table"] = "<html><body>Login</body></html>"
    res = xt_guideListing(s, { id: "101" })
    ok(t, "guide listing falls back to the short epg", res.ok and res.data.Count() > 0)
    eq(t, "fallback asked get_short_epg", fakeParam(m.xtCalls[m.xtCalls.Count() - 1].url, "action"), "get_short_epg")
    m.xtBodies.Delete("get_simple_data_table")
    m.xtFail["get_simple_data_table"] = 401
    eq(t, "auth error not retried", xt_guideListing(s, { id: "101" }).error.code, "auth")
    m.xtFail.Delete("get_simple_data_table")
    w = xt_window([{ start: 0, stop: 10 }, { start: 100000, stop: 103600 }, { start: 500000, stop: 503600 }], 100000)
    eq(t, "guide window keeps now - 1 day .. now + 3 days", w.Count(), 1)
end sub

sub testStreams(t as object)
    m.xtCalls = []
    s = xtSource()
    cache_writeText(s.id, "xt-meta.json", FormatJson({ offset: 3600, formats: ["ts"] }))
    ch = { id: "101", archive: true, archiveDays: 3 }
    res = xt_streamUrl(s, { kind: "live", item: ch })
    ok(t, "live ok", res.ok)
    eq(t, "live ts when only ts", res.data.url, "http://panel.example:8080/live/demo/p%40ss%2Fw/101.ts")
    eq(t, "live format", res.data.format, "ts")
    eqJson(t, "no headers by default", res.data.headers, {})
    cache_writeText(s.id, "xt-meta.json", FormatJson({ offset: 3600, formats: [] }))
    res = xt_streamUrl(s, { kind: "live", item: ch })
    eq(t, "live m3u8", res.data.url, "http://panel.example:8080/live/demo/p%40ss%2Fw/101.m3u8")
    eq(t, "live hls", res.data.format, "hls")

    now = u_nowSec()
    start = now - 7200
    res = xt_streamUrl(s, { kind: "live", item: ch, start: start, duration: 1800 })
    ok(t, "catch-up ok", res.ok)
    expected = "http://panel.example:8080/timeshift/demo/p%40ss%2Fw/30/" + xt_catchupStamp(start, 3600) + "/101.m3u8"
    eq(t, "catch-up url", res.data.url, expected)
    eq(t, "catch-up old", xt_streamUrl(s, { kind: "live", item: ch, start: now - 4 * 86400, duration: 1800 }).error.code, "notFound")
    eq(t, "catch-up future", xt_streamUrl(s, { kind: "live", item: ch, start: now + 3600, duration: 1800 }).error.code, "notFound")
    eq(t, "catch-up no length", xt_streamUrl(s, { kind: "live", item: ch, start: start }).error.code, "format")
    eq(t, "catch-up no archive", xt_streamUrl(s, { kind: "live", item: { id: "5" }, start: start, duration: 60 }).error.code, "unsupported")

    res = xt_streamUrl(s, { kind: "movie", item: { id: "301", ext: "mkv" } })
    eq(t, "movie url", res.data.url, "http://panel.example:8080/movie/demo/p%40ss%2Fw/301.mkv")
    eq(t, "movie format", res.data.format, "mkv")
    res = xt_streamUrl(s, { kind: "movie", item: { id: "302", ext: "" } })
    eq(t, "movie default mp4", res.data.url, "http://panel.example:8080/movie/demo/p%40ss%2Fw/302.mp4")
    res = xt_streamUrl(s, { kind: "episode", item: { id: "3001", ext: "mkv" } })
    eq(t, "episode url", res.data.url, "http://panel.example:8080/series/demo/p%40ss%2Fw/3001.mkv")
    eq(t, "no id", xt_streamUrl(s, { kind: "movie", item: {} }).error.code, "notFound")
    eq(t, "bad kind", xt_streamUrl(s, { kind: "radio", item: { id: "1" } }).error.code, "unsupported")
    s.userAgent = "MyPlayer/1.0"
    eqJson(t, "source UA header", xt_streamUrl(s, { kind: "movie", item: { id: "1" } }).data.headers, { userAgent: "MyPlayer/1.0" })
    eq(t, "stream URLs need no request", m.xtCalls.Count(), 0)
end sub

sub testFailures(t as object)
    s = xtSource()
    s.id = "xt2"
    cache_clearSource(s.id)

    useFakePanel()
    m.xtBodies.account = "{""user_info"":{""auth"":0}}"
    eq(t, "auth refused", xt_sync(s, invalid).error.code, "auth")
    ok(t, "nothing cached on auth", not cache_hasCatalog(s.id))

    useFakePanel()
    m.xtBodies.account = "{""user_info"":{""auth"":1,""status"":""Expired"",""exp_date"":""1600000000""}}"
    eq(t, "expired", xt_sync(s, invalid).error.code, "expired")
    eq(t, "expired account still answers", xt_account(s).data.status, "Expired")

    useFakePanel()
    m.xtBodies.account = "<html>nginx</html>"
    eq(t, "web page", xt_sync(s, invalid).error.code, "format")
    useFakePanel()
    m.xtBodies.account = "{}"
    eq(t, "not an xtream panel", xt_sync(s, invalid).error.code, "format")

    useFakePanel()
    m.xtFail.account = 404
    eq(t, "no api here", xt_sync(s, invalid).error.code, "notFound")

    ' A first good sync, then a refresh that loses the network half way: the old catalog stays.
    useFakePanel()
    ok(t, "good sync", xt_sync(s, invalid).ok)
    useFakePanel()
    m.xtFail.get_vod_categories = 0
    res = xt_sync(s, invalid)
    eq(t, "network stops the sync", res.error.code, "network")
    eq(t, "old live kept", cache_groups(s.id, "live").Count(), 3)
    eq(t, "old movies kept", cache_groups(s.id, "movie").Count(), 2)
    eq(t, "retried once", callsTo("get_vod_categories"), 2)

    useFakePanel()
    m.xtFail.get_live_categories = 401
    eq(t, "auth mid sync", xt_sync(s, invalid).error.code, "auth")

    useFakePanel()
    m.xtFail.get_live_categories = 404
    m.xtFail.get_vod_categories = 404
    m.xtFail.get_series_categories = 404
    m.xtFail.get_live_streams = 404
    m.xtFail.get_vod_streams = 404
    m.xtFail.get_series = 404
    cache_clearSource(s.id)
    eq(t, "nothing served", xt_sync(s, invalid).error.code, "notFound")

    useFakePanel()
    m.xtFail.get_series_info = 503
    eq(t, "busy panel", xt_seriesInfo(s, "1").error.code, "network")
    eq(t, "busy panel retried", callsTo("get_series_info"), 2)
end sub
