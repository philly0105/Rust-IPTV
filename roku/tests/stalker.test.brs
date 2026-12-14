' @libs: Util.brs Model.brs Cache.brs Http.brs Xtream.brs Stalker.brs
' Tests for lib/Stalker.brs: endpoint discovery, request building, answer classification,
' playback commands, the session (probe, handshake, profile, re-handshake), a whole sync, details,
' stream links, catch-up, EPG and account, against tests/fixtures/stalker/portal.json with
' http_get mocked. roEVPDigest is missing in the interpreter, so stk_sha1Upper is mocked too.

sub Main()
    t = newTest()
    _brs_.mockFunction("stk_sha1Upper", function(text as string) as string
        return "H(" + text + ")"
    end function)
    testAddresses(t)
    testRequests(t)
    testCommands(t)
    testProfiles(t)
    testItems(t)
    testSession(t)
    testSync(t)
    testDetails(t)
    testStreams(t)
    testGuideAndAccount(t)
    testFailures(t)
    finish(t)
end sub

function stkSource() as object
    s = mdl_newSource("stalker")
    s.id = "stk1"
    s.portal = "http://portal.example/c/"
    s.mac = "00:1a:79:ab:cd:ef"
    return s
end function

' The fake portal. Only .../stalker_portal/server/load.php answers (the other candidates are 404),
' unless m.stkAnyEndpoint. Answers come from portal.json by "type/action" plus the category,
' movie_id, season_id and p parameters; a token-less get_genres tries "&notoken" first.
' m.stkOverride { key: body } and m.stkStatus { key: status } replace answers; m.stkAuthOnce
' { key: n } refuses a key n times first.
sub useFakePortal()
    m.stkCalls = []
    m.stkOverride = {}
    m.stkStatus = {}
    m.stkAuthOnce = {}
    m.stkAnyEndpoint = false
    m.stkSessions = {}
    m.stkFixture = ParseJson(u_readText("pkg:/tests/fixtures/stalker/portal.json"))
    _brs_.mockFunction("http_get", function(url as string, opts = invalid as dynamic) as object
        m.stkCalls.Push({ url: url, opts: opts })
        if not m.stkAnyEndpoint and Instr(1, url, "/stalker_portal/server/load.php?") = 0 then
            return { ok: false, status: 404, body: "", error: http_errorFor(404, "") }
        end if
        base = stkParam(url, "type") + "/" + stkParam(url, "action")
        if m.stkStatus.DoesExist(base) then
            status = m.stkStatus[base]
            return { ok: false, status: status, body: "", error: http_errorFor(status, "") }
        end if
        if m.stkAuthOnce.DoesExist(base) and m.stkAuthOnce[base] > 0 then
            m.stkAuthOnce[base] = m.stkAuthOnce[base] - 1
            return { ok: true, status: 200, body: "Authorization failed.", error: invalid }
        end if
        if m.stkOverride.DoesExist(base) then return { ok: true, status: 200, body: m.stkOverride[base], error: invalid }
        key = base
        for each name in ["category", "movie_id", "season_id", "p"]
            v = stkParam(url, name)
            if v <> "" then key = key + "&" + name + "=" + v
        end for
        hasToken = type(opts) = "roAssociativeArray" and type(opts.headers) = "roAssociativeArray" and opts.headers.DoesExist("Authorization")
        found = invalid
        if not hasToken then found = m.stkFixture[base + "&notoken"]
        if found = invalid then found = m.stkFixture[key]
        if found = invalid then found = m.stkFixture[base]
        if found = invalid then found = { js: [] }
        if type(found) = "roString" or type(found) = "String" then return { ok: true, status: 200, body: found, error: invalid }
        return { ok: true, status: 200, body: FormatJson(found), error: invalid }
    end function)
end sub

function stkParam(url as string, key as string) as string
    q = Mid(url, Instr(1, url, "?") + 1)
    for each pair in q.Split("&")
        if Left(pair, Len(key) + 1) = key + "=" then return u_decode(Mid(pair, Len(key) + 2))
    end for
    return ""
end function

function stkCallsTo(action as string) as object
    out = []
    for each c in m.stkCalls
        if stkParam(c.url, "action") = action then out.Push(c)
    end for
    return out
end function

sub stkReport(stage as string, done as integer, total as integer)
    m.calls = m.calls + 1
    m.stages[stage] = true
end sub

