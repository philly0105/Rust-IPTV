' Sources.brs (prefix src_, owner: sources): the pure logic behind the Sources, Source editor,
' Add from phone and Welcome screens. Field lists, checks and normalisation (ported from the
' desktop's src/features/sources/lib/validate.ts and draft.ts, and crates/iptv-core
' stalker::protocol::normalize_mac / normalize_portal_input_url), the text those screens show
' (counts, last update, account, sync progress, errors with what to fix) and their strings.
' Needs Util.brs and Strings.brs. Nothing here touches SceneGraph nodes, so tests/sources.test.brs
' runs it in the interpreter.
'
' Never log what these functions handle: URLs, user names, passwords and MACs.

' ---- strings -----------------------------------------------------------------------------------

' The sources area's user-facing text. src_t falls back to str_t for the shared keys.
function src_strings() as object
    if m.srcStrings <> invalid then return m.srcStrings
    m.srcStrings = {
        "type.m3u": "M3U playlist",
        "type.xtream": "Xtream Codes",
        "type.stalker": "Stalker portal",
        "type.demo": "Demo",
        "typeHint.m3u": "A playlist address (.m3u or .m3u8), with an optional guide address.",
        "typeHint.xtream": "A server address, user name and password from your provider.",
        "typeHint.stalker": "A portal address and the MAC address your provider registered.",
        "typeHint.demo": "Free test streams, to try the app without a provider.",
        "field.name": "Name",
        "field.url": "Playlist URL",
        "field.epgUrl": "Guide (XMLTV) URL",
        "field.userAgent": "User agent",
        "field.server": "Server",
        "field.username": "User name",
        "field.password": "Password",
        "field.portal": "Portal URL",
        "field.mac": "MAC address",
        "fieldHint.name": "Leave it empty to name the source after its address.",
        "fieldHint.url": "The full address, for example http://example.com/playlist.m3u",
        "fieldHint.epgUrl": "Optional. Leave it empty if the playlist names its own guide.",
        "fieldHint.userAgent": "Optional. Only if your provider asks for a particular one.",
        "fieldHint.server": "For example http://example.com:8080. You can paste a whole get.php link here.",
        "fieldHint.username": "The user name from your provider.",
        "fieldHint.password": "The password from your provider.",
        "fieldHint.portal": "For example http://example.com/c/",
        "fieldHint.mac": "Twelve letters and digits, like 00:1A:79:12:34:56.",
        "value.optional": "Optional",
        "value.required": "Required",
        "value.auto": "Named after the address",
        "err.required": "Fill this in.",
        "err.urlSpaces": "An address can't contain spaces or line breaks.",
        "err.urlInvalid": "This isn't a web address. Check it and type it again.",
        "err.urlScheme": "The address must start with http:// or https://.",
        "err.mac": "A MAC address is 12 letters (A-F) and digits, like 00:1A:79:12:34:56.",
        "err.nameLong": "Use a name of 120 characters or fewer.",
        "err.tooLong": "This is too long for the TV to keep. Shorten it and try again.",
        "err.headerValue": "This can't contain line breaks or control characters.",
        "warn.macOui": "Most portals only accept MACs that start with 00:1A:79.",
        "count.live1": "1 channel",
        "count.live": "{n} channels",
        "count.movie1": "1 movie",
        "count.movie": "{n} movies",
        "count.series1": "1 series",
        "count.series": "{n} series",
        "count.none": "Not loaded yet",
        "age.never": "Never updated",
        "age.now": "Updated just now",
        "age.min": "Updated {n} min ago",
        "age.hours": "Updated {n} h ago",
        "age.yesterday": "Updated yesterday",
        "age.days": "Updated {n} days ago",
        "acct.none": "This provider doesn't share account details.",
        "acct.loading": "Checking the account...",
        "acct.failed": "Couldn't check the account.",
        "acct.never": "Never expires",
        "acct.expires": "Expires {date}",
        "acct.expiresSoon": "Expires {date}, in {n} days",
        "acct.expiresToday": "Expires today",
        "acct.expired": "Expired {date}",
        "acct.connections": "{active} of {max} connections in use",
        "progress.stage": "{stage}...",
        "progress.count": "{stage}: {done}",
        "progress.of": "{stage}: {done} of {total}",
        "fix.xtream.auth": "The server refused this user name or password. Check both, then try again.",
        "fix.stalker.auth": "The portal refused this MAC address. Check that it's the MAC your provider registered.",
        "fix.network": "Can't reach {host}. Check the address and that the TV is online, then try again.",
        "fix.m3u.notFound": "There's no playlist at this address. Check the playlist URL.",
        "fix.m3u.format": "This address didn't send an M3U playlist. Check the playlist URL.",
        "fix.stalker.format": "This doesn't answer like a Stalker portal. Check the portal URL (it often ends in /c/).",
        "fix.xtream.format": "This server doesn't answer like an Xtream Codes server. Check the server address.",
        "fix.full": "This TV keeps up to 8 sources. Delete one in Sources, then add this one.",
        "fix.storage": "The TV's storage for settings is full. Delete a source, or remove locks in Settings, then try again.",
        "screen.sources": "Sources",
        "sources.count": "{n} of {max} sources",
        "sources.add": "Add source",
        "sources.addHint": "From your phone or with the remote",
        "sources.refresh": "Refresh",
        "sources.edit": "Edit",
        "sources.delete": "Delete",
        "sources.deleteTitle": "Delete {name}?",
        "sources.deleteBody": "Its channels, favorites, history and resume points on this TV go too.",
        "sources.deleted": "{name} deleted",
        "sources.refreshing": "Updating {name}...",
        "sources.queued": "Waiting to update...",
        "sources.full": "8 of 8 sources. Delete one to add another.",
        "sources.live": "Live",
        "sources.movies": "Movies",
        "sources.series": "Series",
        "sources.account": "Account",
        "sources.updated": "Last update",
        "sources.lastError": "Last update failed",
        "sources.addPhone": "Add from your phone",
        "sources.addPhoneHint": "Recommended: type on your phone, no remote typing",
        "sources.addRemote": "Use the remote",
        "sources.addRemoteHint": "Type each field with the on-screen keyboard",
        "sources.addDemo": "Add the demo",
        "sources.addDemoHint": "Free test streams, no provider needed",
        "sources.demoAdded": "Demo added",
        "sources.hint.actions": "Actions",
        "sources.hint.list": "Sources",
        "welcome.title": "Welcome to Tsrust IPTV",
        "welcome.body": "Add your IPTV playlist, Xtream account or Stalker portal to start watching.",
        "welcome.phone": "Add from your phone",
        "welcome.phoneHint": "Recommended. Scan a code and type on your phone.",
        "welcome.remote": "Use the remote",
        "welcome.remoteHint": "Type the details with the on-screen keyboard.",
        "welcome.demo": "Try the demo first",
        "welcome.recommended": "Recommended",
        "editor.titleNew": "Add a source",
        "editor.titleEdit": "Edit {name}",
        "editor.pickType": "What does your provider give you?",
        "editor.save": "Test and save",
        "editor.cancel": "Cancel",
        "editor.testing": "Checking {name}",
        "editor.testingHint": "Back leaves this running and goes back. The source is saved.",
        "editor.ok": "{name} is ready",
        "editor.failed": "Couldn't load {name}",
        "editor.fix": "Fix the details",
        "editor.saveAnyway": "Save anyway",
        "editor.done": "Done",
        "editor.checkFields": "Some details need fixing. They're marked in red.",
        "editor.xtreamLinkTitle": "This is an Xtream Codes link",
        "editor.xtreamLinkBody": "Add it as an Xtream Codes account? That loads movies, series and account details too.",
        "editor.xtreamLinkYes": "Use Xtream Codes",
        "editor.xtreamLinkNo": "Keep as playlist",
        "editor.filledFromLink": "Filled the server, user name and password from the link",
        "editor.keepRunning": "{name} keeps loading in the background",
        "editor.saved": "{name} saved",
        "editor.discardTitle": "Leave without saving?",
        "editor.discardBody": "The changes you made here will be lost.",
        "editor.discard": "Leave",
        "editor.keepEditing": "Keep editing",
        "editor.tipNew": "Long addresses are easier to type on a phone: press Back, then choose Add from your phone.",
        "editor.tipEdit": "Only a new address, user name, password or MAC reloads the channels. A new name saves at once.",
        "phone.title": "Add from your phone",
        "phone.step1": "Connect your phone to the same Wi-Fi as this TV.",
        "phone.step2": "Scan the code, or open this address in the phone's browser:",
        "phone.step3": "Fill in the form and tap Send to TV.",
        "phone.starting": "Starting the connection...",
        "phone.waiting": "Waiting for your phone...",
        "phone.loading": "Loading {name}",
        "phone.done": "{name} is ready",
        "phone.failed": "Couldn't load {name}",
        "phone.another": "Add another",
        "phone.useRemote": "Use the remote instead",
        "phone.noNetwork": "This TV isn't connected to a network. Connect it in the Roku settings, then open this screen again.",
        "phone.portBusy": "Couldn't start the connection. Close this screen and open it again in a few seconds.",
        "phone.locked": "Too many wrong addresses were tried, so the connection closed. Open this screen again for a new code.",
        "phone.unsupported": "Adding from a phone doesn't work on this TV. Use the remote instead.",
        "phone.privacy": "Only phones on your network that know this code can reach the form. It closes when you leave this screen.",
        "phone.queued": "{n} more waiting",
        "hint.choose": "Choose",
        "hint.type": "Type",
        "hint.leave": "Leave"
    }
    return m.srcStrings
