' HomeData.brs (prefix home_, owner: home): what HomeTask does off the render thread. Store lists
' hold refs and short names only (design.md, Store budget), so each ref is looked up in its
' source's cached catalog: the search.txt line (Search.brs) gives the group index, the group file
' gives the item. Episodes resolve through the series' cached info, and Recently added comes from
' recent.json (also written by Search.brs). File reads only: no provider requests. Needs Util.brs,
' Model.brs, Cache.brs.
'
'   home_load({ lists: { name: [Store entries] }, sourceIds, recentLimit })
'       -> { lists: { name: [{ entry, res }] }, recent: { movie, series }, missing: [sourceId] }

' What one HomeTask run reads, memoised: search.txt texts, group lists and group items.
function home_newCtx() as object
    ctx = { texts: {}, groupLists: {}, groups: {} }
    for each k in ctx
        ctx[k].SetModeCaseSensitive()
    end for
    return ctx
end function

' A source's search.txt with a line break in front (so every line starts with one), "" when the
' source has no index.
function home_indexText(ctx as object, sourceId as string) as string
    v = ctx.texts.Lookup(sourceId)
    if u_isString(v) then return v
    text = cache_readText(sourceId, "search.txt")
    if text <> "" then text = Chr(10) + text
    ctx.texts[sourceId] = text
    return text
end function

function home_groupList(ctx as object, sourceId as string, kind as string) as object
    key = sourceId + "|" + kind
    v = ctx.groupLists.Lookup(key)
    if type(v) = "roArray" then return v
    groups = cache_groups(sourceId, kind)
    if groups = invalid then groups = []
    ctx.groupLists[key] = groups
    return groups
end function

function home_groupName(ctx as object, sourceId as string, kind as string, groupIndex as integer) as string
    groups = home_groupList(ctx, sourceId, kind)
    if groupIndex < 0 or groupIndex >= groups.Count() then return ""
    return u_text(u_aa(groups[groupIndex]).name)
end function

