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
' search, shortEpg, forget, cancel, fetchLater, and relayStream, relayLive, relayStop, relayPing (the
' VOD relay, see catw_relay). fetchLater { sourceId, kind, groupId } gets no answer: the worker
' fetches that on-demand category once it has been idle a few seconds (catw_laterStep).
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
    m.later = []
    m.syncing = ""
    m.progressClock = CreateObject("roTimespan")
    m.bg = invalid
    m.lastReq = CreateObject("roTimespan")
    m.httpIdle = catw_httpIdle
    st_pin()
    catw_bgPlan("")
    catw_relayWarm()
    while true
        if m.queue.Count() = 0 then
            if m.bg <> invalid or m.later.Count() > 0 then
                ' Foreground requests always go first, one category per idle tick.
                msg = wait(1000, m.port)
                if msg <> invalid then catw_take(msg)
            else
                catw_take(wait(0, m.port))
            end if
        end if
        catw_drain()
        st_pin()
        if m.queue.Count() > 0 then
            req = m.queue.Shift()
            catw_respond(req, catw_handle(req))
            if req.op <> "search" then m.lastReq.Mark()
        else if m.later.Count() > 0 and m.lastReq.TotalMilliseconds() >= 5000 then
            try
                catw_laterStep()
            catch e
                print "CatalogTask: category fetch stopped (error "; e.number; ")"
            end try
        else if m.bg <> invalid and m.lastReq.TotalMilliseconds() >= m.bg.idleMs then
            try
                catw_bgStep()
            catch e
                print "CatalogTask: background index stopped (error "; e.number; ")"
                m.bg = invalid
            end try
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
    if u_bool(out.building) then res.building = true
    if not res.ok and type(res.error) <> "roAssociativeArray" then res.error = { code: "unknown", message: "" }
    return res
end function

function catw_dispatch(op as string, args as object) as object
    if op = "search" then
        if m.bgLanguage <> u_str(st_getSetting("groupLanguage")) then catw_bgPlan("")
        limit = u_num(args.limit)
        if limit <= 0 then limit = 50
        return catw_search(u_str(args.query), limit)
    end if
    if op = "forget" then return catw_forget(u_text(args.sourceId))

    source = st_source(u_text(args.sourceId))
    if source = invalid then return catw_error("notFound", "unknown source")

    if op = "sync" then return catw_sync(source, u_bool(args.force))
    if op = "groups" then return catw_groups(source, u_str(args.kind))
    if op = "items" then return catw_itemRequest(source, args, false)
    if op = "itemsByRef" then return srch_itemsByRef(source.id, u_str(args.kind), u_arr(args.ids))
    if op = "liveList" then return catw_liveList(source, args)
    if op = "movieInfo" then return catw_info(source, "movie", u_text(args.id))
    if op = "seriesInfo" then return catw_info(source, "series", u_text(args.id))
    if op = "streamUrl" then return catw_provider(source, "streamUrl", args)
    if op = "account" then return catw_provider(source, "account", args)
    if op = "shortEpg" then return catw_provider(source, "shortEpg", args)
    if op = "relayStream" or op = "relayLive" or op = "relayStop" or op = "relayPing" then return catw_relay(source, op, args)
    return catw_error("unsupported", "unknown op")
end function

function catw_error(code as string, message as string) as object
    return { ok: false, error: { code: code, message: message } }
end function

' Search leaves out what parental controls hide (Parental.brs reads the session unlock from
' m.global, so the worker decides as the screens do).
function catw_searchKeep(ref as string, groupName as string) as boolean
    return catw_groupShown(groupName) and not par_isHidden(ref, groupName)
end function

' ---- search --------------------------------------------------------------------------------------
' The relay's source (design.md, VOD relay) is searched by the relay, which holds its whole
' catalog; other sources, and the relay's source while the relay has no index yet or can't be
' reached, through the local index (lib/Search.brs). The answer carries `building: true` while
' the relay builds its index, so Search asks again.
function catw_search(query as string, limit as integer) as object
    sources = st_sources()
    remote = catw_relaySearch(sources, query, limit)
    if remote = invalid or remote.ready <> true then
        res = srch_search(query, sources, limit, catw_searchKeep)
        if remote <> invalid and remote.building = true then res.building = true
        return res
    end if
    others = []
    for each s in sources
        if s.id <> remote.sourceId then others.Push(s)
    end for
    local = u_arr(srch_search(query, others, limit, catw_searchKeep).data)
    ' Per kind: the relay's results, then the other sources'.
    out = []
    for each kind in mdl_kinds()
        n = 0
        for each list in [remote.data, local]
            for each r in list
                if r.kind = kind and n < limit then
                    out.Push(r)
                    n = n + 1
                end if
            end for
        end for
    end for
    return { ok: true, data: out }
