' @libs: Util.brs Model.brs Cache.brs Http.brs Demo.brs
' Tests for the request-free parts of lib/Http.brs and the fixture shape of lib/Demo.brs.

sub Main()
    t = newTest()

    ' --- http ---
    eq(t, "no answer", http_errorFor(0, "Couldn't resolve host").code, "network")
    ok(t, "failure reason kept", Instr(1, http_errorFor(0, "timeout").message, "timeout") > 0)
    eq(t, "401 auth", http_errorFor(401, "").code, "auth")
    eq(t, "403 auth", http_errorFor(403, "").code, "auth")
    eq(t, "404", http_errorFor(404, "").code, "notFound")
    eq(t, "429 limit", http_errorFor(429, "").code, "limit")
    eq(t, "500 network", http_errorFor(500, "").code, "network")
    eq(t, "query", http_query({ username: "a b", password: "p&q", action: "get_live_streams" }, ["username", "password", "action"]), "username=a%20b&password=p%26q&action=get_live_streams")
    eq(t, "query skips missing", http_query({ a: "1" }, ["a", "b"]), "a=1")

    ' --- demo fixtures ---
    live = demo_live()
    eq(t, "live groups", live.Count(), 3)
    total = 0
    for each part in live
        eq(t, "group kind " + part.group.name, part.group.kind, "live")
        eq(t, "group count " + part.group.name, part.group.count, part.items.Count())
        for each ch in part.items
            ok(t, "channel url " + ch.id, Left(ch.url, 8) = "https://")
            eq(t, "channel group " + ch.id, ch.groupId, part.group.id)
            total = total + 1
        end for
    end for
    eq(t, "seven channels", total, 7)
    ok(t, "an archived channel", live[0].items[0].archive)
    for each part in demo_movies()
        for each mv in part.items
            eq(t, "movie format " + mv.id, u_streamFormat(mv.url), "mp4")
            ok(t, "movie poster " + mv.id, mv.poster <> "")
        end for
    end for
    shows = demo_seriesList()[0].items
    eq(t, "two series", shows.Count(), 2)
    for each show in shows
        info = demo_seriesInfo({ id: "demo" }, show.id)
        ok(t, "series info " + show.id, info.ok)
        ok(t, "has episodes " + show.id, info.data.seasons[0].episodes.Count() > 0)
    end for
    progs = demo_programmes("d-l-1", 1700001000, 3)
    eq(t, "programmes", progs.Count(), 3)
    eq(t, "programme on the half hour", progs[0].start mod 1800, 0)
    ok(t, "programme covers now", progs[0].start <= 1700001000 and progs[0].stop > 1700001000)
    eq(t, "programmes back to back", progs[1].start, progs[0].stop)

    ' Sync writes through Cache.brs and reports progress.
    reporter = { calls: 0, report: fakeReport }
    res = demo_sync({ id: "demo" }, reporter)
    ok(t, "sync ok", res.ok)
    eq(t, "sync counts", res.data.counts.series, 2)
    ok(t, "progress reported", reporter.calls >= 3)
    eq(t, "cached groups", cache_groups("demo", "movie").Count(), 2)

    finish(t)
end sub

sub fakeReport(stage as string, done as integer, total as integer)
    m.calls = m.calls + 1
end sub
