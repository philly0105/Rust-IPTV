' Epg.brs (prefix epg_, owner: epg): guide data and guide maths (design.md, Guide). EpgTask calls
' the op functions; screens call the pure helpers. epg_send / epg_cancel belong to EpgClient.brs:
' don't define them here. Needs Util.brs, Model.brs, Cache.brs, Http.brs and Xmltv.brs.
'
' Where guide data comes from, per source:
'   XMLTV, when the source has one (epgUrl, which M3U sync fills from url-tvg / x-tvg-url and may
'   list several addresses separated by commas; Xtream xmltv.php only when source.xtreamXmltv is
'   true, which EpgTask copies from the setting). epg_ingest downloads it, parses it in chunks and
'   keeps only the source's channels and now - 1 day .. now + 3 days, one file per channel under
'   cache_epgDir(sourceId)/{gen}/, with index.json naming the current generation. Refreshed every
'   12 hours.
'   Otherwise provider listings, one channel at a time through `fetcher` (EpgTask sends the
'   Catalog worker's shortEpg op), cached per channel for 6 hours in p-{channelId}.json.
'
' Op functions (worker thread only; downloads only through Http.brs):
'   epg_range(source, channels, fromSec, toSec, opts?) -> { ok, data: { channelId: [Programme] } }
'       channels: [Channel]; programmes overlapping fromSec..toSec, sorted by start.
'       opts { fetch (default true), fetchMax (default 12), fetcher, now }: with fetch false, or past
'       fetchMax fetches, a channel with no cached listing is left out of data; ask again with fetch
'       true for it. A channel present with [] has no guide.
'   epg_nowNext(source, channels, nowSec, opts?) -> { ok, data: { channelId: { now, next } } }
'   epg_ingest(source, force, progress) -> { ok, data: { channels, programmes } }
'       a no-op ({ skipped: true }) for a source without XMLTV; skips a fresh guide unless force.
'       progress.report(stage, done, total): stage "prepare", "download", "parse" (bytes), "save".
' Pure helpers (any thread):
'   epg_nowNextOf(programmes, nowSec) -> { now, next } (each Programme or invalid)
'   epg_progress(programme, nowSec) -> 0..1 through the programme
'   epg_when(programme, nowSec) -> "past" | "now" | "future"
'   epg_canCatchUp(channel, programme, nowSec) -> true when the channel archives and the programme
'       has started (airing or ended) inside the archive window (archiveDays; 0 = no limit known)
'   epg_window(nowSec, hours) -> { from, to }: from is the local half hour now falls in
'   epg_cells(programmes, from, to, tz) -> [{ s, e, p }] covering from..to: programmes clipped to
'       it, gaps as 30-minute filler cells (p invalid)
'   epg_cellAt(cells, t), epg_followView(...), epg_scrollTop(...): guide grid navigation maths
'   epg_xmltvUrls(source) -> the XMLTV addresses of a source ([] when it has none)

' ---- constants -----------------------------------------------------------------------------------

' Guide columns are half hours.
function epg_slot() as integer
    return 1800
end function

' How far back and ahead guide data is kept.
function epg_pastSec() as integer
    return 86400
end function

function epg_futureSec() as integer
    return 3 * 86400
end function

' An XMLTV guide is refreshed after 12 hours, a provider listing after 6 (an empty one after 1).
function epg_xmltvMaxAge() as integer
    return 43200
end function

function epg_listingMaxAge() as integer
    return 21600
end function

function epg_emptyListingMaxAge() as integer
    return 3600
end function

' A failed automatic guide download is tried again after this long.
function epg_retryAfter() as integer
    return 1800
end function

' Bytes of XMLTV read per chunk (tests set m.epgChunkSize smaller).
function epg_chunkSize() as integer
    if m.epgChunkSize <> invalid then return m.epgChunkSize
    return 262144
end function

' ---- time maths ----------------------------------------------------------------------------------

' The device's local offset from UTC at `sec`, in seconds (east positive).
function epg_tzOffset(sec as integer) as integer
    dt = CreateObject("roDateTime")
    dt.FromSeconds(sec)
    dt.ToLocalTime()
    return dt.AsSeconds() - sec
