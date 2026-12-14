' Tests for app/components/lib/Logic.brs, run off the device by scripts/run-tests.mjs with the
' BrightScript interpreter (@rokucommunity/brs). Each failure prints a "FAIL" line; the runner
' fails unless the last line reads "ALL PASSED".

sub Main()
    t = { passed: 0, failed: 0 }

    ' --- server address -----------------------------------------------------------------------
    o = tsOriginFromInput("192.168.1.20:7180")
    eq(t, "ip:port", tsOriginString(o), "http://192.168.1.20:7180")
    eq(t, "trailing slash", tsOriginString(tsOriginFromInput("http://nas.local:7180/")), "http://nas.local:7180")
    eq(t, "https with path", tsOriginString(tsOriginFromInput("https://tv.example.ts.net/tv")), "https://tv.example.ts.net")
    eq(t, "default port dropped", tsOriginString(tsOriginFromInput("http://Box.LAN:80")), "http://box.lan")
    eq(t, "https 8443 kept", tsOriginString(tsOriginFromInput("HTTPS://tv.example:8443?x=1")), "https://tv.example:8443")
    eq(t, "spaces trimmed", tsOriginString(tsOriginFromInput("  gmk1:7180  ")), "http://gmk1:7180")
    eq(t, "ipv6", tsOriginString(tsOriginFromInput("http://[FE80::1]:7180/")), "http://[fe80::1]:7180")
    eq(t, "trailing dot", tsOriginString(tsOriginFromInput("nas.local.:7180")), "http://nas.local:7180")
    eq(t, "port number", tsOriginFromInput("10.0.0.2:7180").port, 7180)
    isInvalid(t, "empty", tsOriginFromInput(""))
    isInvalid(t, "blank", tsOriginFromInput("   "))
    isInvalid(t, "inner space", tsOriginFromInput("192.168.1.20 7180"))
    isInvalid(t, "ftp", tsOriginFromInput("ftp://nas.local"))
    isInvalid(t, "user info", tsOriginFromInput("http://tv:secret@nas.local:7180"))
    isInvalid(t, "port 0", tsOriginFromInput("nas.local:0"))
    isInvalid(t, "port too big", tsOriginFromInput("nas.local:65536"))
    isInvalid(t, "port letters", tsOriginFromInput("nas.local:71a0"))
    isInvalid(t, "empty port", tsOriginFromInput("nas.local:"))
    isInvalid(t, "no host", tsOriginFromInput("http://:7180"))
    isInvalid(t, "bad host char", tsOriginFromInput("nas!local"))
    isInvalid(t, "open bracket", tsOriginFromInput("http://[fe80::1"))

    ' --- URLs ---------------------------------------------------------------------------------
    base = "http://192.168.1.20:7180"
    eq(t, "rpc url", tsRpcUrl(base, "catalog.channels"), base + "/api/rpc/catalog.channels")
    eq(t, "encode unreserved", tsEncode("AZaz09-_.~"), "AZaz09-_.~")
    eq(t, "encode reserved", tsEncode("a b/c?d=e&f#g+h%"), "a%20b%2Fc%3Fd%3De%26f%23g%2Bh%25")
    eq(t, "encode utf-8", tsEncode("é€"), "%C3%A9%E2%82%AC")
    eq(t, "encode empty", tsEncode(""), "")
    stream = { url: "http://p.example/live/u/p/1.m3u8" }
    eq(t, "proxy plain", tsProxyUrl(base, stream, "src1"), base + "/api/proxy?url=http%3A%2F%2Fp.example%2Flive%2Fu%2Fp%2F1.m3u8&sourceId=src1")
    withHeaders = { url: "http://p.example/a", headers: { userAgent: "VLC/3.0", referrer: "http://r.example/", origin: "http://o.example" } }
    eq(t, "proxy headers", tsProxyUrl(base, withHeaders, "s"), base + "/api/proxy?url=http%3A%2F%2Fp.example%2Fa&sourceId=s&ua=VLC%2F3.0&referer=http%3A%2F%2Fr.example%2F&origin=http%3A%2F%2Fo.example")
    eq(t, "proxy no source", tsProxyUrl(base, stream, ""), base + "/api/proxy?url=http%3A%2F%2Fp.example%2Flive%2Fu%2Fp%2F1.m3u8")
    eq(t, "proxy empty header skipped", tsProxyUrl(base, { url: "x", headers: { userAgent: "" } }, "s"), base + "/api/proxy?url=x&sourceId=s")
    eq(t, "image", tsImageUrl(base, "https://l.example/a.png", "s1"), base + "/api/img?url=https%3A%2F%2Fl.example%2Fa.png&sourceId=s1")
    eq(t, "image none", tsImageUrl(base, invalid, "s1"), "")
    eq(t, "image data url", tsImageUrl(base, "data:image/png;base64,xx", "s1"), "")

    ' --- stream formats -----------------------------------------------------------------------
    eq(t, "kind hls", tsStreamFormat("hls", "http://x/1.ts"), "hls")
    eq(t, "kind dash", tsStreamFormat("dash", "http://x/1"), "dash")
    eq(t, "m3u8 ext", tsStreamFormat("direct", "http://x/live/1.m3u8?token=a.ts"), "hls")
    eq(t, "mpd ext", tsStreamFormat("direct", "http://x/a/manifest.mpd"), "dash")
    eq(t, "mp4 ext", tsStreamFormat("direct", "http://x/movie.MP4"), "mp4")
    eq(t, "mkv ext", tsStreamFormat("file", "http://x/movie.mkv"), "mkv")
    eq(t, "raw ts refused", tsStreamFormat("direct", "http://x/live/u/p/12.ts"), "")
    eq(t, "ts before query refused", tsStreamFormat("direct", "http://x/12.ts?x=1"), "")
    eq(t, "no extension tried as hls", tsStreamFormat("direct", "http://x.example/play/12345"), "hls")
    eq(t, "dot in host only", tsStreamFormat("direct", "http://cdn.example.ts"), "hls")
    eq(t, "extension", tsExtension("http://a.b/c.d/e.M3U8#f"), "m3u8")
    eq(t, "no extension", tsExtension("http://a.b/c.d/e"), "")

    ' --- zapping and keys ---------------------------------------------------------------------
    eq(t, "zap next", tsZapIndex(3, 1, 10), 4)
    eq(t, "zap wraps end", tsZapIndex(9, 1, 10), 0)
    eq(t, "zap wraps start", tsZapIndex(0, -1, 10), 9)
    eq(t, "zap empty", tsZapIndex(0, 1, 0), 0)
    eq(t, "zap one", tsZapIndex(0, -1, 1), 0)
    eq(t, "key up", tsPlayerAction("up"), "next")
    eq(t, "key down", tsPlayerAction("down"), "previous")
    eq(t, "key ff", tsPlayerAction("fastforward"), "next")
    eq(t, "key rw", tsPlayerAction("rewind"), "previous")
    eq(t, "key back", tsPlayerAction("back"), "close")
    eq(t, "key OK", tsPlayerAction("OK"), "info")
    eq(t, "key options", tsPlayerAction("options"), "info")
    eq(t, "key play", tsPlayerAction("play"), "playpause")
    eq(t, "key replay", tsPlayerAction("replay"), "ignore")

    ' --- auth ---------------------------------------------------------------------------------
    eq(t, "no password", tsBasicAuth("", ""), "")
    eq(t, "basic", tsBasicAuth("tv", "secret"), "Basic dHY6c2VjcmV0")
    eq(t, "basic utf-8", tsBasicAuth("tv", "pässword"), "Basic dHY6cMOkc3N3b3Jk")

    ' --- lists --------------------------------------------------------------------------------
    ref = { sourceId: "s1", contentType: "live", itemId: "42" }
    eq(t, "item key", tsItemKey(ref), "s1|live|42")
    eq(t, "same ref", tsSameRef(ref, { sourceId: "s1", contentType: "live", itemId: "42" }), true)
    eq(t, "other ref", tsSameRef(ref, { sourceId: "s1", contentType: "live", itemId: "43" }), false)
    eq(t, "ref invalid", tsSameRef(ref, invalid), false)
    live = tsLiveSources([{ id: "a", channelCount: 0 }, { id: "b", channelCount: 12 }, invalid])
    eq(t, "live sources", live.Count(), 1)
    eq(t, "live source id", live[0].id, "b")
    eq(t, "live sources invalid", tsLiveSources(invalid).Count(), 0)
    groups = tsGroups([{ id: "g1", name: "News", hidden: false, itemCount: 3 }, { id: "g2", name: "Hidden", hidden: true, itemCount: 3 }, { id: "g3", name: "Empty", hidden: false, itemCount: 0 }], "All channels")
    eq(t, "groups count", groups.Count(), 2)
    eq(t, "groups all first", groups[0].name, "All channels")
    eq(t, "groups all id", groups[0].id, "")
    eq(t, "groups news", groups[1].id, "g1")
    a = tsChannelsArgs("s1", "", 200, 100)
    eq(t, "args no group", a.DoesExist("categoryId"), false)
    eq(t, "args offset", a.query.offset, 200)
    eq(t, "args limit", a.query.limit, 100)
    eq(t, "args server order", a.query.DoesExist("sort"), false)
    eq(t, "args group", tsChannelsArgs("s1", "g1", 0, 100).categoryId, "g1")
    eq(t, "page offset", tsPageOffset(250, 100), 200)
    eq(t, "page offset start", tsPageOffset(99, 100), 0)
    eq(t, "load more near end", tsShouldLoadMore(85, 100, 500, 20), true)
    eq(t, "no load mid list", tsShouldLoadMore(50, 100, 500, 20), false)
    eq(t, "no load when all", tsShouldLoadMore(99, 100, 100, 20), false)
    eq(t, "label number", tsChannelLabel({ name: "BBC One", number: 12 }), "12  BBC One")
    eq(t, "label no number", tsChannelLabel({ name: "BBC One" }), "BBC One")
    nn = { "s1|live|42": { now: { title: "News at Ten" } }, "s1|live|43": {} }
    eq(t, "now title", tsNowTitle(nn, ref), "News at Ten")
    eq(t, "now missing", tsNowTitle(nn, { sourceId: "s1", contentType: "live", itemId: "43" }), "")
    eq(t, "now none", tsNowTitle(invalid, ref), "")

    ' --- parental -----------------------------------------------------------------------------
    eq(t, "gate ask", tsParentalGateApplies({ enabled: true, mode: "ask" }), true)
    eq(t, "gate hide", tsParentalGateApplies({ enabled: true, mode: "hide" }), false)
    eq(t, "gate off", tsParentalGateApplies({ enabled: false, mode: "ask" }), false)
    eq(t, "gate invalid", tsParentalGateApplies(invalid), false)
    eq(t, "locked", tsIsLocked([{ sourceId: "s1", contentType: "live", itemId: "42" }], ref), true)
    eq(t, "not locked", tsIsLocked([], ref), false)

    ' --- headers and errors -------------------------------------------------------------------
    merged = tsMergeHeaders({ userAgent: "A", referrer: "R" }, { userAgent: "B", origin: "" })
    eq(t, "merge override", merged.userAgent, "B")
    eq(t, "merge keep", merged.referrer, "R")
    eq(t, "merge empty skipped", merged.DoesExist("origin"), false)
    isInvalid(t, "merge none", tsMergeHeaders(invalid, {}))
    eq(t, "server error", tsHttpError(400, { code: "invalid", message: "bad" }, "").message, "bad")
    eq(t, "server error code", tsHttpError(400, { code: "invalid", message: "bad" }, "").code, "invalid")
    eq(t, "unreachable", tsHttpError(-6, invalid, "Couldn't connect").code, "network")
    eq(t, "unreachable text", tsHttpError(-6, invalid, "Couldn't connect").message, "Can't reach the server: Couldn't connect")
    eq(t, "auth", tsHttpError(401, invalid, "").code, "auth")
    eq(t, "bad gateway", tsHttpError(502, "Bad Gateway", "").code, "network")
    eq(t, "error text", tsErrorText({ message: "x" }), "x")
    eq(t, "error text none", tsErrorText(invalid), "Something went wrong")
    eq(t, "num float", tsNum(3.7), 3)
    eq(t, "num string", tsNum("3"), 0)
    eq(t, "str number", tsStr(3), "")

    print "passed: "; t.passed; " failed: "; t.failed
    if t.failed = 0 then print "ALL PASSED"
