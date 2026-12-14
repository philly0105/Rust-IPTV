' @libs: Util.brs Model.brs Cache.brs Store.brs Http.brs Demo.brs Xtream.brs Stalker.brs M3u.brs Search.brs Parental.brs ../tasks/CatalogTask.brs
' Tests for tasks/CatalogTask.brs request handling, driven through the demo source.

sub Main()
    t = newTest()
    m.stFakeRegistry = {}
    m.queue = []
    st_saveSource(mdl_demoSource())

    res = catw_handle({ reqId: "r1", op: "groups", args: { sourceId: "demo", kind: "live" } })
    eq(t, "groups ok", res.ok, true)
    eq(t, "groups reqId", res.reqId, "r1")
    eq(t, "groups op", res.op, "groups")
    eq(t, "groups synced on first read", res.data.Count(), 3)
    eq(t, "group index", res.data[2].index, 2)
    eq(t, "group name", res.data[0].name, "News")
    src = st_source("demo")
    ok(t, "lastSync stored", src.lastSync > 0)
    eq(t, "counts stored", src.counts.live, 7)

    res = catw_handle({ reqId: "r2", op: "items", args: { sourceId: "demo", kind: "live", groupIndex: 1 } })
    eq(t, "items ok", res.ok, true)
    eq(t, "items count", res.data.Count(), 2)
    eq(t, "item quality", res.data[0].quality, "hd")
    res = catw_handle({ reqId: "r3", op: "items", args: { sourceId: "demo", kind: "live", groupIndex: 9 } })
    eq(t, "missing group", res.error.code, "notFound")

    res = catw_handle({ reqId: "r4", op: "groups", args: { sourceId: "demo", kind: "movie" } })
    eq(t, "movie groups", res.data.Count(), 2)
    res = catw_handle({ reqId: "r5", op: "groups", args: { sourceId: "demo", kind: "series" } })
    eq(t, "series groups", res.data.Count(), 1)

    res = catw_handle({ reqId: "r6", op: "movieInfo", args: { sourceId: "demo", id: "d-m-3" } })
    eq(t, "movie info", res.ok, true)
    ok(t, "movie plot", Instr(1, res.data.plot, "dragon") > 0)
    ok(t, "movie info cached", cache_readInfo("demo", "movie", "d-m-3") <> invalid)
    res = catw_handle({ reqId: "r7", op: "seriesInfo", args: { sourceId: "demo", id: "d-s-1" } })
    eq(t, "series seasons", res.data.seasons.Count(), 2)
    eq(t, "season 2 episodes", res.data.seasons[1].episodes.Count(), 2)
    res = catw_handle({ reqId: "r8", op: "seriesInfo", args: { sourceId: "demo", id: "nope" } })
    eq(t, "unknown series", res.error.code, "notFound")

    channel = cache_items("demo", "live", 0)[0]
    res = catw_handle({ reqId: "r9", op: "streamUrl", args: { sourceId: "demo", kind: "live", item: channel } })
    eq(t, "stream format", res.data.format, "hls")
    ok(t, "stream url", Left(res.data.url, 8) = "https://")
    res = catw_handle({ reqId: "r10", op: "account", args: { sourceId: "demo" } })
    eq(t, "account", res.data.maxConnections, 1)
    res = catw_handle({ reqId: "r11", op: "shortEpg", args: { sourceId: "demo", channel: channel } })
    eq(t, "short epg", res.data.Count(), 4)
    ok(t, "short epg now", res.data[0].start <= u_nowSec() and res.data[0].stop > u_nowSec())
    res = catw_handle({ reqId: "r12", op: "search", args: { query: "news", limit: 5 } })
    eq(t, "search answers", res.ok, true)

    ' itemsByRef finds items through search.txt, in the order asked, skipping unknown ids.
    ids = [cache_items("demo", "live", 1)[1].id, "nope", channel.id]
    res = catw_handle({ reqId: "r12b", op: "itemsByRef", args: { sourceId: "demo", kind: "live", ids: ids } })
    eq(t, "items by ref count", res.data.Count(), 2)
    eq(t, "items by ref order", res.data[0].item.id, ids[0])
    eq(t, "items by ref group", res.data[0].groupIndex, 1)
    ok(t, "items by ref answerable during a sync", catw_tryCached({ reqId: "q", op: "itemsByRef", args: { sourceId: "demo", kind: "live", ids: ids } }) <> invalid)

    ' Parental Hide leaves search results out before the limit.
    hits = catw_handle({ reqId: "r12c", op: "search", args: { query: "news", limit: 5 } }).data
    if hits.Count() > 0 then
        st_setHidden(hits[0].ref, "x", true)
        again = catw_handle({ reqId: "r12d", op: "search", args: { query: "news", limit: 5 } }).data
        ok(t, "hidden result left out", again.Count() = 0 or again[0].ref <> hits[0].ref)
        st_setHidden(hits[0].ref, "x", false)
    end if

    ' Fresh catalog: a non-forced sync answers from meta without syncing again.
    before = st_source("demo").lastSync
    res = catw_handle({ reqId: "r13", op: "sync", args: { sourceId: "demo" } })
    eq(t, "sync fresh counts", res.data.counts.movie, 7)
    eq(t, "sync fresh kept time", st_source("demo").lastSync, before)
    res = catw_handle({ reqId: "r14", op: "sync", args: { sourceId: "demo", force: true } })
    eq(t, "forced sync", res.ok, true)

    ' Errors.
    res = catw_handle({ reqId: "r15", op: "groups", args: { sourceId: "missing", kind: "live" } })
    eq(t, "unknown source", res.error.code, "notFound")
    res = catw_handle({ reqId: "r16", op: "dance", args: { sourceId: "demo" } })
    eq(t, "unknown op", res.error.code, "unsupported")
    st_saveSource({ id: "x1", type: "xtream", name: "X", lastSync: 0 })
    res = catw_handle({ reqId: "r17", op: "groups", args: { sourceId: "x1", kind: "live" } })
    eq(t, "provider error passes through", res.ok, false)
    eq(t, "provider code (xtream source without a server)", res.error.code, "format")

    ' forget clears a deleted source's cache, and only a deleted one's.
    res = catw_handle({ reqId: "r18", op: "forget", args: { sourceId: "demo" } })
    eq(t, "forget refuses a saved source", res.ok, false)
    cache_writeText("gone", "search.txt", "x")
    res = catw_handle({ reqId: "r19", op: "forget", args: { sourceId: "gone" } })
    eq(t, "forget ok", res.ok, true)
    eq(t, "forget cleared", cache_readText("gone", "search.txt"), "")

    ' Cancel removes a queued request; cached answers skip the queue.
    m.queue = [{ reqId: "a", op: "groups", args: { sourceId: "demo", kind: "live" } }, { reqId: "b", op: "account", args: { sourceId: "demo" } }]
    catw_enqueue(m, { reqId: "b", op: "cancel" })
    eq(t, "cancel removes", m.queue.Count(), 1)
    catw_enqueue(m, { reqId: "c", op: "account", args: { sourceId: "demo" } })
    eq(t, "take queues", m.queue.Count(), 2)
    ok(t, "cached groups answerable", catw_tryCached(m.queue[0]) <> invalid)
    isInvalid(t, "account needs network", catw_tryCached(m.queue[1]))
    cachedStream = catw_tryCached({ reqId: "d", op: "streamUrl", args: { sourceId: "demo", kind: "live", item: channel } })
    eq(t, "demo stream url mid-sync", cachedStream.ok, true)

    finish(t)
end sub
