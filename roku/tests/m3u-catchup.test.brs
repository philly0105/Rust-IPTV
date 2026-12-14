' @libs: Util.brs Model.brs Cache.brs Store.brs Http.brs M3u.brs
' Tests for the M3U catch-up URL builder in lib/M3u.brs against the desktop's shared cases
' (tests/fixtures/m3u/catchup-url-cases.json is a copy of fixtures/catchup-url-cases.json, which
' crates/iptv-core/src/catchup/m3u.rs and src/features/live/lib/catchup.ts also run), plus the
' template tokens.

sub Main()
    t = newTest()
    m.m3uNoNative = true

    ' The cases hold times in milliseconds, past what ParseJson keeps exactly here: drop the "000"
    ' of every time (the only numbers ending in "000,") to read seconds.
    cases = ParseJson(ReadAsciiFile("pkg:/tests/fixtures/m3u/catchup-url-cases.json").Replace("000,", ","))
    ok(t, "cases load", type(cases) = "roArray" and cases.Count() >= 10)
    for each c in cases
        ' Override cases describe the channel after the source's override; the Roku channel has no
        ' overrides, so it builds from that effective channel.
        archive = c.archive
        catchup = c.catchup
        if type(c.effective) = "roAssociativeArray" then
            archive = c.effective.archive
            catchup = c.effective.catchup
        end if
        channel = { url: c.url, archive: archive }
        if type(catchup) = "roAssociativeArray" then channel.catchup = { type: u_str(catchup.type), source: u_str(catchup.source) }
        got = m3u_catchupUrl(channel, u_num(c.start), u_num(c["end"]), u_num(c.now))
        want = ""
        if u_isString(c.expected) then want = c.expected
        eq(t, c.name, got, want)
    end for

    ' Type aliases (catchup_aliases_are_usable).
    eq(t, "timeshift is shift", m3u_catchupKind(" TimeShift "), "shift")
    eq(t, "flussonic-hls", m3u_catchupKind("flussonic-hls"), "flussonic")
    eq(t, "flussonic-ts", m3u_catchupKind("flussonic-ts"), "flussonic")
    eq(t, "fs", m3u_catchupKind("fs"), "flussonic")
    eq(t, "vod is not usable", m3u_catchupKind("vod"), "")
    eq(t, "empty is not usable", m3u_catchupKind(""), "")

    ' Template tokens.
    s = 1791712800
    e = s + 5400
    n = s + 7200
    eq(t, "utc tokens", m3u_fillTemplate("{utc}-{utcend}-{lutc}", s, e, n), "1791712800-1791718200-1791720000")
    eq(t, "dollar tokens", m3u_fillTemplate("${start}/${timestamp}/{end}/{now}", s, e, n), "1791712800/1791720000/1791718200/1791720000")
    eq(t, "date letters", m3u_fillTemplate("{Y}{m}{d}-{H}{M}{S}", s, e, n), "20261011-100000")
    eq(t, "formatted time", m3u_fillTemplate("{utc:Y-m-d:H-M}|{utcend:H:M}", s, e, n), "2026-10-11:10-00|11:30")
    eq(t, "duration and offset", m3u_fillTemplate("{duration}/{duration:60}/{offset}/{offset:60}", s, e, n), "5400/90/7200/120")
    eq(t, "bad unit stays", m3u_fillTemplate("{duration:x}", s, e, n), "{duration:x}")
    eq(t, "unknown token stays", m3u_fillTemplate("a{foo}b${bar}c", s, e, n), "a{foo}b${bar}c")
    eq(t, "unclosed brace", m3u_fillTemplate("x{utc", s, e, n), "x{utc")
    eq(t, "nested brace", m3u_fillTemplate("{{utc}}", s, e, n), "{1791712800}")
    eq(t, "lower-case y is not a date letter", m3u_fillTemplate("{y}", s, e, n), "{y}")
    eq(t, "case-insensitive names", m3u_fillTemplate("{UTC}", s, e, n), "1791712800")
    eq(t, "format utc", m3u_formatUtc(0, "Y-m-d H:M:S"), "1970-01-01 00:00:00")
    eq(t, "leading int", m3u_leadingInt(" 60abc"), 60)
    eq(t, "no leading int", m3u_leadingInt("abc"), 0)

    ' Modes.
    eq(t, "short programme still 60 s", m3u_catchupUrl({ url: "http://fs.example/ch1/index.m3u8", archive: true, catchup: { type: "flussonic", source: "" } }, s, s + 10, n), "http://fs.example/ch1/index-1791712800-60.m3u8")
    eq(t, "flussonic without a list name", m3u_catchupUrl({ url: "http://fs.example/ch1/.m3u8", archive: true, catchup: { type: "flussonic", source: "" } }, s, e, n), "http://fs.example/ch1/index-1791712800-5400.m3u8")
    eq(t, "no archive flag", m3u_catchupMode({ url: "http://h/x", catchup: { type: "shift" } }), "")
    eq(t, "default with an http source", m3u_catchupMode({ url: "rtmp://h/x", archive: true, catchup: { type: "default", source: "https://arc/{utc}" } }), "template")
    eq(t, "default with a relative source on rtmp", m3u_catchupMode({ url: "rtmp://h/x", archive: true, catchup: { type: "default", source: "?utc={utc}" } }), "")

    finish(t)
end sub
