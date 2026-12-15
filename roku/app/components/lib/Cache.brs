' Cache.brs (prefix cache_): catalog files on cachefs: (tmp: when cachefs: isn't available, as in
' the interpreter). The cache can vanish at any time; a missing file means "sync again".
' Needs Util.brs.
'
' Layout (design.md, Cache layout), under {root}/{sourceId}/:
'   meta.json             { syncedAt (unix s), counts: { live, movie, series } }
'   {kind}-groups.json    [Group] with `index` (0-based position)
'   {kind}-g-{n}.json     [item] of the group at index n
'   search.txt            one line per item: kind \t id \t groupIndex \t name (Search.brs writes it)
'   recent.json           the newest movies and series (Search.brs writes it)
'   episode-g-{n}.json    M3U only: [{ id, seasons }] for the series whose `ef` is n
'   xt-meta.json, stk-session.json, stk-{kind}-{n}.txt   provider side files (not catalog
'                         files: a commit leaves them, cache_clearSource removes them)
'   info-series-{id}.json, info-movie-{id}.json   info caches (id made file-safe with u_safeName;
'                         the prefix keeps them apart from group files)
'   epg/                  guide data, owned by Epg.brs / EpgTask
'
' A sync writes into a staging folder and swaps it in at the end, so readers never see half a
' catalog:
'   w = cache_beginSync(sourceId)
'   cache_putGroups(w, "live", groups)  ' sets each group's index
'   cache_putItems(w, "live", 0, items)
'   cache_commit(w, { live: 120, movie: 0, series: 0 })   ' -> true when it was swapped in
'   (or cache_abort(w) on failure)

' The cache root: "cachefs:/tsr" when cachefs: takes a write, else "tmp:/tsr". Decided once per
' component.
function cache_root() as string
    if m.cacheRoot <> invalid then return m.cacheRoot
    root = "tmp:/tsr"
    if WriteAsciiFile("cachefs:/tsr-probe", "1") then
        DeleteFile("cachefs:/tsr-probe")
        root = "cachefs:/tsr"
    end if
    CreateDirectory(root)
    m.cacheRoot = root
    return root
end function

function cache_dir(sourceId as string) as string
    return cache_root() + "/" + u_safeName(sourceId)
end function

function cache_epgDir(sourceId as string) as string
    dir = cache_dir(sourceId) + "/epg"
    cache_ensureDir(cache_dir(sourceId))
    cache_ensureDir(dir)
    return dir
end function

sub cache_ensureDir(path as string)
    if not u_fileExists(path) then CreateDirectory(path)
end sub

' ---- reads -------------------------------------------------------------------------------------

' { syncedAt, counts } or invalid when the source has no catalog.
function cache_meta(sourceId as string) as dynamic
    meta = u_readJson(cache_dir(sourceId) + "/meta.json")
    if type(meta) <> "roAssociativeArray" then return invalid
    return meta
end function

function cache_hasCatalog(sourceId as string) as boolean
    return cache_meta(sourceId) <> invalid
end function

' [Group] (each with index) or invalid when not cached.
function cache_groups(sourceId as string, kind as string) as dynamic
    v = u_readJson(cache_dir(sourceId) + "/" + kind + "-groups.json")
    if type(v) <> "roArray" then return invalid
    return v
end function

' [item] of one group or invalid when not cached.
function cache_items(sourceId as string, kind as string, groupIndex as integer) as dynamic
    v = u_readJson(cache_dir(sourceId) + "/" + kind + "-g-" + groupIndex.ToStr() + ".json")
    if type(v) <> "roArray" then return invalid
    return v
end function

' A cached MovieInfo (kind "movie") or SeriesInfo (kind "series"), or invalid.
function cache_readInfo(sourceId as string, kind as string, id as string) as dynamic
    v = u_readJson(cache_dir(sourceId) + "/info-" + kind + "-" + u_safeName(id) + ".json")
    if type(v) <> "roAssociativeArray" then return invalid
    return v
end function

' Xtream registry refs outlive cachefs. Rebuild a minimal title from its saved name
' and any remaining details. Resolve an unknown movie extension before playback.
function cache_resumeItem(id as string, entry as object, info as dynamic) as object
    details = u_aa(info)
    name = u_text(details.name)
    if name = "" then name = u_text(entry.n)
    return { id: id, name: name, poster: u_text(details.poster), year: u_text(details.year),
        rating: u_text(details.rating), ext: u_text(details.ext), needsInfo: info = invalid }
