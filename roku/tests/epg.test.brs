' @libs: Util.brs Model.brs Cache.brs Http.brs Xmltv.brs Epg.brs
' Tests for lib/Epg.brs: guide window maths, grid cells and navigation, now/next, catch-up
' eligibility, XMLTV addresses, and the worker ops against files in tmp: (an XMLTV ingest read in
' small chunks, provider listings through a fake fetcher and their 6-hour cache).

sub Main()
    t = newTest()
    m.epgNoFileSystem = true
    testWindow(t)
    testCells(t)
    testNavigation(t)
    testProgrammes(t)
    testCatchUp(t)
    testUrls(t)
    testLines(t)
    testIngest(t)
    testListings(t)
    testShift(t)
    finish(t)
end sub

' M3U tvg-shift moves a channel's guide times (hours, signed, fractional, comma decimals).
sub testShift(t as object)
    eq(t, "shift +1", epg_shiftSecs("+1"), 3600)
    eq(t, "shift -2", epg_shiftSecs("-2"), -7200)
    eq(t, "shift comma", epg_shiftSecs("0,5"), 1800)
    eq(t, "shift junk", epg_shiftSecs("abc"), 0)
    eq(t, "shift too far", epg_shiftSecs("25"), 0)
    eq(t, "shift none", epg_shiftSecs(invalid), 0)
    moved = epg_shift([{ start: 100, stop: 200, title: "A" }], 3600)
    eq(t, "shifted start", moved[0].start, 3700)
    eq(t, "shifted stop", moved[0].stop, 3800)
end sub

' 1704106800 is 2024-01-01 11:00:00 UTC.
sub testWindow(t as object)
    base = 1704106800
    eq(t, "slot floor utc", epg_slotFloor(base + 1799, 0), base + 1800 - 1800)
    eq(t, "slot floor on boundary", epg_slotFloor(base + 1800, 0), base + 1800)
    ' +05:45: 11:00 UTC is 16:45 local, whose half hour starts at 16:30 local = 10:45 UTC.
    eq(t, "slot floor +05:45", epg_slotFloor(base, 20700), base - 900)
    ' -03:30: 11:00 UTC is 07:30 local, a boundary.
    eq(t, "slot floor -03:30", epg_slotFloor(base, -12600), base)
    eq(t, "slot floor -03:30 inside", epg_slotFloor(base + 600, -12600), base)
    w = epg_windowAt(base + 1000, 3, 0)
    eq(t, "window from", w.from, base)
    eq(t, "window to", w.to, base + 3 * 3600)
    w = epg_window(base, 2)
    eq(t, "device window spans the hours", w.to - w.from, 7200)
    ok(t, "device window starts at or before now", w.from <= base and base - w.from < 1800)
    d = epg_dataWindow(base)
    eq(t, "data from", d.from, base - 86400)
    eq(t, "data to", d.to, base + 3 * 86400)
end sub

function prog(s as integer, e as integer, title as string) as object
    return { start: s, stop: e, title: title, desc: "" }
end function

