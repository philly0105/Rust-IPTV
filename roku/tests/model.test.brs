' @libs: Util.brs Model.brs
' Tests for lib/Model.brs. The quality cases are the desktop's (src/lib/channelQuality.test.ts).

sub testEnglishGroups(t as object)
    eq(t, "clean superscripts", u_cleanLabel("NETFLIX KIDS " + Chr(&h2074) + Chr(&h1D37) + " " + Chr(&h00B3) + "X"), "NETFLIX KIDS X")
    eq(t, "clean keeps plain", u_cleanLabel("UK | SPORTS"), "UK | SPORTS")
    eq(t, "clean trims separators", u_cleanLabel("TOP MOVIES " + Chr(&h1D2C) + " |"), "TOP MOVIES")
    eq(t, "clean never empties", u_cleanLabel(Chr(&h1D2C)), Chr(&h1D2C))
    ok(t, "uk", mdl_isEnglishGroup("UK | SPORTS"))
    ok(t, "us colon", mdl_isEnglishGroup("US: NEWS"))
    ok(t, "en dash", mdl_isEnglishGroup("EN - ACTION"))
    ok(t, "english word", mdl_isEnglishGroup("SOMALIA ENGLISH SERIES"))
    ok(t, "netflix", mdl_isEnglishGroup("NETFLIX MOVIES"))
    ok(t, "disney superscripts", mdl_isEnglishGroup("DISNEY+ SERIES " + Chr(&h2074) + Chr(&h1D37)))
    ok(t, "4k top", mdl_isEnglishGroup("4K-TOP"))
    ok(t, "not german", not mdl_isEnglishGroup("GERMANY PRIME"))
    ok(t, "not de", not mdl_isEnglishGroup("DE - FILME"))
    ok(t, "not espana", not mdl_isEnglishGroup("ESPA" + Chr(&hD1) + "A SERIES"))
    ok(t, "not pt/br", not mdl_isEnglishGroup("PT/BR SERIE"))
    ok(t, "not arabic", not mdl_isEnglishGroup(Chr(&h0645) + Chr(&h0633)))
    ok(t, "not persian mixed", not mdl_isEnglishGroup("PERSIAN " + Chr(&h0627)))
    ok(t, "not hebrew en kids", not mdl_isEnglishGroup("HEBREW EN KIDS SERIES " + Chr(&h05D0)))
    ok(t, "plain name kept", mdl_isEnglishGroup("Drama"))
    ok(t, "films kept", mdl_isEnglishGroup("Films"))
    ok(t, "not quebec", not mdl_isEnglishGroup("QU" + Chr(&hC9) + "BEC ANIMATION"))
    ok(t, "not turkish", not mdl_isEnglishGroup("TURKISH TV SHOW"))
    ok(t, "not ar live", not mdl_isEnglishGroup("AR| MBC"))
end sub

