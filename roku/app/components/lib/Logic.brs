' The channel's decisions that need no SceneGraph node, so tests/logic.test.brs runs them off the
' device (npm test in roku/): the server address, the URLs built from it, which streams Roku can
' play, and what each remote key does. Everything here is a pure function.

' The server the channel talks to, from what was typed on the setup screen: "192.168.1.20:7180",
' "http://nas.local:7180/" or "https://tv.example.ts.net/tv". A missing scheme means http, the way
' the server runs on a home network. Returns { scheme, host, port }, or invalid when it isn't a web
' address. User info ("user:pass@host") is refused: the password has its own field.
function tsOriginFromInput(input as string) as object
    text = input.Trim()
    if text = "" then return invalid
    for i = 1 to Len(text)
        c = Asc(Mid(text, i, 1))
        if c <= 32 or c = 127 then return invalid
    end for

    sep = Instr(1, text, "://")
    if sep = 0 then
        scheme = "http"
        rest = text
    else
        scheme = LCase(Left(text, sep - 1))
        rest = Mid(text, sep + 3)
    end if
    if scheme <> "http" and scheme <> "https" then return invalid

    ' The authority ends at the first "/", "?" or "#".
    authority = rest
    for each mark in ["/", "?", "#"]
        at = Instr(1, authority, mark)
        if at > 0 then authority = Left(authority, at - 1)
    end for
    if authority = "" or Instr(1, authority, "@") > 0 then return invalid

    portText = ""
    if Left(authority, 1) = "[" then
        closeAt = Instr(1, authority, "]")
        if closeAt = 0 then return invalid
        host = Mid(authority, 2, closeAt - 2)
        after = Mid(authority, closeAt + 1)
        if after <> "" then
            if Left(after, 1) <> ":" then return invalid
            portText = Mid(after, 2)
            if portText = "" then return invalid
        end if
        if host = "" then return invalid
        for i = 1 to Len(host)
            if Instr(1, "0123456789abcdefABCDEF:.", Mid(host, i, 1)) = 0 then return invalid
        end for
        host = "[" + LCase(host) + "]"
    else
        colon = Instr(1, authority, ":")
        if colon > 0 then
            host = Left(authority, colon - 1)
            portText = Mid(authority, colon + 1)
            if portText = "" then return invalid
        else
            host = authority
        end if
        host = LCase(host)
        if Right(host, 1) = "." then host = Left(host, Len(host) - 1)
        if host = "" then return invalid
        for i = 1 to Len(host)
            if Instr(1, "abcdefghijklmnopqrstuvwxyz0123456789.-_", Mid(host, i, 1)) = 0 then return invalid
        end for
    end if

    port = tsDefaultPort(scheme)
    if portText <> "" then
        if Len(portText) > 5 then return invalid
        for i = 1 to Len(portText)
            if Instr(1, "0123456789", Mid(portText, i, 1)) = 0 then return invalid
        end for
        port = Val(portText, 10)
        if port < 1 or port > 65535 then return invalid
    end if
    return { scheme: scheme, host: host, port: port }
end function

function tsDefaultPort(scheme as string) as integer
    if scheme = "https" then return 443
    return 80
end function

' "https://tv.example:8443", with the port left out when it is the scheme's default.
function tsOriginString(origin as object) as string
    out = origin.scheme + "://" + origin.host
    if origin.port <> tsDefaultPort(origin.scheme) then out = out + ":" + origin.port.ToStr()
    return out
end function

' The URL of one of the server's JSON calls: POST /api/rpc/{cmd}.
function tsRpcUrl(base as string, cmd as string) as string
    return base + "/api/rpc/" + tsEncode(cmd)
end function

' A query-string value: UTF-8, every byte but A-Z a-z 0-9 - _ . ~ as %XX.
function tsEncode(value as string) as string
    if value = "" then return ""
    bytes = CreateObject("roByteArray")
    bytes.FromAsciiString(value)
    out = ""
    for each b in bytes
        if (b >= 48 and b <= 57) or (b >= 65 and b <= 90) or (b >= 97 and b <= 122) or b = 45 or b = 46 or b = 95 or b = 126 then
            out = out + Chr(b)
        else
            out = out + "%" + tsHexByte(b)
        end if
    end for
    return out
end function

function tsHexByte(b as integer) as string
    digits = "0123456789ABCDEF"
    return Mid(digits, (b \ 16) + 1, 1) + Mid(digits, (b mod 16) + 1, 1)
end function

