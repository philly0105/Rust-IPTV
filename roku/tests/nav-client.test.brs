' @libs: Util.brs Strings.brs Nav.brs CatalogClient.brs EpgClient.brs
' Tests for lib/Nav.brs, lib/CatalogClient.brs and lib/EpgClient.brs.

sub Main()
    t = newTest()
    eq(t, "quick guide reselects stable destination", nav_homeQuickIndex("guide"), 1)
    eq(t, "quick library reselects stable destination", nav_homeQuickIndex("library"), 5)
    eq(t, "nonshortcut destination does not change Home focus", nav_homeQuickIndex("settings"), -1)

    ' --- rail ---
    items = nav_railItems()
    eq(t, "nine rail items", items.Count(), 9)
    ids = []
    for each item in items
        ids.Push(item.id)
        ok(t, "label " + item.id, item.label <> "" and Left(item.label, 4) <> "nav.")
        ok(t, "screen " + item.id, item.screen <> "")
    end for
    eq(t, "rail order", u_join(ids, ","), "home,live,guide,movies,series,search,library,sources,settings")
    eq(t, "movies kind", nav_railItem("movies").params.kind, "movie")
    eq(t, "series kind", nav_railItem("series").params.kind, "series")
    isInvalid(t, "unknown rail item", nav_railItem("nope"))
    eq(t, "start id", nav_startId("guide"), "guide")
    eq(t, "start id unknown", nav_startId("bogus"), "home")
    eq(t, "start id invalid", nav_startId(invalid), "home")

    ' --- back ---
    eq(t, "back pops pushed", nav_backAction(2, "live"), "pop")
    eq(t, "back goes home", nav_backAction(1, "live"), "home")
    eq(t, "back exits on home", nav_backAction(1, "home"), "exit")
    eq(t, "back exits on welcome", nav_backAction(1, "welcome"), "exit")

    ' --- stack ---
    stack = [{ name: "HomeScreen" }, { name: "MovieDetailScreen" }]
    eq(t, "stack top", nav_stackTop(stack).name, "MovieDetailScreen")
    eq(t, "stack below", nav_stackBelow(stack).name, "HomeScreen")
    isInvalid(t, "stack below root", nav_stackBelow([{ name: "HomeScreen" }]))
    isInvalid(t, "empty top", nav_stackTop([]))
    eq(t, "hint", nav_hint("OK", "Play").label, "Play")

    ' --- catalog client ---
    worker = CreateObject("roSGNode", "Node")
    worker.id = "catalog"
    worker.addFields({ request: {}, response: {} })
    observer = { calls: [], callFunc: fakeCallFunc }

    reqId = cat_sendTo(worker, "groups", { sourceId: "s1", kind: "live" }, observer, "onGroups")
    ok(t, "req id", reqId <> "")
    eq(t, "request sent op", worker.request.op, "groups")
    eq(t, "request sent id", worker.request.reqId, reqId)
    eq(t, "request args", worker.request.args.kind, "live")
    ok(t, "pending", cat_isPending(reqId))
    reqId2 = cat_sendTo(worker, "items", {}, observer, "onItems")
    ok(t, "ids differ", reqId <> reqId2)

    ' The answer to the second request arrives first: each reaches its own callback.
    cat_onResponse(fakeEvent({ reqId: reqId2, ok: true, op: "items", data: [1] }))
    cat_onResponse(fakeEvent({ reqId: reqId, ok: true, op: "groups", data: [] }))
    eq(t, "two callbacks", observer.calls.Count(), 2)
    eq(t, "first routed", observer.calls[0].name, "onItems")
    eq(t, "second routed", observer.calls[1].name, "onGroups")
    eq(t, "res passed", observer.calls[1].res.op, "groups")
    ok(t, "not pending after", not cat_isPending(reqId))

    ' Duplicate and unknown answers are ignored.
    cat_onResponse(fakeEvent({ reqId: reqId, ok: true }))
    cat_onResponse(fakeEvent({ reqId: "stranger", ok: true }))
    eq(t, "ignored", observer.calls.Count(), 2)

    ' Cancel drops the callback and tells the worker.
    reqId3 = cat_sendTo(worker, "search", { query: "x" }, observer, "onSearch")
    cat_cancel(reqId3)
    eq(t, "cancel sent", worker.request.op, "cancel")
    eq(t, "cancel id", worker.request.reqId, reqId3)
    cat_onResponse(fakeEvent({ reqId: reqId3, ok: true }))
    eq(t, "cancelled not called", observer.calls.Count(), 2)

    ' No worker: the callback hears an error right away.
    cat_sendTo(invalid, "groups", {}, observer, "onGroups")
    eq(t, "no worker answered", observer.calls.Count(), 3)
    eq(t, "no worker error", observer.calls[2].res.ok, false)

    ' EpgClient goes through m.global.epg.
    g = CreateObject("roSGNode", "Node")
    epgWorker = CreateObject("roSGNode", "Node")
    epgWorker.id = "epg"
    epgWorker.addFields({ request: {}, response: {} })
    g.addFields({ epg: epgWorker, catalog: worker })
    m.global = g
    epg_send("nowNext", { sourceId: "s1", channels: [] }, observer, "onNowNext")
    eq(t, "epg request", epgWorker.request.op, "nowNext")
    cat_send("account", { sourceId: "s1" }, observer, "onAccount")
    eq(t, "cat_send uses global", worker.request.op, "account")
    m.global = invalid

    finish(t)
end sub

function fakeCallFunc(name as string, res as object) as dynamic
    m.calls.Push({ name: name, res: res })
    return invalid
end function

function fakeEvent(data as object) as object
    return { data: data, getData: fakeGetData }
end function

function fakeGetData() as object
    return m.data
end function
