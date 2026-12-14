' Stalker.brs (prefix stk_, owner: providers): Stalker/Ministra portal client, ported from
' crates/iptv-core/src/stalker: endpoint discovery, MAG headers, handshake (prehash = SHA-1 of the
' MAC, roEVPDigest), get_profile, a session cached per source with one re-handshake on an auth
' failure, genres and channels, VOD and series categories and items, create_link, short EPG and
' account info. Needs Util.brs, Model.brs, Cache.brs, Http.brs and Xtream.brs (its lenient
' readers and date helpers).
'
' Every op returns { ok: true, data } or { ok: false, error: { code, message } } with the codes of
' design.md. Portal traffic only through Http.brs, only from a worker task. The MAC (in the
' cookie), the token and stream links are secrets: never print them.
'
'   stk_sync(source, progress) -> data { counts }
'       Two commits. First the channels (get_all_channels, or paging get_ordered_list when the
'       portal refuses it) and the radio stations (a "Radio" group) with the last sync's movies
'       and series, so Live TV opens at once.
'       Then movies and series, paged one category at a time (each category's pages are written
'       before the next is asked for), committed with the channels. A section that fails keeps
'       its previous rows; an auth error stops the sync.
'   stk_movieInfo(source, id), stk_seriesInfo(source, id)
'       Details come from what the sync stored (stk-{kind}-{n}.txt shards in the source's cache
'       folder); seasons and episodes are asked from the portal. Episodes carry `cmd`, `series`
'       (the episode number create_link wants, 0 for VOD episodes), and for VOD episodes
'       `mediaId` / `hasFiles`, which streamUrl needs back.
'   stk_streamUrl(source, args) -> { url, format, headers } through create_link (a request), so
'       the worker never answers it from the cache during a sync. Catch-up finds the archived
'       programme in the day tables and asks tv_archive/create_link.
'   stk_account(source) -> { status, expires, maxConnections, activeConnections }
'   stk_shortEpg(source, channel) -> [Programme] (itv/get_short_epg)
' For the guide worker (EpgTask, which must include this file and Xtream.brs):
'   stk_dataTable(source, channel, daySec) -> [Programme] of the day table holding daySec
'
' Items keep what playback needs: channels `cmd` (and `direct` when the portal says the command
' is a plain link), radio stations also `radio`, movies `cmd` / `hasFiles`. Stations get ids
' "radio:{id}" and movies listed as series "vod:{id}", so they never clash with other ids.

function stk_magUserAgent() as string
    return "Mozilla/5.0 (QtEmbedded; U; Linux; C) AppleWebKit/533.3 (KHTML, like Gecko) MAG200 stbapp ver: 2 rev: 250 Safari/533.3"
end function

' The fixed MAG250 profile parameters of get_profile.
function stk_profileParams() as object
    return [
        ["hd", "1"],
        ["ver", "ImageDescription: 0.2.18-r14-pub-250; ImageDate: Fri Jan 15 15:20:44 EET 2016; PORTAL version: 5.6.0; API Version: JS API version: 328; STB API version: 134; Player Engine version: 0x566"],
        ["num_banks", "2"],
        ["stb_type", "MAG250"],
        ["client_type", "STB"],
        ["image_version", "218"],
        ["video_out", "hdmi"],
        ["hw_version", "1.7-BD-00"]
    ]
end function

' Most rows read from one paged listing (each page is one request).
function stk_maxWalkItems() as integer
    return 100000
end function

' ---- portal addresses --------------------------------------------------------------------------

' { origin, path } of a URL (path without query, fragment and trailing slashes), or invalid.
function stk_urlParts(raw as string) as dynamic
    origin = u_parseOrigin(raw)
    if origin = invalid then return invalid
    text = raw.Trim()
    sep = Instr(1, text, "://")
    if sep = 0 then return invalid
    rest = Mid(text, sep + 3)
    for each mark in ["?", "#"]
        at = Instr(1, rest, mark)
        if at > 0 then rest = Left(rest, at - 1)
    end for
    slash = Instr(1, rest, "/")
    path = ""
    if slash > 0 then path = xt_trimSlashes(Mid(rest, slash))
    return { origin: u_originString(origin), scheme: origin.scheme, host: origin.host, path: path }
end function

' The API endpoints to try for a typed portal, in order: a pasted .php endpoint first, then
' portal.php, server/load.php, stalker_portal/server/load.php (never nested twice) and c/portal.php.
function stk_endpointCandidates(raw as string) as object
    parts = stk_urlParts(raw)
    if parts = invalid then return []
    path = parts.path
    out = []
    if LCase(Right(path, 4)) = ".php" then
        out.Push(parts.origin + path)
        base = xt_re("/portal\.php$", "i").Replace(path, "")
        base = xt_re("/server/load\.php$", "i").Replace(base, "")
        base = xt_re("/[^/]*\.php$", "i").Replace(base, "")
    else
        base = xt_re("/c$", "i").Replace(path, "")
    end if
    out.Push(parts.origin + base + "/portal.php")
    out.Push(parts.origin + base + "/server/load.php")
    if not xt_re("/stalker_portal(/|$)", "i").IsMatch(base) then out.Push(parts.origin + base + "/stalker_portal/server/load.php")
    out.Push(parts.origin + base + "/c/portal.php")
    unique = []
    seen = {}
    for each c in out
        if not seen.DoesExist(c) then
            seen[c] = true
            unique.Push(c)
        end if
    end for
    return unique
end function

' The installation path of an endpoint: "/stalker_portal" for .../stalker_portal/server/load.php,
' "" for /portal.php.
function stk_installBase(endpoint as string) as string
    parts = stk_urlParts(endpoint)
    if parts = invalid then return ""
    path = parts.path
    api = xt_re("/(?:portal\.php|server/load\.php|[^/]*\.php)$", "i")
    if api.IsMatch(path) then return api.Replace(path, "")
    segs = path.Split("/")
    for i = 1 to segs.Count() - 1
        if segs[i] = "stalker_portal" or segs[i] = "c" or segs[i] = "portal" then
            out = ""
            for j = 1 to i
                out = out + "/" + segs[j]
            end for
            return out
        end if
    end for
    return ""
end function

' A portal-relative logo or poster made absolute; "" for none ("0", "null", other schemes).
function stk_absolutize(endpoint as string, raw as dynamic) as string
    value = xt_s(raw)
    if value = "" or value = "0" or LCase(value) = "null" then return ""
    if stk_hasHttp(value) then return value
    ep = stk_endpointInfo(endpoint)
    parts = ep.parts
    if Left(value, 2) = "//" then
        scheme = "http"
        if parts <> invalid then scheme = parts.scheme
        return scheme + ":" + value
    end if
    if parts = invalid then return ""
    if Left(value, 1) = "/" then return parts.origin + value
    if Instr(1, value, "://") > 0 then return ""
    return parts.origin + ep.base + "/" + value
end function

' { parts, base } of an endpoint, remembered for the last endpoint asked (a sync makes every logo
' and poster absolute against the same one).
function stk_endpointInfo(endpoint as string) as object
    info = m.stkEndpointInfo
    if type(info) = "roAssociativeArray" and info.endpoint = endpoint then return info
    info = { endpoint: endpoint, parts: stk_urlParts(endpoint), base: stk_installBase(endpoint) }
    m.stkEndpointInfo = info
    return info
end function

' The lowercased host of an http(s) URL ("" when there is none), without parsing the whole URL.
function stk_hostOf(url as string) as string
    sep = Instr(1, url, "://")
    if sep = 0 then return ""
    rest = Mid(url, sep + 3)
    for each mark in ["/", "?", "#"]
        at = Instr(1, rest, mark)
        if at > 0 then rest = Left(rest, at - 1)
    end for
    at = Instr(1, rest, "@")
    if at > 0 then rest = Mid(rest, at + 1)
    if Left(rest, 1) = "[" then
        closeAt = Instr(1, rest, "]")
        if closeAt > 0 then return LCase(Left(rest, closeAt))
        return LCase(rest)
    end if
    at = Instr(1, rest, ":")
    if at > 0 then rest = Left(rest, at - 1)
    return LCase(rest)
end function

function stk_hasHttp(v as string) as boolean
    lower = LCase(Left(v, 8))
    return Left(lower, 7) = "http://" or lower = "https://"
