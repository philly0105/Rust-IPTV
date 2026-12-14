' Util.brs (prefix u_): small pure helpers every other file uses. Value coercion, strings, URL
' encoding, stream formats, zapping, time and duration text, JSON files and ids. Nothing here
' touches SceneGraph nodes, so tests/util.test.brs runs it in the interpreter.

' ---- value coercion --------------------------------------------------------------------------

' A value as a string: "" for invalid or anything that isn't a string.
function u_str(v as dynamic) as string
    if v = invalid then return ""
    t = type(v)
    if t = "roString" or t = "String" then return v
    return ""
end function

' A string, number or boolean as text: providers send ids and numbers either way ("12" or 12).
' Whole floats lose their ".0". "" for invalid, arrays and objects.
function u_text(v as dynamic) as string
    if v = invalid then return ""
    t = type(v)
    if t = "roString" or t = "String" then return v
    if t = "roInt" or t = "Integer" or t = "roInteger" or t = "LongInteger" or t = "roLongInteger" then return v.ToStr()
    if t = "roFloat" or t = "Float" or t = "roDouble" or t = "Double" then
        if v = Int(v) then return Int(v).ToStr()
        return Str(v).Trim()
    end if
    if t = "roBoolean" or t = "Boolean" then
        if v then return "true"
        return "false"
    end if
    return ""
end function

' A value as an integer: numbers truncate, numeric strings ("12", " 7.9 ") parse, anything else is 0.
function u_num(v as dynamic) as integer
    if v = invalid then return 0
    t = type(v)
    if t = "roInt" or t = "Integer" or t = "roInteger" then return v
    if t = "LongInteger" or t = "roLongInteger" then return v
    if t = "roFloat" or t = "Float" or t = "roDouble" or t = "Double" then return Int(v)
    if t = "roString" or t = "String" then
        s = v.Trim()
        if s = "" then return 0
        ' Val(s) without a radix gives a single-precision Float on a Roku, so 10-digit Unix times
        ' lose up to a minute; whole numbers parse exactly with radix 10.
        if u_isWholeNumber(s) then return Val(s, 10)
        return Int(Val(s))
    end if
    if t = "roBoolean" or t = "Boolean" then
        if v then return 1
    end if
    return 0
end function

' A value as a float: numbers as they are, numeric strings parse, anything else is 0.
function u_float(v as dynamic) as float
    if v = invalid then return 0
    t = type(v)
    if t = "roInt" or t = "Integer" or t = "roInteger" or t = "LongInteger" or t = "roLongInteger" then return v
    if t = "roFloat" or t = "Float" or t = "roDouble" or t = "Double" then return v
    if t = "roString" or t = "String" then return Val(v.Trim())
    return 0
end function

' true for true, non-zero numbers and the strings "1", "true", "yes", "on" (any case).
function u_bool(v as dynamic) as boolean
    if v = invalid then return false
    t = type(v)
    if t = "roBoolean" or t = "Boolean" then return v
    if t = "roString" or t = "String" then
        s = LCase(v.Trim())
        return s = "1" or s = "true" or s = "yes" or s = "on"
    end if
    return u_num(v) <> 0
end function

' Type checks.
function u_isArray(v as dynamic) as boolean
    return type(v) = "roArray"
end function

function u_isAA(v as dynamic) as boolean
    return type(v) = "roAssociativeArray"
end function

' "123" or "-45": an optional minus and digits only (at most 10, and within an Integer).
function u_isWholeNumber(s as string) as boolean
    digits = s
    if Left(s, 1) = "-" then digits = Mid(s, 2)
    n = Len(digits)
    if n = 0 or n > 10 then return false
    for i = 1 to n
        c = Asc(Mid(digits, i, 1))
        if c < 48 or c > 57 then return false
    end for
    if n = 10 and digits > "2147483647" then return false
    return true
end function

function u_isString(v as dynamic) as boolean
    t = type(v)
    return t = "roString" or t = "String"
end function

' An array, or [] for anything else.
function u_arr(v as dynamic) as object
    if type(v) = "roArray" then return v
    return []
