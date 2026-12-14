' Xmltv.brs (prefix xmltv_, owner: epg): chunked XMLTV parser (design.md, Guide), a port of the
' parts of crates/iptv-core/src/epg/xmltv.rs a Roku needs. Needs Util.brs and Model.brs.
'
' It keeps only the channels the caller asks for and programmes inside a time window, so a guide
' of a whole provider never sits in memory. Gzipped XMLTV is not supported: error code "gzip".
'
'   p = xmltv_newParser(channelIds, fromSec, toSec)
'       channelIds: { xmltvChannelId: true } of the channels to keep (keys match case-insensitively)
'       fromSec/toSec: keep programmes with stop > fromSec and start < toSec
'       Optional before the first feed: p.nameKeys = { xmltv_nameKey(name): true } also keeps an
'       XMLTV channel whose first display-name has one of those keys (p.byName then maps its id
'       to the key), for channels whose provider sent no usable tvg-id.
'   xmltv_feed(p, chunk)    the next piece of the file; any split point works, even mid-tag
'   xmltv_take(p) -> { channelId: [Programme] } kept since the last take (for writing in batches;
'                           p.count is how many programmes are waiting)
'   xmltv_finish(p) -> { ok, data: { channelId: [Programme { start, stop, title, desc }] }, error }
'       data holds what xmltv_take hasn't returned, each list sorted by start. error { code, message }:
'       "gzip" (compressed file), "format" (not XMLTV), "parse" (cut off before </tv>).
'   xmltv_parseTime("20241213120000 +0100") -> unix seconds (UTC), 0 when unreadable
'   xmltv_nameKey("UK: BBC One HD") -> "bbcone", the key channel names are matched by
'
' Tolerated, like the desktop parser: the XML and common HTML entities, CDATA, dates with or
' without seconds and with any common offset form, programmes without stop (the next programme
' on the channel ends them, else one hour), elements split across chunks.

' A programme without stop and with no later programme on its channel lasts this long.
function xmltv_defaultDuration() as integer
    return 3600
end function

function xmltv_maxTitle() as integer
    return 200
end function

function xmltv_maxDesc() as integer
    return 300
end function

function xmltv_newParser(channelIds as object, fromSec as integer, toSec as integer) as object
    return {
        channelIds: channelIds,
        fromSec: fromSec,
        toSec: toSec,
        nameKeys: invalid,
        byName: {},
        out: {},
        count: 0,
        pending: {},
        rest: "",
        started: false,
        sawTv: false,
        tvClosed: false,
        channels: 0,
        programmes: 0,
        seen: 0,
        skipped: 0,
        error: invalid
    }
end function

sub xmltv_feed(p as object, chunk as string)
    if p.error <> invalid or chunk = "" then return
    if not p.started then
        p.started = true
        ' Gzip starts with the bytes 1F 8B; as text the first character is 1F.
        if Asc(chunk) = 31 then
            p.error = { code: "gzip", message: "gzip-compressed guide" }
            return
        end if
    end if
    buf = p.rest + chunk
    p.rest = ""
    if not p.sawTv then p.sawTv = xmltv_hasTv(buf)

    i = 1
    posP = Instr(1, buf, "<programme")
    posC = Instr(1, buf, "<channel")
    while true
        if posP > 0 and posP < i then posP = Instr(i, buf, "<programme")
        if posC > 0 and posC < i then posC = Instr(i, buf, "<channel")
        at = posP
        isProg = true
        if posC > 0 and (at = 0 or posC < at) then
            at = posC
            isProg = false
        end if
        if at = 0 then exit while

        gt = Instr(at, buf, ">")
        if gt = 0 then
            p.rest = Mid(buf, at)
            return
        end if
        if isProg then
            name = "programme"
        else
            name = "channel"
        end if
        ' "<channels" or "<programmes" would be another element: skip past it.
        after = Mid(buf, at + Len(name) + 1, 1)
        if after <> " " and after <> ">" and after <> "/" and after <> Chr(9) and after <> Chr(10) and after <> Chr(13) then
            i = at + 1
        else
            startTag = Mid(buf, at, gt - at + 1)
            if Mid(buf, gt - 1, 1) = "/" then
                body = ""
                i = gt + 1
            else
                closeAt = Instr(gt, buf, "</" + name + ">")
                if closeAt = 0 then
                    p.rest = Mid(buf, at)
                    return
                end if
                body = Mid(buf, gt + 1, closeAt - gt - 1)
                i = closeAt + Len(name) + 3
            end if
            if isProg then
                xmltv_onProgramme(p, startTag, body)
            else
                xmltv_onChannel(p, startTag, body)
            end if
        end if
    end while

    tail = Mid(buf, i)
    if Instr(1, tail, "</tv>") > 0 then p.tvClosed = true
    ' Keep enough of the tail to find an element start or "</tv>" split across chunks.
    if Len(tail) > 16 then tail = Right(tail, 16)
    p.rest = tail