sub testCells(t as object)
    h = 3600
    b = 1704103200 ' 10:00 UTC
    list = [prog(b, b + h, "A"), prog(b + h, b + 2 * h + 1800, "B"), prog(b + 3 * h, b + 3 * h + 1200, "C")]
    cells = epg_cells(list, b + 1800, b + 4 * h, 0)
    eq(t, "cells count", cells.Count(), 6)
    eq(t, "first clipped start", cells[0].s, b + 1800)
    eq(t, "first keeps its programme", cells[0].p.title, "A")
    eq(t, "second whole", cells[1].e, b + 2 * h + 1800)
    isInvalid(t, "gap is filler", cells[2].p)
    eq(t, "gap span", cells[2].e - cells[2].s, 1800)
    eq(t, "short programme", cells[3].p.title, "C")
    eq(t, "gap to the slot boundary", cells[4].e, b + 3 * h + 1800)
    eq(t, "last gap ends at to", cells[5].e, b + 4 * h)

    ' Overlaps are trimmed, programmes past `to` are clipped.
    over = [prog(b, b + h, "A"), prog(b + 1800, b + 2 * h, "B"), prog(b + 2 * h, b + 9 * h, "Long")]
    cells = epg_cells(over, b, b + 3 * h, 0)
    eq(t, "overlap count", cells.Count(), 3)
    eq(t, "overlap trimmed start", cells[1].s, b + h)
    eq(t, "long clipped", cells[2].e, b + 3 * h)

    ' Nothing loaded: all filler, one per half hour, aligned to local slots.
    cells = epg_cells(invalid, b + 600, b + h + 600, 0)
    eq(t, "empty row cells", cells.Count(), 3)
    eq(t, "empty row first", cells[0].e, b + 1800)
    eq(t, "empty row last", cells[2].s, b + h)

    eq(t, "cellAt inside", epg_cellAt(epg_cells(list, b, b + 4 * h, 0), b + h + 10), 1)
    eq(t, "cellAt boundary goes right", epg_cellAt(epg_cells(list, b, b + 4 * h, 0), b + h), 1)
    eq(t, "cellAt before", epg_cellAt(epg_cells(list, b, b + 4 * h, 0), b - 50), 0)
    eq(t, "cellAt after", epg_cellAt(epg_cells(list, b, b + 4 * h, 0), b + 9 * h), 5)
    eq(t, "cellAt none", epg_cellAt([], b), -1)
end sub

sub testNavigation(t as object)
    v = 1704103200 ' view 10:00 - 12:00
    span = 7200
    lo = v - 86400
    hi = v + 86400
    eq(t, "follow: inside stays", epg_followView(v, span, v + 1800, v + 3600, lo, hi, 0), v)
    eq(t, "follow: right of view", epg_followView(v, span, v + span + 600, v + span + 3000, lo, hi, 0), v + span)
    eq(t, "follow: barely shown on the right", epg_followView(v, span, v + span - 300, v + span + 1800, lo, hi, 0), v + span - 1800)
    eq(t, "follow: short but whole on the right stays", epg_followView(v, span, v + span - 1200, v + span - 600, lo, hi, 0), v)
    eq(t, "follow: left of view", epg_followView(v, span, v - 3600, v - 1800, lo, hi, 0), v - 3600)
    eq(t, "follow: barely shown on the left", epg_followView(v, span, v - 5400, v + 300, lo, hi, 0), v - 5400)
    eq(t, "follow: long overlap stays", epg_followView(v, span, v - 3600, v + 3600, lo, hi, 0), v)
    eq(t, "follow: clamped low", epg_followView(v, span, lo - 9000, lo - 3600, lo, hi, 0), lo)
    eq(t, "follow: clamped high", epg_followView(v, span, hi + 9000, hi + 9900, lo, hi, 0), hi)

    eq(t, "scroll: visible stays", epg_scrollTop(3, 0, 7, 50), 0)
    eq(t, "scroll: below", epg_scrollTop(7, 0, 7, 50), 1)
    eq(t, "scroll: above", epg_scrollTop(4, 6, 7, 50), 4)
    eq(t, "scroll: jump to end", epg_scrollTop(49, 0, 7, 50), 43)
    eq(t, "scroll: short list", epg_scrollTop(2, 0, 7, 3), 0)
    eq(t, "scroll: clamps to the end", epg_scrollTop(10, 40, 7, 12), 5)
end sub

