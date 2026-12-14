' The guide worker (design.md, Guide): a long-lived task at m.global.epg running one request at a
' time, like CatalogTask. Requests { reqId, op, args } on `request`, answers
' { reqId, ok, op, data, error } on `response`. The ops call Epg.brs:
'   range   { sourceId, channels, from, to, fetch?, fetchMax? } -> { channelId: [Programme] }
'   nowNext { sourceId, channels, fetch?, fetchMax? }          -> { channelId: { now, next } }
'   ingest  { sourceId, force }                                 -> { channels, programmes }
' fetch (default true) lets range/nowNext ask the provider for channels with no cached listing, at
' most fetchMax (default 12) per request; with fetch false such channels are left out of data, so
' a screen can show what is cached at once and then ask for the rest a row at a time.
'
' Provider listings go through the Catalog worker (its shortEpg op), one request at a time, so the
' guide never adds a connection of its own. While this worker waits for the catalog or parses an
' XMLTV download it keeps answering queued range/nowNext requests that need no network.
' A range or nowNext for a source whose XMLTV guide is missing or older than 12 hours queues an
' ingest after it (not again within 30 minutes of a failure).
' During ingest m.global.epgProgress = { sourceId, stage, done, total, active, code } with stage
' "prepare" | "download" | "parse" (done/total in bytes; total 0 when unknown) | "save" |
' "done" | "error" (code = the error code).
' Never prints URLs, credentials or MACs.

sub init()
    m.top.functionName = "epgw_run"
end sub

sub epgw_run()
    m.port = CreateObject("roMessagePort")
    m.top.observeField("request", m.port)
    m.queue = []
    m.current = ""
    m.currentCanceled = false
    m.catSeq = 0
    m.ingestFailedAt = {}
    m.progressClock = CreateObject("roTimespan")
    m.lastStage = ""
    while true
        if m.queue.Count() = 0 then epgw_take(m, wait(0, m.port))
        epgw_drain(m)
        if m.queue.Count() > 0 then
            req = m.queue.Shift()
            st_pin()
            res = epgw_handle(req)
            if u_str(req.reqId) <> "" then u_deliver(m.top, req, res)
        end if
    end while
end sub

sub epgw_drain(w as object)
    msg = w.port.GetMessage()
    while msg <> invalid
        epgw_take(w, msg)
        msg = w.port.GetMessage()
    end while
end sub

sub epgw_take(w as object, msg as dynamic)
    if type(msg) <> "roSGNodeEvent" then return
    if msg.getField() <> "request" then return
    epgw_enqueue(w, msg.getData())
end sub

' Queues a request, or for op "cancel" drops the queued request with that reqId (and tells a running
' one to stop fetching).
sub epgw_enqueue(w as object, req as dynamic)
    if type(req) <> "roAssociativeArray" then return
    if u_str(req.op) = "cancel" then
        id = u_str(req.reqId)
        if id <> "" and id = u_str(w.current) then w.currentCanceled = true
        kept = []
        for each q in w.queue
            if q.reqId <> req.reqId then kept.Push(q)
        end for
        w.queue = kept
        return
    end if
    w.queue.Push(req)
end sub

function epgw_handle(req as object) as object
    op = u_str(req.op)
    res = { reqId: u_str(req.reqId), op: op, ok: false, data: invalid, error: invalid }
    m.current = res.reqId
    m.currentCanceled = false
    out = invalid
    try
        out = epgw_dispatch(op, u_aa(req.args))
    catch e
        print "EpgTask: "; op; " failed (error "; e.number; ")"
        out = { ok: false, error: { code: "unknown", message: "worker error" } }
    end try
    m.current = ""
    if type(out) <> "roAssociativeArray" then out = { ok: false, error: { code: "unknown", message: "no answer" } }
    res.ok = (out.ok = true)
    res.data = out.data
    res.error = out.error
    if not res.ok and type(res.error) <> "roAssociativeArray" then res.error = { code: "unknown", message: "" }
    return res