end function

' The relay source among `sources`, or invalid.
function catw_relaySource(sources as object) as dynamic
    relay = catw_relaySettings()
    for each s in sources
        if s.type = "xtream" and rly_isOn(relay, s.id) then return s
    end for
    return invalid
end function

' Asks the relay to start indexing its source, so the first search finds it ready.
sub catw_relayWarm()
    source = catw_relaySource(st_sources())
    if source = invalid then return
    cfg = xt_config(source)
    if cfg.ok then http_getJson(rly_searchUrl(catw_relaySettings(), "/index", xt_apiUrl(cfg, "", {}, []), "", 0), { timeoutMs: 3000 })
end sub

' Rows asked of the relay per kind: deeper than a page, as the Categories setting and parental
' Hide leave many out.
function catw_relayDepth() as integer
    return 150
end function

' The relay's answer for `query`: invalid without a relay or when it can't be reached, { ready:
' false, building } while it has no index, else { ready: true, sourceId, data: [search result] }.
function catw_relaySearch(sources as object, query as string, limit as integer) as dynamic
    source = catw_relaySource(sources)
    if source = invalid or srch_query(query) = invalid then return invalid
    cfg = xt_config(source)
    if not cfg.ok then return invalid
    url = rly_searchUrl(catw_relaySettings(), "/search", xt_apiUrl(cfg, "", {}, []), query, catw_relayDepth())
    res = http_getJson(url, { timeoutMs: 8000 })
    if not res.ok then
        print "CatalogTask: relay search failed ("; u_str(u_aa(res.error).code); ")"
        return invalid
    end if
    reply = u_aa(res.data)
    state = u_str(reply.state)
    if state <> "ready" then return { ready: false, building: state = "building" }
    return { ready: true, sourceId: source.id, data: catw_relayResults(source.id, u_aa(reply.results), limit) }
end function

' Relay rows (provider list entries, best first) as search results, at most `limit` of each kind.
' Each goes under the first of its categories that the catalog lists and Search may show.
function catw_relayResults(sid as string, results as object, limit as integer) as object
    out = []
    for each kind in mdl_kinds()
        groups = catw_groupSlots(sid, kind)
        seen = {}
        seen.SetModeCaseSensitive()
        n = 0
        for each row in u_arr(results[kind])
            if n >= limit then exit for
            if type(row) = "roAssociativeArray" then
                cats = [xt_s(row.category_id)]
                cats.Append(xt_strings(row.category_ids))
                for each catId in cats
                    gi = groups.slot.Lookup(catId)
                    if gi <> invalid then
                        item = xt_item(kind, row, catId)
                        if item = invalid then exit for
                        ref = mdl_ref(sid, kind, item.id)
                        if seen.DoesExist(ref) then exit for
                        name = u_text(u_aa(groups.list[gi]).name)
                        if catw_searchKeep(ref, name) then
                            seen[ref] = true
                            out.Push({ ref: ref, kind: kind, name: item.name, sourceId: sid, groupIndex: gi, group: name, item: item })
                            n = n + 1
                            exit for
                        end if
                    end if
                end for
            end if
        end for
    end for
    return out
end function

' A kind's groups and { category id: group index }, kept until the catalog is synced again.
function catw_groupSlots(sid as string, kind as string) as object
    meta = cache_meta(sid)
    stamp = ""
    if meta <> invalid then stamp = u_text(meta.syncedAt)
    if m.groupSlots = invalid then
        m.groupSlots = {}
        m.groupSlots.SetModeCaseSensitive()
    end if
    key = sid + "|" + kind
    hit = m.groupSlots.Lookup(key)
    if type(hit) = "roAssociativeArray" and hit.stamp = stamp then return hit
    list = u_arr(cache_groups(sid, kind))
    slot = {}
    slot.SetModeCaseSensitive()
    for i = 0 to list.Count() - 1
        slot[u_text(u_aa(list[i]).id)] = i
    end for
    hit = { stamp: stamp, list: list, slot: slot }
    m.groupSlots[key] = hit
    return hit