sub testAddresses(t as object)
    expected = ["http://portal.example/portal.php", "http://portal.example/server/load.php", "http://portal.example/stalker_portal/server/load.php", "http://portal.example/c/portal.php"]
    eqJson(t, "candidates /c", stk_endpointCandidates("http://portal.example/c"), expected)
    eqJson(t, "candidates bare", stk_endpointCandidates("http://portal.example"), expected)
    eqJson(t, "candidates slashes", stk_endpointCandidates("http://portal.example/c///"), expected)
    eqJson(t, "candidates query", stk_endpointCandidates("http://portal.example/c?key=value"), expected)
    eqJson(t, "pasted load.php first", stk_endpointCandidates("http://portal.example/server/load.php"), ["http://portal.example/server/load.php", "http://portal.example/portal.php", "http://portal.example/stalker_portal/server/load.php", "http://portal.example/c/portal.php"])
    eqJson(t, "pasted other php", stk_endpointCandidates("http://portal.example/cp/api.php"), ["http://portal.example/cp/api.php", "http://portal.example/cp/portal.php", "http://portal.example/cp/server/load.php", "http://portal.example/cp/stalker_portal/server/load.php", "http://portal.example/cp/c/portal.php"])
    eq(t, "tenant c portal", stk_endpointCandidates("http://portal.example/tenant/c/portal.php")[1], "http://portal.example/tenant/c/server/load.php")
    eqJson(t, "never nests stalker_portal", stk_endpointCandidates("http://portal.example/stalker_portal/c"), ["http://portal.example/stalker_portal/portal.php", "http://portal.example/stalker_portal/server/load.php", "http://portal.example/stalker_portal/c/portal.php"])
    eqJson(t, "stalker_portal load.php", stk_endpointCandidates("http://portal.example/stalker_portal/server/load.php"), ["http://portal.example/stalker_portal/server/load.php", "http://portal.example/stalker_portal/portal.php", "http://portal.example/stalker_portal/c/portal.php"])
    eq(t, "port kept", stk_endpointCandidates("http://portal.example:8080/portal.php?sn=1#frag")[0], "http://portal.example:8080/portal.php")
    eq(t, "no scheme refused", stk_endpointCandidates("portal.example/c").Count(), 0)
    eq(t, "blank", stk_endpointCandidates("   ").Count(), 0)
    eq(t, "file url", stk_endpointCandidates("file:///tmp/c").Count(), 0)

    ep = "http://h/stalker_portal/server/load.php"
    eq(t, "install base load.php", stk_installBase(ep), "/stalker_portal")
    eq(t, "install base portal.php", stk_installBase("http://h/portal.php"), "")
    eq(t, "install base c", stk_installBase("http://h/x/c/index.html"), "/x/c")
    eq(t, "absolute logo", stk_absolutize(ep, "/stalker_portal/misc/logos/7.png"), "http://h/stalker_portal/misc/logos/7.png")
    eq(t, "relative logo", stk_absolutize(ep, "7.png"), "http://h/stalker_portal/7.png")
    eq(t, "http logo", stk_absolutize(ep, "HTTP://cdn/x.png"), "HTTP://cdn/x.png")
    eq(t, "scheme-relative", stk_absolutize("https://h/portal.php", "//cdn/x.png"), "https://cdn/x.png")
    eq(t, "zero logo", stk_absolutize(ep, "0"), "")
    eq(t, "null logo", stk_absolutize(ep, "null"), "")
    eq(t, "rtmp logo", stk_absolutize(ep, "rtmp://x/y"), "")
    eq(t, "missing logo", stk_absolutize(ep, invalid), "")
end sub

sub testRequests(t as object)
    eq(t, "component", stk_encodeComponent("a b&c/d*'()é"), "a%20b%26c%2Fd*'()%C3%A9")
    eq(t, "cmd keeps url marks", stk_encodeCmd("ffmpeg http://h:80/ch?x=1%20"), "ffmpeg%20http://h:80/ch?x=1%20")
    eq(t, "cmd escapes", stk_encodeCmd("a&b#c;d"), "a%26b%23c%3Bd")
    url = stk_requestUrl("http://h/portal.php?old=1", [["type", "itv"], ["action", "create_link"], ["cmd", "ffmpeg http://x/1"], ["series", ""]])
    eq(t, "request url", url, "http://h/portal.php?type=itv&action=create_link&cmd=ffmpeg%20http://x/1&series=&JsHttpRequest=1-xml")
    eq(t, "request url keeps JsHttpRequest", stk_requestUrl("http://h/p.php", [["JsHttpRequest", "1-xml"]]), "http://h/p.php?JsHttpRequest=1-xml")
    eq(t, "prehash upper mac", stk_prehash(" 00:1a:79:ab:cd:ef "), "H(00:1A:79:AB:CD:EF)")
    eq(t, "random hex", Len(stk_randomHex40()), 40)
    h = stk_headers({ mac: "00:1A" }, "tok")
    eq(t, "cookie", h["Cookie"], "mac=00:1A; stb_lang=en; timezone=Europe/Paris")
    eq(t, "bearer", h["Authorization"], "Bearer tok")
    eq(t, "x user agent", h["X-User-Agent"], "Model: MAG250; Link: WiFi")
    ok(t, "no token header", not stk_headers({ mac: "m" }, "").DoesExist("Authorization"))

    eq(t, "empty body", stk_classify("  " + Chr(10)).kind, "empty")
    eq(t, "auth body", stk_classify("Authorization failed. 75").kind, "auth")
    eq(t, "auth lower", stk_classify("authorization failed").kind, "auth")
    eq(t, "access denied", stk_classify("Access denied.").kind, "auth")
    eq(t, "unauthorized request", stk_classify("Unauthorized request.").kind, "auth")
    eq(t, "html", stk_classify("<html><h1>502 Bad Gateway</h1></html>").kind, "html")
    eq(t, "js", stk_classify("{""js"":{""token"":""t""}}").js.token, "t")
    eq(t, "js auth string", stk_classify("{""js"":""Authorization failed. 75""}").kind, "auth")
    eq(t, "js error auth", stk_classify("{""js"":{""error"":""Invalid token""}}").kind, "auth")
    eq(t, "js other error", stk_classify("{""js"":{""error"":""nothing_to_play""}}").kind, "js")
    eq(t, "no js", stk_classify("{""data"":[]}").kind, "other")
    eq(t, "garbage", stk_classify("garbage").kind, "other")
    eq(t, "bom", stk_classify(Chr(65279) + "{""js"":[]}").kind, "js")
    ok(t, "phrase invalid token", stk_isAuthPhrase("Invalid token"))
    ok(t, "phrase not auth", not stk_isAuthPhrase("nothing_to_play"))
    ok(t, "long page not auth body", not stk_isAuthBody("Access denied " + String(80, "x")))
