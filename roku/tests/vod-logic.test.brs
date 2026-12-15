' @libs: Util.brs Model.brs Strings.brs Cache.brs Demo.brs VodText.brs VodLogic.brs
' Tests for lib/VodLogic.brs and lib/VodText.brs: categories, sorting, filters, marks, episode
' order, Up next, resume target, series watched writes, episode titles and play requests.

sub Main()
    t = newTest()
    testText(t)
    testCategories(t)
    testSort(t)
    testYears(t)
    testView(t)
    testMarks(t)
    testEpisodes(t)
    testResumeTarget(t)
    testSeriesWatched(t)
    testTitles(t)
    testRequests(t)
    finish(t)
end sub

sub testText(t as object)
    eq(t, "vod key", vod_t("vod.play"), "Play")
    eq(t, "falls back to str_t", vod_t("common.retry"), "Try again")
    eq(t, "fill", vod_f("vod.resumeAt", { time: "12:34" }), "Resume from 12:34")
    eq(t, "thousands", vod_thousands(1234567), "1,234,567")
    eq(t, "thousands small", vod_thousands(999), "999")
    eq(t, "titles", vod_titlesText(1234), "1,234 titles")
    eq(t, "one title", vod_titlesText(1), "1 title")
    eq(t, "rating", vod_ratingText("7.45"), "7.5")
    eq(t, "rating int", vod_ratingText(8), "8.0")
    eq(t, "rating none", vod_ratingText(""), "")
    eq(t, "rating zero", vod_ratingText("0"), "")
    eq(t, "meta", vod_metaLine({ year: "2010", rating: "7.4" }, 5520), "2010 · 1h 32m · 7.4/10")
    eq(t, "meta year only", vod_metaLine({ year: "2010-05-01", rating: "" }, 0), "2010")
    eq(t, "meta none", vod_metaLine({ year: "", rating: "" }, 0), "")
end sub

sub testCategories(t as object)
    groups = [{ id: "a", name: "Movies | Action", count: 12, index: 0 }, { id: "b", name: "EN | Drama", count: 3, index: 1 }]
    cats = vod_categories("movie", groups, { all: 15, continue: 2 })
    eq(t, "category count", cats.Count(), 6)
    eq(t, "first all", cats[0].id, "all")
    eq(t, "all count", cats[0].count, 15)
    eq(t, "continue count", cats[1].count, 2)
    eq(t, "mylist unknown", cats[2].count, -1)
    eq(t, "recent", cats[3].id, "recent")
    eq(t, "group id", cats[4].id, "g0")
    eq(t, "section prefix dropped", cats[4].name, "Action")
    eq(t, "group name kept", cats[4].groupName, "Movies | Action")
    eq(t, "country tag kept", cats[5].name, "EN | Drama")
    eq(t, "group index", cats[5].groupIndex, 1)
    eq(t, "category index", vod_categoryIndex(cats, "g1"), 5)
    eq(t, "category index missing", vod_categoryIndex(cats, "g9"), -1)
    eq(t, "total", vod_totalCount(groups), 15)
    w = cache_beginSync("quality")
    tag = Chr(&h2074) + Chr(&h1D37)
    groups = cache_putGroups(w, "movie", [{ name: "TOP MOVIES " + tag, count: 49 }, { name: "TOP MOVIES", count: 1 }])
    cats = vod_categories("movie", groups, {})
    eq(t, "Roku-readable 4K tag", cats[4].name, "4K TOP MOVIES")
    eq(t, "parental group key stays stable", cats[4].groupName, "TOP MOVIES")
    eq(t, "regular category stays distinct", cats[5].name, "TOP MOVIES")
    cache_abort(w)
    ok(t, "special", vod_isSpecialCategory("mylist"))
    ok(t, "not special", not vod_isSpecialCategory("g0"))
    eq(t, "series prefix", vod_sectionlessName("TV Series: Comedy", "series"), "Comedy")
    eq(t, "series word only", vod_sectionlessName("Series |", "series"), "Series |")
    eq(t, "movies prefix on series page", vod_sectionlessName("Movies | Comedy", "series"), "Movies | Comedy")
    eq(t, "word inside", vod_sectionlessName("Moviestar Classics", "movie"), "Moviestar Classics")
    eq(t, "vod dash", vod_sectionlessName("VOD - Kids", "movie"), "Kids")
    eq(t, "sort key", vod_sortKey("year"), "year")
    eq(t, "sort key unknown", vod_sortKey("rating"), "added")
    eq(t, "sort key invalid", vod_sortKey(invalid), "added")
    eq(t, "sort name", vod_sortName("name"), "A-Z")