end function

' The Categories setting: English only (the default) or all languages.
function catw_groupShown(name as string) as boolean
    if u_str(st_getSetting("groupLanguage")) = "all" then return true
    return mdl_isEnglishGroup(name)
end function

' The groups a screen sees: names cleaned for the Roku font, other languages left out per the
' Categories setting. Each keeps its `index` (the group file), so screens are unaffected.
function catw_shownGroups(groups as object) as object
    out = []
    all = u_str(st_getSetting("groupLanguage")) = "all"
    for i = 0 to groups.Count() - 1
        g = groups[i]
        if type(g) = "roAssociativeArray" then
            if not g.DoesExist("index") then g.index = i
            g.name = u_cleanLabel(u_text(g.name))
            if all or mdl_isEnglishGroup(g.name) then out.Push(g)
        end if
    end for
    return out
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
    ' An on-demand (Xtream) re-sync keeps the groups already fetched, so their index lines are
    ' kept too (remapped to the new group order) instead of rebuilt from every file.
    oldSearch = ""
    oldRecent = ""
    if source.type = "xtream" and cache_hasCatalog(source.id) then
        oldSearch = cache_readText(source.id, "search.txt")
        oldRecent = cache_readText(source.id, "recent.json")
    end if
    progress = { sourceId: source.id, report: catw_progressReport, committed: catw_progressCommitted }
    out = catw_provider(source, "sync", progress)
    if out.ok = true then
        catw_setProgress(source.id, "index", 0, 0, true, true)
        if u_bool(u_aa(out.data).lazy) then
            srch_remapIndex(source.id, oldSearch, oldRecent, u_aa(out.data.moved))
        else
            srch_writeIndex(source)
        end if
        oldSearch = ""
        counts = u_aa(u_aa(out.data).counts)
        st_updateSource(source.id, { lastSync: u_nowSec(), counts: counts })
        print "CatalogTask: synced "; source.type; " live="; u_num(counts.live); " movie="; u_num(counts.movie); " series="; u_num(counts.series)
        catw_setProgress(source.id, "done", 1, 1, false, true)
        ' Category indexes may have moved, even during a background pass.
        catw_bgPlan("")
    else
        print "CatalogTask: sync failed ("; u_str(u_aa(out.error).code); ")"
        catw_setProgress(source.id, "error", 0, 0, false, true)
    end if
    m.syncing = ""
    return out
end function

' A category file can disappear independently of the catalog metadata. -> [Group]
function catw_groups(source as object, kind as string) as object
    groups = cache_groups(source.id, kind)
    if groups = invalid then
        synced = catw_sync(source, true)
        if synced.ok <> true then return synced
        groups = cache_groups(source.id, kind)
        if groups = invalid then return catw_error("storage", "categories unavailable after refresh")
    end if
    return { ok: true, data: catw_shownGroups(groups) }
end function

' The VOD grid reads the file in VodTask. Only confirm it is ready, never copy the
' whole category through SceneGraph. A cache miss during a sync stays queued.
function catw_itemRequest(source as object, args as object, cachedOnly as boolean) as dynamic
    kind = u_str(args.kind)
    gi = u_num(args.groupIndex)
    if u_bool(args.ensureCached) then
        path = cache_dir(source.id) + "/" + kind + "-g-" + gi.ToStr() + ".json"
        if u_fileExists(path) then return { ok: true, data: [] }
        if cachedOnly then return invalid
    end if
    if cachedOnly then
        items = cache_items(source.id, kind, gi)
        if items = invalid then return invalid
        return { ok: true, data: items }
    end if
    out = catw_items(source, kind, gi)
    if out.ok and u_bool(args.ensureCached) then out.data = []
    return out
end function