sub testProgrammes(t as object)
    n = 1704106800
    list = [prog(n - 3600, n - 600, "Before"), prog(n - 600, n + 1200, "Now"), prog(n + 1200, n + 3000, "Next"), prog(n + 3000, n + 6000, "Later")]
    nn = epg_nowNextOf(list, n)
    eq(t, "now", nn.now.title, "Now")
    eq(t, "next", nn.next.title, "Next")
    nn = epg_nowNextOf([prog(n + 600, n + 1200, "Soon")], n)
    isInvalid(t, "nothing on", nn.now)
    eq(t, "next without now", nn.next.title, "Soon")
    nn = epg_nowNextOf([], n)
    isInvalid(t, "empty now", nn.now)
    isInvalid(t, "empty next", nn.next)

    ok(t, "progress a third", Abs(epg_progress(list[1], n) - 0.3333) < 0.001)
    eq(t, "progress before", epg_progress(list[2], n), 0)
    eq(t, "progress after", epg_progress(list[0], n), 1)
    eq(t, "progress invalid", epg_progress(invalid, n), 0)

    eq(t, "when past", epg_when(list[0], n), "past")
    eq(t, "when now", epg_when(list[1], n), "now")
    eq(t, "when future", epg_when(list[2], n), "future")
    eq(t, "when ends now is past", epg_when(prog(n - 60, n, "x"), n), "past")

    norm = epg_normalize([
        { start: "1704110400", stop: 1704114000, title: "B", desc: invalid },
        { start: 1704106800, stop: 1704110400, title: 5 },
        { start: 1704106800, stop: 1704108000, title: "dup" },
        { start: 1704120000, stop: 1704110000, title: "backwards" },
        "junk"
    ])
    eq(t, "normalize count", norm.Count(), 2)
    eq(t, "normalize sorted", norm[0].start, 1704106800)
    eq(t, "normalize text title", norm[0].title, "5")
    eq(t, "normalize desc", norm[1].desc, "")
    eq(t, "between", epg_between(list, n, n + 3000).Count(), 2)
end sub

sub testCatchUp(t as object)
    n = 1704106800
    archive = { id: "c", archive: true, archiveDays: 2 }
    hourly = { id: "c", archive: true, archiveDays: 1, archiveHours: 3 }
    ok(t, "hour window keeps 2 h", epg_canCatchUp(hourly, { start: u_nowSec() - 7200, stop: u_nowSec() - 3600 }, u_nowSec()))
    ok(t, "hour window refuses 10 h", not epg_canCatchUp(hourly, { start: u_nowSec() - 36000, stop: u_nowSec() - 34200 }, u_nowSec()))
    plain = { id: "c", archive: false, archiveDays: 0 }
    unknownDays = { id: "c", archive: "1", archiveDays: 0 }
    past = prog(n - 7200, n - 3600, "p")
    airing = prog(n - 600, n + 600, "a")
    future = prog(n + 600, n + 1200, "f")
    old = prog(n - 3 * 86400, n - 3 * 86400 + 1800, "o")
    edge = prog(n - 2 * 86400, n - 2 * 86400 + 1800, "e")
    eq(t, "catch-up past", epg_canCatchUp(archive, past, n), true)
    eq(t, "catch-up airing (from the start)", epg_canCatchUp(archive, airing, n), true)
    eq(t, "no catch-up for the future", epg_canCatchUp(archive, future, n), false)
    eq(t, "no catch-up past the archive", epg_canCatchUp(archive, old, n), false)
    eq(t, "catch-up at the archive edge", epg_canCatchUp(archive, edge, n), true)
    eq(t, "no archive", epg_canCatchUp(plain, past, n), false)
    eq(t, "unknown archive length", epg_canCatchUp(unknownDays, old, n), true)
    eq(t, "no programme", epg_canCatchUp(archive, invalid, n), false)
end sub

sub testUrls(t as object)
    s = { id: "s", type: "m3u", epgUrl: " http://a/guide.xml , ftp://no, https://b/g.xml,http://a/guide.xml" }
    eqJson(t, "m3u urls", epg_xmltvUrls(s), ["http://a/guide.xml", "https://b/g.xml"])
    eqJson(t, "no url", epg_xmltvUrls({ id: "s", type: "m3u", epgUrl: "" }), [])
    x = { id: "x", type: "xtream", epgUrl: "", server: "tv.example:8080/", username: " me ", password: "a&b", xtreamXmltv: true }
    eqJson(t, "xtream xmltv.php", epg_xmltvUrls(x), ["http://tv.example:8080/xmltv.php?username=me&password=a%26b"])
    x.xtreamXmltv = false
    eqJson(t, "xtream off", epg_xmltvUrls(x), [])
    x.epgUrl = "https://own/guide.xml"
    eqJson(t, "own url wins", epg_xmltvUrls(x), ["https://own/guide.xml"])
    ok(t, "url key differs", epg_urlKey(["http://a"]) <> epg_urlKey(["http://b"]))
    eq(t, "url key stable", epg_urlKey(["http://a"]), epg_urlKey(["http://a"]))
    ok(t, "url key hides the address", Instr(1, epg_urlKey(["http://user:pass@a"]), "pass") = 0)
