' Store.brs (prefix st_): everything the channel keeps in the registry, and the only file that
' touches roRegistrySection. Needs Util.brs.
'
' The registry holds 16 KB for the whole channel, counting section and key names. Each section
' below is one registry section holding one key, "v". Caps (design.md, Store budget):
'   sources 8 (refused past it), settings, favorites 150, history 20 (live), positions 60,
'   mylist 100, watched 400 (compact), locks 100 (refused past it: a lock never drops silently),
'   hidden 200.
' Lists keep refs and short names only, oldest first, as entries { r: ref, n: name (<= 40 chars),
' t: unix s, ...short extra keys }. A full list drops its oldest entry. Past st_budget() bytes in
' total, entries drop oldest-first from history, positions, watched, mylist, hidden, favorites, in
' that order; sources, settings and locks never drop. A write that would leave sources, settings
' and locks less than st_listReserve() bytes of the budget for the lists is refused (false), so
' they can't squeeze favorites and resume points out; so is one the registry itself refuses:
' setters return false then, st_isFull() is true, and the caller says storage is full.
'
' Values read here are shared, cached copies: don't change them, call a setter. Setters flush to
' flash, except st_setPosition (the player calls st_flush when playback ends).
'
' Every write sets m.global.storeChanged = { section, stamp }, so screens observe it to redraw
' (e.g. a favorite star) and other components' caches reload. A write to sources also bumps
' m.global.sourcesChanged.
'
' Worker tasks call st_pin() at the start of each request: in a task every m.global read waits for
' the render thread, so from then on the store re-reads m.global.storeChanged (and Parental.brs
' the session unlock) at most once a second instead of on every call.
'
' Tests set m.stFakeRegistry = {} first: the interpreter has no roRegistrySection.

function st_sections() as object
    return ["sources", "settings", "favorites", "history", "positions", "mylist", "watched", "locks", "hidden"]
end function

function st_caps() as object
    return { sources: 8, favorites: 150, history: 20, positions: 60, mylist: 100, watched: 400, locks: 100, hidden: 200 }
end function

' Total registry bytes the store keeps itself under (design: under 14 KB of the 16 KB).
function st_budget() as integer
    return 14336
end function

function st_evictionOrder() as object
    return ["history", "positions", "watched", "mylist", "hidden", "favorites"]
end function

' The registry's own limit for the channel (the device refuses writes past it).
function st_deviceLimit() as integer
    return 16384
end function

' Bytes of the budget sources, settings and locks always leave to the lists.
function st_listReserve() as integer
    return 4096
end function

' Sections that never drop entries to make room.
function st_isFixed(section as string) as boolean
    return section = "sources" or section = "settings" or section = "locks"
end function

' ---- sources -----------------------------------------------------------------------------------

' Every saved Source, in the order they were added.
function st_sources() as object
    return st_load("sources")
end function

function st_source(id as string) as dynamic
    for each s in st_sources()
        if s.id = id then return s
    end for
    return invalid
end function

function st_maxSources() as integer
    return st_caps().sources
end function

' Adds a source or replaces the one with the same id. false when it is new and 8 exist already,
' or when storage is full (st_isFull tells which).
function st_saveSource(source as object) as boolean
    m.stFull = false
    list = st_copyList(st_sources())
    for i = 0 to list.Count() - 1
        if list[i].id = source.id then
            list[i] = source
            return st_save("sources", list)
        end if
    end for
    if list.Count() >= st_maxSources() then return false
    list.Push(source)
    return st_save("sources", list)
end function

' Merges fields into a saved source (e.g. { lastSync, counts } after a sync). false when unknown.
function st_updateSource(id as string, fields as object) as boolean
    list = st_copyList(st_sources())
    for i = 0 to list.Count() - 1
        if list[i].id = id then
            list[i] = u_merge(list[i], fields)
            return st_save("sources", list)
        end if
    end for
    return false
end function

' Deletes a source and every list entry that points into it. false when unknown.
function st_deleteSource(id as string) as boolean
    list = []
    found = false
    for each s in st_sources()
        if s.id = id then
            found = true
        else
            list.Push(s)
        end if
    end for
    if not found then return false
    st_save("sources", list)
    prefix = id + "|"
    for each section in ["favorites", "history", "positions", "mylist", "locks", "hidden"]
        kept = []
        changed = false
        for each e in st_load(section)
            if u_startsWith(e.r, prefix) then
                changed = true
            else
                kept.Push(e)
            end if
        end for
        if changed then st_save(section, kept)
    end for
    watched = []
    changed = false
    for each r in st_load("watched")
        if u_startsWith(r, prefix) then
            changed = true
        else
            watched.Push(r)
        end if
    end for
    if changed then st_save("watched", watched)
    return true