end sub

function xmltv_hasTv(buf as string) as boolean
    at = Instr(1, buf, "<tv")
    while at > 0
        c = Mid(buf, at + 3, 1)
        if c = ">" or c = " " or c = "/" or c = Chr(9) or c = Chr(10) or c = Chr(13) then return true
        at = Instr(at + 1, buf, "<tv")
    end while
    return false
end function

sub xmltv_onChannel(p as object, startTag as string, body as string)
    id = xmltv_attr(startTag, "id")
    if id = "" then return
    p.channels = p.channels + 1
    if p.nameKeys = invalid then return
    if p.channelIds.DoesExist(id) then return
    name = xmltv_clean(xmltv_child(body, "display-name"), xmltv_maxTitle())
    if name = "" then return
    key = xmltv_nameKey(name)
    if key <> "" and p.nameKeys.DoesExist(key) then p.byName[id] = key
end sub

sub xmltv_onProgramme(p as object, startTag as string, body as string)
    p.seen = p.seen + 1
    ch = xmltv_attr(startTag, "channel")
    if ch = "" then
        p.skipped = p.skipped + 1
        return
    end if
    if not p.channelIds.DoesExist(ch) and not p.byName.DoesExist(ch) then return
    start = xmltv_parseTime(xmltv_attr(startTag, "start"))
    if start <= 0 then
        p.skipped = p.skipped + 1
        return
    end if
    stopText = xmltv_attr(startTag, "stop")
    stopSec = 0
    if stopText <> "" then
        stopSec = xmltv_parseTime(stopText)
        if stopSec <= 0 then
            p.skipped = p.skipped + 1
            return
        end if
    end if
    prog = {
        start: start,
        stop: stopSec,
        title: xmltv_clean(xmltv_child(body, "title"), xmltv_maxTitle()),
        desc: xmltv_clean(xmltv_child(body, "desc"), xmltv_maxDesc())
    }
    xmltv_accept(p, ch, prog, stopText <> "")
end sub

' A programme of a kept channel: ends the channel's programme waiting for a stop, then is kept,
' held (no stop) or skipped (stop not after start).
sub xmltv_accept(p as object, ch as string, prog as object, hasStop as boolean)
    if p.pending.DoesExist(ch) then
        prev = p.pending[ch]
        p.pending.Delete(ch)
        if prev.start < prog.start then
            prev.stop = prog.start
        else
            prev.stop = prev.start + xmltv_defaultDuration()
        end if
        xmltv_emit(p, ch, prev)
    end if
    if hasStop then
        if prog.stop > prog.start then
            xmltv_emit(p, ch, prog)
        else
            p.skipped = p.skipped + 1
        end if
    else if prog.start < p.toSec then
        p.pending[ch] = prog
    end if
end sub