end function

' The start of the local half hour holding `sec` (tz = local offset in seconds), so +05:45 zones
' get :00 and :30 columns too.
function epg_slotFloor(sec as integer, tz as integer) as integer
    shifted = sec + tz
    r = shifted mod epg_slot()
    if r < 0 then r = r + epg_slot()
    return sec - r
end function

function epg_window(nowSec as integer, hours as integer) as object
    return epg_windowAt(nowSec, hours, epg_tzOffset(nowSec))
end function

function epg_windowAt(nowSec as integer, hours as integer, tz as integer) as object
    start = epg_slotFloor(nowSec, tz)
    return { from: start, to: start + hours * 3600 }
end function

' The span guide data covers: now - 1 day .. now + 3 days.
function epg_dataWindow(nowSec as integer) as object
    return { from: nowSec - epg_pastSec(), to: nowSec + epg_futureSec() }
end function

' ---- programmes ----------------------------------------------------------------------------------

function epg_when(p as object, nowSec as integer) as string
    if p.stop <= nowSec then return "past"
    if p.start <= nowSec then return "now"
    return "future"
end function

function epg_nowNextOf(programmes as object, nowSec as integer) as object
    out = { now: invalid, next: invalid }
    for each p in u_arr(programmes)
        if out.now = invalid and p.start <= nowSec and p.stop > nowSec then
            out.now = p
        else if p.start > nowSec then
            if out.next = invalid or p.start < out.next.start then out.next = p
        end if
    end for
    return out
end function

function epg_progress(programme as object, nowSec as integer) as float
    if programme = invalid then return 0
    return u_fraction(nowSec - programme.start, programme.stop - programme.start)
end function

