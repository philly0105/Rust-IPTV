' Xtream.brs (prefix xt_, owner: providers): Xtream Codes API client (player_api.php) and
' normalisation, ported from crates/iptv-core/src/xtream. Needs Util.brs, Model.brs, Cache.brs,
' Http.brs. Stalker.brs uses the lenient readers and date helpers below too.
'
' Every op returns { ok: true, data } or { ok: false, error: { code, message } } with the codes of
' design.md. Provider traffic only through Http.brs, only from a worker task. Never print URLs,
' user names, passwords or tokens: log actions, codes and counts.
'
'   xt_sync(source, progress) -> data { counts: { live, movie, series } }
'       The account check, then live, movies and series. Each kind is fetched one category at a
'       time (get_*_streams&category_id=), so a 50k-title account never sits in memory at once;
'       a panel that ignores category_id is read in one list instead. Groups and items go to the
'       cache through cache_beginSync / cache_putGroups / cache_putItems / cache_commit. A kind
'       the panel doesn't serve keeps its previous rows; auth, network, limit and expired errors
'       stop the sync and keep the old catalog.
'   xt_movieInfo(source, id) -> MovieInfo (get_vod_info), plus `ext` and `poster` when the panel
'       names them: a screen whose movie item has no ext should pass info.ext to streamUrl.
'   xt_seriesInfo(source, id) -> SeriesInfo (get_series_info); episodes carry `ext`.
'   xt_streamUrl(source, args) -> { url, format, headers }, built without a request: live and
'       catch-up ask for .m3u8 (unless the account allows only other formats), movies and episodes
'       use their container extension (mp4 when unknown).
'   xt_account(source) -> { status, expires, maxConnections, activeConnections }
'   xt_shortEpg(source, channel) -> [Programme] (get_short_epg, base64 titles decoded)
' For the guide worker (EpgTask, which must include this file):
'   xt_dataTable(source, channel) -> [Programme] (get_simple_data_table: the channel's archive)
'   xt_xmltvUrl(source) -> the account's xmltv.php address, "" when the source is incomplete
'
' What a sync remembers besides the catalog: xt-meta.json in the source's cache folder (server
' clock offset for catch-up and EPG times, the account's allowed output formats).

' The User-Agent sent to panels when the source names none: some panels refuse generic clients
' but allow IPTV players (XTREAM_USER_AGENT in the desktop app).
function xt_userAgent() as string
    return "VLC/3.0.18 LibVLC/3.0.18"
end function

' ---- configuration and URLs --------------------------------------------------------------------

' A typed server as "scheme://host[:port][/base]", or "" when it isn't a web address: query,
' fragment and trailing slashes go, and so does a trailing /player_api.php or /get.php.
' "h:8080/get.php" -> "http://h:8080", "https://x.tv/base/player_api.php?u=1" -> "https://x.tv/base".
function xt_normalizeServer(raw as string) as string
    origin = u_parseOrigin(raw)
    if origin = invalid then return ""
    text = raw.Trim()
    sep = Instr(1, text, "://")
    rest = text
    if sep > 0 then rest = Mid(text, sep + 3)
    for each mark in ["?", "#"]
        at = Instr(1, rest, mark)
        if at > 0 then rest = Left(rest, at - 1)
    end for
    slash = Instr(1, rest, "/")
    path = ""
    if slash > 0 then path = Mid(rest, slash)
    path = xt_trimSlashes(path)
    for each endpoint in ["/player_api.php", "/get.php"]
        if Len(path) >= Len(endpoint) and LCase(Right(path, Len(endpoint))) = endpoint then
            path = xt_trimSlashes(Left(path, Len(path) - Len(endpoint)))
            exit for
        end if
    end for
    return u_originString(origin) + path
end function

function xt_trimSlashes(path as string) as string
    while Len(path) > 0 and Right(path, 1) = "/"
        path = Left(path, Len(path) - 1)
    end while
    return path
end function

' The connection settings of a source: { ok, server, user, pass, ua } or { ok: false, error }.
' The user name is trimmed; the password is sent as typed (providers issue passwords with spaces).
function xt_config(source as object) as object
    server = xt_normalizeServer(u_str(source.server))
    if server = "" then return xt_fail("format", "the server address is not a web address")
    user = u_str(source.username).Trim()
    pass = u_str(source.password)
    if user = "" or pass.Trim() = "" then return xt_fail("auth", "user name or password missing")
    ua = u_str(source.userAgent).Trim()
    if ua = "" then ua = xt_userAgent()
    return { ok: true, server: server, user: user, pass: pass, ua: ua }
end function

' One credential as a URL path segment: everything but A-Z a-z 0-9 ! $ ' ( ) * - . _ ~ as %XX
' (the desktop's SEGMENT set), UTF-8.
function xt_encodeSegment(value as string) as string
    if value = "" then return ""
    bytes = CreateObject("roByteArray")
    bytes.FromAsciiString(value)
    out = ""
    for each b in bytes
        keep = (b >= 48 and b <= 57) or (b >= 65 and b <= 90) or (b >= 97 and b <= 122)
        if not keep then keep = (b = 33 or b = 36 or b = 39 or b = 40 or b = 41 or b = 42 or b = 45 or b = 46 or b = 95 or b = 126)
        if keep then
            out = out + Chr(b)
        else
            out = out + "%" + u_hexByte(b)
        end if
    end for
    return out
end function

' {server}/player_api.php?username&password[&action][&extra...]. `extraKeys` orders `extra`.
function xt_apiUrl(cfg as object, action as string, extra as object, extraKeys as object) as string
    params = { username: cfg.user, password: cfg.pass }
    keys = ["username", "password"]
    if action <> "" then
        params.action = action
        keys.Push("action")
    end if
    for each k in extraKeys
        params[k] = extra[k]
        keys.Push(k)
    end for
    return cfg.server + "/player_api.php?" + http_query(params, keys)
end function

' {server}/{path}/{user}/{pass}/{id}.{ext}, path "live", "movie" or "series".
function xt_streamPath(cfg as object, path as string, id as string, ext as string) as string
    return cfg.server + "/" + path + "/" + xt_encodeSegment(cfg.user) + "/" + xt_encodeSegment(cfg.pass) + "/" + xt_encodeSegment(id) + "." + ext
end function

' Catch-up: {server}/timeshift/{user}/{pass}/{minutes}/{YYYY-MM-DD:HH-MM}/{id}.{ext}.
function xt_timeshiftUrl(cfg as object, minutes as integer, stamp as string, id as string, ext as string) as string
    if minutes < 1 then minutes = 1
    return cfg.server + "/timeshift/" + xt_encodeSegment(cfg.user) + "/" + xt_encodeSegment(cfg.pass) + "/" + minutes.ToStr() + "/" + stamp + "/" + xt_encodeSegment(id) + "." + ext