end sub

function names(items as object) as string
    out = []
    for each item in items
        out.Push(item.name)
    end for
    return u_join(out, ",")
end function

sub testSort(t as object)
    items = [
        { id: "1", name: "beta", year: "2001", added: 100 },
        { id: "2", name: "Alpha", year: "", added: 300 },
        { id: "3", name: "gamma", year: "2010", added: 200 },
        { id: "4", name: "Delta", year: "2001", added: 300 }
    ]
    vod_sortItems(items, "name")
    eq(t, "a-z case-insensitive", names(items), "Alpha,beta,Delta,gamma")
    vod_sortItems(items, "added")
    eq(t, "added newest first, ties a-z", names(items), "Alpha,Delta,gamma,beta")
    vod_sortItems(items, "year")
    eq(t, "year newest first, no year last", names(items), "gamma,beta,Delta,Alpha")
    ok(t, "sort key removed", not items[0].DoesExist("vodkey"))
    eq(t, "page jump", vod_pageJump(3, 1, 5, 2, 40), 13)
    eq(t, "page jump clamps end", vod_pageJump(35, 1, 5, 2, 40), 39)
    eq(t, "page jump back", vod_pageJump(3, -1, 5, 2, 40), 0)
    eq(t, "page jump empty", vod_pageJump(0, 1, 5, 2, 0), 0)
end sub

sub testYears(t as object)
    eq(t, "year text", vod_yearOf({ year: "2010" }), 2010)
    eq(t, "year date", vod_yearOf({ year: "1999-12-31" }), 1999)
    eq(t, "year number", vod_yearOf({ year: 2008 }), 2008)
    eq(t, "year junk", vod_yearOf({ year: "n/a" }), 0)
    eq(t, "year out of range", vod_yearOf({ year: "1700" }), 0)
    eq(t, "year missing", vod_yearOf({}), 0)
    eq(t, "decade", vod_decadeOf(1999), 1990)
    eq(t, "decade none", vod_decadeOf(0), 0)
    d = vod_decades([{ year: "2012" }, { year: "1995" }, { year: "2019" }, { year: "" }])
    eqJson(t, "decades newest first", d, [{ count: 2, decade: 2010 }, { count: 1, decade: 1990 }])
    eq(t, "decade label", vod_decadeLabel(1990), "1990s")
    eq(t, "all years label", vod_decadeLabel(0), "All years")
end sub

sub testView(t as object)
    items = []
    for each part in demo_movies()
        for each item in part.items
            items.Push(item)
        end for
    end for
    base = { sourceId: "demo", kind: "movie", sort: "added", hideWatched: false, decade: 0, watched: {}, order: [] }

    v = vod_buildView(items, u_merge(base, { category: "all" }))
    eq(t, "all count", v.items.Count(), 7)
    eq(t, "all newest first", v.items[0].name, "For Bigger Fun")
    eqJson(t, "all decades", v.decades, [{ count: 5, decade: 2010 }, { count: 2, decade: 2000 }])

    v = vod_buildView(items, u_merge(base, { category: "all", sort: "name" }))
    eq(t, "a-z first", v.items[0].name, "Big Buck Bunny")
    eq(t, "a-z last", v.items[6].name, "Tears of Steel")

    v = vod_buildView(items, u_merge(base, { category: "all", decade: 2000 }))
    eq(t, "decade filter", names(v.items), "Elephants Dream,Big Buck Bunny")
    v = vod_buildView(items, u_merge(base, { category: "all", decade: 2000, sort: "year" }))
    eq(t, "decade filter by year", names(v.items), "Big Buck Bunny,Elephants Dream")
    eq(t, "decades before the decade filter", v.decades.Count(), 2)

    watched = { "demo|movie|d-m-1": true, "demo|movie|d-m-7": true }
    v = vod_buildView(items, u_merge(base, { category: "all", hideWatched: true, watched: watched }))
    eq(t, "hide watched", v.items.Count(), 5)
    ok(t, "watched gone", names(v.items).Instr("Big Buck Bunny") < 0)

    order = ["demo|movie|d-m-3", "other|movie|d-m-1", "demo|movie|gone", "demo|movie|d-m-2", "demo|movie|d-m-3"]
    v = vod_buildView(items, u_merge(base, { category: "mylist", order: order }))
    eq(t, "my list keeps its order, skips other sources, gone and repeated", names(v.items), "Sintel,Elephants Dream")
    v = vod_buildView(items, u_merge(base, { category: "mylist", order: order, sort: "name" }))
    eq(t, "my list a-z", names(v.items), "Elephants Dream,Sintel")
    v = vod_buildView(items, u_merge(base, { category: "continue", order: [] }))
    eq(t, "continue empty", v.items.Count(), 0)

    noDate = [{ id: "x", name: "Old", added: 0 }, { id: "y", name: "New", added: 5 }]
    v = vod_buildView(noDate, u_merge(base, { category: "recent" }))
    eq(t, "recent skips undated", names(v.items), "New")
    many = []
    for i = 1 to 130
        many.Push({ id: i.ToStr(), name: "T" + i.ToStr(), added: i })
    end for
    v = vod_buildView(many, u_merge(base, { category: "recent" }))
    eq(t, "recent capped", v.items.Count(), 100)
    eq(t, "recent newest", v.items[0].name, "T130")

    v = vod_buildView(items, u_merge(base, { category: "g0" }))
    eq(t, "group view uses its items", v.items.Count(), 7)