sub xmltv_emit(p as object, ch as string, prog as object)
    if prog.stop <= p.fromSec or prog.start >= p.toSec then return
    if not p.out.DoesExist(ch) then p.out[ch] = []
    p.out[ch].Push(prog)
    p.count = p.count + 1
    p.programmes = p.programmes + 1
end sub

function xmltv_take(p as object) as object
    out = p.out
    p.out = {}
    p.count = 0
    return out
end function

function xmltv_finish(p as object) as object
    if p.error <> invalid then return { ok: false, data: {}, error: p.error }
    if p.rest <> "" and Instr(1, p.rest, "</tv>") > 0 then p.tvClosed = true
    for each ch in p.pending
        prog = p.pending[ch]
        prog.stop = prog.start + xmltv_defaultDuration()
        xmltv_emit(p, ch, prog)
    end for
    p.pending = {}
    if not p.sawTv and p.channels = 0 and p.seen = 0 then
        p.error = { code: "format", message: "not an XMLTV guide" }
        return { ok: false, data: {}, error: p.error }
    end if
    if p.sawTv and not p.tvClosed then
        p.error = { code: "parse", message: "the guide download was cut off" }
        return { ok: false, data: {}, error: p.error }
    end if
    out = xmltv_take(p)
    for each ch in out
        out[ch].SortBy("start")
    end for
    return { ok: true, data: out, error: invalid }
end function

' ---- elements ------------------------------------------------------------------------------------

' An attribute's value in a start tag ('name="v"' or "name='v'"), entities decoded; "" when absent.
function xmltv_attr(startTag as string, name as string) as string
    at = 1
    n = Len(name)
    while true
        at = Instr(at, startTag, name + "=")
        if at = 0 then return ""
        if at > 1 then
            before = Mid(startTag, at - 1, 1)
            if before = " " or before = Chr(9) or before = Chr(10) or before = Chr(13) then exit while
        end if
        at = at + 1
    end while
    q = Mid(startTag, at + n + 1, 1)
    if q <> Chr(34) and q <> "'" then return ""
    closeAt = Instr(at + n + 2, startTag, q)
    if closeAt = 0 then return ""
    return xmltv_unescape(Mid(startTag, at + n + 2, closeAt - at - n - 2))
end function

' The raw text of the first child element `name` in an element's body ("" when absent or empty).
function xmltv_child(body as string, name as string) as string
    if body = "" then return ""
    open = "<" + name
    at = Instr(1, body, open)
    while at > 0
        c = Mid(body, at + Len(open), 1)
        if c = ">" or c = " " or c = "/" or c = Chr(9) or c = Chr(10) or c = Chr(13) then exit while
        at = Instr(at + 1, body, open)
    end while
    if at = 0 then return ""
    gt = Instr(at, body, ">")
    if gt = 0 or Mid(body, gt - 1, 1) = "/" then return ""
    closeAt = Instr(gt, body, "</" + name)
    if closeAt = 0 then return ""
    return Mid(body, gt + 1, closeAt - gt - 1)
end function

' Element text as one tidy line: CDATA unwrapped, entities decoded, whitespace collapsed, cut to
' maxLen characters.
function xmltv_clean(raw as string, maxLen as integer) as string
    if raw = "" then return ""
    s = raw
    cdata = Instr(1, s, "<![CDATA[")
    if cdata > 0 then
        endAt = Instr(cdata, s, "]]>")
        if endAt = 0 then endAt = Len(s) + 1
        s = Mid(s, cdata + 9, endAt - cdata - 9)
    else
        s = xmltv_unescape(s)
    end if
    if Instr(1, s, Chr(10)) > 0 or Instr(1, s, Chr(13)) > 0 or Instr(1, s, Chr(9)) > 0 then
        s = s.Replace(Chr(13), " ").Replace(Chr(10), " ").Replace(Chr(9), " ")
    end if
    while Instr(1, s, "  ") > 0
        s = s.Replace("  ", " ")
    end while
    s = s.Trim()
    if Len(s) > maxLen then s = u_truncate(s, maxLen)
    return s
