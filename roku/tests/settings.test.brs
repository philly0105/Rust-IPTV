' @libs: Util.brs Theme.brs Strings.brs Model.brs Store.brs Nav.brs Parental.brs Settings.brs
' Tests for lib/Settings.brs: the rows SettingsScreen draws for each section, choices, values and
' the text helpers, against a fake registry.

sub Main()
    t = newTest()
    m.stFakeRegistry = {}
    m.parNoDigest = true

    sections(t)
    choices(t)
    playback(t)
    display(t)
    parental(t)
    data(t)
    about(t)
    texts(t)
    strings(t)

    finish(t)
end sub

function rowById(rows as object, id as string) as dynamic
    for each r in rows
        if r.id = id then return r
    end for
    return invalid
end function

function ids(rows as object) as string
    out = []
    for each r in rows
        out.Push(r.id)
    end for
    return u_join(out, ",")
end function

sub sections(t as object)
    list = set_sections()
    eq(t, "five sections", list.Count(), 5)
    eq(t, "first is playback", list[0].id, "playback")
    eq(t, "section index", set_sectionIndex("data"), 3)
    eq(t, "unknown section index", set_sectionIndex("nope"), 0)
    eq(t, "unknown section rows", set_rows("nope", {}).Count(), 0)
end sub

sub choices(t as object)
    eq(t, "start screens", set_choices("startScreen").Count(), 4)
    eq(t, "last channel id", set_choices("startScreen")[3].id, "lastChannel")
    eq(t, "seven accents", set_choices("accent").Count(), 7)
    eq(t, "accent colour", set_choices("accent")[1].color, "0x3CCFBDFF")
    eq(t, "quality choices", set_choices("qualityFilter").Count(), 4)
    eq(t, "choice label", set_choiceLabel("qualityFilter", "fhd"), "Full HD (1080p) and up")
    eq(t, "unknown value shows the first", set_choiceLabel("timeFormat", "weird"), "12-hour (9:30 PM)")
    eq(t, "other rail start screen", set_choiceLabel("startScreen", "movies"), "Movies")
    eq(t, "no choices", set_choices("nope").Count(), 0)
    eq(t, "no label", set_choiceLabel("nope", "x"), "")
    eq(t, "choice title", set_choiceTitle("accent"), "Accent color")
end sub

sub playback(t as object)
    rows = set_rows("playback", {})
    eq(t, "playback rows", ids(rows), "upNext,preview,rememberLastChannel,startScreen")
    up = rowById(rows, "upNext")
    eq(t, "toggle kind", up.kind, "toggle")
    ok(t, "upNext default on", up.on)
    eq(t, "toggle value", up.value, "On")
    ok(t, "remember last default on", rowById(rows, "rememberLastChannel").on)
    eq(t, "start screen value", rowById(rows, "startScreen").value, "Home")

    st_setSetting("upNext", false)
    st_setSetting("startScreen", "lastChannel")
    rows = set_rows("playback", {})
    ok(t, "upNext off", not rowById(rows, "upNext").on)
    eq(t, "off value", rowById(rows, "upNext").value, "Off")
    eq(t, "last channel value", rowById(rows, "startScreen").value, "Last channel")
    eq(t, "set_get default", set_get("rememberLastChannel"), true)
    st_setSetting("rememberLastChannel", false)
    eq(t, "set_get saved", set_get("rememberLastChannel"), false)
end sub

sub display(t as object)
    rows = set_rows("display", {})
    eq(t, "display rows", ids(rows), "timeFormat,accent,qualityFilter,groupLanguage")
    eq(t, "accent value", rowById(rows, "accent").value, "Amber")
    eq(t, "accent swatch", rowById(rows, "accent").swatch, "0xF5B544FF")
    eq(t, "quality value", rowById(rows, "qualityFilter").value, "Any quality")
    st_setSetting("accent", "sky")
    st_setSetting("timeFormat", "24h")
    rows = set_rows("display", {})
    eq(t, "accent saved", rowById(rows, "accent").value, "Sky")
    eq(t, "swatch follows", rowById(rows, "accent").swatch, "0x6CC2FFFF")
    eq(t, "24h", rowById(rows, "timeFormat").value, "24-hour (21:30)")
end sub