end sub

sub testLines(t as object)
    list = [prog(100, 200, "One"), { start: 200, stop: 300, title: "Two", desc: "D" }]
    text = epg_formatLines(list)
    back = epg_parseLines(text)
    eq(t, "lines count", back.Count(), 2)
    eq(t, "lines start", back[1].start, 200)
    eq(t, "lines desc", back[1].desc, "D")
    eq(t, "lines empty desc", back[0].desc, "")
    eq(t, "lines empty", epg_parseLines("").Count(), 0)
end sub

' "YYYYMMDDHHMMSS +0000" for a unix time.
function xmltvTime(sec as integer) as string
    dt = CreateObject("roDateTime")
    dt.FromSeconds(sec)
    return dt.GetYear().ToStr() + u_pad2(dt.GetMonth()) + u_pad2(dt.GetDayOfMonth()) + u_pad2(dt.GetHours()) + u_pad2(dt.GetMinutes()) + u_pad2(dt.GetSeconds()) + " +0000"
end function

' A catalog with three channels: one with a tvg-id, one only matchable by name, one with no guide.
sub writeCatalog(sourceId as string)
    w = cache_beginSync(sourceId)
    cache_putGroups(w, "live", [mdl_group("g1", "News", 3, "live")])
    cache_putItems(w, "live", 0, [
        mdl_channel({ id: "c1", name: "BBC One HD", epgId: "BBC1.uk", archive: true, archiveDays: 1 }),
        mdl_channel({ id: "c2", name: "UK | Sky Sports 1", epgId: "" }),
        mdl_channel({ id: "c3", name: "Nothing TV", epgId: "none.id" })
    ])
    cache_commit(w, { live: 3, movie: 0, series: 0 })
end sub

