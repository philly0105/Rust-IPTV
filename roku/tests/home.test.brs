' @libs: Util.brs Model.brs Cache.brs Strings.brs Store.brs Parental.brs Demo.brs Search.brs HomeData.brs HomeLayout.brs Home.brs
' Tests for lib/Home.brs: resolving Store refs against the cached demo catalog, Recently added,
' card models, rails, hero, menus, play requests, scrolling maths and recent searches.

sub Main()
    t = newTest()
    m.stFakeRegistry = {}
    src = mdl_demoSource()
    st_saveSource(src)
    demo_sync(src, invalid)
    srch_writeIndex(src)
    cache_writeInfo("demo", "series", "d-s-1", demo_seriesInfo(src, "d-s-1").data)

    ' --- text ---
    eq(t, "own string", home_t("home.myList"), "My List")
    eq(t, "falls back to Strings.brs", home_t("common.retry"), "Try again")
    eq(t, "missing key", home_t("nope.key"), "nope.key")
    eq(t, "format", home_f("search.results", { count: 3, query: "bbc" }), "3 results for " + Chr(34) + "bbc" + Chr(34))

    ' --- resolving ---
    ctx = home_newCtx()
    r = home_resolveRef(ctx, "demo|live|d-l-4")
    eq(t, "resolve live group index", r.groupIndex, 1)
    eq(t, "resolve live group", r.group, "Sports")
    eq(t, "resolve live item", r.item.name, "UK | Demo Sports 1 HD")
    r = home_resolveRef(ctx, "demo|movie|d-m-6")
    eq(t, "resolve movie", r.item.name, "For Bigger Escapes")
    eq(t, "resolve movie group", r.group, "Shorts")
    r = home_resolveRef(ctx, "demo|series|d-s-2")
    eq(t, "resolve series", r.item.name, "Open Movie Classics")
    isInvalid(t, "resolve gone", home_resolveRef(ctx, "demo|movie|nope"))
    isInvalid(t, "resolve prefix id is not a match", home_resolveRef(ctx, "demo|movie|d-m"))
    isInvalid(t, "resolve bad ref", home_resolveRef(ctx, "junk"))
    isInvalid(t, "resolve episode ref", home_resolveRef(ctx, "demo|episode|d-e-1"))
    isInvalid(t, "resolve unknown source", home_resolveRef(ctx, "ghost|live|1"))

    ' Without search.txt (catalog from before the index), the group files are searched.
    saved = cache_readText("demo", "search.txt")
    DeleteFile(cache_dir("demo") + "/search.txt")
    r = home_resolveRef(home_newCtx(), "demo|live|d-l-7")
    eq(t, "resolve without index", r.groupIndex, 2)
    cache_writeText("demo", "search.txt", saved)

    ' Episodes resolve through the series' cached info.
    e = home_resolveEpisode(ctx, { r: "demo|episode|d-e-5", n: "Meltdowns", p: 5, d: 15, s: "demo|series|d-s-1", e: "S2 E2" })
    eq(t, "episode item", e.item.title, "For Bigger Meltdowns")
    eq(t, "episode season", e.season, 2)
    eq(t, "episode index", e.index, 1)
    eq(t, "episode season list", e.list.Count(), 2)
    eq(t, "episode series", e.series.name, "Chromecast Shorts")
    eq(t, "episode group", e.group, "Demo series")
    e = home_resolveEpisode(ctx, { r: "demo|episode|d-e-2", s: "d-s-1" })
    eq(t, "episode with a series id", e.item.title, "For Bigger Escapes")
    e = home_resolveEpisode(ctx, { r: "demo|episode|d-e-6", s: "d-s-2" })
    isInvalid(t, "episode without cached info", e.item)
    eq(t, "episode without info keeps series", e.series.name, "Open Movie Classics")
    e = home_resolveEpisode(ctx, { r: "demo|episode|d-e-1" })
    eq(t, "episode without series", e.seriesId, "")
    isInvalid(t, "not an episode", home_resolveEpisode(ctx, { r: "demo|movie|d-m-1" }))

    ' --- Recently added ---
    recent = home_recent(ctx, ["demo", "ghost"], "movie", 3)
    eqJson(t, "recent newest first", itemIds(recent), ["d-m-7", "d-m-6", "d-m-5"])
    eq(t, "recent source", recent[0].sourceId, "demo")
    eq(t, "recent group", recent[0].group, "Shorts")
    recent = home_recent(ctx, ["demo"], "series", 10)
    eqJson(t, "recent series", itemIds(recent), ["d-s-2", "d-s-1"])

    ' --- Store lists -> request -> load ---
    st_toggleFavorite("demo|live|d-l-1", "Demo News FHD")
    st_toggleFavorite("demo|movie|d-m-2", "Elephants Dream")
    st_toggleFavorite("demo|live|d-l-6", "Demo Kids")
    st_addHistory("demo|live|d-l-5", "Demo Sports 2 4K")
    st_addHistory("demo|live|gone", "Gone channel")
    st_setPosition("demo|movie|d-m-3", "Sintel", 300, 600)
    st_setPosition("demo|episode|d-e-5", "Meltdowns", 5, 15, { s: "demo|series|d-s-1", e: "S2 E2" })
    st_toggleMyList("demo|series|d-s-2", "Open Movie Classics")
    lists = home_requestLists(["resume", "favLive", "history", "mylist", "favorites"])
    eq(t, "request resume", lists.resume.Count(), 2)
    eq(t, "request resume newest first", lists.resume[0].r, "demo|episode|d-e-5")
    eqJson(t, "request favLive is live only, newest first", refsOf(lists.favLive), ["demo|live|d-l-6", "demo|live|d-l-1"])
    eq(t, "request favorites all kinds", lists.favorites.Count(), 3)
    eq(t, "request history", lists.history.Count(), 2)
    eq(t, "request mylist", lists.mylist.Count(), 1)

    data = home_load({ lists: lists, sourceIds: ["demo", "ghost"], recentLimit: 5 })
    eqJson(t, "load missing", data.missing, ["ghost"])
    eq(t, "load history resolved", data.lists.history.Count(), 2)
    isInvalid(t, "load gone item", data.lists.history[0].res)
    eq(t, "load history item", data.lists.history[1].res.item.name, "Demo Sports 2 4K")
    eq(t, "load recent movies", data.recent.movie.Count(), 5)
    eq(t, "load recent series", data.recent.series.Count(), 2)

    ' --- cards and rails ---
    rails = home_homeRails(data)
    eqJson(t, "rail ids", railIds(rails), ["resume", "favLive", "history", "mylist", "recentMovie", "recentSeries"])
    resume = rails[0].cards
    eq(t, "resume cards", resume.Count(), 2)
    eq(t, "episode card title is the series", resume[0].title, "Chromecast Shorts")
    eq(t, "episode card subtitle", resume[0].subtitle, "S2 E2 · 10s left")
    eq(t, "episode card kind", resume[0].kind, "episode")
    eq(t, "movie resume subtitle", resume[1].subtitle, "5m left")
    eq(t, "movie resume progress", resume[1].progress, 0.5)
    eq(t, "movie resume position", resume[1].position, 300)
    eq(t, "movie resume poster", resume[1].cardType, "poster")
    eq(t, "fav channel card", rails[1].cards[0].cardType, "channel")
    eq(t, "fav channel subtitle is group", rails[1].cards[0].subtitle, "Kids")
    eq(t, "history drops gone items", rails[2].cards.Count(), 1)
    eq(t, "mylist card", rails[3].cards[0].title, "Open Movie Classics")
    eq(t, "recent movie first", rails[4].cards[0].id, "d-m-7")
    eq(t, "recent movie subtitle is year", rails[4].cards[0].subtitle, "2013")
    eq(t, "cards carry their rail", rails[4].cards[0].listId, "recentMovie")
    sintel = home_itemCard("x", "movie", "demo", cache_items("demo", "movie", 0)[2], "Open movies")
    eq(t, "item card resume mark", sintel.progress, 0.5)
    st_setWatched("demo|movie|d-m-3", true)
    sintel = home_itemCard("x", "movie", "demo", cache_items("demo", "movie", 0)[2], "Open movies")
    ok(t, "item card watched", sintel.watched)
    eq(t, "watched hides progress", sintel.progress, 0)
    st_setWatched("demo|movie|d-m-3", false)

    ' --- hero ---
    hero = home_pickHero(rails)
    eq(t, "hero is top resume", hero.card.key, "demo|episode|d-e-5")
    eq(t, "hero kicker", hero.kicker, "CONTINUE WATCHING")
    rails[0].cards = []
    hero = home_pickHero(rails)
    eq(t, "hero falls back to newest added", hero.card.key, "demo|series|d-s-2")
    eq(t, "hero new kicker", hero.kicker, "RECENTLY ADDED")
    isInvalid(t, "no hero", home_pickHero([{ id: "resume", cards: [] }]))
    eqJson(t, "hero episode actions", actionIds(home_heroActions(resume[0])), ["resume", "series"])
    eqJson(t, "hero movie resume actions", actionIds(home_heroActions(resume[1])), ["resume", "details"])
    seriesCard = rails[3].cards[0]
    eq(t, "hero series in My List", home_heroActions(seriesCard)[1].label, "Remove from My List")
    eqJson(t, "hero new movie actions", actionIds(home_heroActions(rails[4].cards[0])), ["play", "details"])

    eq(t, "hero meta episode", home_heroMeta(resume[0], invalid), "S2 E2  ·  For Bigger Meltdowns  ·  10s left")
    eq(t, "hero meta unresolved episode", home_heroMeta(noEpisodeCard(resume[0]), invalid), "S2 E2 · 10s left")
    eq(t, "remain text", home_remainText(30, 0), "Resume at 0:30")
    eq(t, "remain text none", home_remainText(0, 100), "")
    eq(t, "hero meta resume movie", home_heroMeta(resume[1], { genre: "Animation", duration: 600 }), "2010  ·  Animation  ·  5m left  ·  Rated 7.4")
    eq(t, "hero meta new movie", home_heroMeta(rails[4].cards[0], { duration: 600 }), "2013  ·  10m")
    eq(t, "hero meta series", home_heroMeta(seriesCard, { genre: "Animation", seasons: [{}, {}] }), "2006  ·  Animation  ·  2 seasons  ·  Rated 6.8")
    eq(t, "hero meta series before info", home_heroMeta(seriesCard, invalid), "2006  ·  Rated 6.8")

    ' --- actions and menus ---
    eq(t, "OK on channel", home_defaultAction(rails[1].cards[0]), "play")
    eq(t, "OK on resume movie", home_defaultAction(resume[1]), "resume")
    eq(t, "OK on episode", home_defaultAction(resume[0]), "resume")
    eq(t, "OK on new movie", home_defaultAction(rails[4].cards[0]), "details")
    eq(t, "OK on series", home_defaultAction(seriesCard), "details")
    noEpisode = u_copy(resume[0])
    noEpisode.item = invalid
    eq(t, "OK on unresolved episode", home_defaultAction(noEpisode), "series")
    hist = rails[2].cards[0]
    eqJson(t, "history channel menu", actionIds(home_menuItems(hist)), ["play", "fav", "removeHistory", "openLive"])
    eq(t, "fav toggle label off", home_menuItems(hist)[1].label, "Add to Favorites")
    eq(t, "fav toggle label on", home_menuItems(rails[1].cards[0])[1].label, "Remove from Favorites")
    eqJson(t, "resume movie menu", actionIds(home_menuItems(resume[1])), ["resume", "start", "details", "removeResume", "watched"])
    eqJson(t, "episode menu", actionIds(home_menuItems(resume[0])), ["resume", "start", "series", "removeResume", "watched"])
    eqJson(t, "unresolved episode menu", actionIds(home_menuItems(noEpisode)), ["series", "removeResume", "watched"])
    eqJson(t, "new movie menu", actionIds(home_menuItems(rails[4].cards[0])), ["play", "details", "mylist", "fav"])
    eqJson(t, "series menu", actionIds(home_menuItems(seriesCard)), ["details", "mylist", "fav"])

    ' --- play requests ---
    zap = [rails[1].cards[0], rails[1].cards[1], { kind: "live", sourceId: "other", key: "other|live|1", item: { id: "1" } }]
    req = home_playRequest(rails[1].cards[1], "play", zap)
    eq(t, "live mode", req.mode, "live")
    eq(t, "live zap list keeps the source", req.list.Count(), 2)
    eq(t, "live index", req.index, 1)
    eq(t, "live item", req.item.id, "d-l-1")
    req = home_playRequest(hist, "play", [])
    eq(t, "live alone", req.list.Count(), 1)
    req = home_playRequest(resume[1], "resume", [])
    eq(t, "movie resume start", req.startPosition, 300)
    eq(t, "movie kind", req.kind, "movie")
    req = home_playRequest(resume[1], "start", [])
    eq(t, "movie start over", req.startPosition, 0)
    req = home_playRequest(sintel, "play", [])
    eq(t, "movie play resumes a saved position", req.startPosition, 300)
    req = home_playRequest(resume[0], "resume", [])
    eq(t, "episode kind", req.kind, "episode")
    eq(t, "episode subtitle", req.subtitle, "S2 E2 · For Bigger Meltdowns")
    eq(t, "episode season list", req.list.Count(), 2)
    eq(t, "episode index", req.index, 1)
    eq(t, "episode start", req.startPosition, 5)
    eq(t, "episode series id", req.seriesId, "d-s-1")

    ' --- library ---
    libData = home_load({ lists: home_requestLists(["favorites", "mylist", "resume", "history"]), sourceIds: ["demo"], recentLimit: 0 })
    eq(t, "library load skips recent", libData.recent.movie.Count(), 0)
    sections = home_librarySections("favorites", libData)
    eqJson(t, "favorites sections", railIds(sections), ["favLive", "favMovie"])
    eq(t, "favorites channels", sections[0].cards.Count(), 2)
    eq(t, "section sets listId", sections[1].cards[0].listId, "favMovie")
    eqJson(t, "mylist sections", railIds(home_librarySections("mylist", libData)), ["mylistSeries"])
    eqJson(t, "resume section", railIds(home_librarySections("resume", libData)), ["resume"])
    eqJson(t, "recent section", railIds(home_librarySections("recent", libData)), ["history"])
    eq(t, "list of favLive", home_listSection("favLive"), "favorites")
    eq(t, "list of mylistMovie", home_listSection("mylistMovie"), "mylist")
    eq(t, "list of resume", home_listSection("resume"), "positions")
    eq(t, "list of history", home_listSection("history"), "history")
    eq(t, "list of search", home_listSection("searchLive"), "")
    eq(t, "library tabs", home_libraryTabs().Count(), 4)

    ' --- search rails ---
    srails = home_searchRails(srch_search("demo", [src], 10).data)
    eqJson(t, "search rail ids", railIds(srails), ["searchLive", "searchMovie", "searchSeries"])
    eq(t, "search channels", srails[0].cards.Count(), 6)
    eq(t, "search channel card", srails[0].cards[0].cardType, "channel")
    eq(t, "search no series", srails[2].cards.Count(), 0)
    srails = home_searchRails(srch_search("open", [src], 10).data)
    eq(t, "search series", srails[2].cards[0].title, "Open Movie Classics")
    eq(t, "search series card", srails[2].cards[0].listId, "searchSeries")

    ' --- now playing ---
    groups = home_channelsBySource(zap)
    eq(t, "channels by source", groups.Count(), 2)
    eq(t, "channels of demo", groups[0].channels.Count(), 2)
    patch = home_nowPatch(rails[1].cards[1], { "d-l-1": { now: { start: 1000, stop: 2000, title: "Evening News" }, next: invalid } }, 1500)
    eq(t, "now title", patch.subtitle, "Evening News")
    eq(t, "now progress", patch.progress, 0.5)
    isInvalid(t, "nothing on", home_nowPatch(rails[1].cards[1], { "d-l-1": { now: invalid } }, 1500))
    isInvalid(t, "channel not in answer", home_nowPatch(rails[1].cards[1], {}, 1500))

    ' --- layout ---
    compact = home_cardMetrics("poster")
    eq(t, "compact home shelf shows eight posters", home_visibleCount(1616, compact.w, compact.stride), 8)
    ok(t, "hero and first poster shelf fit", 602 + home_railHeight("poster") <= 1000)
    eq(t, "visible at least one", home_visibleCount(100, 200, 224), 1)
    eq(t, "offset fits all", home_railOffset(3, 0, 7, 5), 0)
    eq(t, "offset stays", home_railOffset(6, 0, 7, 20), 0)
    eq(t, "offset follows right", home_railOffset(7, 0, 7, 20), 1)
    eq(t, "offset follows left", home_railOffset(2, 5, 7, 20), 2)
    eq(t, "offset clamps at the end", home_railOffset(19, 18, 7, 20), 13)
    eq(t, "page stays while it fits", home_pageY(540, 436, 80, 990), 0)
    eq(t, "page scrolls a low row up", home_pageY(1016, 240, 80, 990), -936)

    ' Registry positions survive when the Roku drops catalog or episode files.
    st_saveSource({ id: "panel", type: "xtream" })
    st_setPosition("panel|movie|91", "Old film", 40, 600)
    st_setPosition("panel|episode|92", "Show S1 E3", 50, 600, { s: "panel|series|93", e: "S1 E3" })
    cache_writeInfo("panel", "movie", "91", { ext: "mkv", poster: "art" })
    savedLists = home_requestLists(["resume"])
    savedData = home_load({ lists: savedLists, sourceIds: ["panel"] })
    recovered = home_homeRails(savedData)[0].cards
    eq(t, "show and movie survive partial cache", recovered.Count(), 4)
    eq(t, "old episode opens its series", home_defaultAction(recovered[0]), "series")
    eq(t, "series id recovered", recovered[0].series.id, "93")
    eq(t, "movie recovers extension", recovered[1].item.ext, "mkv")
    eq(t, "movie recovers poster", recovered[1].image, "art")
    eq(t, "movie recovers position", recovered[1].position, 40)
    pending = home_missingDetails([recovered[0], recovered[0], recovered[1]], {})
    eq(t, "missing episodes share one series request", pending.Count(), 1)
    eq(t, "recover series by its parent id", pending[0].id, "93")
    eq(t, "skip metadata already requested", home_missingDetails(recovered, { "panel|series|93": true }).Count(), 0)
    eqJson(t, "unresolved episode hero opens series", actionIds(home_heroActions(recovered[0])), ["series"])
    st_setHidden(par_groupKey("panel", "movie", "Private"), "Private", true)
    ok(t, "unknown groups respect hidden categories", not par_canRestore("panel", "movie"))
    st_setHidden(par_groupKey("panel", "movie", "Private"), "Private", false)
    for i = 1 to 25
        st_setPosition("panel|movie|m" + i.ToStr(), "Film", 30, 60)
    end for
    savedData = home_load({ lists: home_requestLists(["resume"]), sourceIds: ["panel"] })
    eq(t, "no 20 title cutoff", home_homeRails(savedData)[0].cards.Count(), 29)

    ' --- recent searches ---
    eqJson(t, "push recent", home_pushRecent(["bbc", "News", "sky"], "news ", 3), ["news", "bbc", "sky"])
    eqJson(t, "push recent cap", home_pushRecent(["a", "b", "c"], "d", 3), ["d", "a", "b"])
    eqJson(t, "push empty", home_pushRecent(["a"], "  ", 3), ["a"])
    eq(t, "no recent searches", home_recentSearches().Count(), 0)
    home_saveRecentSearch("Sintel")
    home_saveRecentSearch("bbc")
    home_saveRecentSearch("sintel")
    eqJson(t, "saved searches", home_recentSearches(), ["sintel", "bbc"])
    home_removeRecentSearch("bbc")
    eqJson(t, "removed search", home_recentSearches(), ["sintel"])

    finish(t)
end sub

function noEpisodeCard(card as object) as object
    c = u_copy(card)
    c.item = invalid
    return c
end function

function itemIds(list as object) as object
    out = []
    for each e in list
        out.Push(e.item.id)
    end for
    return out
end function

function refsOf(list as object) as object
    out = []
    for each e in list
        out.Push(e.r)
    end for
    return out
end function

function railIds(rails as object) as object
    out = []
    for each r in rails
        out.Push(r.id)
    end for
    return out
end function

function actionIds(list as object) as object
    out = []
    for each a in list
        out.Push(a.id)
    end for
    return out
end function