end function

' An http(s) URL with a host.
function stk_isPlayableHttp(v as string) as boolean
    if not stk_hasHttp(v) then return false
    rest = Mid(v, Instr(1, v, "://") + 3)
    return rest <> "" and Left(rest, 1) <> "/"
end function

' ---- requests ----------------------------------------------------------------------------------

' encodeURIComponent: every byte but A-Z a-z 0-9 - _ . ! ~ * ' ( ) as %XX.
function stk_encodeComponent(value as string) as string
    return stk_encodeKeeping(value, "-_.!~*'()")
end function

' A cmd value, nearly raw as a MAG sends it: %XX sequences pass, & # ; spaces and non-ASCII don't.
function stk_encodeCmd(value as string) as string
    return stk_encodeKeeping(value, "-_.~!*()/:?@$,+=[]%")
end function

function stk_encodeKeeping(value as string, marks as string) as string
    if value = "" then return ""
    bytes = CreateObject("roByteArray")
    bytes.FromAsciiString(value)
    out = ""
    for each b in bytes
        keep = (b >= 48 and b <= 57) or (b >= 65 and b <= 90) or (b >= 97 and b <= 122)
        if not keep and b < 128 then keep = Instr(1, marks, Chr(b)) > 0
        if keep then
            out = out + Chr(b)
        else
            out = out + "%" + u_hexByte(b)
        end if
    end for
    return out
end function

' endpoint?k=v&...&JsHttpRequest=1-xml. `params` is [[key, value]] in order.
function stk_requestUrl(endpoint as string, params as object) as string
    base = endpoint
    for each mark in ["?", "#"]
        at = Instr(1, base, mark)
        if at > 0 then base = Left(base, at - 1)
    end for
    query = ""
    hasJs = false
    for each p in params
        if p[0] = "JsHttpRequest" then hasJs = true
        if p[0] = "cmd" then
            v = stk_encodeCmd(p[1])
        else
            v = stk_encodeComponent(p[1])
        end if
        if query <> "" then query = query + "&"
        query = query + p[0] + "=" + v
    end for
    if not hasJs then
        if query <> "" then query = query + "&"
        query = query + "JsHttpRequest=1-xml"
    end if
    return base + "?" + query
end function

' The SHA-1 of a text as uppercase hex ("" when roEVPDigest is missing, as in the interpreter).
function stk_sha1Upper(text as string) as string
    digest = CreateObject("roEVPDigest")
    if digest = invalid then return ""
    digest.Setup("sha1")
    bytes = CreateObject("roByteArray")
    bytes.FromAsciiString(text)
    return UCase(digest.Process(bytes))
end function

' The handshake prehash: SHA-1 of the uppercase MAC.
function stk_prehash(mac as string) as string
    return stk_sha1Upper(UCase(mac.Trim()))
end function

function stk_randomHex40() as string
    hex = "abcdef0123456789"
    out = ""
    for i = 1 to 40
        out = out + Mid(hex, Rnd(16), 1)
    end for
    return out
end function

' The headers a MAG sends with every portal request.
function stk_headers(sess as object, token as string) as object
    h = {}
    h["X-User-Agent"] = "Model: MAG250; Link: WiFi"
    h["Accept"] = "*/*"
    h["Cookie"] = "mac=" + sess.mac + "; stb_lang=en; timezone=Europe/Paris"
    if token <> "" then h["Authorization"] = "Bearer " + token
    return h
end function

' What a portal answer is: { kind: "js", js } (the `js` member), { kind: "auth", message } (one
' of the middleware's refusals, in any envelope), or kind "empty", "html" or "other".
function stk_classify(body as string) as object
    text = xt_stripBom(body).Trim()
    if text = "" then return { kind: "empty" }
    if stk_isAuthBody(text) then return { kind: "auth", message: text }
    if Left(text, 1) = "<" then return { kind: "html" }
    v = xt_parseJson(text)
    if u_isString(v) then
        if stk_isAuthBody(v) then return { kind: "auth", message: v }
        return { kind: "other" }
    end if
    if type(v) <> "roAssociativeArray" or not v.DoesExist("js") then return { kind: "other" }
    js = v.js
    if u_isString(js) and stk_isAuthPhrase(js) then return { kind: "auth", message: js }
    if type(js) = "roAssociativeArray" then
        for each key in ["error", "msg"]
            text = js.Lookup(key)
            if u_isString(text) and stk_isAuthPhrase(text) then return { kind: "auth", message: text }
        end for
    end if
    return { kind: "js", js: js }
end function

' One of the three plain-text refusals, as the whole body (64 characters at most).
function stk_isAuthBody(text as string) as boolean
    body = text.Trim()
    if body = "" or Len(body) > 64 then return false
    for each pattern in ["^authorization\s+failed[.!]*(?:\s+\d+)?$", "^access\s+denied[.!]*$", "^unauthorized\s+request[.!]*$"]
        if xt_re(pattern, "i").IsMatch(body) then return true
    end for
    return false
end function

' The wider phrase check for js.error / js.msg.
function stk_isAuthPhrase(text as string) as boolean
    phrase = text.Trim()
    if phrase = "" or Len(phrase) > 200 then return false
    return xt_re("authorization|access\s+denied|unauthorized|auth\s+failed|invalid\s+token", "i").IsMatch(phrase)
end function

' One exchange: -> { ok: true, kind: "js" | "auth", js, message } or { ok: false, error, noAnswer }.
' 401 and 403 count as auth refusals; an empty answer is "network", a page or garbage "format".
function stk_raw(sess as object, endpoint as string, params as object, token as string, timeoutMs as integer, attempts as integer) as object
    url = stk_requestUrl(endpoint, params)
    opts = { userAgent: sess.ua, headers: stk_headers(sess, token), timeoutMs: timeoutMs }
    res = http_get(url, opts)
    if not res.ok and attempts > 1 and xt_retryable(res) then
        sleep(1000)
        res = http_get(url, opts)
    end if
    label = stk_label(params)
    if res.status = 401 or res.status = 403 then return { ok: true, kind: "auth", message: "HTTP " + res.status.ToStr() }
    if not res.ok then
        print "Stalker: "; label; " failed ("; u_str(u_aa(res.error).code); ")"
        return { ok: false, error: res.error, noAnswer: res.status <= 0 }
    end if
    c = stk_classify(u_str(res.body))
    if c.kind = "js" or c.kind = "auth" then
        c.ok = true
        return c
    end if
    if c.kind = "empty" then return stk_failNoted("network", label + ": the portal sent an empty answer")
    if c.kind = "html" then return stk_failNoted("format", label + ": the portal answered with a web page")
    return stk_failNoted("format", label + ": not a Stalker answer")
end function

function stk_failNoted(code as string, message as string) as object
    print "Stalker: "; message
    return { ok: false, error: { code: code, message: message }, noAnswer: false }
end function

function stk_label(params as object) as string
    t = ""
    a = ""
    for each p in params
        if p[0] = "type" then t = p[1]
        if p[0] = "action" then a = p[1]
    end for
    return t + "/" + a
end function

' ---- session -----------------------------------------------------------------------------------

' The session of a source: { sourceId, portal, mac, ua, endpoint, token, random, identity, profile }.
' Kept for the worker's life and in stk-session.json (endpoint, token, random), so a restart and
' the guide worker reuse the login. A changed portal or MAC starts over.
function stk_session(source as object) as object
    if type(m.stkSessions) <> "roAssociativeArray" then m.stkSessions = {}
    portal = u_str(source.portal).Trim()
    mac = u_str(source.mac).Trim()
    identity = stk_sha1Upper("tsrust|" + portal + "|" + mac)
    ua = u_str(source.userAgent).Trim()
    if ua = "" then ua = stk_magUserAgent()
    sess = m.stkSessions[source.id]
    if type(sess) = "roAssociativeArray" and sess.identity = identity then
        sess.ua = ua
        return sess
    end if
    sess = { sourceId: source.id, portal: portal, mac: mac, ua: ua, endpoint: "", token: "", random: "", identity: identity, profile: invalid }
    saved = xt_parseJson(cache_readText(source.id, "stk-session.json"))
    if type(saved) = "roAssociativeArray" and u_str(saved.identity) = identity and u_str(saved.endpoint) <> "" then
        sess.endpoint = u_str(saved.endpoint)
        sess.token = u_str(saved.token)
        sess.random = u_str(saved.random)
    end if
    m.stkSessions[source.id] = sess
    return sess