end sub

sub testCommands(t as object)
    eq(t, "ffrt prefix", stk_normalizeCmd("ffrt3 http://cdn.example/a.ts"), "http://cdn.example/a.ts")
    eq(t, "ffmpeg prefix", stk_normalizeCmd("ffmpeg http://h/x.m3u8"), "http://h/x.m3u8")
    eq(t, "other scheme kept", stk_normalizeCmd("ffrt4://ch/live/1/index.m3u8"), "ffrt4://ch/live/1/index.m3u8")
    eq(t, "path", stk_normalizeCmd("ffmpeg /media/file_1.mpg"), "/media/file_1.mpg")
    eq(t, "query", stk_normalizeCmd("ffmpeg ?token=abc"), "?token=abc")
    eq(t, "blank", stk_normalizeCmd("   "), "")
    ep = "http://h:8080/stalker_portal/server/load.php"
    eq(t, "resolve absolute", stk_resolvePlayback(ep, "ffmpeg http://x/1", "ffmpeg http://cdn/1.ts?t=1"), "http://cdn/1.ts?t=1")
    eq(t, "resolve path", stk_resolvePlayback(ep, "x", "/media/1.mpg"), "http://h:8080/stalker_portal/media/1.mpg")
    eq(t, "resolve query on http cmd", stk_resolvePlayback(ep, "ffmpeg http://x/1", "?token=abc"), "http://x/1?token=abc")
    eq(t, "resolve query on path cmd", stk_resolvePlayback(ep, "auto /ch/1", "?token=abc"), "http://h:8080/stalker_portal/ch/1?token=abc")
    ok(t, "playable", stk_isPlayableHttp("http://a/b"))
    ok(t, "not playable no host", not stk_isPlayableHttp("http:///b"))
    ok(t, "not playable scheme", not stk_isPlayableHttp("rtmp://a/b"))
    eq(t, "static link", stk_staticUrl({ use_http_tmp_link: "0", use_load_balancing: 0 }, "ffmpeg http://cdn/1"), "http://cdn/1")
    eq(t, "tmp link", stk_staticUrl({ use_http_tmp_link: "1" }, "ffmpeg http://cdn/1"), "")
    eq(t, "no flags", stk_staticUrl({}, "ffmpeg http://cdn/1"), "")
    eq(t, "localhost", stk_staticUrl({ use_http_tmp_link: 0 }, "ffmpeg http://localhost/ch/1"), "")
    eq(t, "loopback", stk_staticUrl({ use_http_tmp_link: 0 }, "ffmpeg http://127.0.0.1/ch/1"), "")
    eq(t, "not a link", stk_staticUrl({ use_http_tmp_link: 0 }, "ffrt4://ch/1"), "")
    eq(t, "format m3u8", stk_format("http://a/b.m3u8?x"), "hls")
    eq(t, "format extension query", stk_format("http://a/play?extension=m3u8&token=1"), "hls")
    eq(t, "format ts", stk_format("http://a/b.ts"), "ts")
    ok(t, "flag string", stk_flag("1"))
    ok(t, "flag zero string", not stk_flag("0"))
    ok(t, "flag false string", not stk_flag("false"))
    ok(t, "flag null", not stk_flag(invalid))
    ok(t, "flag number", stk_flag(2))
end sub

sub testProfiles(t as object)
    mac = "00:1A:79:00:00:01"
    isInvalid(t, "status 0", stk_checkProfile({ status: 0, id: "1" }, mac))
    isInvalid(t, "no status", stk_checkProfile({ id: "1" }, mac))
    isInvalid(t, "status 0 welcome", stk_checkProfile({ status: 0, msg: "Welcome" }, mac))
    eq(t, "status 1", stk_checkProfile({ status: "1" }, mac).error.code, "auth")
    ok(t, "device conflict", Instr(1, stk_checkProfile({ status: 1, msg: "Device ID mismatch" }, mac).error.message, "device ids") > 0)
    eq(t, "blocked", stk_checkProfile({ block_msg: "Your account is blocked" }, mac).error.message, "Your account is blocked")
    m1 = stk_checkProfile({ status: 1, msg: "MAC address 00:1a:79:00:00:01 is not registered" }, mac).error.message
    eq(t, "mac sentence dropped", m1, "this MAC address is not registered on the portal")
    m2 = stk_checkProfile({ status: 1, msg: "MAC 00-1A-79-00-00-01 unknown", block_msg: "<b>Call</b> us" }, mac).error.message
    eq(t, "portal text kept", m2, "this MAC address is not registered on the portal. Portal message: Call us")
    ok(t, "mentions mac with dashes", stk_mentionsMac("mac 00-1a-79-00-00-01", mac))
    ok(t, "no mac", not stk_mentionsMac("hello", mac))
    eq(t, "markup stripped", stk_stripMarkup("<b>Daily</b>   news "), "Daily news")
    eq(t, "messages combined", stk_combineMessages("A", "A", ""), "A")
    eq(t, "season name", stk_seasonFromName("Season 3"), 3)
    eq(t, "season russian", stk_seasonFromName("Сезон 2"), 2)
    eq(t, "season short", stk_seasonFromName("S04"), 4)
    eq(t, "season none", stk_seasonFromName("Specials"), 0)
    eq(t, "season odd case", stk_seasonFromName("İİ Season 5"), 5)
