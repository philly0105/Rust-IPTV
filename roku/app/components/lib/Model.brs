' Model.brs (prefix mdl_): the data model from design.md. Refs, source defaults, item
' normalisers that give every Channel/Movie/Series/Episode the same keys and types whichever
' provider made it, and channel quality detection (a port of src/lib/channelQuality.ts with the
' tag split from src/lib/channelName.ts). Needs Util.brs.

' ---- refs --------------------------------------------------------------------------------------

' "sourceId|kind|id"; kind is live, movie, series or episode.
function mdl_ref(sourceId as string, kind as string, id as string) as string
    return sourceId + "|" + kind + "|" + id
end function

' { sourceId, kind, id } from a ref, or invalid. The id may itself hold "|".
function mdl_parseRef(ref as dynamic) as dynamic
    s = u_str(ref)
    a = Instr(1, s, "|")
    if a <= 1 then return invalid
    b = Instr(a + 1, s, "|")
    if b = 0 or b = a + 1 or b = Len(s) then return invalid
    return { sourceId: Left(s, a - 1), kind: Mid(s, a + 1, b - a - 1), id: Mid(s, b + 1) }
end function

function mdl_kinds() as object
    return ["live", "movie", "series"]
end function

' ---- sources -----------------------------------------------------------------------------------

function mdl_sourceTypes() as object
    return ["m3u", "xtream", "stalker", "demo"]
end function

' A new source of a type with every field present and a fresh id.
function mdl_newSource(sourceType as string) as object
    return {
        id: u_uid("s"),
        type: sourceType,
        name: "",
        url: "",
        epgUrl: "",
        epgAuto: "",
        server: "",
        username: "",
        password: "",
        portal: "",
        mac: "",
        userAgent: "",
        lastSync: 0,
        counts: { live: 0, movie: 0, series: 0 }
    }
end function

' The built-in demo source (fixture data from Demo.brs; public test streams). Its id is "demo".
function mdl_demoSource() as object
    s = mdl_newSource("demo")
    s.id = "demo"
    s.name = "Demo"
    return s
end function

' How old a catalog may get before start-up refreshes it in the background (12 hours).
function mdl_syncMaxAge() as integer
    return 43200
end function

' true when a source has never synced or its last sync is older than maxAgeSec.
function mdl_isStale(source as object, nowSec as integer, maxAgeSec as integer) as boolean
    last = u_num(source.lastSync)
    if last <= 0 then return true
    return nowSec - last > maxAgeSec
end function

' ---- items -------------------------------------------------------------------------------------

' true unless a provider category is plainly in another language: letters of another script
' (Arabic, Hebrew, Cyrillic, Greek, Indic, CJK...), an accented first word ("ESPAÑA", "QUÉBEC"),
' or a first word that is another country's or language's prefix ("DE", "FR |", "TURKISH",
' "PT/BR", "NORDIC"). The word ENGLISH / ENG anywhere keeps it. Plain names ("Drama", "Films")
' and the streaming brands stay.
function mdl_isEnglishGroup(name as string) as boolean
    clean = u_cleanLabel(name)
    for i = 1 to Len(clean)
        c = Asc(Mid(clean, i, 1))
        if c >= &h0370 and c < &h1E00 then return false
        if c >= &h2E80 and c < &hFB00 then return false
        if c >= &hFB1D and c <= &hFEFF then return false
    end for
    if m.mdlTokRe = invalid then m.mdlTokRe = CreateObject("roRegex", "[^A-Z0-9+]+", "")
    if m.mdlWordRe = invalid then m.mdlWordRe = CreateObject("roRegex", "[\s|:/\-\[\]()]+", "")
    upper = UCase(clean)
    tokens = []
    for each t in m.mdlTokRe.Split(upper)
        if t <> "" then tokens.Push(t)
    end for
    for each t in tokens
        if t = "ENGLISH" or t = "ENG" then return true
    end for
    ' Words that mark another language wherever they stand ("UFC ARABIA", "SERIES MENA").
    for each t in tokens
        if mdl_foreignWords().DoesExist(t) then return false
    end for
    first = ""
    for each w in m.mdlWordRe.Split(upper)
        if w <> "" then
            first = w
            exit for
        end if
    end for
    for i = 1 to Len(first)
        if Asc(Mid(first, i, 1)) > 127 then return false
    end for
    if tokens.Count() = 0 then return true
    return not mdl_foreignMarks().DoesExist(tokens[0])
