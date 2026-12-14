' The provider worker (design.md, Catalog worker contract). One long-lived task, started by
' MainScene and stored at m.global.catalog. Requests arrive on `request` as { reqId, op, args }
' (cat_send in lib/CatalogClient.brs) and run one at a time in arrival order: that is the
' provider connection budget. Each answer goes to `response` as
' { reqId, ok, op, data, error: { code, message } }.
'
' While a sync runs, the provider calls progress.report(stage, done, total); inside that call the
' worker updates m.global.syncProgress and answers queued requests that need no network (cached
' groups, items, info, search, and stream URLs of sources that build them locally), so browsing
' never waits for a sync.
'
' Ops: sync, groups, items, itemsByRef, liveList, movieInfo, seriesInfo, streamUrl, account,
' search, shortEpg, forget, cancel.
'
' liveList is Live TV's channel list, kept here so the render thread gets it a page at a time (a
' group can hold tens of thousands of channels):
'   open  { sourceId, open: true, groupIndex, groupName, quality, from, count, findId? }, or for
'         Favorites / Recently watched groupIndex -1 and refs [{ id, g? }] (newest first)
'   page  { sourceId, key, from, count }       drop { sourceId, key, drop: channelId }
'   -> { key, total, from, items: [channel], at (findId's index, -1) }; error "stale" when the
'   key is not the kept list's. Parental Hide and the quality filter apply here; Favorites and
'   Recently watched channels carry groupIndex and groupName.
' Never prints URLs, credentials or MACs; logs op names and counts only.

sub init()
    m.top.functionName = "catw_run"
end sub

sub catw_run()
    m.port = CreateObject("roMessagePort")
    m.top.observeField("request", m.port)
    m.queue = []
    m.syncing = ""
    m.progressClock = CreateObject("roTimespan")
    while true
        if m.queue.Count() = 0 then catw_take(wait(0, m.port))
        catw_drain()
        if m.queue.Count() > 0 then
            req = m.queue.Shift()
            st_pin()
            catw_respond(req, catw_handle(req))
        end if
    end while
end sub

' Moves every waiting message into the queue.
sub catw_drain()
    if m.port = invalid then return
    msg = m.port.GetMessage()
    while msg <> invalid
        catw_take(msg)
        msg = m.port.GetMessage()
    end while
end sub

sub catw_take(msg as dynamic)
    catw_takeIn(m, msg)
end sub

sub catw_respond(req as object, res as object)
    u_deliver(m.top, req, res)
end sub

' Runs one request and returns its response. Errors inside a provider become an error response
' instead of killing the worker.
function catw_handle(req as object) as object
    op = u_str(req.op)
    res = { reqId: u_str(req.reqId), op: op, ok: false, data: invalid, error: invalid }
    out = invalid
    try
        out = catw_dispatch(op, u_aa(req.args))
    catch e
        print "CatalogTask: "; op; " failed (error "; e.number; ")"
        out = { ok: false, error: { code: "unknown", message: "worker error" } }
    end try
    if type(out) <> "roAssociativeArray" then out = { ok: false, error: { code: "unknown", message: "no answer" } }
    res.ok = (out.ok = true)
    res.data = out.data
    res.error = out.error
    if not res.ok and type(res.error) <> "roAssociativeArray" then res.error = { code: "unknown", message: "" }
    return res
end function

function catw_dispatch(op as string, args as object) as object
    if op = "search" then
        limit = u_num(args.limit)
        if limit <= 0 then limit = 50
        return srch_search(u_str(args.query), st_sources(), limit, catw_searchKeep)
    end if
    if op = "forget" then return catw_forget(u_text(args.sourceId))

    source = st_source(u_text(args.sourceId))
    if source = invalid then return catw_error("notFound", "unknown source")

    if op = "sync" then return catw_sync(source, u_bool(args.force))
    if op = "groups" then return catw_groups(source, u_str(args.kind))
    if op = "items" then return catw_items(source, u_str(args.kind), u_num(args.groupIndex))
    if op = "itemsByRef" then return srch_itemsByRef(source.id, u_str(args.kind), u_arr(args.ids))
    if op = "liveList" then return catw_liveList(source, args)
    if op = "movieInfo" then return catw_info(source, "movie", u_text(args.id))
    if op = "seriesInfo" then return catw_info(source, "series", u_text(args.id))
    if op = "streamUrl" then return catw_provider(source, "streamUrl", args)
    if op = "account" then return catw_provider(source, "account", args)
    if op = "shortEpg" then return catw_provider(source, "shortEpg", args)
    return catw_error("unsupported", "unknown op")
end function

function catw_error(code as string, message as string) as object
    return { ok: false, error: { code: code, message: message } }
end function