end sub

sub testItems(t as object)
    ep = "http://h/stalker_portal/server/load.php"
    v = ParseJson("{""id"": ""7"", ""name"": ""One"", ""number"": ""3"", ""logo"": ""/stalker_portal/misc/logos/7.png"", ""cmd"": ""ffmpeg http://x/7"", ""tv_archive"": 1, ""tv_archive_duration"": ""48"", ""xmltv_id"": ""one.uk"", ""use_http_tmp_link"": ""0""}")
    ch = stk_channelItem(ep, v, "2")
    eq(t, "channel num", ch.num, 3)
    eq(t, "channel logo", ch.logo, "http://h/stalker_portal/misc/logos/7.png")
    eq(t, "channel archive days", ch.archiveDays, 2)
    eq(t, "channel archive hours", ch.archiveHours, 48)
    eq(t, "channel epg id", ch.epgId, "one.uk")
    eq(t, "channel cmd", ch.cmd, "ffmpeg http://x/7")
    ok(t, "channel direct", ch.direct = true)
    ch = stk_channelItem(ep, ParseJson("{""id"": 1, ""tv_archive"": 1, ""tv_archive_duration"": 9999999}"), "x")
    eq(t, "archive clamped", ch.archiveDays, 366)
    eq(t, "name fallback", ch.name, "Channel 1")
    ok(t, "no cmd no direct", not ch.DoesExist("direct"))
    isInvalid(t, "no id", stk_channelItem(ep, { name: "x" }, "x"))

    cats = stk_categories(ParseJson("[{""id"": ""*"", ""title"": ""All""}, {""id"": 3, ""title"": "" News ""}, {""id"": ""3"", ""title"": ""dup""}, {""id"": ""4""}]"))
    eq(t, "categories", cats.Count(), 2)
    eq(t, "category trimmed", cats[0].name, "News")
    eq(t, "category id name", cats[1].name, "4")
    eq(t, "list data", stk_list({ data: [1, 2] }).Count(), 2)
    eq(t, "list keyed", stk_list({ data: { a: 1 } }).Count(), 1)
    eq(t, "list junk", stk_list(false).Count(), 0)

    v = ParseJson("{""id"": ""9"", ""name"": ""Heat (1995)"", ""screenshot_uri"": ""/stalker_portal/screenshots/9.jpg"", ""rating_imdb"": ""8.3"", ""year"": ""1995-12-15"", ""time"": ""170"", ""added"": ""2021-03-04 12:13:14"", ""genres_str"": ""Action, Crime"", ""actors"": ""Al Pacino, Robert De Niro"", ""category_id"": ""5"", ""description"": ""Plot.""}")
    mv = stk_movieItem(ep, v, "9", "5")
    eq(t, "movie poster", mv.poster, "http://h/stalker_portal/screenshots/9.jpg")
    eq(t, "movie rating", mv.rating, "8.3")
    eq(t, "movie year", mv.year, "1995")
    eq(t, "movie added", mv.added, xt_epoch(2021, 3, 4, 12, 13, 14, ""))
    d = stk_detailOf(ep, v)
    eq(t, "detail duration", d.duration, 10200)
    eq(t, "detail genre", d.genre, "Action, Crime")
    eq(t, "detail cast", d.cast, "Al Pacino, Robert De Niro")
    eq(t, "detail plot", d.plot, "Plot.")
    eq(t, "rating over 10 dropped", stk_rating({ rating_imdb: "11" }), "")
    eq(t, "rating falls through", stk_rating({ rating_imdb: "N/A", rating: "6,5" }), "6.5")
    eq(t, "year compact", stk_year({ year: "20190501" }), "2019")
    eq(t, "vod id fallback", stk_vodId({ movie_id: 5 }), "5")
    eqJson(t, "series numbers", stk_seriesNumbers(ParseJson("{""series"": [1, ""2"", null]}")), [1, 2])

    p = stk_programme(ParseJson("{""id"": ""1"", ""name"": ""News"", ""descr"": ""<b>Daily</b> news"", ""start_timestamp"": 1600000000, ""stop_timestamp"": ""1600003600""}"))
    eqJson(t, "programme", p, { desc: "Daily news", start: 1600000000, stop: 1600003600, title: "News" })
    p = stk_programme({ name: "A", time: "2021-01-01 10:00:00", duration: 1800 })
    eq(t, "programme by duration", p.stop - p.start, 1800)
    isInvalid(t, "programme no time", stk_programme({ name: "x" }))
    p = stk_programme({ name: "A", start_timestamp: 1700000000, stop_timestamp: 1000 })
    eq(t, "backwards collapses", p.stop, p.start)
    p = stk_programme({ start_timestamp: 1700000000 })
    eq(t, "untitled", p.title, "Untitled")
end sub