end function

' ---- settings ----------------------------------------------------------------------------------

' Defaults for every setting. Areas add their keys here (one line each).
'   startScreen: home | live | guide | movies | series | library | lastChannel
'   timeFormat: 12h | 24h                  accent: an accent id (Theme.brs)
'   upNext: Up next card on episodes       qualityFilter: all | hd | fhd | uhd
'   groupLanguage: english | all (which provider categories Live TV, the guide, Movies, Series and
'     Search show; Model.brs mdl_isEnglishGroup)
'   preview: Live TV preview player        xtreamXmltv: fetch Xtream xmltv.php
'   parentalEnabled, parentalMode (hide | ask), parentalPin (Parental.brs stores a hash, never
'   the PIN), autoLockAdult
'   rememberLastChannel: Live TV opens where it was left (liveLast)
'   liveLast: { s: sourceId, g: group id or @fav / @recent, c: channel id } (LiveScreen)
'   guideSource: the source the guide last showed (GuideScreen)
'   vodSort: added | az | year, vodHideWatched, vodSource (VodBrowseScreen)
'   recentSearches: the last 8 queries (SearchScreen)
function st_defaultSettings() as object
    return {
        startScreen: "home",
        timeFormat: "12h",
        accent: "amber",
        upNext: true,
        qualityFilter: "all",
        groupLanguage: "english",
        preview: true,
        xtreamXmltv: false,
        parentalEnabled: false,
        parentalMode: "hide",
        parentalPin: "",
        autoLockAdult: true,
        rememberLastChannel: true,
        liveLast: {},
        guideSource: "",
        vodSort: "added",
        vodHideWatched: false,
        vodSource: "",
        recentSearches: []
    }
end function

' Every setting, defaults filled in.
function st_settings() as object
    return u_merge(st_defaultSettings(), st_load("settings"))
end function

function st_getSetting(key as string) as dynamic
    saved = st_load("settings")
    if saved.DoesExist(key) then return saved[key]
    return st_defaultSettings().Lookup(key)
end function

' false when storage is full.
function st_setSetting(key as string, value as dynamic) as boolean
    saved = u_copy(st_load("settings"))
    saved[key] = value
    return st_save("settings", saved)
end function

' ---- lists -------------------------------------------------------------------------------------

' A list section's entries, oldest first.
function st_list(section as string) as object
    return st_load(section)
end function

' The same entries newest first (a new array).
function st_newestFirst(list as object) as object
    out = []
    for i = list.Count() - 1 to 0 step -1
        out.Push(list[i])
    end for
    return out
end function

function st_listFind(section as string, ref as string) as dynamic
    for each e in st_load(section)
        if e.r = ref then return e
    end for
    return invalid
end function

function st_listHas(section as string, ref as string) as boolean
    return st_listFind(section, ref) <> invalid
end function

' Adds or refreshes an entry (it moves to the newest end; t is set to now; n is cut to 40
' characters). A full list drops its oldest entry, except locks, which refuse (false). false also
' when storage is full (st_isFull).
function st_listPut(section as string, entry as object, flush = true as boolean) as boolean
    m.stFull = false
    e = u_copy(entry)
    e.t = u_nowSec()
    e.n = u_truncate(u_str(e.n), 40)
    list = []
    for each old in st_load(section)
        if old.r <> e.r then list.Push(old)
    end for
    cap = st_caps().Lookup(section)
    if cap <> invalid then
        if section = "locks" and list.Count() >= cap then return false
        while list.Count() >= cap
            list.Shift()
        end while
    end if
    list.Push(e)
    return st_save(section, list, flush)
end function

' Removes an entry; false when it wasn't there.
function st_listRemove(section as string, ref as string) as boolean
    list = []
    found = false
    for each e in st_load(section)
        if e.r = ref then
            found = true
        else
            list.Push(e)
        end if
    end for
    if found then st_save(section, list)
    return found
end function

sub st_listClear(section as string)
    st_save(section, [])
end sub

' Favorites (refs of channels, movies, series).
function st_isFavorite(ref as string) as boolean
    return st_listHas("favorites", ref)
end function