' Search leaves out what parental controls hide (Parental.brs reads the session unlock from
' m.global, so the worker decides as the screens do).
function catw_searchKeep(ref as string, groupName as string) as boolean
    return not par_isHidden(ref, groupName)
end function

' Removes a deleted source's cached files (catalog, info, guide, provider files) off the render
' thread. The source is already gone from the Store, so this needs no source.
function catw_forget(sourceId as string) as object
    if sourceId = "" or st_source(sourceId) <> invalid then return catw_error("notFound", "not a deleted source")
    srch_forget(sourceId)
    cache_clearSource(sourceId)
    print "CatalogTask: forgot a deleted source's cache"
    return { ok: true, data: {} }
end function

' ---- ops ---------------------------------------------------------------------------------------

' Syncs unless the cached catalog is fresh and force is off. -> { counts }
function catw_sync(source as object, force as boolean) as object
    if not force and cache_hasCatalog(source.id) and not mdl_isStale(source, u_nowSec(), mdl_syncMaxAge()) then
        meta = cache_meta(source.id)
        return { ok: true, data: { counts: meta.counts } }
    end if
    m.syncing = source.id
    catw_setProgress(source.id, "connect", 0, 0, true, true)
    progress = { sourceId: source.id, report: catw_progressReport, committed: catw_progressCommitted }
    out = catw_provider(source, "sync", progress)
    if out.ok = true then
        catw_setProgress(source.id, "index", 0, 0, true, true)
        srch_writeIndex(source)
        counts = u_aa(u_aa(out.data).counts)
        st_updateSource(source.id, { lastSync: u_nowSec(), counts: counts })
        print "CatalogTask: synced "; source.type; " live="; u_num(counts.live); " movie="; u_num(counts.movie); " series="; u_num(counts.series)
        catw_setProgress(source.id, "done", 1, 1, false, true)
    else
        print "CatalogTask: sync failed ("; u_str(u_aa(out.error).code); ")"
        catw_setProgress(source.id, "error", 0, 0, false, true)
    end if
    m.syncing = ""
    return out
end function

' Answers from cache; syncs first when the source has no catalog yet. -> [Group]
function catw_groups(source as object, kind as string) as object
    groups = cache_groups(source.id, kind)
    if groups = invalid then
        if not cache_hasCatalog(source.id) then
            synced = catw_sync(source, false)
            if synced.ok <> true then return synced
        end if
        groups = cache_groups(source.id, kind)
        if groups = invalid then groups = []
    end if
    return { ok: true, data: groups }
end function

' -> [item] of the group at groupIndex
function catw_items(source as object, kind as string, groupIndex as integer) as object
    items = cache_items(source.id, kind, groupIndex)
    if items = invalid then
        if not cache_hasCatalog(source.id) then
            synced = catw_sync(source, false)
            if synced.ok <> true then return synced
            items = cache_items(source.id, kind, groupIndex)
        end if
        if items = invalid then return catw_error("notFound", "no such group")
    end if
    return { ok: true, data: items }
end function

' Live TV's channel list (see the top of this file).
function catw_liveList(source as object, args as object) as object
    entry = m.liveList
    if u_bool(args.open) then
        if args.DoesExist("refs") then
            items = catw_resolveLiveRefs(source, u_arr(args.refs))
        else
            res = catw_items(source, "live", u_num(args.groupIndex))
            if res.ok <> true then return res
            items = par_filterItems(u_arr(res.data), source.id, "live", u_str(args.groupName))
        end if
        items = live_filterQuality(items, args.quality)
        entry = { key: u_uid("ll"), sourceId: source.id, items: items }
        m.liveList = entry
    else if type(entry) <> "roAssociativeArray" or entry.key <> u_str(args.key) or entry.sourceId <> source.id then
        return catw_error("stale", "the list changed")
    end if
    items = entry.items
    drop = u_text(args.drop)
    if drop <> "" then
        kept = []
        for each item in items
            if u_text(item.id) <> drop then kept.Push(item)
        end for
        entry.items = kept
        return { ok: true, data: { key: entry.key, total: kept.Count(), from: 0, items: [], at: -1 } }
    end if
    total = items.Count()
    from = u_clamp(u_num(args.from), 0, total)
    count = u_clamp(u_num(args.count), 1, 1000)
    last = from + count - 1
    if last >= total then last = total - 1
    page = []
    for i = from to last
        page.Push(items[i])
    end for
    at = -1
    findId = u_text(args.findId)
    if findId <> "" then
        for i = 0 to total - 1
            if u_text(items[i].id) = findId then
                at = i
                exit for
            end if
        end for
    end if
    return { ok: true, data: { key: entry.key, total: total, from: from, items: page, at: at } }
end function