sub testSession(t as object)
    useFakePortal()
    s = stkSource()
    cache_clearSource(s.id)
    sess = stk_session(s)
    e = stk_ensure(sess)
    ok(t, "session ok", e.ok)
    eq(t, "endpoint found", sess.endpoint, "http://portal.example/stalker_portal/server/load.php")
    eq(t, "token", sess.token, "TOKEN1")
    eq(t, "random", sess.random, "abc123")
    hs = stkCallsTo("handshake")
    eq(t, "one handshake", hs.Count(), 1)
    eq(t, "prehash", stkParam(hs[0].url, "prehash"), "H(00:1A:79:AB:CD:EF)")
    eq(t, "handshake token empty", stkParam(hs[0].url, "token"), "")
    eq(t, "MAG user agent", hs[0].opts.userAgent, stk_magUserAgent())
    eq(t, "cookie carries mac", hs[0].opts.headers["Cookie"], "mac=00:1a:79:ab:cd:ef; stb_lang=en; timezone=Europe/Paris")
    prof = stkCallsTo("get_profile")
    eq(t, "profile bearer", prof[0].opts.headers["Authorization"], "Bearer TOKEN1")
    eq(t, "profile stb type", stkParam(prof[0].url, "stb_type"), "MAG250")
    metrics = ParseJson(stkParam(prof[0].url, "metrics"))
    eq(t, "metrics random", metrics.random, "abc123")
    eq(t, "metrics model", metrics.model, "MAG250")
    eq(t, "probed candidates", stkCallsTo("get_genres").Count(), 3)

    ' A fresh worker reuses the saved login.
    m.stkSessions = {}
    m.stkCalls = []
    sess2 = stk_session(s)
    eq(t, "saved endpoint", sess2.endpoint, sess.endpoint)
    eq(t, "saved token", sess2.token, "TOKEN1")
    ok(t, "no new login", stk_ensure(sess2).ok and m.stkCalls.Count() = 0)

    ' A changed MAC starts over.
    s.mac = "00:1A:79:00:00:02"
    eq(t, "new identity, new session", stk_session(s).endpoint, "")
    s.mac = ""
    eq(t, "missing mac", stk_ensure(stk_session(s)).error.code, "auth")

    ' A refused call re-handshakes once and asks again.
    useFakePortal()
    s = stkSource()
    sess = stk_session(s)
    m.stkAuthOnce["itv/get_short_epg"] = 1
    res = stk_shortEpg(s, { id: "10" })
    ok(t, "re-handshake ok", res.ok)
    eq(t, "handshakes after refusal", stkCallsTo("handshake").Count(), 0 + 1)
    eq(t, "asked twice", stkCallsTo("get_short_epg").Count(), 2)
    m.stkAuthOnce["itv/get_short_epg"] = 5
    eq(t, "refused after fresh login", stk_shortEpg(s, { id: "10" }).error.code, "auth")

    ' A token-free panel: get_genres answers without a token, no handshake.
    useFakePortal()
    m.stkAnyEndpoint = true
    m.stkFixture.Delete("itv/get_genres&notoken")
    s = stkSource()
    s.id = "stk-free"
    cache_clearSource(s.id)
    sess = stk_session(s)
    ok(t, "token-free ok", stk_ensure(sess).ok)
    eq(t, "token-free endpoint", sess.endpoint, "http://portal.example/portal.php")
    eq(t, "token-free no token", sess.token, "")
    eq(t, "token-free no handshake", stkCallsTo("handshake").Count(), 0)
end sub

sub testSync(t as object)
    useFakePortal()
    s = stkSource()
    cache_clearSource(s.id)
    reporter = { calls: 0, stages: {}, report: stkReport }
    res = stk_sync(s, reporter)
    ok(t, "sync ok", res.ok)
    eqJson(t, "sync counts", res.data.counts, { live: 4, movie: 2, series: 3 })
    ok(t, "progress", reporter.calls >= 6)
    ok(t, "progress stages", reporter.stages.live = true and reporter.stages.movie = true and reporter.stages.series = true)

    groups = cache_groups(s.id, "live")
    eq(t, "live groups", groups.Count(), 4)
    eq(t, "genre name trimmed", groups[0].name, "News")
    eq(t, "uncategorized after genres", groups[2].name, "Uncategorized")
    eq(t, "radio last", groups[3].name, "Radio")
    station = cache_items(s.id, "live", 3)[0]
    eq(t, "station id", station.id, "radio:10")
    ok(t, "station flag", station.radio = true)
    ok(t, "station no archive", not station.archive)
    news = cache_items(s.id, "live", 0)
    eq(t, "news channel", news[0].id, "10")
    eq(t, "logo absolutized", news[0].logo, "http://portal.example/stalker_portal/misc/logos/10.png")
    ok(t, "tmp link not direct", not news[0].DoesExist("direct"))
    sports = cache_items(s.id, "live", 1)
    eq(t, "duplicate channel dropped", sports.Count(), 1)
    eq(t, "relative logo", sports[0].logo, "http://portal.example/stalker_portal/11.png")
    ok(t, "plain link direct", sports[0].direct = true)
    eq(t, "uncategorized archive default", cache_items(s.id, "live", 2)[0].archiveDays, 1)

    groups = cache_groups(s.id, "movie")
    eq(t, "movie groups (empty dropped)", groups.Count(), 1)
    movies = cache_items(s.id, "movie", 0)
    eq(t, "movies paged", movies.Count(), 2)
    eq(t, "movie cmd", movies[0].cmd, "/media/900.mpg")
    ok(t, "movie has files", movies[0].hasFiles = true)
    eq(t, "movie from video_id", movies[1].id, "902")
    eq(t, "movie o_name", movies[1].name, "Second Film")
    ok(t, "plain vod link direct", movies[1].direct = true)
    pages = []
    for each c in stkCallsTo("get_ordered_list")
        if stkParam(c.url, "type") = "vod" then pages.Push(c)
    end for
    eq(t, "vod pages asked", pages.Count(), 3)
    eq(t, "vod genre 0", stkParam(pages[0].url, "genre"), "0")
    eq(t, "vod sort", stkParam(pages[0].url, "sortby"), "added")

    groups = cache_groups(s.id, "series")
    eq(t, "series groups", groups.Count(), 2)
    eq(t, "series category", groups[0].name, "Shows")
    eq(t, "vod series group", groups[1].name, "Action")
    eq(t, "vod series id", cache_items(s.id, "series", 1)[0].id, "vod:901")
    eq(t, "series poster", cache_items(s.id, "series", 0)[0].poster, "http://img.example/700.jpg")

    d = stk_detail(s.id, "movie", "900")
    eq(t, "shard detail plot", d.plot, "Plot.")
    eq(t, "shard detail director", d.director, "Michael Mann")
    eq(t, "shard series detail", stk_detail(s.id, "series", "vod:901").plot, "A show listed with the movies.")
    isInvalid(t, "shard miss", stk_detail(s.id, "movie", "nope"))
    ok(t, "no part files left", not u_fileExists(stk_shardPath(s.id, "movie", stk_shard("900"), "part")))

    ' A refresh whose movie categories fail keeps the last movies and their details.
    useFakePortal()
    m.stkStatus["vod/get_categories"] = 500
    res = stk_sync(s, invalid)
    ok(t, "partial refresh ok", res.ok)
    eq(t, "movies kept", res.data.counts.movie, 2)
    eq(t, "series rebuilt", res.data.counts.series, 1)
    eq(t, "details kept", stk_detail(s.id, "movie", "900").plot, "Plot.")

    ' A portal without get_all_channels pages through the channel list.
    useFakePortal()
    m.stkStatus["itv/get_all_channels"] = 404
    m.stkOverride["itv/get_ordered_list"] = "{""js"":{""total_items"":1,""data"":[{""id"":""50"",""name"":""Paged"",""tv_genre_id"":""1""}]}}"
    res = stk_sync(s, invalid)
    ok(t, "paged channels ok", res.ok)
    eq(t, "paged channels and the station", res.data.counts.live, 2)

    ' A portal without radio.
    useFakePortal()
    m.stkStatus["radio/get_ordered_list"] = 404
    res = stk_sync(s, invalid)
    eq(t, "no radio", res.data.counts.live, 3)