end function

sub stk_saveSession(sess as object)
    cache_writeText(sess.sourceId, "stk-session.json", FormatJson({ endpoint: sess.endpoint, token: sess.token, random: sess.random, identity: sess.identity }))
end sub

' A MAC the portal can take: present, no spaces, ";" or ",".
function stk_checkMac(mac as string) as dynamic
    if mac = "" or xt_re("[\s;,]", "").IsMatch(mac) then return xt_fail("auth", "the MAC address is missing")
    return invalid
end function

' An endpoint (and token) for the session, discovering and logging in when there is none.
function stk_ensure(sess as object) as object
    bad = stk_checkMac(sess.mac)
    if bad <> invalid then return bad
    if sess.endpoint <> "" then return { ok: true }
    return stk_establish(sess)
end function

' Tries each candidate endpoint: a token-free probe (itv/get_genres), then a login where the
' portal wants one. An auth refusal stops at once; a host that doesn't answer at all stops too.
function stk_establish(sess as object) as object
    candidates = stk_endpointCandidates(sess.portal)
    if candidates.Count() = 0 then return xt_fail("format", "the portal address is not a web address")
    firstError = invalid
    for each candidate in candidates
        r = stk_probe(sess, candidate)
        if r.ok then
            sess.endpoint = candidate
            stk_saveSession(sess)
            return { ok: true }
        end if
        code = u_str(r.error.code)
        if code = "auth" then return r
        if firstError = invalid or (firstError.code = "notFound" and code <> "notFound") or u_bool(r.noAnswer) then firstError = r.error
        if u_bool(r.noAnswer) then exit for
    end for
    if firstError = invalid or firstError.code = "notFound" or firstError.code = "format" then
        return xt_fail("notFound", "no Stalker portal answered at this address")
    end if
    return { ok: false, error: firstError }
end function

function stk_probe(sess as object, endpoint as string) as object
    r = stk_raw(sess, endpoint, [["type", "itv"], ["action", "get_genres"]], "", 15000, 1)
    if not r.ok then return r
    if r.kind = "auth" then return stk_login(sess, endpoint)
    js = r.js
    isData = type(js) = "roArray"
    if type(js) = "roAssociativeArray" then isData = type(js.data) = "roArray" and not js.DoesExist("error")
    if not isData then return { ok: false, error: { code: "format", message: "not a Stalker portal endpoint" }, noAnswer: false }
    sess.token = ""
    return { ok: true }
end function

' Handshake, then get_profile, then the profile check.
function stk_login(sess as object, endpoint as string) as object
    hs = stk_raw(sess, endpoint, [["type", "stb"], ["action", "handshake"], ["token", ""], ["prehash", stk_prehash(sess.mac)]], "", 15000, 1)
    if not hs.ok then return hs
    if hs.kind = "auth" then
        if Left(u_str(hs.message), 5) = "HTTP " then return { ok: false, error: { code: "format", message: "not a Stalker portal endpoint (HTTP refusal)" }, noAnswer: false }
        return { ok: false, error: { code: "auth", message: "the portal refused the handshake for this MAC address" }, noAnswer: false }
    end if
    js = u_aa(hs.js)
    token = xt_s(js.token)
    if token = "" then return { ok: false, error: { code: "format", message: "the handshake returned no token" }, noAnswer: false }
    random = xt_s(js.random)
    if random = "" then random = stk_randomHex40()
    sess.token = token
    sess.random = random
    profile = stk_getProfile(sess, endpoint, stk_flag(js.not_valid))
    if not profile.ok then return profile
    if xt_s(profile.data.status) = "2" then
        return { ok: false, error: { code: "auth", message: "this portal wants a user name and password, which Roku sources don't have" }, noAnswer: false }
    end if
    bad = stk_checkProfile(profile.data, sess.mac)
    if bad <> invalid then return bad
    sess.profile = profile.data
    return { ok: true }
end function

function stk_getProfile(sess as object, endpoint as string, notValid as boolean) as object
    metrics = { mac: sess.mac, model: "MAG250", random: sess.random }
    metrics["type"] = "STB"
    params = [["type", "stb"], ["action", "get_profile"]]
    for each p in stk_profileParams()
        params.Push(p)
    end for
    flag = "0"
    if notValid then flag = "1"
    params.Push(["not_valid_token", flag])
    params.Push(["auth_second_step", "0"])
    params.Push(["metrics", FormatJson(metrics)])
    params.Push(["prehash", stk_prehash(sess.mac)])
    r = stk_raw(sess, endpoint, params, sess.token, 15000, 1)
    if not r.ok then return r
    if r.kind <> "js" then return { ok: false, error: { code: "auth", message: "the portal refused this device" }, noAnswer: false }
    return { ok: true, data: u_aa(r.js) }
end function

' An auth error for a refusing profile (status 1, or a message with a status other than 0), or
' invalid. Portal sentences naming the MAC are left out of the message.
function stk_checkProfile(profile as object, mac as string) as dynamic
    statusText = xt_s(profile.status)
    message = stk_combineMessages(profile.msg, profile.block_msg, "")
    if statusText = "1" or (message <> "" and statusText <> "0") then
        portalText = stk_combineMessages(profile.msg, profile.block_msg, mac)
        if xt_re("device\s*conflict|device[\s_-]?id[^.!?]{0,40}?(mismatch|conflict|does\s*not\s*match|not\s*match)", "i").IsMatch(message) then
            return xt_fail("auth", "the portal has this MAC bound to other device ids")
        end if
        if statusText = "1" then
            text = "this MAC address is not registered on the portal"
            if portalText <> "" then text = text + ". Portal message: " + portalText
            return xt_fail("auth", text)
        end if
        if portalText = "" then portalText = "the portal blocked this device"
        return xt_fail("auth", portalText)
    end if
    return invalid
end function

' msg and block_msg as one plain line (markup stripped, duplicates dropped, " - " between). With
' a `mac`, texts that spell it out are left out.
function stk_combineMessages(msg as dynamic, blockMsg as dynamic, mac as string) as string
    parts = []
    for each v in [msg, blockMsg]
        text = stk_stripMarkup(u_str(v))
        if text <> "" and (mac = "" or not stk_mentionsMac(text, mac)) then
            dup = false
            for each p in parts
                if p = text then dup = true
            end for
            if not dup then parts.Push(text)
        end if
    end for
    return u_join(parts, " - ")
end function

function stk_stripMarkup(text as string) as string
    t = xt_re("<[^>]*>", "").ReplaceAll(text, " ")
    return xt_re("\s+", "").ReplaceAll(t, " ").Trim()
end function

' true when a text spells out the MAC, verbatim or with any separators.
function stk_mentionsMac(text as string, mac as string) as boolean
    if Instr(1, LCase(text), LCase(mac)) > 0 then return true
    digits = xt_re("[^0-9A-Fa-f]", "").ReplaceAll(mac, "")
    if Len(digits) <> 12 then return false
    pattern = ""
    for i = 0 to 5
        if i > 0 then pattern = pattern + "[:.-]?"
        pattern = pattern + Mid(digits, i * 2 + 1, 2)
    end for
    return xt_re(pattern, "i").IsMatch(text)
end function

' An authenticated call -> { ok, data: js } or the error. An auth refusal re-handshakes once and
' asks again.
function stk_call(sess as object, params as object, timeoutMs as integer) as object
    e = stk_ensure(sess)
    if not e.ok then return e
    r = stk_raw(sess, sess.endpoint, params, sess.token, timeoutMs, 2)
    if not r.ok then return r
    if r.kind = "js" then return { ok: true, data: r.js }
    re = stk_reauth(sess)
    if not re.ok then return re
    r = stk_raw(sess, sess.endpoint, params, sess.token, timeoutMs, 2)
    if not r.ok then return r
    if r.kind = "js" then return { ok: true, data: r.js }
    return xt_fail("auth", "the portal refused the request after a fresh login")
end function