' Favorites / Recently watched: the channels of saved refs ({ id, g }), in their order, from the
' group files their hints name, then the search index for the rest. Each keeps its groupIndex and
' groupName; channels parental Hide or the user hid (or whose group is hidden) are left out.
function catw_resolveLiveRefs(source as object, refs as object) as object
    ids = []
    for each r in refs
        id = u_text(u_aa(r).id)
        if id <> "" then ids.Push(id)
    end for
    if ids.Count() = 0 then return []
    groups = cache_groups(source.id, "live")
    if groups = invalid then
        if not cache_hasCatalog(source.id) then catw_sync(source, false)
        groups = cache_groups(source.id, "live")
        if groups = invalid then groups = []
    end if
    hints = []
    for each r in refs
        g = u_aa(r).Lookup("g")
        if g <> invalid then hints.Push({ g: g })
    end for
    wanted = live_idSet(ids)
    found = {}
    for each gi in live_groupHints(hints, groups.Count())
        if found.Count() >= wanted.Count() then exit for
        items = cache_items(source.id, "live", gi)
        if items <> invalid then live_collect(items, wanted, found, gi)
    end for
    if found.Count() < wanted.Count() then
        missing = []
        for each id in ids
            if not found.DoesExist(id) then missing.Push(id)
        end for
        for each hit in u_arr(srch_itemsByRef(source.id, "live", missing).data)
            live_collect([u_aa(hit.item)], wanted, found, u_num(hit.groupIndex))
        end for
    end if
    out = []
    for each item in live_orderByEntries(ids, found)
        gi = u_num(item.groupIndex)
        name = ""
        if gi >= 0 and gi < groups.Count() then name = u_text(groups[gi].name)
        item.groupName = name
        if not par_isHidden(mdl_ref(source.id, "live", u_text(item.id)), name) then out.Push(item)
    end for
    return out
end function

' MovieInfo / SeriesInfo from the info cache, else from the provider (then cached). M3U series
' info is built from the source's own files on every call: a cached copy would hide the episodes
' a later sync adds.
function catw_info(source as object, kind as string, id as string) as object
    if not catw_cachesInfo(source, kind) then return catw_provider(source, "seriesInfo", id)
    cached = cache_readInfo(source.id, kind, id)
    if cached <> invalid then return { ok: true, data: cached }
    if kind = "movie" then
        out = catw_provider(source, "movieInfo", id)
    else
        out = catw_provider(source, "seriesInfo", id)
    end if
    if out.ok = true and type(out.data) = "roAssociativeArray" then cache_writeInfo(source.id, kind, id, out.data)
    return out
end function

function catw_cachesInfo(source as object, kind as string) as boolean
    return not (kind = "series" and source.type = "m3u")
end function

' Calls a provider function by source.type. `arg` is what the function takes after `source`:
' progress (sync), id (movieInfo, seriesInfo), args (streamUrl), channel (shortEpg), nothing
' (account).
function catw_provider(source as object, fn as string, arg as dynamic) as object
    t = source.type
    if fn = "sync" then
        if t = "xtream" then return xt_sync(source, arg)
        if t = "stalker" then return stk_sync(source, arg)
        if t = "m3u" then return m3u_sync(source, arg)
        if t = "demo" then return demo_sync(source, arg)
    else if fn = "movieInfo" then
        if t = "xtream" then return xt_movieInfo(source, arg)
        if t = "stalker" then return stk_movieInfo(source, arg)
        if t = "m3u" then return m3u_movieInfo(source, arg)
        if t = "demo" then return demo_movieInfo(source, arg)
    else if fn = "seriesInfo" then
        if t = "xtream" then return xt_seriesInfo(source, arg)
        if t = "stalker" then return stk_seriesInfo(source, arg)
        if t = "m3u" then return m3u_seriesInfo(source, arg)
        if t = "demo" then return demo_seriesInfo(source, arg)
    else if fn = "streamUrl" then
        if t = "xtream" then return xt_streamUrl(source, arg)
        if t = "stalker" then return stk_streamUrl(source, arg)
        if t = "m3u" then return m3u_streamUrl(source, arg)
        if t = "demo" then return demo_streamUrl(source, arg)
    else if fn = "account" then
        if t = "xtream" then return xt_account(source)
        if t = "stalker" then return stk_account(source)
        if t = "m3u" then return m3u_account(source)
        if t = "demo" then return demo_account(source)
    else if fn = "shortEpg" then
        ' The guide caches what this returns for hours and offers catch-up from it, so Xtream and
        ' Stalker answer with the channel's full listing (get_simple_data_table), past included.
        channel = u_aa(u_aa(arg).channel)
        if t = "xtream" then return xt_guideListing(source, channel)
        if t = "stalker" then return stk_guideListing(source, channel)
        if t = "m3u" then return m3u_shortEpg(source, channel)
        if t = "demo" then return demo_shortEpg(source, channel)
    end if
    return catw_error("unsupported", "unknown source type")