end function

function src_t(key as string) as string
    v = src_strings().Lookup(key)
    if u_isString(v) then return v
    return str_t(key)
end function

function src_f(key as string, values as object) as string
    return str_fill(src_t(key), values)
end function

' ---- types and fields --------------------------------------------------------------------------

' The types a person can add (the demo comes from its own button).
function src_addableTypes() as object
    return ["m3u", "xtream", "stalker"]
end function

function src_typeLabel(sourceType as string) as string
    v = src_strings().Lookup("type." + sourceType)
    if u_isString(v) then return v
    return sourceType
end function

' The icon for a type (images/icons).
function src_typeIcon(sourceType as string) as string
    if sourceType = "xtream" then return "live"
    if sourceType = "stalker" then return "guide"
    if sourceType = "demo" then return "play"
    return "sources"
end function

' The editor's fields for a type, in order: [{ id, label, hint, secure, optional, kind }]. kind is
' "url", "mac" or "text". The name comes last: it fills itself from the address.
function src_fields(sourceType as string) as object
    ids = []
    if sourceType = "m3u" then
        ids = ["url", "epgUrl", "userAgent"]
    else if sourceType = "xtream" then
        ids = ["server", "username", "password"]
    else if sourceType = "stalker" then
        ids = ["portal", "mac"]
    end if
    ids.Push("name")
    out = []
    for each id in ids
        kind = "text"
        if id = "url" or id = "epgUrl" or id = "server" or id = "portal" then kind = "url"
        if id = "mac" then kind = "mac"
        out.Push({
            id: id,
            label: src_t("field." + id),
            hint: src_t("fieldHint." + id),
            secure: id = "password",
            optional: id = "epgUrl" or id = "userAgent" or id = "name",
            kind: kind
        })
    end for
    return out