end function

' A catch-up start as YYYY-MM-DD:HH-MM on the server's clock (offsetSec east of UTC; offsets past
' 14 hours are treated as 0).
function xt_catchupStamp(startSec as integer, offsetSec as integer) as string
    if Abs(offsetSec) > 14 * 3600 then offsetSec = 0
    p = xt_utcParts(startSec + offsetSec)
    return p.year.ToStr() + "-" + u_pad2(p.month) + "-" + u_pad2(p.day) + ":" + u_pad2(p.hour) + "-" + u_pad2(p.minute)
end function

' {server}/xmltv.php?username&password, for the guide when the user turns the account guide on.
function xt_xmltvUrl(source as object) as string
    cfg = xt_config(source)
    if not cfg.ok then return ""
    return cfg.server + "/xmltv.php?" + http_query({ username: cfg.user, password: cfg.pass }, ["username", "password"])
end function

' A container extension: ".MKV " -> "mkv"; "" when empty, longer than 8 or not alphanumeric.
function xt_cleanExt(v as dynamic) as string
    e = LCase(xt_s(v))
    while Left(e, 1) = "."
        e = Mid(e, 2)
    end while
    if e = "" or Len(e) > 8 then return ""
    for i = 1 to Len(e)
        if Instr(1, "abcdefghijklmnopqrstuvwxyz0123456789", Mid(e, i, 1)) = 0 then return ""
    end for
    return e
end function

' The live extension to ask for: m3u8 when the account allows it or says nothing, else ts, else
' the first format it lists (live_extension in the desktop app, with m3u8 preferred).
function xt_liveExtension(allowed as dynamic) as string
    formats = []
    for each f in u_arr(allowed)
        e = xt_cleanExt(f)
        if e <> "" then formats.Push(e)
    end for
    if formats.Count() = 0 then return "m3u8"
    for each want in ["m3u8", "ts"]
        for each f in formats
            if f = want then return want
        end for
    end for
    return formats[0]
end function

' ---- requests ----------------------------------------------------------------------------------

' player_api.php with an action ("" = account info) -> { ok, data } where data is the decoded JSON
' (invalid for an empty body), or { ok: false, error }. A web page or garbage is "format".
function xt_get(cfg as object, action as string, extra as object, extraKeys as object, timeoutMs as integer) as object
    url = xt_apiUrl(cfg, action, extra, extraKeys)
    opts = { userAgent: cfg.ua, headers: { "Accept": "application/json, */*" }, timeoutMs: timeoutMs }
    res = xt_request(url, opts)
    label = action
    if label = "" then label = "account"
    if not res.ok then
        print "Xtream: "; label; " failed ("; u_str(u_aa(res.error).code); ")"
        return { ok: false, error: res.error }
    end if
    return xt_decode(u_str(res.body), label)
end function

' A JSON body: empty is invalid (null), a web page or anything unreadable is a "format" error.
function xt_decode(body as string, label as string) as object
    text = xt_stripBom(body).Trim()
    if text = "" then return { ok: true, data: invalid }
    if Left(text, 1) = "<" then return xt_fail("format", label + ": the server answered with a web page")
    data = xt_parseJson(text)
    if data = invalid then return xt_fail("format", label + ": the answer is not JSON")
    return { ok: true, data: data }
end function

' ParseJson for text that can be JSON at all: blank text and text that can't start a JSON value
' give invalid without asking the parser (which logs an error for each).
function xt_parseJson(text as string) as dynamic
    t = text.Trim()
    if t = "" or Instr(1, "{[""-0123456789tfn", Left(t, 1)) = 0 then return invalid
    return ParseJson(t)
end function

function xt_stripBom(text as string) as string
    if Left(text, 1) = Chr(65279) then return Mid(text, 2)
    return text
end function

' http_get with one retry after a second for a busy server (5xx) or a dropped connection. A
' timeout or an unknown host is not retried: it would only wait again.
function xt_request(url as string, opts as object) as object
    res = http_get(url, opts)
    if res.ok or not xt_retryable(res) then return res
    sleep(1000)
    return http_get(url, opts)
end function

function xt_retryable(res as object) as boolean
    if res.status >= 500 then return true
    if res.status > 0 then return false
    msg = LCase(u_str(u_aa(res.error).message))
    return Instr(1, msg, "timed out") = 0 and Instr(1, msg, "resolve") = 0
end function

function xt_fail(code as string, message as string) as object
    return { ok: false, error: { code: code, message: message } }
end function

' Errors that stop a whole sync (nothing else would load either).
function xt_isFatal(code as string) as boolean
    return code = "auth" or code = "network" or code = "limit" or code = "expired" or code = "storage"
end function

sub xt_report(progress as dynamic, stage as string, done as integer, total as integer)
    if type(progress) = "roAssociativeArray" and progress.DoesExist("report") then progress.report(stage, done, total)
end sub

' A compiled regex, made once per component: a sync reads tens of thousands of rows.
function xt_re(pattern as string, flags as string) as object
    if type(m.xtRegex) <> "roAssociativeArray" then
        m.xtRegex = {}
        m.xtRegex.SetModeCaseSensitive()
    end if
    key = flags + Chr(9) + pattern
    re = m.xtRegex[key]
    if re = invalid then
        re = CreateObject("roRegex", pattern, flags)
        m.xtRegex[key] = re
    end if
    return re
end function

' ---- lenient readers (panels send ids and numbers as numbers or strings, "N/A", [] for {}) -----

' Text of a string, number or boolean, trimmed; "" for null, arrays and objects. Booleans are
' "1" / "0" as in the desktop reader.
function xt_s(v as dynamic) as string
    t = type(v)
    if t = "roBoolean" or t = "Boolean" then
        if v then return "1"
        return "0"
    end if
    return u_text(v).Trim()
end function

' An integer from a number or numeric string ("12", "12.0", " 7 "); 0 for anything else.
function xt_i(v as dynamic) as integer
    t = type(v)
    if t = "roString" or t = "String" then
        s = v.Trim()
        if s = "" then return 0
        if xt_isDigits(s) and Len(s) <= 9 then return Val(s, 10)
        f = xt_f(s)
        if f >= 2147483647 or f <= -2147483647 then return 0
        return Int(f)
    end if
    if t = "LongInteger" or t = "roLongInteger" or t = "roFloat" or t = "Float" or t = "roDouble" or t = "Double" then
        if v >= 2147483647 or v <= -2147483647 then return 0
        return Int(v)
    end if
    return u_num(v)
end function

' A float from a number or numeric string ("7.5", "7,5"); 0 for "N/A", "" and anything else.
function xt_f(v as dynamic) as float
    t = type(v)
    if t = "roString" or t = "String" then
        s = v.Trim().Replace(",", ".")
        if s = "" then return 0
        re = xt_re("^[+-]?([0-9]+\.?[0-9]*|\.[0-9]+)([eE][+-]?[0-9]+)?$", "")
        if not re.IsMatch(s) then return 0
        return Val(s)
    end if
    return u_float(v)
end function

' A provider flag: true for true, non-zero numbers and "1", "true", "yes" (any case).
function xt_b(v as dynamic) as boolean
    t = type(v)
    if t = "roString" or t = "String" then
        s = LCase(v.Trim())
        if s = "1" or s = "true" or s = "yes" then return true
        if s = "" or s = "0" or s = "false" or s = "no" then return false
        return xt_f(s) <> 0
    end if
    return u_bool(v)
end function

function xt_isDigits(s as string) as boolean
    if s = "" then return false
    for i = 1 to Len(s)
        c = Asc(Mid(s, i, 1))
        if c < 48 or c > 57 then return false
    end for
    return true
end function

' A list from an array, an object keyed by index ({"0": {...}}), or [] for null, false and junk.
function xt_list(v as dynamic) as object
    if type(v) = "roArray" then return v
    out = []
    if type(v) = "roAssociativeArray" then
        for each k in v
            out.Push(v[k])
        end for
    end if
    return out
end function

' The strings of a string, a number, or an array of either.
function xt_strings(v as dynamic) as object
    out = []
    if type(v) = "roArray" then
        for each x in v
            s = xt_s(x)
            if s <> "" then out.Push(s)
        end for
    else
        s = xt_s(v)
        if s <> "" then out.Push(s)
    end if
    return out
end function

' The first http(s) address of a string or list, "" when none.
function xt_firstHttp(v as dynamic) as string
    for each s in xt_strings(v)
        lower = LCase(s)
        if Left(lower, 7) = "http://" or Left(lower, 8) = "https://" then return s
    end for
    return ""
end function

' Unix seconds from a number or digit string; milliseconds (past year 5138) are divided down; 0
' for 0, negatives and anything that isn't a number.
function xt_secs(v as dynamic) as integer
    t = type(v)
    if t = "roString" or t = "String" then
        s = v.Trim()
        if not xt_isDigits(s) then
            f = xt_f(s)
            if f <= 0 then return 0
            return xt_secs(f)
        end if
        while Len(s) > 1 and Left(s, 1) = "0"
            s = Mid(s, 2)
        end while
        if Len(s) > 11 then s = Left(s, Len(s) - 3)
        if Len(s) > 10 or (Len(s) = 10 and s > "2147483647") then return 0
        return Val(s, 10)
    end if
    if t = "LongInteger" or t = "roLongInteger" or t = "roFloat" or t = "Float" or t = "roDouble" or t = "Double" then
        if v <= 0 then return 0
        if v > 100000000000 then v = v / 1000
        if v >= 2147483647 then return 0
        return Int(v)
    end if
    n = u_num(v)
    if n < 0 then return 0
    return n
end function

' Unix seconds from a number, digit string or date text (xt_parseDate); 0 when none.
function xt_when(v as dynamic) as integer
    if u_isString(v) and not xt_isDigits(v.Trim()) then return xt_parseDate(v)
    return xt_secs(v)
end function

' A date as Unix seconds (UTC unless the text names an offset), 0 when it doesn't read:
' "2023-11-14 22:13:20", "2023-11-14T22:13:20Z", "2023-11-14T23:13:20+01:00", "2023-11-14 22:13",
' "2023-11-14", "14.11.2023 22:13[:20]", "14.11.2023". Years before 1970 or starting "0000" give 0.
function xt_parseDate(text as dynamic) as integer
    s = xt_s(text)
    if s = "" or Left(s, 4) = "0000" then return 0
    iso = xt_re("^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?\s*(Z|[+-]\d{2}:?\d{2})?$", "i")
    found = iso.Match(s)
    if found.Count() > 0 then
        y = Val(found[1], 10)
        mo = Val(found[2], 10)
        d = Val(found[3], 10)
        zone = ""
        if found.Count() > 7 then zone = found[7]
        return xt_epoch(y, mo, d, xt_group(found, 4), xt_group(found, 5), xt_group(found, 6), zone)
    end if
    dotted = xt_re("^(\d{1,2})\.(\d{1,2})\.(\d{4})(?: (\d{1,2}):(\d{2})(?::(\d{2}))?)?$", "")
    found = dotted.Match(s)
    if found.Count() > 0 then
        return xt_epoch(Val(found[3], 10), Val(found[2], 10), Val(found[1], 10), xt_group(found, 4), xt_group(found, 5), xt_group(found, 6), "")
    end if
    return 0
end function

function xt_group(found as object, i as integer) as integer
    if found.Count() <= i then return 0
    g = found[i]
    if g = invalid or g = "" then return 0
    return Val(g, 10)
end function

' Unix seconds of a UTC calendar time (zone "Z", "+02:00" or "-0530" moves it), 0 when out of range.
function xt_epoch(y as integer, mo as integer, d as integer, h as integer, mi as integer, sec as integer, zone as string) as integer
    if y < 1970 or y > 2037 or mo < 1 or mo > 12 or d < 1 or d > 31 or h > 23 or mi > 59 or sec > 60 then return 0
    yy = y
    if mo <= 2 then yy = yy - 1
    era = yy \ 400
    yoe = yy - era * 400
    mp = mo + 9
    if mo > 2 then mp = mo - 3
    doy = (153 * mp + 2) \ 5 + d - 1
    doe = yoe * 365 + yoe \ 4 - yoe \ 100 + doy
    days = era * 146097 + doe - 719468
    out = days * 86400 + h * 3600 + mi * 60 + sec
    if zone <> "" and UCase(zone) <> "Z" then
        digits = zone.Replace(":", "")
        offset = Val(Mid(digits, 2, 2), 10) * 3600 + Val(Mid(digits, 4, 2), 10) * 60
        if Left(digits, 1) = "-" then offset = -offset
        out = out - offset
    end if
    if out < 0 then return 0
    return out
end function

' { year, month, day, hour, minute, second } of a Unix time in UTC.
function xt_utcParts(sec as integer) as object
    dt = CreateObject("roDateTime")
    dt.FromSeconds(sec)
    return { year: dt.GetYear(), month: dt.GetMonth(), day: dt.GetDayOfMonth(), hour: dt.GetHours(), minute: dt.GetMinutes(), second: dt.GetSeconds() }
end function

' The first standalone 4-digit year 1900..2100 in a date text ("2019-05-01", "01/05/1999"), or 0.
function xt_year(text as dynamic) as integer
    s = xt_s(text)
    re = xt_re("(?:^|[^0-9])((?:19|20)[0-9]{2}|2100)(?=[^0-9]|$)", "")
    found = re.Match(s)
    if found.Count() < 2 then return 0
    return Val(found[1], 10)
end function

' A year field: the number when it is 1900..2100, else the year in the text.
function xt_yearOf(v as dynamic) as integer
    n = xt_i(v)
    if n >= 1900 and n <= 2100 then return n
    return xt_year(v)
end function

' A duration as seconds: "01:30:05", "1:30" (minutes:seconds), "95", "95 min" (minutes); 0 when
' it doesn't read.
function xt_duration(text as dynamic) as integer
    s = xt_s(text)
    if s = "" then return 0
    if Instr(1, s, ":") > 0 then
        total = 0
        for each part in s.Split(":")
            part = part.Trim()
            if not xt_isDigits(part) or Len(part) > 6 then return 0
            total = total * 60 + Val(part, 10)
            if total > 2000000000 \ 60 then return 0
        end for
        return total
    end if
    digits = ""
    for i = 1 to Len(s)
        c = Mid(s, i, 1)
        if Instr(1, "0123456789", c) = 0 then exit for
        digits = digits + c
    end for
    if digits = "" or Len(digits) > 6 then return 0
    return Val(digits, 10) * 60
end function

' A 0..10 rating as text ("7.5", "8"): `r` when positive, else `r5` doubled; "" when neither.
function xt_ratingText(r as dynamic, r5 as dynamic) as string
    v = xt_f(r)
    if v <= 0 then v = xt_f(r5) * 2
    if v <= 0 then return ""
    if v > 10 then v = 10
    tenths = Int(v * 10 + 0.5)
    if tenths mod 10 = 0 then return (tenths \ 10).ToStr()
    return (tenths \ 10).ToStr() + "." + (tenths mod 10).ToStr()
end function

' Comma-separated names without duplicates (any case), at most `cap`, joined with ", ".
function xt_nameList(text as string, cap as integer) as string
    out = []
    seen = {}
    re = xt_re("[,;]", "")
    for each part in re.Split(text)
        name = part.Trim()
        key = LCase(name)
        if name <> "" and not seen.DoesExist(key) then
            seen[key] = true
            out.Push(name)
            if out.Count() >= cap then exit for
        end if
    end for
    return u_join(out, ", ")
end function

' Genres "Action / Drama|Crime" as "Action, Drama, Crime".
function xt_genres(text as string) as string
    out = []
    re = xt_re("[,/|]", "")
    for each part in re.Split(text)
        g = part.Trim()
        if g <> "" then out.Push(g)
    end for
    return u_join(out, ", ")
end function

' The first non-empty text among values.
function xt_first(values as object) as string
    for each v in values
        s = xt_s(v)
        if s <> "" then return s
    end for
    return ""
end function

' ---- base64 EPG text ---------------------------------------------------------------------------

' A base64 EPG field decoded, or the input (trimmed) when it isn't base64 text. Line breaks inside
' are ignored (panels wrap at 76 columns); spaces are not, so a plain title never reads as base64.
' Decoded bytes must be UTF-8 without control characters, else the input is kept.
' "TW9ybmluZyBOZXdz" -> "Morning News", "Q2Fmw6k" -> "Café", "AAEC" -> "AAEC".
function xt_b64Text(text as dynamic) as string
    t = xt_s(text)
    compact = t.Replace(Chr(10), "").Replace(Chr(13), "").Replace(Chr(9), "")
    if compact = "" then return t
    pad = 0
    while Right(compact, 1) = "=" and pad < 2
        compact = Left(compact, Len(compact) - 1)
        pad = pad + 1
    end while
    n = Len(compact)
    if n = 0 or n mod 4 = 1 then return t
    if pad > 0 and (n + pad) mod 4 <> 0 then return t
    re = xt_re("^[A-Za-z0-9+/]+$", "")
    if not re.IsMatch(compact) then return t
    alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
    lastValue = Instr(1, alphabet, Right(compact, 1)) - 1
    if n mod 4 = 2 and lastValue mod 16 <> 0 then return t
    if n mod 4 = 3 and lastValue mod 4 <> 0 then return t
    padded = compact
    while Len(padded) mod 4 <> 0
        padded = padded + "="
    end while
    bytes = CreateObject("roByteArray")
    bytes.FromBase64String(padded)
    if bytes.Count() = 0 or not xt_isCleanUtf8(bytes) then return t
    out = bytes.ToAsciiString().Trim()
    if out = "" then return t
    return out
end function

' true when the bytes are valid UTF-8 without control characters (tab and line breaks allowed).
function xt_isCleanUtf8(bytes as object) as boolean
    n = bytes.Count()
    i = 0
    while i < n
        b = bytes[i]
        if b < 128 then
            if (b < 32 and b <> 9 and b <> 10 and b <> 13) or b = 127 then return false
            i = i + 1
        else
            need = 0
            lo = 128
            hi = 191
            if b >= 194 and b <= 223 then
                need = 1
                if b = 194 then lo = 160 ' U+0080..U+009F are control characters
            else if b >= 224 and b <= 239 then
                need = 2
                if b = 224 then lo = 160
                if b = 237 then hi = 159
            else if b >= 240 and b <= 244 then
                need = 3
                if b = 240 then lo = 144
                if b = 244 then hi = 143
            else
                return false
            end if
            if i + need > n - 1 then return false
            for j = 1 to need
                c = bytes[i + j]
                if j = 1 then
                    if c < lo or c > hi then return false
                else if c < 128 or c > 191 then
                    return false
                end if
            end for
            i = i + need + 1
        end if
    end while
    return true
end function

' ---- normalisation -----------------------------------------------------------------------------

' The category an entry belongs to: category_id, else the first of category_ids, else "0".
function xt_itemCategory(r as object) as string
    c = xt_s(r.category_id)
    if c <> "" then return c
    ids = xt_strings(r.category_ids)
    if ids.Count() > 0 then return ids[0]
    return "0"
end function

' true when the entry names a category at all.
function xt_hasCategory(r as object) as boolean
    return xt_s(r.category_id) <> "" or xt_strings(r.category_ids).Count() > 0
end function

' true when `categoryId` is the entry's category or one of its category_ids.
function xt_inCategory(r as object, categoryId as string) as boolean
    if xt_s(r.category_id) = categoryId then return true
    for each c in xt_strings(r.category_ids)
        if c = categoryId then return true
    end for
    return false
end function

' Categories from get_*_categories: [{ id, name }] in panel order, duplicates and id-less ones
' dropped, a missing name as "Category {id}".
function xt_categories(data as dynamic) as object
    out = []
    seen = {}
    for each c in xt_list(data)
        if type(c) = "roAssociativeArray" then
            id = xt_s(c.category_id)
            if id <> "" and not seen.DoesExist(id) then
                seen[id] = true
                name = xt_s(c.category_name)
                if name = "" then name = "Category " + id
                out.Push({ id: id, name: name })
            end if
        end if
    end for
    return out
end function

' A Channel from a get_live_streams entry, or invalid without a stream_id. Archive days are
' clamped to 366; an archive with no depth counts as one day.
function xt_liveItem(r as dynamic, groupId as string) as dynamic
    if type(r) <> "roAssociativeArray" then return invalid
    id = xt_s(r.stream_id)
    if id = "" then return invalid
    name = xt_s(r.name)
    if name = "" then name = "Channel " + id
    archive = xt_b(r.tv_archive)
    days = 0
    if archive then
        days = xt_i(r.tv_archive_duration)
        if days <= 0 then days = 1
        if days > 366 then days = 366
    end if
    num = xt_i(r.num)
    if num < 0 then num = 0
    return mdl_channel({ id: id, name: name, num: num, logo: xt_firstHttp(r.stream_icon), groupId: groupId, epgId: xt_s(r.epg_channel_id), archive: archive, archiveDays: days })
end function

' A Movie from a get_vod_streams entry, or invalid without a stream_id.
function xt_movieItem(r as dynamic, groupId as string) as dynamic
    if type(r) <> "roAssociativeArray" then return invalid
    id = xt_s(r.stream_id)
    if id = "" then return invalid
    name = xt_first([r.name, r.title])
    if name = "" then name = "Movie " + id
    poster = xt_firstHttp(r.stream_icon)
    if poster = "" then poster = xt_firstHttp(r.cover)
    year = ""
    y = xt_i(r.year)
    if y >= 1900 and y <= 2100 then year = y.ToStr()
    return mdl_movie({ id: id, name: name, poster: poster, groupId: groupId, year: year, rating: xt_ratingText(r.rating, r.rating_5based), added: xt_when(r.added), ext: xt_cleanExt(r.container_extension) })
end function

' A Series from a get_series entry, or invalid without a series_id.
function xt_seriesItem(r as dynamic, groupId as string) as dynamic
    if type(r) <> "roAssociativeArray" then return invalid
    id = xt_s(r.series_id)
    if id = "" then return invalid
    name = xt_first([r.name, r.title])
    if name = "" then name = "Series " + id
    y = xt_i(r.year)
    if y < 1900 or y > 2100 then y = xt_year(xt_first([r["releaseDate"], r.release_date]))
    year = ""
    if y > 0 then year = y.ToStr()
    return mdl_series({ id: id, name: name, poster: xt_firstHttp(r.cover), groupId: groupId, year: year, rating: xt_ratingText(r.rating, r.rating_5based), added: xt_when(r.last_modified) })
end function

function xt_item(kind as string, r as dynamic, groupId as string) as dynamic
    if kind = "live" then return xt_liveItem(r, groupId)
    if kind = "movie" then return xt_movieItem(r, groupId)
    return xt_seriesItem(r, groupId)
end function

' ---- sync --------------------------------------------------------------------------------------

function xt_sync(source as object, progress as object) as object
    cfg = xt_config(source)
    if not cfg.ok then return cfg
    xt_report(progress, "connect", 0, 0)
    acc = xt_fetchAccount(cfg, source.id)
    if not acc.ok then return acc
    if acc.data.expired then return xt_fail("expired", "the account has expired")

    w = cache_beginSync(source.id)
    if not w.ok then return xt_fail("storage", "the cache folder could not be made")
    ' On demand: a sync fetches the three category lists only; a category's items are fetched the
    ' first time it is opened (xt_loadGroup). Counts are -1 while unknown.
    counts = { live: 0, movie: 0, series: 0 }
    moved = {}
    firstError = invalid
    okKinds = 0
    for each kind in ["live", "movie", "series"]
        res = xt_syncLazyKind(cfg, w, source.id, kind, progress)
        if res.ok then
            counts[kind] = res.data.count
            moved[kind] = res.data.moved
            okKinds = okKinds + 1
        else
            code = u_str(res.error.code)
            if xt_isFatal(code) then
                cache_abort(w)
                return res
            end if
            print "Xtream: "; kind; " kept from the last sync ("; code; ")"
            counts[kind] = xt_keepKind(w, source.id, kind)
            moved[kind] = invalid
            if firstError = invalid then firstError = res
        end if
    end for
    if firstError <> invalid and okKinds = 0 then
        cache_abort(w)
        return firstError
    end if
    if not cache_commit(w, counts, { lazy: true }) then return xt_fail("storage", "the catalog could not be saved")
    return { ok: true, data: { counts: counts, lazy: true, moved: moved } }
end function

' One kind's categories into the staging folder as lazy groups (count -1, lazy true; groups the
' last sync already fetched keep their items) -> { ok, data: { count, moved } } where moved maps
' old group indexes (strings) to new ones. A panel without categories gets its whole list now.
function xt_syncLazyKind(cfg as object, w as object, sourceId as string, kind as string, progress as object) as object
    actions = xt_actions(kind)
    xt_report(progress, kind, 0, 0)
    catsRes = xt_get(cfg, actions.categories, {}, [], 30000)
    if not catsRes.ok then
        if xt_isFatal(catsRes.error.code) then return catsRes
        if xt_hasPrevious(sourceId, kind) then return catsRes
        whole = xt_syncWhole(cfg, w, kind, [], progress)
        if whole.ok then whole.data.moved = {}
        return whole
    end if
    cats = xt_categories(catsRes.data)
    if cats.Count() = 0 then
        whole = xt_syncWhole(cfg, w, kind, cats, progress)
        if whole.ok then whole.data.moved = {}
        return whole
    end if
    groups = []
    for each cat in cats
        g = mdl_group(cat.id, cat.name, -1, kind)
        g.lazy = true
        groups.Push(g)
    end for
    moved = cache_keepLazy(w, kind, groups)
    cache_putGroups(w, kind, groups)
    xt_report(progress, kind, 1, 1)
    count = -1
    if moved.Count() = groups.Count() then
        count = 0
        for each g in groups
            count = count + u_num(g.count)
        end for
    end if
    return { ok: true, data: { count: count, moved: moved } }
end function

' Fetches the items of one lazy group and writes them into the committed catalog ->
' { ok, data: [item], written: [groupIndex] }. A panel that ignores category_id sends every
' entry: they are sorted into all of the kind's groups at once (written lists them all).
function xt_loadGroup(source as object, kind as string, groupIndex as integer) as object
    cfg = xt_config(source)
    if not cfg.ok then return cfg
    groups = cache_groups(source.id, kind)
    if groups = invalid or groupIndex < 0 or groupIndex >= groups.Count() then return xt_fail("notFound", "no such group")
    catId = u_text(u_aa(groups[groupIndex]).id)
    res = xt_get(cfg, xt_actions(kind).list, { category_id: catId }, ["category_id"], 120000)
    if not res.ok then return res
    rows = xt_list(res.data)
    res = invalid
    if xt_ignoresCategory(rows, catId) then return xt_spreadWhole(source.id, kind, groups, groupIndex, rows)
    items = xt_groupItems(kind, rows, catId)
    rows = invalid
    if not cache_writeLazyItems(source.id, kind, groupIndex, items) then return xt_fail("storage", "the category could not be saved")
    return { ok: true, data: items, written: [groupIndex] }
end function

' The items of one category's answer (entries without a category count as its own), without
' duplicate ids.
function xt_groupItems(kind as string, rows as object, catId as string) as object
    items = []
    seen = {}
    for each r in rows
        if type(r) = "roAssociativeArray" then
            if not xt_hasCategory(r) or xt_inCategory(r, catId) then
                item = xt_item(kind, r, catId)
                if item <> invalid and not seen.DoesExist(item.id) then
                    seen[item.id] = true
                    items.Push(item)
                end if
            end if
        end if
    end for
    return items
end function

' Sorts a whole-list answer into every group of the kind and writes them all. Entries of
' categories the panel didn't list go to an "Uncategorized" group added at the end, as in a
' whole-list sync.
function xt_spreadWhole(sourceId as string, kind as string, groups as object, groupIndex as integer, rows as object) as object
    slot = {}
    buckets = []
    for i = 0 to groups.Count() - 1
        slot[u_text(u_aa(groups[i]).id)] = i
        buckets.Push([])
    end for
    seen = {}
    for each r in rows
        if type(r) = "roAssociativeArray" then
            catId = xt_itemCategory(r)
            gi = slot.Lookup(catId)
            if gi = invalid then
                gi = slot.Lookup("0")
                if gi = invalid then
                    g = mdl_group("0", "Uncategorized", -1, kind)
                    g.lazy = true
                    g.index = groups.Count()
                    groups.Push(g)
                    gi = g.index
                    slot["0"] = gi
                    buckets.Push([])
                    u_writeJson(cache_dir(sourceId) + "/" + kind + "-groups.json", groups)
                end if
            end if
            item = xt_item(kind, r, u_text(groups[gi].id))
            if item <> invalid and not seen.DoesExist(item.id) then
                seen[item.id] = true
                buckets[gi].Push(item)
            end if
        end if
    end for
    written = []
    for i = 0 to buckets.Count() - 1
        if cache_writeLazyItems(sourceId, kind, i, buckets[i]) then written.Push(i)
    end for
    return { ok: true, data: buckets[groupIndex], written: written }
end function

function xt_actions(kind as string) as object
    if kind = "live" then return { categories: "get_live_categories", list: "get_live_streams" }
    if kind = "movie" then return { categories: "get_vod_categories", list: "get_vod_streams" }
    return { categories: "get_series_categories", list: "get_series" }
end function

' true when an answer for one category is mostly entries of other categories: the panel ignored
' category_id.
function xt_ignoresCategory(rows as object, categoryId as string) as boolean
    matching = 0
    foreign = 0
    for each r in rows
        if type(r) = "roAssociativeArray" and xt_hasCategory(r) then
            if xt_inCategory(r, categoryId) then
                matching = matching + 1
            else
                foreign = foreign + 1
            end if
        end if
    end for
    return foreign > matching
end function

' The whole list of a kind in one request, sorted into `cats` (entries of unknown categories
' under "Uncategorized", last).
function xt_syncWhole(cfg as object, w as object, kind as string, cats as object, progress as object) as object
    res = xt_get(cfg, xt_actions(kind).list, {}, [], 300000)
    if not res.ok then return res
    return xt_writeWhole(w, kind, cats, xt_list(res.data), progress)
end function

function xt_writeWhole(w as object, kind as string, cats as object, rows as object, progress as object) as object
    buckets = []
    slot = {}
    for each c in cats
        slot[c.id] = buckets.Count()
        buckets.Push({ id: c.id, name: c.name, items: [] })
    end for
    seen = {}
    n = rows.Count()
    for j = 0 to n - 1
        r = rows[j]
        if type(r) = "roAssociativeArray" then
            catId = xt_itemCategory(r)
            if not slot.DoesExist(catId) then catId = "0"
            if not slot.DoesExist(catId) then
                slot[catId] = buckets.Count()
                buckets.Push({ id: catId, name: "Uncategorized", items: [] })
            end if
            item = xt_item(kind, r, catId)
            if item <> invalid and not seen.DoesExist(item.id) then
                seen[item.id] = true
                buckets[slot[catId]].items.Push(item)
            end if
        end if
        if j mod 500 = 499 then xt_report(progress, kind, j + 1, n)
    end for
    groups = []
    total = 0
    for each b in buckets
        if b.items.Count() > 0 then
            groups.Push(mdl_group(b.id, b.name, b.items.Count(), kind))
            cache_putItems(w, kind, groups.Count() - 1, b.items)
            total = total + b.items.Count()
        end if
    end for
    cache_putGroups(w, kind, groups)
    xt_report(progress, kind, n, n)
    return { ok: true, data: { count: total } }
end function

function xt_hasPrevious(sourceId as string, kind as string) as boolean
    groups = cache_groups(sourceId, kind)
    return groups <> invalid and groups.Count() > 0
end function

' Copies the last sync's groups and items of a kind into the staging folder (a kind the panel
' didn't answer this time keeps its rows). Returns the items kept.
function xt_keepKind(w as object, sourceId as string, kind as string) as integer
    count = cache_keepKind(w, kind)
    ' A failed refresh with no downloaded rows says nothing about availability.
    ' Keep the tab reachable so it can retry the category request.
    if count = 0 then return -1
    return count
end function

' ---- account and server clock ------------------------------------------------------------------

' player_api.php without an action -> { ok, data: { info, expired } } after the auth check, and
' remembers the server clock offset and output formats in xt-meta.json.
function xt_fetchAccount(cfg as object, sourceId as string) as object
    res = xt_get(cfg, "", {}, [], 20000)
    if not res.ok then return res
    acc = u_aa(res.data)
    ui = acc.user_info
    if type(ui) <> "roAssociativeArray" then return xt_fail("format", "no Xtream account details")
    if ui.auth <> invalid and not xt_b(ui.auth) then return xt_fail("auth", "the panel refused the user name or password")
    status = LCase(xt_s(ui.status))
    if status = "banned" or status = "disabled" then return xt_fail("auth", "the account is " + status)
    si = u_aa(acc.server_info)
    formats = []
    for each f in xt_strings(ui.allowed_output_formats)
        formats.Push(LCase(f))
    end for
    meta = { offset: xt_serverOffset(si.timestamp_now, si.time_now), formats: formats }
    cache_writeText(sourceId, "xt-meta.json", FormatJson(meta))
    expires = xt_secs(ui.exp_date)
    expired = status = "expired" or (expires > 0 and expires < u_nowSec())
    status = xt_s(ui.status)
    if status = "" then status = "Active"
    maxCons = xt_i(ui.max_connections)
    if maxCons < 0 then maxCons = 0
    activeCons = xt_i(ui.active_cons)
    if activeCons < 0 then activeCons = 0
    info = { status: status, expires: expires, maxConnections: maxCons, activeConnections: activeCons }
    return { ok: true, data: { info: info, expired: expired } }
end function

' Server local time minus UTC in seconds, rounded to 15 minutes, from server_info.timestamp_now
' and time_now; 0 when either is missing or the result is past 14 hours.
function xt_serverOffset(timestampNow as dynamic, timeNow as dynamic) as integer
    ts = xt_secs(timestampNow)
    wall = xt_parseDate(timeNow)
    if ts <= 0 or wall <= 0 then return 0
    diff = wall - ts
    if Abs(diff) > 15 * 3600 then return 0
    quarters = Int(Abs(diff) / 900 + 0.5)
    if diff < 0 then quarters = -quarters
    rounded = quarters * 900
    if Abs(rounded) > 14 * 3600 then return 0
    return rounded
end function

' What the last account call remembered: { offset, formats } (offset 0, formats [] when unknown).
function xt_meta(sourceId as string) as object
    meta = xt_parseJson(cache_readText(sourceId, "xt-meta.json"))
    if type(meta) <> "roAssociativeArray" then meta = {}
    return { offset: u_num(meta.offset), formats: u_arr(meta.formats) }
end function

function xt_account(source as object) as object
    cfg = xt_config(source)
    if not cfg.ok then return cfg
    res = xt_fetchAccount(cfg, source.id)
    if not res.ok then return res
    return { ok: true, data: res.data.info }
end function

' ---- details -----------------------------------------------------------------------------------

function xt_movieInfo(source as object, id as string) as object
    cfg = xt_config(source)
    if not cfg.ok then return cfg
    res = xt_get(cfg, "get_vod_info", { vod_id: id }, ["vod_id"], 30000)
    if not res.ok then return res
    return xt_buildMovieInfo(res.data)
end function

' MovieInfo from a get_vod_info answer ({ info, movie_data }; either may be [] or missing).
function xt_buildMovieInfo(data as dynamic) as object
    raw = u_aa(data)
    info = u_aa(raw.info)
    md = u_aa(raw.movie_data)
    if info.Count() = 0 and md.Count() = 0 then return xt_fail("notFound", "the panel no longer offers this movie")
    duration = xt_i(info.duration_secs)
    if duration <= 0 then duration = xt_duration(info.duration)
    year = xt_year(xt_first([info.releasedate, info["releaseDate"], info.release_date]))
    out = {
        plot: xt_first([info.plot, info.description]),
        cast: xt_nameList(xt_first([info.actors, info.cast]), 30),
        director: xt_s(info.director),
        genre: xt_genres(xt_s(info.genre)),
        backdrop: xt_firstHttp(info.backdrop_path),
        duration: duration,
        rating: xt_ratingText(info.rating, invalid),
        year: "",
        name: xt_first([md.name, info.name]),
        poster: xt_firstHttp(info.cover_big),
        ext: xt_cleanExt(md.container_extension)
    }
    if out.poster = "" then out.poster = xt_firstHttp(info.movie_image)
    if year > 0 then out.year = year.ToStr()
    return { ok: true, data: out }
end function

function xt_seriesInfo(source as object, id as string) as object
    cfg = xt_config(source)
    if not cfg.ok then return cfg
    res = xt_get(cfg, "get_series_info", { series_id: id }, ["series_id"], 30000)
    if not res.ok then return res
    return xt_buildSeriesInfo(res.data)
end function

' SeriesInfo from a get_series_info answer. `episodes` is { "1": [...] }, [[...], [...]], a flat
' list or nothing; an episode without an id is dropped, duplicates keep the first.
function xt_buildSeriesInfo(data as dynamic) as object
    raw = u_aa(data)
    info = u_aa(raw.info)
    seasonsByNum = {}
    order = []
    seen = {}
    for each part in xt_seasonParts(raw.episodes)
        idx = 0
        for each ep in part.episodes
            if type(ep) = "roAssociativeArray" then
                epId = xt_s(ep.id)
                if epId <> "" and not seen.DoesExist(epId) then
                    seen[epId] = true
                    ' The panel's season key, else the episode's own season, else 1.
                    seasonNum = part.key
                    if seasonNum < 0 then
                        seasonNum = 1
                        if xt_s(ep.season) <> "" then seasonNum = xt_i(ep.season)
                    end if
                    if seasonNum < 0 then seasonNum = 0
                    num = idx + 1
                    if xt_s(ep.episode_num) <> "" then num = xt_i(ep.episode_num)
                    epInfo = u_aa(ep.info)
                    duration = xt_i(epInfo.duration_secs)
                    if duration <= 0 then duration = xt_duration(epInfo.duration)
                    title = xt_s(ep.title)
                    if title = "" then title = "Episode " + num.ToStr()
                    episode = mdl_episode({ id: epId, num: num, title: title, plot: xt_s(epInfo.plot), still: xt_firstHttp(epInfo.movie_image), duration: duration, ext: xt_cleanExt(ep.container_extension) })
                    key = seasonNum.ToStr()
                    if not seasonsByNum.DoesExist(key) then
                        seasonsByNum[key] = { num: seasonNum, name: "Season " + key, episodes: [] }
                        order.Push(seasonNum)
                    end if
                    seasonsByNum[key].episodes.Push(episode)
                end if
                idx = idx + 1
            end if
        end for
    end for
    for each s in xt_list(raw.seasons)
        if type(s) = "roAssociativeArray" then
            key = xt_i(s.season_number).ToStr()
            name = xt_s(s.name)
            if seasonsByNum.DoesExist(key) and name <> "" then seasonsByNum[key].name = name
        end if
    end for
    if info.Count() = 0 and order.Count() = 0 then return xt_fail("notFound", "the panel no longer offers this series")
    seasons = []
    for each num in xt_sortedInts(order)
        season = seasonsByNum[num.ToStr()]
        season.episodes.SortBy("num")
        seasons.Push(season)
    end for
    rating = xt_ratingText(info.rating, info.rating_5based)
    year = xt_year(xt_first([info["releaseDate"], info.release_date]))
    out = {
        plot: xt_s(info.plot),
        cast: xt_nameList(xt_s(info.cast), 30),
        genre: xt_genres(xt_s(info.genre)),
        backdrop: xt_firstHttp(info.backdrop_path),
        year: "",
        rating: rating,
        seasons: seasons,
        name: xt_s(info.name),
        poster: xt_firstHttp(info.cover)
    }
    if year > 0 then out.year = year.ToStr()
    return { ok: true, data: out }
end function

' The episode lists of a get_series_info answer as [{ key (season number, -1 when the panel
' didn't key them), episodes }].
function xt_seasonParts(v as dynamic) as object
    out = []
    if type(v) = "roAssociativeArray" then
        for each k in v
            key = -1
            if xt_isDigits(k.Trim()) then key = Val(k.Trim(), 10)
            out.Push({ key: key, episodes: xt_list(v[k]) })
        end for
    else if type(v) = "roArray" then
        for each x in v
            if type(x) = "roAssociativeArray" and (x.id <> invalid or x.episode_num <> invalid) then
                out.Push({ key: -1, episodes: [x] })
            else
                out.Push({ key: -1, episodes: xt_list(x) })
            end if
        end for
    end if
    return out