end function

' &amp; &lt; &gt; &quot; &apos;, numeric references and common HTML names; an unknown or bare
' "&" stays as typed.
function xmltv_unescape(s as string) as string
    amp = Instr(1, s, "&")
    if amp = 0 then return s
    out = ""
    i = 1
    while amp > 0
        out = out + Mid(s, i, amp - i)
        semi = Instr(amp + 1, s, ";")
        resolved = invalid
        if semi > amp + 1 and semi - amp - 1 <= 32 then resolved = xmltv_entity(Mid(s, amp + 1, semi - amp - 1))
        if resolved <> invalid then
            out = out + resolved
            i = semi + 1
        else
            out = out + "&"
            i = amp + 1
        end if
        amp = Instr(i, s, "&")
    end while
    return out + Mid(s, i)
end function

function xmltv_entity(name as string) as dynamic
    if Left(name, 1) = "#" then
        num = Mid(name, 2)
        if LCase(Left(num, 1)) = "x" then
            hex = Mid(num, 2)
            if hex = "" then return invalid
            for k = 1 to Len(hex)
                if Instr(1, "0123456789abcdefABCDEF", Mid(hex, k, 1)) = 0 then return invalid
            end for
            code = Val(hex, 16)
        else
            if num = "" then return invalid
            for k = 1 to Len(num)
                if Instr(1, "0123456789", Mid(num, k, 1)) = 0 then return invalid
            end for
            code = Val(num, 10)
        end if
        if code <= 0 or code > 1114111 then return invalid
        if code = 9 or code = 10 or code = 13 then return " "
        if code < 32 then return invalid
        return Chr(code)
    end if
    table = xmltv_entities()
    v = table.Lookup(name)
    if u_isString(v) then return v
    return invalid
end function

function xmltv_entities() as object
    if m.xmltvEntities <> invalid then return m.xmltvEntities
    t = {}
    ' Case matters for a few names (&Eacute; / &eacute;).
    t.SetModeCaseSensitive()
    t["amp"] = "&"
    t["lt"] = "<"
    t["gt"] = ">"
    t["quot"] = Chr(34)
    t["apos"] = "'"
    t["nbsp"] = " "
    t["hellip"] = Chr(8230)
    t["ndash"] = Chr(8211)
    t["mdash"] = Chr(8212)
    t["lsquo"] = Chr(8216)
    t["rsquo"] = Chr(8217)
    t["ldquo"] = Chr(8220)
    t["rdquo"] = Chr(8221)
    t["laquo"] = Chr(171)
    t["raquo"] = Chr(187)
    t["copy"] = Chr(169)
    t["reg"] = Chr(174)
    t["trade"] = Chr(8482)
    t["deg"] = Chr(176)
    t["middot"] = Chr(183)
    t["bull"] = Chr(8226)
    t["eacute"] = Chr(233)
    t["egrave"] = Chr(232)
    t["ecirc"] = Chr(234)
    t["aacute"] = Chr(225)
    t["agrave"] = Chr(224)
    t["acirc"] = Chr(226)
    t["iacute"] = Chr(237)
    t["oacute"] = Chr(243)
    t["uacute"] = Chr(250)
    t["ccedil"] = Chr(231)
    t["ntilde"] = Chr(241)
    t["auml"] = Chr(228)
    t["ouml"] = Chr(246)
    t["uuml"] = Chr(252)
    t["Auml"] = Chr(196)
    t["Ouml"] = Chr(214)
    t["Uuml"] = Chr(220)
    t["szlig"] = Chr(223)
    t["Eacute"] = Chr(201)
    m.xmltvEntities = t
    return t
end function

' ---- times ---------------------------------------------------------------------------------------