' -> [item] of the group at groupIndex. A group of an on-demand source is fetched the first time.
function catw_items(source as object, kind as string, groupIndex as integer) as object
    items = cache_items(source.id, kind, groupIndex)
    if items = invalid then
        if not cache_hasCatalog(source.id) then
            synced = catw_sync(source, false)
            if synced.ok <> true then return synced
            items = cache_items(source.id, kind, groupIndex)
        end if
        if items = invalid and catw_isLazy(source) then return catw_fetchGroup(source, kind, groupIndex)
        if items = invalid then return catw_error("notFound", "no such group")
    end if
    return { ok: true, data: items }
end function

' true when the source's catalog holds groups fetched on demand (Xtream).
function catw_isLazy(source as object) as boolean
    if source.type <> "xtream" then return false
    meta = cache_meta(source.id)
    return meta <> invalid and u_bool(meta.lazy)
end function

' Fetches one on-demand group, saves it and adds it to the search index -> { ok, data: [item] }.
function catw_fetchGroup(source as object, kind as string, groupIndex as integer) as object
    out = xt_loadGroup(source, kind, groupIndex)
    if out.ok <> true then return out
    for each gi in u_arr(out.written)
        if gi = groupIndex then
            srch_addGroup(source.id, kind, gi, out.data)
        else
            other = cache_items(source.id, kind, gi)
            if other <> invalid then srch_addGroup(source.id, kind, gi, other)
        end if
    end for
    return { ok: true, data: out.data }
end function

' One category asked for with fetchLater: a search result opened from a category this Roku hasn't
' fetched (the relay found it), so My List and Continue watching find the title in the index.
sub catw_laterStep()
    job = m.later.Shift()
    source = st_source(u_text(job.sourceId))
    if source = invalid or not catw_isLazy(source) then return
    kind = u_str(job.kind)
    gi = catw_groupSlots(source.id, kind).slot.Lookup(u_text(job.groupId))
    if gi = invalid then return
    if u_fileExists(cache_dir(source.id) + "/" + kind + "-g-" + gi.ToStr() + ".json") then return
    out = catw_fetchGroup(source, kind, gi)
    if out.ok <> true then print "CatalogTask: category fetch failed ("; u_str(u_aa(out.error).code); ")"
end sub

' ---- background search index -------------------------------------------------------------------
' Fill the series index before live channels. Older catalogs have only liveIndexed.
sub catw_bgPlan(skip as string)
    m.bg = invalid
    m.bgLanguage = u_str(st_getSetting("groupLanguage"))
    for each s in st_sources()
        if s.id <> skip and catw_isLazy(s) then
            meta = cache_meta(s.id)
            needSeries = u_str(meta.seriesIndexed) <> m.bgLanguage
            if needSeries or not u_bool(meta.liveIndexed) then
                bg = { sourceId: s.id, kind: "live", next: 0, fails: 0, waitMs: 0, idleMs: 20000, clock: CreateObject("roTimespan") }
                if needSeries then
                    bg.kind = "series"
                    bg.idleMs = 3000
                end if
                m.bg = bg
                print "CatalogTask: indexing "; bg.kind; " in the background"
                return
            end if
        end if
    end for
end sub

' Start with the general English catalog, ahead of smaller service-specific groups.
function catw_bgOrder(groups as object, kind as string) as object
    order = []
    for i = 0 to groups.Count() - 1
        name = u_text(groups[i].name)
        if catw_groupShown(name) then
            if kind = "series" and UCase(name.Trim()) = "ENGLISH SERIES" and not u_bool(groups[i].is4k) then
                order.Unshift(i)
            else
                order.Push(i)
            end if
        end if
    end for
    return order
end function