end function

' An associative array, or {} for anything else.
function u_aa(v as dynamic) as object
    if type(v) = "roAssociativeArray" then return v
    return {}
end function

' A shallow copy of an associative array (invalid gives {}).
function u_copy(aa as dynamic) as object
    out = {}
    if type(aa) <> "roAssociativeArray" then return out
    for each k in aa
        out[k] = aa[k]
    end for
    return out
end function

' `base` with every key of `extra` written over it (a new object; neither argument changes).
function u_merge(base as dynamic, extra as dynamic) as object
    out = u_copy(base)
    if type(extra) = "roAssociativeArray" then
        for each k in extra
            out[k] = extra[k]
        end for
    end if
    return out
end function

function u_clamp(v as dynamic, lo as dynamic, hi as dynamic) as dynamic
    if v < lo then return lo
    if v > hi then return hi
    return v
end function

' ---- strings ---------------------------------------------------------------------------------

function u_startsWith(s as string, prefix as string) as boolean
    return Left(s, Len(prefix)) = prefix
end function

function u_endsWith(s as string, suffix as string) as boolean
    if Len(suffix) > Len(s) then return false
    return Right(s, Len(suffix)) = suffix
end function

' The strings of an array joined with `sep` (non-strings are skipped).
function u_join(items as dynamic, sep as string) as string
    out = ""
    first = true
    for each item in u_arr(items)
        s = u_text(item)
        if first then
            out = s
            first = false
        else
            out = out + sep + s
        end if
    end for
    return out
end function

' At most `maxLen` characters, with "..." replacing the cut part.
function u_truncate(s as string, maxLen as integer) as string
    if Len(s) <= maxLen then return s
    if maxLen <= 3 then return Left(s, maxLen)
    return Left(s, maxLen - 3) + "..."
end function