' An XMLTV timestamp as unix seconds (UTC), 0 when unreadable (`parse_xmltv_date`):
' YYYYMMDD[HH[mm[ss]]] (missing parts are zero), optional fractional seconds, then an optional
' offset: +HHMM, +HH:MM, +HH, +H, a "UTC"/"GMT" prefix, Z, UTC, GMT, a number followed by a zone
' name ("+0100 CET"), or a common zone abbreviation alone ("EST"). No offset means UTC. RFC 3339
' ("2024-01-01T12:00:00+01:00") is read too.
function xmltv_parseTime(text as string) as integer
    s = text.Trim()
    n = Len(s)
    digits = 0
    while digits < n and xmltv_isDigit(Mid(s, digits + 1, 1))
        digits = digits + 1
    end while
    if digits = 4 and Mid(s, 5, 1) = "-" then return xmltv_parseIso(s)
    if digits <> 8 and digits <> 10 and digits <> 12 and digits <> 14 then return 0
    y = Val(Mid(s, 1, 4), 10)
    mo = Val(Mid(s, 5, 2), 10)
    d = Val(Mid(s, 7, 2), 10)
    h = 0
    mi = 0
    sec = 0
    if digits >= 10 then h = Val(Mid(s, 9, 2), 10)
    if digits >= 12 then mi = Val(Mid(s, 11, 2), 10)
    if digits >= 14 then sec = Val(Mid(s, 13, 2), 10)
    rest = Mid(s, digits + 1).Trim()
    if Left(rest, 1) = "." then
        k = 2
        while k <= Len(rest) and xmltv_isDigit(Mid(rest, k, 1))
            k = k + 1
        end while
        rest = Mid(rest, k).Trim()
    end if
    return xmltv_toUnix(y, mo, d, h, mi, sec, rest)
end function

' "2024-01-01T12:00:00Z", "2024-01-01 12:00:00+01:00", fractions allowed.
function xmltv_parseIso(s as string) as integer
    if Len(s) < 10 or Mid(s, 8, 1) <> "-" then return 0
    for each k in [1, 2, 3, 4, 6, 7, 9, 10]
        if not xmltv_isDigit(Mid(s, k, 1)) then return 0
    end for
    y = Val(Mid(s, 1, 4), 10)
    mo = Val(Mid(s, 6, 2), 10)
    d = Val(Mid(s, 9, 2), 10)
    h = 0
    mi = 0
    sec = 0
    rest = Mid(s, 11)
    sep = Left(rest, 1)
    if sep = "T" or sep = "t" or sep = " " then
        t = Mid(rest, 2)
        if Len(t) < 5 or Mid(t, 3, 1) <> ":" then return 0
        for each k in [1, 2, 4, 5]
            if not xmltv_isDigit(Mid(t, k, 1)) then return 0
        end for
        h = Val(Mid(t, 1, 2), 10)
        mi = Val(Mid(t, 4, 2), 10)
        rest = Mid(t, 6)
        if Left(rest, 1) = ":" then
            if not xmltv_isDigit(Mid(rest, 2, 1)) or not xmltv_isDigit(Mid(rest, 3, 1)) then return 0
            sec = Val(Mid(rest, 2, 2), 10)
            rest = Mid(rest, 4)
        end if
        if Left(rest, 1) = "." then
            k = 2
            while k <= Len(rest) and xmltv_isDigit(Mid(rest, k, 1))
                k = k + 1
            end while
            rest = Mid(rest, k)
        end if
    end if
    return xmltv_toUnix(y, mo, d, h, mi, sec, rest.Trim())
end function

function xmltv_toUnix(y as integer, mo as integer, d as integer, h as integer, mi as integer, sec as integer, offsetText as string) as integer
    if mo < 1 or mo > 12 or d < 1 or d > xmltv_daysInMonth(y, mo) or h > 24 or mi > 59 then return 0
    if sec > 59 then sec = 59
    off = xmltv_offset(offsetText)
    if off = invalid then return 0
    return xmltv_daysFromCivil(y, mo, d) * 86400 + h * 3600 + mi * 60 + sec - off
