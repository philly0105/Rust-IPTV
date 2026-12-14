' @libs: Util.brs Store.brs
' Tests for lib/Store.brs against a fake registry (m.stFakeRegistry).

sub Main()
    t = newTest()
    m.stFakeRegistry = {}

    ' --- sources ---
    eq(t, "no sources", st_sources().Count(), 0)
    ok(t, "save source", st_saveSource({ id: "s1", type: "m3u", name: "One", lastSync: 0 }))
    eq(t, "one source", st_sources().Count(), 1)
    ok(t, "update source", st_updateSource("s1", { lastSync: 123, counts: { live: 5 } }))
    eq(t, "updated lastSync", st_source("s1").lastSync, 123)
    eq(t, "kept name", st_source("s1").name, "One")
    ok(t, "update unknown", not st_updateSource("nope", {}))
    ok(t, "replace source", st_saveSource({ id: "s1", type: "m3u", name: "Renamed" }))
    eq(t, "replaced", st_source("s1").name, "Renamed")
    eq(t, "still one", st_sources().Count(), 1)
    for i = 2 to 8
        st_saveSource({ id: "s" + i.ToStr(), type: "m3u", name: "S" })
    end for
    eq(t, "eight sources", st_sources().Count(), 8)
    ok(t, "ninth refused", not st_saveSource({ id: "s9", type: "m3u", name: "S" }))
    ok(t, "persisted to registry", Instr(1, m.stFakeRegistry.sources, "Renamed") > 0)

    ' A fresh component (empty cache) reads the same registry.
    m.stCache = invalid
    eq(t, "reload sources", st_sources().Count(), 8)

    ' --- settings ---
    eq(t, "default start screen", st_getSetting("startScreen"), "home")
    st_setSetting("accent", "teal")
    eq(t, "set accent", st_getSetting("accent"), "teal")
    eq(t, "settings merged", st_settings().accent, "teal")
    eq(t, "settings defaults kept", st_settings().timeFormat, "12h")
    isInvalid(t, "unknown setting", st_getSetting("nope"))
    st_setSetting("upNext", false)
    eq(t, "false setting", st_getSetting("upNext"), false)

    ' --- favorites ---
    ok(t, "not favorite", not st_isFavorite("s1|live|1"))
    ok(t, "toggle on", st_toggleFavorite("s1|live|1", "BBC One"))
    ok(t, "is favorite", st_isFavorite("s1|live|1"))
    ok(t, "toggle off", not st_toggleFavorite("s1|live|1", "BBC One"))
    ok(t, "not favorite again", not st_isFavorite("s1|live|1"))

    ' --- caps evict oldest ---
    for i = 1 to 25
        st_addHistory("s1|live|" + i.ToStr(), "Channel " + i.ToStr())
    end for
    hist = st_history()
    eq(t, "history capped", hist.Count(), 20)
    eq(t, "history newest first", hist[0].r, "s1|live|25")
    eq(t, "history oldest kept", hist[19].r, "s1|live|6")
    st_addHistory("s1|live|10", "Channel 10")
    eq(t, "re-watch moves to front", st_history()[0].r, "s1|live|10")
    eq(t, "no duplicate", st_history().Count(), 20)
    st_listPut("favorites", { r: "x|live|1", n: "A very long channel name that goes on and on and on" })
    eq(t, "name cut to 40", Len(st_listFind("favorites", "x|live|1").n), 40)

    ' --- positions and watched ---
    st_setPosition("s1|movie|7", "Sintel", 300, 900, { e: "x" })
    p = st_position("s1|movie|7")
    eq(t, "position", p.p, 300)
    eq(t, "duration", p.d, 900)
    eq(t, "extra kept", p.e, "x")
    eq(t, "continue watching", st_continueWatching().Count(), 1)
    st_setWatched("s1|movie|7", true)
    ok(t, "watched", st_isWatched("s1|movie|7"))
    eq(t, "watched leaves continue", st_continueWatching().Count(), 0)
    st_setWatched("s1|movie|7", false)
    ok(t, "unwatched", not st_isWatched("s1|movie|7"))
    st_clearPosition("s1|movie|7")
    isInvalid(t, "position cleared", st_position("s1|movie|7"))
    st_setWatchedMany(["s1|episode|1", "s1|episode|2", "s1|series|9"], true)
    ok(t, "watched many on", st_isWatched("s1|episode|2") and st_isWatched("s1|series|9"))
    st_setWatchedMany(["s1|episode|1", "s1|series|9"], false)
    ok(t, "watched many off", not st_isWatched("s1|episode|1") and st_isWatched("s1|episode|2"))
    st_setWatchedMany(["s1|episode|2"], false)

    ' Favorites and history keep extra keys (the group hint g).
    st_toggleFavorite("s1|live|5", "Five", { g: 3 })
    eq(t, "favorite hint", st_listFind("favorites", "s1|live|5").g, 3)
    st_toggleFavorite("s1|live|5", "Five")
    st_addHistory("s1|live|5", "Five", { g: 2 })
    eq(t, "history hint", st_history()[0].g, 2)

    many = []
    for i = 1 to 400
        many.Push("s2|episode|" + i.ToStr())
    end for
    st_save("watched", many)
    st_setWatched("s2|episode|450", true)
    m.stCache = invalid
    ok(t, "watched cap keeps newest", st_isWatched("s2|episode|450"))
    ok(t, "watched cap drops oldest", not st_isWatched("s2|episode|1"))
    ok(t, "watched compact", Len(m.stFakeRegistry.watched) < 400 * 8)
    eq(t, "watched round trip", st_decodeWatched(st_encodeWatched(["a|movie|1", "b|episode|2", "a|movie|3"]))[2], "a|movie|3")

    ' --- my list, locks, hidden ---
    ok(t, "mylist on", st_toggleMyList("s1|series|4", "Show"))
    ok(t, "in mylist", st_inMyList("s1|series|4"))
    ok(t, "lock", st_setLocked("s1|live|9", "Adult", true))
    ok(t, "is locked", st_isLocked("s1|live|9"))
    st_setHidden("g:s1:live:Adult", "Adult", true)
    ok(t, "is hidden", st_isHidden("g:s1:live:Adult"))
    locks = st_copyList(st_list("locks"))
    for i = 1 to 99
        locks.Push({ r: "s3|live|" + i.ToStr(), n: "L", t: i })
    end for
    st_save("locks", locks)
    ok(t, "lock past cap refused", not st_setLocked("s3|live|120", "L", true))
    m.stCache = invalid
    ok(t, "first lock never dropped", st_isLocked("s1|live|9"))
    ok(t, "locks refused past cap", not st_isLocked("s3|live|120"))
    ok(t, "unlock", st_setLocked("s1|live|9", "", false))
    ok(t, "unlocked", not st_isLocked("s1|live|9"))

    ' --- budget ---
    usage = st_usage()
    ok(t, "usage total", usage.total > 0)
    ok(t, "usage under budget", usage.total <= st_budget())
    ok(t, "usage per section", usage.sources > 0 and usage.watched > 0)
    favs = []
    for i = 1 to 149
        favs.Push({ r: "s4|live|channel-number-" + i.ToStr(), n: "Favorite channel with a long name " + i.ToStr(), t: i })
    end for
    st_save("favorites", favs)
    st_toggleFavorite("s4|live|channel-number-150", "Favorite channel with a long name 150")
    usage = st_usage()
    ok(t, "still under budget", usage.total <= st_budget())
    ok(t, "newest favorite kept", st_isFavorite("s4|live|channel-number-150"))
    eq(t, "sources never evicted", st_sources().Count(), 8)
    ok(t, "history evicted first", st_history().Count() < 20)

    ' --- delete source cleans its refs ---
    st_toggleFavorite("s2|live|1", "Fav")
    ok(t, "delete source", st_deleteSource("s2"))
    isInvalid(t, "source gone", st_source("s2"))
    ok(t, "its favorites gone", not st_isFavorite("s2|live|1"))
    ok(t, "its watched gone", not st_isWatched("s2|episode|450"))
    ok(t, "delete unknown", not st_deleteSource("s2"))

    ' --- cross-component notification ---
    g = CreateObject("roSGNode", "Node")
    g.addFields({ storeChanged: {}, sourcesChanged: 0 })
    m.global = g
    st_setSetting("timeFormat", "24h")
    eq(t, "storeChanged section", g.storeChanged.section, "settings")
    ok(t, "storeChanged stamp", u_str(g.storeChanged.stamp) <> "")
    st_updateSource("s1", { lastSync: 5 })
    eq(t, "sourcesChanged bumped", g.sourcesChanged, 1)
    ' Another component writes behind this one's back: a new stamp makes the cache reload.
    m.stFakeRegistry.settings = FormatJson({ timeFormat: "12h" })
    g.storeChanged = { section: "settings", stamp: "other" }
    eq(t, "cache reloads on new stamp", st_getSetting("timeFormat"), "12h")
    ' A pinned store (worker tasks) re-reads the stamp at most once a second, but its own writes
    ' stay visible at once.
    st_pin()
    ok(t, "pinned", st_isPinned())
    m.stFakeRegistry.settings = FormatJson({ timeFormat: "24h" })
    g.storeChanged = { section: "settings", stamp: "behind" }
    eq(t, "pinned store keeps its cache", st_getSetting("timeFormat"), "12h")
    st_setSetting("timeFormat", "24h")
    eq(t, "pinned store sees its own write", st_getSetting("timeFormat"), "24h")
    m.stPinClock = invalid
    m.global = invalid

    ' --- storage full ---
    st_clearAll()
    m.stCache = invalid
    long = String(900, "a")
    for i = 1 to 8
        ok(t, "big source " + i.ToStr(), st_saveSource({ id: "b" + i.ToStr(), type: "m3u", name: "B", url: "http://x/" + long }))
    end for
    for i = 1 to 20
        st_listPut("favorites", { r: "b1|live|" + i.ToStr(), n: "F" })
    end for
    ' Sources at ~7.5 KB: a lock that would leave the lists under st_listReserve() is refused, and
    ' the favorites stay.
    locks = 0
    for i = 1 to 100
        if st_setLocked("b1|live|lock-with-a-long-key-" + i.ToStr(), "Locked channel " + i.ToStr(), true) then locks = locks + 1
    end for
    ok(t, "some locks fit", locks > 0)
    ok(t, "later locks refused", locks < 100)
    ok(t, "refused for space", st_isFull())
    usage = st_usage()
    ok(t, "lists keep their reserve", usage.sources + usage.settings + usage.locks <= st_budget() - st_listReserve())
    eq(t, "favorites survive", st_list("favorites").Count(), 20)
    ok(t, "a full count is not storage full", not st_saveSource({ id: "b9", type: "m3u", name: "B9" }) and not st_isFull())
    ' The registry refusing a write (the device is full) fails the setter and caches nothing.
    st_clearAll()
    m.stCache = invalid
    m.stFakeRegistry.other = String(st_deviceLimit() - 40, "x")
    ok(t, "write refused by the registry", not st_listPut("mylist", { r: "s1|movie|1", n: String(40, "m") }) and st_isFull())
    ok(t, "refused write not cached", not st_inMyList("s1|movie|1"))
    m.stFakeRegistry.Delete("other")

    st_clearAll()
    eq(t, "clear all", st_sources().Count(), 0)
    eq(t, "registry empty", m.stFakeRegistry.Count(), 0)

    finish(t)
end sub