' "07" for 7.
' A provider label without the decorations a Roku font can't draw (superscript tags such as
' "⁴ᴷ ³⁸⁴⁰ᴾ", emoji, symbols, box drawing), spaces collapsed and dangling separators trimmed. The
' text itself is kept when nothing else would remain.
function u_cleanLabel(text as string) as string
    n = Len(text)
    out = ""
    changed = false
    for i = 1 to n
        ch = Mid(text, i, 1)
        c = Asc(ch)
        drop = false
        if c = &h00AA or c = &h00B2 or c = &h00B3 or c = &h00B9 or c = &h00BA then drop = true
        if c >= &h02B0 and c <= &h02FF then drop = true
        if c >= &h1D00 and c <= &h1DBF then drop = true
        if c >= &h200B and c <= &h200F then drop = true
        if c >= &h2070 and c <= &h209F then drop = true
        if c >= &h2190 and c <= &h21FF then drop = true
        if c >= &h2500 and c <= &h27BF then drop = true
        if c >= &h2B00 and c <= &h2BFF then drop = true
        if c >= &h2C60 and c <= &h2C7F then drop = true
        if c >= &hE000 and c <= &hF8FF then drop = true
        if c >= &hFE00 and c <= &hFE0F then drop = true
        if c >= &h1F000 then drop = true
        if drop then
            changed = true
        else
            out = out + ch
        end if
    end for
    if not changed then return text
    while Instr(1, out, "  ") > 0
        out = out.Replace("  ", " ")
    end while
    out = out.Trim()
    for each tail in ["|", "-", ":", "()", "[]"]
        while Len(out) > Len(tail) and Right(out, Len(tail)) = tail
            out = Left(out, Len(out) - Len(tail)).Trim()
        end while
    end for
    if out = "" then return text.Trim()
    return out
end function

function u_pad2(n as integer) as string
    if n < 10 and n >= 0 then return "0" + n.ToStr()
    return n.ToStr()
end function

' Up to two letters for a logo placeholder: "BBC One" -> "BO", "espn" -> "ES", "" -> "?".
function u_initials(name as string) as string
    words = []
    for each w in name.Trim().Split(" ")
        if w <> "" then words.Push(w)
    end for
    if words.Count() = 0 then return "?"
    if words.Count() = 1 then return UCase(Left(words[0], 2))
    return UCase(Left(words[0], 1) + Left(words[1], 1))
end function

' A file-name-safe form of an id: A-Z a-z 0-9 - _ stay, every other byte becomes "~XX".
function u_safeName(id as string) as string
    if id = "" then return "_"
    bytes = CreateObject("roByteArray")
    bytes.FromAsciiString(id)
    out = ""
    for each b in bytes
        if (b >= 48 and b <= 57) or (b >= 65 and b <= 90) or (b >= 97 and b <= 122) or b = 45 or b = 95 then
            out = out + Chr(b)
        else
            out = out + "~" + u_hexByte(b)
        end if
    end for
    return out
end function

' The UTF-8 size of a string in bytes.
function u_byteLen(s as string) as integer
    if s = "" then return 0
    bytes = CreateObject("roByteArray")
    bytes.FromAsciiString(s)
    return bytes.Count()
end function

' ---- URLs ------------------------------------------------------------------------------------

' A query-string value: UTF-8, every byte but A-Z a-z 0-9 - _ . ~ as %XX.
function u_encode(value as string) as string
    if value = "" then return ""
    bytes = CreateObject("roByteArray")
    bytes.FromAsciiString(value)
    out = ""
    for each b in bytes
        if (b >= 48 and b <= 57) or (b >= 65 and b <= 90) or (b >= 97 and b <= 122) or b = 45 or b = 46 or b = 95 or b = 126 then
            out = out + Chr(b)
        else
            out = out + "%" + u_hexByte(b)
        end if
    end for
    return out
end function

' The reverse of u_encode, for form posts too: "+" is a space and %XX a byte (UTF-8). A bad
' escape stays as typed.
function u_decode(value as string) as string
    if value = "" then return ""
    bytes = CreateObject("roByteArray")
    i = 1
    n = Len(value)
    while i <= n
        c = Mid(value, i, 1)
        if c = "+" then
            bytes.Push(32)
            i = i + 1
        else if c = "%" and i + 2 <= n and u_hexValue(Mid(value, i + 1, 2)) >= 0 then
            bytes.Push(u_hexValue(Mid(value, i + 1, 2)))
            i = i + 3
        else
            one = CreateObject("roByteArray")
            one.FromAsciiString(c)
            for each b in one
                bytes.Push(b)
            end for
            i = i + 1
        end if
    end while
    return bytes.ToAsciiString()
end function

function u_hexByte(b as integer) as string
    digits = "0123456789ABCDEF"
    return Mid(digits, (b \ 16) + 1, 1) + Mid(digits, (b mod 16) + 1, 1)
end function

' The value of two hex digits, or -1.
function u_hexValue(two as string) as integer
    if Len(two) <> 2 then return -1
    digits = "0123456789ABCDEF"
    hi = Instr(1, digits, UCase(Left(two, 1))) - 1
    lo = Instr(1, digits, UCase(Right(two, 1))) - 1
    if hi < 0 or lo < 0 then return -1
    return hi * 16 + lo
end function

' The lowercased extension of a URL's path ("m3u8"), or "".
function u_extension(url as string) as string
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

' The Video node's streamFormat for a URL (design.md, Playback): "hls" for .m3u8 or no telling
' extension (most extensionless live URLs are HLS), "dash", "mp4", "mkv", "mp3", "ts" for MPEG-TS
' (tried once; Roku often can't play it), or "" for containers Roku never plays (flv, avi).
function u_streamFormat(url as string) as string
    ext = u_extension(url)
    if ext = "m3u8" or ext = "m3u" then return "hls"
    if ext = "mpd" then return "dash"
    if ext = "mp4" or ext = "m4v" or ext = "mov" then return "mp4"
    if ext = "mkv" or ext = "webm" then return "mkv"
    if ext = "mp3" then return "mp3"
    if ext = "ts" or ext = "mts" or ext = "m2ts" then return "ts"
    if ext = "flv" or ext = "avi" or ext = "wmv" then return ""
    return "hls"
