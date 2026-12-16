' @libs: Util.brs Model.brs Store.brs Parental.brs Strings.brs Theme.brs Nav.brs Home.brs ../home/HomeCommon.brs ../screens/SearchScreen.brs
' Drive the screen with a delayed worker and manual timer events.
sub Main()
    t = newTest()
    m.stFakeRegistry = {}
    m.top = {}
    m.kb = { text: "news" }
    m.recent = { hasFocus: noFocus }
    m.recentLabel = {}
    m.rails = []
    m.page = {}
    m.empty = {}
    m.status = {}
    m.spin = {}
    m.debounce = {}
    m.searchTimer = {}
    m.retry = {}
    m.searchReq = ""
    m.shownQuery = ""
    m.state = "prompt"
    m.requests = 0

    home_onText()
    home_runSearch()
    first = m.searchReq
    onHide()
    onShow({ returning: true })
    eq(t, "return reissues interrupted request", m.requests, 2)
    ok(t, "new request active", m.searchReq <> "" and m.searchReq <> first)
    onSearchResults({ reqId: first, ok: true, data: [] })
    eq(t, "old response ignored", m.state, "searching")

    second = m.searchReq
    m.kb.text = "news hd"
    home_onText()
    eq(t, "edit cancels previous request immediately", m.searchReq, "")
    onSearchResults({ reqId: second, ok: true, data: [] })
    eq(t, "old results never labeled with new text", m.shownQuery, "")
    onHide()
    onShow({ returning: true })
    eq(t, "return during debounce sends latest text", m.sent, "news hd")
    onSearchResults({ reqId: m.searchReq, ok: true, data: [] })
    eq(t, "no matches stops search", m.state, "none")
    onHide()
    onShow({ returning: true })
    eq(t, "completed search stays put", m.requests, 3)
    m.kb.text = "sports"
    home_onText()
    home_runSearch()
    lost = m.searchReq
    home_searchTimeout()
    eq(t, "lost reply stops spinner", m.spin.active, false)
    eq(t, "timed out request canceled", m.canceled, lost)
    ok(t, "play retries", onKeyEvent("play", true))
    ok(t, "retry starts a new request", m.searchReq <> "" and m.searchReq <> lost)
    onSearchResults({ reqId: m.searchReq, ok: true, data: [] })
    home_onSeriesIndexed()
    eq(t, "index progress retries a missing series", m.sent, "sports")
    ok(t, "new request after background download", m.searchReq <> "")
    onSearchResults({ reqId: m.searchReq, ok: true, data: [
        { kind: "live", ref: "s|live|a", sourceId: "s", item: { id: "a", name: "Sports TV" } },
        { kind: "series", ref: "s|series|b", sourceId: "s", item: { id: "b", name: "Sports Night" } }
    ] })
    ok(t, "series visible in summary", Instr(1, m.status.text, "Series 1") > 0)
    home_onSeriesIndexed()
    eq(t, "no refresh churn once series found", m.searchReq, "")

    ' The relay still building its index: the screen asks again when the retry timer fires.
    m.kb.text = "batman"
    home_onText()
    home_runSearch()
    onSearchResults({ reqId: m.searchReq, ok: true, building: true, data: [] })
    eq(t, "building starts the retry timer", m.retry.control, "start")
    sent = m.requests
    home_retrySearch()
    eq(t, "retry asks again", m.requests, sent + 1)
    onSearchResults({ reqId: m.searchReq, ok: true, data: [] })
    m.retry.control = ""
    home_retrySearch()
    eq(t, "no retry after the index is ready", m.requests, sent + 1)
    finish(t)
end sub

function noFocus() as boolean
    return false
end function

function cat_send(op as string, args as object, observer as object, callback as string) as string
    m.requests = m.requests + 1
    m.sent = args.query
    return "req" + m.requests.ToStr()
end function

sub cat_cancel(id as string)
    m.canceled = id
end sub