' { byId } of one group's items (byId empty when the group isn't cached).
function home_group(ctx as object, sourceId as string, kind as string, groupIndex as integer) as object
    key = sourceId + "|" + kind + "|" + groupIndex.ToStr()
    v = ctx.groups.Lookup(key)
    if type(v) = "roAssociativeArray" then return v
    byId = {}
    byId.SetModeCaseSensitive()
    items = cache_items(sourceId, kind, groupIndex)
    if items <> invalid then
        for each item in items
            if type(item) = "roAssociativeArray" then byId[u_text(item.id)] = item
        end for
    end if
    entry = { byId: byId }
    ctx.groups[key] = entry
    return entry
end function

' The catalog entry behind a live, movie or series ref: { ref, kind, sourceId, id, groupIndex,
' group, item }, or invalid when the cache doesn't hold it.
function home_resolveRef(ctx as object, ref as string) as dynamic
    p = mdl_parseRef(ref)
    if p = invalid then return invalid
    if p.kind <> "live" and p.kind <> "movie" and p.kind <> "series" then return invalid
    gi = home_findGroupIndex(ctx, p.sourceId, p.kind, p.id)
    if gi < 0 then return invalid
    item = home_group(ctx, p.sourceId, p.kind, gi).byId.Lookup(p.id)
    if type(item) <> "roAssociativeArray" then return invalid
    return { ref: ref, kind: p.kind, sourceId: p.sourceId, id: p.id, groupIndex: gi, group: home_groupName(ctx, p.sourceId, p.kind, gi), item: item }
end function

' The group index of an item: from its search.txt line, else (an index from before Search.brs
' wrote one) by looking through the kind's group files. -1 when not found.
function home_findGroupIndex(ctx as object, sourceId as string, kind as string, id as string) as integer
    text = home_indexText(ctx, sourceId)
    if text <> "" then
        needle = Chr(10) + kind + Chr(9) + id + Chr(9)
        at = Instr(1, text, needle)
        if at = 0 then return -1
        start = at + Len(needle)
        tabAt = Instr(start, text, Chr(9))
        if tabAt = 0 then return -1
        return u_num(Mid(text, start, tabAt - start))
    end if
    groups = home_groupList(ctx, sourceId, kind)
    for gi = 0 to groups.Count() - 1
        if home_group(ctx, sourceId, kind, gi).byId.DoesExist(id) then return gi
    end for
    return -1
end function

' A resume point of an episode: { ref, kind: "episode", sourceId, id, seriesId, series (the
' resolved Series or invalid), group, item (Episode or invalid), season, list (the season's
' episodes), index }. The series comes from the entry's `s` (a series ref, or a series id in the
' same source); without one, or without cached series info, item stays invalid. invalid when the
' ref is not an episode.
function home_resolveEpisode(ctx as object, entry as object) as dynamic
    p = mdl_parseRef(entry.r)
    if p = invalid or p.kind <> "episode" then return invalid
    out = { ref: entry.r, kind: "episode", sourceId: p.sourceId, id: p.id, seriesId: "", series: invalid, group: "", item: invalid, season: 0, list: [], index: -1 }
    s = u_text(entry.s)
    sp = mdl_parseRef(s)
    if sp <> invalid then
        out.seriesId = sp.id
    else
        out.seriesId = s
    end if
    if out.seriesId = "" then return out
    series = home_resolveRef(ctx, mdl_ref(p.sourceId, "series", out.seriesId))
    if series <> invalid then
        out.series = series.item
        out.group = series.group
    end if
    info = cache_readInfo(p.sourceId, "series", out.seriesId)
    if entry.restore = true then
        if out.series = invalid then
            out.series = cache_resumeItem(out.seriesId, entry, info)
        else if info = invalid then
            ' The poster can survive eviction of the episode list needed for Resume.
            out.series = u_merge(out.series, { needsInfo: true })
        end if
    end if
    if info = invalid then return out
    for each season in u_arr(info.seasons)
        episodes = u_arr(u_aa(season).episodes)
        for i = 0 to episodes.Count() - 1
            if u_text(u_aa(episodes[i]).id) = p.id then
                out.item = episodes[i]
                out.season = u_num(season.num)
                out.list = episodes
                out.index = i
                return out
            end if
        end for
    end for
    return out
end function

' The newest movies or series across sources from their recent.json: [{ sourceId, groupIndex,
' group, item }], newest first, at most `limit`.
function home_recent(ctx as object, sourceIds as object, kind as string, limit as integer) as object
    all = []
    for each sid in sourceIds
        sid = u_text(sid)
        text = cache_readText(sid, "recent.json")
        data = invalid
        if text <> "" then data = ParseJson(text)
        if type(data) = "roAssociativeArray" then
            list = data.Lookup(kind)
            if type(list) = "roArray" then
                for each e in list
                    if type(e) = "roAssociativeArray" and type(e.item) = "roAssociativeArray" then
                        added = u_num(e.item.added)
                        gi = u_num(e.groupIndex)
                        all.Push({ k: Right("000000000" + (2147483647 - added).ToStr(), 10) + Right("0000" + all.Count().ToStr(), 5), sourceId: sid, groupIndex: gi, group: home_groupName(ctx, sid, kind, gi), item: e.item })
                    end if
                end for
            end if
        end if
    end for
    all.SortBy("k")
    out = []
    for each e in all
        if out.Count() >= limit then exit for
        e.Delete("k")
        out.Push(e)
    end for
    return out
end function

' HomeTask's job. request { lists: { name: [Store entries] }, sourceIds: [id], recentLimit }
' -> { lists: { name: [{ entry, res }] } (res invalid when the item is gone), recent: { movie,
' series } (home_recent), missing: [sourceId without a catalog yet] }.
function home_load(request as object) as object
    ctx = home_newCtx()
    out = { lists: {}, recent: { movie: [], series: [] }, missing: [] }
    lists = u_aa(request.lists)
    for each name in lists
        resolved = []
        for each e in u_arr(lists[name])
            if type(e) = "roAssociativeArray" then
                p = mdl_parseRef(e.r)
                if p <> invalid then
                    if p.kind = "episode" then
                        res = home_resolveEpisode(ctx, e)
                    else
                        res = home_resolveRef(ctx, u_str(e.r))
                        if res = invalid and name = "resume" and e.restore = true and p.kind = "movie" then
                            info = cache_readInfo(p.sourceId, "movie", p.id)
                            item = cache_resumeItem(p.id, e, info)
                            res = { ref: e.r, kind: p.kind, sourceId: p.sourceId, id: p.id, group: "", item: item }
                        end if
                    end if
                    resolved.Push({ entry: e, res: res })
                end if
            end if
        end for
        out.lists[name] = resolved
    end for
    sourceIds = u_arr(request.sourceIds)
    for each sid in sourceIds
        if not cache_hasCatalog(u_text(sid)) then out.missing.Push(u_text(sid))
    end for
    limit = u_num(request.recentLimit)
    if limit > 0 then
        out.recent.movie = home_recent(ctx, sourceIds, "movie", limit)
        out.recent.series = home_recent(ctx, sourceIds, "series", limit)
    end if
    return out
end function