sub testIngest(t as object)
    sourceId = "epgtest"
    cache_clearSource(sourceId)
    writeCatalog(sourceId)
    now = u_nowSec()
    slot = now - (now mod 1800)
    q = Chr(34)
    x = "<?xml version=" + q + "1.0" + q + "?>" + Chr(10) + "<tv>" + Chr(10)
    x = x + "<channel id=" + q + "bbc1.uk" + q + "><display-name>BBC One</display-name></channel>" + Chr(10)
    x = x + "<channel id=" + q + "sky-s1" + q + "><display-name>Sky Sports 1</display-name></channel>" + Chr(10)
    for i = -60 to 10
        s = slot + i * 1800
        x = x + "<programme start=" + q + xmltvTime(s) + q + " stop=" + q + xmltvTime(s + 1800) + q + " channel=" + q + "bbc1.uk" + q + "><title>B " + i.ToStr() + "</title><desc>About " + Chr(233) + "</desc></programme>" + Chr(10)
        x = x + "<programme start=" + q + xmltvTime(s) + q + " stop=" + q + xmltvTime(s + 1800) + q + " channel=" + q + "sky-s1" + q + "><title>S " + i.ToStr() + "</title></programme>" + Chr(10)
        x = x + "<programme start=" + q + xmltvTime(s) + q + " stop=" + q + xmltvTime(s + 1800) + q + " channel=" + q + "other" + q + "><title>O</title></programme>" + Chr(10)
    end for
    x = x + "</tv>" + Chr(10)
    path = "tmp:/epgtest-guide.xml"
    WriteAsciiFile(path, x)

    m.epgChunkSize = 97
    job = epg_beginIngest(sourceId, now)
    eq(t, "ingest channels to match", job.channelCount, 3)
    reports = { n: 0, last: "", report: countReport }
    res = epg_ingestFile(job, path, reports)
    eq(t, "ingest file ok", res.ok, true)
    ok(t, "parse progress reported", reports.n > 10)
    eq(t, "parse stage", reports.last, "parse")
    ok(t, "two channel files", job.files.Count() = 2)
    committed = epg_commitIngest(job, "k")
    eq(t, "commit ok", committed.ok, true)
    eq(t, "commit channels", committed.data.channels, 2)
    ' 48 (now - 1 day) + 11 programmes per channel, give or take the window edges
    ok(t, "commit programmes", committed.data.programmes >= 110 and committed.data.programmes <= 124)
    m.epgChunkSize = invalid

    m.epgIndexes = invalid
    m.epgMem = invalid
    idx = epg_readIndex(sourceId)
    ok(t, "index read back", idx <> invalid)
    source = { id: sourceId, type: "m3u", epgUrl: "http://guide/x.xml" }
    channels = cache_items(sourceId, "live", 0)
    res = epg_range(source, channels, now - 3600, now + 3600)
    eq(t, "range ok", res.ok, true)
    bbc = res.data.Lookup("c1")
    ok(t, "range by tvg-id", type(bbc) = "roArray")
    if type(bbc) = "roArray" then
        eq(t, "range overlap count", bbc.Count(), 5)
        eq(t, "range sorted", bbc[0].start < bbc[1].start, true)
        eq(t, "range desc kept", bbc[0].desc, "About " + Chr(233))
    end if
    sky = res.data.Lookup("c2")
    ok(t, "range by name", type(sky) = "roArray" and sky.Count() = 5)
    eqJson(t, "range no guide", res.data.Lookup("c3"), [])

    nn = epg_nowNext(source, channels, now)
    ok(t, "nowNext now", nn.data.c1.now <> invalid and nn.data.c1.now.start <= now and nn.data.c1.now.stop > now)
    ok(t, "nowNext next", nn.data.c1.next <> invalid and nn.data.c1.next.start = nn.data.c1.now.stop)
    isInvalid(t, "nowNext nothing", nn.data.c3.now)

    ' Fresh for this address, stale for another.
    ok(t, "fresh index", epg_isFresh(idx, now))
    ok(t, "stale after 12 hours", not epg_isFresh(idx, now + 43200))
    idx.urlKey = epg_urlKey(epg_xmltvUrls(source))
    ok(t, "no ingest needed", not epg_needsIngest(source, now))
    ok(t, "ingest needed for a new address", epg_needsIngest({ id: sourceId, type: "m3u", epgUrl: "http://other/y.xml" }, now))
    ok(t, "no xmltv needs no ingest", not epg_needsIngest({ id: sourceId, type: "m3u", epgUrl: "" }, now))
    res = epg_ingest({ id: sourceId, type: "m3u", epgUrl: "" }, false, invalid)
    eq(t, "ingest without xmltv skips", res.data.skipped, true)

    ' A second generation replaces the first; the old folder goes.
    oldGen = idx.gen
    job = epg_beginIngest(sourceId, now + 5)
    job.gen = "xsecond"
    job.dir = job.root + "/xsecond"
    CreateDirectory(job.dir)
    epg_ingestFile(job, path, invalid)
    epg_commitIngest(job, "k")
    ok(t, "old generation removed", not u_fileExists(cache_epgDir(sourceId) + "/" + oldGen))
    eq(t, "new generation in use", epg_readIndex(sourceId).gen, "xsecond")

    ' A cleared cache reads as no guide.
    cache_deleteTree(cache_epgDir(sourceId) + "/xsecond")
    isInvalid(t, "vanished guide", epg_readIndex(sourceId))

    ' Gzip is refused with its own code.
    ba = CreateObject("roByteArray")
    ba.FromHexString("1f8b0800000000000003")
    ba.WriteFile("tmp:/epgtest-gz.xml")
    job = epg_beginIngest(sourceId, now)
    res = epg_ingestFile(job, "tmp:/epgtest-gz.xml", invalid)
    eq(t, "gzip file", res.error.code, "gzip")
    epg_abortIngest(job)

    ' A cut-off download fails and keeps nothing.
    WriteAsciiFile("tmp:/epgtest-cut.xml", Left(x, Len(x) \ 2))
    job = epg_beginIngest(sourceId, now)
    res = epg_ingestFile(job, "tmp:/epgtest-cut.xml", invalid)
    eq(t, "cut off file", res.error.code, "parse")
    epg_abortIngest(job)
    ok(t, "aborted folder removed", not u_fileExists(job.dir))
    cache_clearSource(sourceId)