' Catch-up plays ended and airing programmes inside the channel's archive window (`canCatchUp` in
' src/features/live/lib/epgTime.ts); a future programme never.
function epg_canCatchUp(channel as object, programme as object, nowSec as integer) as boolean
    if channel = invalid or programme = invalid then return false
    if not u_bool(channel.archive) then return false
    if programme.start > nowSec then return false
    window = mdl_archiveSecs(channel)
    if window > 0 and programme.start < nowSec - window then return false
    return true
end function

' Programmes with numeric times, stop after start, sorted by start, one per start time.
function epg_normalize(list as dynamic) as object
    clean = []
    for each p in u_arr(list)
        if type(p) = "roAssociativeArray" then
            s = u_num(p.start)
            e = u_num(p.stop)
            if e > s and s > 0 then clean.Push({ start: s, stop: e, title: u_text(p.title), desc: u_text(p.desc) })
        end if
    end for
    clean.SortBy("start")
    out = []
    for each p in clean
        n = out.Count()
        if n = 0 then
            out.Push(p)
        else if out[n - 1].start <> p.start then
            out.Push(p)
        else if p.stop > out[n - 1].stop then
            ' Two programmes at one time (two guides, or a repeat): the longer one stays.
            out[n - 1] = p
        end if
    end for
    return out
end function

' The programmes of a sorted list overlapping from..to.
function epg_between(list as object, fromSec as integer, toSec as integer) as object
    out = []
    for each p in list
        if p.start >= toSec then exit for
        if p.stop > fromSec then out.Push(p)
    end for
    return out
end function

' ---- grid maths ----------------------------------------------------------------------------------

' Cells covering from..to for one guide row: each programme clipped to the span (overlaps trimmed,
' like layoutBlocks in epgTime.ts), the gaps cut into filler cells at half-hour boundaries so focus
' always has somewhere to go. Cell { s, e, p } with p the Programme or invalid for filler.
' `programmes` may be invalid (nothing loaded): the row is all filler.
function epg_cells(programmes as dynamic, fromSec as integer, toSec as integer, tz as integer) as object
    out = []
    cursor = fromSec
    for each p in u_arr(programmes)
        if p.start >= toSec then exit for
        if p.stop > cursor then
            s = p.start
            if s < cursor then s = cursor
            if s > cursor then epg_fillGap(out, cursor, s, tz)
            e = p.stop
            if e > toSec then e = toSec
            out.Push({ s: s, e: e, p: p })
            cursor = e
        end if
    end for
    if cursor < toSec then epg_fillGap(out, cursor, toSec, tz)
    return out
end function

sub epg_fillGap(out as object, fromSec as integer, toSec as integer, tz as integer)
    t = fromSec
    while t < toSec
        nxt = epg_slotFloor(t, tz) + epg_slot()
        if nxt > toSec then nxt = toSec
        out.Push({ s: t, e: nxt, p: invalid })
        t = nxt
    end while
end sub

' The index of the cell holding time t (the first or last cell when t is outside), -1 for none.
function epg_cellAt(cells as object, t as integer) as integer
    n = cells.Count()
    if n = 0 then return -1
    for i = 0 to n - 1
        if t < cells[i].e then return i
    end for
    return n - 1
end function

' Where the visible time span should start after focus moved to a cell s..e: unchanged while the
' cell shows at least 15 minutes, else the half hour the cell starts in. Clamped to
' minStart..maxStart.
function epg_followView(viewStart as integer, span as integer, s as integer, e as integer, minStart as integer, maxStart as integer, tz as integer) as integer
    v = viewStart
    shown = e
    if shown > v + span then shown = v + span
    startShown = s
    if startShown < v then startShown = v
    if shown - startShown < 900 and (s >= v + span - 900 or e <= v + 900) then v = epg_slotFloor(s, tz)
    if v > maxStart then v = maxStart
    if v < minStart then v = minStart
    return v
end function

' The first visible row after focus moved to row `focusRow`: unchanged while focus is on screen,
' else scrolled just enough, never past the ends.
function epg_scrollTop(focusRow as integer, topRow as integer, rows as integer, count as integer) as integer
    t = topRow
    if focusRow < t then t = focusRow
    if focusRow > t + rows - 1 then t = focusRow - rows + 1
    maxTop = count - rows
    if maxTop < 0 then maxTop = 0
    if t > maxTop then t = maxTop
    if t < 0 then t = 0
    return t
end function

' ---- sources -------------------------------------------------------------------------------------

' The XMLTV addresses of a source: epgUrl (several may be separated by commas), else for Xtream
' {server}/xmltv.php when source.xtreamXmltv is true. Only http(s) addresses count.
function epg_xmltvUrls(source as object) as object
    out = []
    seen = {}
    for each part in u_str(source.epgUrl).Split(",")
        url = part.Trim()
        low = LCase(url)
        if (u_startsWith(low, "http://") or u_startsWith(low, "https://")) and not seen.DoesExist(url) then
            out.Push(url)
            seen[url] = true
        end if
    end for
    if out.Count() = 0 and u_str(source.type) = "xtream" and u_bool(source.xtreamXmltv) then
        server = u_str(source.server).Trim()
        while Right(server, 1) = "/"
            server = Left(server, Len(server) - 1)
        end while
        if server <> "" and Instr(1, server, "://") = 0 then server = "http://" + server
        user = u_str(source.username).Trim()
        if server <> "" and user <> "" then out.Push(server + "/xmltv.php?username=" + u_encode(user) + "&password=" + u_encode(u_str(source.password)))
    end if
    return out
end function

' A short key for a list of addresses (so a changed address refreshes the guide) that doesn't
' keep the address itself: credentials stay out of the cache.
' (Adler-32 by hand: GetCRC32 can pass 2^31, which the interpreter can't show.)
function epg_urlKey(urls as object) as string
    ba = CreateObject("roByteArray")
    ba.FromAsciiString(u_join(urls, " "))
    a = 1
    b = 0
    for each byte in ba
        a = (a + byte) mod 65521
        b = (b + a) mod 65521
    end for
    return b.ToStr() + "-" + a.ToStr()
end function