' A fresh login at the known endpoint; when that endpoint no longer answers like a portal, the
' discovery runs again.
function stk_reauth(sess as object) as object
    sess.profile = invalid
    if sess.endpoint <> "" then
        r = stk_login(sess, sess.endpoint)
        if r.ok then
            stk_saveSession(sess)
            return r
        end if
        if r.error.code = "auth" then return r
        sess.endpoint = ""
    end if
    sess.token = ""
    return stk_establish(sess)
end function

' ---- lists and items ---------------------------------------------------------------------------

' A portal flag: false for null, false, 0, "", "0" and "false"; true for anything else.
function stk_flag(v as dynamic) as boolean
    if v = invalid then return false
    t = type(v)
    if t = "roBoolean" or t = "Boolean" then return v
    if t = "roString" or t = "String" then
        s = LCase(v.Trim())
        return s <> "" and s <> "0" and s <> "false"
    end if
    if t = "roArray" or t = "roAssociativeArray" then return true
    return u_float(v) <> 0
end function

' The rows of a js value: js itself when it is a list, else js.data (a list or an object keyed by id).
function stk_list(js as dynamic) as object
    if type(js) = "roArray" then return js
    if type(js) = "roAssociativeArray" then return xt_list(js.data)
    return []
end function

' Categories from get_genres / get_categories: [{ id, name }], "*" (All) and duplicates dropped.
function stk_categories(list as object) as object
    out = []
    seen = {}
    for each v in list
        if type(v) = "roAssociativeArray" then
            id = xt_s(v.id)
            if id <> "" and id <> "*" and not seen.DoesExist(id) then
                seen[id] = true
                name = xt_first([v.title, v.name])
                if name = "" then name = id
                out.Push({ id: id, name: name })
            end if
        end if
    end for
    return out
end function

' A Channel from a portal row, or invalid without an id.
function stk_channelItem(endpoint as string, v as dynamic, groupId as string) as dynamic
    if type(v) <> "roAssociativeArray" then return invalid
    id = xt_s(v.id)
    if id = "" then return invalid
    name = xt_s(v.name)
    if name = "" then name = "Channel " + id
    num = xt_i(v.number)
    if num < 0 then num = 0
    archive = stk_flag(v.tv_archive) or stk_flag(v.enable_tv_archive)
    days = 0
    if archive then
        ' tv_archive_duration is in hours on Ministra; a day when it is missing.
        hours = xt_i(v.tv_archive_duration)
        if hours <= 0 then hours = 24
        if hours > 366 * 24 then hours = 366 * 24
        days = (hours + 23) \ 24
    end if
    ch = mdl_channel({ id: id, name: name, num: num, logo: stk_absolutize(endpoint, v.logo), groupId: groupId, epgId: xt_s(v.xmltv_id), archive: archive, archiveDays: days })
    ' The exact window, as the desktop checks it (check_archive_window); archiveDays is for display.
    if archive then ch["archiveHours"] = hours
    cmd = xt_s(v.cmd)
    if cmd <> "" then ch["cmd"] = cmd
    if stk_staticUrl(v, cmd) <> "" then ch["direct"] = true
    return ch
end function

' A command playable without create_link: the portal sent link flags, neither use_http_tmp_link
' nor use_load_balancing is on, and the command is an http link to another machine.
function stk_staticUrl(v as object, cmd as string) as string
    tmp = v.use_http_tmp_link
    lb = v.use_load_balancing
    if tmp = invalid and lb = invalid then return ""
    if stk_flag(tmp) or stk_flag(lb) then return ""
    url = stk_normalizeCmd(cmd)
    if not stk_isPlayableHttp(url) then return ""
    host = stk_hostOf(url)
    if Right(host, 1) = "." then host = Left(host, Len(host) - 1)
    if host = "" or host = "localhost" or host = "0.0.0.0" or host = "[::1]" or host = "[::]" or Left(host, 4) = "127." or u_endsWith(host, ".localhost") then return ""
    return url
end function

' A command without its solution prefix ("ffmpeg http://...", "auto /media/1.mpg") when what
' follows is a URL, a path or a query.
function stk_normalizeCmd(value as string) as string
    trimmed = value.Trim()
    sp = Instr(1, trimmed, " ")
    if sp > 1 then
        candidate = Mid(trimmed, sp + 1).Trim()
        if stk_hasHttp(candidate) or Left(candidate, 1) = "/" or Left(candidate, 1) = "?" then return candidate
    end if
    return trimmed
end function

' The link create_link answered, made playable: absolute links pass, "/path" resolves against the
' installation, "?query" goes onto the original command.
function stk_resolvePlayback(endpoint as string, originalCmd as string, reply as string) as string
    url = stk_normalizeCmd(reply)
    if url = "" or stk_hasHttp(url) then return url
    parts = stk_urlParts(endpoint)
    if parts = invalid then return url
    base = stk_installBase(endpoint)
    if Left(url, 1) = "?" then
        normalized = stk_normalizeCmd(originalCmd)
        if stk_hasHttp(normalized) then return normalized + url
        return parts.origin + base + normalized + url
    end if
    if Left(url, 1) = "/" then return parts.origin + base + url
    return url
end function

' The id of a VOD row: id, video_id or movie_id.
function stk_vodId(v as object) as string
    return xt_first([v.id, v.video_id, v.movie_id])
end function

function stk_title(v as object) as string
    t = xt_first([v.name, v.o_name, v.title])
    if t = "" then t = "Untitled"
    return t
end function

function stk_poster(endpoint as string, v as object, keys as object) as string
    for each k in keys
        p = stk_absolutize(endpoint, v[k])
        if p <> "" then return p
    end for
    return ""
end function

' rating_imdb, rating_kinopoisk or rating as text ("8.3"), "" when none is in 0..10.
function stk_rating(v as object) as string
    for each k in ["rating_imdb", "rating_kinopoisk", "rating"]
        f = xt_f(v[k])
        if f > 0 then
            if f > 10 then return ""
            return xt_ratingText(f, invalid)
        end if
    end for
    return ""
end function

' The first 4-digit run 1900..2100 in year, else in releasedate ("1995-12-15", "20190501").
function stk_year(v as object) as string
    re = xt_re("(19[0-9]{2}|20[0-9]{2}|2100)", "")
    for each k in ["year", "releasedate"]
        found = re.Match(xt_s(v[k]))
        if found.Count() > 1 then return found[1]
    end for
    return ""
end function

' The episode numbers of a row's `series` list.
function stk_seriesNumbers(v as object) as object
    out = []
    if type(v.series) = "roArray" then
        for each x in v.series
            n = xt_i(x)
            if xt_s(x) <> "" then out.Push(n)
        end for
    end if
    return out
end function

function stk_movieItem(endpoint as string, v as object, id as string, groupId as string) as object
    mv = mdl_movie({ id: id, name: stk_title(v), poster: stk_poster(endpoint, v, ["screenshot_uri", "cover_big", "cover", "pic", "logo"]), groupId: groupId, year: stk_year(v), rating: stk_rating(v), added: xt_when(v.added), ext: "" })
    cmd = xt_s(v.cmd)
    if cmd <> "" then mv["cmd"] = cmd
    if v.has_files <> invalid then mv["hasFiles"] = true
    if stk_staticUrl(v, cmd) <> "" then mv["direct"] = true
    return mv
end function

function stk_seriesItem(endpoint as string, v as object, id as string, groupId as string) as object
    return mdl_series({ id: id, name: stk_title(v), poster: stk_poster(endpoint, v, ["screenshot_uri", "cover_big", "cover", "pic", "logo"]), groupId: groupId, year: stk_year(v), rating: stk_rating(v), added: xt_when(v.added) })
end function

' What a detail page needs of a row, stored in the shards: plot, cast, director, genre, duration,
' rating, year, poster, and for series the row's own command and episode numbers.
function stk_detailOf(endpoint as string, v as object) as object
    d = {
        plot: xt_s(v.description),
        cast: xt_nameList(xt_s(v.actors), 40),
        director: xt_s(v.director),
        genre: xt_genres(xt_first([v.genres_str, v.genre]).Replace(";", ",")),
        duration: xt_i(v.time) * 60,
        rating: stk_rating(v),
        year: stk_year(v),
        poster: stk_poster(endpoint, v, ["screenshot_uri", "cover_big", "cover", "pic", "logo"])
    }
    if d.duration < 0 or d.duration > 2000000000 then d.duration = 0
    eps = stk_seriesNumbers(v)
    if eps.Count() > 0 then
        d.eps = eps
        d.cmd = xt_s(v.cmd)
    end if
    return d
