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
'
' Each request carries its own reply node (`reply`, a Node with a `response` field) that only the
' caller observes, and the worker answers there (u_deliver in Util.brs). So an answer, which can
' be a whole group of channels, is copied to the component that asked and nowhere else, and the
' observer goes away with the answer or the cancel.

function cat_send(op as string, args as object, observer as object, callback as string) as string
    return cat_sendTo(m.global.catalog, op, args, observer, callback)
end function

' cat_send to any worker node with `request` and `response` fields.
function cat_sendTo(worker as dynamic, op as string, args as object, observer as object, callback as string) as string
    if m.catPending = invalid then
        m.catPending = {}
        m.catSeq = 0
    end if
    m.catSeq = m.catSeq + 1
    reqId = u_uid("q") + "-" + m.catSeq.ToStr()
    if worker = invalid then
        observer.callFunc(callback, { reqId: reqId, ok: false, op: op, data: invalid, error: { code: "unsupported", message: "worker not running" } })
        return reqId
    end if
    req = { reqId: reqId, op: op, args: args }
    reply = invalid
    ' m.top is the calling component; tests run without one and deliver answers by hand.
    if m.top <> invalid then
        reply = CreateObject("roSGNode", "Node")
        reply.addField("response", "assocarray", true)
        reply.observeFieldScoped("response", "cat_onResponse")
        req.reply = reply
    end if
    m.catPending[reqId] = { observer: observer, callback: callback, worker: worker, reply: reply }
    worker.request = req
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
    cat_release(entry)
    entry.worker.request = { reqId: reqId, op: "cancel", args: {} }
end sub

function cat_isPending(reqId as string) as boolean
    if m.catPending = invalid then return false
    return type(m.catPending.Lookup(reqId)) = "roAssociativeArray"
end function

' A reply node's observer: routes the answer to the callback that asked for it.
sub cat_onResponse(event as object)
    res = event.getData()
    if type(res) <> "roAssociativeArray" or m.catPending = invalid then return
    reqId = u_str(res.reqId)
    entry = m.catPending.Lookup(reqId)
    if type(entry) <> "roAssociativeArray" then return
    m.catPending.Delete(reqId)
    cat_release(entry)
    entry.observer.callFunc(entry.callback, res)
end sub

sub cat_release(entry as object)
    reply = entry.reply
    if type(reply) = "roSGNode" then reply.unobserveFieldScoped("response")
end sub
