' M3u.brs (prefix m3u_, owner: m3u): M3U playlists. A port of crates/iptv-core/src/m3u
' (parser.rs, importer.rs, series.rs) and the archive URL builder of
' crates/iptv-core/src/catchup/m3u.rs (shared cases: tests/fixtures/m3u/catchup-url-cases.json, a
' copy of fixtures/catchup-url-cases.json). Runs on the Catalog worker only. Needs Util.brs,
' Model.brs, Cache.brs, Store.brs, Http.brs. Never prints URLs, names or headers: ids and counts
' only.
'
'   m3u_sync(source, progress) -> { ok, data: { counts: { live, movie, series } } }
'       Downloads source.url to tmp: (http_download, with source.userAgent) and parses it in
'       64 KB chunks read with roByteArray.ReadFile(path, offset, length), each cut at its last
'       line-break byte, so a 100k-line playlist never sits in memory as one string. Parsed items
'       are spooled to tmp: files per group; the catalog is then written group by group through
'       Cache.brs (cache_beginSync / cache_putGroups / cache_putItems / cache_commit). An empty
'       playlist keeps the previous catalog. The header's url-tvg / x-tvg-url / tvg-url becomes
'       source.epgUrl when the user left it empty (source.epgAuto holds m3u_hash8 of the URL the
'       playlist set, so a later playlist URL replaces it but a URL the user typed never is).
'       Progress: "connect" while downloading, "live" while parsing (done/total in KB of the
'       file, total 0 when unknown), then "movie" and "series" (groups written / groups).
'   m3u_movieInfo(source, id) -> MovieInfo with empty fields (playlists carry no plot or cast).
'   m3u_seriesInfo(source, id) -> SeriesInfo with the seasons grouped at sync time.
'   m3u_streamUrl(source, args) -> { url, format, headers }, built without a request: the entry's
'       URL, its headers over the source's user agent, the format from #KODIPROP
'       inputstream.adaptive.manifest_type or else u_streamFormat(url). args.start (unix s) and
'       args.duration (s) on a live channel build the catch-up URL (m3u_catchupUrl).
'   m3u_account(source) -> {} (playlists have no account).  m3u_shortEpg(source, channel) -> [].
'
' What a sync writes beyond the design's catalog files:
'   Channel  + catchup { type, source } when the channel archives (archive is true only when
'            m3u_catchupMode can build its URL), radio (true for radio="true"), tvgShift (tvg-shift,
'            the header's as default), fmt ("dash" | "hls" from #KODIPROP), headers.
'   Movie    + headers, fmt.
'   Series   + ef: the index n of the "episode-g-{n}.json" file holding its seasons (written with
'            cache_putItems(w, "episode", n, [{ id: seriesId, seasons }]), about 1500 episodes a
'            file). Series ids are the series group's id (8 hex) followed by 8 hex of the show,
'            so m3u_seriesInfo finds the group without a scan.
' Ids: groups m3u_hash8(group-title); channels and movies m3u_hash16(url + LF + name) (the
' desktop's item_id), with "#n" rehashes for exact duplicates; episodes hash their season and
' episode numbers (or name) with the series id, never the URL, so rotating tokens keep them.
'
' Tests set m.m3uNoNative = true: the interpreter has no roEVPDigest or roFileSystem, so hashes
' use a pure BrightScript fallback and file sizes read as unknown.

' ---- provider entry points ---------------------------------------------------------------------

function m3u_sync(source as object, progress as object) as object
    url = u_str(source.url).Trim()
    if url = "" then return m3u_error("format", "no playlist address")
    m3u_report(progress, "connect", 0, 0)
    dir = m3u_workDir(source.id)
    cache_deleteTree(dir)
    CreateDirectory(dir)
    path = dir + "/playlist.m3u"
    opts = { timeoutMs: m3u_downloadTimeoutMs() }
    ua = u_str(source.userAgent).Trim()
    if ua <> "" then opts["userAgent"] = ua
    ' Ticks while the download runs, so the worker keeps answering cached reads.
    if type(progress) = "roAssociativeArray" then opts["progress"] = progress
    res = http_download(url, path, opts)
    if not res.ok then
        cache_deleteTree(dir)
        print "M3u: download failed ("; u_str(u_aa(res.error).code); ")"
        if type(res.error) = "roAssociativeArray" then return { ok: false, error: res.error }
        return m3u_error("network", "download failed")
    end if
    out = m3u_importFile(source, path, dir, progress, m3u_chunkSize())
    cache_deleteTree(dir)
    return out
end function

' Playlists carry no plot, cast or artwork beyond the poster on the Movie item.
function m3u_movieInfo(source as object, id as string) as object
    return { ok: true, data: { plot: "", cast: "", director: "", genre: "", backdrop: "", duration: 0, rating: "", year: "" } }
end function

' The seasons stored at sync time (see the header). notFound when the series left the playlist.
function m3u_seriesInfo(source as object, id as string) as object
    gid = Left(id, 8)
    groups = cache_groups(source.id, "series")
    if groups = invalid then return m3u_error("notFound", "no catalog")
    for each g in groups
        if u_text(g.id) = gid then
            items = cache_items(source.id, "series", u_num(g.index))
            for each item in u_arr(items)
                if u_text(item.id) = id then
                    for each entry in u_arr(cache_items(source.id, "episode", u_num(item.ef)))
                        if u_text(entry.id) = id then
                            data = { plot: "", cast: "", genre: "", backdrop: "", year: u_text(item.year), rating: "", seasons: u_arr(entry.seasons) }
                            return { ok: true, data: data }
                        end if
                    end for
                    return m3u_error("notFound", "no episodes")
                end if
            end for
        end if
    end for
    return m3u_error("notFound", "no such series")
end function

' args { kind, item, start?, duration? } -> { url, format, headers }. No request (the worker answers
' it during a sync).
function m3u_streamUrl(source as object, args as object) as object
    item = u_aa(args.item)
    url = u_str(item.url).Trim()
    if url = "" then return m3u_error("notFound", "no stream address")
    sourceHeaders = invalid
    ua = u_str(source.userAgent).Trim()
    if ua <> "" then sourceHeaders = { userAgent: ua }
    headers = u_mergeHeaders(sourceHeaders, item.headers)
    if headers = invalid then headers = {}

    start = u_num(args.start)
    if start > 0 and u_str(args.kind) <> "movie" and u_str(args.kind) <> "episode" then
        archive = m3u_catchupUrl(item, start, start + u_num(args.duration), u_nowSec())
        if archive = "" then return m3u_error("unsupported", "no catch-up for this channel")
        return { ok: true, data: { url: archive, format: u_streamFormat(archive), headers: headers } }
    end if

    format = u_str(item.fmt)
    if format = "" then format = u_streamFormat(url)
    return { ok: true, data: { url: url, format: format, headers: headers } }
end function

function m3u_account(source as object) as object
    return { ok: true, data: {} }
end function

function m3u_shortEpg(source as object, channel as object) as object
    return { ok: true, data: [] }
end function

' ---- import ------------------------------------------------------------------------------------

' Parses a downloaded playlist file and writes the catalog. Separate from m3u_sync so tests run it
' on fixture files. workDir holds the spool files.
function m3u_importFile(source as object, path as string, workDir as string, progress as object, chunkSize as integer) as object
    p = m3u_newParser()
    b = m3u_newBuilder(source.id, workDir)
    r = m3u_newReader(path, chunkSize)
    sizeKb = r.size \ 1024
    while true
        text = m3u_nextText(r)
        if not u_isString(text) then exit while
        m3u_feed(p, text, r.tailOfLong)
        for each e in p.out
            m3u_add(b, e)
        end for
        p.out = []
        m3u_report(progress, "live", r.offset \ 1024, sizeKb)
    end while
    m3u_end(p)
    DeleteFile(path)
    print "M3u: "; p.entries; " entries, "; p.skipped; " lines skipped"

    if r.error = "gzip" then return m3u_error("format", "gzip-compressed playlist")
    if r.error = "utf16" then return m3u_error("format", "UTF-16 playlist")
    if not p.sawHeader and p.entries = 0 then return m3u_error("format", "not an M3U playlist")
    if b.items = 0 then return m3u_error("parse", "the playlist is empty")
    if not b.ok then return m3u_error("storage", "spool write failed")

    w = cache_beginSync(source.id)
    if not w.ok then return m3u_error("storage", "cache write failed")
    counts = m3u_writeCatalog(b, w, progress)
    if not b.ok then
        cache_abort(w)
        return m3u_error("storage", "spool read failed")
    end if
    if not cache_commit(w, counts) then return m3u_error("storage", "cache write failed")
    m3u_saveEpgUrl(source, p.epgUrls)
    return { ok: true, data: { counts: counts } }
