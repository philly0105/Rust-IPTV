' VodTask (owner: vod): builds the Movies / Series poster grid off the render thread. It reads the
' catalog files the Catalog worker wrote (Cache.brs, read only: no provider traffic happens here),
' applies parental filtering, the category, Hide watched, the decade filter and the sort
' (VodLogic.brs vod_buildView), keeps the result, and hands it to the screen a page at a time, so
' a 20,000-title "All" never builds 20,000 nodes at once. Prefix vodw_.
'
' VodBrowseScreen owns one as a child node and talks to it with cat_sendTo (CatalogClient.brs):
'   request  { reqId, op, args }        response { reqId, ok, op, data, error: { code, message } }
' Ops:
'   open   { sourceId, kind, category, groupIndex, groupName, groups: [{ index, name }], sort,
'            hideWatched, decade, watched (set of refs), progress ({ ref: 0..1 }), order (refs for
'            continue / mylist), pageSize }
'          -> { viewId, count, decades: [{ decade, count }], offset: 0, page: [entry] }
'   page   { viewId, offset, count } -> { viewId, offset, page: [entry] }   (error "stale" when
'          another open replaced the view)
'   reset  {}  forget the loaded catalog (after a sync)
'   cancel     drops a queued request (cat_cancel)
' entry: { title, poster, ref, groupName, meta, progress (float), watched, item }
' While an open reads many group files it sets loadProgress { done, total }.
'
' The task stops when its screen is gone: every 5 idle seconds it checks that it still hangs
' under the Scene.

sub init()
    m.top.functionName = "vodw_run"
end sub

sub vodw_run()
    m.port = CreateObject("roMessagePort")
    m.top.observeField("request", m.port)
    m.queue = []
    m.all = invalid
    m.view = invalid
    while true
        msg = wait(5000, m.port)
        if msg = invalid then
            if not vodw_attached() then exit while
        else
            vodw_take(msg)
            vodw_drain()
            while m.queue.Count() > 0
                req = m.queue.Shift()
                st_pin()
                u_deliver(m.top, req, vodw_handle(req))
                vodw_drain()
            end while
        end if
    end while
end sub

' true while the task still hangs under a Scene (its screen is on the stack).
function vodw_attached() as boolean
    n = m.top
    for i = 0 to 30
        p = n.getParent()
        if p = invalid then return n.isSubtype("Scene")
        n = p
    end for
    return true
end function

sub vodw_drain()
    msg = m.port.GetMessage()
    while msg <> invalid
        vodw_take(msg)
        msg = m.port.GetMessage()
    end while
end sub

sub vodw_take(msg as dynamic)
    if type(msg) <> "roSGNodeEvent" then return
    req = msg.getData()
    if type(req) <> "roAssociativeArray" then return
    if u_str(req.op) = "cancel" then
        kept = []
        for each q in m.queue
            if q.reqId <> req.reqId then kept.Push(q)
        end for
        m.queue = kept
        return
    end if
    m.queue.Push(req)
end sub

function vodw_handle(req as object) as object
    op = u_str(req.op)
    res = { reqId: u_str(req.reqId), op: op, ok: false, data: invalid, error: invalid }
    out = invalid
    try
        out = vodw_dispatch(res.reqId, op, u_aa(req.args))
    catch e
        print "VodTask: "; op; " failed (error "; e.number; ")"
        out = { ok: false, error: { code: "unknown", message: "worker error" } }
    end try
    res.ok = (out.ok = true)
    res.data = out.data
    res.error = out.error
    if not res.ok and type(res.error) <> "roAssociativeArray" then res.error = { code: "unknown", message: "" }
    return res
end function

function vodw_dispatch(reqId as string, op as string, args as object) as object
    if op = "open" then return vodw_open(reqId, args)
    if op = "page" then return vodw_pageOp(args)
    if op = "reset" then
        m.all = invalid
        m.view = invalid
        return { ok: true, data: {} }
    end if
    return { ok: false, error: { code: "unsupported", message: "unknown op" } }
end function

function vodw_open(reqId as string, args as object) as object
    loaded = vodw_items(args)
    if loaded.ok <> true then return loaded
    opts = {
        category: u_str(args.category),
        order: u_arr(args.order),
        sort: u_str(args.sort),
        hideWatched: u_bool(args.hideWatched),
        decade: u_num(args.decade),
        watched: u_aa(args.watched),
        sourceId: u_str(args.sourceId),
        kind: u_str(args.kind)
    }
    view = vod_buildView(loaded.items, opts)
    m.view = {
        viewId: reqId,
        items: view.items,
        watched: opts.watched,
        progress: u_aa(args.progress),
        sourceId: opts.sourceId,
        kind: opts.kind
    }
    size = u_num(args.pageSize)
    if size <= 0 then size = 50
    return { ok: true, data: { viewId: reqId, count: view.items.Count(), decades: view.decades, offset: 0, page: vodw_page(0, size) } }
end function

