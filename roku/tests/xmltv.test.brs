' @libs: Util.brs Model.brs Xmltv.brs
' Tests for lib/Xmltv.brs: time parsing with offsets, entity and CDATA handling, channel and window
' filtering, stop inference, name matching, and the same result whatever the chunk size.

sub Main()
    t = newTest()
    testTimes(t)
    testText(t)
    testNameKeys(t)
    testParse(t)
    testChunks(t)
    testErrors(t)
    finish(t)
end sub

' 1704106800 is 2024-01-01 11:00:00 UTC (the desktop parser's test value).
sub testTimes(t as object)
    want = 1704106800
    eq(t, "epoch", xmltv_parseTime("19700101000000 +0000"), 0)
    eq(t, "+0100", xmltv_parseTime("20240101120000 +0100"), want)
    eq(t, "+01:00", xmltv_parseTime("20240101120000 +01:00"), want)
    eq(t, "no space", xmltv_parseTime("20240101120000+0100"), want)
    eq(t, "no offset is UTC", xmltv_parseTime("20240101110000"), want)
    eq(t, "minutes only", xmltv_parseTime("202401011100"), want)
    eq(t, "hours only", xmltv_parseTime("2024010111"), want)
    eq(t, "date only", xmltv_parseTime("20240101"), 1704067200)
    eq(t, "-0500", xmltv_parseTime("20240101060000 -0500"), want)
    eq(t, "+0030", xmltv_parseTime("20240101113000 +0030"), want)
    eq(t, "+05:45", xmltv_parseTime("20240101164500 +05:45"), want)
    eq(t, "Z", xmltv_parseTime("20240101110000 Z"), want)
    eq(t, "UTC", xmltv_parseTime("20240101110000 UTC"), want)
    eq(t, "GMT", xmltv_parseTime("20240101110000 GMT"), want)
    eq(t, "+01", xmltv_parseTime("20240101120000 +01"), want)
    eq(t, "one-digit hour", xmltv_parseTime("20240101120000 +1"), want)
    eq(t, "utc prefix", xmltv_parseTime("20240101120000 utc+1"), want)
    eq(t, "number and zone name", xmltv_parseTime("20240101120000 +0100 CET"), want)
    eq(t, "number and zone in brackets", xmltv_parseTime("20240101163000 +0530 (IST)"), want)
    eq(t, "zone name alone", xmltv_parseTime("20240101060000 EST"), want)
    eq(t, "IST is India", xmltv_parseTime("20240101163000 IST"), want)
    eq(t, "fraction", xmltv_parseTime("20240101110000.000 +0000"), want)
    eq(t, "surrounding spaces", xmltv_parseTime("  20240101120000 +0100  "), want)
    eq(t, "rfc3339 offset", xmltv_parseTime("2024-01-01T12:00:00+01:00"), want)
    eq(t, "rfc3339 Z", xmltv_parseTime("2024-01-01T11:00:00Z"), want)
    eq(t, "rfc3339 fraction", xmltv_parseTime("2024-01-01T11:00:00.250Z"), want)
    eq(t, "leap day", xmltv_parseTime("20240229000000 +0000"), 1709164800)
    eq(t, "end of 2038 range", xmltv_parseTime("20380119031407 +0000"), 2147483647)
    eq(t, "seconds 60 clamp", xmltv_parseTime("20240101105960 +0000"), want - 1)
    eq(t, "garbage", xmltv_parseTime("tomorrow"), 0)
    eq(t, "empty", xmltv_parseTime(""), 0)
    eq(t, "month 13", xmltv_parseTime("20241301000000 +0000"), 0)
    eq(t, "february 30", xmltv_parseTime("20240230000000 +0000"), 0)
    eq(t, "not a leap year", xmltv_parseTime("20230229000000 +0000"), 0)
    eq(t, "minute 61", xmltv_parseTime("20240101116100 +0000"), 0)
    eq(t, "offset too big", xmltv_parseTime("20240101110000 +2500"), 0)
    eq(t, "unknown zone", xmltv_parseTime("20240101110000 XYZ"), 0)
    eq(t, "odd digit count", xmltv_parseTime("2024010111000 +0000"), 0)
