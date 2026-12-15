' @libs: Util.brs Model.brs Strings.brs Cache.brs Store.brs Parental.brs Demo.brs VodText.brs VodLogic.brs ../tasks/VodTask.brs
' Tests for tasks/VodTask.brs: open, page and reset against the demo catalog in the cache.

sub Main()
    t = newTest()
    m.stFakeRegistry = {}
    demo = mdl_demoSource()
    synced = demo_sync(demo, invalid)
    ok(t, "demo synced", synced.ok)
    groups = [{ index: 0, name: "Open movies" }, { index: 1, name: "Shorts" }]
    base = { sourceId: "demo", kind: "movie", groups: groups, sort: "name", hideWatched: false, decade: 0, watched: {}, progress: {}, order: [], pageSize: 5 }

    res = vodw_handle({ reqId: "v1", op: "open", args: u_merge(base, { category: "all" }) })
    ok(t, "open ok", res.ok)
    eq(t, "open reqId", res.reqId, "v1")
    eq(t, "view id", res.data.viewId, "v1")
    eq(t, "count", res.data.count, 7)
    eq(t, "first page size", res.data.page.Count(), 5)
    e = res.data.page[0]
    eq(t, "entry title", e.title, "Big Buck Bunny")
    eq(t, "entry ref", e.ref, "demo|movie|d-m-1")
    eq(t, "entry group", e.groupName, "Open movies")
    eq(t, "entry meta", e.meta, "2008 · 6.5/10")
    eq(t, "entry poster", e.poster, demo_gtv("images/BigBuckBunny.jpg"))
    eq(t, "entry progress", e.progress, 0)
    ok(t, "entry progress is a float", type(e.progress) = "Float" or type(e.progress) = "roFloat")
    ok(t, "entry not watched", e.watched = false)
    eq(t, "entry item id", e.item.id, "d-m-1")
    ok(t, "item has no group key", not e.item.DoesExist("vodgroup"))
    eq(t, "decades", res.data.decades.Count(), 2)
    firstAll = m.all

    res = vodw_handle({ reqId: "v2", op: "page", args: { viewId: "v1", offset: 5, count: 5 } })
    ok(t, "page ok", res.ok)
    eq(t, "page offset", res.data.offset, 5)
    eq(t, "page rest", res.data.page.Count(), 2)
    eq(t, "page item", res.data.page[1].title, "Tears of Steel")
    res = vodw_handle({ reqId: "v3", op: "page", args: { viewId: "old", offset: 0, count: 5 } })
    eq(t, "stale page", res.error.code, "stale")

    marks = { watched: { "demo|movie|d-m-3": true }, progress: { "demo|movie|d-m-2": 0.25 } }
    res = vodw_handle({ reqId: "v4", op: "open", args: u_merge(base, { category: "all", sort: "added", watched: marks.watched, progress: marks.progress, pageSize: 50 }) })
    ok(t, "catalog kept between opens", m.all.key = firstAll.key)
    byTitle = {}
    for each e in res.data.page
        byTitle[e.title] = e
    end for
    ok(t, "watched mark", byTitle["Sintel"].watched)
    eq(t, "progress mark", byTitle["Elephants Dream"].progress, 0.25)
    res = vodw_handle({ reqId: "v5", op: "open", args: u_merge(base, { category: "all", hideWatched: true, watched: marks.watched }) })
    eq(t, "hide watched", res.data.count, 6)

    res = vodw_handle({ reqId: "v6", op: "open", args: u_merge(base, { category: "g1", groupIndex: 1, groupName: "Shorts" }) })
    eq(t, "group count", res.data.count, 3)
    eq(t, "group entry group", res.data.page[0].groupName, "Shorts")
    res = vodw_handle({ reqId: "v7", op: "open", args: u_merge(base, { category: "g7", groupIndex: 7, groupName: "Gone" }) })
    eq(t, "missing group", res.error.code, "notFound")

    res = vodw_handle({ reqId: "v8", op: "open", args: u_merge(base, { category: "mylist", order: ["demo|movie|d-m-6", "demo|movie|d-m-1"] }) })
    eq(t, "my list count", res.data.count, 2)
    eq(t, "my list a-z", res.data.page[0].title, "Big Buck Bunny")

    res = vodw_handle({ reqId: "v9", op: "open", args: u_merge(base, { category: "all", groups: [{ index: 1, name: "Shorts" }] }) })
    eq(t, "visible groups only", res.data.count, 3)

    res = vodw_handle({ reqId: "v10", op: "open", args: u_merge(base, { category: "all", sourceId: "nope" }) })
    eq(t, "no catalog", res.error.code, "notFound")

    res = vodw_handle({ reqId: "v11", op: "reset", args: {} })
    ok(t, "reset ok", res.ok)
    isInvalid(t, "reset forgets", m.all)
    res = vodw_handle({ reqId: "v12", op: "page", args: { viewId: "v9", offset: 0, count: 5 } })
    eq(t, "page after reset", res.error.code, "stale")
    res = vodw_handle({ reqId: "v13", op: "bogus", args: {} })
    eq(t, "unknown op", res.error.code, "unsupported")

    ' A saved list can open before All, including on a source fetched a group at a time.
    saved = u_merge(base, { category: "continue", order: ["demo|movie|d-m-6", "demo|movie|d-m-1"] })
    loaded = vodw_items(saved)
    eq(t, "only saved titles retained", loaded.items.Count(), 2)
    isInvalid(t, "continue skips full catalog cache", m.all)
    saved.groups = [{ index: 1, name: "Shorts" }]
    eq(t, "hidden groups excluded from saved titles", vodw_items(saved).items.Count(), 1)
    saved.order = []
    eq(t, "empty list loads no titles", vodw_items(saved).items.Count(), 0)

    cache_clearSource("demo")
    st_saveSource({ id: "panel", type: "xtream" })
    st_setPosition("panel|movie|42", "Saved film", 30, 180)
    cache_writeText("panel", "meta.json", FormatJson({ lazy: true }))
    args = u_merge(base, { sourceId: "panel", groups: [], category: "continue", order: ["panel|movie|42"] })
    res = vodw_handle({ reqId: "resume", op: "open", args: args })
    eq(t, "resume grid survives eviction", res.data.count, 1)
    eq(t, "saved title", res.data.page[0].title, "Saved film")
    finish(t)
end sub
