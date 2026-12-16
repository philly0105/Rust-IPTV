' @libs: Util.brs Model.brs Cache.brs Store.brs Http.brs Demo.brs Xtream.brs Stalker.brs M3u.brs Search.brs Parental.brs Strings.brs Live.brs Relay.brs ../tasks/CatalogTask.brs
' The VOD relay: settings from the import file (lib/Relay.brs) and the worker's relayStream,
' relayStop and relayPing ops (tasks/CatalogTask.brs). http_getJson answers from m.relayReply.

sub Main()
    t = newTest()
    m.stFakeRegistry = {}
    m.queue = []
    m.relayCalls = []
    _brs_.mockFunction("http_getJson", function(url as string, opts = invalid as dynamic) as object
        m.relayCalls.Push({ url: url, timeoutMs: u_aa(opts).timeoutMs })
        return m.relayReply
    end function)

    xt = mdl_newSource("xtream")
    xt.id = "wx"
    xt.name = "My Panel"
    xt.server = "http://panel.example:8080"
    xt.username = "demo"
    xt.password = "secret"
    st_saveSource(xt)
    st_saveSource(mdl_demoSource())
    sources = st_sources()

    ' ---- settings ----
    eq(t, "no relay", rly_config(invalid, sources).Count(), 0)
    cfg = rly_config({ url: " http://10.0.0.5:8090// ", key: "k1", sourceName: "my panel" }, sources)
    eq(t, "name resolves to the id", cfg.sourceId, "wx")
    eq(t, "url trimmed", cfg.url, "http://10.0.0.5:8090")
    eq(t, "key kept", cfg.key, "k1")
    eq(t, "id given", rly_config({ url: "https://r.example", key: "k", sourceId: "wx" }, sources).sourceId, "wx")
    eq(t, "unknown id", rly_config({ url: "https://r.example", key: "k", sourceId: "nope", sourceName: "My Panel" }, sources).Count(), 0)
    eq(t, "not xtream", rly_config({ url: "https://r.example", key: "k", sourceName: "Demo" }, sources).Count(), 0)
    eq(t, "no key", rly_config({ url: "https://r.example", sourceId: "wx" }, sources).Count(), 0)
    eq(t, "bad url", rly_config({ url: "ftp://r.example", key: "k", sourceId: "wx" }, sources).Count(), 0)
    eq(t, "mode default", rly_mode(invalid), "copy")
    eq(t, "mode compat", rly_mode("compat"), "compat")

    ' ---- ops ----
    movie = { id: "42", ext: "mkv" }
    res = catw_handle({ reqId: "a", op: "relayStream", args: { sourceId: "wx", kind: "movie", item: movie, ss: 0 } })
    eq(t, "off without settings", res.error.code, "unsupported")
    eq(t, "no request without settings", m.relayCalls.Count(), 0)

    m.relaySettings = { url: "http://10.0.0.5:8090", key: "k 1", sourceId: "wx" }
    res = catw_handle({ reqId: "b", op: "relayStream", args: { sourceId: "demo", kind: "movie", item: movie } })
    eq(t, "other source refused", res.error.code, "unsupported")
    res = catw_handle({ reqId: "c", op: "relayStream", args: { sourceId: "wx", kind: "live", item: movie } })
    eq(t, "live stays direct", res.error.code, "unsupported")
    eq(t, "still no request", m.relayCalls.Count(), 0)

    m.relayReply = { ok: true, status: 200, data: { playlist: "/s/ab12/index.m3u8", offset: 600, duration: 5400.5, mode: "copy", sid: "ab12", audio: "aac" }, error: invalid }
    res = catw_handle({ reqId: "d", op: "relayStream", args: { sourceId: "wx", kind: "movie", item: movie, ss: 600, mode: "copy" } })
    ok(t, "stream ok", res.ok)
    eq(t, "stream url", res.data.url, "http://10.0.0.5:8090/s/ab12/index.m3u8")
    eq(t, "format", res.data.format, "hls")
    eq(t, "offset", res.data.offset, 600)
    eq(t, "duration", res.data.duration, 5400)
    eq(t, "mode", res.data.mode, "copy")
    eq(t, "sid", res.data.sid, "ab12")
    call = m.relayCalls[0]
    eq(t, "start timeout", call.timeoutMs, 80000)
    want = "http://10.0.0.5:8090/start?key=k%201&u=" + u_encode("http://panel.example:8080/movie/demo/secret/42.mkv") + "&ss=600&mode=copy"
    eq(t, "start url", call.url, want)

    m.relayReply = { ok: true, status: 200, data: { playlist: "/s/cd34/index.m3u8" }, error: invalid }
    res = catw_handle({ reqId: "e", op: "relayStream", args: { sourceId: "wx", kind: "episode", item: { id: "7" }, ss: 30, mode: "compat" } })
    eq(t, "sid from the playlist", res.data.sid, "cd34")
    eq(t, "offset defaults to ss", res.data.offset, 30)
    eq(t, "mode defaults to asked", res.data.mode, "compat")
    ok(t, "episode path", Instr(1, m.relayCalls[1].url, u_encode("/series/demo/secret/7.mp4")) > 0)
    ok(t, "compat asked", u_endsWith(m.relayCalls[1].url, "&mode=compat"))

    m.relayReply = { ok: true, status: 200, data: { error: "probe" }, error: invalid }
    res = catw_handle({ reqId: "f", op: "relayStream", args: { sourceId: "wx", kind: "movie", item: movie } })
    eq(t, "no playlist", res.error.code, "format")
    m.relayReply = { ok: false, status: 0, data: invalid, error: { code: "network", message: "timed out" } }
    res = catw_handle({ reqId: "g", op: "relayStream", args: { sourceId: "wx", kind: "movie", item: movie } })
    eq(t, "relay down", res.error.code, "network")
    eq(t, "relay error message", res.error.message, "relay: timed out")

    m.relayCalls = []
    m.relayReply = { ok: true, status: 200, data: { ok: true }, error: invalid }
    res = catw_handle({ reqId: "h", op: "relayPing", args: { sourceId: "wx", sid: "ab12" } })
    ok(t, "ping ok", res.ok)
    eq(t, "ping url", m.relayCalls[0].url, "http://10.0.0.5:8090/ping?key=k%201&sid=ab12")
    eq(t, "ping timeout", m.relayCalls[0].timeoutMs, 10000)
    res = catw_handle({ reqId: "i", op: "relayStop", args: { sourceId: "wx", sid: "" } })
    ok(t, "stop ok", res.ok)
    eq(t, "stop with no sid", m.relayCalls[1].url, "http://10.0.0.5:8090/stop?key=k%201&sid=")
    m.relayReply = { ok: true, status: 200, data: { ok: false }, error: invalid }
    res = catw_handle({ reqId: "j", op: "relayPing", args: { sourceId: "wx", sid: "old" } })
    eq(t, "ping of an ended session", res.error.code, "notFound")
    m.relayReply = { ok: false, status: 403, data: invalid, error: { code: "auth", message: "HTTP 403" } }
    res = catw_handle({ reqId: "k", op: "relayStop", args: { sourceId: "wx", sid: "ab12" } })
    eq(t, "wrong key", res.error.code, "auth")

    ' Relay calls always wait in the queue: none is answered while another request is on the network.
    eq(t, "never answered early", catw_tryCached({ reqId: "l", op: "relayPing", args: { sourceId: "wx", sid: "x" } }), invalid)

    m.relayReply = { ok: true, status: 200, data: { playlist: "/s/ef56/index.m3u8", mode: "live" } }
    res = catw_handle({ reqId: "m", op: "relayLive", args: { sourceId: "wx", item: { id: "13" } } })
    eq(t, "live mode", res.data.mode, "live")
    lastCall = m.relayCalls.Peek()
    ok(t, "single TS input", Instr(1, lastCall.url, u_encode("/live/demo/secret/13.ts")) > 0)
    ok(t, "no seek for live", u_endsWith(lastCall.url, "&ss=0&mode=live"))

    relaySearch(t)
    relayNetflix(t)
    finish(t)
