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

    finish(t)
end sub
