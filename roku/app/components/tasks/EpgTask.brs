' The guide worker shell (design.md, Guide): a long-lived task at m.global.epg running one request
' at a time, like CatalogTask. Requests { reqId, op, args } on `request`, answers
' { reqId, ok, op, data, error } on `response`. The ops call Epg.brs:
'   range   { sourceId, channels, from, to } -> epg_range(source, channels, from, to)
'   nowNext { sourceId, channels }           -> epg_nowNext(source, channels, now)
'   ingest  { sourceId, force }              -> epg_ingest(source, force, progress)
' During ingest, progress.report(stage, done, total) publishes
' m.global.epgProgress = { sourceId, stage, done, total, active }.
' Never prints URLs, credentials or MACs.

sub init()
    m.top.functionName = "epgw_run"
end sub

sub epgw_run()
    m.port = CreateObject("roMessagePort")
    m.top.observeField("request", m.port)
    m.queue = []
    while true
        if m.queue.Count() = 0 then epgw_take(wait(0, m.port))
        msg = m.port.GetMessage()
        while msg <> invalid
            epgw_take(msg)
            msg = m.port.GetMessage()
        end while
        if m.queue.Count() > 0 then
            req = m.queue.Shift()
            m.top.response = epgw_handle(req)
        end if
    end while
end sub

sub epgw_take(msg as dynamic)
    if type(msg) <> "roSGNodeEvent" then return
    epgw_enqueue(msg.getData())
end sub

' Queues a request, or for op "cancel" drops the queued request with that reqId.
sub epgw_enqueue(req as dynamic)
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

function epgw_handle(req as object) as object
    op = u_str(req.op)
    res = { reqId: u_str(req.reqId), op: op, ok: false, data: invalid, error: invalid }
    out = invalid
    try
        out = epgw_dispatch(op, u_aa(req.args))
    catch e
        print "EpgTask: "; op; " failed (error "; e.number; ")"
        out = { ok: false, error: { code: "unknown", message: "worker error" } }
    end try
    if type(out) <> "roAssociativeArray" then out = { ok: false, error: { code: "unknown", message: "no answer" } }
    res.ok = (out.ok = true)
    res.data = out.data
    res.error = out.error
    if not res.ok and type(res.error) <> "roAssociativeArray" then res.error = { code: "unknown", message: "" }
    return res
end function

function epgw_dispatch(op as string, args as object) as object
    source = st_source(u_text(args.sourceId))
    if source = invalid then return { ok: false, error: { code: "notFound", message: "unknown source" } }
    if op = "range" then return epg_range(source, u_arr(args.channels), u_num(args.from), u_num(args.to))
    if op = "nowNext" then return epg_nowNext(source, u_arr(args.channels), u_nowSec())
    if op = "ingest" then
        progress = { sourceId: source.id, report: epgw_progressReport }
        return epg_ingest(source, u_bool(args.force), progress)
    end if
    return { ok: false, error: { code: "unsupported", message: "unknown op" } }
end function

' progress.report(stage, done, total) during ingest; `m` is the progress object here.
sub epgw_progressReport(stage as string, done as integer, total as integer)
    w = GetGlobalAA()
    if w.global = invalid then return
    w.global.epgProgress = { sourceId: m.sourceId, stage: stage, done: done, total: total, active: stage <> "done" }
end sub