end sub

' Search: the relay answers for its source; categories the Categories setting hides are skipped
' for the entry's next category; the local index answers while the relay builds or is down.
sub relaySearch(t as object)
    eq(t, "index url", rly_searchUrl(m.relaySettings, "/index", "http://p/player_api.php?username=a&password=b", "", 0), "http://10.0.0.5:8090/index?key=k%201&u=" + u_encode("http://p/player_api.php?username=a&password=b"))
    cache_clearSource("wx")
    w = cache_beginSync("wx")
    cache_putGroups(w, "live", [mdl_group("3", "UK | News", -1, "live")])
    cache_putGroups(w, "movie", [mdl_group("1", "EN - Action", -1, "movie"), mdl_group("9", "AR - " + Chr(&h0623) + Chr(&h0641), -1, "movie")])
    cache_putGroups(w, "series", [mdl_group("4", "EN - Series", -1, "series")])
    cache_commit(w, { live: -1, movie: -1, series: -1 }, { lazy: true })
    st_setSetting("groupLanguage", "en")

    m.relayCalls = []
    m.relayReply = { ok: true, status: 200, data: { state: "ready", results: {
        live: [{ stream_id: 7, name: "UK: Batman TV", category_id: "3" }],
        movie: [
            { stream_id: 5, name: "TOP - The Batman (2022)", category_id: "9", category_ids: ["9", "1"], stream_icon: "http://i/5.jpg", container_extension: "mkv" },
            { stream_id: 6, name: "AR - Batman", category_id: "9" },
            { stream_id: 8, name: "Lost Batman", category_id: "77" },
            { stream_id: 5, name: "TOP - The Batman (2022)", category_id: "1" }
        ],
        series: [{ series_id: 2, name: "EN - Batman: TAS", category_id: "4", cover: "http://i/s.jpg" }]
    } } }
    res = catw_handle({ reqId: "s1", op: "search", args: { query: "the batman", limit: 30 } })
    ok(t, "relay search ok", res.ok)
    eq(t, "relay search url", m.relayCalls[0].url, "http://10.0.0.5:8090/search?key=k%201&u=" + u_encode("http://panel.example:8080/player_api.php?username=demo&password=secret") + "&q=the%20batman&limit=150")
    eq(t, "hidden, unknown and repeated entries left out", res.data.Count(), 3)
    movie = invalid
    for each r in res.data
        if r.kind = "movie" then movie = r
    end for
    eq(t, "next shown category", movie.group, "EN - Action")
    eq(t, "its group index", movie.groupIndex, 0)
    eq(t, "item built like a fetched one", movie.item.poster, "http://i/5.jpg")
    eq(t, "ref", movie.ref, mdl_ref("wx", "movie", "5"))
    eq(t, "kinds in order", res.data[0].kind, "live")
    isInvalid(t, "not building", res.building)

    m.relayReply = { ok: true, status: 200, data: { state: "building" } }
    res = catw_handle({ reqId: "s2", op: "search", args: { query: "the batman", limit: 30 } })
    ok(t, "building falls back to the local index", res.ok)
    eq(t, "building reported", res.building, true)
    m.relayReply = { ok: false, status: 0, data: invalid, error: { code: "network", message: "refused" } }
    res = catw_handle({ reqId: "s3", op: "search", args: { query: "the batman", limit: 30 } })
    ok(t, "relay down falls back", res.ok)
    isInvalid(t, "relay down is not building", res.building)

    ' fetchLater: queued once, fetched when idle, then the index holds the title.
    m.later = []
    catw_enqueue(m, { reqId: "f1", op: "fetchLater", args: { sourceId: "wx", kind: "movie", groupId: "1" } })
    catw_enqueue(m, { reqId: "f2", op: "fetchLater", args: { sourceId: "wx", kind: "movie", groupId: "1" } })
    eq(t, "fetchLater queued once", m.later.Count(), 1)
    eq(t, "fetchLater gets no answer", m.queue.Count(), 0)
    _brs_.mockFunction("http_get", function(url as string, opts = invalid as dynamic) as object
        m.fetched = url
        return { ok: true, status: 200, body: FormatJson([{ stream_id: 5, name: "TOP - The Batman (2022)", category_id: "1" }]), error: invalid }
    end function)
    catw_laterStep()
    ok(t, "category fetched", Instr(1, m.fetched, "action=get_vod_streams&category_id=1") > 0)
    eq(t, "title now in the index", srch_itemsByRef("wx", "movie", ["5"]).data.Count(), 1)