end sub

sub testDetails(t as object)
    useFakePortal()
    s = stkSource()
    res = stk_movieInfo(s, "900")
    ok(t, "movie info", res.ok)
    eq(t, "movie info duration", res.data.duration, 10200)
    eq(t, "movie info cast", res.data.cast, "Al Pacino, Robert De Niro")
    eq(t, "movie info year", res.data.year, "1995")
    eq(t, "movie info rating", res.data.rating, "8.3")
    eq(t, "movie info missing", stk_movieInfo(s, "nope").error.code, "notFound")

    res = stk_seriesInfo(s, "700")
    ok(t, "series info", res.ok)
    info = res.data
    eq(t, "series plot", info.plot, "A series.")
    eq(t, "series cast", info.cast, "A, B")
    eq(t, "seasons with commands", info.seasons.Count(), 2)
    eq(t, "season sorted", info.seasons[0].num, 1)
    eq(t, "season from russian name", info.seasons[0].name, "Сезон 1")
    eq(t, "season episodes", info.seasons[0].episodes.Count(), 3)
    ep = info.seasons[1].episodes[1]
    eq(t, "episode id", ep.id, "s|700:2|2")
    eq(t, "episode series", ep.series, 2)
    eq(t, "episode cmd", ep.cmd, "/media/700_2.mpg")
    eq(t, "episode title", ep.title, "Episode 2")

    res = stk_seriesInfo(s, "vod:901")
    ok(t, "vod series info", res.ok)
    info = res.data
    eq(t, "vod series plot", info.plot, "A show listed with the movies.")
    eq(t, "vod series seasons", info.seasons.Count(), 1)
    eps = info.seasons[0].episodes
    eq(t, "vod episodes", eps.Count(), 2)
    eq(t, "vod episodes sorted", eps[0].id, "v|s1|e1")
    eq(t, "vod episode duration", eps[0].duration, 2700)
    eq(t, "vod episode still", eps[0].still, "http://portal.example/stalker_portal/screenshots/e1.jpg")
    eq(t, "vod episode title", eps[0].title, "Episode 1")
    eq(t, "vod episode media id", eps[1].mediaId, "e2")
    ok(t, "vod episode files", eps[1].hasFiles = true)
    eq(t, "vod episode series 0", eps[1].series, 0)

    ' A VOD row with its own episode numbers is one season, built from what the sync stored.
    m.stkCalls = []
    res = stk_seriesInfo(s, "vod:903")
    ok(t, "old style series", res.ok)
    eq(t, "old style one season", res.data.seasons.Count(), 1)
    eps = res.data.seasons[0].episodes
    eq(t, "old style episodes", eps.Count(), 2)
    eq(t, "old style episode series", eps[1].series, 2)
    eq(t, "old style episode cmd", eps[1].cmd, "/media/903.mpg")
    eq(t, "old style episode id", eps[1].id, "s|903|2")
    eq(t, "old style needs no request", m.stkCalls.Count(), 0)
end sub