sub catw_bgStep()
    bg = m.bg
    if bg.waitMs > 0 and bg.clock.TotalMilliseconds() < bg.waitMs then return
    bg.waitMs = 0
    source = st_source(bg.sourceId)
    if source = invalid or not catw_isLazy(source) then
        catw_bgPlan(bg.sourceId)
        return
    end if
    if m.bgLanguage <> u_str(st_getSetting("groupLanguage")) then
        catw_bgPlan("")
        return
    end if
    if bg.order = invalid then
        groups = cache_groups(source.id, bg.kind)
        if groups = invalid then
            catw_bgPlan(source.id)
            return
        end if
        bg.order = catw_bgOrder(groups, bg.kind)
    end if
    dir = cache_dir(source.id)
    while bg.next < bg.order.Count()
        gi = bg.order[bg.next]
        if not u_fileExists(dir + "/" + bg.kind + "-g-" + gi.ToStr() + ".json") then exit while
        bg.next = bg.next + 1
    end while
    if bg.next >= bg.order.Count() then
        if bg.kind = "series" then
            if bg.incomplete = true or not cache_updateMeta(source.id, { seriesIndexed: m.bgLanguage }) then
                print "CatalogTask: series index incomplete"
                catw_bgPlan(source.id)
            else
                print "CatalogTask: series index done ("; bg.order.Count(); " groups)"
                catw_bgPlan("")
            end if
            if m.top <> invalid then m.top.seriesRevision = m.top.seriesRevision + 1
        else
            catw_bgFinish(source)
        end if
        return
    end if
    out = catw_fetchGroup(source, bg.kind, gi)
    if out.ok = true then
        if bg.kind = "series" and m.top <> invalid then
            ' Refresh a waiting search after the first download, then in batches.
            bg.downloaded = u_num(bg.downloaded) + 1
            if bg.downloaded = 1 or bg.downloaded mod 10 = 0 then m.top.seriesRevision = m.top.seriesRevision + 1
        end if
        bg.next = bg.next + 1
        bg.fails = 0
        return
    end if
    code = u_str(u_aa(out.error).code)
    if code = "auth" or code = "expired" then
        print "CatalogTask: background index stopped ("; code; ")"
        m.bg = invalid
        return
    end if
    ' Network trouble: wait, try the group again, and skip it after three failures.
    bg.fails = bg.fails + 1
    if bg.fails >= 3 then
        bg.incomplete = true
        bg.next = bg.next + 1
        bg.fails = 0
    end if
    bg.waitMs = 30000
    bg.clock.Mark()
end sub

' Every live group is fetched: records the live channel count and moves to the next source.
sub catw_bgFinish(source as object)
    total = 0
    for each g in u_arr(cache_groups(source.id, "live"))
        c = u_num(u_aa(g).count)
        if c > 0 then total = total + c
    end for
    counts = u_copy(u_aa(source.counts))
    counts.live = total
    meta = cache_meta(source.id)
    metaCounts = u_copy(u_aa(meta.counts))
    metaCounts.live = total
    cache_updateMeta(source.id, { liveIndexed: true, counts: metaCounts })
    st_updateSource(source.id, { counts: counts })
    print "CatalogTask: live index done ("; total; " channels)"
    catw_bgPlan(source.id)
end sub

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
        ' On-demand groups are fetched here when a saved channel's group isn't yet.
        res = catw_items(source, "live", gi)
        if res.ok = true then live_collect(u_arr(res.data), wanted, found, gi)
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
        if t = "xtream" then
            item = u_aa(arg.item)
            if arg.kind = "movie" and item.needsInfo = true and u_text(item.ext) = "" then
                details = catw_info(source, "movie", u_text(item.id))
                if not details.ok then return details
                arg = u_merge(arg, { item: u_merge(item, { ext: u_text(details.data.ext) }) })
            end if
            return xt_streamUrl(source, arg)
        end if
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

' ---- VOD relay ---------------------------------------------------------------------------------
' The relay (lib/Relay.brs, m.global.relay) remuxes the configured Xtream source's movies and
' episodes to HLS. Its calls go through this queue like any provider request, so they never
' overlap; the relay's provider stream is the one playback connection.
'   relayStream { sourceId, kind (movie | episode), item, ss, mode } -> { url, format: "hls",
'               offset, duration, mode, sid }
'   relayStop   { sourceId, sid } and relayPing { sourceId, sid } -> {}
function catw_relay(source as object, op as string, args as object) as object
    relay = catw_relaySettings()
    if source.type <> "xtream" or not rly_isOn(relay, source.id) then return catw_error("unsupported", "no relay for this source")
    if op = "relayLive" then
        cfg = xt_config(source)
        if not cfg.ok then return cfg
        id = u_text(u_aa(args.item).id)
        if id = "" then return catw_error("notFound", "no channel id")
        return catw_startRelay(relay, xt_streamPath(cfg, "live", id, "ts"), 0, "live")
    end if
    if op = "relayStream" then
        kind = u_str(args.kind)
        if kind <> "movie" and kind <> "episode" then return catw_error("unsupported", "the relay plays movies and episodes")
        direct = catw_provider(source, "streamUrl", { kind: kind, item: u_aa(args.item) })
        if direct.ok <> true then return direct
        ss = u_num(args.ss)
        if ss < 0 then ss = 0
        mode = rly_mode(args.mode)
        return catw_startRelay(relay, u_text(direct.data.url), ss, mode)
    end if
    path = "/ping"
    if op = "relayStop" then path = "/stop"
    res = http_getJson(rly_callUrl(relay, path, u_text(args.sid)), { timeoutMs: 10000 })
    if not res.ok then return catw_relayFail(res.error)
    if u_aa(res.data).ok <> true then return catw_error("notFound", "relay: no such session")
    return { ok: true, data: {} }