end sub

' The account's real categories and relay answers (tests/fixtures/xtream/netflix: names, ids and
' categories only): every Netflix title the relay finds reaches Search, filed under its Netflix
' category, and the Netflix categories are listed for browsing.
sub relayNetflix(t as object)
    _brs_.mockFunction("http_get", function(url as string, opts = invalid as dynamic) as object
        file = ""
        if Instr(1, url, "action=get_vod_categories") > 0 then file = "movie-categories.json"
        if Instr(1, url, "action=get_series_categories") > 0 then file = "series-categories.json"
        if file = "" then return { ok: false, status: 404, body: "", error: { code: "notFound", message: "" } }
        return { ok: true, status: 200, body: ReadAsciiFile("pkg:/tests/fixtures/xtream/netflix/" + file), error: invalid }
    end function)
    cache_clearSource("wx")
    w = cache_beginSync("wx")
    cache_putGroups(w, "live", [mdl_group("3", "UK | News", -1, "live")])
    cfg = xt_config(st_source("wx"))
    for each kind in ["movie", "series"]
        ok(t, kind + " categories synced", xt_syncLazyKind(cfg, w, "wx", kind, invalid).ok)
    end for
    cache_commit(w, { live: -1, movie: -1, series: -1 }, { lazy: true })
    st_setSetting("groupLanguage", "en")

    for each kind in ["movie", "series"]
        names = {}
        for each g in catw_shownGroups(cache_groups("wx", kind))
            names[g.name] = true
        end for
        ok(t, kind + ": NETFLIX KIDS listed", names.DoesExist("NETFLIX KIDS"))
        ok(t, kind + ": NETFLIX ASIA listed", names.DoesExist("NETFLIX ASIA"))
    end for

    m.relayReply = { ok: true, status: 200, data: ParseJson(ReadAsciiFile("pkg:/tests/fixtures/xtream/netflix/relay-stranger-things.json")) }
    res = catw_handle({ reqId: "nf1", op: "search", args: { query: "stranger things", limit: 30 } })
    ok(t, "netflix search ok", res.ok)
    found = {}
    for each r in res.data
        found[r.kind + "|" + r.name] = r.group
    end for
    eq(t, "NF series found", found["series|NF - Stranger Things (2016) (US)"], "NETFLIX  SERIES")
    ok(t, "4K NF series found", Instr(1, u_str(found["series|4K-NF - Stranger Things (2016) (US)"]), "NETFLIX SERIES") = 1)
    eq(t, "NF kids series found", found["series|NF - Stranger Things: Tales from '85 (2026) (US)"], "NETFLIX KIDS")
    eq(t, "NF movie found", found["movie|NF - One Last Adventure: The Making of Stranger Things 5 (2026)"], "NETFLIX DOCU-MOVIES")

    m.relayReply = { ok: true, status: 200, data: ParseJson(ReadAsciiFile("pkg:/tests/fixtures/xtream/netflix/relay-squid-game.json")) }
    res = catw_handle({ reqId: "nf2", op: "search", args: { query: "squid game", limit: 30 } })
    nf = 0
    for each r in res.data
        if Left(r.name, 5) = "NF - " or Left(r.name, 8) = "4K-NF - " then nf = nf + 1
    end for
    eq(t, "every NF squid game row shown", nf, 4)
end sub