end function

' A Programme from a short EPG, epg_info or day table row, or invalid without a start.
function stk_programme(v as dynamic) as dynamic
    if type(v) <> "roAssociativeArray" then return invalid
    start = xt_when(v.start_timestamp)
    if start <= 0 then start = xt_when(v.time)
    if start <= 0 then start = xt_when(v.start)
    if start <= 0 then return invalid
    stopAt = 0
    for each k in ["stop_timestamp", "time_to", "stop", "end"]
        if stopAt <= 0 then stopAt = xt_when(v[k])
    end for
    if stopAt <= 0 then
        d = xt_i(v.duration)
        if d > 0 and d < 2000000000 - start then stopAt = start + d
    end if
    if stopAt < start then stopAt = start
    title = xt_first([v.name, v.title])
    if title = "" then title = "Untitled"
    return { start: start, stop: stopAt, title: title, desc: stk_stripMarkup(xt_first([v.descr, v.description])) }
end function

' ---- detail shards -----------------------------------------------------------------------------
' Details of 50k titles would not fit in one file the worker can parse quickly, and the info ops
' get only an id, so the sync appends "id \t json" lines to 16 shard files per kind
' (stk-{kind}-{n}.part), swapped in as .txt once the catalog commits.

function stk_shard(id as string) as integer
    h = 0
    for i = 1 to Len(id)
        h = (h * 31 + Asc(Mid(id, i, 1))) mod 1000003
    end for
    return h mod 16
end function

function stk_shardPath(sourceId as string, kind as string, n as integer, ext as string) as string
    return cache_dir(sourceId) + "/stk-" + kind + "-" + n.ToStr() + "." + ext
end function

' Appends a category's detail lines ({ shard: text }) to the .part files.
sub stk_appendShards(sourceId as string, kind as string, lines as object)
    cache_ensureDir(cache_dir(sourceId))
    for each key in lines
        bytes = CreateObject("roByteArray")
        bytes.FromAsciiString(lines[key])
        path = stk_shardPath(sourceId, kind, Val(key, 10), "part")
        if u_fileExists(path) then
            bytes.AppendFile(path)
        else
            bytes.WriteFile(path)
        end if
    end for
end sub

sub stk_addDetail(lines as object, id as string, detail as object)
    key = stk_shard(id).ToStr()
    text = id + Chr(9) + FormatJson(detail) + Chr(10)
    if lines.DoesExist(key) then
        lines[key] = lines[key] + text
    else
        lines[key] = text
    end if
end sub

' Drops the .part files of a kind (a failed or interrupted sync).
sub stk_dropParts(sourceId as string, kind as string)
    for n = 0 to 15
        DeleteFile(stk_shardPath(sourceId, kind, n, "part"))
    end for
end sub

' Swaps a kind's .part files in for its .txt files.
sub stk_swapShards(sourceId as string, kind as string)
    for n = 0 to 15
        txt = stk_shardPath(sourceId, kind, n, "txt")
        part = stk_shardPath(sourceId, kind, n, "part")
        DeleteFile(txt)
        if u_fileExists(part) then
            if not MoveFile(part, txt) then
                CopyFile(part, txt)
                DeleteFile(part)
            end if
        end if
    end for
end sub

' The stored details of a title, or invalid.
function stk_detail(sourceId as string, kind as string, id as string) as dynamic
    text = u_readText(stk_shardPath(sourceId, kind, stk_shard(id), "txt"))
    if text = "" then return invalid
    text = Chr(10) + text
    at = Instr(1, text, Chr(10) + id + Chr(9))
    if at = 0 then return invalid
    first = at + Len(id) + 2
    last = Instr(first, text, Chr(10))
    if last = 0 then last = Len(text) + 1
    d = xt_parseJson(Mid(text, first, last - first))
    if type(d) <> "roAssociativeArray" then return invalid
    return d
end function

' ---- sync --------------------------------------------------------------------------------------

function stk_sync(source as object, progress as object) as object
    sess = stk_session(source)
    xt_report(progress, "connect", 0, 0)
    e = stk_ensure(sess)
    if not e.ok then return e
    endpoint = sess.endpoint

    genresRes = stk_call(sess, [["type", "itv"], ["action", "get_genres"]], 30000)
    if not genresRes.ok then return genresRes
    genres = stk_categories(stk_list(genresRes.data))
    xt_report(progress, "live", 0, 0)
    allRes = stk_call(sess, [["type", "itv"], ["action", "get_all_channels"]], 120000)
    channels = []
    if allRes.ok then
        channels = stk_list(allRes.data)
    else if allRes.error.code <> "format" and allRes.error.code <> "notFound" then
        return allRes
    end if
    allRes = invalid
    if channels.Count() = 0 then
        ' Some portals turn get_all_channels off: page through the list instead.
        walked = stk_walk(sess, [["type", "itv"], ["action", "get_ordered_list"], ["genre", "*"], ["sortby", "number"]], stk_maxWalkItems(), progress, "live", 0, 0)
        if not walked.ok then return walked
        channels = walked.data
    end if
    ' Radio stations go in a "Radio" group; a portal without radio just has none.
    radio = stk_walk(sess, [["type", "radio"], ["action", "get_ordered_list"], ["sortby", "number"]], stk_maxWalkItems(), progress, "live", 0, 0)
    if not radio.ok and radio.error.code = "auth" then return radio
    radioRows = []
    if radio.ok then radioRows = radio.data
    radio = invalid

    ' Phase 1: the channels, with the last sync's movies and series.
    w = cache_beginSync(source.id)
    if not w.ok then return xt_fail("storage", "the cache folder could not be made")
    counts = { live: stk_writeChannels(w, endpoint, genres, channels, radioRows, progress), movie: 0, series: 0 }
    channels = invalid
    radioRows = invalid
    counts.movie = xt_keepKind(w, source.id, "movie")
    counts.series = xt_keepKind(w, source.id, "series")
    if not cache_commit(w, counts) then return xt_fail("storage", "the catalog could not be saved")
    ' The commit dropped search.txt: the worker rebuilds it now, so Search finds the new channels.
    if type(progress) = "roAssociativeArray" and progress.committed <> invalid then progress.committed()

    ' Phase 2: movies and series, a category at a time, committed with the channels.
    w = cache_beginSync(source.id)
    if not w.ok then return xt_fail("storage", "the cache folder could not be made")
    counts.live = xt_keepKind(w, source.id, "live")
    stk_dropParts(source.id, "movie")
    stk_dropParts(source.id, "series")
    vod = stk_syncSection(sess, w, source.id, "vod", [], progress)
    if not vod.ok and vod.error.code = "auth" then
        cache_abort(w)
        stk_dropParts(source.id, "movie")
        stk_dropParts(source.id, "series")
        return vod
    end if
    extraSeries = []
    if vod.ok then
        counts.movie = vod.data.count
        extraSeries = vod.data.vodSeries
    else
        print "Stalker: movies kept from the last sync ("; u_str(vod.error.code); ")"
        stk_dropParts(source.id, "movie")
        stk_dropParts(source.id, "series")
        counts.movie = xt_keepKind(w, source.id, "movie")
    end if
    series = stk_syncSection(sess, w, source.id, "series", extraSeries, progress)
    if not series.ok and series.error.code = "auth" then
        cache_abort(w)
        stk_dropParts(source.id, "movie")
        stk_dropParts(source.id, "series")
        return series
    end if
    if series.ok then
        counts.series = series.data.count
    else
        print "Stalker: series kept from the last sync ("; u_str(series.error.code); ")"
        stk_dropParts(source.id, "series")
        counts.series = xt_keepKind(w, source.id, "series")
    end if
    if not cache_commit(w, counts) then
        stk_dropParts(source.id, "movie")
        stk_dropParts(source.id, "series")
        return xt_fail("storage", "the catalog could not be saved")
    end if
    if vod.ok then stk_swapShards(source.id, "movie")
    if series.ok then stk_swapShards(source.id, "series")
    return { ok: true, data: { counts: counts } }
end function