function epg_isFresh(index as dynamic, nowSec as integer) as boolean
    if type(index) <> "roAssociativeArray" then return false
    at = u_num(index.at)
    return at > 0 and nowSec - at < epg_xmltvMaxAge() and nowSec - at > -3600
end function

' true when the source has XMLTV and no fresh guide for its current addresses.
function epg_needsIngest(source as object, nowSec as integer) as boolean
    urls = epg_xmltvUrls(source)
    if urls.Count() = 0 then return false
    idx = epg_readIndex(source.id)
    if idx = invalid then return true
    return not epg_isFresh(idx, nowSec) or u_str(idx.urlKey) <> epg_urlKey(urls)
end function

' A channel's tvg-shift (hours, may be fractional or signed: "1", "+1.5", "-2", "0,5") in seconds;
' 0 when unusable or beyond 24 hours (parse_shift in iptv-core's epg/query.rs).
function epg_shiftSecs(v as dynamic) as integer
    s = u_text(v).Trim().Replace(",", ".")
    if Left(s, 1) = "+" then s = Mid(s, 2)
    if s = "" then return 0
    for i = 1 to Len(s)
        if Instr(1, "-.0123456789", Mid(s, i, 1)) = 0 then return 0
    end for
    hours = Val(s)
    if hours > 24 or hours < -24 then return 0
    secs = hours * 3600
    if secs >= 0 then return Int(secs + 0.5)
    return -Int(-secs + 0.5)
end function

' The programmes moved by `secs` (a new list; the same list when secs is 0).
function epg_shift(programmes as object, secs as integer) as object
    if secs = 0 then return programmes
    out = []
    for each p in programmes
        q = u_copy(p)
        q.start = u_num(p.start) + secs
        q.stop = u_num(p.stop) + secs
        out.Push(q)
    end for
    return out
end function

' ---- ops (worker thread) -------------------------------------------------------------------------

function epg_range(source as object, channels as object, fromSec as integer, toSec as integer, opts = invalid as dynamic) as object
    o = u_aa(opts)
    fetch = true
    if o.DoesExist("fetch") then fetch = u_bool(o.fetch)
    fetchMax = 12
    if u_num(o.fetchMax) > 0 then fetchMax = u_num(o.fetchMax)
    now = u_num(o.now)
    if now <= 0 then now = u_nowSec()
    out = {}

    idx = invalid
    if epg_xmltvUrls(source).Count() > 0 then idx = epg_readIndex(source.id)
    if idx <> invalid then
        for each ch in u_arr(channels)
            id = u_text(u_aa(ch).id)
            if id <> "" then
                list = epg_shift(epg_xmltvList(source.id, idx, ch), epg_shiftSecs(u_aa(ch).tvgShift))
                out[id] = epg_between(list, fromSec, toSec)
            end if
        end for
        return { ok: true, data: out }
    end if

    ' An M3U source has no provider listings: only XMLTV.
    noListings = u_str(source.type) = "m3u"
    fetched = 0
    for each ch in u_arr(channels)
        c = u_aa(ch)
        id = u_text(c.id)
        if id <> "" then
            if noListings then
                out[id] = []
            else
                r = epg_listing(source, c, now, fetch and fetched < fetchMax, o.fetcher)
                if r <> invalid then
                    if r.fetched = true then fetched = fetched + 1
                    if r.ok = true then
                        out[id] = epg_between(r.data, fromSec, toSec)
                    else
                        out[id] = []
                    end if
                end if
            end if
        end if
    end for
    return { ok: true, data: out }
end function

function epg_nowNext(source as object, channels as object, nowSec as integer, opts = invalid as dynamic) as object
    o = u_copy(opts)
    o.now = nowSec
    r = epg_range(source, channels, nowSec, nowSec + 12 * 3600, o)
    out = {}
    for each id in r.data
        out[id] = epg_nowNextOf(r.data[id], nowSec)
    end for
    return { ok: true, data: out }
end function

