' @libs: Util.brs Model.brs Cache.brs Store.brs Http.brs Demo.brs Xmltv.brs Epg.brs ../tasks/EpgTask.brs
' Tests for tasks/EpgTask.brs request handling, driven through the demo source: the ops, the queue
' and cancel, answering from cache while busy, and when an XMLTV ingest gets queued.

sub Main()
    t = newTest()
    m.stFakeRegistry = {}
    m.queue = []
    m.ingestFailedAt = {}
    m.current = ""
    m.currentCanceled = false
    st_saveSource(mdl_demoSource())
    cache_clearSource("demo")
    demo_sync(st_source("demo"), invalid)
    channels = cache_items("demo", "live", 0)
    now = u_nowSec()

    ' The demo guide comes from fixtures: four days for channels with an epgId, none without.
    res = epgw_handle({ reqId: "r1", op: "range", args: { sourceId: "demo", channels: channels, from: now - 3600, to: now + 3600 } })
    eq(t, "range ok", res.ok, true)
    eq(t, "range reqId", res.reqId, "r1")
    eq(t, "range op", res.op, "range")
    news = res.data.Lookup("d-l-1")
    ok(t, "demo listing", type(news) = "roArray" and news.Count() >= 4)
    eqJson(t, "channel without epgId has no guide", res.data.Lookup("d-l-3"), [])
    cached = epg_listing(st_source("demo"), channels[0], now, false, invalid)
    ok(t, "demo listing cached for the day", cached <> invalid and cached.data.Count() > 150)

    res = epgw_handle({ reqId: "r2", op: "nowNext", args: { sourceId: "demo", channels: [channels[0]] } })
    nn = res.data.Lookup("d-l-1")
    ok(t, "nowNext now", nn <> invalid and nn.now <> invalid and nn.now.start <= now and nn.now.stop > now)
    ok(t, "nowNext next", nn <> invalid and nn.next <> invalid and nn.next.start = nn.now.stop)

    res = epgw_handle({ reqId: "r3", op: "range", args: { sourceId: "nope", channels: channels, from: 0, to: 1 } })
    eq(t, "unknown source", res.error.code, "notFound")
    res = epgw_handle({ reqId: "r4", op: "fly", args: { sourceId: "demo" } })
    eq(t, "unknown op", res.error.code, "unsupported")
    res = epgw_handle({ reqId: "r5", op: "ingest", args: { sourceId: "demo", force: true } })
    eq(t, "demo has no xmltv to ingest", res.data.skipped, true)

    ' Queue and cancel.
    m.queue = []
    epgw_enqueue(m, { reqId: "a", op: "range", args: {} })
    epgw_enqueue(m, { reqId: "b", op: "range", args: {} })
    epgw_enqueue(m, { reqId: "a", op: "cancel", args: {} })
    eq(t, "cancel drops queued", m.queue.Count(), 1)
    eq(t, "cancel keeps others", m.queue[0].reqId, "b")
    m.current = "b"
    epgw_enqueue(m, { reqId: "b", op: "cancel", args: {} })
    eq(t, "cancel marks the running one", m.currentCanceled, true)
    r = epgw_fetchListing(st_source("demo"), channels[1])
    eq(t, "canceled request stops fetching", r.ok, false)
    m.current = ""
    m.currentCanceled = false

    ' Cached answers while busy: a fetch request waits when a channel is missing.
    cache_deleteTree(cache_epgDir("demo") + "/p-d-l-2.json")
    req = { reqId: "c1", op: "range", args: { sourceId: "demo", channels: [channels[0], channels[1]], from: now, to: now + 3600 } }
    isInvalid(t, "fetch request waits for a missing channel", epgw_tryCached(req))
    req.args.fetch = false
    res = epgw_tryCached(req)
    ok(t, "cached-only request answered", res <> invalid and res.ok)
    if res <> invalid then
        ok(t, "cached channel present", res.data.DoesExist("d-l-1"))
        ok(t, "missing channel left out", not res.data.DoesExist("d-l-2"))
    end if
    req = { reqId: "c2", op: "nowNext", args: { sourceId: "demo", channels: [channels[0]] } }
    res = epgw_tryCached(req)
    ok(t, "cached nowNext answered", res <> invalid and res.data.DoesExist("d-l-1"))
    isInvalid(t, "ingest never answered from cache", epgw_tryCached({ reqId: "c3", op: "ingest", args: { sourceId: "demo" } }))

    ' An M3U source with XMLTV and no guide yet queues one ingest, not two, and none right after a
    ' failure.
    m3u = mdl_newSource("m3u")
    m3u.id = "m3utest"
    m3u.epgUrl = "http://guide.example/x.xml"
    st_saveSource(m3u)
    m.queue = []
    epgw_maybeIngest(epgw_source("m3utest"))
    eq(t, "ingest queued", m.queue.Count(), 1)
    eq(t, "ingest internal", m.queue[0].reqId, "")
    epgw_maybeIngest(epgw_source("m3utest"))
    eq(t, "ingest queued once", m.queue.Count(), 1)
    m.queue = []
    m.ingestFailedAt["m3utest"] = u_nowSec()
    epgw_maybeIngest(epgw_source("m3utest"))
    eq(t, "no retry right after a failure", m.queue.Count(), 0)
    m.ingestFailedAt["m3utest"] = u_nowSec() - 3600
    epgw_maybeIngest(epgw_source("m3utest"))
    eq(t, "retry later", m.queue.Count(), 1)

    ' The Xtream xmltv.php switch comes from settings.
    x = mdl_newSource("xtream")
    x.id = "xt"
    x.server = "http://tv.example"
    x.username = "u"
    st_saveSource(x)
    eq(t, "xmltv off by default", epg_xmltvUrls(epgw_source("xt")).Count(), 0)
    st_setSetting("xtreamXmltv", true)
    eq(t, "xmltv on from settings", epg_xmltvUrls(epgw_source("xt")).Count(), 1)
    eq(t, "source copy not saved", st_source("xt").DoesExist("xtreamXmltv"), false)

    cache_clearSource("demo")
    finish(t)
end sub