end function

function mdl_foreignWords() as object
    if m.mdlForeignWords <> invalid then return m.mdlForeignWords
    words = {}
    for each t in ["ARAB", "ARABIA", "ARABIC", "MENA", "TURKISH", "TURKSIH", "RUSSIAN", "RUSSAIN", "HINDI", "PERSIAN", "AFRICA", "AFRICAN", "LATINO", "VOSTFR", "DUBLADO", "LEGENDADO", "DEUTSCH"]
        words[t] = true
    end for
    m.mdlForeignWords = words
    return words
end function

function mdl_foreignMarks() as object
    if m.mdlForeign <> invalid then return m.mdlForeign
    marks = {}
    for each t in ["AR", "ARAB", "ARABIC", "DE", "GER", "GERMAN", "GERMANY", "DEUTSCH", "DEUTSCHLAND", "ES", "ESP", "SPAIN", "SPANISH", "FR", "FRA", "FRANCE", "FRENCH", "VOSTFR", "IT", "ITA", "ITALY", "ITALIA", "ITALIAN", "TR", "TURK", "TURKISH", "TURKEY", "NL", "NETHERLANDS", "DUTCH", "HOLLAND", "BE", "BELGIUM", "PT", "BR", "PORTUGAL", "BRASIL", "BRAZIL", "PL", "POLSKA", "POLAND", "POLISH", "GR", "GREECE", "GREEK", "SE", "SVENSK", "SVENSKA", "SWEDEN", "NO", "NORSK", "NORGE", "NORWAY", "DK", "DANSK", "DANSKE", "DENMARK", "FI", "SUOMI", "SUOMEN", "FINLAND", "NORDIC", "IS", "IN", "INDIA", "INDIAN", "HINDI", "PUNJABI", "TAMIL", "TELUGU", "MALAYALAM", "PK", "PAKISTAN", "URDU", "BN", "BANGLA", "BANGLADESH", "IR", "IRAN", "PERSIAN", "FARSI", "KU", "KURD", "KURDISH", "IL", "ISRAEL", "HEBREW", "PH", "PHILIPPINES", "FILIPINO", "TAGALOG", "AF", "AFR", "AFRICA", "AFRICAN", "SO", "SOMALI", "SOMALIA", "AL", "ALB", "ALBANIA", "ALBANIAN", "RU", "RUS", "RUSSIA", "RUSSIAN", "BG", "BULGARIA", "BULGARIYA", "RO", "ROMANIA", "ROMANIAN", "HU", "HUNGARY", "CZ", "CZECH", "SK", "HR", "CROATIA", "RS", "SR", "SERBIA", "EXYU", "EX", "BA", "BH", "MK", "SI", "ME", "CG", "LA", "LATINO", "LATIN", "MX", "MEXICO", "CL", "CO", "PE", "VE", "QC", "CH", "SWISS", "AT", "AUSTRIA", "CY", "CYPRUS", "MT", "MALTA", "JP", "JAPAN", "JAPANESE", "KR", "KOREA", "KOREAN", "CN", "CHINA", "CHINESE", "TW", "HK", "VN", "VIETNAM", "TH", "THAI", "ID", "INDONESIA", "MY", "MALAY", "MA", "MAROC", "MOROCCO", "TN", "TUNISIA", "DZ", "ALGERIA", "EG", "EGYPT", "LB", "LEBANON", "SY", "IQ", "KW", "SA", "AE", "QA", "OSN", "OSN+", "JOYN", "VIAPLAY", "VIDEOLAND", "ASIA", "ASIAN", "LV", "LT", "EE", "UA", "UKRAINE", "BY", "GE", "AM", "AZ", "KZ", "UZ", "CR"]
        marks[t] = true
    end for
    m.mdlForeign = marks
    return marks