end sub

sub testText(t as object)
    eq(t, "xml entities", xmltv_unescape("Tom &amp; Jerry &lt;3&gt; &quot;q&quot; &apos;a&apos;"), "Tom & Jerry <3> " + Chr(34) + "q" + Chr(34) + " 'a'")
    eq(t, "numeric entity", xmltv_unescape("caf&#233; &#x41;"), "caf" + Chr(233) + " A")
    eq(t, "html entity", xmltv_unescape("Pok&eacute;mon"), "Pok" + Chr(233) + "mon")
    eq(t, "bare ampersand kept", xmltv_unescape("R&B & more"), "R&B & more")
    eq(t, "unknown entity kept", xmltv_unescape("a &zzz; b"), "a &zzz; b")
    eq(t, "case-sensitive names", xmltv_unescape("&Eacute;t&eacute;"), Chr(201) + "t" + Chr(233))
    eq(t, "cdata literal", xmltv_clean("<![CDATA[Fish & Chips]]>", 100), "Fish & Chips")
    eq(t, "whitespace collapsed", xmltv_clean("  One" + Chr(10) + "   two" + Chr(9) + "three  ", 100), "One two three")
    eq(t, "cut to length", xmltv_clean("abcdefghij", 6), "abc...")
    eq(t, "attr double quotes", xmltv_attr("<programme start=""1"" channel=""a.b"">", "channel"), "a.b")
    eq(t, "attr single quotes", xmltv_attr("<programme channel='x&amp;y'>", "channel"), "x&y")
    eq(t, "attr needs a space before", xmltv_attr("<programme xstart=""1"" start=""2"">", "start"), "2")
    eq(t, "attr missing", xmltv_attr("<programme start=""1"">", "stop"), "")
    eq(t, "child", xmltv_child("<title lang=""en"">Hi</title><desc>D</desc>", "title"), "Hi")
    eq(t, "child not sub-title", xmltv_child("<sub-title>S</sub-title><title>T</title>", "title"), "T")
    eq(t, "child empty element", xmltv_child("<title/>", "title"), "")
end sub

sub testNameKeys(t as object)
    eq(t, "key basic", xmltv_nameKey("BBC One"), "bbcone")
    eq(t, "key tag and quality", xmltv_nameKey("UK: BBC One HD"), "bbcone")
    eq(t, "key pipe tag", xmltv_nameKey("US| ESPN FHD"), "espn")
    eq(t, "key bracket tag", xmltv_nameKey("[FR] TF1 1080p"), "tf1")
    eq(t, "key ampersand", xmltv_nameKey("AT&T SportsNet"), "atandtsportsnet")
    eq(t, "key plus", xmltv_nameKey("Canal+ Sport"), "canalplussport")
    eq(t, "key keeps channel numbers", xmltv_nameKey("Sky Sports 1 HD"), "skysports1")
    eq(t, "key keeps a lone quality word", xmltv_nameKey("HD"), "hd")
    eq(t, "key accents folded", xmltv_nameKey("Télé Québec"), "telequebec")
    eq(t, "key empty", xmltv_nameKey(""), "")
end sub