end function

' What a field row shows for a value: the password as dots, an empty field as Optional / Required /
' "Named after the address", secrets in an address masked (src_maskUrl).
function src_fieldDisplay(field as object, value as string) as string
    if value = "" then
        if field.id = "name" then return src_t("value.auto")
        if field.optional then return src_t("value.optional")
        return src_t("value.required")
    end if
    if field.secure then return String(u_clamp(Len(value), 6, 16), "•")
    if field.kind = "url" then return src_maskUrl(value)
    return value
end function

' An address with the values of password-like query parameters and any user info replaced by
' dots, for showing on screen ("http://h/get.php?username=me&password=•••").
function src_maskUrl(url as string) as string
    out = url
    sep = Instr(1, out, "://")
    if sep > 0 then
        rest = Mid(out, sep + 3)
        cut = Len(rest) + 1
        for each mark in ["/", "?", "#"]
            at = Instr(1, rest, mark)
            if at > 0 and at < cut then cut = at
        end for
        authority = Left(rest, cut - 1)
        at = src_lastIndexOf(authority, "@")
        if at > 0 then out = Left(out, sep + 2) + "•••@" + Mid(authority, at + 1) + Mid(rest, cut)
    end if
    q = Instr(1, out, "?")
    if q = 0 then return out
    head = Left(out, q)
    tail = Mid(out, q + 1)
    frag = ""
    h = Instr(1, tail, "#")
    if h > 0 then
        frag = Mid(tail, h)
        tail = Left(tail, h - 1)
    end if
    parts = []
    for each p in tail.Split("&")
        eqAt = Instr(1, p, "=")
        if eqAt > 0 then
            key = LCase(u_decode(Left(p, eqAt - 1)))
            if key = "password" or key = "pass" or key = "pwd" or key = "token" or key = "key" or key = "mac" then p = Left(p, eqAt) + "•••"
        end if
        parts.Push(p)
    end for
    return head + u_join(parts, "&") + frag
end function

function src_lastIndexOf(s as string, ch as string) as integer
    for i = Len(s) to 1 step -1
        if Mid(s, i, 1) = ch then return i
    end for
    return 0
end function

' ---- addresses ---------------------------------------------------------------------------------