end function

function xmltv_isDigit(c as string) as boolean
    if c = "" then return false
    a = Asc(c)
    return a >= 48 and a <= 57
end function

' Seconds east of UTC, or invalid when the text is no offset (`parse_offset`).
function xmltv_offset(rest as string) as dynamic
    r = rest.Trim()
    off = xmltv_numericOffset(r)
    if off <> invalid then return off
    space = Instr(1, r, " ")
    if space > 0 then
        num = Left(r, space - 1)
        name = Mid(r, space + 1).Trim()
        if Left(name, 1) = "(" then name = Mid(name, 2)
        if Right(name, 1) = ")" then name = Left(name, Len(name) - 1)
        if name <> "" and xmltv_isLetters(name) then
            off = xmltv_numericOffset(num)
            if off <> invalid then return off
        end if
    end if
    if Left(r, 1) = "(" then r = Mid(r, 2)
    if Right(r, 1) = ")" then r = Left(r, Len(r) - 1)
    return xmltv_zoneOffset(r)
end function

function xmltv_isLetters(s as string) as boolean
    for k = 1 to Len(s)
        a = Asc(Mid(s, k, 1))
        if not ((a >= 65 and a <= 90) or (a >= 97 and a <= 122)) then return false
    end for
    return true
end function

' +HHMM, +HH:MM, +HH, +H, +H:MM (an optional UTC/GMT prefix), Z, UTC, GMT or nothing.
function xmltv_numericOffset(text as string) as dynamic
    r = text.Trim()
    low = LCase(r)
    if r = "" or low = "z" or low = "utc" or low = "gmt" then return 0
    if Left(low, 3) = "utc" or Left(low, 3) = "gmt" then r = Mid(r, 4).Trim()
    sign = Left(r, 1)
    if sign <> "+" and sign <> "-" then return invalid
    n = Len(r)
    hh = -1
    mm = 0
    if n = 2 and xmltv_isDigit(Mid(r, 2, 1)) then
        hh = Val(Mid(r, 2, 1), 10)
    else if n = 3 and xmltv_isDigit(Mid(r, 2, 1)) and xmltv_isDigit(Mid(r, 3, 1)) then
        hh = Val(Mid(r, 2, 2), 10)
    else if n = 5 and Mid(r, 3, 1) = ":" then
        if xmltv_isDigit(Mid(r, 2, 1)) and xmltv_isDigit(Mid(r, 4, 1)) and xmltv_isDigit(Mid(r, 5, 1)) then
            hh = Val(Mid(r, 2, 1), 10)
            mm = Val(Mid(r, 4, 2), 10)
        end if
    else if n = 5 then
        ok = true
        for k = 2 to 5
            if not xmltv_isDigit(Mid(r, k, 1)) then ok = false
        end for
        if ok then
            hh = Val(Mid(r, 2, 2), 10)
            mm = Val(Mid(r, 4, 2), 10)
        end if
    else if n = 6 and Mid(r, 4, 1) = ":" then
        if xmltv_isDigit(Mid(r, 2, 1)) and xmltv_isDigit(Mid(r, 3, 1)) and xmltv_isDigit(Mid(r, 5, 1)) and xmltv_isDigit(Mid(r, 6, 1)) then
            hh = Val(Mid(r, 2, 2), 10)
            mm = Val(Mid(r, 5, 2), 10)
        end if
    end if
    if hh < 0 or hh > 18 or mm > 59 then return invalid
    total = hh * 3600 + mm * 60
    if sign = "-" then return -total
    return total
end function