end function

function mdl_group(id as dynamic, name as dynamic, count as dynamic, kind as string) as object
    return { id: u_text(id), name: u_text(name), count: u_num(count), kind: kind }
end function

' A Channel with every key (design.md, Data model). `c` may be partial or carry provider types
' ("12" for numbers); quality comes from the name when `c` has none.
'
' A channel's archive window in seconds: its archiveHours when the provider gives hours (Stalker),
' else archiveDays; 0 when unknown.
function mdl_archiveSecs(channel as object) as integer
    hours = u_num(channel.archiveHours)
    if hours > 0 then return hours * 3600
    return u_num(channel.archiveDays) * 86400
end function

function mdl_channel(c as object) as object
    name = u_text(c.name)
    out = {
        id: u_text(c.id),
        name: name,
        num: u_num(c.num),
        logo: u_text(c.logo),
        groupId: u_text(c.groupId),
        epgId: u_text(c.epgId),
        archive: u_bool(c.archive),
        archiveDays: u_num(c.archiveDays),
        quality: u_str(c.quality)
    }
    if out.quality = "" then out.quality = mdl_quality(name)
    if u_str(c.url) <> "" then out.url = c.url
    if u_str(c.ext) <> "" then out.ext = c.ext
    if type(c.headers) = "roAssociativeArray" then out.headers = c.headers
    return out
end function

function mdl_movie(v as object) as object
    out = {
        id: u_text(v.id),
        name: u_text(v.name),
        poster: u_text(v.poster),
        groupId: u_text(v.groupId),
        year: u_text(v.year),
        rating: u_text(v.rating),
        added: u_num(v.added),
        ext: u_text(v.ext)
    }
    if u_str(v.url) <> "" then out.url = v.url
    return out
end function

function mdl_series(v as object) as object
    return {
        id: u_text(v.id),
        name: u_text(v.name),
        poster: u_text(v.poster),
        groupId: u_text(v.groupId),
        year: u_text(v.year),
        rating: u_text(v.rating),
        added: u_num(v.added)
    }
end function

function mdl_episode(e as object) as object
    out = {
        id: u_text(e.id),
        num: u_num(e.num),
        title: u_text(e.title),
        plot: u_text(e.plot),
        still: u_text(e.still),
        duration: u_num(e.duration),
        ext: u_text(e.ext)
    }
    if u_str(e.url) <> "" then out.url = e.url
    return out
end function

' "S1 E2" ("E2" with no season).
function mdl_episodeLabel(season as integer, episode as integer) as string
    if season <= 0 then return "E" + episode.ToStr()
    return "S" + season.ToStr() + " E" + episode.ToStr()
end function

' The share of a VOD item past which it counts as watched (design.md, Playback).
function mdl_watchedAt() as float
    return 0.92
end function

function mdl_isWatchedAt(position as dynamic, duration as dynamic) as boolean
    return u_fraction(position, duration) >= mdl_watchedAt()
end function

' ---- quality -----------------------------------------------------------------------------------

' "SD", "HD", "FHD", "4K" or "".
function mdl_qualityLabel(q as string) as string
    if q = "sd" then return "SD"
    if q = "hd" then return "HD"
    if q = "fhd" then return "FHD"
    if q = "uhd" then return "4K"
    return ""
end function

' 1 for SD up to 4 for 4K, 0 for none.
function mdl_qualityOrder(q as string) as integer
    if q = "sd" then return 1
    if q = "hd" then return 2
    if q = "fhd" then return 3
    if q = "uhd" then return 4
    return 0
end function

