' @libs: Util.brs Model.brs Strings.brs Live.brs
' Tests for lib/Live.brs: the pure logic of LiveScreen and PlayerView.

sub testSearchTitle(t as object)
    eq(t, "prefix and year", live_searchTitle("EN - Wolf Moon Rising  (2025)"), "Wolf Moon Rising")
    eq(t, "4k prefix", live_searchTitle("4K-TOP - Sisu: Road to Revenge (2025)"), "Sisu: Road to Revenge")
    eq(t, "plain", live_searchTitle("Heat"), "Heat")
    eq(t, "pipe prefix", live_searchTitle("UK | Top Gear"), "Top Gear")
end sub

sub testVodControls(t as object)
    eq(t, "hms minutes", live_hms(125), "2:05")
    eq(t, "hms hours", live_hms(3723), "1:02:03")
    eq(t, "hms negative", live_hms(-4), "0:00")
    eq(t, "seek forward", live_seekTarget(100, 30, 1000), 130)
    eq(t, "seek before start", live_seekTarget(5, -10, 1000), 0)
    eq(t, "seek near end", live_seekTarget(990, 30, 1000), 995)
    eq(t, "seek unknown length", live_seekTarget(990, 30, 0), 1020)
end sub

sub testRelay(t as object)
    cfg = { url: "http://r", key: "k", sourceId: "s1" }
    ok(t, "relay movie", live_relayApplies(cfg, "s1", "vod", "movie"))
    ok(t, "relay episode", live_relayApplies(cfg, "s1", "vod", "episode"))
    ok(t, "relay not live", not live_relayApplies(cfg, "s1", "live", "live"))
    ok(t, "relay not catchup", not live_relayApplies(cfg, "s1", "catchup", "live"))
    ok(t, "relay other source", not live_relayApplies(cfg, "s2", "vod", "movie"))
    ok(t, "relay empty config", not live_relayApplies({}, "s1", "vod", "movie"))
    ok(t, "relay invalid config", not live_relayApplies(invalid, "s1", "vod", "movie"))
    ok(t, "relay no url", not live_relayApplies({ sourceId: "s1" }, "s1", "vod", "movie"))
    ok(t, "relay empty source", not live_relayApplies({ url: "u", sourceId: "" }, "", "vod", "movie"))
    eq(t, "relay mode default", live_relayMode({}, "s1|movie|1"), "copy")
    eq(t, "relay mode remembered", live_relayMode({ "s1|movie|1": true }, "s1|movie|1"), "compat")
    eq(t, "relay mode invalid set", live_relayMode(invalid, "x"), "copy")
    ok(t, "direct on network", live_relayDirectOk("network"))
    ok(t, "direct on unsupported", live_relayDirectOk("unsupported"))
    ok(t, "no direct on auth", not live_relayDirectOk("auth"))
    ok(t, "ended early", live_relayEndedEarly(1000, 6000))
    ok(t, "ended at end", not live_relayEndedEarly(5950, 6000))
    ok(t, "ended unknown length", not live_relayEndedEarly(10, 0))
end sub