end function

' The source with what Epg.brs needs from settings (the Xtream xmltv.php switch); a copy, never
' saved.
function epgw_source(sourceId as string) as dynamic
    source = st_source(sourceId)
    if source = invalid then return invalid
    return u_merge(source, { xtreamXmltv: u_bool(st_getSetting("xtreamXmltv")) })
end function

function epgw_dispatch(op as string, args as object) as object
    source = epgw_source(u_text(args.sourceId))
    if source = invalid then return { ok: false, error: { code: "notFound", message: "unknown source" } }
    if op = "range" then
        out = epg_range(source, u_arr(args.channels), u_num(args.from), u_num(args.to), epgw_opts(args, true))
        epgw_maybeIngest(source)
        return out
    end if
    if op = "nowNext" then
        out = epg_nowNext(source, u_arr(args.channels), u_nowSec(), epgw_opts(args, true))
        epgw_maybeIngest(source)
        return out
    end if
    if op = "ingest" then return epgw_ingest(source, u_bool(args.force))
    return { ok: false, error: { code: "unsupported", message: "unknown op" } }
end function

function epgw_opts(args as object, allowFetch as boolean) as object
    fetch = allowFetch
    if args.DoesExist("fetch") then fetch = allowFetch and u_bool(args.fetch)
    return { fetch: fetch, fetchMax: u_num(args.fetchMax), fetcher: { fetch: epgw_fetchListing } }
end function

' ---- ingest ------------------------------------------------------------------------------------

function epgw_ingest(source as object, force as boolean) as object
    progress = { sourceId: source.id, report: epgw_progressReport }
    out = epg_ingest(source, force, progress)
    w = GetGlobalAA()
    if out.ok = true then
        w.ingestFailedAt.Delete(source.id)
        epgw_publish(w, source.id, "done", 1, 1, false, "", true)
    else
        w.ingestFailedAt[source.id] = u_nowSec()
        epgw_publish(w, source.id, "error", 0, 0, false, u_str(u_aa(out.error).code), true)
    end if
    return out
end function

' Queues a background ingest when the source's XMLTV guide is missing or stale.
sub epgw_maybeIngest(source as object)
    w = GetGlobalAA()
    now = u_nowSec()
    failed = u_num(w.ingestFailedAt.Lookup(source.id))
    if failed > 0 and now - failed < epg_retryAfter() then return
    if not epg_needsIngest(source, now) then return
    for each q in w.queue
        if u_str(q.op) = "ingest" and u_text(u_aa(q.args).sourceId) = source.id then return
    end for
    w.queue.Push({ reqId: "", op: "ingest", args: { sourceId: source.id, force: false } })
end sub

' progress.report(stage, done, total) during ingest; `m` is the progress object here.
sub epgw_progressReport(stage as string, done as integer, total as integer)
    w = GetGlobalAA()
    epgw_publish(w, m.sourceId, stage, done, total, true, "", false)
    epgw_serviceCached(w)
end sub

' Publishes m.global.epgProgress, at most every 250 ms within a stage unless `always`.
sub epgw_publish(w as object, sourceId as string, stage as string, done as integer, total as integer, active as boolean, code as string, always as boolean)
    if w.global = invalid then return
    if not always and stage = w.lastStage and w.progressClock.TotalMilliseconds() < 250 then return
    w.progressClock.Mark()
    w.lastStage = stage
    w.global.epgProgress = { sourceId: sourceId, stage: stage, done: done, total: total, active: active, code: code }
end sub

' ---- answering from cache while busy -------------------------------------------------------------

' Answers queued range/nowNext requests that need no network.
sub epgw_serviceCached(w as object)
    epgw_drain(w)
    kept = []
    for each req in w.queue
        res = epgw_tryCached(req)
        if res = invalid then
            kept.Push(req)
        else if u_str(req.reqId) <> "" then
            u_deliver(w.top, req, res)
        end if
    end for
    w.queue = kept
