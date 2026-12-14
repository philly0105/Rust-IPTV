' CatalogClient.brs (prefix cat_): how a render-thread component talks to a worker task
' (CatalogTask at m.global.catalog, EpgTask at m.global.epg through EpgClient.brs). Needs Util.brs.
'
'   reqId = cat_send("groups", { sourceId: "s1", kind: "live" }, m.top, "onGroups")
'
' sends { reqId, op, args } to the worker and, when the worker answers, calls
' m.top.callFunc("onGroups", res) with res = { reqId, ok, op, data, error: { code, message } }.
' The callback must be a <function> in the observer's <interface> taking one argument.
' cat_cancel(reqId) drops a request: a queued one never runs and a late answer is ignored.
' cat_post(op, args) sends a request nobody waits for (e.g. "forget" after deleting a source).
' Workers answer one request at a time, in order (the provider connection budget).

function cat_send(op as string, args as object, observer as object, callback as string) as string
    return cat_sendTo(m.global.catalog, op, args, observer, callback)
end function

' cat_send to any worker node with `request` and `response` fields.
function cat_sendTo(worker as dynamic, op as string, args as object, observer as object, callback as string) as string
    if m.catPending = invalid then
        m.catPending = {}
        m.catObserved = {}
        m.catSeq = 0
    end if
    m.catSeq = m.catSeq + 1
    reqId = u_uid("q") + "-" + m.catSeq.ToStr()
    if worker = invalid then
        observer.callFunc(callback, { reqId: reqId, ok: false, op: op, data: invalid, error: { code: "unsupported", message: "worker not running" } })
        return reqId
    end if
    key = u_str(worker.id)
    if not m.catObserved.DoesExist(key) then
        ' m.top is the calling component; tests run without one and deliver answers by hand.
        if m.top <> invalid then worker.observeFieldScoped("response", "cat_onResponse")
        m.catObserved[key] = true
    end if
    m.catPending[reqId] = { observer: observer, callback: callback, worker: worker }
    worker.request = { reqId: reqId, op: op, args: args }
    return reqId
end function

' Sends a request whose answer nobody needs.
sub cat_post(op as string, args as object)
    worker = m.global.catalog
    if worker = invalid then return
    worker.request = { reqId: u_uid("p"), op: op, args: args }
end sub

' Drops a request; its callback won't run.
sub cat_cancel(reqId as string)
    if m.catPending = invalid or reqId = "" then return
    entry = m.catPending.Lookup(reqId)
    if type(entry) <> "roAssociativeArray" then return
    m.catPending.Delete(reqId)
    entry.worker.request = { reqId: reqId, op: "cancel", args: {} }
end sub

function cat_isPending(reqId as string) as boolean
    if m.catPending = invalid then return false
    return type(m.catPending.Lookup(reqId)) = "roAssociativeArray"
end function

' The worker's `response` observer: routes an answer to the callback that asked for it.
sub cat_onResponse(event as object)
    res = event.getData()
    if type(res) <> "roAssociativeArray" or m.catPending = invalid then return
    reqId = u_str(res.reqId)
    entry = m.catPending.Lookup(reqId)
    if type(entry) <> "roAssociativeArray" then return
    m.catPending.Delete(reqId)
    entry.observer.callFunc(entry.callback, res)
end sub