' A channel's provider listing: from the 6-hour cache, else fetched when `fetch` (fetcher.fetch(
' source, channel) -> { ok, data: [Programme] }). invalid when not cached and not fetched; else
' { ok, data, fetched }. Failures aren't cached, so the next look tries again.
function epg_listing(source as object, channel as object, nowSec as integer, fetch as boolean, fetcher as dynamic) as dynamic
    path = cache_epgDir(source.id) + "/p-" + u_safeName(u_text(channel.id)) + ".json"
    cached = u_readJson(path)
    if epg_listingFresh(cached, nowSec) then return { ok: true, data: u_arr(cached.list), fetched: false }
    if not fetch or type(fetcher) <> "roAssociativeArray" then return invalid
    res = fetcher.fetch(source, channel)
    if type(res) <> "roAssociativeArray" or res.ok <> true then
        err = invalid
        if type(res) = "roAssociativeArray" then err = res.error
        return { ok: false, data: [], error: err, fetched: true }
    end if
    list = epg_normalize(res.data)
    u_writeJson(path, { at: nowSec, list: list })
    return { ok: true, data: list, fetched: true }
end function

' A cached listing is good for 6 hours while it still has programmes ahead, an empty one for 1.
function epg_listingFresh(cached as dynamic, nowSec as integer) as boolean
    if type(cached) <> "roAssociativeArray" then return false
    age = nowSec - u_num(cached.at)
    if age < 0 then return false
    list = u_arr(cached.list)
    if list.Count() = 0 then return age < epg_emptyListingMaxAge()
    if age >= epg_listingMaxAge() then return false
    return u_num(list[list.Count() - 1].stop) > nowSec
end function

' ---- XMLTV storage -------------------------------------------------------------------------------

' The source's guide index { at, gen, urlKey, from, to, ids: { xmltvId: true }, names: { nameKey:
' xmltvId }, channels, programmes } or invalid. Kept in memory per worker; a guide whose folder
' vanished (the cache was cleared) reads as missing.
function epg_readIndex(sourceId as string) as dynamic
    if m.epgIndexes = invalid then m.epgIndexes = {}
    root = cache_epgDir(sourceId)
    idx = m.epgIndexes.Lookup(sourceId)
    if type(idx) <> "roAssociativeArray" then
        idx = u_readJson(root + "/index.json")
        if type(idx) <> "roAssociativeArray" then return invalid
        if type(idx.ids) <> "roAssociativeArray" then idx.ids = {}
        if type(idx.names) <> "roAssociativeArray" then idx.names = {}
        m.epgIndexes[sourceId] = idx
    end if
    if not u_fileExists(root + "/" + u_str(idx.gen)) then
        m.epgIndexes.Delete(sourceId)
        return invalid
    end if
    return idx
end function

' The XMLTV id a channel's guide is stored under: its epgId when the guide has it, else the guide
' channel whose display name matches its name; "" for none.
function epg_xmltvIdOf(idx as object, channel as object) as string
    e = LCase(u_text(channel.epgId))
    if e <> "" and idx.ids.DoesExist(e) then return e
    key = xmltv_nameKey(u_text(channel.name))
    if key <> "" and idx.names.DoesExist(key) then return u_str(idx.names[key])
    return ""
end function

' A channel's stored XMLTV programmes (sorted), [] when the guide doesn't have it.
function epg_xmltvList(sourceId as string, idx as object, channel as object) as object
    xid = epg_xmltvIdOf(idx, channel)
    if xid = "" then return []
    ' The memory copy first; the folder exists (epg_readIndex found the generation).
    path = cache_dir(sourceId) + "/epg/" + u_str(idx.gen) + "/" + u_safeName(xid) + ".txt"
    if m.epgMem = invalid then m.epgMem = {}
    hit = m.epgMem.Lookup(path)
    if type(hit) = "roArray" then return hit
    list = epg_normalize(epg_parseLines(u_readText(path)))
    if m.epgMem.Count() >= 300 then m.epgMem = {}
    m.epgMem[path] = list
    return list
end function

' Stored programme lines: start TAB stop TAB title TAB desc.
function epg_formatLines(list as object) as string
    lines = []
    tabChar = Chr(9)
    for each p in list
        lines.Push(p.start.ToStr() + tabChar + p.stop.ToStr() + tabChar + p.title + tabChar + p.desc + Chr(10))
    end for
    return lines.Join("")
end function

function epg_parseLines(text as string) as object
    out = []
    if text = "" then return out
    for each line in text.Split(Chr(10))
        if line <> "" then
            f = line.Split(Chr(9))
            if f.Count() >= 3 then
                desc = ""
                if f.Count() >= 4 then desc = f[3]
                out.Push({ start: Val(f[0], 10), stop: Val(f[1], 10), title: f[2], desc: desc })
            end if
        end if
    end for
    return out
end function

' ---- ingest --------------------------------------------------------------------------------------

function epg_ingest(source as object, force as boolean, progress as object) as object
    urls = epg_xmltvUrls(source)
    if urls.Count() = 0 then return { ok: true, data: { channels: 0, programmes: 0, skipped: true } }
    now = u_nowSec()
    key = epg_urlKey(urls)
    idx = epg_readIndex(source.id)
    if not force and idx <> invalid and epg_isFresh(idx, now) and u_str(idx.urlKey) = key then
        return { ok: true, data: { channels: u_num(idx.channels), programmes: u_num(idx.programmes), fresh: true } }
    end if
    epg_report(progress, "prepare", 0, 0)
    job = epg_beginIngest(source.id, now)
    if job.channelCount = 0 then
        epg_abortIngest(job)
        return { ok: false, error: { code: "notFound", message: "no live channels to match" } }
    end if
    lastError = invalid
    good = 0
    for i = 0 to urls.Count() - 1
        epg_report(progress, "download", i, urls.Count())
        path = job.root + "/download.xml"
        DeleteFile(path)
        res = http_download(urls[i], path, { userAgent: u_str(source.userAgent), timeoutMs: 300000 })
        if res.ok then res = epg_ingestFile(job, path, progress)
        DeleteFile(path)
        if res.ok = true then
            good = good + 1
        else
            lastError = res.error
            print "EpgTask: guide "; (i + 1).ToStr(); " of "; urls.Count().ToStr(); " failed ("; u_str(u_aa(res.error).code); ")"
        end if
    end for
    if good = 0 then
        epg_abortIngest(job)
        if type(lastError) <> "roAssociativeArray" then lastError = { code: "unknown", message: "" }
        return { ok: false, error: lastError }
    end if
    epg_report(progress, "save", 0, 0)
    return epg_commitIngest(job, key)
end function

' A new guide generation for a source: the channels to keep (by epgId and by name key) and an
' empty folder to write into.
function epg_beginIngest(sourceId as string, nowSec as integer) as object
    root = cache_epgDir(sourceId)
    gen = "x" + u_base36(nowSec) + u_randomChars(3)
    job = {
        sourceId: sourceId,
        root: root,
        gen: gen,
        dir: root + "/" + gen,
        ids: {},
        nameKeys: {},
        channelCount: 0,
        fromSec: nowSec - epg_pastSec(),
        toSec: nowSec + epg_futureSec(),
        now: nowSec,
        files: {},
        names: {},
        channels: 0,
        programmes: 0,
        writeFailed: false
    }
    for each g in u_arr(cache_groups(sourceId, "live"))
        for each c in u_arr(cache_items(sourceId, "live", u_num(g.index)))
            job.channelCount = job.channelCount + 1
            e = u_text(c.epgId)
            if e <> "" then job.ids[e] = true
            k = xmltv_nameKey(u_text(c.name))
            if k <> "" then job.nameKeys[k] = true
        end for
    end for
    CreateDirectory(job.dir)
    return job
end function

' Parses one downloaded XMLTV file into the job's folder, in chunks cut after a ">" so no
' character is split.
function epg_ingestFile(job as object, path as string, progress as dynamic) as object
    head = CreateObject("roByteArray")
    if head.ReadFile(path, 0, 2) and head.Count() >= 2 then
        if head[0] = 31 and head[1] = 139 then return { ok: false, error: { code: "gzip", message: "gzip-compressed guide" } }
    end if
    p = xmltv_newParser(job.ids, job.fromSec, job.toSec)
    p.nameKeys = job.nameKeys
    total = epg_fileSize(path)
    size = epg_chunkSize()
    offset = 0
    while true
        ba = CreateObject("roByteArray")
        if not ba.ReadFile(path, offset, size) then exit while
        n = ba.Count()
        if n = 0 then exit while
        if n = size then
            keep = epg_cutPoint(ba)
            while ba.Count() > keep
                ba.Pop()
            end while
        end if
        offset = offset + ba.Count()
        xmltv_feed(p, ba.ToAsciiString())
        if p.count >= 2000 then epg_writeTaken(job, xmltv_take(p))
        epg_report(progress, "parse", offset, total)
        if p.error <> invalid or n < size then exit while
    end while
    fin = xmltv_finish(p)
    if not fin.ok then return fin
    epg_writeTaken(job, fin.data)
    if job.writeFailed then return { ok: false, error: { code: "storage", message: "guide write failed" } }
    for each id in p.byName
        lid = LCase(id)
        if job.files.DoesExist(lid) then job.names[p.byName[id]] = lid
    end for
    job.channels = job.channels + p.channels
    return { ok: true }
end function

' How many bytes of a full chunk to parse now: through its last ">", else its last ASCII byte.
function epg_cutPoint(ba as object) as integer
    n = ba.Count()
    k = n - 1
    while k >= 0
        if ba[k] = 62 then return k + 1
        k = k - 1
    end while
    k = n - 1
    while k >= 0
        if ba[k] < 128 then return k + 1
        k = k - 1
    end while
    return n
end function

' Appends kept programmes to their channel files ({gen}/{xmltvId}.txt, ids lowercased).
sub epg_writeTaken(job as object, out as object)
    for each ch in out
        list = out[ch]
        if list.Count() > 0 then
            lid = LCase(ch)
            fname = job.dir + "/" + u_safeName(lid) + ".txt"
            ba = CreateObject("roByteArray")
            ba.FromAsciiString(epg_formatLines(list))
            if job.files.DoesExist(lid) then
                written = ba.AppendFile(fname)
            else
                written = ba.WriteFile(fname)
            end if
            if not written then job.writeFailed = true
            job.files[lid] = true
            job.programmes = job.programmes + list.Count()
        end if
    end for
end sub

' Swaps the new generation in: index.json points at it, older generations go.
function epg_commitIngest(job as object, urlKey as string) as object
    index = {
        at: job.now,
        gen: job.gen,
        urlKey: urlKey,
        from: job.fromSec,
        to: job.toSec,
        ids: job.files,
        names: job.names,
        channels: job.files.Count(),
        programmes: job.programmes
    }
    if not u_writeJson(job.root + "/index.json", index) then
        epg_abortIngest(job)
        return { ok: false, error: { code: "storage", message: "guide index write failed" } }
    end if
    for each name in ListDir(job.root)
        if Left(name, 1) = "x" and name <> job.gen then cache_deleteTree(job.root + "/" + name)
    end for
    if m.epgIndexes = invalid then m.epgIndexes = {}
    m.epgIndexes[job.sourceId] = index
    m.epgMem = {}
    print "EpgTask: guide saved, channels="; index.channels; " programmes="; index.programmes
    return { ok: true, data: { channels: index.channels, programmes: index.programmes } }
end function

sub epg_abortIngest(job as object)
    cache_deleteTree(job.dir)
end sub

' A file's size in bytes, 0 when unknown (the interpreter has no roFileSystem: tests set
' m.epgNoFileSystem).
function epg_fileSize(path as string) as integer
    if m.epgNoFileSystem = true then return 0
    fs = CreateObject("roFileSystem")
    if fs = invalid then return 0
    st = fs.Stat(path)
    if type(st) <> "roAssociativeArray" then return 0
    return u_num(st.size)
end function

sub epg_report(progress as dynamic, stage as string, done as integer, total as integer)
    if type(progress) = "roAssociativeArray" then progress.report(stage, done, total)
end sub