end function

' The request headers of a channel: the source's, with the channel's own on top (`mergeHeaders`
' in the desktop app). Keys userAgent, referrer, origin. invalid when there are none.
function u_mergeHeaders(sourceHeaders as dynamic, channelHeaders as dynamic) as dynamic
    out = {}
    for each h in [sourceHeaders, channelHeaders]
        if type(h) = "roAssociativeArray" then
            for each k in ["userAgent", "referrer", "origin"]
                v = u_str(h.Lookup(k))
                if v <> "" then out[k] = v
            end for
        end if
    end for
    if out.Count() = 0 then return invalid
    return out
end function

' A server typed on the remote ("192.168.1.20:8080", "http://host.tv:80/", "https://x.tv/path")
' as { scheme, host, port }, or invalid when it isn't a web address. A missing scheme means http.
' User info ("user:pass@host") is refused: credentials have their own fields.
function u_parseOrigin(input as string) as object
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

    port = u_defaultPort(scheme)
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

function u_defaultPort(scheme as string) as integer
    if scheme = "https" then return 443
    return 80
end function

' "https://tv.example:8443", with the port left out when it is the scheme's default.
function u_originString(origin as object) as string
    out = origin.scheme + "://" + origin.host
    if origin.port <> u_defaultPort(origin.scheme) then out = out + ":" + origin.port.ToStr()
    return out
end function

' ---- lists -----------------------------------------------------------------------------------

' The index a zap of `stepBy` lands on, wrapping at both ends like a TV (`zapIndex` in
' src/features/tv/focus.ts).
function u_zapIndex(current as integer, stepBy as integer, count as integer) as integer
    if count <= 0 then return 0
    return (((current + stepBy) mod count) + count) mod count
end function

' The index one page away for rev/fwd in a list, clamped to the ends (no wrap).
function u_pageIndex(current as integer, pages as integer, pageSize as integer, count as integer) as integer
    if count <= 0 then return 0
    return u_clamp(current + pages * pageSize, 0, count - 1)
end function

' ---- time ------------------------------------------------------------------------------------

' Now, in Unix seconds (UTC).
function u_nowSec() as integer
    dt = CreateObject("roDateTime")
    return dt.AsSeconds()
end function

' A Unix time as a local wall clock: "9:05 PM", or "21:05" with use24h.
function u_clockText(sec as integer, use24h as boolean) as string
    dt = CreateObject("roDateTime")
    dt.FromSeconds(sec)
    dt.ToLocalTime()
    h = dt.GetHours()
    mins = u_pad2(dt.GetMinutes())
    if use24h then return u_pad2(h) + ":" + mins
    suffix = " AM"
    if h >= 12 then suffix = " PM"
    h12 = h mod 12
    if h12 = 0 then h12 = 12
    return h12.ToStr() + ":" + mins + suffix
end function

' The local calendar day of a Unix time as a number (days since 1970 in local time), so two
' times can be compared by day.
function u_localDay(sec as integer) as integer
    dt = CreateObject("roDateTime")
    dt.FromSeconds(sec)
    dt.ToLocalTime()
    return dt.AsSeconds() \ 86400
end function

' "Today", "Tomorrow", "Yesterday", or "Mon 14 Dec" for the day of `sec` seen from `nowSec`.
function u_dayText(sec as integer, nowSec as integer) as string
    diff = u_localDay(sec) - u_localDay(nowSec)
    if diff = 0 then return "Today"
    if diff = 1 then return "Tomorrow"
    if diff = -1 then return "Yesterday"
    dt = CreateObject("roDateTime")
    dt.FromSeconds(sec)
    dt.ToLocalTime()
    months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
    return Left(dt.GetWeekday(), 3) + " " + dt.GetDayOfMonth().ToStr() + " " + months[dt.GetMonth() - 1]
end function