sub parental(t as object)
    rows = set_rows("parental", {})
    eq(t, "off rows", ids(rows), "status,setPin,parentalMode,autoLockAdult,locksHeader")
    eq(t, "off status", rowById(rows, "status").title, "Parental controls are off")
    eq(t, "no locks", rowById(rows, "locksHeader").title, "Locked content (0)")
    ok(t, "no locks text", u_startsWith(rowById(rows, "locksHeader").desc, "Nothing is locked yet"))

    st_saveSource({ id: "s1", type: "m3u", name: "Home TV" })
    st_setLocked("s1|live|7", "Late Show", true)
    st_setLocked(par_groupKey("s1", "movie", "Horror"), "Horror", true)
    st_setLocked(par_groupKey("gone", "series", "Drama"), "Drama", true)
    rows = set_rows("parental", {})
    ok(t, "kept locks text", u_startsWith(rowById(rows, "locksHeader").desc, "These locks are kept"))

    par_setPin("4821")
    rows = set_rows("parental", {})
    eq(t, "on rows", ids(rows), "status,unlock,changePin,parentalMode,autoLockAdult,turnOff,locksHeader,lock:g:gone:series:Drama,lock:g:s1:movie:Horror,lock:s1|live|7")
    eq(t, "locked status", rowById(rows, "status").title, "Locked")
    ok(t, "hide text", u_startsWith(rowById(rows, "status").desc, "Locked content is hidden"))
    ok(t, "turn off is danger", rowById(rows, "turnOff").danger)
    eq(t, "three locks", rowById(rows, "locksHeader").title, "Locked content (3)")
    item = rowById(rows, "lock:s1|live|7")
    eq(t, "lock row kind", item.kind, "lock")
    eq(t, "lock row name", item.title, "Late Show")
    eq(t, "lock row where", item.desc, "Channel in Home TV")
    eq(t, "lock row key", item.key, "s1|live|7")
    eq(t, "group lock where", rowById(rows, "lock:g:s1:movie:Horror").desc, "Movie group in Home TV")
    eq(t, "removed source", rowById(rows, "lock:g:gone:series:Drama").desc, "Series group in a removed source")

    st_setSetting("parentalMode", "ask")
    rows = set_rows("parental", {})
    ok(t, "ask text", u_startsWith(rowById(rows, "status").desc, "Locked content stays visible"))
    eq(t, "mode value", rowById(rows, "parentalMode").value, "Ask for the PIN")
    ok(t, "mode desc", u_startsWith(rowById(rows, "parentalMode").desc, "Locked groups and titles stay"))

    par_checkPin("4821")
    rows = set_rows("parental", {})
    eq(t, "unlocked status", rowById(rows, "status").title, "Unlocked")
    ok(t, "lock now offered", rowById(rows, "lockNow") <> invalid)
    par_lock()
    ok(t, "lock now gone", rowById(set_rows("parental", {}), "lockNow") = invalid)

    st_setSetting("parentalTries", { f: 5, u: u_nowSec() + 30 })
    ok(t, "lockout shown", u_startsWith(rowById(set_rows("parental", {}), "status").desc, "Too many wrong PINs"))
    st_setSetting("parentalTries", { f: 0, u: 0 })
end sub

sub data(t as object)
    rows = set_rows("data", { syncText: "", busy: "", usage: st_usage() })
    eq(t, "data rows", ids(rows), "refresh,xtreamXmltv,clearCache,storage,reset")
    eq(t, "one source", rowById(rows, "refresh").desc, "Downloads your source's channels, movies and series again.")
    eq(t, "storage meter", rowById(rows, "storage").kind, "meter")
    ok(t, "storage used", rowById(rows, "storage").meter > 0)
    ok(t, "storage value", u_startsWith(rowById(rows, "storage").value, "") and Instr(1, rowById(rows, "storage").value, " of 16 KB") > 0)
    ok(t, "reset danger", rowById(rows, "reset").danger)
    rows = set_rows("data", { syncText: "Updating Home TV...", busy: "clearCache", usage: {} })
    eq(t, "sync text", rowById(rows, "refresh").value, "Updating Home TV...")
    eq(t, "clearing", rowById(rows, "clearCache").value, "Clearing...")
    eq(t, "empty usage", rowById(rows, "storage").desc, "Nothing saved yet. Sources, settings, favorites and history are kept here.")
    st_saveSource({ id: "s2", type: "m3u", name: "Two" })
    eq(t, "many sources", rowById(set_rows("data", {}), "refresh").desc, "Downloads the channels, movies and series of all 2 sources again.")
    st_deleteSource("s2")
    st_deleteSource("s1")
    eq(t, "no sources", rowById(set_rows("data", {}), "refresh").desc, "Add a source first in Sources.")