end function

' Integers ascending (small lists: season numbers).
function xt_sortedInts(values as object) as object
    out = []
    for each v in values
        i = out.Count()
        out.Push(v)
        while i > 0 and out[i - 1] > v
            out[i] = out[i - 1]
            i = i - 1
        end while
        out[i] = v
    end for
    return out
end function

' ---- playback ----------------------------------------------------------------------------------

function xt_streamUrl(source as object, args as object) as object
    cfg = xt_config(source)
    if not cfg.ok then return cfg
    a = u_aa(args)
    kind = u_str(a.kind)
    item = u_aa(a.item)
    id = u_text(item.id)
    if id = "" then return xt_fail("notFound", "no stream id")
    headers = {}
    ua = u_str(source.userAgent).Trim()
    if ua <> "" then headers["userAgent"] = ua
    if kind = "live" then
        meta = xt_meta(source.id)
        ext = xt_liveExtension(meta.formats)
        start = u_num(a.start)
        if start > 0 then
            check = xt_catchupCheck(item, start, u_num(a.duration), u_nowSec())
            if not check.ok then return check
            url = xt_timeshiftUrl(cfg, check.minutes, xt_catchupStamp(start, meta.offset), id, ext)
        else
            url = xt_streamPath(cfg, "live", id, ext)
        end if
    else if kind = "movie" or kind = "episode" then
        ext = xt_cleanExt(item.ext)
        if ext = "" then ext = "mp4"
        path = "movie"
        if kind = "episode" then path = "series"
        url = xt_streamPath(cfg, path, id, ext)
    else
        return xt_fail("unsupported", "unknown stream kind")
    end if
    return { ok: true, data: { url: url, format: u_streamFormat(url), headers: headers } }