end sub

' The answer to a request when the cache holds all of it, else invalid.
function epgw_tryCached(req as object) as dynamic
    op = u_str(req.op)
    if op <> "range" and op <> "nowNext" then return invalid
    args = u_aa(req.args)
    source = epgw_source(u_text(args.sourceId))
    if source = invalid then return invalid
    channels = u_arr(args.channels)
    opts = { fetch: false }
    out = invalid
    try
        if op = "range" then
            out = epg_range(source, channels, u_num(args.from), u_num(args.to), opts)
        else
            out = epg_nowNext(source, channels, u_nowSec(), opts)
        end if
    catch e
        return invalid
    end try
    ' A request that may fetch is answered here only when nothing is missing.
    wantsFetch = not args.DoesExist("fetch") or u_bool(args.fetch)
    if wantsFetch then
        for each ch in channels
            id = u_text(u_aa(ch).id)
            if id <> "" and not out.data.DoesExist(id) then return invalid
        end for
    end if
    return { reqId: u_str(req.reqId), op: op, ok: true, data: out.data, error: invalid }
end function

' ---- provider listings -------------------------------------------------------------------------

' fetcher.fetch(source, channel) for Epg.brs: a channel's listing. The demo source makes its own
' (four days of half-hour fixture programmes for channels with an epgId); M3U has none; Xtream and
' Stalker go through the Catalog worker's shortEpg op.
function epgw_fetchListing(source as object, channel as object) as object
    w = GetGlobalAA()
    if w.currentCanceled = true then return { ok: false, error: { code: "unknown", message: "canceled" } }
    t = u_str(source.type)
    if t = "demo" then
        if u_text(channel.epgId) = "" then return { ok: true, data: [] }
        now = u_nowSec()
        span = epg_pastSec() + epg_futureSec()
        return { ok: true, data: demo_programmes(u_text(channel.id), now - epg_pastSec(), span \ 1800 + 1) }
    end if
    if t = "m3u" then return { ok: true, data: [] }
    return epgw_catalogCall(w, "shortEpg", { sourceId: source.id, channel: channel }, 45000)
end function

' Sends one request to the Catalog worker and waits for its answer, answering cached guide
' requests meanwhile. Gives up (and cancels it) after timeoutMs. The answer comes on a reply node
' of this call's own, watched through its own port: guide requests arriving meanwhile can't
' swallow it, and no other component's catalog answers reach this worker.
function epgw_catalogCall(w as object, op as string, args as object, timeoutMs as integer) as object
    catalog = invalid
    if w.global <> invalid then catalog = w.global.catalog
    if catalog = invalid then return { ok: false, error: { code: "unsupported", message: "catalog not running" } }
    w.catSeq = w.catSeq + 1
    reqId = "epgw-" + w.catSeq.ToStr()
    reply = CreateObject("roSGNode", "Node")
    reply.addField("response", "assocarray", true)
    replyPort = CreateObject("roMessagePort")
    reply.observeField("response", replyPort)
    catalog.request = { reqId: reqId, op: op, args: args, reply: reply }
    clock = CreateObject("roTimespan")
    out = invalid
    while out = invalid
        msg = wait(250, replyPort)
        if type(msg) = "roSGNodeEvent" then
            res = msg.getData()
            if type(res) = "roAssociativeArray" and u_str(res.reqId) = reqId then out = { ok: res.ok = true, data: res.data, error: res.error }
        end if
        if out = invalid then
            ' Guide requests that came in meanwhile and need no network get answered now.
            if w.port.PeekMessage() <> invalid then epgw_serviceCached(w)
            if clock.TotalMilliseconds() > timeoutMs or w.currentCanceled = true then
                catalog.request = { reqId: reqId, op: "cancel", args: {} }
                out = { ok: false, error: { code: "network", message: "timed out" } }
            end if
        end if
    end while
    reply.unobserveField("response")
    return out
end function