' Turns a favorite on or off; returns whether it is a favorite now. info holds short extra keys
' kept with the entry, e.g. { g: groupIndex } (the group file that holds the item).
function st_toggleFavorite(ref as string, name as string, info = invalid as dynamic) as boolean
    if st_listRemove("favorites", ref) then return false
    st_listPut("favorites", u_merge(info, { r: ref, n: name }))
    return true
end function

' Recently watched live channels, newest first.
function st_history() as object
    return st_newestFirst(st_load("history"))
end function

' info as for st_toggleFavorite ({ g: groupIndex }).
sub st_addHistory(ref as string, name as string, info = invalid as dynamic)
    st_listPut("history", u_merge(info, { r: ref, n: name }))
end sub

' VOD resume points. info holds short extra keys the caller needs back (e.g. { s: seriesRef,
' e: "S1 E2" }). Doesn't flush: call st_flush() when playback ends.
sub st_setPosition(ref as string, name as string, position as integer, duration as integer, info = invalid as dynamic)
    e = u_merge(info, { r: ref, n: name, p: position, d: duration })
    st_listPut("positions", e, false)
end sub

' { r, n, t, p (s), d (s), ... } or invalid.
function st_position(ref as string) as dynamic
    return st_listFind("positions", ref)
end function

sub st_clearPosition(ref as string)
    st_listRemove("positions", ref)
end sub

' Resume points with a position and not watched, newest first.
function st_continueWatching() as object
    out = []
    for each e in st_positionsNewestFirst()
        if u_num(e.p) > 0 and not st_isWatched(e.r) then out.Push(e)
    end for
    return out
end function

function st_positionsNewestFirst() as object
    return st_newestFirst(st_load("positions"))
end function

' My List (movies and series).
function st_inMyList(ref as string) as boolean
    return st_listHas("mylist", ref)
end function

function st_toggleMyList(ref as string, name as string) as boolean
    if st_listRemove("mylist", ref) then return false
    st_listPut("mylist", { r: ref, n: name })
    return true
end function

' Watched movies and episodes (refs only, stored compactly).
function st_isWatched(ref as string) as boolean
    for each r in st_load("watched")
        if r = ref then return true
    end for
    return false
end function

sub st_setWatched(ref as string, on as boolean)
    list = []
    for each r in st_load("watched")
        if r <> ref then list.Push(r)
    end for
    if on then
        while list.Count() >= st_caps().watched
            list.Shift()
        end while
        list.Push(ref)
    end if
    st_save("watched", list)
end sub

' Marks many refs at once (a season, a series) with one registry write and flush.
sub st_setWatchedMany(refs as object, on as boolean)
    drop = {}
    for each r in refs
        drop[r] = true
    end for
    list = []
    for each r in st_load("watched")
        if not drop.DoesExist(r) then list.Push(r)
    end for
    if on then
        for each r in refs
            list.Push(r)
        end for
        while list.Count() > st_caps().watched
            list.Shift()
        end while
    end if
    st_save("watched", list)
end sub

' Parental locks and hidden items. Keys are refs or any other short key Parental.brs makes
' (e.g. a group key). st_setLocked returns false when 100 locks exist.
function st_isLocked(key as string) as boolean
    return st_listHas("locks", key)
end function

function st_setLocked(key as string, name as string, on as boolean) as boolean
    if not on then
        st_listRemove("locks", key)
        return true
    end if
    if st_listHas("locks", key) then return true
    return st_listPut("locks", { r: key, n: name })
end function

function st_isHidden(key as string) as boolean
    return st_listHas("hidden", key)
end function

sub st_setHidden(key as string, name as string, on as boolean)
    if on then
        st_listPut("hidden", { r: key, n: name })
    else
        st_listRemove("hidden", key)
    end if
end sub

' ---- size, flush, reset ------------------------------------------------------------------------

' Registry bytes per section plus total: { sources: n, ..., total: n }.
function st_usage() as object
    out = { total: 0 }
    for each section in st_sections()
        st_load(section)
        bytes = m.stCache[section].bytes
        out[section] = bytes
        out.total = out.total + bytes
    end for
    return out
end function

' A section's registry cost: section name, a 2-byte header, the key "v" and the value.
function st_bytesOf(section as string, text as string) as integer
    if text = "" then return 0
    return Len(section) + 2 + 1 + u_byteLen(text)
end function

' true when the last setter was refused for space, so the caller says storage is full rather
' than "8 sources" or "100 locks".
function st_isFull() as boolean
    return m.stFull = true
