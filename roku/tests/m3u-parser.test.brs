' @libs: Util.brs Model.brs Cache.brs Store.brs Http.brs M3u.brs
' Tests for the M3U parser in lib/M3u.brs (a port of crates/iptv-core/src/m3u/parser.rs): lines,
' attributes, directives, name fallbacks, and the chunked file reader on fixture playlists with
' CRLF, CR-only and BOM variants and a generated large playlist.

sub Main()
    t = newTest()
    m.m3uNoNative = true
    LF = Chr(10)

    ' --- basic entries and header (parses_basic_entries_and_header) ---
    text = Chr(65279) + "#EXTM3U url-tvg=" + qt("http://a/epg.xml,http://b/epg.xml.gz") + " x-tvg-url='http://c/x.xml'" + Chr(13) + LF
    text = text + "#EXTINF:-1 tvg-id=" + qt("bbc1.uk") + " tvg-name=" + qt("BBC One") + " tvg-logo=" + qt("http://l/bbc.png") + " group-title=" + qt("News, UK") + " tvg-chno=" + qt("101") + ",BBC One, HD" + Chr(13) + LF
    text = text + "http://s/1.m3u8" + Chr(13) + LF + "#EXTINF:0,Plain" + Chr(13) + LF + "http://s/2.ts" + Chr(13) + LF
    r = m3u_parseText(text)
    eqJson(t, "header epg urls", r.epgUrls, ["http://a/epg.xml", "http://b/epg.xml.gz", "http://c/x.xml"])
    eq(t, "two entries", r.entries.Count(), 2)
    e = r.entries[0]
    eq(t, "name keeps its comma", e.name, "BBC One, HD")
    eq(t, "quoted group keeps its comma", e.group, "News, UK")
    eq(t, "chno", e.chno, 101)
    ok(t, "has chno", e.hasChno)
    eq(t, "tvg-id", e.tvgId, "bbc1.uk")
    eq(t, "tvg-name", e.tvgName, "BBC One")
    eq(t, "logo", e.logo, "http://l/bbc.png")
    eq(t, "duration -1", e.duration, -1)
    eq(t, "plain name", r.entries[1].name, "Plain")
    eq(t, "duration 0", r.entries[1].duration, 0)
    ok(t, "saw header", r.sawHeader)
    eq(t, "nothing skipped", r.skipped, 0)

    ' --- options, pipes and fallback names (handles_options_pipes_and_fallback_names) ---
    text = "#EXTM3U" + LF + "#KODIPROP:inputstream.adaptive.license_type=clearkey" + LF
    text = text + "#EXTINF:-1 tvg-name=" + qt("Fallback") + " radio=" + qt("true") + "," + LF
    text = text + "#EXTVLCOPT:http-user-agent=VLC/3" + LF + "#EXTVLCOPT:http-referrer=http://ref/" + LF + "#EXTGRP:Radio Group" + LF
    text = text + "http://r/stream.mp3|User-Agent=Foo%20Bar&Referer=http://x/" + LF
    text = text + "#EXTINF:-1," + LF + "http://s/path/My%20Movie.mkv?token=1" + LF
    r = m3u_parseText(text)
    eq(t, "two option entries", r.entries.Count(), 2)
    e = r.entries[0]
    eq(t, "tvg-name fallback", e.name, "Fallback")
    ok(t, "radio", e.radio)
    eq(t, "EXTGRP wins", e.group, "Radio Group")
    eq(t, "url cut at pipe", e.url, "http://r/stream.mp3")
    eq(t, "pipe user agent over vlcopt", e.userAgent, "Foo Bar")
    eq(t, "pipe referrer over vlcopt", e.referrer, "http://x/")
    eq(t, "kodiprop before extinf", e.kodi.Lookup("inputstream.adaptive.license_type"), "clearkey")
    eq(t, "url segment name", r.entries[1].name, "My Movie.mkv")

    ' --- dangling #EXTINF, junk, bare URLs, header-only playlists ---
    text = "junk before" + LF + "#EXTINF:-1,No URL" + LF + "#EXTINF:-1,Has URL" + LF + "http://h/a.m3u8" + LF + "not a url" + LF + "http://h/bare/path/" + LF + "#EXTINF:-1,Last without URL"
    r = m3u_parseText(text)
    eq(t, "dangling entries", r.entries.Count(), 2)
    eq(t, "kept entry", r.entries[0].name, "Has URL")
    eq(t, "bare url named by path", r.entries[1].name, "path")
    eq(t, "skipped lines", r.skipped, 4)
    ok(t, "no header seen", not r.sawHeader)
    r = m3u_parseText("#EXTINF:-1," + LF + "http://host.example" + LF)
    eq(t, "url without path names itself", r.entries[0].name, "host.example")
    r = m3u_parseText("#EXTINF:-1," + LF + "udp://@239.0.0.1:1234" + LF)
    eq(t, "url with colon in segment names itself", r.entries[0].name, "udp://@239.0.0.1:1234")

    ' --- attribute edge cases ---
    e = m3u_parseExtinf("-1.000 tvg-chno=5 group-title='Single, quoted' tvg-logo=" + qt("") + " logo=" + qt("http://l/2.png") + " CATCHUP-DAYS=" + qt("3") + " timeshift=" + qt("9") + ",Name")
    eq(t, "float duration", e.duration, -1)
    eq(t, "unquoted chno", e.chno, 5)
    eq(t, "single-quoted value with comma", e.group, "Single, quoted")
    eq(t, "empty tvg-logo lets logo in", e.logo, "http://l/2.png")
    eq(t, "keys are case-insensitive, first days win", e.catchupDays, 3)
    eq(t, "name after quoted comma", e.name, "Name")
    e = m3u_parseExtinf("-1 tvg-chno=" + qt("abc") + " tvg-num=" + qt("12.7") + " tvg-rec=" + qt("2") + " catchup-type=" + qt("flussonic") + ",X")
    eq(t, "float chno truncates", e.chno, 12)
    eq(t, "tvg-rec as days", e.catchupDays, 2)
    eq(t, "catchup-type", e.catchup, "flussonic")
    e = m3u_parseExtinf("-1 tvg-name=" + qt("No comma at all"))
    eq(t, "no name without comma", e.name, "")
    eq(t, "attrs without comma", e.tvgName, "No comma at all")
    e = m3u_parseExtinf("-1 tvg-name=" + qt("Unclosed, quote") + " group-title=" + qt("G"))
    eq(t, "missing name", e.name, "")
    e = m3u_parseExtinf(",Only a name")
    eq(t, "no duration", e.hasDuration, false)
    eq(t, "only name", e.name, "Only a name")
    e = m3u_parseExtinf("-1 user-agent=" + qt("UA1") + " http-referer=" + qt("R1") + " origin=" + qt("O1") + " catchup-days=" + qt("-4") + ",H")
    eq(t, "attr user agent", e.userAgent, "UA1")
    eq(t, "attr referer", e.referrer, "R1")
    eq(t, "attr origin", e.origin, "O1")
    eq(t, "negative days ignored", e.catchupDays, 0)
    r = m3u_parseText("#extm3u tvg-shift=" + qt("+2") + LF + "#extinf:-1,lower case" + LF + "http://h/1" + LF + "#EXTINF:-1 tvg-shift=" + qt("0") + ",own shift" + LF + "http://h/2" + LF)
    ok(t, "lower-case directives", r.sawHeader and r.entries.Count() = 2)
    eq(t, "header shift is the default", r.entries[0].shift, "+2")
    eq(t, "own shift wins", r.entries[1].shift, "0")
    r = m3u_parseText("#EXTM3U url-tvg=http://a/1.xml,http://b/2.xml x-tvg-url=" + qt("http://a/1.xml ftp://no https://c/3.xml") + LF)
    eqJson(t, "unquoted header urls run to a space; duplicates dropped", r.epgUrls, ["http://a/1.xml", "http://b/2.xml", "https://c/3.xml"])

    ' --- helpers ---
    eq(t, "name comma", m3u_nameComma("a=" + qt("x,y") + " b=1,Name"), 12)
    eq(t, "no name comma", m3u_nameComma("a=" + qt("x,y")), 0)
    eq(t, "strip quotes", m3u_stripQuotes(qt(qt("v"))), "v")
    eq(t, "pct decode keeps plus", m3u_pctDecode("a+b%20c"), "a+b c")
    eqJson(t, "split kv", m3u_splitKv(" HTTP-User-Agent = " + qt("x=y") + " "), { k: "http-user-agent", v: "x=y" })
    isInvalid(t, "split kv without =", m3u_splitKv("novalue"))

    ' --- fixture playlist, with CRLF, CR-only and BOM variants, through the chunked reader ---
    fixture = ReadAsciiFile("pkg:/tests/fixtures/m3u/sample.m3u")
    ok(t, "fixture read", Len(fixture) > 1000)
    want = sigs(m3u_parseText(fixture).entries)
    eq(t, "fixture entries", want.Count(), 23)
    names = []
    for each e in m3u_parseText(fixture).entries
        names.Push(e.name)
    end for
    ok(t, "utf-8 name", names[7] = "Télé Café 日本 Ünï")
    eq(t, "tvg-name name", names[8], "Only TVG Name")
    eq(t, "url path name", names[9], "My Channel.m3u8")
    eq(t, "bare url last", names[22], "bare-url.m3u8")

    variants = {
        lf: fixture,
        crlf: fixture.Replace(LF, Chr(13) + LF),
        cr: fixture.Replace(LF, Chr(13))
    }
    for each v in ["lf", "crlf", "cr"]
        path = "tmp:/m3u-test-" + v + ".m3u"
        WriteAsciiFile(path, variants[v])
        for each size in [257, 509, 4096, 65536]
            got = readAll(path, size)
            eqJson(t, v + " chunk " + size.ToStr(), got.sigs, want)
            eq(t, v + " chunk " + size.ToStr() + " skipped", got.skipped, 2)
        end for
    end for

    ' BOM: written as bytes before the text.
    bom = CreateObject("roByteArray")
    bom.FromHexString("EFBBBF")
    body = CreateObject("roByteArray")
    body.FromAsciiString(variants.crlf)
    bom.Append(body)
    bom.WriteFile("tmp:/m3u-test-bom.m3u")
    got = readAll("tmp:/m3u-test-bom.m3u", 509)
    eqJson(t, "bom + crlf", got.sigs, want)
    ok(t, "bom header seen", got.sawHeader)

    ' --- the chunk boundary logic on a generated large playlist ---
    lines = ["#EXTM3U"]
    count = 600
    for i = 1 to count
        pad = String(i mod 41, "x")
        nameText = "Chaîne " + i.ToStr() + " 日本語 " + pad
        line = "#EXTINF:-1 tvg-id=" + qt("c" + i.ToStr()) + " group-title=" + qt("Groupe " + (i mod 7).ToStr()) + "," + nameText
        if i mod 5 = 0 then line = line + Chr(13)
        lines.Push(line)
        if i mod 9 = 0 then lines.Push("#EXTVLCOPT:http-user-agent=Agent" + i.ToStr())
        lines.Push("http://big.example/live/" + i.ToStr() + ".m3u8?" + pad)
    end for
    big = lines.Join(LF) + LF
    WriteAsciiFile("tmp:/m3u-test-big.m3u", big)
    whole = sigs(m3u_parseText(big).entries)
    eq(t, "big entries", whole.Count(), count)
    for each size in [997, 16384]
        got = readAll("tmp:/m3u-test-big.m3u", size)
        eq(t, "big chunk " + size.ToStr() + " count", got.sigs.Count(), count)
        ok(t, "big chunk " + size.ToStr() + " same entries", got.sigs.Join(LF) = whole.Join(LF))
        ok(t, "big chunk " + size.ToStr() + " read in pieces", got.pieces > 1)
    end for

    ' An overlong line (longer than a whole chunk) is dropped, and the lines around it are kept.
    longName = String(3000, "y")
    text = "#EXTM3U" + LF + "#EXTINF:-1,Before" + LF + "http://h/before" + LF + "#EXTINF:-1," + longName + LF + "http://h/long" + LF + "#EXTINF:-1,After" + LF + "http://h/after" + LF
    WriteAsciiFile("tmp:/m3u-test-long.m3u", text)
    got = readAll("tmp:/m3u-test-long.m3u", 512)
    eqJson(t, "overlong line dropped", got.names, ["Before", "After"])
    eq(t, "overlong line and its url skipped", got.skipped, 2)
    WriteAsciiFile("tmp:/m3u-test-long2.m3u", "#EXTM3U" + LF + "#EXTINF:-1,Before" + LF + "http://h/" + String(2000, "z"))
    got = readAll("tmp:/m3u-test-long2.m3u", 512)
    eq(t, "overlong last url dropped", got.names.Count(), 0)

    ' --- what the reader refuses ---
    gz = CreateObject("roByteArray")
    gz.FromHexString("1F8B0800000000000003")
    gz.WriteFile("tmp:/m3u-test.gz")
    rd = m3u_newReader("tmp:/m3u-test.gz", 4096)
    ok(t, "gzip gives no text", not u_isString(m3u_nextText(rd)))
    eq(t, "gzip sniffed", rd.error, "gzip")
    u16 = CreateObject("roByteArray")
    u16.FromHexString("FFFE23004500")
    u16.WriteFile("tmp:/m3u-test-16.m3u")
    rd = m3u_newReader("tmp:/m3u-test-16.m3u", 4096)
    m3u_nextText(rd)
    eq(t, "utf-16 sniffed", rd.error, "utf16")
    rd = m3u_newReader("tmp:/m3u-missing.m3u", 4096)
    ok(t, "missing file gives no text", not u_isString(m3u_nextText(rd)))
    empty = CreateObject("roByteArray")
    empty.WriteFile("tmp:/m3u-test-empty.m3u")
    rd =m3u_newReader("tmp:/m3u-test-empty.m3u", 4096)
    ok(t, "empty file gives no text", not u_isString(m3u_nextText(rd)))

    finish(t)