' An address as typed, checked like the desktop's checkHttpUrl: trimmed, http:// added when there's
' no scheme ("http:/host" counts as one and is repaired), http or https only, no spaces in the
' host part, a valid host and port. -> { ok: true, url } or { ok: false, error } with error
' "required", "urlSpaces", "urlInvalid" or "urlScheme".
function src_checkUrl(raw as string) as object
    text = raw.Trim()
    if text = "" then return { ok: false, error: "required" }
    if Instr(1, text, Chr(10)) > 0 or Instr(1, text, Chr(13)) > 0 then return { ok: false, error: "urlSpaces" }
    schemeRe = CreateObject("roRegex", "^[a-z][a-z0-9+.-]*:/", "i")
    if not schemeRe.IsMatch(text) then text = "http://" + text
    parts = src_splitUrl(text)
    if parts = invalid then return { ok: false, error: "urlInvalid" }
    for i = 1 to Len(parts.authority)
        c = Asc(Mid(parts.authority, i, 1))
        if c <= 32 or c = 127 then return { ok: false, error: "urlSpaces" }
    end for
    if parts.scheme <> "http" and parts.scheme <> "https" then return { ok: false, error: "urlScheme" }
    if src_origin(parts) = invalid then return { ok: false, error: "urlInvalid" }
    return { ok: true, url: parts.scheme + "://" + parts.authority + parts.rest }
end function

' "scheme:[//]authority/rest" as { scheme (lowercase), authority (user info included), userinfo,
' hostport, rest (path, query and fragment as typed), path, query, fragment }, or invalid.
function src_splitUrl(url as string) as dynamic
    colon = Instr(1, url, ":")
    if colon < 2 then return invalid
    scheme = LCase(Left(url, colon - 1))
    rest = Mid(url, colon + 1)
    while Left(rest, 1) = "/"
        rest = Mid(rest, 2)
    end while
    cut = Len(rest) + 1
    for each mark in ["/", "?", "#"]
        at = Instr(1, rest, mark)
        if at > 0 and at < cut then cut = at
    end for
    authority = Left(rest, cut - 1)
    tail = Mid(rest, cut)
    restOut = tail
    userinfo = ""
    hostport = authority
    at = src_lastIndexOf(authority, "@")
    if at > 0 then
        userinfo = Left(authority, at - 1)
        hostport = Mid(authority, at + 1)
    end if
    fragment = ""
    h = Instr(1, tail, "#")
    if h > 0 then
        fragment = Mid(tail, h + 1)
        tail = Left(tail, h - 1)
    end if
    query = ""
    path = tail
    q = Instr(1, tail, "?")
    if q > 0 then
        query = Mid(tail, q + 1)
        path = Left(tail, q - 1)
    end if
    return { scheme: scheme, authority: authority, userinfo: userinfo, hostport: hostport, rest: restOut, path: path, query: query, fragment: fragment }
end function

' u_parseOrigin of a split address ({ scheme, host, port }), or invalid.
function src_origin(parts as object) as dynamic
    if parts.hostport = "" then return invalid
    return u_parseOrigin(parts.scheme + "://" + parts.hostport)
end function

' A query string's value for a key (the first one, decoded), or invalid when it isn't there.
function src_queryValue(query as string, key as string) as dynamic
    if query = "" then return invalid
    for each p in query.Split("&")
        eqAt = Instr(1, p, "=")
        if eqAt > 0 then
            k = src_decodeComponent(Left(p, eqAt - 1))
            v = Mid(p, eqAt + 1)
        else
            k = src_decodeComponent(p)
            v = ""
        end if
        if k = key then return src_decodeComponent(v)
    end for
    return invalid
end function

' A query component decoded like URLSearchParams: "+" is a space, %XX a byte.
function src_decodeComponent(text as string) as string
    return u_decode(text)
end function

' An Xtream server: scheme, host, port and path prefix, with player_api.php / get.php /
' xmltv.php, the query and trailing slashes removed (desktop normalizeXtreamServer).
' -> { ok, url } or { ok: false, error }
function src_normalizeXtreamServer(raw as string) as object
    check = src_checkUrl(raw)
    if not check.ok then return check
    parts = src_splitUrl(check.url)
    origin = src_origin(parts)
    endpoint = CreateObject("roRegex", "/(player_api|get|xmltv)\.php$", "i")
    path = endpoint.Replace(parts.path, "")
    while Right(path, 1) = "/"
        path = Left(path, Len(path) - 1)
    end while
    return { ok: true, url: u_originString(origin) + path }
end function