function vodw_pageOp(args as object) as object
    if m.view = invalid or m.view.viewId <> u_str(args.viewId) then return { ok: false, error: { code: "stale", message: "view replaced" } }
    offset = u_num(args.offset)
    return { ok: true, data: { viewId: m.view.viewId, offset: offset, page: vodw_page(offset, u_num(args.count)) } }
end function

' Entries offset .. offset + count - 1 of the current view.
function vodw_page(offset as integer, count as integer) as object
    out = []
    if m.view = invalid then return out
    items = m.view.items
    last = offset + count - 1
    if last > items.Count() - 1 then last = items.Count() - 1
    for i = offset to last
        out.Push(vodw_entry(items[i]))
    end for
    return out
end function

function vodw_entry(item as object) as object
    v = m.view
    ref = mdl_ref(v.sourceId, v.kind, u_text(item.id))
    progress = 0.0
    p = v.progress.Lookup(ref)
    if p <> invalid then progress = u_float(p)
    clean = u_copy(item)
    clean.Delete("vodgroup")
    return {
        title: u_text(item.name),
        poster: u_text(item.poster),
        ref: ref,
        groupName: u_str(item.vodgroup),
        meta: vod_metaLine(item, 0),
        progress: progress,
        watched: v.watched.DoesExist(ref),
        item: clean
    }
end function

' The items a category draws from: one group's, or every visible group's (special categories,
' kept between opens while the catalog and the visible groups stay the same). Hidden items are
' left out (par_filterItems); each item gets vodgroup, its group's name, for parental checks.
function vodw_items(args as object) as object
    sourceId = u_str(args.sourceId)
    kind = u_str(args.kind)
    category = u_str(args.category)
    if not vod_isSpecialCategory(category) then
        groupName = u_str(args.groupName)
        list = cache_items(sourceId, kind, u_num(args.groupIndex))
        if list = invalid then return vodw_missing()
        list = par_filterItems(list, sourceId, kind, groupName)
        for each item in list
            item.vodgroup = groupName
        end for
        return { ok: true, items: list }
    end if

    meta = cache_meta(sourceId)
    if meta = invalid then return vodw_missing()
    groups = u_arr(args.groups)
    key = sourceId + "|" + kind + "|" + u_text(meta.syncedAt) + "|" + vodw_groupsKey(groups)
    if m.all <> invalid and m.all.key = key then return { ok: true, items: m.all.items }
    m.all = invalid
    ' Continue watching and My List often need only a few titles. Stop reading
    ' groups once we find them and keep the full catalog cache for All and Recent.
    savedOnly = category = "continue" or category = "mylist"
    wanted = {}
    if savedOnly then
        for each ref in u_arr(args.order)
            p = mdl_parseRef(ref)
            if p <> invalid and p.sourceId = sourceId and p.kind = kind then wanted[p.id] = true
        end for
        if wanted.Count() = 0 then return { ok: true, items: [] }
    end if
    all = []
    seen = {}
    total = groups.Count()
    ' One directory listing says which group files exist: a source whose groups are fetched on
    ' demand has hundreds of groups and few files, and reading each missing one is slow.
    present = {}
    for each name in ListDir(cache_dir(sourceId))
        present[name] = true
    end for
    for i = 0 to total - 1
        g = groups[i]
        name = u_text(g.name)
        list = invalid
        if present.DoesExist(kind + "-g-" + u_num(g.index).ToStr() + ".json") then list = cache_items(sourceId, kind, u_num(g.index))
        if list <> invalid then
            for each item in par_filterItems(list, sourceId, kind, name)
                id = u_text(item.id)
                if not seen.DoesExist(id) and (not savedOnly or wanted.DoesExist(id)) then
                    seen[id] = true
                    item.vodgroup = name
                    all.Push(item)
                    if savedOnly and all.Count() = wanted.Count() then return { ok: true, items: all }
                end if
            end for
        end if
        if i mod 5 = 4 and m.top <> invalid then m.top.loadProgress = { done: i + 1, total: total }
    end for
    if category = "continue" and all.Count() < wanted.Count() and u_aa(st_source(sourceId)).type = "xtream" and par_canRestore(sourceId, kind) then
        for each entry in st_positionsNewestFirst()
            ref = entry.r
            if kind = "series" then ref = u_str(entry.s)
            p = mdl_parseRef(ref)
            if p <> invalid and p.sourceId = sourceId and p.kind = kind and wanted.DoesExist(p.id) and not seen.DoesExist(p.id) then
                if not par_isHidden(ref, "") then
                    all.Push(cache_resumeItem(p.id, entry, cache_readInfo(sourceId, kind, p.id)))
                    seen[p.id] = true
                end if
            end if
        end for
    end if
    if not savedOnly then m.all = { key: key, items: all }
    return { ok: true, items: all }
end function

function vodw_groupsKey(groups as object) as string
    parts = []
    for each g in groups
        parts.Push(u_text(g.index))
    end for
    return u_join(parts, ",")
end function

' The catalog files are gone (the cache can vanish): the screen asks the Catalog worker again,
' which syncs.
function vodw_missing() as object
    return { ok: false, error: { code: "notFound", message: "catalog not cached" } }
end function