end sub

sub testMarks(t as object)
    watched = vod_watchedSet(["s|movie|1", "s|episode|e9", 3])
    ok(t, "watched set", vod_isWatched(watched, "s|movie|1"))
    ok(t, "watched set skips junk", watched.Count() = 2)
    ok(t, "resumable", vod_isResumable({ p: 60, d: 600 }))
    ok(t, "too early", not vod_isResumable({ p: 5, d: 600 }))
    ok(t, "near end", not vod_isResumable({ p: 580, d: 600 }))
    ok(t, "no duration", vod_isResumable({ p: 60, d: 0 }))
    ok(t, "invalid entry", not vod_isResumable(invalid))

    positions = [
        { r: "s|episode|e2", p: 100, d: 1000, s: "s|series|A" },
        { r: "s|movie|2", p: 300, d: 600 },
        { r: "s|episode|e1", p: 500, d: 1000, s: "s|series|A" },
        { r: "s|movie|1", p: 120, d: 600 },
        { r: "s|episode|e9", p: 200, d: 1000, s: "s|series|B" },
        { r: "t|movie|5", p: 120, d: 600 },
        { r: "s|movie|3", p: 2, d: 600 }
    ]
    eqJson(t, "continue movies", vod_continueRefs(positions, watched, "movie", "s"), ["s|movie|2"])
    eqJson(t, "continue series", vod_continueRefs(positions, watched, "series", "s"), ["s|series|A"])
    p = vod_progressMap(positions, watched, "movie", "s")
    eq(t, "progress movie", p["s|movie|2"], 0.5)
    ok(t, "watched movie no bar", not p.DoesExist("s|movie|1"))
    p = vod_progressMap(positions, watched, "series", "s")
    eq(t, "progress series newest episode", p["s|series|A"], 0.1)
    ok(t, "series with watched newest episode", not p.DoesExist("s|series|B"))
    eq(t, "resume of", vod_resumeOf(positions, watched, "s|movie|2"), 300)
    eq(t, "resume of watched", vod_resumeOf(positions, watched, "s|movie|1"), 0)
    eq(t, "resume of too early", vod_resumeOf(positions, watched, "s|movie|3"), 0)
    eq(t, "resume of none", vod_resumeOf(positions, watched, "s|movie|9"), 0)
    eq(t, "position entry", vod_positionEntry(positions, "s|movie|2").p, 300)

    mylist = [{ r: "s|movie|1" }, { r: "s|series|A" }, { r: "s|movie|2" }, { r: "t|movie|1" }]
    eqJson(t, "my list newest first", vod_myListRefs(mylist, "movie", "s"), ["s|movie|2", "s|movie|1"])
    eqJson(t, "my list series", vod_myListRefs(mylist, "series", "s"), ["s|series|A"])
end sub

function demoOrder() as object
    res = demo_seriesInfo({}, "d-s-1")
    return vod_episodeOrder(vod_sortedSeasons(res.data.seasons))
end function

