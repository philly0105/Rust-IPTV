' @libs: Util.brs Model.brs Cache.brs Store.brs Http.brs Demo.brs Xtream.brs Stalker.brs M3u.brs Search.brs Parental.brs Relay.brs ../tasks/CatalogTask.brs
' The providers as the Catalog worker drives them (tasks/CatalogTask.brs): sync through the op,
' reads from the cache, stream URLs answered without the network for Xtream but not for
' Stalker, details cached by the worker, account and short EPG. http_get answers from the
' fixtures of tests/fixtures/xtream and tests/fixtures/stalker.

sub Main()
    t = newTest()
    m.stFakeRegistry = {}
    m.queue = []
    m.httpCalls = 0
    _brs_.mockFunction("stk_sha1Upper", function(text as string) as string
        return "H"
    end function)
    _brs_.mockFunction("http_get", function(url as string, opts = invalid as dynamic) as object
        m.httpCalls = m.httpCalls + 1
        if Instr(1, url, "/player_api.php?") > 0 then return workerXtream(url)
        return workerStalker(url, opts)
    end function)

    xt = mdl_newSource("xtream")
    xt.id = "wx"
    xt.name = "Panel"
    xt.server = "http://panel.example:8080"
    xt.username = "demo"
    xt.password = "secret"
    st_saveSource(xt)
    stk = mdl_newSource("stalker")
    stk.id = "ws"
    stk.name = "Portal"
    stk.portal = "http://portal.example/stalker_portal/c/"
    stk.mac = "00:1A:79:AB:CD:EF"
    st_saveSource(stk)
    cache_clearSource("wx")
    cache_clearSource("ws")

    res = catw_handle({ reqId: "1", op: "sync", args: { sourceId: "wx", force: true } })
    ok(t, "xtream sync op", res.ok)
    ' On demand: the sync fetches category lists only, so the counts aren't known yet.
    eq(t, "xtream sync counts unknown", res.data.counts.live, -1)
    eq(t, "xtream counts stored", st_source("wx").counts.movie, -1)
    eq(t, "xtream sync fetched no channels", workerCalls("get_live_streams"), 0)
    ok(t, "xtream lastSync stored", st_source("wx").lastSync > 0)
    res = catw_handle({ reqId: "2", op: "groups", args: { sourceId: "wx", kind: "live" } })
    eq(t, "xtream groups op", res.data[0].name, "News")
    res = catw_handle({ reqId: "3", op: "items", args: { sourceId: "wx", kind: "live", groupIndex: 0 } })
    ch = res.data[0]
    eq(t, "xtream items op", ch.id, "101")
    eq(t, "xtream group fetched on demand", workerCalls("get_live_streams"), 1)
    eq(t, "xtream group count recorded", cache_groups("wx", "live")[0].count, 2)
    res = catw_handle({ reqId: "3b", op: "items", args: { sourceId: "wx", kind: "live", groupIndex: 0 } })
    eq(t, "xtream fetched group cached", workerCalls("get_live_streams"), 1)
    res = catw_handle({ reqId: "3c", op: "search", args: { query: "bbc", limit: 10 } })
    eq(t, "fetched group searchable", res.data.Count(), 1)
    isInvalid(t, "unfetched group waits for the network", catw_tryCached({ reqId: "3d", op: "liveList", args: { sourceId: "wx", open: true, groupIndex: 1 } }))

    calls = m.httpCalls
    req = { reqId: "4", op: "streamUrl", args: { sourceId: "wx", kind: "live", item: ch } }
    res = catw_tryCached(req)
    ok(t, "xtream stream answered during a sync", res <> invalid and res.ok)
    eq(t, "xtream stream url", res.data.url, "http://panel.example:8080/live/demo/secret/101.m3u8")
    eq(t, "xtream stream needs no request", m.httpCalls, calls)

    res = catw_handle({ reqId: "5", op: "movieInfo", args: { sourceId: "wx", id: "301" } })
    eq(t, "xtream movie info op", res.data.director, "Jane Doe")
    ok(t, "xtream info cached by the worker", cache_readInfo("wx", "movie", "301") <> invalid)
    res = catw_handle({ reqId: "6", op: "shortEpg", args: { sourceId: "wx", channel: ch } })
    eq(t, "xtream short epg op", res.data[0].title, "Morning News")
    res = catw_handle({ reqId: "7", op: "account", args: { sourceId: "wx" } })
    eq(t, "xtream account op", res.data.maxConnections, 2)

    ' The background index loads visible series before the remaining live groups.
    order = catw_bgOrder([{ name: "Netflix" }, { name: "DE - Series" }, { name: "English Series" }], "series")
    eqJson(t, "main English series first, foreign group skipped", order, [2, 0])
    catw_bgPlan("")
    ok(t, "background index planned", m.bg <> invalid and m.bg.sourceId = "wx")
    for i = 0 to 10
        if m.bg = invalid then exit for
        catw_bgStep()
    end for
    isInvalid(t, "background index finished", m.bg)
    ok(t, "live index recorded", cache_meta("wx").liveIndexed = true)
    ' Groups are fetched one by one, so a channel listed in two groups counts in both.
    eq(t, "live count after index", st_source("wx").counts.live, 5)
    res = catw_handle({ reqId: "7b", op: "search", args: { query: "sports", limit: 10 } })
    ok(t, "indexed channels searchable", res.data.Count() >= 1)
    ok(t, "series indexed without browsing", workerCalls("get_series") > 0)
    res = catw_handle({ reqId: "series-search", op: "search", args: { query: "the show", limit: 10 } })
    eq(t, "unopened series searchable", res.data.Count(), 1)
    if res.data.Count() > 0 then eq(t, "series id", res.data[0].item.id, "401")
    catw_bgPlan("")
    isInvalid(t, "finished index stays idle", m.bg)
    ' A re-sync keeps the fetched groups and their search lines.
    calls = workerCalls("get_live_streams")
    res = catw_handle({ reqId: "7c", op: "sync", args: { sourceId: "wx", force: true } })
    ok(t, "xtream re-sync op", res.ok)
    eq(t, "re-sync keeps live count", res.data.counts.live, 5)
    eq(t, "re-sync fetched no channels", workerCalls("get_live_streams"), calls)
    res = catw_handle({ reqId: "7d", op: "search", args: { query: "bbc", limit: 10 } })
    eq(t, "search kept after re-sync", res.data.Count(), 1)

    res = catw_handle({ reqId: "series-again", op: "search", args: { query: "the show", limit: 10 } })
    eq(t, "series search survives sync", res.data.Count(), 1)
    res = catw_handle({ reqId: "8", op: "sync", args: { sourceId: "ws", force: true } })
    ok(t, "stalker sync op", res.ok)
    eq(t, "stalker counts stored", st_source("ws").counts.series, 3)
    res = catw_handle({ reqId: "9", op: "items", args: { sourceId: "ws", kind: "movie", groupIndex: 0 } })
    mv = res.data[0]
    eq(t, "stalker items op", mv.id, "900")
    isInvalid(t, "stalker stream waits for the network", catw_tryCached({ reqId: "10", op: "streamUrl", args: { sourceId: "ws", kind: "movie", item: mv } }))
    res = catw_handle({ reqId: "11", op: "streamUrl", args: { sourceId: "ws", kind: "movie", item: mv } })
    ok(t, "stalker stream op", res.ok)
    eq(t, "stalker stream url", res.data.url, "http://portal.example/stalker_portal/media/play.mp4")
    res = catw_handle({ reqId: "12", op: "seriesInfo", args: { sourceId: "ws", id: "700" } })
    eq(t, "stalker series op", res.data.seasons.Count(), 2)
    res = catw_handle({ reqId: "13", op: "movieInfo", args: { sourceId: "ws", id: "900" } })
    eq(t, "stalker movie op", res.data.director, "Michael Mann")
    res = catw_handle({ reqId: "14", op: "account", args: { sourceId: "ws" } })
    eq(t, "stalker account op", res.data.status, "Active")
    finish(t)