end function

' Commits writes to flash (the registry delays them until a flush).
sub st_flush()
    if m.stFakeRegistry <> invalid then return
    reg = CreateObject("roRegistry")
    reg.Flush()
end sub

' Forgets everything (Settings, Data, Reset).
sub st_clearAll()
    for each section in st_sections()
        st_save(section, st_emptyOf(section), false)
    end for
    st_flush()
end sub

' ---- internals ---------------------------------------------------------------------------------

' A section's decoded value, from this component's cache while no write has happened anywhere
' since (m.global.storeChanged.stamp unchanged).
function st_load(section as string) as object
    if m.stCache = invalid then m.stCache = {}
    token = st_token()
    entry = m.stCache.Lookup(section)
    if type(entry) = "roAssociativeArray" and entry.token = token then return entry.data
    text = st_regRead(section)
    data = st_decode(section, text)
    m.stCache[section] = { token: token, data: data, text: text, bytes: st_bytesOf(section, text) }
    return data
end function

function st_save(section as string, data as object, flush = true as boolean) as boolean
    m.stFull = false
    if st_isFixed(section) then
        ' Sources, settings and locks never drop: refuse a write that leaves the lists too little.
        fixed = st_bytesOf(section, st_encode(section, data))
        for each other in ["sources", "settings", "locks"]
            if other <> section then
                st_load(other)
                fixed = fixed + m.stCache[other].bytes
            end if
        end for
        if fixed > st_budget() - st_listReserve() then
            print "Store: "; section; " refused, storage full"
            m.stFull = true
            return false
        end if
    end if
    ' Room first, so the registry has space for the write.
    data = st_makeRoom(section, data)
    before = st_token()
    if not st_writeSection(section, data) then
        print "Store: "; section; " not written, the registry refused it"
        m.stFull = true
        return false
    end if
    if flush then st_flush()
    stamp = u_uid("w")
    for each k in m.stCache
        if m.stCache[k].token = before then m.stCache[k].token = stamp
    end for
    if m.stPinClock <> invalid then m.stPinned = stamp
    g = m.global
    if g <> invalid then
        if g.hasField("storeChanged") then g.storeChanged = { section: section, stamp: stamp }
        if section = "sources" and g.hasField("sourcesChanged") then g.sourcesChanged = g.sourcesChanged + 1
    end if
    return true
end function

' Writes a section and caches it; false (and nothing cached) when the registry refuses the write.
function st_writeSection(section as string, data as object) as boolean
    text = st_encode(section, data)
    if not st_regWrite(section, text) then return false
    if m.stCache = invalid then m.stCache = {}
    m.stCache[section] = { token: st_token(), data: data, text: text, bytes: st_bytesOf(section, text) }
    return true
end function

' Makes room for writing `data` to `section`: while the total with it is over budget, drops the
' oldest entries in eviction order, from the stored lists and from `data` itself (which keeps at
' least its newest entry, the one the caller added). Each round drops about as many entries as
' the excess needs, judged by the list's average entry size. Returns the data to write.
function st_makeRoom(section as string, data as object) as object
    newBytes = st_bytesOf(section, st_encode(section, data))
    st_load(section)
    total = st_usage().total - m.stCache[section].bytes + newBytes
    guard = 0
    while total > st_budget() and guard < 100
        guard = guard + 1
        dropped = false
        for each name in st_evictionOrder()
            if name = section then
                list = data
                minLeft = 1
                bytes = newBytes
            else
                list = st_load(name)
                minLeft = 0
                bytes = m.stCache[name].bytes
            end if
            if list.Count() > minLeft then
                n = (total - st_budget()) \ u_clamp(bytes \ list.Count(), 1, 100000) + 1
                n = u_clamp(n, 1, list.Count() - minLeft)
                copy = []
                for i = n to list.Count() - 1
                    copy.Push(list[i])
                end for
                if name = section then
                    data = copy
                    newBytes = st_bytesOf(section, st_encode(section, data))
                    total = total - bytes + newBytes
                else
                    st_writeSection(name, copy)
                    total = total - bytes + m.stCache[name].bytes
                end if
                dropped = true
                exit for
            end if
        end for
        if not dropped then exit while
    end while
    return data
end function

' Pins the change token for a worker task's request (see the top of this file): read now, then
' at most once a second.
sub st_pin()
    m.stPinClock = CreateObject("roTimespan")
    m.stPinned = st_liveToken()
    m.parPinClock = invalid