' A pasted Xtream playlist or API link ("http://h:8080/get.php?username=u&password=p&type=m3u")
' as { server, username, password }, or invalid when it isn't one (desktop parseXtreamLink).
function src_parseXtreamLink(raw as string) as dynamic
    check = src_checkUrl(raw)
    if not check.ok then return invalid
    parts = src_splitUrl(check.url)
    endpoint = CreateObject("roRegex", "/(get|player_api)\.php$", "i")
    if not endpoint.IsMatch(parts.path) then return invalid
    username = src_queryValue(parts.query, "username")
    password = src_queryValue(parts.query, "password")
    if not u_isString(username) or not u_isString(password) then return invalid
    if username = "" or password = "" then return invalid
    server = src_normalizeXtreamServer(check.url)
    if not server.ok then return invalid
    return { server: server.url, username: username, password: password }
end function

' A Stalker portal address: checked, without query or fragment, trailing slashes removed (core
' normalize_portal_input_url). -> { ok, url } or { ok: false, error }
function src_normalizePortal(raw as string) as object
    check = src_checkUrl(raw)
    if not check.ok then return check
    parts = src_splitUrl(check.url)
    path = parts.path
    while Right(path, 1) = "/"
        path = Left(path, Len(path) - 1)
    end while
    return { ok: true, url: parts.scheme + "://" + parts.authority + path }
end function

' "00:1A:79:12:34:56" from a MAC typed with colons, hyphens, dots, spaces or nothing between the
' pairs (any case); "" when it isn't 12 hex digits.
function src_normalizeMac(raw as string) as string
    digits = ""
    for i = 1 to Len(raw)
        c = Mid(raw, i, 1)
        if c <> ":" and c <> "-" and c <> "." and c <> " " and c <> Chr(9) then digits = digits + UCase(c)
    end for
    if Len(digits) <> 12 then return ""
    for i = 1 to 12
        if Instr(1, "0123456789ABCDEF", Mid(digits, i, 1)) = 0 then return ""
    end for
    out = Left(digits, 2)
    for i = 3 to 11 step 2
        out = out + ":" + Mid(digits, i, 2)
    end for
    return out
end function

' true when the MAC is in Infomir's range (00:1A:79), which stock portals require. A hint only.
function src_hasInfomirOui(mac as string) as boolean
    n = src_normalizeMac(mac)
    return n <> "" and Left(n, 9) = "00:1A:79:"
end function

' A readable default name from an address (desktop suggestName): the last path part without
' .m3u/.m3u8/.php/.txt unless it says nothing ("get", "playlist", "c"...), else the host without
' "www.".
function src_suggestName(input as string) as string
    v = input.Trim()
    if v = "" then return ""
    schemeRe = CreateObject("roRegex", "^[a-z][a-z0-9+.-]*://", "i")
    if not schemeRe.IsMatch(v) then v = "http://" + v
    parts = src_splitUrl(v)
    if parts = invalid then return ""
    last = ""
    for each seg in parts.path.Split("/")
        if seg <> "" then last = seg
    end for
    stem = CreateObject("roRegex", "\.(m3u8?|php|txt)$", "i").Replace(src_decodePath(last), "")
    generic = CreateObject("roRegex", "^(get|playlist|index|player_api|c|stalker_portal|portal|server|load|panel)$", "i")
    if stem <> "" and not generic.IsMatch(stem) then return stem
    host = LCase(parts.hostport)
    at = Instr(1, host, ":")
    if Left(host, 1) <> "[" and at > 0 then host = Left(host, at - 1)
    if Left(host, 4) = "www." then host = Mid(host, 5)
    return host
end function

' A path part decoded like decodeURIComponent: %XX only ("+" stays a plus).
function src_decodePath(text as string) as string
    return u_decode(text.Replace("+", "%2B"))
end function

' "host" or "host:port" of an address, without user info, for showing which server a source
' uses; "" when it isn't an address.
function src_displayHost(url as string) as string
    parts = src_splitUrl(url.Trim())
    if parts = invalid then return ""
    hp = parts.hostport
    return LCase(hp)
end function

' The address of a source as it is shown (the host only).
function src_sourceHost(source as object) as string
    t = u_str(source.type)
    if t = "xtream" then return src_displayHost(u_str(source.server))
    if t = "stalker" then return src_displayHost(u_str(source.portal))
    if t = "m3u" then return src_displayHost(u_str(source.url))
    return ""
end function

' ---- validation --------------------------------------------------------------------------------

