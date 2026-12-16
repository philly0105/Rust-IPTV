' Relay.brs (prefix rly_): the optional VOD relay (design.md, VOD relay). A private install can
' name a relay server that remuxes one Xtream source's movies and episodes to HLS and searches that
' source's whole catalog (GET /index and /search). Needs Util.brs.
' Pure: MainScene reads the settings with rly_config, the Catalog worker builds the relay's
' addresses and reads its answers with the rest. Never logs: the addresses hold the key and the
' provider URL.
'
'   relay settings: {} when off, else { url (no trailing /), key, sourceId (an Xtream source) }

' The relay settings from the import file's `relay` { url, key, sourceId | sourceName }, the
' source resolved among `sources` (Xtream only, sourceName matched without case). {} when any part
' is missing or wrong.
function rly_config(raw as dynamic, sources as object) as object
    if type(raw) <> "roAssociativeArray" then return {}
    url = u_text(raw.url).Trim()
    while u_endsWith(url, "/")
        url = Left(url, Len(url) - 1)
    end while
    lower = LCase(url)
    if not (u_startsWith(lower, "http://") or u_startsWith(lower, "https://")) or Len(url) < 9 then return {}
    key = u_text(raw.key).Trim()
    if key = "" then return {}
    id = u_text(raw.sourceId).Trim()
    name = LCase(u_text(raw.sourceName).Trim())
    found = ""
    for each s in u_arr(sources)
        if found = "" and u_aa(s).type = "xtream" then
            if id <> "" and u_text(s.id) = id then found = id
            if id = "" and name <> "" and LCase(u_text(s.name).Trim()) = name then found = u_text(s.id)
        end if
    end for
    if found = "" then return {}
    return { url: url, key: key, sourceId: found }
end function

' true when the relay is set up for this source.
function rly_isOn(relay as dynamic, sourceId as string) as boolean
    r = u_aa(relay)
    return sourceId <> "" and u_text(r.sourceId) = sourceId and u_str(r.url) <> "" and u_str(r.key) <> ""
end function

' "compat" (re-encode to 1080p) or "copy" (the default: remux only).
function rly_mode(mode as dynamic) as string
    if u_str(mode) = "compat" then return "compat"
    return "copy"
end function

' GET <relay>/start: the relay opens `streamUrl` from `ss` seconds in.
function rly_startUrl(relay as object, streamUrl as string, ss as integer, mode as string) as string
    if ss < 0 then ss = 0
    if mode <> "live" then mode = rly_mode(mode)
    return relay.url + "/start?key=" + u_encode(u_text(relay.key)) + "&u=" + u_encode(streamUrl) + "&ss=" + ss.ToStr() + "&mode=" + mode
end function

' GET <relay>/stop or /ping (path "/stop", "/ping") for session `sid` ("" allowed).
function rly_callUrl(relay as object, path as string, sid as string) as string
    return relay.url + path + "?key=" + u_encode(u_text(relay.key)) + "&sid=" + u_encode(sid)
end function

' The player's stream from /start's answer { playlist: "/s/<sid>/index.m3u8", offset, duration,
' mode, sid, audio } -> { ok, data: { url, format: "hls", offset, duration, mode, sid } } or an
' error. `ss` and `mode` are what was asked, used when the answer leaves them out.
function rly_streamData(relay as object, reply as dynamic, ss as integer, mode as string) as object
    r = u_aa(reply)
    playlist = u_text(r.playlist)
    if not u_startsWith(playlist, "/") or u_startsWith(playlist, "//") then
        return { ok: false, error: { code: "format", message: "relay: no playlist" } }
    end if
    sid = u_text(r.sid)
    if sid = "" and u_startsWith(playlist, "/s/") then
        rest = Mid(playlist, 4)
        cut = Instr(1, rest, "/")
        if cut > 1 then sid = Left(rest, cut - 1)
    end if
    offset = ss
    if r.DoesExist("offset") and r.offset <> invalid then offset = u_num(r.offset)
    answered = u_str(r.mode)
    if answered <> "copy" and answered <> "compat" then answered = rly_mode(mode)
    if mode = "live" then answered = "live"
    return { ok: true, data: { url: relay.url + playlist, format: "hls", offset: offset, duration: u_num(r.duration), mode: answered, sid: sid } }
end function

' GET <relay>/index (path "/index") or /search for the account at `apiBase` (player_api.php with the
' user name and password): /index starts the relay's catalog index, /search asks it for `query`,
' at most `limit` results of each kind.
function rly_searchUrl(relay as object, path as string, apiBase as string, query as string, limit as integer) as string
    url = relay.url + path + "?key=" + u_encode(u_text(relay.key)) + "&u=" + u_encode(apiBase)
    if path = "/search" then url = url + "&q=" + u_encode(query) + "&limit=" + limit.ToStr()
    return url
end function