end function

' Whether a catch-up can be asked for: the channel archives, the programme has started, it lies
' inside the archive window and has a length. -> { ok, minutes } or an error.
function xt_catchupCheck(channel as object, start as integer, duration as integer, nowSec as integer) as object
    days = u_num(channel.archiveDays)
    if not u_bool(channel.archive) or days <= 0 then return xt_fail("unsupported", "this channel has no catch-up")
    if days > 366 then days = 366
    if start > nowSec + 60 then return xt_fail("notFound", "that programme has not aired yet")
    if start < nowSec - days * 86400 then return xt_fail("notFound", "that programme is older than the catch-up window")
    if duration <= 0 then return xt_fail("format", "catch-up needs the programme length")
    minutes = Int(duration / 60 + 0.5)
    if minutes < 1 then minutes = 1
    if minutes > 10080 then minutes = 10080
    return { ok: true, minutes: minutes }
end function

' ---- guide -------------------------------------------------------------------------------------

function xt_shortEpg(source as object, channel as object) as object
    return xt_listings(source, channel, "get_short_epg", 4)
end function

function xt_dataTable(source as object, channel as object) as object
    return xt_listings(source, channel, "get_simple_data_table", 5000)
end function

' What the guide caches for a channel (the Catalog worker's shortEpg op): the full listing from
' get_simple_data_table, kept to the guide window (now - 1 day .. now + 3 days), else the short
' EPG when the table is empty or the panel can't answer it (an HTML page, an unknown action).
' Account and connection errors are returned as they are: the short EPG would fail the same way.
function xt_guideListing(source as object, channel as object) as object
    res = xt_dataTable(source, channel)
    if not res.ok then
        code = u_str(u_aa(res.error).code)
        if code = "auth" or code = "expired" or code = "limit" or code = "network" then return res
        return xt_shortEpg(source, channel)
    end if
    rows = xt_window(res.data, u_nowSec())
    if rows.Count() = 0 then return xt_shortEpg(source, channel)
    return { ok: true, data: rows }