end sub

function qt(s as string) as string
    return Chr(34) + s + Chr(34)
end function

' Parses a file through the chunked reader. -> { sigs, names, skipped, pieces, sawHeader }
function readAll(path as string, size as integer) as object
    p = m3u_newParser()
    rd = m3u_newReader(path, size)
    entries = []
    pieces = 0
    while true
        text = m3u_nextText(rd)
        if not u_isString(text) then exit while
        pieces = pieces + 1
        m3u_feed(p, text, rd.tailOfLong)
        for each e in p.out
            entries.Push(e)
        end for
        p.out = []
    end while
    m3u_end(p)
    names = []
    for each e in entries
        names.Push(e.name)
    end for
    return { sigs: sigs(entries), names: names, skipped: p.skipped, pieces: pieces, sawHeader: p.sawHeader }
end function

' One comparable line per entry.
function sigs(entries as object) as object
    out = []
    for each e in entries
        kodi = ""
        if e.kodi <> invalid then kodi = FormatJson(e.kodi)
        parts = [e.name, e.url, e.group, e.tvgId, e.tvgName, e.logo, e.chno.ToStr(), e.shift, e.catchup, e.catchupDays.ToStr(), e.catchupSource, e.userAgent, e.referrer, e.origin, kodi]
        if e.radio then parts.Push("radio")
        out.Push(parts.Join("|"))
    end for
    return out
end function