end sub

sub eq(t as object, name as string, actual as dynamic, expected as dynamic)
    same = false
    if type(actual) = type(expected) or (isString(actual) and isString(expected)) or (isNumber(actual) and isNumber(expected)) or (isBool(actual) and isBool(expected)) then
        same = actual = expected
    end if
    if same then
        t.passed = t.passed + 1
    else
        t.failed = t.failed + 1
        print "FAIL "; name; ": got ["; show(actual); "] want ["; show(expected); "]"
    end if
end sub

sub isInvalid(t as object, name as string, actual as dynamic)
    if actual = invalid then
        t.passed = t.passed + 1
    else
        t.failed = t.failed + 1
        print "FAIL "; name; ": got a value, want invalid"
    end if
end sub

function show(v as dynamic) as string
    if v = invalid then return "invalid"
    if isString(v) then return v
    if isNumber(v) then return v.ToStr()
    if isBool(v) then
        if v then return "true"
        return "false"
    end if
    return type(v)
end function

function isString(v as dynamic) as boolean
    t = type(v)
    return t = "String" or t = "roString"
end function

function isNumber(v as dynamic) as boolean
    t = type(v)
    return t = "Integer" or t = "roInt" or t = "roInteger" or t = "LongInteger" or t = "Float" or t = "roFloat" or t = "Double" or t = "roDouble"
end function

function isBool(v as dynamic) as boolean
    t = type(v)
    return t = "Boolean" or t = "roBoolean"
end function