end sub

function st_isPinned() as boolean
    return m.stPinClock <> invalid
end function

function st_token() as string
    if m.stPinClock = invalid then return st_liveToken()
    if m.stPinClock.TotalMilliseconds() >= 1000 then
        m.stPinned = st_liveToken()
        m.stPinClock.Mark()
    end if
    return m.stPinned
end function

function st_liveToken() as string
    g = m.global
    if g = invalid then return ""
    if not g.hasField("storeChanged") then return ""
    v = g.storeChanged
    if type(v) <> "roAssociativeArray" then return ""
    return u_str(v.stamp)
end function

function st_emptyOf(section as string) as object
    if section = "settings" then return {}
    return []
end function

function st_copyList(list as object) as object
    out = []
    for each e in list
        out.Push(e)
    end for
    return out
end function

function st_encode(section as string, data as object) as string
    if section = "watched" then return st_encodeWatched(data)
    if data.Count() = 0 then return ""
    return FormatJson(data)
end function

function st_decode(section as string, text as string) as object
    if section = "watched" then return st_decodeWatched(text)
    if text = "" then return st_emptyOf(section)
    v = ParseJson(text)
    if section = "settings" then
        if type(v) = "roAssociativeArray" then return v
        return {}
    end if
    if type(v) <> "roArray" then return []
    return v
end function

' Watched refs as text: line 1 holds the distinct "sourceId|kind|" prefixes separated by tabs,
' then one line per ref: prefix index, tab, id. Oldest first.
function st_encodeWatched(refs as object) as string
    if refs.Count() = 0 then return ""
    prefixes = []
    index = {}
    lines = []
    for each r in refs
        p = st_refPrefix(r)
        i = index.Lookup(p)
        if type(i) <> "roInt" and type(i) <> "Integer" and type(i) <> "roInteger" then
            i = prefixes.Count()
            prefixes.Push(p)
            index[p] = i
        end if
        lines.Push(i.ToStr() + Chr(9) + Mid(r, Len(p) + 1))
    end for
    return u_join(prefixes, Chr(9)) + Chr(10) + u_join(lines, Chr(10))
end function

function st_decodeWatched(text as string) as object
    out = []
    if text = "" then return out
    lines = text.Split(Chr(10))
    prefixes = lines[0].Split(Chr(9))
    for i = 1 to lines.Count() - 1
        line = lines[i]
        tabAt = Instr(1, line, Chr(9))
        if tabAt > 1 then
            p = Val(Left(line, tabAt - 1))
            if p >= 0 and p < prefixes.Count() then out.Push(prefixes[p] + Mid(line, tabAt + 1))
        end if
    end for
    return out
end function

' "s1|episode|" for "s1|episode|123": everything up to and with the second "|".
function st_refPrefix(ref as string) as string
    a = Instr(1, ref, "|")
    if a = 0 then return ""
    b = Instr(a + 1, ref, "|")
    if b = 0 then return ""
    return Left(ref, b)
end function

function st_regRead(section as string) as string
    if m.stFakeRegistry <> invalid then
        v = m.stFakeRegistry.Lookup(section)
        if u_isString(v) then return v
        return ""
    end if
    reg = CreateObject("roRegistrySection", section)
    if reg = invalid then return st_noRegistry()
    if reg.Exists("v") then return reg.Read("v")
    return ""
end function

' false when the registry refuses the write (it is full). The test registry refuses past
' st_deviceLimit() as a device does.
function st_regWrite(section as string, text as string) as boolean
    if m.stFakeRegistry <> invalid then
        if text = "" then
            m.stFakeRegistry.Delete(section)
            return true
        end if
        total = st_bytesOf(section, text)
        for each k in m.stFakeRegistry
            if k <> section then total = total + st_bytesOf(k, m.stFakeRegistry[k])
        end for
        if total > st_deviceLimit() then return false
        m.stFakeRegistry[section] = text
        return true
    end if
    reg = CreateObject("roRegistrySection", section)
    if reg = invalid then
        st_noRegistry()
        return false
    end if
    if text = "" then
        reg.Delete("v")
        return true
    end if
    return reg.Write("v", text) = true
end function

' Older firmware refused roRegistrySection on the render thread. Should a device do that, the
' store reads empty instead of crashing and says so once in the debug console.
function st_noRegistry() as string
    if m.stWarned <> true then
        print "Store: roRegistrySection unavailable on this thread"
        m.stWarned = true
    end if
    return ""
end function