' The highest quality marker in a channel name, its country or group tag included: "sd", "hd",
' "fhd", "uhd", or "" when it names none ("ESPN HD" -> hd, "4K | Sky Cinema" -> uhd,
' "BBC One Full HD" -> fhd, "8K EXCLUSIVE: Event" -> "").
function mdl_quality(name as string) as string
    split = mdl_splitTag(name)
    best = mdl_wordsQuality(split.name)
    if split.tag <> "" then best = mdl_higher(best, mdl_wordsQuality(split.tag))
    return best
end function

function mdl_higher(a as string, b as string) as string
    if b <> "" and (a = "" or mdl_qualityOrder(b) > mdl_qualityOrder(a)) then return b
    return a
end function

function mdl_wordsQuality(text as string) as string
    markers = mdl_qualityMarkers()
    best = ""
    lead = ""
    eightK = false
    for each w in mdl_words(text)
        if eightK and w <> "exclusive" then best = mdl_higher(best, "uhd")
        eightK = (w = "8k")
        mark = ""
        if not eightK then
            found = markers.Lookup(w)
            if u_isString(found) then mark = found
        end if
        best = mdl_higher(best, mark)
        if mark = "hd" then best = mdl_higher(best, lead)
        if w = "full" then
            lead = "fhd"
        else if w = "ultra" then
            lead = "uhd"
        else
            lead = ""
        end if
    end for
    if eightK then return mdl_higher(best, "uhd")
    return best
end function

function mdl_qualityMarkers() as object
    if m.mdlMarkers <> invalid then return m.mdlMarkers
    out = {}
    for each w in ["sd", "lq", "480p", "576p", "576i", "480i"]
        out[w] = "sd"
    end for
    for each w in ["hd", "hd+", "hq", "720p", "720", "ʜᴅ", "ᴴᴰ", "ʰᵈ"]
        out[w] = "hd"
    end for
    for each w in ["fhd", "fullhd", "1080p", "1080i", "1080", "ꜰʜᴅ", "ᶠᴴᴰ"]
        out[w] = "fhd"
    end for
    for each w in ["uhd", "4k", "8k", "2160p", "4320p", "uhd4k", "ᵁᴴᴰ", "ᴜʜᴅ"]
        out[w] = "uhd"
    end for
    m.mdlMarkers = out
    return out
end function

' Words as the core splits them: lowercased, accents folded, split on anything but letters, digits
' and "+"; a lone "+" joins the word before ("HD +" is "hd+").
function mdl_words(text as string) as object
    fold = mdl_foldTable()
    lower = LCase(text)
    out = []
    cur = ""
    for i = 1 to Len(lower)
        c = Mid(lower, i, 1)
        f = fold.Lookup(c)
        if u_isString(f) then c = f
        if mdl_isWordChar(c) then
            cur = cur + c
        else
            mdl_pushWord(out, cur)
            cur = ""
        end if
    end for
    mdl_pushWord(out, cur)
    return out
end function

sub mdl_pushWord(out as object, w as string)
    if w = "" then return
    allPlus = true
    for i = 1 to Len(w)
        if Mid(w, i, 1) <> "+" then
            allPlus = false
            exit for
        end if
    end for
    if allPlus then
        if out.Count() > 0 then out[out.Count() - 1] = out[out.Count() - 1] + w
        return
    end if
    out.Push(w)
end sub

' Letters, digits and "+": ASCII by table; past ASCII every character but the punctuation and
' symbol blocks counts as a letter (close to \p{Alphabetic} for names).
function mdl_isWordChar(c as string) as boolean
    a = Asc(c)
    if a >= 97 and a <= 122 then return true
    if a >= 48 and a <= 57 then return true
    if a >= 65 and a <= 90 then return true
    if a = 43 then return true
    if a < 128 then return false
    if a >= 160 and a <= 191 then return a = 170 or a = 181 or a = 186 or a = 178 or a = 179 or a = 185
    if a = 215 or a = 247 then return false
    if a >= 8192 and a <= 8303 then return false
    if a >= 8592 and a <= 9215 then return false
    if a >= 9472 and a <= 10175 then return false
    if a >= 11008 and a <= 11263 then return false
    if a >= 12288 and a <= 12351 then return false
    if a >= 65280 and a <= 65295 then return false
    if a >= 65504 then return false
    return true