sub Main()
    t = newTest()
    testEnglishGroups(t)

    ' --- refs ---
    eq(t, "ref", mdl_ref("s1", "live", "42"), "s1|live|42")
    r = mdl_parseRef("s1|episode|a|b")
    eq(t, "parse source", r.sourceId, "s1")
    eq(t, "parse kind", r.kind, "episode")
    eq(t, "parse id keeps pipes", r.id, "a|b")
    isInvalid(t, "parse no id", mdl_parseRef("s1|live|"))
    isInvalid(t, "parse no kind", mdl_parseRef("s1||1"))
    isInvalid(t, "parse no source", mdl_parseRef("|live|1"))
    isInvalid(t, "parse junk", mdl_parseRef("nope"))
    isInvalid(t, "parse invalid", mdl_parseRef(invalid))

    ' --- sources ---
    s = mdl_newSource("xtream")
    eq(t, "new source type", s.type, "xtream")
    ok(t, "new source id", Len(s.id) > 4)
    eq(t, "new source counts", s.counts.live, 0)
    d = mdl_demoSource()
    eq(t, "demo id", d.id, "demo")
    eq(t, "demo type", d.type, "demo")
    ok(t, "stale never synced", mdl_isStale(s, 1000000, 3600))
    s.lastSync = 1000000 - 100
    ok(t, "fresh", not mdl_isStale(s, 1000000, 3600))
    s.lastSync = 1000000 - 7200
    ok(t, "stale old", mdl_isStale(s, 1000000, 3600))

    ' --- items ---
    c = mdl_channel({ id: 12, name: "ESPN HD", num: "7", archive: "1", archiveDays: "3", url: "http://x/1.m3u8" })
    eq(t, "channel id text", c.id, "12")
    eq(t, "channel num", c.num, 7)
    eq(t, "channel archive", c.archive, true)
    eq(t, "channel archiveDays", c.archiveDays, 3)
    eq(t, "channel quality from name", c.quality, "hd")
    eq(t, "channel keeps url", c.url, "http://x/1.m3u8")
    eq(t, "channel logo default", c.logo, "")
    ok(t, "channel no headers", c.headers = invalid)
    c2 = mdl_channel({ id: "1", name: "BBC One", quality: "fhd" })
    eq(t, "channel given quality", c2.quality, "fhd")
    mv = mdl_movie({ id: 5, name: "Sintel", year: 2010, added: "1700000000" })
    eq(t, "movie year text", mv.year, "2010")
    eq(t, "movie added", mv.added, 1700000000)
    ok(t, "movie no url", mv.url = invalid)
    se = mdl_series({ id: "9", name: "Show" })
    eq(t, "series rating", se.rating, "")
    ep = mdl_episode({ id: 3, num: "2", duration: "1500" })
    eq(t, "episode num", ep.num, 2)
    eq(t, "episode duration", ep.duration, 1500)
    eq(t, "episode label", mdl_episodeLabel(1, 2), "S1 E2")
    eq(t, "episode label no season", mdl_episodeLabel(0, 4), "E4")
    ok(t, "watched at 92%", mdl_isWatchedAt(93, 100))
    ok(t, "not watched at 50%", not mdl_isWatchedAt(50, 100))
    group = mdl_group(3, "News", "12", "live")
    eq(t, "group id", group.id, "3")
    eq(t, "group count", group.count, 12)

    ' --- quality ---
    cases = [
        ["UK: Sky Sports 1 FHD", "fhd"],
        ["4K | Sky Cinema", "uhd"],
        ["4K-DE - Das Erste", "uhd"],
        ["[DE-4K] Das Erste", "uhd"],
        ["UK HD | Sky", "hd"],
        ["FULL HD | Sky", "fhd"],
        ["BBC One HD 4K", "uhd"],
        ["Channel 5 SD", "sd"],
        ["Das Erste 1080p", "fhd"],
        ["ZDF HD +", "hd"],
        ["BBC One Full HD", "fhd"],
        ["Sky Sports FULL HD+", "fhd"],
        ["Sky Cinema Ultra HD", "uhd"],
        ["Full Moon HD", "hd"],
        ["Full HD", "fhd"],
        ["ITV 720", "hd"],
        ["Télé ꜰʜᴅ", "fhd"],
        ["Sky Sports 1 H.265", ""],
        ["Film4 +1", ""],
        ["BBC One", ""],
        ["", ""],
        ["NBA: BOSTON CELTICS ᴴᴰ", "hd"],
        ["4K: ESPN ᵁᴴᴰ ³⁸⁴⁰ᴾ", "uhd"],
        ["NF: NETFLIX 01 (FHD@30FPS) EVENTS ONLY", "fhd"],
        ["NBA: BOSTON CELTICS SD", "sd"],
        ["US: NBC 4 (WNBC) NEW YORK (A) ᴿᴬᵂ", ""],
        ["UK: SKY SPORT MAIN EVENT ⁸ᴷ ⁶⁰ᶠᵖˢ", ""],
        ["NEXT | BOS - CELTICS VS BKN - NETS | Tue 27 Oct 18:30 EDT (US) | 8K EXCLUSIVE | US: NBA PASS PPV 1", ""],
        ["NO EVENT STREAMING NOW - | 8K EXCLUSIVE | US: DAZN PPV 1", ""],
        ["Sky 8K EXCLUSIVE HD", "hd"],
        ["Sky 8K", "uhd"],
        ["Sky 8K Demo", "uhd"],
        ["8K | Sky", "uhd"]
    ]
    for each pair in cases
        eq(t, "quality of " + pair[0], mdl_quality(pair[0]), pair[1])
    end for
    eq(t, "quality label", mdl_qualityLabel("uhd"), "4K")
    eq(t, "quality order", mdl_qualityOrder("fhd"), 3)

    ' --- tags ---
    split = mdl_splitTag("US| ESPN HD")
    eq(t, "tag pipe", split.tag, "US")
    eq(t, "tag pipe name", split.name, "ESPN HD")
    eq(t, "tag bracket", mdl_splitTag("[FR] TF1").tag, "FR")
    eq(t, "tag none colon", mdl_splitTag("NCIS: LA").tag, "")
    eq(t, "tag none dash", mdl_splitTag("Sky - Sports F1").tag, "")
    eq(t, "tag dash code", mdl_splitTag("UK - BBC One").tag, "UK")
    eq(t, "tag leading pipe", mdl_splitTag("|DE| ARD").tag, "DE")
    eq(t, "tag year stays", mdl_splitTag("1917 - Film").tag, "")
    eqJson(t, "words", mdl_words("ZDF HD + Öffentlich"), ["zdf", "hd+", "offentlich"])

    finish(t)
end sub