sub testEpisodes(t as object)
    seasons = [
        { num: 0, name: "Specials", episodes: [{ id: "sp1", num: 1 }] },
        { num: 2, name: "", episodes: [{ id: "b2", num: 2 }, { id: "b1", num: 1 }] },
        { num: 1, name: "", episodes: [{ id: "a10", num: 10 }, { id: "a2", num: 2 }, { id: "a1", num: 1 }] }
    ]
    sorted = vod_sortedSeasons(seasons)
    eq(t, "seasons ascending, specials last", sorted[0].num.ToStr() + sorted[1].num.ToStr() + sorted[2].num.ToStr(), "120")
    order = vod_episodeOrder(sorted)
    ids = []
    for each e in order
        ids.Push(e.id)
    end for
    eq(t, "play order", u_join(ids, ","), "a1,a2,a10,b1,b2,sp1")
    eq(t, "season added", order[3].season, 2)
    ok(t, "input untouched", not seasons[1].episodes[0].DoesExist("season"))
    eq(t, "next in season", vod_nextEpisode(order, 0), 1)
    eq(t, "next across seasons", vod_nextEpisode(order, 2), 3)
    eq(t, "never into specials", vod_nextEpisode(order, 4), -1)
    eq(t, "past the end", vod_nextEpisode(order, 5), -1)
    eq(t, "bad index", vod_nextEpisode(order, -1), -1)
    walk = vod_playList(order, 3)
    eq(t, "play list regular", walk.list.Count(), 5)
    eq(t, "play list index", walk.index, 3)
    walk = vod_playList(order, 5)
    eq(t, "play list specials", walk.list.Count(), 1)
    eq(t, "play list specials index", walk.index, 0)
    eq(t, "play list bad", vod_playList(order, 9).list.Count(), 0)
    eq(t, "season label", vod_seasonLabel(3), "Season 3")
    eq(t, "specials label", vod_seasonLabel(0), "Specials")
    eq(t, "empty seasons", vod_sortedSeasons(invalid).Count(), 0)
    demo = demoOrder()
    eq(t, "demo order", demo.Count(), 5)
    eq(t, "demo second season", demo[3].season, 2)
    ok(t, "all watched none", not vod_allWatched([], {}, "s"))
    ok(t, "all watched", vod_allWatched([{ id: "1" }, { id: "2" }], { "s|episode|1": true, "s|episode|2": true }, "s"))
    ok(t, "not all watched", not vod_allWatched([{ id: "1" }, { id: "2" }], { "s|episode|1": true }, "s"))
end sub

sub testResumeTarget(t as object)
    order = demoOrder()
    ' d-e-1..3 season 1, d-e-4..5 season 2
    isInvalid(t, "no episodes", vod_resumeTarget([], [], {}, "demo"))
    r = vod_resumeTarget(order, [], {}, "demo")
    eq(t, "fresh starts at the first", r.index, 0)
    ok(t, "fresh not resumed", r.resume = false)

    positions = [{ r: "demo|episode|d-e-2", p: 7, d: 15, s: "demo|series|d-s-1" }]
    r = vod_resumeTarget(order, positions, {}, "demo")
    eq(t, "resume newest unfinished", r.index, 1)
    ok(t, "resumed", r.resume)
    eq(t, "resume position", r.position, 7)

    watched = { "demo|episode|d-e-1": true, "demo|episode|d-e-2": true }
    positions = [{ r: "demo|episode|d-e-2", p: 14, d: 15 }, { r: "demo|episode|d-e-1", p: 6, d: 15 }]
    r = vod_resumeTarget(order, positions, watched, "demo")
    eq(t, "after the newest finished", r.index, 2)
    ok(t, "next not resumed", r.resume = false)

    watched = { "demo|episode|d-e-3": true }
    positions = [{ r: "demo|episode|d-e-3", p: 15, d: 15 }]
    r = vod_resumeTarget(order, positions, watched, "demo")
    eq(t, "finished season moves to the next season", r.index, 3)

    positions = [{ r: "demo|episode|d-e-4", p: 2, d: 15 }]
    r = vod_resumeTarget(order, positions, {}, "demo")
    eq(t, "barely started replays it", r.index, 3)

    watched = { "demo|episode|d-e-1": true }
    positions = [{ r: "demo|episode|d-e-5", p: 15, d: 15 }]
    watched["demo|episode|d-e-5"] = true
    r = vod_resumeTarget(order, positions, watched, "demo")
    eq(t, "last finished falls back to the first unwatched", r.index, 1)

    all = {}
    for each e in order
        all[vod_episodeRef("demo", e)] = true
    end for
    r = vod_resumeTarget(order, [], all, "demo")
    eq(t, "all watched starts over", r.index, 0)

    positions = [{ r: "other|episode|x", p: 100, d: 1000 }]
    r = vod_resumeTarget(order, positions, {}, "demo")
    eq(t, "other series ignored", r.index, 0)
end sub