end sub

sub countReport(stage as string, done as integer, total as integer)
    m.n = m.n + 1
    m.last = stage
end sub

function fakeFetch(source as object, channel as object) as object
    m.calls = m.calls + 1
    if m.fail = true then return { ok: false, error: { code: "network", message: "down" } }
    n = m.now
    return { ok: true, data: [
        { start: n + 1800, stop: n + 3600, title: "Later " + channel.id, desc: "" },
        { start: n - 1800, stop: n + 1800, title: "On " + channel.id, desc: "" }
    ] }
end function

sub testListings(t as object)
    sourceId = "epglist"
    cache_clearSource(sourceId)
    now = 1704106800
    source = { id: sourceId, type: "xtream", epgUrl: "" }
    channels = [{ id: "1", name: "One" }, { id: "2", name: "Two" }, { id: "3", name: "Three" }]
    fetcher = { calls: 0, now: now, fail: false, fetch: fakeFetch }

    res = epg_range(source, channels, now - 3600, now + 7200, { fetch: false, fetcher: fetcher, now: now })
    eq(t, "cached only: nothing yet", res.data.Count(), 0)
    eq(t, "cached only: no fetch", fetcher.calls, 0)

    res = epg_range(source, channels, now - 3600, now + 7200, { fetch: true, fetchMax: 2, fetcher: fetcher, now: now })
    eq(t, "fetchMax fetches", fetcher.calls, 2)
    eq(t, "fetched two", res.data.Count(), 2)
    eq(t, "listing sorted", res.data["1"][0].title, "On 1")
    isInvalid(t, "third left out", res.data.Lookup("3"))

    res = epg_range(source, channels, now - 3600, now + 7200, { fetcher: fetcher, now: now })
    eq(t, "cache answers the first two", fetcher.calls, 3)
    eq(t, "all three", res.data.Count(), 3)

    res = epg_range(source, channels, now - 3600, now + 7200, { fetcher: fetcher, now: now + 600 })
    eq(t, "cached within 6 hours", fetcher.calls, 3)
    res = epg_range(source, [channels[0]], now, now + 7200, { fetcher: fetcher, now: now + 3700 })
    eq(t, "refetched once the listing ran out", fetcher.calls, 4)

    nn = epg_nowNext(source, [channels[1]], now, { fetcher: fetcher })
    eq(t, "nowNext from listing", nn.data["2"].now.title, "On 2")
    eq(t, "nowNext next from listing", nn.data["2"].next.title, "Later 2")

    fetcher.fail = true
    res = epg_range(source, [{ id: "9", name: "Nine" }], now, now + 3600, { fetcher: fetcher, now: now })
    eqJson(t, "failed fetch reads as no guide", res.data["9"], [])
    calls = fetcher.calls
    epg_range(source, [{ id: "9", name: "Nine" }], now, now + 3600, { fetcher: fetcher, now: now })
    eq(t, "failure not cached", fetcher.calls, calls + 1)

    ok(t, "empty listing fresh for an hour", epg_listingFresh({ at: now, list: [] }, now + 3000))
    ok(t, "empty listing stale after an hour", not epg_listingFresh({ at: now, list: [] }, now + 3700))
    ok(t, "listing stale after 6 hours", not epg_listingFresh({ at: now, list: [prog(now, now + 99999, "x")] }, now + 21600))

    m3u = { id: sourceId, type: "m3u", epgUrl: "" }
    calls = fetcher.calls
    res = epg_range(m3u, channels, now, now + 3600, { fetcher: fetcher, now: now })
    eq(t, "m3u without xmltv has no listings", res.data.Count(), 3)
    eq(t, "m3u never fetches", fetcher.calls, calls)
    cache_clearSource(sourceId)
end sub