end function

' Programmes that overlap now - 1 day .. now + 3 days (the guide's window).
function xt_window(programmes as object, nowSec as integer) as object
    out = []
    lo = nowSec - 86400
    hi = nowSec + 3 * 86400
    for each p in programmes
        if p.stop > lo and p.start < hi then out.Push(p)
    end for
    return out
end function

function xt_listings(source as object, channel as object, action as string, limit as integer) as object
    cfg = xt_config(source)
    if not cfg.ok then return cfg
    id = u_text(channel.id)
    if id = "" then return { ok: true, data: [] }
    extra = { stream_id: id }
    keys = ["stream_id"]
    if action = "get_short_epg" then
        extra.limit = limit.ToStr()
        keys.Push("limit")
    end if
    res = xt_get(cfg, action, extra, keys, 30000)
    if not res.ok then return res
    return { ok: true, data: xt_mapEpg(u_aa(res.data).epg_listings, xt_meta(source.id).offset, limit) }
end function

' Programmes from epg_listings: Unix times (start_timestamp / stop_timestamp, else the server's
' local start / end text moved by offsetSec), base64 titles and descriptions decoded, empty or
' backwards slots and untitled ones dropped, sorted, one per start, at most `limit`.
function xt_mapEpg(listings as dynamic, offsetSec as integer, limit as integer) as object
    out = []
    starts = {}
    for each l in xt_list(listings)
        if type(l) = "roAssociativeArray" then
            start = xt_epgTime(l.start_timestamp, l.start, offsetSec)
            stopAt = xt_epgTime(l.stop_timestamp, invalid, offsetSec)
            if stopAt <= 0 then stopAt = xt_epgTime(l.end_timestamp, l["end"], offsetSec)
            title = xt_b64Text(l.title)
            key = start.ToStr()
            if start > 0 and stopAt > start and title <> "" and not starts.DoesExist(key) then
                starts[key] = true
                out.Push({ start: start, stop: stopAt, title: title, desc: xt_b64Text(l.description) })
            end if
        end if
    end for
    out.SortBy("start")
    while out.Count() > limit
        out.Pop()
    end while
    return out
end function

function xt_epgTime(stamp as dynamic, localText as dynamic, offsetSec as integer) as integer
    t = xt_secs(stamp)
    if t > 0 then return t
    wall = xt_parseDate(localText)
    if wall <= 0 then return 0
    return wall - offsetSec
end function