end sub

sub about(t as object)
    rows = set_rows("about", { version: "1.0.0" })
    eq(t, "about rows", ids(rows), "app,privacy,remote")
    eq(t, "version", rowById(rows, "app").value, "Version 1.0.0")
    ok(t, "privacy says no telemetry", Instr(1, rowById(rows, "privacy").desc, "No telemetry") > 0)
    eq(t, "no version", rowById(set_rows("about", {}), "app").value, "")
end sub

sub texts(t as object)
    eq(t, "0 bytes", set_bytesText(0), "0 bytes")
    eq(t, "1 byte", set_bytesText(1), "1 byte")
    eq(t, "bytes", set_bytesText(1023), "1023 bytes")
    eq(t, "1 KB", set_bytesText(1024), "1 KB")
    eq(t, "1.5 KB", set_bytesText(1536), "1.5 KB")
    eq(t, "16 KB", set_bytesText(16384), "16 KB")
    eq(t, "usage parts", set_usageText({ total: 2000, sources: 1300, settings: 100, favorites: 400, history: 200 }), "Sources 1.3 KB, Favorites 400 bytes, History 200 bytes, Settings 100 bytes")
    eq(t, "usage top four", set_usageText({ sources: 5, settings: 4, favorites: 3, history: 2, locks: 1 }), "Sources 5 bytes, Settings 4 bytes, Favorites 3 bytes, History 2 bytes")

    sources = [{ id: "s1", name: "Home TV" }]
    eq(t, "no progress", set_syncText(invalid, sources), "")
    eq(t, "idle progress", set_syncText({ sourceId: "s1", stage: "live", done: 1, total: 2, active: false }, sources), "")
    eq(t, "stage progress", set_syncText({ sourceId: "s1", stage: "live", done: 120, total: 400, active: true }, sources), "Home TV: Live channels 120 of 400")
    eq(t, "stage without total", set_syncText({ sourceId: "s1", stage: "connect", done: 0, total: 0, active: true }, sources), "Home TV: Connecting")
    eq(t, "unknown stage", set_syncText({ sourceId: "s1", stage: "zzz", active: true }, sources), "Updating Home TV...")

    h = set_hints("sections", invalid, 0)
    eq(t, "sections hint", h[0].label, "Open")
    h = set_hints("options", { kind: "toggle", on: true }, 4)
    eq(t, "toggle hint", h[0].label, "Turn off")
    eq(t, "no page hint for short lists", h.Count(), 3)
    h = set_hints("options", { kind: "lock" }, 9)
    eq(t, "lock hint", h[0].label, "Remove lock")
    eq(t, "page hint", h[2].label, "Page")
    h = set_hints("options", { kind: "info" }, 3)
    eq(t, "info has no OK hint", h[0].key, "Left")
end sub

' Every key the rows and choices use resolves to text (a missing key shows itself).
sub strings(t as object)
    m.stFakeRegistry = {}
    st_saveSource({ id: "s1", type: "m3u", name: "Home TV" })
    st_setLocked("s1|episode|1", "Ep", true)
    st_setLocked(par_groupKey("s1", "live", "News"), "News", true)
    for each pass in [false, true]
        if pass then par_setPin("1357")
        for each s in set_sections()
            ok(t, "section label " + s.id, not u_startsWith(s.label, "set."))
            ok(t, "section lead " + s.id, not u_startsWith(s.lead, "set."))
            for each r in set_rows(s.id, { version: "1", usage: st_usage(), syncText: "" })
                for each field in ["title", "desc", "value"]
                    ok(t, "text " + r.id + "." + field, Instr(1, r[field], "set.") = 0 and Instr(1, r[field], "{") = 0)
                end for
            end for
        end for
    end for
    for each key in ["startScreen", "timeFormat", "qualityFilter", "parentalMode", "accent"]
        ok(t, "choice title " + key, not u_startsWith(set_choiceTitle(key), "set."))
    end for
end sub
