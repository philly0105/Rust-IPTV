' @libs: Util.brs Model.brs Cache.brs Store.brs Demo.brs Xtream.brs Stalker.brs M3u.brs Search.brs Parental.brs ../tasks/CatalogTask.brs
' An M3U source end to end through the Catalog worker (tasks/CatalogTask.brs): sync, groups, items,
' seriesInfo and streamUrl. Http.brs is left out: http_download below serves the fixture playlist
' (the interpreter has no roUrlTransfer).

sub Main()
    t = newTest()
    m.m3uNoNative = true
    m.stFakeRegistry = {}
    m.queue = []
    m.fakeDownload = { ok: true, calls: 0, userAgent: "" }
    st_saveSource({ id: "p1", type: "m3u", name: "Playlist", url: "http://playlist.example/get.php?type=m3u_plus", epgUrl: "", userAgent: "Agent/1", lastSync: 0, counts: { live: 0, movie: 0, series: 0 } })

    res = catw_handle({ reqId: "r1", op: "groups", args: { sourceId: "p1", kind: "live" } })
    ok(t, "groups ok", res.ok)
    eq(t, "first read syncs", m.fakeDownload.calls, 1)
    eq(t, "download sends the source's user agent", m.fakeDownload.userAgent, "Agent/1")
    eq(t, "live groups", res.data.Count(), 7)
    src = st_source("p1")
    ok(t, "lastSync stored", src.lastSync > 0)
    eqJson(t, "counts stored", src.counts, { live: 13, movie: 3, series: 4 })
    eq(t, "epg url stored", src.epgUrl, "http://epg.example/guide.xml")
    ok(t, "download work dir removed", not u_fileExists(m3u_workDir("p1")))

    res = catw_handle({ reqId: "r2", op: "items", args: { sourceId: "p1", kind: "live", groupIndex: 1 } })
    eq(t, "items", res.data.Count(), 2)
    espn = res.data[0]
    eq(t, "item name", espn.name, "ESPN")

    res = catw_handle({ reqId: "r3", op: "streamUrl", args: { sourceId: "p1", kind: "live", item: espn } })
    ok(t, "stream ok", res.ok)
    eq(t, "stream format", res.data.format, "ts")
    eq(t, "stream user agent", res.data.headers.userAgent, "FixtureAgent/1.0")
    req = { reqId: "r3b", op: "streamUrl", args: { sourceId: "p1", kind: "live", item: espn } }
    cached = catw_tryCached(req)
    ok(t, "stream URL answered during a sync (no request)", cached <> invalid and cached.ok)

    res = catw_handle({ reqId: "r4", op: "groups", args: { sourceId: "p1", kind: "series" } })
    eq(t, "series groups", res.data.Count(), 2)
    shows = catw_handle({ reqId: "r5", op: "items", args: { sourceId: "p1", kind: "series", groupIndex: 0 } }).data
    res = catw_handle({ reqId: "r6", op: "seriesInfo", args: { sourceId: "p1", id: shows[0].id } })
    ok(t, "series info", res.ok)
    eq(t, "seasons", res.data.seasons.Count(), 2)
    isInvalid(t, "m3u series info not cached (a re-sync may add episodes)", cache_readInfo("p1", "series", shows[0].id))
    ok(t, "m3u series info answers during a sync", catw_tryCached({ reqId: "q", op: "seriesInfo", args: { sourceId: "p1", id: shows[0].id } }) <> invalid)
    ep = res.data.seasons[0].episodes[0]
    res = catw_handle({ reqId: "r7", op: "streamUrl", args: { sourceId: "p1", kind: "episode", item: ep } })
    eq(t, "episode format", res.data.format, "mkv")
    res = catw_handle({ reqId: "r8", op: "movieInfo", args: { sourceId: "p1", id: "x" } })
    ok(t, "movie info answers", res.ok)

    ' A failed download keeps the catalog and says why.
    m.fakeDownload.ok = false
    res = catw_handle({ reqId: "r9", op: "sync", args: { sourceId: "p1", force: true } })
    eq(t, "sync fails", res.ok, false)
    eq(t, "with the download's error", res.error.code, "network")
    eq(t, "catalog kept", cache_groups("p1", "live").Count(), 7)
    m.fakeDownload.ok = true
    res = catw_handle({ reqId: "r10", op: "sync", args: { sourceId: "p1", force: true } })
    ok(t, "forced sync", res.ok)
    eq(t, "downloaded again", m.fakeDownload.calls, 3)

    finish(t)
end sub

' Stands in for Http.brs: copies the fixture playlist to `path`.
function http_download(url as string, path as string, opts = invalid as dynamic) as object
    f = m.fakeDownload
    f.calls = f.calls + 1
    f.userAgent = u_str(u_aa(opts).userAgent)
    if not f.ok then return { ok: false, status: 0, error: { code: "network", message: "no answer" } }
    CopyFile("pkg:/tests/fixtures/m3u/sample.m3u", path)
    return { ok: true, status: 200, error: invalid }
end function