end function

' Writes groups and items of every kind, and the episode files. -> counts
function m3u_writeCatalog(b as object, w as object, progress as object) as object
    m3u_flush(b)
    counts = { live: 0, movie: 0, series: 0 }
    for each kind in ["live", "movie"]
        groups = b[kind].groups
        list = []
        for each g in groups
            list.Push(mdl_group(g.id, g.name, g.count, kind))
        end for
        cache_putGroups(w, kind, list)
        for gi = 0 to groups.Count() - 1
            items = m3u_readSpool(b, kind + "-" + gi.ToStr())
            cache_putItems(w, kind, gi, items)
            counts[kind] = counts[kind] + items.Count()
            m3u_report(progress, kind, gi + 1, groups.Count())
        end for
    end for

    groups = b.series.groups
    list = []
    for each g in groups
        list.Push(mdl_group(g.id, g.name, g.count, "series"))
    end for
    cache_putGroups(w, "series", list)
    fileIndex = 0
    chunk = []
    chunkEpisodes = 0
    for gi = 0 to groups.Count() - 1
        g = groups[gi]
        byShow = m3u_newMap()
        for each ep in m3u_readSpool(b, "series-" + gi.ToStr())
            key = "k" + u_text(ep.k)
            eps = byShow.Lookup(key)
            if type(eps) <> "roArray" then
                eps = []
                byShow[key] = eps
            end if
            eps.Push(ep)
        end for
        items = []
        for each si in g.shows
            show = b.shows[si]
            eps = byShow.Lookup("k" + si.ToStr())
            if type(eps) <> "roArray" then eps = []
            m3u_assignEpisodeIds(eps, show.id)
            chunk.Push({ id: show.id, seasons: m3u_seasons(eps) })
            chunkEpisodes = chunkEpisodes + eps.Count()
            year = ""
            if show.year > 0 then year = show.year.ToStr()
            item = mdl_series({ id: show.id, name: show.name, poster: show.poster, groupId: g.id, year: year })
            item.ef = fileIndex
            items.Push(item)
            if chunkEpisodes >= m3u_episodesPerFile() then
                cache_putItems(w, "episode", fileIndex, chunk)
                fileIndex = fileIndex + 1
                chunk = []
                chunkEpisodes = 0
            end if
        end for
        cache_putItems(w, "series", gi, items)
        counts.series = counts.series + items.Count()
        m3u_report(progress, "series", gi + 1, groups.Count())
    end for
    if chunk.Count() > 0 then cache_putItems(w, "episode", fileIndex, chunk)
    return counts
end function

' Sets source.epgUrl to the playlist's guide when the user left it empty, or when it still holds
' the guide an earlier sync took from the playlist.
sub m3u_saveEpgUrl(source as object, urls as object)
    pick = m3u_pickEpgUrl(urls)
    if pick = "" then return
    current = u_str(source.epgUrl).Trim()
    auto = u_str(source.epgAuto)
    if current <> "" and (auto = "" or auto <> m3u_hash8(current)) then return
    if current = pick then return
    st_updateSource(source.id, { epgUrl: pick, epgAuto: m3u_hash8(pick) })
end sub

' The first guide URL Roku can read (not gzipped), else the first; "" for none or one too long for
' the registry.
function m3u_pickEpgUrl(urls as object) as string
    pick = ""
    for each u in urls
        lower = LCase(u)
        q = Instr(1, lower, "?")
        if q > 0 then lower = Left(lower, q - 1)
        if not u_endsWith(lower, ".gz") then
            pick = u
            exit for
        end if
    end for
    if pick = "" and urls.Count() > 0 then pick = urls[0]
    if Len(pick) > 512 then return ""
    return pick
end function

' ---- tuning ------------------------------------------------------------------------------------

function m3u_chunkSize() as integer
    return 65536
end function

' Lines buffered in memory before the spool files are appended to.
function m3u_spoolEvery() as integer
    return 1000
end function

function m3u_episodesPerFile() as integer
    return 1500
end function

function m3u_downloadTimeoutMs() as integer
    return 180000
end function

function m3u_workDir(sourceId as string) as string
    return "tmp:/m3u-" + u_safeName(sourceId)
end function

' User-facing text this file puts into the catalog.
function m3u_text(key as string) as string
    if key = "uncategorized" then return "Uncategorized"
    if key = "season" then return "Season"
    return key
end function

' ---- chunked reader ----------------------------------------------------------------------------

function m3u_newReader(path as string, chunkSize as integer) as object
    return { path: path, chunkSize: chunkSize, offset: 0, size: m3u_fileSize(path), done: false, inLong: false, tailOfLong: false, error: "", bytes: CreateObject("roByteArray") }
end function

' The next run of whole lines of the file as text, or invalid at the end. Each chunk is cut after
' its last LF or CR byte (never inside a UTF-8 character); the cut-off bytes start the next chunk.
' A chunk without any line break is the middle of an overlong line and is dropped; the next text
' then starts with that line's tail and r.tailOfLong is true. r.error is "gzip" or "utf16" when the
' file starts like one.
function m3u_nextText(r as object) as dynamic
    while not r.done
        ba = r.bytes
        got = ba.ReadFile(r.path, r.offset, r.chunkSize)
        n = ba.Count()
        if not got or n = 0 then
            r.done = true
            return invalid
        end if
        if r.offset = 0 then
            r.error = m3u_sniff(ba)
            if r.error <> "" then
                r.done = true
                return invalid
            end if
        end if
        cut = n
        if n < r.chunkSize then
            r.done = true
        else
            cut = m3u_lastBreak(ba)
        end if
        if cut = 0 then
            r.offset = r.offset + n
            r.inLong = true
        else
            while ba.Count() > cut
                ba.Pop()
            end while
            r.offset = r.offset + cut
            r.tailOfLong = r.inLong
            r.inLong = false
            return ba.ToAsciiString()
        end if
    end while
    return invalid
end function

' 1 + the index of the last LF or CR byte, or 0 when there is none.
function m3u_lastBreak(ba as object) as integer
    i = ba.Count() - 1
    while i >= 0
        c = ba[i]
        if c = 10 or c = 13 then return i + 1
        i = i - 1
    end while
    return 0
end function

' "gzip", "utf16" or "" from a file's first bytes.
function m3u_sniff(ba as object) as string
    if ba.Count() < 2 then return ""
    a = ba[0]
    c = ba[1]
    if a = 31 and c = 139 then return "gzip"
    if (a = 255 and c = 254) or (a = 254 and c = 255) then return "utf16"
    if (a = 35 and c = 0) or (a = 0 and c = 35) then return "utf16"
    return ""
end function

function m3u_fileSize(path as string) as integer
    if m.m3uNoNative = true then return 0
    fs = CreateObject("roFileSystem")
    if fs = invalid then return 0
    info = fs.Stat(path)
    if type(info) <> "roAssociativeArray" then return 0
    return u_num(info.size)
end function

' ---- parser (parser.rs) ------------------------------------------------------------------------

' Parser state. Feed text with m3u_feed, take finished entries from p.out, call m3u_end at the end.
' Entry: { name, url, tvgId, tvgName, logo, group, chno, hasChno, duration, hasDuration, shift,
' radio, catchup, catchupDays, catchupSource, userAgent, referrer, origin, kodi } ("" / 0 / false
' when absent; kodi is invalid or { key: value } with keys lowercased).
function m3u_newParser() as object
    return {
        first: true,
        pending: invalid,
        pendingKodi: invalid,
        out: [],
        epgUrls: [],
        seenEpg: m3u_newMap(),
        shift: "",
        sawHeader: false,
        afterLong: false,
        entries: 0,
        skipped: 0
    }