' Writes the channels into genre groups (genres in portal order, channels of unknown genres under
' "Uncategorized", then the radio stations under "Radio"). Station ids are "radio:{id}" (a
' station and a channel may share a portal id) and carry `radio`, which create_link needs.
' Returns the channels and stations written.
function stk_writeChannels(w as object, endpoint as string, genres as object, channels as object, radioRows as object, progress as object) as integer
    buckets = []
    slot = {}
    for each g in genres
        slot[g.id] = buckets.Count()
        buckets.Push({ id: g.id, name: g.name, items: [] })
    end for
    seen = {}
    n = channels.Count()
    for i = 0 to n - 1
        v = channels[i]
        if type(v) = "roAssociativeArray" then
            genre = xt_s(v.tv_genre_id)
            if not slot.DoesExist(genre) then genre = "uncategorized"
            if not slot.DoesExist(genre) then
                slot[genre] = buckets.Count()
                buckets.Push({ id: genre, name: "Uncategorized", items: [] })
            end if
            ch = stk_channelItem(endpoint, v, genre)
            if ch <> invalid and not seen.DoesExist(ch.id) then
                seen[ch.id] = true
                buckets[slot[genre]].items.Push(ch)
            end if
        end if
        if i mod 500 = 499 then xt_report(progress, "live", i + 1, n)
    end for
    stations = { id: "radio", name: "Radio", items: [] }
    for each v in radioRows
        st = stk_channelItem(endpoint, v, "radio")
        if st <> invalid then
            st.id = "radio:" + st.id
            if not seen.DoesExist(st.id) then
                seen[st.id] = true
                st.archive = false
                st["archiveDays"] = 0
                st.Delete("archiveHours")
                st["radio"] = true
                stations.items.Push(st)
            end if
        end if
    end for
    buckets.Push(stations)
    groups = []
    total = 0
    for each b in buckets
        if b.items.Count() > 0 then
            groups.Push(mdl_group(b.id, b.name, b.items.Count(), "live"))
            cache_putItems(w, "live", groups.Count() - 1, b.items)
            total = total + b.items.Count()
        end if
    end for
    cache_putGroups(w, "live", groups)
    xt_report(progress, "live", n, n)
    return total
end function

' Movies ("vod") or series, one category at a time: every page of a category is read, its items
' written and its details appended before the next category. For "vod", rows flagged is_series
' come back in data.vodSeries ([{ group, items }]) for the series section, with ids "vod:{id}".
' -> { ok, data: { count, vodSeries } } or the error that stopped it.
function stk_syncSection(sess as object, w as object, sourceId as string, kind as string, extraSeries as object, progress as object) as object
    stage = "series"
    cacheKind = "series"
    if kind = "vod" then
        stage = "movie"
        cacheKind = "movie"
    end if
    xt_report(progress, stage, 0, 0)
    catsRes = stk_call(sess, [["type", kind], ["action", "get_categories"]], 30000)
    if not catsRes.ok then return catsRes
    cats = stk_categories(stk_list(catsRes.data))
    groups = []
    vodSeries = []
    seen = {}
    total = 0
    failedInRow = 0
    for i = 0 to cats.Count() - 1
        cat = cats[i]
        params = [["type", kind], ["action", "get_ordered_list"], ["category", cat.id]]
        if kind = "vod" then params.Push(["genre", "0"])
        params.Push(["sortby", "added"])
        walked = stk_walk(sess, params, stk_maxWalkItems(), progress, stage, i, cats.Count())
        if not walked.ok then
            if walked.error.code = "auth" then return walked
            failedInRow = failedInRow + 1
            if failedInRow >= 3 then return walked
            print "Stalker: a "; stage; " category failed ("; u_str(walked.error.code); ")"
        else
            failedInRow = 0
            items = []
            asSeries = []
            movieLines = {}
            seriesLines = {}
            for each v in walked.data
                if type(v) = "roAssociativeArray" then
                    id = stk_vodId(v)
                    if id <> "" then
                        if kind = "vod" and stk_flag(v.is_series) then
                            sid = "vod:" + id
                            if not seen.DoesExist("s" + sid) then
                                seen["s" + sid] = true
                                asSeries.Push(stk_seriesItem(sess.endpoint, v, sid, "vod-" + cat.id))
                                stk_addDetail(seriesLines, sid, stk_detailOf(sess.endpoint, v))
                            end if
                        else if not seen.DoesExist("i" + id) then
                            seen["i" + id] = true
                            if kind = "vod" then
                                items.Push(stk_movieItem(sess.endpoint, v, id, cat.id))
                                stk_addDetail(movieLines, id, stk_detailOf(sess.endpoint, v))
                            else
                                items.Push(stk_seriesItem(sess.endpoint, v, id, cat.id))
                                stk_addDetail(seriesLines, id, stk_detailOf(sess.endpoint, v))
                            end if
                        end if
                    end if
                end if
            end for
            walked = invalid
            if items.Count() > 0 then
                groups.Push(mdl_group(cat.id, cat.name, items.Count(), cacheKind))
                cache_putItems(w, cacheKind, groups.Count() - 1, items)
                total = total + items.Count()
            end if
            if asSeries.Count() > 0 then vodSeries.Push({ group: mdl_group("vod-" + cat.id, cat.name, asSeries.Count(), "series"), items: asSeries })
            stk_appendShards(sourceId, "movie", movieLines)
            stk_appendShards(sourceId, "series", seriesLines)
        end if
        xt_report(progress, stage, i + 1, cats.Count())
    end for
    for each part in extraSeries
        groups.Push(part.group)
        cache_putItems(w, cacheKind, groups.Count() - 1, part.items)
        total = total + part.items.Count()
    end for
    cache_putGroups(w, cacheKind, groups)
    return { ok: true, data: { count: total, vodSeries: vodSeries } }
end function

' Every page of a get_ordered_list style call (at most maxItems rows): page 1 gives the total and
' the page size, an empty page ends the list. Reports progress after each page.
function stk_walk(sess as object, params as object, maxItems as integer, progress as object, stage as string, done as integer, total as integer) as object
    first = stk_call(sess, stk_withPage(params, 1), 60000)
    if not first.ok then return first
    out = stk_list(first.data)
    perPage = out.Count()
    count = xt_i(u_aa(first.data).total_items)
    first = invalid
    if perPage = 0 or count <= perPage then return { ok: true, data: out }
    if count > maxItems then count = maxItems
    pages = (count + perPage - 1) \ perPage
    for p = 2 to pages
        xt_report(progress, stage, done, total)
        r = stk_call(sess, stk_withPage(params, p), 60000)
        if not r.ok then return r
        rows = stk_list(r.data)
        if rows.Count() = 0 then exit for
        out.Append(rows)
    end for
    return { ok: true, data: out }
end function

function stk_withPage(params as object, page as integer) as object
    out = []
    for each p in params
        out.Push(p)
    end for
    out.Push(["p", page.ToStr()])
    return out
end function

' ---- details -----------------------------------------------------------------------------------

function stk_movieInfo(source as object, id as string) as object
    d = stk_detail(source.id, "movie", id)
    if d = invalid then return xt_fail("notFound", "no details stored for this movie")
    return { ok: true, data: { plot: u_str(d.plot), cast: u_str(d.cast), director: u_str(d.director), genre: u_str(d.genre), backdrop: "", duration: u_num(d.duration), rating: u_str(d.rating), year: u_str(d.year), poster: u_str(d.poster) } }
end function