sub Main()
    t = newTest()
    testRelay(t)
    testVodControls(t)
    testSearchTitle(t)

    ' --- strings ---
    eq(t, "own string", live_t("live.favorites"), "Favorites")
    eq(t, "falls back to str_t", live_t("common.retry"), "Try again")
    eq(t, "missing key shows key", live_t("live.nope"), "live.nope")
    eq(t, "fill", live_f("toast.favAdded", { name: "BBC One" }), "Added BBC One to favorites")
    for each k in live_strings()
        ok(t, "string not empty " + k, live_strings()[k] <> "")
    end for

    ' --- groups column ---
    groups = [{ id: "10", name: "News", count: 3, index: 0 }, { id: "11", name: "Sports", count: 5, index: 1 }]
    col = live_groupColumn(groups, 2, 0)
    eq(t, "column size", col.Count(), 4)
    eq(t, "favorites first", col[0].id, "@fav")
    eq(t, "favorites count", col[0].count, 2)
    eq(t, "recent second", col[1].id, "@recent")
    ok(t, "recent special", col[1].special)
    eq(t, "group after", col[2].name, "News")
    eq(t, "group index", col[3].index, 1)
    ok(t, "group not special", not col[3].special)
    eq(t, "column index", live_columnIndex(col, "11"), 3)
    eq(t, "column index missing", live_columnIndex(col, "zz"), -1)
    col2 = live_groupColumn([{ id: 7, name: "Kids", count: "4" }], 0, 0)
    eq(t, "group without index uses position", col2[2].index, 0)
    eq(t, "group id as text", col2[2].id, "7")
    eq(t, "group count as number", col2[2].count, 4)
    ok(t, "special ids", live_isSpecial("@fav") and live_isSpecial("@recent") and not live_isSpecial("10"))

    ' --- entries ---
    entries = [{ r: "s1|live|a", n: "A", g: 1 }, { r: "s2|live|b", n: "B" }, { r: "s1|movie|m", n: "M" }, { r: "s1|live|c", n: "C", g: 0 }, { r: "s1|live|d", n: "D", g: 1 }, { r: "s1|live|e", n: "E", g: 9 }]
    mine = live_sourceEntries(entries, "s1", "live")
    eq(t, "source entries", mine.Count(), 4)
    eqJson(t, "entry ids", live_entryIds(mine), ["a", "c", "d", "e"])
    eqJson(t, "entry refs", live_entryRefs(mine), [{ g: 1, id: "a" }, { g: 0, id: "c" }, { g: 1, id: "d" }, { g: 9, id: "e" }])
    eqJson(t, "entry ref without hint", live_entryRefs([{ r: "s2|live|b", n: "B" }]), [{ id: "b" }])

    ' --- paging ---
    ok(t, "background fill", live_needsPage(100, 5000, 0, -1))
    ok(t, "done when all loaded", not live_needsPage(300, 300, 0, -1))
    ok(t, "past the fill waits", not live_needsPage(2000, 5000, 10, -1))
    ok(t, "focus near the end loads", live_needsPage(2000, 5000, 1970, -1))
    ok(t, "a focus target loads", live_needsPage(2000, 5000, 0, 3000))
    eqJson(t, "small list plays whole", live_playWindow(10, 3, 2000), { first: 0, last: 9 })
    eqJson(t, "window around", live_playWindow(10000, 5000, 2000), { first: 4000, last: 5999 })
    eqJson(t, "window at the start", live_playWindow(10000, 10, 2000), { first: 0, last: 1999 })
    eqJson(t, "window at the end", live_playWindow(10000, 9990, 2000), { first: 8000, last: 9999 })
    eqJson(t, "group hints distinct, in range", live_groupHints(mine, 3), [1, 0])
    wanted = live_idSet(["a", "c", "d"])
    found = {}
    eq(t, "collect group 1", live_collect([{ id: "a", name: "A" }, { id: "x" }, { id: "d", name: "D" }], wanted, found, 1), 2)
    eq(t, "collect stamps group index", found["a"].groupIndex, 1)
    eq(t, "collect again adds nothing", live_collect([{ id: "a" }], wanted, found, 0), 0)
    eq(t, "collect keeps first copy", found["a"].groupIndex, 1)
    live_collect([{ id: "c", name: "C" }], wanted, found, 0)
    ordered = live_orderByEntries(["a", "c", "d", "gone"], found)
    eq(t, "ordered count", ordered.Count(), 3)
    eq(t, "ordered first", ordered[0].id, "a")
    eq(t, "ordered second", ordered[1].id, "c")

    ' --- quality ---
    items = [{ id: "1", quality: "sd" }, { id: "2", quality: "hd" }, { id: "3", quality: "" }, { id: "4", quality: "uhd" }, { id: "5", quality: "fhd" }]
    eq(t, "quality all", live_filterQuality(items, "all").Count(), 5)
    eq(t, "quality invalid", live_filterQuality(items, invalid).Count(), 5)
    hd = live_filterQuality(items, "hd")
    eq(t, "quality hd keeps untagged", hd.Count(), 4)
    eq(t, "quality hd drops sd", hd[0].id, "2")
    eq(t, "quality uhd", live_filterQuality(items, "uhd").Count(), 2)

    ' --- rows ---
    ch = { id: "9", name: "News HD", num: 12, logo: "http://x/l.png", quality: "hd", archive: true }
    now = { start: 1000, stop: 2000, title: "Evening news" }
    row = live_rowFields(ch, { fav: true, locked: false }, now, 1500)
    eq(t, "row title", row.title, "News HD")
    eq(t, "row num", row.num, "12")
    eq(t, "row logo", row.HDPosterUrl, "http://x/l.png")
    ok(t, "row fav", row.fav)
    ok(t, "row not locked", not row.locked)
    ok(t, "row not playing", not row.playing)
    ok(t, "row archive", row.archive)
    eq(t, "row now", row.description, "Evening news")
    eq(t, "row progress", row.nowProgress, 0.5)
    row = live_rowFields({ id: "1", name: "X", num: 0 }, {}, invalid, 0)
    eq(t, "row no num", row.num, "")
    eq(t, "row no now", row.description, "")
    eq(t, "row no progress", row.nowProgress, 0)
    eq(t, "progress before start", live_progressOf(now, 900), 0)
    eq(t, "progress after end", live_progressOf(now, 2100), 1)
    eq(t, "progress no times", live_progressOf({ start: 0, stop: 0 }, 5), 0)
    eq(t, "progress invalid", live_progressOf(invalid, 5), 0)
    eq(t, "left text", live_leftText(now, 1500), "9 min left")
    eq(t, "left text rounds up", live_leftText(now, 1941), "1 min left")
    eq(t, "left text not on", live_leftText(now, 2000), "")
    ok(t, "time range has a dash", Instr(1, live_timeRange(now, true), " - ") > 0)
    eq(t, "time range none", live_timeRange(invalid, true), "")

    ' --- catch-up and guide ---
    nowSec = 1000000
    arch = { archive: true, archiveDays: 2 }
    ok(t, "catch-up recent", live_canCatchUp(arch, { start: nowSec - 3600, stop: nowSec - 1800 }, nowSec))
    ok(t, "catch-up on now", live_canCatchUp(arch, { start: nowSec - 60, stop: nowSec + 1800 }, nowSec))
    ok(t, "no catch-up future", not live_canCatchUp(arch, { start: nowSec + 60, stop: nowSec + 1800 }, nowSec))
    ok(t, "no catch-up too old", not live_canCatchUp(arch, { start: nowSec - 3 * 86400, stop: nowSec - 3 * 86400 + 1800 }, nowSec))
    ok(t, "no catch-up without archive", not live_canCatchUp({ archive: false }, { start: nowSec - 3600, stop: nowSec - 1800 }, nowSec))
    ok(t, "catch-up default one day", live_canCatchUp({ archive: true }, { start: nowSec - 3600, stop: nowSec }, nowSec))
    progs = [{ start: 0, stop: 100 }, { start: 100, stop: 200 }, { start: 200, stop: 300 }]
    eq(t, "now index", live_nowIndex(progs, 150), 1)
    eq(t, "now index none", live_nowIndex(progs, 400), -1)

    ' --- guide window ---
    w = live_window(5, 100, 3, 10)
    eq(t, "window first", w.first, 2)
    eq(t, "window last", w.last, 15)
    w = live_window(1, 4, 3, 10)
    eq(t, "window clamps first", w.first, 0)
    eq(t, "window clamps last", w.last, 3)
    w = live_window(0, 0, 3, 3)
    eq(t, "window empty", w.last, -1)
    chans = [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }]
    cache = {
        a: { at: 900, now: { start: 800, stop: 1200 }, next: invalid },
        b: { at: 100, now: invalid },
        c: { at: 900, now: { start: 800, stop: 950 } }
    }
    stale = live_staleChannels(chans, 0, 3, cache, 1000, 300)
    eq(t, "stale count", stale.Count(), 3)
    eq(t, "stale: old entry", stale[0].id, "b")
    eq(t, "stale: ended programme", stale[1].id, "c")
    eq(t, "stale: missing", stale[2].id, "d")
    eq(t, "stale range past end", live_staleChannels(chans, 3, 9, cache, 1000, 300).Count(), 1)
    entry = { at: 0, now: { start: 0, stop: 100, title: "A" }, next: { start: 100, stop: 200, title: "B" } }
    eq(t, "cached now", live_cachedNow(entry, 50).title, "A")
    eq(t, "cached now rolls to next", live_cachedNow(entry, 150).title, "B")
    isInvalid(t, "cached now past both", live_cachedNow(entry, 250))
    eq(t, "cached next", live_cachedNext(entry, 50).title, "B")
    isInvalid(t, "cached next once started", live_cachedNext(entry, 150))
    isInvalid(t, "cached now invalid", live_cachedNow(invalid, 1))

    ' --- preview OK rule ---
    eq(t, "preview off goes full", live_okAction(false, "", "none", "r1"), "full")
    eq(t, "first OK previews", live_okAction(true, "", "none", "r1"), "preview")
    eq(t, "other channel previews", live_okAction(true, "r2", "playing", "r1"), "preview")
    eq(t, "second OK goes full", live_okAction(true, "r1", "playing", "r1"), "full")
    eq(t, "OK while buffering goes full", live_okAction(true, "r1", "buffering", "r1"), "full")
    eq(t, "OK after error retries", live_okAction(true, "r1", "error", "r1"), "preview")

    ' --- requests ---
    eq(t, "kind given", live_requestKind({ kind: "episode", mode: "vod", item: { name: "x" } }), "episode")
    eq(t, "kind live", live_requestKind({ mode: "live", item: {} }), "live")
    eq(t, "kind catchup", live_requestKind({ mode: "catchup", item: {} }), "live")
    eq(t, "kind episode shape", live_requestKind({ mode: "vod", item: { id: "e", title: "Pilot", num: 1 } }), "episode")
    eq(t, "kind movie", live_requestKind({ mode: "vod", item: { id: "m", name: "Film" } }), "movie")
    eq(t, "item name", live_itemName({ name: "A" }), "A")
    eq(t, "item title", live_itemName({ title: "B" }), "B")
    eq(t, "item name invalid", live_itemName(invalid), "")

    ' --- resume ---
    eq(t, "resume request", live_resumeFrom(120, { p: 50, d: 1000 }), 120)
    eq(t, "resume saved", live_resumeFrom(invalid, { p: 50, d: 1000 }), 50)
    eq(t, "resume watched starts over", live_resumeFrom(0, { p: 950, d: 1000 }), 0)
    eq(t, "resume nothing saved", live_resumeFrom(0, invalid), 0)
    eq(t, "resume unknown duration", live_resumeFrom(0, { p: 30, d: 0 }), 30)
    ok(t, "save due", live_saveDue(100, 110))
    ok(t, "save not due", not live_saveDue(100, 109))

    ' --- Up next ---
    ok(t, "up next due", live_upNextDue(981, 1000))
    ok(t, "up next not yet", not live_upNextDue(979, 1000))
    ok(t, "up next needs duration", not live_upNextDue(10, 0))
    ok(t, "up next needs a position", not live_upNextDue(0, 15))
    eq(t, "next index", live_nextIndex([1, 2, 3], 1), 2)
    eq(t, "next index at end", live_nextIndex([1, 2, 3], 2), -1)
    eq(t, "next index bad", live_nextIndex([1], -1), -1)
    eq(t, "countdown", live_countdown(100, 103), 7)
    eq(t, "countdown floor", live_countdown(100, 130), 0)
    eq(t, "up next rewind", live_upNextSeek("rewind"), -10)
    eq(t, "up next left", live_upNextSeek("left"), -10)
    eq(t, "up next fastforward", live_upNextSeek("fastforward"), 10)
    eq(t, "up next right", live_upNextSeek("right"), 10)
    eq(t, "up next other key", live_upNextSeek("OK"), 0)

    ' --- zap ---
    eq(t, "zap up", live_zapStep("up"), -1)
    eq(t, "zap down", live_zapStep("down"), 1)
    eq(t, "zap other", live_zapStep("OK"), 0)
    eq(t, "zap wraps up", u_zapIndex(0, live_zapStep("up"), 5), 4)
    eq(t, "zap wraps down", u_zapIndex(4, live_zapStep("down"), 5), 0)
    eq(t, "index of id", live_indexOfId(chans, "c"), 2)
    eq(t, "index of missing id", live_indexOfId(chans, "z"), -1)

    ' --- sleep ---
    eqJson(t, "sleep choices", live_sleepChoices(), [0, 15, 30, 60, 90])
    eq(t, "fade none", live_sleepFade(31), 0)
    eq(t, "fade half", live_sleepFade(15), 0.5)
    eq(t, "fade full", live_sleepFade(0), 1)
    eq(t, "sleep left minutes", live_sleepLeftText(14 * 60 + 1), "15 min")
    eq(t, "sleep left seconds", live_sleepLeftText(45), "45 s")

    ' --- stream errors ---
    eq(t, "error 401", live_streamError(-1, "HTTP: 401 Unauthorized", "hls"), "auth")
    eq(t, "error 403", live_streamError(-1, "http 403", "hls"), "refused")
    eq(t, "error 404", live_streamError(-1, "status 404 not found", "hls"), "notFound")
    eq(t, "error 458", live_streamError(-1, "HTTP 458", "hls"), "limit")
    eq(t, "error ts", live_streamError(-3, "something", "ts"), "tsFormat")
    eq(t, "error ts with 404", live_streamError(-1, "http: 404", "ts"), "notFound")
    eq(t, "error unsupported", live_streamError(-5, "", "hls"), "unsupported")
    eq(t, "error drm", live_streamError(-6, "", "dash"), "drm")
    eq(t, "error timeout", live_streamError(-2, "", "hls"), "network")
    eq(t, "error 503", live_streamError(-3, "HTTP 503", "hls"), "network")
    eq(t, "error unknown", live_streamError(-3, "", "hls"), "unknown")
    eq(t, "http status none", live_httpStatus("no digits"), 0)
    ok(t, "error text ts", Instr(1, live_streamErrorText("tsFormat"), "doesn't play on Roku") > 0)
    eq(t, "error text unknown code", live_streamErrorText("bogus"), live_t("stream.unknown"))
    eq(t, "format given", live_formatOf({ url: "http://a/b.m3u8", format: "dash" }), "dash")
    eq(t, "format from url", live_formatOf({ url: "http://a/b.ts", format: "" }), "ts")
    eqJson(t, "headers", live_httpHeaders({ userAgent: "UA", referrer: "http://r/", origin: "" }), ["User-Agent:UA", "Referer:http://r/"])
    eqJson(t, "headers none", live_httpHeaders(invalid), [])

    ' --- tracks ---
    eq(t, "language eng", live_languageName("eng"), "English")
    eq(t, "language de", live_languageName("DE"), "German")
    eq(t, "language unknown", live_languageName("xx"), "XX")
    eq(t, "language none", live_languageName(invalid), "")
    audio = live_audioItems([{ Language: "eng", Name: "", Track: "1", Format: "aac" }, { Language: "", Name: "", Track: "2", Format: "" }], "1")
    eq(t, "audio items", audio.Count(), 2)
    eq(t, "audio label current", audio[0].label, "English, AAC  (on)")
    eq(t, "audio id", audio[0].id, "1")
    eq(t, "audio fallback label", audio[1].label, "Track 2")
    eq(t, "audio none", live_audioItems(invalid, "").Count(), 0)
    subs = live_subtitleItems([{ Language: "spa", TrackName: "t1", Description: "" }, { Language: "", TrackName: "t2", Description: "Commentary" }], "t1", true)
    eq(t, "subs count", subs.Count(), 3)
    eq(t, "subs off first", subs[0].id, "@off")
    eq(t, "subs off label", subs[0].label, "Off")
    eq(t, "subs current", subs[1].label, "Spanish  (on)")
    eq(t, "subs description", subs[2].label, "Commentary")
    subsOff = live_subtitleItems([], "", false)
    eq(t, "subs off marked", subsOff[0].label, "Off  (on)")

    ' --- stream info ---
    eq(t, "codec avc", live_codecName("mpeg4 avc"), "H.264")
    eq(t, "codec hevc", live_codecName("hevc"), "HEVC")
    eq(t, "codec aac", live_codecName("aac"), "AAC")
    eq(t, "codec eac3", live_codecName("eac3"), "E-AC-3")
    eq(t, "codec ac3", live_codecName("ac3"), "AC-3")
    eq(t, "codec none", live_codecName("none"), "")
    eq(t, "codec other", live_codecName("wmv3"), "WMV3")
    eq(t, "bitrate mbps", live_bitrateText(4249000), "4.2 Mbps")
    eq(t, "bitrate kbps", live_bitrateText(850400), "850 kbps")
    eq(t, "bitrate none", live_bitrateText(0), "")
    rows = live_streamInfoRows({ width: 1920, height: 1080, videoFormat: "mpeg4 avc", audioFormat: "aac", streamBitrate: 5000000, measuredBitrate: 0, format: "hls" })
    eq(t, "info rows", rows.Count(), 6)
    eq(t, "info resolution", rows[0].value, "1920 x 1080")
    eq(t, "info video", rows[1].value, "H.264")
    eq(t, "info rate", rows[3].value, "5.0 Mbps")
    eq(t, "info unknown", rows[4].value, "Not reported")
    eq(t, "info format", rows[5].value, "HLS")
    for each r in rows
        ok(t, "info row never holds a URL " + r.label, Instr(1, r.value, "://") = 0)
    end for
    size = live_segmentSize({ Width: 1280, HEIGHT: 720, segUrl: "http://secret" })
    eq(t, "segment width", size.width, 1280)
    eq(t, "segment height", size.height, 720)
    eq(t, "segment none", live_segmentSize(invalid).width, 0)
    eq(t, "segment bitrate", live_segmentBitrate({ SegBitrateBps: 2000000 }), 2000000)
    eq(t, "segment bitrate none", live_segmentBitrate({}), 0)

    ' --- last place ---
    lp = live_lastPlace({ s: "s1", g: 10 })
    eq(t, "last place source", lp.s, "s1")
    eq(t, "last place group as text", lp.g, "10")
    eq(t, "last place no channel", lp.c, "")
    eq(t, "last place invalid", live_lastPlace(invalid).s, "")
    sources = [{ id: "a" }, { id: "b" }]
    eq(t, "pick requested", live_pickSource(sources, "b", "a"), "b")
    eq(t, "pick remembered", live_pickSource(sources, "", "b"), "b")
    eq(t, "pick unknown falls back", live_pickSource(sources, "z", "y"), "a")
    eq(t, "pick none", live_pickSource([], "a", "b"), "")

    finish(t)
end sub