end function

' Parses whole lines of text. tailOfLong: the first line is the end of an overlong line (dropped).
sub m3u_feed(p as object, text as string, tailOfLong as boolean)
    lines = text.Replace(Chr(13), Chr(10)).Split(Chr(10))
    first = 0
    if tailOfLong then
        m3u_skipPending(p)
        p.skipped = p.skipped + 1
        p.afterLong = true
        first = 1
    end if
    for i = first to lines.Count() - 1
        m3u_line(p, lines[i])
    end for
end sub

' The end of the input: an #EXTINF still waiting for its URL is skipped.
sub m3u_end(p as object)
    m3u_skipPending(p)
end sub

' A whole playlist in one string -> { entries, epgUrls, sawHeader, skipped } (tests and small
' playlists).
function m3u_parseText(text as string) as object
    p = m3u_newParser()
    m3u_feed(p, text, false)
    m3u_end(p)
    return { entries: p.out, epgUrls: p.epgUrls, sawHeader: p.sawHeader, skipped: p.skipped }
end function

sub m3u_skipPending(p as object)
    if p.pending <> invalid then
        p.pending = invalid
        p.skipped = p.skipped + 1
    end if
end sub

sub m3u_line(p as object, raw as string)
    line = raw.Trim()
    if p.first then
        p.first = false
        if Left(line, 1) = Chr(65279) then line = Mid(line, 2).Trim()
    end if
    if line = "" then return
    afterLong = p.afterLong
    p.afterLong = false
    if Left(line, 1) = "#" then
        up = UCase(Left(line, 11))
        if Left(up, 7) = "#EXTM3U" then
            p.sawHeader = true
            m3u_header(p, Mid(line, 8))
        else if Left(up, 8) = "#EXTINF:" then
            m3u_skipPending(p)
            e = m3u_parseExtinf(Mid(line, 9))
            e.kodi = p.pendingKodi
            p.pendingKodi = invalid
            p.pending = e
        else if Left(up, 8) = "#EXTGRP:" then
            v = m3u_stripQuotes(Mid(line, 9).Trim()).Trim()
            if p.pending <> invalid and v <> "" then p.pending.group = v
        else if up = "#EXTVLCOPT:" then
            kv = m3u_splitKv(Mid(line, 12))
            if kv <> invalid and p.pending <> invalid then m3u_headerOpt(p.pending, kv.k, kv.v)
        else if Left(up, 10) = "#KODIPROP:" then
            kv = m3u_splitKv(Mid(line, 11))
            if kv <> invalid then
                if p.pending <> invalid then
                    if p.pending.kodi = invalid then p.pending.kodi = {}
                    p.pending.kodi[kv.k] = kv.v
                else
                    if p.pendingKodi = invalid then p.pendingKodi = {}
                    p.pendingKodi[kv.k] = kv.v
                end if
            end if
        end if
        return
    end if

    ' A URL (or junk) line.
    if p.pending <> invalid then
        e = p.pending
        p.pending = invalid
    else if afterLong then
        ' The URL of a dropped overlong #EXTINF line.
        p.skipped = p.skipped + 1
        return
    else if Instr(1, line, "://") > 0 then
        e = m3u_newEntry()
        e.kodi = p.pendingKodi
        p.pendingKodi = invalid
    else
        p.skipped = p.skipped + 1
        return
    end if
    m3u_setUrl(e, line)
    if e.url = "" then
        p.skipped = p.skipped + 1
        return
    end if
    m3u_finalizeName(e)
    if e.shift = "" then e.shift = p.shift
    p.entries = p.entries + 1
    p.out.Push(e)
end sub

function m3u_newEntry() as object
    return {
        name: "", url: "", tvgId: "", tvgName: "", logo: "", group: "",
        chno: 0, hasChno: false, duration: 0, hasDuration: false, shift: "", radio: false,
        catchup: "", catchupDays: 0, catchupSource: "",
        userAgent: "", referrer: "", origin: "", kodi: invalid
    }
end function

' #EXTM3U attributes: guide URLs and the default tvg-shift. A comma ends neither the attributes
' nor an unquoted value here (url-tvg=http://a/e.xml,http://b/e.xml keeps both).
sub m3u_header(p as object, rest as string)
    for each mt in m3u_regex().headerAttrs.MatchAll(rest)
        if mt.Count() >= 3 then
            k = LCase(mt[1].Trim())
            v = m3u_attrValue(mt[2])
            if k = "tvg-shift" and p.shift = "" then p.shift = v.Trim()
            if k = "url-tvg" or k = "x-tvg-url" or k = "tvg-url" then
                for each u in m3u_extractUrls(v)
                    if p.epgUrls.Count() < 32 and not p.seenEpg.DoesExist("k" + u) then
                        p.seenEpg["k" + u] = true
                        p.epgUrls.Push(u)
                    end if
                end for
            end if
        end if
    end for
end sub