' SeriesInfo: details from the shards, seasons from the portal. A row with its own episode
' numbers is one season; "vod:" ids are VOD series (seasons and episodes from vod/get_ordered_list);
' other ids ask series/get_ordered_list for their seasons.
function stk_seriesInfo(source as object, id as string) as object
    sess = stk_session(source)
    e = stk_ensure(sess)
    if not e.ok then return e
    d = stk_detail(source.id, "series", id)
    portalId = id
    isVod = Left(id, 4) = "vod:"
    if isVod then portalId = Mid(id, 5)
    plans = []
    if d <> invalid and type(d.eps) = "roArray" and d.eps.Count() > 0 then
        season = stk_regularSeason({ id: portalId, cmd: d.cmd, series: d.eps }, 0, portalId)
        if season <> invalid then plans.Push(season)
    else if isVod then
        r = stk_vodSeriesPlan(sess, portalId)
        if not r.ok then return r
        plans = r.data
    else
        r = stk_call(sess, [["type", "series"], ["action", "get_ordered_list"], ["movie_id", portalId], ["p", "1"]], 30000)
        if not r.ok then return r
        rows = stk_list(r.data)
        for i = 0 to rows.Count() - 1
            season = stk_regularSeason(rows[i], i, portalId)
            if season <> invalid then plans.Push(season)
        end for
        if plans.Count() = 0 and d = invalid then
            r = stk_vodSeriesPlan(sess, portalId)
            if r.ok then plans = r.data
        end if
    end if
    plans.SortBy("num")
    if d = invalid then d = {}
    return { ok: true, data: { plot: u_str(d.plot), cast: u_str(d.cast), genre: u_str(d.genre), backdrop: "", year: u_str(d.year), rating: u_str(d.rating), poster: u_str(d.poster), seasons: plans } }
end function

' A season whose row lists its episode numbers (`series`), played as create_link(cmd, series=n).
function stk_regularSeason(v as dynamic, index as integer, fallbackId as string) as dynamic
    if type(v) <> "roAssociativeArray" then return invalid
    cmd = xt_s(v.cmd)
    if cmd = "" then return invalid
    seasonId = xt_s(v.id)
    if seasonId = "" then seasonId = fallbackId
    name = xt_s(v.name)
    num = xt_i(v.season_number)
    if num <= 0 then num = stk_seasonFromName(name)
    if num <= 0 then num = index + 1
    episodes = []
    for each n in stk_seriesNumbers(v)
        ep = mdl_episode({ id: "s|" + seasonId + "|" + n.ToStr(), num: n, title: "Episode " + n.ToStr(), plot: "", still: "", duration: 0, ext: "" })
        ep["cmd"] = cmd
        ep["series"] = n
        episodes.Push(ep)
    end for
    if name = "" then name = "Season " + num.ToStr()
    return { num: num, name: name, episodes: episodes }
end function

' The number in "Season 3", "Сезон 2", "S04"; 0 when there is none (or it is past 999).
function stk_seasonFromName(name as string) as integer
    lower = LCase(name)
    tail = lower
    for each word in ["season", "сезон"]
        at = Instr(1, lower, word)
        if at > 0 then
            tail = Mid(lower, at + Len(word))
            exit for
        end if
    end for
    found = xt_re("[0-9]+", "").Match(tail)
    if found.Count() = 0 or Len(found[0]) > 3 then return 0
    n = Val(found[0], 10)
    if n <= 0 or n >= 1000 then return 0
    return n
end function

' Seasons of a VOD series: its season rows (is_season when flagged), then each season's episodes.
function stk_vodSeriesPlan(sess as object, portalId as string) as object
    walked = stk_walk(sess, [["type", "vod"], ["action", "get_ordered_list"], ["movie_id", portalId]], 30 * 14, invalid, "", 0, 0)
    if not walked.ok then return walked
    rows = stk_flagged(walked.data, "is_season")
    plans = []
    for i = 0 to rows.Count() - 1
        season = rows[i]
        if type(season) = "roAssociativeArray" then
            seasonId = xt_s(season.id)
            videoId = xt_s(season.video_id)
            if videoId = "" then videoId = portalId
            r = stk_walk(sess, [["type", "vod"], ["action", "get_ordered_list"], ["movie_id", videoId], ["season_id", seasonId]], 30 * 14, invalid, "", 0, 0)
            if not r.ok then return r
            eps = stk_flagged(r.data, "is_episode")
            episodes = []
            for j = 0 to eps.Count() - 1
                e = eps[j]
                if type(e) = "roAssociativeArray" then
                    eid = xt_s(e.id)
                    cmd = xt_s(e.cmd)
                    if eid <> "" and cmd <> "" then
                        num = xt_i(e.series_number)
                        if num <= 0 then num = j + 1
                        duration = xt_i(e.time) * 60
                        if duration <= 0 then duration = xt_i(e.duration)
                        if duration < 0 or duration > 2000000000 then duration = 0
                        title = xt_s(e.name)
                        if title = "" then title = "Episode " + num.ToStr()
                        ep = mdl_episode({ id: "v|" + seasonId + "|" + eid, num: num, title: title, plot: xt_s(e.description), still: stk_poster(sess.endpoint, e, ["cover", "screenshot_uri"]), duration: duration, ext: "" })
                        ep["cmd"] = cmd
                        ep["series"] = 0
                        ep["mediaId"] = eid
                        if e.has_files <> invalid then ep["hasFiles"] = true
                        episodes.Push(ep)
                    end if
                end if
            end for
            episodes.SortBy("num")
            name = xt_s(season.name)
            num = xt_i(season.season_number)
            if num <= 0 then num = stk_seasonFromName(name)
            if num <= 0 then num = i + 1
            if name = "" then name = "Season " + num.ToStr()
            plans.Push({ num: num, name: name, episodes: episodes })
        end if
    end for
    return { ok: true, data: plans }
end function

' The rows with `flag` set, or all rows when none has it.
function stk_flagged(rows as object, flag as string) as object
    out = []
    for each r in rows
        if type(r) = "roAssociativeArray" and stk_flag(r[flag]) then out.Push(r)
    end for
    if out.Count() = 0 then return rows
    return out
end function

' ---- playback ----------------------------------------------------------------------------------

function stk_streamUrl(source as object, args as object) as object
    sess = stk_session(source)
    e = stk_ensure(sess)
    if not e.ok then return e
    a = u_aa(args)
    kind = u_str(a.kind)
    item = u_aa(a.item)
    cmd = u_str(item.cmd)
    if kind = "live" then
        if u_num(a.start) > 0 then
            r = stk_catchupUrl(sess, item, u_num(a.start), u_nowSec())
        else if cmd = "" then
            return xt_fail("notFound", "the portal sent no stream command for this channel")
        else if u_bool(item.direct) then
            r = { ok: true, data: stk_normalizeCmd(cmd) }
        else
            linkType = "itv"
            if u_bool(item.radio) then linkType = "radio"
            r = stk_createLink(sess, linkType, cmd, "")
        end if
    else if kind = "movie" then
        id = u_text(item.id)
        if cmd = "" then cmd = "/media/" + id + ".mpg"
        if u_bool(item.direct) then
            r = { ok: true, data: stk_normalizeCmd(cmd) }
        else
            c = stk_movieCmd(sess, cmd, u_bool(item.hasFiles), id)
            if not c.ok then return c
            r = stk_createLink(sess, "vod", c.data, "")
        end if
    else if kind = "episode" then
        if cmd = "" then return xt_fail("notFound", "the portal sent no stream command for this episode")
        series = u_num(item.series)
        seriesText = ""
        if series > 0 then
            seriesText = series.ToStr()
        else if u_str(item.mediaId) <> "" then
            c = stk_movieCmd(sess, cmd, u_bool(item.hasFiles), u_str(item.mediaId))
            if not c.ok then return c
            cmd = c.data
        end if
        r = stk_createLink(sess, "vod", cmd, seriesText)
    else
        return xt_fail("unsupported", "unknown stream kind")
    end if
    if not r.ok then return r
    url = r.data
    return { ok: true, data: { url: url, format: stk_format(url), headers: stk_playbackHeaders(sess, url) } }
end function

' The Video node format of a portal link: hls for .m3u8 / .m3u or an extension=m3u8 query.
function stk_format(url as string) as string
    if Instr(1, LCase(url), "extension=m3u8") > 0 then return "hls"
    return u_streamFormat(url)
end function

' A movie's /media/{id}.mpg command turned into its first file (/media/file_{n}.mpg) when the
' portal says it has files.
function stk_movieCmd(sess as object, cmd as string, hasFiles as boolean, movieId as string) as object
    if hasFiles and Instr(1, cmd, "://") = 0 and Instr(1, cmd, "/media/") > 0 and Instr(1, cmd, "/media/file_") = 0 then
        r = stk_call(sess, [["type", "vod"], ["action", "get_ordered_list"], ["movie_id", movieId], ["p", "1"]], 30000)
        if not r.ok then return r
        files = stk_list(r.data)
        if files.Count() > 0 and type(files[0]) = "roAssociativeArray" then
            fileId = xt_s(files[0].id)
            if fileId <> "" then return { ok: true, data: "/media/file_" + fileId + ".mpg" }
        end if
    end if
    return { ok: true, data: cmd }