end function

function cache_writeInfo(sourceId as string, kind as string, id as string, info as object) as boolean
    dir = cache_dir(sourceId)
    cache_ensureDir(dir)
    return u_writeJson(dir + "/info-" + kind + "-" + u_safeName(id) + ".json", info)
end function

' A text file in the source's folder ("" when missing), e.g. search.txt.
function cache_readText(sourceId as string, name as string) as string
    return u_readText(cache_dir(sourceId) + "/" + name)
end function

function cache_writeText(sourceId as string, name as string, text as string) as boolean
    dir = cache_dir(sourceId)
    cache_ensureDir(dir)
    return WriteAsciiFile(dir + "/" + name, text)
end function

' ---- sync writer -------------------------------------------------------------------------------

' Starts a sync: an empty staging folder. Returns the writer { sourceId, dir, ok }; ok turns false
' when a write fails (cache_commit then refuses).
function cache_beginSync(sourceId as string) as object
    root = cache_root()
    staging = root + "/" + u_safeName(sourceId) + "~new"
    cache_deleteTree(staging)
    CreateDirectory(staging)
    return { sourceId: sourceId, dir: staging, ok: u_fileExists(staging) }
end function

' Writes a kind's groups, setting each group's `index` to its position. Returns the groups.
function cache_putGroups(w as object, kind as string, groups as object) as object
    for i = 0 to groups.Count() - 1
        groups[i].index = i
        name = u_text(groups[i].name)
        ' Keep the quality tag separately so existing group locks still use the same name.
        if kind <> "live" and Instr(1, name, Chr(&h2074) + Chr(&h1D37)) > 0 then groups[i].is4k = true
        groups[i].name = u_cleanLabel(name)
    end for
    if not u_writeJson(w.dir + "/" + kind + "-groups.json", groups) then w.ok = false
    return groups
end function

sub cache_putItems(w as object, kind as string, groupIndex as integer, items as object)
    if not u_writeJson(w.dir + "/" + kind + "-g-" + groupIndex.ToStr() + ".json", items) then w.ok = false
end sub

' Swaps the staged catalog in: the old catalog files go (info caches and epg/ stay), the staged
' files move in, meta.json is written last. Returns false (and keeps the old catalog) when any
' staged write failed. `extra` (optional) adds fields to meta.json, e.g. { lazy: true }.
function cache_commit(w as object, counts as object, extra = invalid as dynamic) as boolean
    if not w.ok then
        cache_abort(w)
        return false
    end if
    dir = cache_dir(w.sourceId)
    cache_ensureDir(dir)
    DeleteFile(dir + "/meta.json")
    for each name in ListDir(dir)
        if cache_isCatalogFile(name) then DeleteFile(dir + "/" + name)
    end for
    for each name in ListDir(w.dir)
        if not MoveFile(w.dir + "/" + name, dir + "/" + name) then
            ' MoveFile can fail across volumes on some firmware: copy instead.
            CopyFile(w.dir + "/" + name, dir + "/" + name)
        end if
    end for
    cache_deleteTree(w.dir)
    meta = { syncedAt: u_nowSec(), counts: counts }
    if type(extra) = "roAssociativeArray" then meta.Append(extra)
    return u_writeJson(dir + "/meta.json", meta)
end function

' Copies a kind's committed groups and item files into the staging folder unchanged (same group
' indexes), for a provider that keeps a kind it didn't fetch this time. Returns the item count
' (the groups' `count` fields), 0 when the kind isn't cached.
function cache_keepKind(w as object, kind as string) as integer
    dir = cache_dir(w.sourceId)
    groups = cache_groups(w.sourceId, kind)
    if groups = invalid then return 0
    total = 0
    for i = 0 to groups.Count() - 1
        name = kind + "-g-" + i.ToStr() + ".json"
        if u_fileExists(dir + "/" + name) then
            if not CopyFile(dir + "/" + name, w.dir + "/" + name) then
                items = cache_items(w.sourceId, kind, i)
                if items <> invalid then cache_putItems(w, kind, i, items)
            end if
        end if
        c = u_num(u_aa(groups[i]).count)
        if c > 0 then total = total + c
    end for
    name = kind + "-groups.json"
    if not CopyFile(dir + "/" + name, w.dir + "/" + name) then
        if not u_writeJson(w.dir + "/" + name, groups) then w.ok = false
    end if
    return total