' http(s):// and file:// URLs of a header value (comma, semicolon or space separated).
function m3u_extractUrls(value as string) as object
    out = []
    for each token in m3u_regex().urlSplit.Split(value)
        u = m3u_stripChars(m3u_stripChars(token.Trim(), """"), "'")
        lower = LCase(Left(u, 8))
        if (u_startsWith(lower, "http://") or u_startsWith(lower, "https://") or u_startsWith(lower, "file://")) and Len(u) > 8 then out.Push(u)
    end for
    return out
end function

' Everything after "#EXTINF:" -> an entry without its URL.
function m3u_parseExtinf(rest as string) as object
    re = m3u_regex()
    s = rest.Trim()
    e = m3u_newEntry()
    durText = ""
    mt = re.duration.Match(s)
    if mt.Count() > 0 then durText = mt[0]
    if durText <> "" and re.number.IsMatch(durText) then
        e.duration = Val(durText)
        e.hasDuration = true
    end if
    after = Mid(s, Len(durText) + 1)
    attrText = after
    comma = m3u_nameComma(after)
    if comma > 0 then
        attrText = Left(after, comma - 1)
        e.name = Mid(after, comma + 1).Trim()
    end if
    for each mt in re.attrs.MatchAll(attrText)
        if mt.Count() >= 3 then m3u_applyAttr(e, LCase(mt[1].Trim()), m3u_attrValue(mt[2]))
    end for
    return e
end function

' The index of the comma that ends the attributes (the first one outside a quoted value), or 0.
function m3u_nameComma(s as string) as integer
    i = 1
    n = Len(s)
    while i <= n
        comma = Instr(i, s, ",")
        if comma = 0 then return 0
        dq = Instr(i, s, """")
        sq = Instr(i, s, "='")
        if sq > 0 then sq = sq + 1
        quote = dq
        if sq > 0 and (quote = 0 or sq < quote) then quote = sq
        if quote = 0 or quote > comma then return comma
        closing = Instr(quote + 1, s, Mid(s, quote, 1))
        if closing = 0 then return 0
        i = closing + 1
    end while
    return 0
end function

' A raw attribute value without its quotes.
function m3u_attrValue(raw as string) as string
    q = Left(raw, 1)
    if q = """" or q = "'" then
        v = Mid(raw, 2)
        if Right(v, 1) = q then v = Left(v, Len(v) - 1)
        return v
    end if
    return raw
end function

sub m3u_applyAttr(e as object, k as string, v as string)
    t = v.Trim()
    if k = "tvg-id" then
        e.tvgId = t
    else if k = "tvg-name" then
        e.tvgName = t
    else if k = "tvg-logo" or k = "logo" then
        if e.logo = "" then e.logo = t
    else if k = "tvg-chno" or k = "channel-number" or k = "tvg-num" then
        if not e.hasChno and m3u_regex().number.IsMatch(t) then
            f = Val(t)
            if Abs(f) < 2000000000 then
                e.chno = Fix(f)
                e.hasChno = true
            end if
        end if
    else if k = "tvg-shift" then
        e.shift = t
    else if k = "group-title" then
        e.group = t
    else if k = "radio" then
        e.radio = LCase(t) = "true" or t = "1"
    else if k = "catchup" or k = "catchup-type" then
        e.catchup = t
    else if k = "catchup-days" or k = "timeshift" or k = "tvg-rec" then
        if e.catchupDays = 0 then e.catchupDays = m3u_positiveInt(t)
    else if k = "catchup-source" then
        e.catchupSource = t
    else if k = "user-agent" or k = "http-user-agent" then
        m3u_headerOpt(e, "user-agent", v)
    else if k = "referrer" or k = "referer" or k = "http-referrer" or k = "http-referer" then
        m3u_headerOpt(e, "referrer", v)
    else if k = "origin" or k = "http-origin" then
        m3u_headerOpt(e, "origin", v)
    end if
end sub

' A whole positive number (capped at 999999), else 0.
function m3u_positiveInt(t as string) as integer
    if not m3u_regex().digits.IsMatch(t) then return 0
    s = t
    if Left(s, 1) = "+" then s = Mid(s, 2)
    if Len(s) > 6 then return 999999
    return Int(Val(s))
end function

' #EXTVLCOPT, pipe and attribute request headers.
sub m3u_headerOpt(e as object, key as string, value as string)
    v = value.Trim()
    if v = "" then return
    if key = "http-user-agent" or key = "user-agent" then
        e.userAgent = v
    else if key = "http-referrer" or key = "http-referer" or key = "referrer" or key = "referer" then
        e.referrer = v
    else if key = "http-origin" or key = "origin" then
        e.origin = v
    end if
end sub

' "key=value" -> { k (lowercased), v (quotes removed) }, or invalid.
function m3u_splitKv(s as string) as dynamic
    eqAt = Instr(1, s, "=")
    if eqAt = 0 then return invalid
    k = LCase(Left(s, eqAt - 1).Trim())
    if k = "" then return invalid
    return { k: k, v: m3u_stripQuotes(Mid(s, eqAt + 1).Trim()).Trim() }
end function

function m3u_stripQuotes(s as string) as string
    return m3u_stripChars(s, """")
end function

' s without any leading or trailing `c`.
function m3u_stripChars(s as string, c as string) as string
    out = s
    while Left(out, 1) = c and out <> ""
        out = Mid(out, 2)
    end while
    while Right(out, 1) = c and out <> ""
        out = Left(out, Len(out) - 1)
    end while
    return out
end function

' The URL line: the address up to the first "|", then |User-Agent=..&Referer=.. headers.
sub m3u_setUrl(e as object, line as string)
    bar = Instr(1, line, "|")
    if bar = 0 then
        e.url = line.Trim()
        return
    end if
    e.url = Left(line, bar - 1).Trim()
    for each pair in Mid(line, bar + 1).Split("&")
        eqAt = Instr(1, pair, "=")
        if eqAt > 0 then m3u_headerOpt(e, LCase(Left(pair, eqAt - 1).Trim()), m3u_pctDecode(Mid(pair, eqAt + 1).Trim()))
    end for
end sub

' %XX decoding that keeps "+" (percent_decode_str, not a form decode).
function m3u_pctDecode(s as string) as string
    if Instr(1, s, "%") = 0 then return s
    return u_decode(s.Replace("+", "%2B"))
end function

' Name fallback: #EXTINF name, tvg-name, the last URL path segment, the URL.
sub m3u_finalizeName(e as object)
    n = e.name.Trim()
    if n <> "" then
        e.name = n
        return
    end if
    if e.tvgName <> "" then
        e.name = e.tvgName
        return
    end if
    path = m3u_beforeQuery(e.url)
    while Right(path, 1) = "/"
        path = Left(path, Len(path) - 1)
    end while
    seg = path
    slash = m3u_lastIndexOf(path, "/")
    if slash > 0 then seg = Mid(path, slash + 1)
    seg = m3u_pctDecode(seg).Trim()
    if seg = "" or Instr(1, seg, ":") > 0 then
        e.name = e.url
    else
        e.name = seg
    end if
end sub

' ---- classification (importer.rs) --------------------------------------------------------------

' "radio", "movie" or "live" (importer.rs classify). Movies may still be series episodes
' (m3u_detect).
function m3u_classify(e as object) as string
    if e.radio then return "radio"
    path = m3u_urlPathLower(e.url)
    if Instr(1, path, "/movie/") > 0 or Instr(1, path, "/series/") > 0 then return "movie"
    for each ext in [".mkv", ".avi", ".mov", ".m4v"]
        if u_endsWith(path, ext) then return "movie"
    end for
    if m3u_hasMovieExtension(e.url) then
        g = LCase(e.group)
        if Instr(1, g, "movie") > 0 or Instr(1, g, "vod") > 0 or Instr(1, g, "film") > 0 then return "movie"
    end if
    return "live"
end function

' The lowercased path of a URL (no scheme, host, query or fragment).
function m3u_urlPathLower(url as string) as string
    s = m3u_beforeQuery(url)
    at = Instr(1, s, "://")
    if at > 0 then s = Mid(s, at + 3)
    slash = Instr(1, s, "/")
    if slash = 0 then return ""
    return LCase(Mid(s, slash))
end function

function m3u_hasMovieExtension(url as string) as boolean
    path = LCase(m3u_beforeQuery(url))
    for each ext in [".mp4", ".mkv", ".avi", ".m4v", ".mov"]
        if u_endsWith(path, ext) then return true
    end for
    return false
end function

' The container extension of a URL's last path segment ("mkv"): 1 to 5 letters or digits, else "".
function m3u_urlExt(url as string) as string
    path = m3u_beforeQuery(url)
    slash = m3u_lastIndexOf(path, "/")
    last = path
    if slash > 0 then last = Mid(path, slash + 1)
    dot = m3u_lastIndexOf(last, ".")
    if dot = 0 then return ""
    ext = LCase(Mid(last, dot + 1))
    if ext = "" or Len(ext) > 5 then return ""
    if not m3u_regex().alnum.IsMatch(ext) then return ""
    return ext
end function

function m3u_beforeQuery(url as string) as string
    s = url
    for each mark in ["?", "#"]
        at = Instr(1, s, mark)
        if at > 0 then s = Left(s, at - 1)
    end for
    return s
end function

' The 1-based index of the last `c` in s, or 0.
function m3u_lastIndexOf(s as string, c as string) as integer
    found = 0
    at = Instr(1, s, c)
    while at > 0
        found = at
        at = Instr(at + 1, s, c)
    end while
    return found
end function

' ---- series detection (series.rs) --------------------------------------------------------------

' The episode marker of a title: S01E02, then 1x02, then "Season 1 Episode 2". -> { start (chars
' before the marker), finish (chars up to its end), season, episode } or invalid.
function m3u_marker(title as string) as dynamic
    re = m3u_regex()
    for each mk in [re.sxe, re.nxn, re.words]
        mt = mk.Match(title)
        if mt.Count() >= 5 then
            return { start: Len(mt[1]), finish: Len(mt[1]) + Len(mt[2]), season: Int(Val(mt[3])), episode: Int(Val(mt[4])) }
        end if
    end for
    return invalid
end function

' Whether a movie-classified entry is a series episode: a title with an episode marker or a
' /series/ URL. -> { show, numbered, season, episode, title } or invalid.
function m3u_detect(e as object) as dynamic
    mk = m3u_marker(e.name)
    if mk = invalid and Instr(1, m3u_urlPathLower(e.url), "/series/") = 0 then return invalid
    name = e.name.Trim()
    if mk = invalid then return { show: name, numbered: false, season: 0, episode: 0, title: name }
    rest = m3u_cleanRest(Mid(e.name, mk.finish + 1))
    show = m3u_cleanShow(Left(e.name, mk.start))
    if show = "" then
        ' "S01E02 - Pilot": the show is in tvg-name (before its own marker), else the group.
        if e.tvgName <> "" then
            t = e.tvgName
            tm = m3u_marker(t)
            if tm <> invalid then t = Left(t, tm.start)
            show = m3u_cleanShow(t)
            if LCase(show) = LCase(rest) then show = ""
        end if
        if show = "" then show = e.group.Trim()
        if show = "" then show = name
    end if
    title = rest
    if title = "" then title = name
    return { show: show, numbered: true, season: mk.season, episode: mk.episode, title: title }
end function

' The show title before a marker, without trailing separators.
function m3u_cleanShow(s as string) as string
    out = s
    while out <> ""
        c = Right(out, 1)
        if c.Trim() = "" or Instr(1, "-–—:|.,_([#", c) > 0 then
            out = Left(out, Len(out) - 1)
        else
            exit while
        end if
    end while
    return out.Trim()
end function

' The episode title after a marker, without leading separators.
function m3u_cleanRest(s as string) as string
    out = s
    while out <> ""
        c = Left(out, 1)
        if c.Trim() = "" or Instr(1, "-–—:|.,_)]", c) > 0 then
            out = Mid(out, 2)
        else
            exit while
        end if
    end while
    return out.Trim()
end function

' ---- titles (catalog/title.rs) -----------------------------------------------------------------

' A provider title without language prefixes, quality tags and year -> { base, year (0 = none) }.
function m3u_titleBase(title as string) as object
    re = m3u_regex()
    original = title.Trim()
    s = original
    year = 0

    for attempt = 1 to 3
        before = Len(s)
        mt = re.bracketPrefix.Match(s)
        if mt.Count() > 0 and Len(mt[0]) > 0 and Len(mt[0]) < Len(s) then s = Mid(s, Len(mt[0]) + 1)
        mt = re.dashPrefix.Match(s)
        if mt.Count() > 0 and Len(mt[0]) < Len(s) then s = Mid(s, Len(mt[0]) + 1)
        mt = re.colonPrefix.Match(s)
        if mt.Count() > 1 and Len(mt[0]) < Len(s) and m3u_colonCodes().DoesExist(mt[1]) then s = Mid(s, Len(mt[0]) + 1)
        if Len(s) = before then exit for
    end for

    mt = re.parenYear.Match(s)
    if mt.Count() > 1 then
        y = m3u_plausibleYear(mt[1])
        if y > 0 then
            year = y
            s = re.parenYear.Replace(s, " ")
        end if
    end if
    if year = 0 then
        mt = re.dashYear.Match(s)
        if mt.Count() > 1 then
            y = m3u_plausibleYear(mt[1])
            if y > 0 then
                year = y
                s = re.dashYear.Replace(s, "")
            end if
        end if
    end if

    s = re.bracketTag.ReplaceAll(s, " ")
    s = re.parenTag.ReplaceAll(s, " ")
    while true
        nextText = re.trailingQuality.Replace(s, "")
        if Len(nextText) = Len(s) or nextText.Trim() = "" then exit while
        s = nextText
    end while
    s = re.spaces.ReplaceAll(s, " ")
    s = re.trimEnd.Replace(re.trimStart.Replace(s, ""), "")
    if s = "" then return { base: original, year: year }
    return { base: s, year: year }
end function

function m3u_plausibleYear(text as string) as integer
    y = Int(Val(text))
    dt = CreateObject("roDateTime")
    if y >= 1900 and y <= dt.GetYear() + 2 then return y
    return 0
end function

' Codes accepted before a colon ("EN: Title"); a colon after any capitals is too risky
' ("CSI: Miami").
function m3u_colonCodes() as object
    if m.m3uColonCodes <> invalid then return m.m3uColonCodes
    codes = m3u_newMap()
    for each c in ["AL", "AR", "AT", "AU", "BE", "BG", "BR", "CA", "CH", "CN", "CZ", "DE", "DK", "EN", "ES", "EX", "FI", "FR", "GR", "HR", "HU", "IE", "IL", "IN", "IR", "IT", "JP", "KR", "KU", "LAT", "MX", "NL", "NO", "PK", "PL", "PT", "RO", "RS", "RU", "SE", "SI", "SK", "SQ", "TR", "UA", "UK", "US", "VOD", "VOSE", "4K"]
        codes[c] = true
    end for
    m.m3uColonCodes = codes
    return codes
end function

' The country tags of a title that mark a local version of a show ("The Office [US]" -> ["US"]),
' upper-cased; a tag that starts the title is a language prefix and does not count.
function m3u_countryTags(title as string) as object
    out = []
    t = title.Trim()
    countries = ["US", "USA", "UK", "GB", "AU", "AUS", "CA", "NZ", "IE"]
    first = true
    for each mt in m3u_regex().codeTag.MatchAll(t)
        atStart = first and Left(t, Len(mt[0])) = mt[0]
        first = false
        if not atStart and mt.Count() > 1 then
            code = UCase(mt[1])
            for each c in countries
                if c = code then out.Push(code)
            end for
        end if
    end for
    return out
end function

' ---- catalog builder (importer.rs RowBuilder, series.rs SeriesGrouper) -------------------------

function m3u_newBuilder(sourceId as string, spoolDir as string) as object
    return {
        sourceId: sourceId,
        spoolDir: spoolDir,
        live: m3u_newKind(),
        movie: m3u_newKind(),
        series: m3u_newKind(),
        seen: m3u_newMap(),
        counter: 0,
        shows: [],
        showKeys: m3u_newMap(),
        titles: m3u_newMap(),
        bufs: m3u_newMap(),
        buffered: 0,
        written: m3u_newMap(),
        items: 0,
        ok: true
    }
end function

function m3u_newKind() as object
    return { groups: [], byName: m3u_newMap() }
end function

' A case-sensitive associative array. Keys are always prefixed ("k" + ...) so no data can collide
' with an associative array method name.
function m3u_newMap() as object
    aa = CreateObject("roAssociativeArray")
    aa.SetModeCaseSensitive()
    return aa
end function

' Adds a parsed entry to the catalog being built.
sub m3u_add(b as object, e as object)
    kind = m3u_classify(e)
    if kind = "movie" then
        found = m3u_detect(e)
        if found <> invalid then
            m3u_addEpisode(b, e, found)
        else
            m3u_addMovie(b, e)
        end if
    else
        m3u_addChannel(b, e, kind = "radio")
    end if
end sub

sub m3u_addChannel(b as object, e as object, radio as boolean)
    id = m3u_uniqueId(b, e.url, e.name)
    gi = m3u_groupIndex(b, "live", e.group)
    g = b.live.groups[gi]
    b.counter = b.counter + 1
    num = b.counter
    if e.hasChno then num = e.chno
    c = { id: id, name: e.name, num: num, logo: e.logo, groupId: g.id, epgId: e.tvgId, url: e.url }
    headers = m3u_entryHeaders(e)
    if headers <> invalid then c.headers = headers
    ch = mdl_channel(c)
    if e.catchup <> "" or e.catchupSource <> "" then
        kind = LCase(e.catchup.Trim())
        if kind = "" then kind = "default"
        if m3u_catchupKind(kind) <> "" then
            days = e.catchupDays
            if days <= 0 then days = 1
            if days > 366 then days = 366
            ch["archive"] = true
            ch["archiveDays"] = days
            ch["catchup"] = { type: kind, source: e.catchupSource }
            if m3u_catchupMode(ch) = "" then
                ch["archive"] = false
                ch["archiveDays"] = 0
                ch.Delete("catchup")
            end if
        end if
    end if
    if radio then ch["radio"] = true
    if e.shift <> "" then ch["tvgShift"] = e.shift
    fmt = m3u_kodiFormat(e.kodi)
    if fmt <> "" then ch.fmt = fmt
    m3u_spool(b, "live-" + gi.ToStr(), ch)
    g.count = g.count + 1
    b.items = b.items + 1
end sub

sub m3u_addMovie(b as object, e as object)
    id = m3u_uniqueId(b, e.url, e.name)
    gi = m3u_groupIndex(b, "movie", e.group)
    g = b.movie.groups[gi]
    tb = m3u_titleBase(e.name)
    year = ""
    if tb.year > 0 then year = tb.year.ToStr()
    mv = mdl_movie({ id: id, name: e.name, poster: e.logo, groupId: g.id, year: year, ext: m3u_urlExt(e.url), url: e.url })
    headers = m3u_entryHeaders(e)
    if headers <> invalid then mv.headers = headers
    fmt = m3u_kodiFormat(e.kodi)
    if fmt <> "" then mv.fmt = fmt
    m3u_spool(b, "movie-" + gi.ToStr(), mv)
    g.count = g.count + 1
    b.items = b.items + 1
end sub

' Holds an episode back (spooled per series group) until the playlist ends; the show is created
' on its first episode. One show per series group, base title, country tags and year.
sub m3u_addEpisode(b as object, e as object, found as object)
    gi = m3u_groupIndex(b, "series", e.group)
    g = b.series.groups[gi]
    tb = m3u_showTitle(b, found.show)
    key = g.id + Chr(1) + tb.norm + Chr(1) + tb.year.ToStr()
    si = b.showKeys.Lookup("k" + key)
    if not m3u_isInt(si) then
        sid = g.id + m3u_hash8("series" + Chr(10) + key)
        n = 2
        while b.seen.DoesExist("k" + sid)
            sid = g.id + m3u_hash8("series" + Chr(10) + key + Chr(10) + "#" + n.ToStr())
            n = n + 1
        end while
        b.seen["k" + sid] = true
        b.shows.Push({ id: sid, name: found.show, year: tb.year, poster: "", unnumbered: 0 })
        si = b.shows.Count() - 1
        b.showKeys["k" + key] = si
        g.shows.Push(si)
        g.count = g.count + 1
    end if
    show = b.shows[si]
    if found.numbered then
        season = found.season
        episode = found.episode
        seed = "S" + season.ToStr() + "E" + episode.ToStr()
    else
        show.unnumbered = show.unnumbered + 1
        season = 1
        episode = show.unnumbered
        seed = e.name
    end if
    if show.poster = "" then show.poster = e.logo
    still = ""
    if e.logo <> "" and e.logo <> show.poster then still = e.logo
    duration = 0
    if e.hasDuration and e.duration >= 1 then
        duration = 1000000000
        if e.duration < duration then duration = Int(e.duration)
    end if
    ep = { k: si, s: season, n: episode, t: found.title, nm: e.name, sd: seed, u: e.url, x: m3u_urlExt(e.url), d: duration, p: still }
    headers = m3u_entryHeaders(e)
    if headers <> invalid then ep.h = headers
    m3u_spool(b, "series-" + gi.ToStr(), ep)
    b.items = b.items + 1
end sub

' The grouping title of a show (cached per spelling) -> { norm, year }: the base title, spaces
' collapsed and lowercased, plus its country tags, so "EN - Dark (2017)" and "Dark (2017)" are one
' show and "The Office [US]" and "The Office [UK]" two.
function m3u_showTitle(b as object, show as string) as object
    cached = b.titles.Lookup("k" + show)
    if type(cached) = "roAssociativeArray" then return cached
    tb = m3u_titleBase(show)
    norm = LCase(m3u_regex().spaces.ReplaceAll(tb.base, " ").Trim())
    for each tag in m3u_countryTags(show)
        norm = norm + " (" + LCase(tag) + ")"
    end for
    out = { norm: norm, year: tb.year }
    b.titles["k" + show] = out
    return out
end function

' The index of a group of a kind, created on first sight (groups keep first-seen order).
function m3u_groupIndex(b as object, kind as string, raw as string) as integer
    k = b[kind]
    gi = k.byName.Lookup("k" + raw)
    if m3u_isInt(gi) then return gi
    name = raw
    if raw.Trim() = "" then name = m3u_text("uncategorized")
    k.groups.Push({ id: m3u_hash8(raw), name: name, count: 0, shows: [] })
    gi = k.groups.Count() - 1
    k.byName["k" + raw] = gi
    return gi
end function

' A channel or movie id: m3u_hash16(url LF name), rehashed with "#n" for an exact duplicate.
function m3u_uniqueId(b as object, url as string, name as string) as string
    base = url + Chr(10) + name
    id = m3u_hash16(base)
    n = 2
    while b.seen.DoesExist("k" + id)
        id = m3u_hash16(base + Chr(10) + "#" + n.ToStr())
        n = n + 1
    end while
    b.seen["k" + id] = true
    return id
end function

' { userAgent?, referrer?, origin? } of an entry, or invalid.
function m3u_entryHeaders(e as object) as dynamic
    ' Bracket keys: dot assignment lowercases a new key.
    h = {}
    if e.userAgent <> "" then h["userAgent"] = e.userAgent
    if e.referrer <> "" then h["referrer"] = e.referrer
    if e.origin <> "" then h["origin"] = e.origin
    if h.Count() = 0 then return invalid
    return h
end function

' "dash" or "hls" from #KODIPROP inputstream.adaptive.manifest_type, else "".
function m3u_kodiFormat(kodi as dynamic) as string
    if type(kodi) <> "roAssociativeArray" then return ""
    t = LCase(u_str(kodi.Lookup("inputstream.adaptive.manifest_type")))
    if t = "mpd" or t = "dash" then return "dash"
    if t = "hls" then return "hls"
    return ""
end function

function m3u_isInt(v as dynamic) as boolean
    t = type(v)
    return t = "roInt" or t = "Integer" or t = "roInteger"
end function

' Episode ids of one show (series.rs episode_ids): the hash of the seed, the series id + LF + the
' episode's `sd` ("S1E2", or the entry name when it has no marker). Versions of one episode are
' told apart by name, not playlist order: in name order the first takes the seed's hash, the
' others hash their name with it, and a repeated name adds "#2", "#3".
sub m3u_assignEpisodeIds(eps as object, seriesId as string)
    order = []
    bySeed = m3u_newMap()
    for i = 0 to eps.Count() - 1
        key = "k" + eps[i].sd
        members = bySeed.Lookup(key)
        if type(members) <> "roArray" then
            members = []
            bySeed[key] = members
            order.Push(eps[i].sd)
        end if
        members.Push(i)
    end for
    used = m3u_newMap()
    for each part in order
        members = bySeed.Lookup("k" + part)
        seed = seriesId + Chr(10) + part
        m3u_sortIndexesByName(members, eps)
        firstName = eps[members[0]].nm
        for each i in members
            own = seed
            if eps[i].nm <> firstName then own = seed + Chr(10) + eps[i].nm
            id = m3u_hash16(own)
            n = 2
            while used.DoesExist("k" + id)
                id = m3u_hash16(own + Chr(10) + "#" + n.ToStr())
                n = n + 1
            end while
            used["k" + id] = true
            eps[i].id = id
        end for
    end for
end sub

' Stable insertion sort of episode indexes by entry name.
sub m3u_sortIndexesByName(idx as object, eps as object)
    for i = 1 to idx.Count() - 1
        v = idx[i]
        j = i - 1
        while j >= 0 and eps[idx[j]].nm > eps[v].nm
            idx[j + 1] = idx[j]
            j = j - 1
        end while
        idx[j + 1] = v
    end for
end sub

' Seasons in number order, episodes in episode order (playlist order on a tie), as SeriesInfo
' seasons [{ num, name, episodes: [Episode + headers?] }].
function m3u_seasons(eps as object) as object
    bySeason = m3u_newMap()
    nums = []
    for each ep in eps
        key = "k" + u_text(ep.s)
        list = bySeason.Lookup(key)
        if type(list) <> "roArray" then
            list = []
            bySeason[key] = list
            nums.Push(u_num(ep.s))
        end if
        list.Push(ep)
    end for
    for i = 1 to nums.Count() - 1
        v = nums[i]
        j = i - 1
        while j >= 0 and nums[j] > v
            nums[j + 1] = nums[j]
            j = j - 1
        end while
        nums[j + 1] = v
    end for
    seasons = []
    for each num in nums
        list = bySeason.Lookup("k" + num.ToStr())
        for i = 1 to list.Count() - 1
            v = list[i]
            j = i - 1
            while j >= 0 and u_num(list[j].n) > u_num(v.n)
                list[j + 1] = list[j]
                j = j - 1
            end while
            list[j + 1] = v
        end for
        episodes = []
        for each ep in list
            out = mdl_episode({ id: ep.id, num: ep.n, title: ep.t, plot: "", still: ep.p, duration: ep.d, ext: ep.x, url: ep.u })
            if type(ep.h) = "roAssociativeArray" then out.headers = ep.h
            episodes.Push(out)
        end for
        seasons.Push({ num: num, name: m3u_text("season") + " " + num.ToStr(), episodes: episodes })
    end for
    return seasons
end function

' ---- spool files -------------------------------------------------------------------------------

' Buffers one item as a JSON line of spool file `key` (in the work dir); buffers go to disk every
' m3u_spoolEvery() items, so memory holds a few hundred items, not the playlist.
sub m3u_spool(b as object, key as string, value as object)
    k = "k" + key
    list = b.bufs.Lookup(k)
    if type(list) <> "roArray" then
        list = []
        b.bufs[k] = list
    end if
    list.Push(FormatJson(value))
    b.buffered = b.buffered + 1
    if b.buffered >= m3u_spoolEvery() then m3u_flush(b)
end sub

sub m3u_flush(b as object)
    ba = CreateObject("roByteArray")
    for each k in b.bufs
        path = b.spoolDir + "/" + Mid(k, 2) + ".jsonl"
        ba.FromAsciiString(b.bufs[k].Join(Chr(10)) + Chr(10))
        if b.written.DoesExist(k) then
            done = ba.AppendFile(path)
        else
            done = ba.WriteFile(path)
            b.written[k] = true
        end if
        if not done then b.ok = false
    end for
    b.bufs = m3u_newMap()
    b.buffered = 0
end sub

' The items of spool file `key` ([] when it was never written).
function m3u_readSpool(b as object, key as string) as object
    if not b.written.DoesExist("k" + key) then return []
    text = u_readText(b.spoolDir + "/" + key + ".jsonl")
    if text = "" then
        b.ok = false
        return []
    end if
    if Right(text, 1) = Chr(10) then text = Left(text, Len(text) - 1)
    v = ParseJson("[" + text.Replace(Chr(10), ",") + "]")
    if type(v) <> "roArray" then
        b.ok = false
        return []
    end if
    return v
end function

' ---- catch-up (catchup/m3u.rs, catchup.ts) -----------------------------------------------------

' The type a catch-up type is handled as ("default", "append", "shift", "xc", "flussonic"), or ""
' when no archive URL can be built for it.
function m3u_catchupKind(kind as string) as string
    k = LCase(kind.Trim())
    if k = "default" or k = "append" or k = "shift" or k = "xc" or k = "flussonic" then return k
    if k = "timeshift" then return "shift"
    if k = "flussonic-hls" or k = "flussonic-ts" or k = "fs" then return "flussonic"
    return ""
end function

' The builder for a channel: "template", "append", "shift", "xc", "flussonic", or "" when its
' catch-up can't be played. Channel: { url, archive, catchup: { type, source } }.
function m3u_catchupMode(channel as object) as string
    if not u_bool(channel.archive) then return ""
    url = u_str(channel.url).Trim()
    c = u_aa(channel.catchup)
    src = u_str(c.source).Trim()
    kind = u_str(c.type).Trim()
    if kind = "" then
        kind = "shift"
    else
        kind = m3u_catchupKind(kind)
    end if
    httpUrl = m3u_isHttpUrl(url)
    if kind = "shift" then
        if httpUrl then return "shift"
    else if kind = "default" then
        if m3u_isHttpUrl(src) then return "template"
        if src <> "" then
            if httpUrl then return "append"
        else if httpUrl then
            return "shift"
        end if
    else if kind = "append" then
        if src <> "" and httpUrl then return "append"
    else if kind = "xc" then
        if m3u_regex().xc.IsMatch(url) then return "xc"
    else if kind = "flussonic" then
        if m3u_regex().flussonic.IsMatch(url) then return "flussonic"
    end if
    return ""
end function

function m3u_isHttpUrl(v as string) as boolean
    lower = LCase(v)
    if u_startsWith(lower, "http://") then return Len(v) > 7
    if u_startsWith(lower, "https://") then return Len(v) > 8
    return false
end function

' The archive URL of a programme (unix seconds) on a channel, or "" when it has none.
function m3u_catchupUrl(channel as object, startSec as integer, endSec as integer, nowSec as integer) as string
    mode = m3u_catchupMode(channel)
    if mode = "" then return ""
    url = u_str(channel.url).Trim()
    src = u_str(u_aa(channel.catchup).source).Trim()
    durSec = endSec - startSec
    if durSec < 60 then durSec = 60
    if mode = "template" then return m3u_fillTemplate(src, startSec, endSec, nowSec)
    if mode = "append" then
        filled = m3u_fillTemplate(src, startSec, endSec, nowSec)
        if Left(filled, 1) = "?" and Instr(1, url, "?") > 0 then return url + "&" + Mid(filled, 2)
        return url + filled
    end if
    if mode = "shift" then return m3u_appendQuery(url, "utc=" + startSec.ToStr() + "&lutc=" + nowSec.ToStr())
    if mode = "xc" then
        c = m3u_groups(m3u_regex().xc.Match(url), 7)
        minutes = (durSec + 59) \ 60
        if minutes < 1 then minutes = 1
        ext = ".ts"
        if LCase(c[5]) = ".m3u8" then ext = ".m3u8"
        return c[1] + "/timeshift/" + c[2] + "/" + c[3] + "/" + minutes.ToStr() + "/" + m3u_formatUtc(startSec, "Y-m-d:H-M") + "/" + c[4] + ext + c[6]
    end if
    c = m3u_groups(m3u_regex().flussonic.Match(url), 6)
    if c[4] = "mpegts" then return c[1] + "/" + c[2] + "/timeshift_abs-" + startSec.ToStr() + ".ts" + c[5]
    list = c[3]
    if list = "" then list = "index"
    return c[1] + "/" + c[2] + "/" + list + "-" + startSec.ToStr() + "-" + durSec.ToStr() + ".m3u8" + c[5]
end function

' A Match result padded to `count` strings: the device leaves out trailing groups that took no
' part in the match.
function m3u_groups(mt as object, count as integer) as object
    out = []
    for i = 0 to count - 1
        v = ""
        if i < mt.Count() and u_isString(mt[i]) then v = mt[i]
        out.Push(v)
    end for
    return out
end function

function m3u_appendQuery(url as string, query as string) as string
    if Instr(1, url, "?") > 0 then return url + "&" + query
    return url + "?" + query
end function

' Fills Kodi-style tokens: {utc} {start} ${start}, {utcend} {end}, {lutc} {now} ${timestamp},
' {duration} and {offset} (seconds, ":N" divides), {Y}{m}{d}{H}{M}{S} (programme start, UTC) and
' formats like {utc:Y-m-d:H-M}. Unknown tokens stay as written.
function m3u_fillTemplate(template as string, startSec as integer, endSec as integer, nowSec as integer) as string
    out = ""
    i = 1
    n = Len(template)
    while i <= n
        opening = Instr(i, template, "{")
        if opening = 0 then
            out = out + Mid(template, i)
            exit while
        end if
        closing = Instr(opening + 1, template, "}")
        if closing = 0 then
            out = out + Mid(template, i)
            exit while
        end if
        value = m3u_token(Mid(template, opening + 1, closing - opening - 1), startSec, endSec, nowSec)
        if not u_isString(value) then
            out = out + Mid(template, i, opening - i + 1)
            i = opening + 1
        else
            before = Mid(template, i, opening - i)
            if Right(before, 1) = "$" then before = Left(before, Len(before) - 1)
            out = out + before + value
            i = closing + 1
        end if
    end while
    return out
end function

' The value of a template token (what is between the braces), or invalid when it isn't one.
function m3u_token(inner as string, startSec as integer, endSec as integer, nowSec as integer) as dynamic
    colon = Instr(1, inner, ":")
    hasArg = colon > 0
    tokenName = inner
    arg = ""
    if hasArg then
        tokenName = Left(inner, colon - 1)
        arg = Mid(inner, colon + 1)
    end if
    if not m3u_regex().letters.IsMatch(tokenName) then return invalid
    if not hasArg and Len(tokenName) = 1 and Instr(1, "YmdHMS", tokenName) > 0 then return m3u_formatUtc(startSec, tokenName)
    key = LCase(tokenName)
    if key = "duration" or key = "offset" then
        value = endSec - startSec
        if key = "offset" then value = nowSec - startSec
        if value < 0 then value = 0
        if not hasArg then return value.ToStr()
        unit = m3u_leadingInt(arg)
        if unit <= 0 then return invalid
        return (value \ unit).ToStr()
    end if
    t = -1
    if key = "utc" or key = "start" then
        t = startSec
    else if key = "utcend" or key = "end" then
        t = endSec
    else if key = "lutc" or key = "now" or key = "timestamp" then
        t = nowSec
    end if
    if t < 0 then return invalid
    if not hasArg then return t.ToStr()
    return m3u_formatUtc(t, arg)
end function

' JavaScript parseInt(s, 10): optional sign and the leading digits; 0 when there are none.
function m3u_leadingInt(s as string) as integer
    mt = m3u_regex().leadingInt.Match(s)
    if mt.Count() < 2 or mt[1] = "" then return 0
    return Int(Val(mt[0].Trim()))
end function

' Every Y m d H M S of fmt as that UTC field of `sec`; other characters stay.
function m3u_formatUtc(sec as integer, fmt as string) as string
    dt = CreateObject("roDateTime")
    dt.FromSeconds(sec)
    out = ""
    for i = 1 to Len(fmt)
        c = Mid(fmt, i, 1)
        if c = "Y" then
            out = out + dt.GetYear().ToStr()
        else if c = "m" then
            out = out + u_pad2(dt.GetMonth())
        else if c = "d" then
            out = out + u_pad2(dt.GetDayOfMonth())
        else if c = "H" then
            out = out + u_pad2(dt.GetHours())
        else if c = "M" then
            out = out + u_pad2(dt.GetMinutes())
        else if c = "S" then
            out = out + u_pad2(dt.GetSeconds())
        else
            out = out + c
        end if
    end for
    return out
end function

' ---- hashing -----------------------------------------------------------------------------------

' 16 lowercase hex characters: the start of sha256(text) (roEVPDigest), as the desktop's ids.
' Without roEVPDigest (the interpreter) a pure BrightScript hash of the same length.
function m3u_hash16(text as string) as string
    d = m3u_digest()
    if d = invalid then return m3u_pureHash16(text)
    ba = m.m3uHashBytes
    ba.FromAsciiString(text)
    d.Reinit()
    return LCase(Left(d.Process(ba), 16))
end function

function m3u_hash8(text as string) as string
    return Left(m3u_hash16(text), 8)
end function

function m3u_digest() as dynamic
    if m.m3uDigestTried = true then return m.m3uDigest
    m.m3uDigestTried = true
    m.m3uDigest = invalid
    if m.m3uNoNative = true then return invalid
    d = CreateObject("roEVPDigest")
    if d = invalid then return invalid
    if d.Setup("sha256") <> 0 then return invalid
    m.m3uHashBytes = CreateObject("roByteArray")
    m.m3uDigest = d
    return d
end function

function m3u_pureHash16(text as string) as string
    ba = CreateObject("roByteArray")
    ba.FromAsciiString(text)
    h1 = 5381&
    h2 = 7&
    for each c in ba
        h1 = (h1 * 33 + c) mod 2147483647&
        h2 = (h2 * 131 + c + 1) mod 2147483629&
    end for
    return m3u_hex32(h1) + m3u_hex32(h2)
end function

function m3u_hex32(v as dynamic) as string
    digits = "0123456789abcdef"
    out = ""
    for i = 1 to 8
        out = Mid(digits, Int(v mod 16) + 1, 1) + out
        v = v \ 16
    end for
    return out
end function

' ---- shared ------------------------------------------------------------------------------------

sub m3u_report(progress as dynamic, stage as string, done as integer, total as integer)
    if type(progress) = "roAssociativeArray" then progress.report(stage, done, total)
end sub

function m3u_error(code as string, message as string) as object
    return { ok: false, error: { code: code, message: message } }
end function

' The regular expressions, compiled once per component. Each object is used for one kind of call
' only (Match/IsMatch, Replace, ReplaceAll, MatchAll or Split): the interpreter turns a regex
' global after ReplaceAll or MatchAll. No \p classes or non-ASCII inside [...]: the device's PCRE
' works on bytes.
function m3u_regex() as object
    if m.m3uRegex <> invalid then return m.m3uRegex
    q = Chr(34)
    marker = "^(|.*?[^A-Za-z0-9])"
    quality = "4k|uhd|fhd|hd|sd|hdr|hdr10|1080p|720p|2160p|480p|hevc|x26[45]|h\.?26[45]|multi(?:[- ]?sub)?|vostfr|vost"
    trimSet = "(?:\s|-|" + Chr(8211) + "|:|\||_|\.|,)+"
    m.m3uRegex = {
        duration: CreateObject("roRegex", "^[-+0-9.]*", ""),
        number: CreateObject("roRegex", "^[-+]?(?:[0-9]+\.?[0-9]*|\.[0-9]+)$", ""),
        digits: CreateObject("roRegex", "^\+?[0-9]+$", ""),
        letters: CreateObject("roRegex", "^[A-Za-z]+$", ""),
        alnum: CreateObject("roRegex", "^[a-z0-9]+$", ""),
        leadingInt: CreateObject("roRegex", "^\s*[-+]?([0-9]*)", ""),
        attrs: CreateObject("roRegex", "([^\s=," + q + "']+)\s*=\s*(" + q + "[^" + q + "]*" + q + "?|'[^']*'?|[^\s,]*)", ""),
        headerAttrs: CreateObject("roRegex", "([^\s=," + q + "']+)\s*=\s*(" + q + "[^" + q + "]*" + q + "?|'[^']*'?|[^\s]*)", ""),
        urlSplit: CreateObject("roRegex", "[,;\s]+", ""),
        sxe: CreateObject("roRegex", marker + "(s([0-9]{1,3})[ ._-]*e(?:p[ .]?)?([0-9]{1,4}))(?:[^0-9]|$)", "i"),
        nxn: CreateObject("roRegex", marker + "(([0-9]{1,2})x([0-9]{2,3}))(?:[^A-Za-z0-9]|$)", "i"),
        words: CreateObject("roRegex", marker + "(season\s*([0-9]{1,3})[\s,.:-]{0,3}episode\s*([0-9]{1,4}))(?:[^0-9]|$)", "i"),
        bracketPrefix: CreateObject("roRegex", "^\s*(?:\|[^|\s]{1,8}\||\[[^\]\s]{1,8}\]|\([A-Za-z]{2,3}\))\s*[-:|]?\s*", ""),
        dashPrefix: CreateObject("roRegex", "^\s*[A-Z0-9]{1,3}[A-Z](?:[-_][A-Z]{2,4})?\s*(?:\s-|\|)\s+", ""),
        colonPrefix: CreateObject("roRegex", "^\s*([A-Z0-9]{2,4})\s*:\s+", ""),
        parenYear: CreateObject("roRegex", "[\(\[]\s*((?:19|20)[0-9]{2})\s*[\)\]]", ""),
        dashYear: CreateObject("roRegex", "\s(?:-|" + Chr(8211) + ")\s*((?:19|20)[0-9]{2})\s*$", ""),
        bracketTag: CreateObject("roRegex", "\[[^\]]*\]", ""),
        parenTag: CreateObject("roRegex", "\(\s*(?:" + quality + "|vf|vo|dv|dual(?: audio)?|sub(?:bed|s)?|dubbed|extended|remastered|imax|3d)\s*\)", "i"),
        trailingQuality: CreateObject("roRegex", "[\s._|-]+(?:" + quality + "|dual|imax|3d)\s*$", "i"),
        spaces: CreateObject("roRegex", "\s+", ""),
        trimStart: CreateObject("roRegex", "^" + trimSet, ""),
        trimEnd: CreateObject("roRegex", trimSet + "$", ""),
        codeTag: CreateObject("roRegex", "\[\s*([A-Za-z]{2,3})\s*\]", ""),
        xc: CreateObject("roRegex", "^(https?://.+?)/(?:live/)?([^/?#]+)/([^/?#]+)/([^/?#.]+)(\.[A-Za-z0-9]+)?(\?[^#]*)?$", ""),
        flussonic: CreateObject("roRegex", "^(https?://[^/]+)/(.*)/([^/]*)(mpegts|\.m3u8)(\?[^#]*)?$", "")
    }
    return m.m3uRegex
end function