' The editor's and the phone form's check of a source's fields. `values` holds the fields as typed
' ({ name, url, epgUrl, userAgent, server, username, password, portal, mac }). ->
'   { ok, values: the normalised fields of that type, errors: { fieldId: errorKey }, warnings }
' errorKey goes through src_errorMessage. The name, when empty, comes from the address.
function src_validate(sourceType as string, values as object) as object
    errors = {}
    warnings = {}
    out = {}
    v = u_aa(values)
    if sourceType = "m3u" then
        check = src_checkUrl(u_str(v.url))
        if check.ok then
            out.url = check.url
        else
            errors.url = check.error
        end if
        epg = src_clean(u_str(v.epgUrl))
        out.epgUrl = ""
        if epg <> "" then
            check = src_checkUrl(epg)
            if check.ok then
                out.epgUrl = check.url
            else
                errors.epgUrl = check.error
            end if
        end if
        ua = u_str(v.userAgent).Trim()
        if src_hasControl(ua) then
            errors.userAgent = "headerValue"
        else
            out.userAgent = ua
        end if
    else if sourceType = "xtream" then
        server = src_normalizeXtreamServer(u_str(v.server))
        if server.ok then
            out.server = server.url
        else
            errors.server = server.error
        end if
        out.username = src_clean(u_str(v.username))
        if out.username = "" then errors.username = "required"
        out.password = src_cleanSecret(u_str(v.password))
        if out.password = "" then errors.password = "required"
    else if sourceType = "stalker" then
        portal = src_normalizePortal(u_str(v.portal))
        if portal.ok then
            out.portal = portal.url
        else
            errors.portal = portal.error
        end if
        mac = u_str(v.mac)
        if mac.Trim() = "" then
            errors.mac = "required"
        else
            out.mac = src_normalizeMac(mac)
            if out.mac = "" then
                errors.mac = "mac"
            else if not src_hasInfomirOui(out.mac) then
                warnings.mac = "macOui"
            end if
        end if
    end if

    ' Every source lives in the 16 KB registry: long values are refused here, not lost later.
    for each field in ["url", "epgUrl", "server", "portal", "username", "password", "userAgent"]
        value = out.Lookup(field)
        if u_isString(value) and Len(value) > src_maxLength(field) then errors[field] = "tooLong"
    end for

    name = src_clean(u_str(v.name))
    if Len(name) > 120 then
        errors.name = "nameLong"
    else
        if name = "" then name = src_suggestName(u_str(out.Lookup(src_addressField(sourceType))))
        if name = "" then name = src_typeLabel(sourceType)
        out.name = name
    end if
    return { ok: errors.Count() = 0, values: out, errors: errors, warnings: warnings }
end function

' The longest value the TV keeps for a source field.
function src_maxLength(field as string) as integer
    if field = "userAgent" then return 200
    if field = "username" or field = "password" then return 256
    return 1024
end function

' What to say when st_saveSource refused: the 8-source cap, or storage full (st_isFull()).
function src_saveFailedText(full as boolean) as string
    if full then return src_t("fix.storage")
    return src_t("fix.full")
end function

' The field that holds a type's address.
function src_addressField(sourceType as string) as string
    if sourceType = "xtream" then return "server"
    if sourceType = "stalker" then return "portal"
    if sourceType = "m3u" then return "url"
    return ""
end function

' Text without line breaks, trimmed (a paste can carry them).
function src_clean(v as string) as string
    return v.Replace(Chr(13), "").Replace(Chr(10), "").Trim()
end function

' A secret keeps its spaces (they can be real); only line breaks go.
function src_cleanSecret(v as string) as string
    return v.Replace(Chr(13), "").Replace(Chr(10), "")
end function

function src_hasControl(v as string) as boolean
    for i = 1 to Len(v)
        c = Asc(Mid(v, i, 1))
        if c < 32 or c = 127 then return true
    end for
    return false
end function

function src_errorMessage(key as string) as string
    return src_t("err." + key)
end function

function src_warningMessage(key as string) as string
    return src_t("warn." + key)
end function

' The source to save: `base` (an existing source or mdl_newSource) with the validated values.
' The demo keeps everything but its name.
function src_applyValues(base as object, values as object) as object
    return u_merge(base, values)
end function

' true when an edit changes how the catalog is fetched, so saving it needs a sync (desktop
' patchNeedsRefresh): the address and credentials, or an M3U's user agent. A new name or guide
' address doesn't.
function src_needsSync(before as dynamic, after as object) as boolean
    if type(before) <> "roAssociativeArray" then return true
    if u_str(before.type) <> u_str(after.type) then return true
    keys = []
    t = u_str(after.type)
    if t = "m3u" then keys = ["url", "userAgent"]
    if t = "xtream" then keys = ["server", "username", "password"]
    if t = "stalker" then keys = ["portal", "mac"]
    for each k in keys
        if u_str(before.Lookup(k)) <> u_str(after.Lookup(k)) then return true
    end for
    return false