' The document the parse and chunk tests read.
function sampleXmltv() as string
    q = Chr(34)
    nl = Chr(10)
    x = "<?xml version=" + q + "1.0" + q + " encoding=" + q + "UTF-8" + q + "?>" + nl
    x = x + "<!DOCTYPE tv SYSTEM " + q + "xmltv.dtd" + q + ">" + nl
    x = x + "<tv generator-info-name=" + q + "test" + q + ">" + nl
    x = x + "  <channel id=" + q + "bbc1.uk" + q + "><display-name lang=" + q + "en" + q + ">BBC One</display-name><icon src=" + q + "http://logo/a.png" + q + "/></channel>" + nl
    x = x + "  <channel id=" + q + "sky1" + q + ">" + nl + "    <display-name>Sky Sports 1 HD</display-name>" + nl + "  </channel>" + nl
    x = x + "  <channel id=" + q + "nope" + q + "><display-name>Not Ours</display-name></channel>" + nl
    ' bbc1: an hour with an entity title and a two-line description
    x = x + "  <programme start=" + q + "20240101100000 +0000" + q + " stop=" + q + "20240101110000 +0000" + q + " channel=" + q + "bbc1.uk" + q + ">" + nl
    x = x + "    <title lang=" + q + "en" + q + ">News &amp; Weather</title>" + nl
    x = x + "    <desc>The latest" + nl + "   headlines.</desc>" + nl + "  </programme>" + nl
    ' bbc1: no stop (ends when the next one starts), CDATA title
    x = x + "  <programme start=" + q + "20240101110000 +0000" + q + " channel=" + q + "bbc1.uk" + q + "><title><![CDATA[Fish & Chips]]></title></programme>" + nl
    ' bbc1: given in +0100
    x = x + "  <programme start=" + q + "20240101133000 +0100" + q + " stop=" + q + "20240101143000 +0100" + q + " channel=" + q + "bbc1.uk" + q + "><title>Film</title></programme>" + nl
    ' sky1 matches by display name, self-closing title-less programme
    x = x + "  <programme start=" + q + "20240101120000 +0100" + q + " stop=" + q + "20240101130000 +0100" + q + " channel=" + q + "sky1" + q + "><title>Match</title></programme>" + nl
    x = x + "  <programme start=" + q + "20240101130000 +0100" + q + " stop=" + q + "20240101140000 +0100" + q + " channel=" + q + "sky1" + q + "/>" + nl
    ' not kept: another channel, outside the window, stop before start, unreadable start
    x = x + "  <programme start=" + q + "20240101100000 +0000" + q + " stop=" + q + "20240101110000 +0000" + q + " channel=" + q + "nope" + q + "><title>Skip</title></programme>" + nl
    x = x + "  <programme start=" + q + "20231201100000 +0000" + q + " stop=" + q + "20231201110000 +0000" + q + " channel=" + q + "bbc1.uk" + q + "><title>Old</title></programme>" + nl
    x = x + "  <programme start=" + q + "20240101150000 +0000" + q + " stop=" + q + "20240101140000 +0000" + q + " channel=" + q + "bbc1.uk" + q + "><title>Backwards</title></programme>" + nl
    x = x + "  <programme start=" + q + "soon" + q + " stop=" + q + "20240101140000 +0000" + q + " channel=" + q + "bbc1.uk" + q + "><title>Bad</title></programme>" + nl
    ' bbc1: the last programme has no stop: one hour
    x = x + "  <programme start=" + q + "20240101150000 +0000" + q + " channel=" + q + "bbc1.uk" + q + "><title>Late</title></programme>" + nl
    x = x + "</tv>" + nl
    return x
end function

function newSampleParser() as object
    ' Ids match case-insensitively; sky1 is only reachable through its name.
    p = xmltv_newParser({ "BBC1.UK": true }, 1704060000, 1704200000)
    p.nameKeys = {}
    p.nameKeys[xmltv_nameKey("UK: Sky Sports 1")] = true
    return p
end function