end function

sub cache_abort(w as object)
    cache_deleteTree(w.dir)
end sub

' ---- on-demand groups (Xtream) -----------------------------------------------------------------
' A lazy sync writes a kind's groups with count -1 and `lazy: true` and no item files; a group's
' items are fetched the first time it is opened and written straight into the committed catalog.

' Writes one group's items into the committed catalog and records its count in the groups file.
function cache_writeLazyItems(sourceId as string, kind as string, groupIndex as integer, items as object) as boolean
    dir = cache_dir(sourceId)
    if not u_writeJson(dir + "/" + kind + "-g-" + groupIndex.ToStr() + ".json", items) then return false
    groups = cache_groups(sourceId, kind)
    if groups <> invalid and groupIndex >= 0 and groupIndex < groups.Count() then
        groups[groupIndex].count = items.Count()
        u_writeJson(dir + "/" + kind + "-groups.json", groups)
    end if
    return true
end function

' Merges fields into meta.json (e.g. { liveIndexed: true, counts }).
function cache_updateMeta(sourceId as string, fields as object) as boolean
    meta = cache_meta(sourceId)
    if meta = invalid then return false
    meta.Append(fields)
    return u_writeJson(cache_dir(sourceId) + "/meta.json", meta)
end function

' A lazy re-sync keeps the groups already fetched: for each new group whose id the committed
' catalog has, its item file (and count) is copied into staging at the new index. Returns
' { old index (string): new index } for the groups kept, so the search index can follow.
function cache_keepLazy(w as object, kind as string, groups as object) as object
    moved = {}
    old = cache_groups(w.sourceId, kind)
    if old = invalid then return moved
    byId = {}
    for i = 0 to old.Count() - 1
        byId[u_text(u_aa(old[i]).id)] = i
    end for
    dir = cache_dir(w.sourceId)
    ' xt_spreadWhole creates this group for titles outside the panel's categories.
    ' Keep it on refresh so those titles and their index lines survive the remap.
    fallback = byId.Lookup("0")
    if fallback <> invalid and old[fallback].name = "Uncategorized" and u_bool(old[fallback].lazy) then
        supplied = false
        for each g in groups
            if u_text(g.id) = "0" then supplied = true
        end for
        if not supplied and u_fileExists(dir + "/" + kind + "-g-" + fallback.ToStr() + ".json") then groups.Push(old[fallback])
    end if
    for i = 0 to groups.Count() - 1
        j = byId.Lookup(u_text(groups[i].id))
        if j <> invalid then
            src = dir + "/" + kind + "-g-" + j.ToStr() + ".json"
            if u_fileExists(src) and CopyFile(src, w.dir + "/" + kind + "-g-" + i.ToStr() + ".json") then
                groups[i].count = u_num(u_aa(old[j]).count)
                moved[j.ToStr()] = i
            end if
        end if
    end for
    return moved
end function

' Files a sync replaces: meta.json, search.txt, recent.json, {kind}-groups.json, {kind}-g-{n}.json
' (episode-g-{n}.json too: M3U keeps its seasons there).
function cache_isCatalogFile(name as string) as boolean
    if name = "meta.json" or name = "search.txt" or name = "recent.json" then return true
    if u_endsWith(name, "-groups.json") then return true
    for each kind in ["live", "movie", "series", "episode"]
        if u_startsWith(name, kind + "-g-") then return true
    end for
    return false
end function

' ---- housekeeping ------------------------------------------------------------------------------

' Removes everything cached for a source (catalog, info, guide).
sub cache_clearSource(sourceId as string)
    cache_deleteTree(cache_dir(sourceId))
end sub

' Removes every source's cache.
sub cache_clearAll()
    root = cache_root()
    for each name in ListDir(root)
        cache_deleteTree(root + "/" + name)
    end for
end sub

' Deletes a file or a folder and everything in it.
sub cache_deleteTree(path as string)
    for each name in ListDir(path)
        cache_deleteTree(path + "/" + name)
    end for
    DeleteFile(path)
    DeleteDirectory(path)
end sub