end function

' What the editor does with a value typed into a field before it is checked:
'   { kind: "xtream", server, username, password } when an Xtream link went into the server field
'   (fill all three) or the M3U playlist field (offer to switch type),
'   { kind: "mac", value } for a MAC (shown in the colon form while typing), or
'   { kind: "value", value } otherwise.
function src_smartInput(sourceType as string, fieldId as string, typed as string) as object
    if fieldId = "server" or (sourceType = "m3u" and fieldId = "url") then
        link = src_parseXtreamLink(typed)
        if link <> invalid then return { kind: "xtream", server: link.server, username: link.username, password: link.password }
    end if
    if fieldId = "mac" then
        n = src_normalizeMac(typed)
        if n <> "" then return { kind: "value", value: n }
        return { kind: "value", value: UCase(typed.Trim()) }
    end if
    if fieldId = "password" then return { kind: "value", value: src_cleanSecret(typed) }
    return { kind: "value", value: src_clean(typed) }
end function

' The value a field starts with when its keyboard opens: a new Stalker MAC starts with Infomir's
' prefix, so only six pairs are left to type.
function src_keyboardStart(fieldId as string, value as string) as string
    if fieldId = "mac" and value = "" then return "00:1A:79:"
    return value
end function

' ---- what the screens show ---------------------------------------------------------------------

' 12345 -> "12,345".
function src_formatCount(n as dynamic) as string
    v = u_num(n)
    neg = v < 0
    if neg then v = -v
    s = v.ToStr()
    out = ""
    while Len(s) > 3
        out = "," + Right(s, 3) + out
        s = Left(s, Len(s) - 3)
    end while
    out = s + out
    if neg then out = "-" + out
    return out
end function

' "1,204 channels · 3,400 movies · 210 series", leaving out kinds with none; "Not loaded yet"
' when there's nothing.
function src_countsText(counts as dynamic) as string
    c = u_aa(counts)
    parts = []
    for each kind in ["live", "movie", "series"]
        n = u_num(c.Lookup(kind))
        if n = 1 then
            parts.Push(src_t("count." + kind + "1"))
        else if n > 1 then
            parts.Push(src_f("count." + kind, { n: src_formatCount(n) }))
        end if
    end for
    if parts.Count() = 0 then return src_t("count.none")
    return u_join(parts, " · ")
end function

' "Updated 5 min ago" and friends for a source's lastSync.
function src_ageText(lastSync as dynamic, nowSec as integer) as string
    last = u_num(lastSync)
    if last <= 0 then return src_t("age.never")
    diff = nowSec - last
    if diff < 60 then return src_t("age.now")
    if diff < 3600 then return src_f("age.min", { n: diff \ 60 })
    if diff < 86400 then return src_f("age.hours", { n: diff \ 3600 })
    if diff < 172800 then return src_t("age.yesterday")
    return src_f("age.days", { n: diff \ 86400 })
end function

' A Unix time as a local date: "14 Mar 2027".
function src_dateText(sec as integer) as string
    dt = CreateObject("roDateTime")
    dt.FromSeconds(sec)
    dt.ToLocalTime()
    months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
    return dt.GetDayOfMonth().ToStr() + " " + months[dt.GetMonth() - 1] + " " + dt.GetYear().ToStr()
end function

' The account op's answer ({ status, expires, maxConnections, activeConnections } or {}) as
' { lines: [text], tone: "ok" | "warn" | "bad" | "muted" }.
function src_accountInfo(account as dynamic, nowSec as integer) as object
    a = u_aa(account)
    if a.Count() = 0 then return { lines: [src_t("acct.none")], tone: "muted" }
    lines = []
    tone = "ok"
    status = u_text(a.Lookup("status")).Trim()
    if status <> "" then
        lines.Push(UCase(Left(status, 1)) + Mid(status, 2))
        s = LCase(status)
        if s <> "active" and s <> "ok" then tone = "bad"
    end if
    expires = u_num(a.Lookup("expires"))
    if expires <= 0 then
        if a.DoesExist("expires") then lines.Push(src_t("acct.never"))
    else if expires < nowSec then
        lines.Push(src_f("acct.expired", { date: src_dateText(expires) }))
        tone = "bad"
    else
        days = (expires - nowSec) \ 86400
        if days = 0 then
            lines.Push(src_t("acct.expiresToday"))
            if tone = "ok" then tone = "warn"
        else if days <= 7 then
            lines.Push(src_f("acct.expiresSoon", { date: src_dateText(expires), n: days }))
            if tone = "ok" then tone = "warn"
        else
            lines.Push(src_f("acct.expires", { date: src_dateText(expires) }))
        end if
    end if
    maxC = u_num(a.Lookup("maxConnections"))
    if maxC > 0 then lines.Push(src_f("acct.connections", { active: u_num(a.Lookup("activeConnections")), max: maxC }))
    if lines.Count() = 0 then return { lines: [src_t("acct.none")], tone: "muted" }
    return { lines: lines, tone: tone }