end function

function catw_startRelay(relay as object, address as string, ss as integer, mode as string) as object
    res = http_getJson(rly_startUrl(relay, address, ss, mode), { timeoutMs: 80000 })
    if not res.ok then return catw_relayFail(res.error)
    return rly_streamData(relay, res.data, ss, mode)
end function

' The relay settings MainScene put on m.global (tests set m.relaySettings).
function catw_relaySettings() as object
    g = m.global
    if g = invalid then return u_aa(m.relaySettings)
    if not g.hasField("relay") then return {}
    return u_aa(g.relay)
end function

function catw_relayFail(err as dynamic) as object
    e = u_aa(err)
    code = u_str(e.code)
    if code = "" then code = "network"
    return catw_error(code, "relay: " + u_str(e.message))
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

' Http.brs calls this while a request waits: queued requests that need no network (a stream
' address above all) are answered at once instead of after the download.
sub catw_httpIdle()
    w = GetGlobalAA()
    if w.inHttpIdle = true then return
    w.inHttpIdle = true
    catw_serviceCachedIn(w)
    w.inHttpIdle = false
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
        ' A direct player must wait for relayStop even though building its URL is local.
        res = invalid
        if req.op <> "streamUrl" or not rly_isOn(catw_relaySettings(), u_text(u_aa(req.args).sourceId)) then
            res = catw_tryCached(req)
        end if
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
    if u_str(req.op) = "fetchLater" then
        if w.later = invalid then w.later = []
        args = u_aa(req.args)
        for each job in w.later
            if job.sourceId = u_text(args.sourceId) and job.kind = u_str(args.kind) and job.groupId = u_text(args.groupId) then return
        end for
        if w.later.Count() < 20 then w.later.Push({ sourceId: u_text(args.sourceId), kind: u_str(args.kind), groupId: u_text(args.groupId) })
        return
    end if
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
        return catw_handle(req)
    else if op = "forget" then
        ' A source deleted while it syncs is forgotten after the sync, which still writes to it;
        ' so is one deleted while any request waits on the network.
        if u_text(args.sourceId) = u_str(m.syncing) or m.inHttpIdle = true then return invalid
        out = catw_dispatch(op, args)
    else if op = "liveList" then
        ' Cached reads only: a source with no catalog yet waits for the sync, and so does a list
        ' whose on-demand group (or Favorites' groups) would need a provider request.
        source = st_source(u_text(args.sourceId))
        if source = invalid or not cache_hasCatalog(source.id) then return invalid
        if u_bool(args.open) and catw_isLazy(source) then
            if args.DoesExist("refs") then return invalid
            if cache_items(source.id, "live", u_num(args.groupIndex)) = invalid then return invalid
        end if
        out = catw_dispatch(op, args)
    else if op = "groups" or op = "items" or op = "itemsByRef" or op = "movieInfo" or op = "seriesInfo" or op = "streamUrl" then
        source = st_source(u_text(args.sourceId))
        if source = invalid then return invalid
        if op = "groups" then
            groups = cache_groups(source.id, u_str(args.kind))
            if groups <> invalid then out = { ok: true, data: catw_shownGroups(groups) }
        else if op = "items" then
            out = catw_itemRequest(source, args, true)
        else if op = "itemsByRef" then
            out = catw_dispatch(op, args)
        else if op = "streamUrl" then
            ' Xtream, M3U and demo URLs are built without a request; Stalker's create_link isn't.
            if u_aa(args.item).needsInfo = true then return invalid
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