end function

' ---- progress ----------------------------------------------------------------------------------

' progress.report(stage, done, total), called by providers during a sync. `m` is the progress
' object here; the worker's own state is GetGlobalAA().
sub catw_progressReport(stage as string, done as integer, total as integer)
    sourceId = m.sourceId
    w = GetGlobalAA()
    catw_setProgressIn(w, sourceId, stage, done, total, true, false)
    catw_serviceCachedIn(w)
end sub

' progress.committed(): a provider committed part of a sync (Stalker's channels go in before its
' movies and series). The search index is rebuilt at once, so the source stays searchable.
sub catw_progressCommitted()
    source = st_source(m.sourceId)
    if source <> invalid then srch_writeIndex(source)
end sub

sub catw_setProgress(sourceId as string, stage as string, done as integer, total as integer, active as boolean, always as boolean)
    catw_setProgressIn(m, sourceId, stage, done, total, active, always)
end sub

' Publishes m.global.syncProgress = { sourceId, stage, done, total, active }, at most every
' 250 ms unless the stage changes or `always`.
sub catw_setProgressIn(w as object, sourceId as string, stage as string, done as integer, total as integer, active as boolean, always as boolean)
    if w.global = invalid then return
    if not always and w.progressClock <> invalid and stage = u_str(w.lastStage) then
        if w.progressClock.TotalMilliseconds() < 250 then return
    end if
    if w.progressClock <> invalid then w.progressClock.Mark()
    w.lastStage = stage
    w.global.syncProgress = { sourceId: sourceId, stage: stage, done: done, total: total, active: active }
end sub

' Answers queued requests that need no network while a sync runs.
sub catw_serviceCachedIn(w as object)
    if w.port = invalid then return
    msg = w.port.GetMessage()
    while msg <> invalid
        catw_takeIn(w, msg)
        msg = w.port.GetMessage()
    end while
    kept = []
    for each req in w.queue
        res = catw_tryCached(req)
        if res = invalid then
            kept.Push(req)
        else
            u_deliver(w.top, req, res)
        end if
    end for
    w.queue = kept
end sub

sub catw_takeIn(w as object, msg as dynamic)
    if type(msg) <> "roSGNodeEvent" then return
    catw_enqueue(w, msg.getData())
end sub

' Queues a request, or for op "cancel" drops the queued request with that reqId.
sub catw_enqueue(w as object, req as dynamic)
    if type(req) <> "roAssociativeArray" then return
    if u_str(req.op) = "cancel" then
        kept = []
        for each q in w.queue
            if q.reqId <> req.reqId then kept.Push(q)
        end for
        w.queue = kept
        return
    end if
    w.queue.Push(req)
end sub

' The response to a request when it can be answered without the network, else invalid.
function catw_tryCached(req as object) as dynamic
    op = u_str(req.op)
    args = u_aa(req.args)
    out = invalid
    if op = "search" then
        out = catw_dispatch(op, args)
    else if op = "forget" then
        ' A source deleted while it syncs is forgotten after the sync, which still writes to it.
        if u_text(args.sourceId) = u_str(m.syncing) then return invalid
        out = catw_dispatch(op, args)
    else if op = "liveList" then
        ' Cached reads only: a source with no catalog yet waits for the sync.
        source = st_source(u_text(args.sourceId))
        if source = invalid or not cache_hasCatalog(source.id) then return invalid
        out = catw_dispatch(op, args)
    else if op = "groups" or op = "items" or op = "itemsByRef" or op = "movieInfo" or op = "seriesInfo" or op = "streamUrl" then
        source = st_source(u_text(args.sourceId))
        if source = invalid then return invalid
        if op = "groups" then
            groups = cache_groups(source.id, u_str(args.kind))
            if groups <> invalid then out = { ok: true, data: groups }
        else if op = "items" then
            items = cache_items(source.id, u_str(args.kind), u_num(args.groupIndex))
            if items <> invalid then out = { ok: true, data: items }
        else if op = "itemsByRef" then
            out = catw_dispatch(op, args)
        else if op = "streamUrl" then
            ' Xtream, M3U and demo URLs are built without a request; Stalker's create_link isn't.
            if source.type <> "stalker" then out = catw_provider(source, "streamUrl", args)
        else
            kind = "series"
            if op = "movieInfo" then kind = "movie"
            if not catw_cachesInfo(source, kind) then
                ' M3U series info comes from local files: no network either way.
                out = catw_provider(source, "seriesInfo", u_text(args.id))
            else
                info = cache_readInfo(source.id, kind, u_text(args.id))
                if info <> invalid then out = { ok: true, data: info }
            end if
        end if
    end if
    if out = invalid then return invalid
    return { reqId: u_str(req.reqId), op: op, ok: out.ok = true, data: out.data, error: out.error }
end function