end function

' Whether a source type answers the account op with something to show.
function src_hasAccount(sourceType as string) as boolean
    return sourceType = "xtream" or sourceType = "stalker" or sourceType = "demo"
end function

' m.global.syncProgress as one line: "Live channels: 1,200 of 5,000", "Connecting...".
function src_progressText(p as dynamic) as string
    pr = u_aa(p)
    stage = u_str(pr.stage)
    if stage = "" then stage = "connect"
    label = str_t("sync.stage." + stage)
    if Left(label, 11) = "sync.stage." then label = str_t("sync.stage.connect")
    done = u_num(pr.done)
    total = u_num(pr.total)
    if stage = "done" then return label
    if total > 0 then return src_f("progress.of", { stage: label, done: src_formatCount(done), total: src_formatCount(total) })
    if done > 0 then return src_f("progress.count", { stage: label, done: src_formatCount(done) })
    return src_f("progress.stage", { stage: label })
end function

' How far a whole sync is, 0..1, from its stage and that stage's done/total, for one bar across
' the stages: connect 0-5%, live 5-45%, movie 45-75%, series 75-95%, search index 95-100%.
function src_progressFraction(p as dynamic) as float
    pr = u_aa(p)
    stage = u_str(pr.stage)
    starts = { connect: 0.0, live: 0.05, movie: 0.45, series: 0.75, index: 0.95, done: 1.0 }
    ends = { connect: 0.05, live: 0.45, movie: 0.75, series: 0.95, index: 1.0, done: 1.0 }
    a = starts.Lookup(stage)
    b = ends.Lookup(stage)
    if a = invalid or b = invalid then return 0
    return a + (b - a) * u_fraction(pr.done, pr.total)
end function

' What went wrong with a source and what to fix, for the editor and the phone screen. Some codes
' get a sentence for the type; the rest use str_errorText. `host` is the server shown.
function src_errorFor(sourceType as string, code as string, host as string) as string
    if code = "auth" and (sourceType = "xtream" or sourceType = "stalker") then return src_t("fix." + sourceType + ".auth")
    if code = "network" and host <> "" then return src_f("fix.network", { host: host })
    if sourceType = "m3u" and code = "notFound" then return src_t("fix.m3u.notFound")
    if (code = "format" or code = "parse") and sourceType <> "demo" then return src_t("fix." + sourceType + ".format")
    return str_errorText(code)
end function

' The field the editor moves to after a failed check, or "" when no field is to blame.
function src_fieldForError(sourceType as string, code as string) as string
    if code = "auth" then
        if sourceType = "xtream" then return "username"
        if sourceType = "stalker" then return "mac"
    end if
    if code = "network" or code = "notFound" or code = "format" or code = "parse" then return src_addressField(sourceType)
    return ""
end function

' ---- the list ----------------------------------------------------------------------------------

' The index to focus after the list changed: the same source by id when it's still there, else
' the same position clamped to the list (count includes the Add row).
function src_keepIndex(oldIds as object, oldIndex as integer, newIds as object, count as integer) as integer
    if oldIndex >= 0 and oldIndex < oldIds.Count() then
        id = oldIds[oldIndex]
        for i = 0 to newIds.Count() - 1
            if newIds[i] = id then return i
        end for
    end if
    return u_clamp(oldIndex, 0, count - 1)
end function

' A six-digit code from a random UUID ("4493f7e9-..."): its first 7 hex digits mod 1,000,000.
function src_codeFromUuid(uuid as string) as string
    n = 0
    taken = 0
    for i = 1 to Len(uuid)
        h = Instr(1, "0123456789abcdef", LCase(Mid(uuid, i, 1))) - 1
        if h >= 0 then
            n = (n * 16 + h) mod 1000000
            taken = taken + 1
            if taken >= 12 then exit for
        end if
    end for
    s = n.ToStr()
    while Len(s) < 6
        s = "0" + s
    end while
    return s
end function