' A stream through the server's media proxy (`absoluteProxyUrl` in src/api/transport.ts, with the
' same parameters in the same order). The proxy applies the source's request headers, rewrites HLS
' playlists so segments come back through it, and the player only ever talks to the server.
' `source` is a PlayerSource: { url, headers?: { userAgent, referrer, origin } }.
function tsProxyUrl(base as string, source as object, sourceId as string) as string
    q = "url=" + tsEncode(source.url)
    if sourceId <> "" then q = q + "&sourceId=" + tsEncode(sourceId)
    h = source.headers
    if h <> invalid then
        if tsStr(h.userAgent) <> "" then q = q + "&ua=" + tsEncode(h.userAgent)
        if tsStr(h.referrer) <> "" then q = q + "&referer=" + tsEncode(h.referrer)
        if tsStr(h.origin) <> "" then q = q + "&origin=" + tsEncode(h.origin)
    end if
    return base + "/api/proxy?" + q
end function

' A channel logo through the server's image cache (`/api/img`), or "" when it has none.
function tsImageUrl(base as string, logoUrl as dynamic, sourceId as string) as string
    url = tsStr(logoUrl)
    if url = "" then return ""
    lower = LCase(url)
    if Left(lower, 7) <> "http://" and Left(lower, 8) <> "https://" then return ""
    return base + "/api/img?url=" + tsEncode(url) + "&sourceId=" + tsEncode(sourceId)
end function

' The Video node's streamFormat for a PlayerSource kind ("hls", "dash", "direct", "file") and URL,
' or "" when Roku can't play it. Roku plays HLS, DASH, MP4 and MKV, but not raw MPEG-TS over plain
' HTTP, which many M3U playlists list (Xtream sources are asked for HLS instead). A direct URL with
' no telling extension is tried as HLS, which most extensionless live URLs are.
function tsStreamFormat(kind as dynamic, url as dynamic) as string
    k = LCase(tsStr(kind))
    if k = "hls" then return "hls"
    if k = "dash" then return "dash"
    ext = tsExtension(tsStr(url))
    if ext = "m3u8" or ext = "m3u" then return "hls"
    if ext = "mpd" then return "dash"
    if ext = "mp4" or ext = "m4v" or ext = "mov" then return "mp4"
    if ext = "mkv" or ext = "webm" then return "mkv"
    if ext = "mp3" then return "mp3"
    if ext = "ts" or ext = "mts" or ext = "m2ts" or ext = "flv" or ext = "avi" then return ""
    return "hls"
end function

' The lowercased extension of a URL's path ("m3u8"), or "".
function tsExtension(url as string) as string
    path = url
    for each mark in ["?", "#"]
        at = Instr(1, path, mark)
        if at > 0 then path = Left(path, at - 1)
    end for
    scheme = Instr(1, path, "://")
    if scheme > 0 then
        slash = Instr(scheme + 3, path, "/")
        if slash = 0 then return ""
        path = Mid(path, slash)
    end if
    lastSlash = 0
    lastDot = 0
    for i = 1 to Len(path)
        c = Mid(path, i, 1)
        if c = "/" then lastSlash = i
        if c = "." then lastDot = i
    end for
    if lastDot <= lastSlash then return ""
    return LCase(Mid(path, lastDot + 1))
end function

' The channel index a zap of `step` lands on, wrapping at both ends like a TV does (`zapIndex` in
' src/features/tv/focus.ts).
function tsZapIndex(current as integer, stepBy as integer, count as integer) as integer
    if count <= 0 then return 0
    return (((current + stepBy) mod count) + count) mod count
end function

' What a remote key does while a channel plays. The Roku remote has no channel keys, so Up is the
' next channel and Down the previous one, as on a set-top box and in the Fire TV app.
function tsPlayerAction(key as string) as string
    k = LCase(key)
    if k = "up" or k = "fastforward" then return "next"
    if k = "down" or k = "rewind" then return "previous"
    if k = "back" then return "close"
    if k = "ok" or k = "options" or k = "left" or k = "right" or k = "info" then return "info"
    if k = "play" then return "playpause"
    return "ignore"
end function

' The Authorization header for the server's password (Caddy's basic_auth in deploy/), or "".
function tsBasicAuth(user as string, password as string) as string
    if user = "" and password = "" then return ""
    bytes = CreateObject("roByteArray")
    bytes.FromAsciiString(user + ":" + password)
    return "Basic " + bytes.ToBase64String()
end function

' The key `epg.nowNext` answers under: "sourceId|contentType|itemId".
function tsItemKey(ref as object) as string
    return tsStr(ref.sourceId) + "|" + tsStr(ref.contentType) + "|" + tsStr(ref.itemId)
end function

' True when two ItemRefs point at the same item.
function tsSameRef(a as dynamic, b as dynamic) as boolean
    if a = invalid or b = invalid then return false
    return tsItemKey(a) = tsItemKey(b)
end function

' The sources with live channels, in the server's order.
function tsLiveSources(sources as dynamic) as object
    out = []
    if type(sources) <> "roArray" then return out
    for each s in sources
        if s <> invalid and tsNum(s.channelCount) > 0 then out.Push(s)
    end for
    return out
end function

' The groups column: "All channels" first, then the groups the server lists that have channels.
' Each entry is { id, name }; All channels has id "".
function tsGroups(categories as dynamic, allLabel as string) as object
    out = [{ id: "", name: allLabel }]
    if type(categories) <> "roArray" then return out
    for each c in categories
        if c <> invalid and c.hidden <> true and tsNum(c.itemCount) > 0 then out.Push({ id: tsStr(c.id), name: tsStr(c.name) })
    end for
    return out
end function

' `catalog.channels` arguments for one page of a group ("" = all channels), in the server's own
' order, as the web app's TV mode asks (`channelPageArgs`).
function tsChannelsArgs(sourceId as string, groupId as string, offset as integer, limit as integer) as object
    args = { sourceId: sourceId, query: { offset: offset, limit: limit } }
    if groupId <> "" then args.categoryId = groupId
    return args
end function

' The offset of the page that holds `index`.
function tsPageOffset(index as integer, pageSize as integer) as integer
    return (index \ pageSize) * pageSize
end function

' True when the list should fetch its next page: focus is within `ahead` rows of the end of what
' is loaded and the server has more.
function tsShouldLoadMore(focused as integer, loaded as integer, total as integer, ahead as integer) as boolean
    return loaded < total and focused >= loaded - ahead
end function

' A row's first line: "12  BBC One", or the name alone.
function tsChannelLabel(channel as object) as string
    name = tsStr(channel.name)
    if channel.number <> invalid then return tsNum(channel.number).ToStr() + "  " + name
    return name
end function

' The programme on now for a channel, from an `epg.nowNext` answer, or "".
function tsNowTitle(nowNext as dynamic, ref as object) as string
    if type(nowNext) <> "roAssociativeArray" then return ""
    entry = nowNext.Lookup(tsItemKey(ref))
    if entry = invalid or entry.now = invalid then return ""
    return tsStr(entry.now.title)
end function

' Whether a parental status means locks must be checked before playing: controls on and in Ask
' mode. In Hide mode the server leaves locked channels out of every list.
function tsParentalGateApplies(status as dynamic) as boolean
    if type(status) <> "roAssociativeArray" then return false
    return status.enabled = true and tsStr(status.mode) = "ask"
end function

' True when `parental.check`'s answer (the locked refs) includes `ref`.
function tsIsLocked(lockedRefs as dynamic, ref as object) as boolean
    if type(lockedRefs) <> "roArray" then return false
    for each r in lockedRefs
        if tsSameRef(r, ref) then return true
    end for
    return false
end function

' The request headers of an M3U channel: the playlist's, with the channel's own on top
' (`mergeHeaders` in the web app). invalid when there are none.
function tsMergeHeaders(sourceHeaders as dynamic, channelHeaders as dynamic) as dynamic
    out = {}
    for each h in [sourceHeaders, channelHeaders]
        if type(h) = "roAssociativeArray" then
            for each k in ["userAgent", "referrer", "origin"]
                v = tsStr(h.Lookup(k))
                if v <> "" then out[k] = v
            end for
        end if
    end for
    if out.Count() = 0 then return invalid
    return out
end function

' What an RPC failure says to the viewer: the server's own message, or why it couldn't be reached.
function tsErrorText(err as dynamic) as string
    if type(err) <> "roAssociativeArray" then return "Something went wrong"
    msg = tsStr(err.message)
    if msg <> "" then return msg
    return "Something went wrong"
end function

' The error of a failed HTTP call, as the web app's RpcError: the server's { code, message } when
' it sent one, else a code from the status (0 or below = the server couldn't be reached).
function tsHttpError(status as integer, body as dynamic, failure as string) as object
    if type(body) = "roAssociativeArray" and tsStr(body.code) <> "" and body.message <> invalid then
        return { code: tsStr(body.code), message: tsStr(body.message) }
    end if
    if status <= 0 then
        text = "Can't reach the server"
        if failure <> "" then text = text + ": " + failure
        return { code: "network", message: text }
    end if
    if status = 401 or status = 403 then return { code: "auth", message: "The server refused the user name or password" }
    if status = 404 then return { code: "not_found", message: "Not found on the server (HTTP 404)" }
    if status = 504 then return { code: "timeout", message: "The server took too long to answer" }
    if status >= 502 then return { code: "network", message: "Can't reach the server (HTTP " + status.ToStr() + ")" }
    return { code: "internal", message: "HTTP " + status.ToStr() }
end function

' A value as a string: "" for invalid or anything that isn't a string.
function tsStr(v as dynamic) as string
    if v = invalid then return ""
    t = type(v)
    if t = "roString" or t = "String" then return v
    return ""
end function

' A value as an integer: 0 for invalid or anything that isn't a number.
function tsNum(v as dynamic) as integer
    if v = invalid then return 0
    t = type(v)
    if t = "roInt" or t = "Integer" or t = "roInteger" or t = "LongInteger" or t = "roLongInteger" then return v
    if t = "roFloat" or t = "Float" or t = "roDouble" or t = "Double" then return Int(v)
    return 0
end function