end function

' The accent folding of the core (`fold`): the Latin letters FTS5's tokenizer folds, lower and
' upper case, and nothing else.
function mdl_foldTable() as object
    if m.mdlFold <> invalid then return m.mdlFold
    groups = {
        a: "àáâãäåāăąÀÁÂÃÄÅĀĂĄ", c: "çćčÇĆČ", d: "ďđĎĐ", e: "èéêëēėęěÈÉÊËĒĖĘĚ", g: "ğĞ",
        i: "ìíîïīıįÌÍÎÏĪİĮ", l: "łľŁĽ", n: "ñńňÑŃŇ", o: "òóôõöøōőÒÓÔÕÖØŌŐ", r: "řŘ",
        s: "śšşșŚŠŞȘ", t: "ťţțŤŢȚ", u: "ùúûüūůűųÙÚÛÜŪŮŰŲ", y: "ýÿÝŸ", z: "źżžŹŻŽ",
        ss: "ßẞ", ae: "æÆ", oe: "œŒ"
    }
    out = {}
    for each target in groups
        chars = groups[target]
        for i = 1 to Len(chars)
            out[Mid(chars, i, 1)] = LCase(target)
        end for
    end for
    m.mdlFold = out
    return out
end function

' A channel or group name split into the provider's leading tag and the rest (`splitCountryTag`
' in src/lib/channelName.ts): "US| ESPN HD" -> { name: "ESPN HD", tag: "US" }, "[FR] TF1" ->
' { name: "TF1", tag: "FR" }; no tag gives tag "". Pipes always separate; " - ", "- ", " -" only
' after a short code ("UK", "4K-DE"), ": " only after a 2-3 character code.
function mdl_splitTag(name as string) as object
    trimmed = name.Trim()
    if trimmed = "" then return { name: trimmed, tag: "" }

    bracket = CreateObject("roRegex", "^\[(?=[0-9+]*[A-Z])[A-Z0-9+-]{2,8}\]\s*", "")
    found = bracket.Match(trimmed)
    if found.Count() > 0 then
        rest = Mid(trimmed, Len(found[0]) + 1).Trim()
        if rest = "" then return { name: trimmed, tag: "" }
        tag = found[0].Trim()
        return { name: rest, tag: Mid(tag, 2, Len(tag) - 2) }
    end if

    sep = mdl_findTagSeparator(trimmed)
    if sep = invalid then return { name: trimmed, tag: "" }
    prefix = Left(trimmed, sep.index - 1).Trim()
    rest = Mid(trimmed, sep.index + sep.length).Trim()
    if rest = "" then return { name: trimmed, tag: "" }
    if prefix = "" then return mdl_splitTag(rest)
    return { name: rest, tag: prefix }
end function

' The first tag separator in a name as { index (1-based), length }, or invalid.
function mdl_findTagSeparator(name as string) as dynamic
    best = invalid
    pipe = Instr(1, name, "|")
    if pipe > 0 then best = { index: pipe, length: 1 }
    tagPrefix = CreateObject("roRegex", "^(?:(?=[0-9+]*[A-Z])[A-Z0-9+]{2,5}(?:-(?=[0-9+]*[A-Z])[A-Z0-9+]{2,6}){1,2}|(?=[0-9+]*[A-Z])[A-Z0-9+]{2,3})$", "")
    colonTag = CreateObject("roRegex", "^(?=[0-9+]*[A-Z])[A-Z0-9+]{2,3}$", "")
    for each sep in [" - ", "- ", " -", ": "]
        index = Instr(1, name, sep)
        skip = index = 0
        if not skip and best <> invalid then skip = best.index <= index
        if not skip then
            prefix = Left(name, index - 1).Trim()
            if sep = ": " then
                matches = colonTag.IsMatch(prefix)
            else
                matches = tagPrefix.IsMatch(prefix)
            end if
            if matches then best = { index: index, length: Len(sep) }
        end if
    end for
    return best
end function