sub testSeriesWatched(t as object)
    all = ["s|episode|1", "s|episode|2", "s|episode|3"]
    watched = { "s|episode|1": true }
    w = vod_seriesWatchedWrite(all, watched, false, invalid, true)
    eqJson(t, "whole series watched", w.refs, ["s|episode|2", "s|episode|3"])
    ok(t, "whole series sets the series mark", w.series)
    w = vod_seriesWatchedWrite(all, watched, true, invalid, false)
    eqJson(t, "whole series unwatched", w.refs, ["s|episode|1"])
    ok(t, "whole series clears the series mark", w.series and not w.watched)
    w = vod_seriesWatchedWrite(all, watched, false, ["s|episode|2"], true)
    ok(t, "some left unwatched: no series mark", not w.series)
    w = vod_seriesWatchedWrite(all, watched, false, ["s|episode|2", "s|episode|3"], true)
    ok(t, "none left: series mark", w.series)
    w = vod_seriesWatchedWrite(all, watched, true, ["s|episode|1"], false)
    ok(t, "unmarking clears a set series mark", w.series)
    w = vod_seriesWatchedWrite(all, watched, false, ["s|episode|1"], false)
    ok(t, "unmarking with no series mark", not w.series)
    w = vod_seriesWatchedWrite([], {}, false, [], true)
    ok(t, "no episodes no series mark", not w.series)
end sub

sub testTitles(t as object)
    eq(t, "series and code", vod_cleanEpisodeTitle("Captain Kindling - S01E02 - Last Call", "Captain Kindling", 1, 2), "Last Call")
    eq(t, "trailing code", vod_cleanEpisodeTitle("Last Call S01E02", "Other", 1, 2), "Last Call")
    eq(t, "x code", vod_cleanEpisodeTitle("1x02 Last Call", "", 1, 2), "Last Call")
    eq(t, "other episode's code stays", vod_cleanEpisodeTitle("S01E03 - Pilot", "", 1, 2), "S01E03 - Pilot")
    eq(t, "only series", vod_cleanEpisodeTitle("Captain Kindling S01E02", "Captain Kindling", 1, 2), "")
    eq(t, "same as series", vod_cleanEpisodeTitle("captain kindling", "Captain Kindling", 1, 2), "")
    eq(t, "series word kept without separator", vod_cleanEpisodeTitle("Lost Souls", "Lost", 1, 2), "Lost Souls")
    eq(t, "plain", vod_cleanEpisodeTitle("Pilot", "Lost", 1, 1), "Pilot")
    eq(t, "episode title fallback", vod_episodeTitle({ title: "S01E04", num: 4, season: 1 }, "Show"), "Episode 4")
    eq(t, "subtitle", vod_episodeSubtitle({ title: "Show - S02E05 - Finale", num: 5, season: 2 }, "Show"), "S2 E5 · Finale")
    eq(t, "subtitle code only", vod_episodeSubtitle({ title: "", num: 5, season: 2 }, "Show"), "S2 E5")
end sub

sub testRequests(t as object)
    movie = demo_movies()[0].items[2]
    r = vod_movieRequest("demo", movie, { duration: 888 }, 120)
    eq(t, "movie mode", r.mode, "vod")
    eq(t, "movie kind", r.kind, "movie")
    eq(t, "movie ref", r.ref, "demo|movie|d-m-3")
    eq(t, "movie item ref", r.item.ref, "demo|movie|d-m-3")
    eq(t, "movie list", r.list.Count(), 1)
    eq(t, "movie start", r.startPosition, 120)
    eq(t, "movie title", r.title, "Sintel")
    eq(t, "movie subtitle", r.subtitle, "2010 · 14m · 7.4/10")
    ok(t, "movie item keeps url", u_str(r.item.url) <> "")
    ok(t, "source item untouched", not movie.DoesExist("ref"))

    order = demoOrder()
    series = demo_seriesList()[0].items[0]
    r = vod_episodeRequest("demo", series, order, 3, 0)
    eq(t, "episode kind", r.kind, "episode")
    eq(t, "episode list", r.list.Count(), 5)
    eq(t, "episode index", r.index, 3)
    eq(t, "episode item", r.item.id, "d-e-4")
    eq(t, "episode ref", r.ref, "demo|episode|d-e-4")
    eq(t, "series ref", r.seriesRef, "demo|series|d-s-1")
    eq(t, "episode title", r.title, "Chromecast Shorts")
    eq(t, "episode subtitle", r.subtitle, "S2 E1 · For Bigger Joyrides")
    eq(t, "episode name", r.item.name, "Chromecast Shorts S2 E1")
    eq(t, "position info", r.item.positionInfo.s, "demo|series|d-s-1")
    eq(t, "position info label", r.list[0].positionInfo.e, "S1 E1")
    eq(t, "list items have refs", r.list[4].ref, "demo|episode|d-e-5")
    eq(t, "empty order", vod_episodeRequest("demo", series, [], 0, 0).list.Count(), 0)
end sub