' Zone abbreviations seen in XMLTV feeds (`zone_abbreviation`: CST is US Central, IST India, BST
' British Summer Time, AST Atlantic).
function xmltv_zoneOffset(name as string) as dynamic
    if m.xmltvZones = invalid then
        h = 3600
        m.xmltvZones = {
            UTC: 0, GMT: 0, Z: 0, UT: 0, WET: 0,
            BST: h, CET: h, WEST: h,
            CEST: 2 * h, EET: 2 * h, SAST: 2 * h, CAT: 2 * h,
            EEST: 3 * h, MSK: 3 * h, EAT: 3 * h,
            GST: 4 * h, PKT: 5 * h, IST: 5 * h + 1800,
            WIB: 7 * h, ICT: 7 * h,
            HKT: 8 * h, SGT: 8 * h, PHT: 8 * h, AWST: 8 * h,
            JST: 9 * h, KST: 9 * h, ACST: 9 * h + 1800,
            AEST: 10 * h, AEDT: 11 * h, NZST: 12 * h, NZDT: 13 * h,
            EST: -5 * h, EDT: -4 * h, AST: -4 * h, BRT: -3 * h, ART: -3 * h,
            AKST: -9 * h, HST: -10 * h, CST: -6 * h, CDT: -5 * h,
            MST: -7 * h, MDT: -6 * h, PST: -8 * h, PDT: -7 * h
        }
    end if
    if name = "" or not xmltv_isLetters(name) then return invalid
    v = m.xmltvZones.Lookup(name)
    t = type(v)
    if t = "roInt" or t = "Integer" or t = "roInteger" then return v
    return invalid
end function

' Days since 1970-01-01 of a Gregorian date (Howard Hinnant's days_from_civil).
function xmltv_daysFromCivil(y as integer, mo as integer, d as integer) as integer
    if mo <= 2 then y = y - 1
    if y >= 0 then
        era = y \ 400
    else
        era = (y - 399) \ 400
    end if
    yoe = y - era * 400
    mp = (mo + 9) mod 12
    doy = (153 * mp + 2) \ 5 + d - 1
    doe = yoe * 365 + yoe \ 4 - yoe \ 100 + doy
    return era * 146097 + doe - 719468
end function

function xmltv_daysInMonth(y as integer, mo as integer) as integer
    if mo = 2 then
        if (y mod 4 = 0 and y mod 100 <> 0) or y mod 400 = 0 then return 29
        return 28
    end if
    if mo = 4 or mo = 6 or mo = 9 or mo = 11 then return 30
    return 31
end function

' ---- channel names -------------------------------------------------------------------------------

' The key a channel name is matched by (`normalize_name`): the provider's tag ("UK:", "[US]")
' dropped, trailing quality words ("HD", "4K", "1080p", "backup") dropped, "&" read as "and" and
' "+" as "plus", then only letters and digits, lowercased and accent-folded. "" for an empty name.
function xmltv_nameKey(name as string) as string
    base = name.Trim()
    ' mdl_splitTag only splits at these; skipping it keeps an ingest over thousands of channels fast.
    if Instr(1, base, "|") > 0 or Instr(1, base, ":") > 0 or Instr(1, base, "-") > 0 or Left(base, 1) = "[" then base = mdl_splitTag(base).name
    base = base.Replace("&", " and ").Replace("+", " plus ")
    words = mdl_words(base)
    drop = xmltv_suffixWords()
    for k = 1 to 4
        if words.Count() <= 1 then exit for
        last = words[words.Count() - 1]
        if not drop.DoesExist(last) then exit for
        words.Pop()
    end for
    return u_join(words, "")
end function

function xmltv_suffixWords() as object
    if m.xmltvSuffixes <> invalid then return m.xmltvSuffixes
    out = {}
    for each w in ["hd", "fhd", "uhd", "sd", "hq", "4k", "8k", "hevc", "h264", "h265", "1080p", "1080i", "1080", "720p", "720", "2160p", "50fps", "60fps", "hdr", "backup", "raw", "multi", "vip"]
        out[w] = true
    end for
    m.xmltvSuffixes = out
    return out
end function
