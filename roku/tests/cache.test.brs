' @libs: Util.brs Cache.brs
' Tests for lib/Cache.brs. The interpreter has no cachefs:, so this also covers the tmp: fallback.

sub Main()
    t = newTest()

    eq(t, "falls back to tmp", cache_root(), "tmp:/tsr")
    eq(t, "dir is file-safe", cache_dir("a/b"), "tmp:/tsr/a~2Fb")
    isInvalid(t, "no meta before sync", cache_meta("s1"))
    ok(t, "no catalog before sync", not cache_hasCatalog("s1"))
    isInvalid(t, "no groups before sync", cache_groups("s1", "live"))
    isInvalid(t, "no items before sync", cache_items("s1", "live", 0))

    ' First sync.
    w = cache_beginSync("s1")
    ok(t, "writer ok", w.ok)
    groups = cache_putGroups(w, "live", [{ id: "g1", name: "News", count: 2, kind: "live" }, { id: "g2", name: "Sports", count: 1, kind: "live" }])
    eq(t, "index set", groups[1].index, 1)
    cache_putItems(w, "live", 0, [{ id: "1", name: "One" }, { id: "2", name: "Two" }])
    cache_putItems(w, "live", 1, [{ id: "3", name: "Three" }])
    isInvalid(t, "staged catalog not visible", cache_groups("s1", "live"))
    ok(t, "commit", cache_commit(w, { live: 3, movie: 0, series: 0 }))
    meta = cache_meta("s1")
    eq(t, "meta counts", meta.counts.live, 3)
    ok(t, "meta time", meta.syncedAt > 0)
    eq(t, "groups read", cache_groups("s1", "live").Count(), 2)
    eq(t, "group index read", cache_groups("s1", "live")[0].index, 0)
    eq(t, "items read", cache_items("s1", "live", 0)[1].name, "Two")
    ok(t, "staging gone", not u_fileExists("tmp:/tsr/s1~new"))

    ' Info caches and text files survive a re-sync; old group files don't.
    ok(t, "write info", cache_writeInfo("s1", "movie", "m/1", { plot: "P" }))
    eq(t, "read info", cache_readInfo("s1", "movie", "m/1").plot, "P")
    isInvalid(t, "missing info", cache_readInfo("s1", "series", "9"))
    ok(t, "write text", cache_writeText("s1", "search.txt", "live" + Chr(9) + "1"))
    ok(t, "read text", cache_readText("s1", "search.txt") <> "")

    w2 = cache_beginSync("s1")
    cache_putGroups(w2, "live", [{ id: "g9", name: "Only", count: 1, kind: "live" }])
    cache_putItems(w2, "live", 0, [{ id: "9", name: "Nine" }])
    ok(t, "second commit", cache_commit(w2, { live: 1, movie: 0, series: 0 }))
    eq(t, "new groups", cache_groups("s1", "live").Count(), 1)
    isInvalid(t, "old group file removed", cache_items("s1", "live", 1))
    eq(t, "new items", cache_items("s1", "live", 0)[0].name, "Nine")
    eq(t, "info kept", cache_readInfo("s1", "movie", "m/1").plot, "P")
    eq(t, "search index removed with catalog", cache_readText("s1", "search.txt"), "")

    ' A kind kept from the last sync keeps its groups, indexes and items.
    w5 = cache_beginSync("s1")
    eq(t, "kept kind count", cache_keepKind(w5, "live"), 1)
    eq(t, "nothing to keep", cache_keepKind(w5, "movie"), 0)
    ok(t, "keep commit", cache_commit(w5, { live: 1, movie: 0, series: 0 }))
    eq(t, "kept group", cache_groups("s1", "live")[0].name, "Only")
    eq(t, "kept items", cache_items("s1", "live", 0)[0].name, "Nine")

    ' A failed write keeps the old catalog.
    w3 = cache_beginSync("s1")
    w3.ok = false
    ok(t, "failed commit refused", not cache_commit(w3, { live: 0, movie: 0, series: 0 }))
    eq(t, "old catalog kept", cache_groups("s1", "live").Count(), 1)

    ' Abort.
    w4 = cache_beginSync("s2")
    cache_abort(w4)
    ok(t, "abort removes staging", not u_fileExists("tmp:/tsr/s2~new"))
    ok(t, "abort leaves no catalog", not cache_hasCatalog("s2"))

    ' Housekeeping.
    epg = cache_epgDir("s1")
    eq(t, "epg dir", epg, "tmp:/tsr/s1/epg")
    ok(t, "epg dir exists", u_fileExists(epg))
    cache_clearSource("s1")
    ok(t, "clear source", not cache_hasCatalog("s1"))
    cache_writeText("s3", "x.txt", "1")
    cache_clearAll()
    eq(t, "clear all", cache_readText("s3", "x.txt"), "")
    ok(t, "catalog file names", cache_isCatalogFile("movie-g-12.json") and cache_isCatalogFile("series-groups.json") and not cache_isCatalogFile("series-12.json"))
    ok(t, "episode files are catalog files", cache_isCatalogFile("episode-g-3.json") and cache_isCatalogFile("recent.json") and not cache_isCatalogFile("xt-meta.json"))

    finish(t)
end sub