end function

' create_link -> { ok, data: url }. js.error becomes notFound (nothing_to_play), limit (the
' portal's stream limit) or network.
function stk_createLink(sess as object, linkType as string, cmd as string, series as string) as object
    r = stk_call(sess, [["type", linkType], ["action", "create_link"], ["cmd", cmd], ["series", series], ["disable_ad", "0"], ["download", "0"]], 30000)
    if not r.ok then return r
    js = r.data
    if type(js) = "roAssociativeArray" then
        err = xt_s(js.error)
        if err = "nothing_to_play" then return xt_fail("notFound", "the portal has nothing to play for this item")
        if err = "limit" then return xt_fail("limit", "the portal's stream limit is reached")
        if err <> "" then return xt_fail("network", "the portal could not make a stream link (" + err + ")")
        reply = xt_s(js.cmd)
    else
        reply = xt_s(js)
    end if
    url = stk_resolvePlayback(sess.endpoint, cmd, reply)
    if url = "" or not stk_isPlayableHttp(url) then return xt_fail("network", "the portal returned no playable link")
    return { ok: true, data: url }
end function

' Stream headers: a link on the portal's own host gets the MAG User-Agent and the portal as
' Referer and Origin; another host gets only a User-Agent the source names.
function stk_playbackHeaders(sess as object, url as string) as object
    out = {}
    portal = stk_urlParts(sess.portal)
    stream = stk_urlParts(url)
    custom = sess.ua <> stk_magUserAgent()
    same = portal <> invalid and stream <> invalid and portal.host = stream.host and not (portal.scheme = "https" and stream.scheme = "http")
    if same then
        out["userAgent"] = sess.ua
        out["referrer"] = portal.origin + "/"
        out["origin"] = portal.origin
    else if custom then
        out["userAgent"] = sess.ua
    end if
    return out
end function

' Catch-up: the archived programme running at `start` (the day table of its UTC date, then the
' next and the previous day: portals build them in their own timezone), then tv_archive/create_link.
function stk_catchupUrl(sess as object, channel as object, start as integer, nowSec as integer) as object
    window = mdl_archiveSecs(channel)
    if not u_bool(channel.archive) or window <= 0 then return xt_fail("unsupported", "this channel has no archive on the portal")
    if window > 366 * 86400 then window = 366 * 86400
    if start >= nowSec then return xt_fail("notFound", "that programme has not started yet")
    if start < nowSec - window then return xt_fail("notFound", "that programme is older than the archive window")
    for each daySec in [start, start + 86400, start - 86400]
        rows = stk_dayTable(sess, u_text(channel.id), daySec)
        if not rows.ok then return rows
        for each v in rows.data
            if type(v) = "roAssociativeArray" and stk_airsAt(v, start) then
                programId = xt_s(v.id)
                if programId <> "" then return stk_createLink(sess, "tv_archive", "auto /media/" + programId + ".mpg", "")
            end if
        end for
    end for
    return xt_fail("notFound", "the portal archive has no programme at that time")
end function

' true when a day-table row starts within a minute of `ts` or runs at it.
function stk_airsAt(v as object, ts as integer) as boolean
    a = xt_when(v.start_timestamp)
    b = xt_when(v.stop_timestamp)
    if a <= 0 then return false
    if b > 0 then return a <= ts + 60 and ts < b
    return Abs(a - ts) <= 60
end function

' The rows of one day's programme table (get_simple_data_table, under epg, else itv), up to ten
' pages. -> { ok, data: [row] }; [] when the portal serves none. Auth and silence propagate.
function stk_dayTable(sess as object, channelId as string, daySec as integer) as object
    p = xt_utcParts(daySec)
    date = p.year.ToStr() + "-" + u_pad2(p.month) + "-" + u_pad2(p.day)
    for each tableType in ["epg", "itv"]
        rows = []
        for page = 1 to 10
            r = stk_call(sess, [["type", tableType], ["action", "get_simple_data_table"], ["ch_id", channelId], ["date", date], ["p", page.ToStr()]], 30000)
            if not r.ok then
                if r.error.code = "auth" or u_bool(r.noAnswer) then return r
                exit for
            end if
            got = stk_list(r.data)
            if got.Count() = 0 then exit for
            rows.Append(got)
            count = xt_i(u_aa(r.data).total_items)
            if count <= 0 or page * got.Count() >= count then exit for
        end for
        if rows.Count() > 0 then return { ok: true, data: rows }
    end for
    return { ok: true, data: [] }
end function

' ---- account and guide -------------------------------------------------------------------------

function stk_account(source as object) as object
    sess = stk_session(source)
    e = stk_ensure(sess)
    if not e.ok then return e
    profile = sess.profile
    if type(profile) <> "roAssociativeArray" then
        params = [["type", "stb"], ["action", "get_profile"]]
        params.Append(stk_profileParams())
        params.Append([["not_valid_token", "0"], ["auth_second_step", "0"], ["prehash", stk_prehash(sess.mac)]])
        r = stk_call(sess, params, 30000)
        profile = {}
        if r.ok then profile = u_aa(r.data)
    end if
    mainInfo = {}
    r = stk_call(sess, [["type", "account_info"], ["action", "get_main_info"]], 30000)
    if r.ok then
        mainInfo = u_aa(r.data)
    else if r.error.code = "auth" then
        return r
    end if
    return { ok: true, data: stk_accountOf(mainInfo, profile) }
end function

' { status, expires, maxConnections, activeConnections } from get_main_info and the profile.
function stk_accountOf(mainInfo as object, profile as object) as object
    inner = u_aa(profile.account_info)
    expires = 0
    for each src in [mainInfo, inner, profile]
        for each k in ["expire_billing_date", "expire_date", "end_date", "tariff_expired_date"]
            if expires = 0 then expires = xt_when(src[k])
        end for
    end for
    status = xt_first([mainInfo.status, inner.status])
    if status = "" then
        code = xt_s(profile.status)
        if code = "0" then
            status = "Active"
        else if code <> "" then
            status = "Blocked (" + code + ")"
        end if
    end if
    return { status: status, expires: expires, maxConnections: 0, activeConnections: 0 }
end function

' Provider now/next: itv/get_short_epg, programmes that haven't ended, sorted, one per start.
function stk_shortEpg(source as object, channel as object) as object
    sess = stk_session(source)
    id = u_text(channel.id)
    if id = "" or u_bool(channel.radio) then return { ok: true, data: [] }
    r = stk_call(sess, [["type", "itv"], ["action", "get_short_epg"], ["ch_id", id], ["size", "10"]], 20000)
    if not r.ok then return r
    return { ok: true, data: stk_programmes(stk_list(r.data), u_nowSec(), 10) }
end function

' What the guide caches for a channel (the Catalog worker's shortEpg op): today's listing from
' get_simple_data_table (earlier programmes included, for catch-up), else the short EPG.
function stk_guideListing(source as object, channel as object) as object
    if u_text(channel.id) = "" or u_bool(channel.radio) then return { ok: true, data: [] }
    res = stk_dataTable(source, channel, u_nowSec())
    if not res.ok then return res
    if res.data.Count() = 0 then return stk_shortEpg(source, channel)
    return res
end function

function stk_dataTable(source as object, channel as object, daySec as integer) as object
    sess = stk_session(source)
    r = stk_dayTable(sess, u_text(channel.id), daySec)
    if not r.ok then return r
    return { ok: true, data: stk_programmes(r.data, 0, 5000) }
end function

' Programmes from portal rows: ended ones before nowSec dropped (nowSec 0 keeps all), sorted,
' one per start, at most `limit`.
function stk_programmes(rows as object, nowSec as integer, limit as integer) as object
    out = []
    starts = {}
    for each v in rows
        p = stk_programme(v)
        if p <> invalid and (p.stop > nowSec or p.stop = p.start) then
            key = p.start.ToStr()
            if not starts.DoesExist(key) then
                starts[key] = true
                out.Push(p)
            end if
        end if
    end for
    out.SortBy("start")
    while out.Count() > limit
        out.Pop()
    end while
    return out
end function