end sub

function workerXtream(url as string) as object
    action = workerParam(url, "action")
    if m.xtActions = invalid then m.xtActions = []
    m.xtActions.Push(action)
    name = action
    if action = "" then name = "account"
    if action = "get_live_categories" then name = "live-categories"
    if action = "get_live_streams" then name = "live-streams-" + workerParam(url, "category_id")
    if action = "get_vod_categories" then name = "vod-categories"
    if action = "get_vod_streams" then name = "vod-streams"
    if action = "get_series_categories" then name = "vod-categories"
    if action = "get_series" then name = "series"
    if action = "get_vod_info" then name = "vod-info"
    if action = "get_series_info" then name = "series-info"
    if action = "get_short_epg" then name = "short-epg"
    body = u_readText("pkg:/tests/fixtures/xtream/" + name + ".json")
    if body = "" then body = "[]"
    return { ok: true, status: 200, body: body, error: invalid }
end function

function workerStalker(url as string, opts as dynamic) as object
    if m.stkFixture = invalid then m.stkFixture = ParseJson(u_readText("pkg:/tests/fixtures/stalker/portal.json"))
    base = workerParam(url, "type") + "/" + workerParam(url, "action")
    key = base
    for each name in ["category", "movie_id", "season_id", "p"]
        v = workerParam(url, name)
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
end function

function workerParam(url as string, key as string) as string
    q = Mid(url, Instr(1, url, "?") + 1)
    for each pair in q.Split("&")
        if Left(pair, Len(key) + 1) = key + "=" then return u_decode(Mid(pair, Len(key) + 2))
    end for
    return ""
end function

function workerCalls(action as string) as integer
    n = 0
    for each a in u_arr(m.xtActions)
        if a = action then n = n + 1
    end for
    return n
end function