sub testParse(t as object)
    p = newSampleParser()
    xmltv_feed(p, sampleXmltv())
    res = xmltv_finish(p)
    eq(t, "parse ok", res.ok, true)
    eq(t, "channels seen", p.channels, 3)
    eq(t, "sky1 matched by name", p.byName.Lookup("sky1"), "skysports1")
    bbc = res.data.Lookup("bbc1.uk")
    ok(t, "bbc kept", type(bbc) = "roArray")
    if type(bbc) <> "roArray" then return
    eq(t, "bbc count", bbc.Count(), 4)
    eq(t, "title entity", bbc[0].title, "News & Weather")
    eq(t, "desc collapsed", bbc[0].desc, "The latest headlines.")
    eq(t, "first start", bbc[0].start, 1704103200)
    eq(t, "first stop", bbc[0].stop, 1704106800)
    eq(t, "cdata title", bbc[1].title, "Fish & Chips")
    eq(t, "inferred stop", bbc[1].stop, 1704112200)
    eq(t, "offset start", bbc[2].start, 1704112200)
    eq(t, "last gets an hour", bbc[3].stop - bbc[3].start, 3600)
    sky = res.data.Lookup("sky1")
    ok(t, "sky kept", type(sky) = "roArray")
    if type(sky) = "roArray" then
        eq(t, "sky count", sky.Count(), 2)
        eq(t, "sky utc", sky[0].start, 1704106800)
        eq(t, "self-closing has empty title", sky[1].title, "")
    end if
    isInvalid(t, "other channel dropped", res.data.Lookup("nope"))
    eq(t, "skipped bad times", p.skipped, 2)

    ' Without name keys only ids count.
    p2 = xmltv_newParser({ "bbc1.uk": true }, 1704060000, 1704200000)
    xmltv_feed(p2, sampleXmltv())
    res2 = xmltv_finish(p2)
    isInvalid(t, "no name match without keys", res2.data.Lookup("sky1"))

    ' A narrow window keeps only overlapping programmes.
    p3 = xmltv_newParser({ "bbc1.uk": true }, 1704106800, 1704110400)
    xmltv_feed(p3, sampleXmltv())
    res3 = xmltv_finish(p3)
    eq(t, "window keeps overlap only", res3.data["bbc1.uk"].Count(), 1)
    eq(t, "window programme", res3.data["bbc1.uk"][0].title, "Fish & Chips")

    ' take() hands out batches; finish returns the rest.
    p4 = newSampleParser()
    xmltv_feed(p4, sampleXmltv())
    eq(t, "count before take", p4.count, 5)
    taken = xmltv_take(p4)
    eq(t, "taken bbc", taken["bbc1.uk"].Count(), 3)
    eq(t, "count after take", p4.count, 0)
    rest = xmltv_finish(p4)
    eq(t, "finish has the held one", rest.data["bbc1.uk"].Count(), 1)
end sub

' Every split point gives the same result as one feed.
sub testChunks(t as object)
    doc = sampleXmltv()
    one = newSampleParser()
    xmltv_feed(one, doc)
    want = FormatJson(xmltv_finish(one).data)
    for each size in [1, 2, 3, 7, 16, 61, 500]
        p = newSampleParser()
        i = 1
        while i <= Len(doc)
            xmltv_feed(p, Mid(doc, i, size))
            i = i + size
        end while
        res = xmltv_finish(p)
        eq(t, "chunk " + size.ToStr() + " ok", res.ok, true)
        eq(t, "chunk " + size.ToStr() + " same data", FormatJson(res.data), want)
    end for
end sub

sub testErrors(t as object)
    p = xmltv_newParser({}, 0, 2147483647)
    xmltv_feed(p, Chr(31) + "garbage")
    res = xmltv_finish(p)
    eq(t, "gzip refused", res.ok, false)
    eq(t, "gzip code", res.error.code, "gzip")

    p = xmltv_newParser({}, 0, 2147483647)
    xmltv_feed(p, "<html><body>Not found</body></html>")
    res = xmltv_finish(p)
    eq(t, "not xmltv", res.error.code, "format")

    p = xmltv_newParser({ a: true }, 0, 2147483647)
    xmltv_feed(p, "<tv><programme start=""20240101100000"" stop=""20240101110000"" channel=""a""><title>X</title></programme>")
    res = xmltv_finish(p)
    eq(t, "cut off", res.error.code, "parse")

    p = xmltv_newParser({ a: true }, 0, 2147483647)
    xmltv_feed(p, "<tv>")
    xmltv_feed(p, "</t")
    xmltv_feed(p, "v>")
    res = xmltv_finish(p)
    eq(t, "empty guide is fine", res.ok, true)
end sub