sub testStreams(t as object)
    useFakePortal()
    s = stkSource()
    ch = { id: "10", name: "News One", cmd: "ffmpeg http://localhost/ch/10_", archive: true, archiveDays: 2 }
    res = stk_streamUrl(s, { kind: "live", item: ch })
    ok(t, "live link", res.ok)
    eq(t, "live link url", res.data.url, "http://cdn.example/play/10.m3u8?token=abc")
    eq(t, "live link format", res.data.format, "hls")
    eqJson(t, "foreign host no headers", res.data.headers, {})
    link = stkCallsTo("create_link")
    eq(t, "create_link type", stkParam(link[0].url, "type"), "itv")
    eq(t, "create_link cmd", stkParam(link[0].url, "cmd"), "ffmpeg http://localhost/ch/10_")
    eq(t, "create_link series empty", stkParam(link[0].url, "series"), "")

    res = stk_streamUrl(s, { kind: "live", item: { id: "radio:10", cmd: "ffmpeg http://localhost/radio/10", radio: true } })
    eq(t, "radio link", res.data.url, "http://radio.example/10.mp3")
    eq(t, "radio format", res.data.format, "mp3")
    link = stkCallsTo("create_link")
    eq(t, "radio link type", stkParam(link[link.Count() - 1].url, "type"), "radio")
    eq(t, "radio has no guide", stk_shortEpg(s, { id: "radio:10", radio: true }).data.Count(), 0)

    m.stkCalls = []
    res = stk_streamUrl(s, { kind: "live", item: { id: "11", cmd: "ffrt http://cdn.example/live/11.m3u8", direct: true } })
    eq(t, "direct link", res.data.url, "http://cdn.example/live/11.m3u8")
    eq(t, "direct needs no request", m.stkCalls.Count(), 0)

    res = stk_streamUrl(s, { kind: "movie", item: { id: "900", cmd: "/media/900.mpg", hasFiles: true } })
    ok(t, "movie link", res.ok)
    eq(t, "movie link resolved on portal", res.data.url, "http://portal.example/stalker_portal/media/play.mp4")
    eq(t, "movie format", res.data.format, "mp4")
    eq(t, "same host MAG agent", res.data.headers.userAgent, stk_magUserAgent())
    eq(t, "same host referrer", res.data.headers.referrer, "http://portal.example/")
    eq(t, "same host origin", res.data.headers.origin, "http://portal.example")
    link = stkCallsTo("create_link")
    eq(t, "movie file resolved", stkParam(link[link.Count() - 1].url, "cmd"), "/media/file_77.mpg")

    res = stk_streamUrl(s, { kind: "episode", item: { id: "s|700:2|2", cmd: "/media/700_2.mpg", series: 2 } })
    ok(t, "episode link", res.ok)
    link = stkCallsTo("create_link")
    eq(t, "episode series param", stkParam(link[link.Count() - 1].url, "series"), "2")
    res = stk_streamUrl(s, { kind: "episode", item: { id: "v|s1|e2", cmd: "/media/e2.mpg", series: 0, mediaId: "e2", hasFiles: true } })
    link = stkCallsTo("create_link")
    eq(t, "vod episode file", stkParam(link[link.Count() - 1].url, "cmd"), "/media/file_88.mpg")

    m.stkOverride["itv/create_link"] = "{""js"":{""error"":""nothing_to_play"",""cmd"":""""}}"
    eq(t, "nothing to play", stk_streamUrl(s, { kind: "live", item: ch }).error.code, "notFound")
    m.stkOverride["itv/create_link"] = "{""js"":{""error"":""limit""}}"
    eq(t, "stream limit", stk_streamUrl(s, { kind: "live", item: ch }).error.code, "limit")
    m.stkOverride["itv/create_link"] = "{""js"":{""cmd"":""ffrt4://nope""}}"
    eq(t, "unplayable link", stk_streamUrl(s, { kind: "live", item: ch }).error.code, "network")
    eq(t, "no command", stk_streamUrl(s, { kind: "live", item: { id: "1" } }).error.code, "notFound")
    eq(t, "bad kind", stk_streamUrl(s, { kind: "radio", item: ch }).error.code, "unsupported")

    ' Catch-up: the day table's programme at that time, then tv_archive/create_link.
    now = u_nowSec()
    start = now - 3600
    m.stkOverride["epg/get_simple_data_table"] = FormatJson({ js: { total_items: 2, data: [{ id: "554", name: "Before", start_timestamp: start - 7200, stop_timestamp: start - 3600 }, { id: "555", name: "Show", start_timestamp: start - 30, stop_timestamp: start + 1800 }] } })
    res = stk_streamUrl(s, { kind: "live", item: ch, start: start, duration: 1800 })
    ok(t, "catch-up ok", res.ok)
    eq(t, "catch-up url", res.data.url, "http://archive.example/555.ts")
    eq(t, "catch-up format", res.data.format, "ts")
    link = stkCallsTo("create_link")
    eq(t, "catch-up type", stkParam(link[link.Count() - 1].url, "type"), "tv_archive")
    eq(t, "catch-up cmd", stkParam(link[link.Count() - 1].url, "cmd"), "auto /media/555.mpg")
    table = stkCallsTo("get_simple_data_table")
    eq(t, "day table date", stkParam(table[0].url, "date"), stkDate(start))
    eq(t, "catch-up too old", stk_streamUrl(s, { kind: "live", item: ch, start: now - 3 * 86400, duration: 60 }).error.code, "notFound")
    eq(t, "catch-up future", stk_streamUrl(s, { kind: "live", item: ch, start: now + 60, duration: 60 }).error.code, "notFound")
    ' A 3-hour archive refuses a programme 10 hours old before asking the portal (not a whole day).
    short = { id: "10", cmd: ch.cmd, archive: true, archiveDays: 1, archiveHours: 3 }
    m.stkCalls = []
    eq(t, "catch-up past the hour window", stk_streamUrl(s, { kind: "live", item: short, start: now - 10 * 3600, duration: 60 }).error.code, "notFound")
    eq(t, "hour window asks nothing", m.stkCalls.Count(), 0)
    eq(t, "catch-up no archive", stk_streamUrl(s, { kind: "live", item: { id: "11", archive: false }, start: start }).error.code, "unsupported")
    m.stkOverride["epg/get_simple_data_table"] = "{""js"":{""data"":[]}}"
    m.stkOverride["itv/get_simple_data_table"] = "{""js"":{""data"":[]}}"
    eq(t, "catch-up nothing archived", stk_streamUrl(s, { kind: "live", item: ch, start: start }).error.code, "notFound")
end sub

function stkDate(sec as integer) as string
    p = xt_utcParts(sec)
    return p.year.ToStr() + "-" + u_pad2(p.month) + "-" + u_pad2(p.day)
end function

sub testGuideAndAccount(t as object)
    useFakePortal()
    s = stkSource()
    res = stk_shortEpg(s, { id: "10" })
    ok(t, "short epg", res.ok)
    eq(t, "short epg kept", res.data.Count(), 2)
    eq(t, "short epg sorted", res.data[0].title, "Now-ish")
    eq(t, "short epg time text", res.data[0].start, 1893456000)
    eq(t, "short epg time_to", res.data[0].stop, 1893459600)
    eq(t, "short epg desc", res.data[1].desc, "Daily news")
    eq(t, "short epg one per start", res.data[1].title, "Later")
    last = stkCallsTo("get_short_epg")
    eq(t, "short epg channel", stkParam(last[0].url, "ch_id"), "10")
    eq(t, "short epg size", stkParam(last[0].url, "size"), "10")
    eq(t, "short epg no channel", stk_shortEpg(s, {}).data.Count(), 0)

    m.stkOverride["epg/get_simple_data_table"] = FormatJson({ js: { total_items: 1, data: [{ id: "1", name: "Old", start_timestamp: 1577836800, stop_timestamp: 1577840400 }] } })
    res = stk_dataTable(s, { id: "10" }, 1577836800)
    eq(t, "data table keeps the past", res.data.Count(), 1)
    eq(t, "data table date", stkParam(stkCallsTo("get_simple_data_table")[0].url, "date"), "2020-01-01")

    res = stk_account(s)
    ok(t, "account ok", res.ok)
    eqJson(t, "account", res.data, { activeConnections: 0, expires: xt_epoch(2031, 1, 1, 0, 0, 0, ""), maxConnections: 0, status: "Active" })
    eqJson(t, "account from profile", stk_accountOf({}, { status: 0, account_info: { expire_billing_date: "2030-01-01 00:00:00" } }), { activeConnections: 0, expires: 1893456000, maxConnections: 0, status: "Active" })
    eq(t, "account blocked", stk_accountOf({}, { status: 3 }).status, "Blocked (3)")
end sub

sub testFailures(t as object)
    ' Nothing on the host answers like a portal.
    useFakePortal()
    m.stkAnyEndpoint = true
    m.stkOverride["itv/get_genres"] = "<html>Welcome to nginx</html>"
    s = stkSource()
    s.id = "stk-bad"
    cache_clearSource(s.id)
    eq(t, "not a portal", stk_sync(s, invalid).error.code, "notFound")
    eq(t, "every candidate tried", stkCallsTo("get_genres").Count(), 4)

    ' The host doesn't answer at all: one candidate is enough.
    useFakePortal()
    m.stkStatus["itv/get_genres"] = 0
    m.stkAnyEndpoint = true
    eq(t, "host down", stk_sync(s, invalid).error.code, "network")
    eq(t, "stopped at the first candidate", stkCallsTo("get_genres").Count(), 1)

    ' The handshake is refused.
    useFakePortal()
    m.stkOverride["stb/handshake"] = "Access denied."
    eq(t, "handshake refused", stk_sync(s, invalid).error.code, "auth")

    ' The profile says the MAC isn't registered.
    useFakePortal()
    m.stkOverride["stb/get_profile"] = "{""js"":{""status"":1,""msg"":""MAC address 00:1a:79:ab:cd:ef is not registered""}}"
    res = stk_sync(s, invalid)
    eq(t, "unregistered mac", res.error.code, "auth")
    ok(t, "mac not in the message", Instr(1, LCase(res.error.message), "00:1a:79") = 0)
    ok(t, "nothing cached", not cache_hasCatalog(s.id))

    ' A login portal (status 2) needs a user name Roku sources don't have.
    useFakePortal()
    m.stkOverride["stb/get_profile"] = "{""js"":{""status"":2}}"
    eq(t, "login portal", stk_sync(s, invalid).error.code, "auth")

    ' The channel list fails: nothing changes.
    useFakePortal()
    m.stkStatus["itv/get_all_channels"] = 0
    eq(t, "channels unreachable", stk_sync(s, invalid).error.code, "network")
    ok(t, "still nothing cached", not cache_hasCatalog(s.id))
end sub