' A duration in seconds as "1h 32m", "45m" or "30s" ("" for 0 or less).
function u_durationText(sec as integer) as string
    if sec <= 0 then return ""
    if sec < 60 then return sec.ToStr() + "s"
    mins = sec \ 60
    if mins < 60 then return mins.ToStr() + "m"
    h = mins \ 60
    rest = mins mod 60
    if rest = 0 then return h.ToStr() + "h"
    return h.ToStr() + "h " + rest.ToStr() + "m"
end function

' A position as a clock: "1:02:03" or "2:03".
function u_positionText(sec as integer) as string
    if sec < 0 then sec = 0
    h = sec \ 3600
    mins = (sec mod 3600) \ 60
    s = sec mod 60
    if h > 0 then return h.ToStr() + ":" + u_pad2(mins) + ":" + u_pad2(s)
    return mins.ToStr() + ":" + u_pad2(s)
end function

' How far through something is, 0..1 (0 when the duration is unknown).
function u_fraction(position as dynamic, total as dynamic) as float
    p = u_float(position)
    d = u_float(total)
    if d <= 0 then return 0
    f = p / d
    if f < 0 then return 0
    if f > 1 then return 1
    return f
end function

' ---- files and ids ---------------------------------------------------------------------------

' A file's parsed JSON, or invalid when it is missing or doesn't parse.
function u_readJson(path as string) as dynamic
    text = u_readText(path)
    if text = "" then return invalid
    return ParseJson(text)
end function

' A file's text, or "" when it is missing. A Roku's ReadAsciiFile returns "" for a missing file;
' the test interpreter's throws, so there it checks first.
function u_readText(path as string) as string
    if u_fs() = invalid and not u_fileExists(path) then return ""
    return ReadAsciiFile(path)
end function

' The device's roFileSystem (kept per component), or invalid under the test interpreter, which
' has none (tests/support/assert.brs newTest sets uTest).
function u_fs() as dynamic
    g = GetGlobalAA()
    if g.uTest = true then return invalid
    if g.uFs = invalid then
        g.uFs = CreateObject("roFileSystem")
        if g.uFs = invalid then g.uFs = false
    end if
    if type(g.uFs) = "roFileSystem" then return g.uFs
    return invalid
end function

' true when the file (or directory) exists: roFileSystem.Exists on a device; the interpreter has
' no roFileSystem, so there it lists the parent.
function u_fileExists(path as string) as boolean
    fs = u_fs()
    if fs <> invalid then return fs.Exists(path)
    slash = 0
    for i = Len(path) to 1 step -1
        if Mid(path, i, 1) = "/" then
            slash = i
            exit for
        end if
    end for
    if slash = 0 then return false
    name = Mid(path, slash + 1)
    parent = Left(path, slash - 1)
    if Right(parent, 1) = ":" then parent = parent + "/"
    for each entry in ListDir(parent)
        if entry = name then return true
    end for
    return false
end function

' Writes a value as JSON; true when the file was written.
function u_writeJson(path as string, value as dynamic) as boolean
    return WriteAsciiFile(path, FormatJson(value))
end function

' A fresh id: the prefix, the time in base 36 and four random base-36 characters ("s1lz3k9x2a").
function u_uid(prefix as string) as string
    return prefix + u_base36(u_nowSec()) + u_randomChars(4)
end function

function u_randomChars(n as integer) as string
    alphabet = "0123456789abcdefghijklmnopqrstuvwxyz"
    out = ""
    for i = 1 to n
        out = out + Mid(alphabet, Rnd(36), 1)
    end for
    return out
end function

function u_base36(n as integer) as string
    alphabet = "0123456789abcdefghijklmnopqrstuvwxyz"
    if n <= 0 then return "0"
    out = ""
    while n > 0
        out = Mid(alphabet, (n mod 36) + 1, 1) + out
        n = n \ 36
    end while
    return out
end function

' A worker's answer goes to the request's own reply node when it has one (cat_sendTo gives every
' request one), so only the component that asked gets the payload; else to the worker's shared
' `response` field.
sub u_deliver(top as dynamic, req as object, res as object)
    reply = req.reply
    if type(reply) = "roSGNode" then
        reply.response = res
    else if top <> invalid then
        top.response = res
    end if
end sub
