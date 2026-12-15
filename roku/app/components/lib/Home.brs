' Home.brs (prefix home_, owner: home): the render-thread logic behind HomeScreen, SearchScreen
' and LibraryScreen, kept free of SceneGraph nodes so tests/home.test.brs runs it in the
' interpreter. Needs Util.brs, Model.brs, Strings.brs, Store.brs and Parental.brs (cards honour
' parental hiding and read resume marks). The worker side is HomeData.brs (HomeTask), the
' scrolling maths HomeLayout.brs.
'
'   Text        home_t(key), home_f(key, values): this area's strings (falls back to str_t)
'   Requests    home_requestLists(names): the Store lists HomeTask resolves (HomeData.brs)
'   Cards       home_cards(...), home_homeRails(...), home_librarySections(...),
'               home_searchRails(...): card models for the rails, from HomeTask's result or
'               search results
'   Actions     home_heroActions(card), home_menuItems(card), home_defaultAction(card),
'               home_playRequest(card, mode, zap)
'   Searches    home_pushRecent(list, query, max): the recent searches list
'
' A card model is an assocarray:
'   { key (ref), kind (live | movie | series | episode), sourceId, id, cardType (poster |
'     channel), title, subtitle, image, progress (0..1), watched, item, group (group name),
'     listId (the rail it sits in), position, duration (s, resume cards), series (Series item,
'     episodes), seriesId, list, index (an episode's season, for Up next) }

' ---- text ----------------------------------------------------------------------------------------

function home_t(key as string) as string
    v = home_strings().Lookup(key)
    if u_isString(v) then return v
    return str_t(key)
end function

function home_f(key as string, values as object) as string
    return str_fill(home_t(key), values)
end function

function home_strings() as object
    if m.homeStrings <> invalid then return m.homeStrings
    m.homeStrings = {
        "home.resume": "Continue watching",
        "home.favChannels": "Favorite channels",
        "home.recentChannels": "Recently watched channels",
        "home.myList": "My List",
        "home.recentMovies": "Recently added movies",
        "home.recentSeries": "Recently added series",
        "home.kickerResume": "CONTINUE WATCHING",
        "home.kickerNew": "RECENTLY ADDED",
        "home.left": "{time} left",
        "home.resumeAt": "Resume at {time}",
        "home.emptyTitle": "Your Home fills up as you watch",
        "home.emptyBody": "Channels you watch, titles you start and anything you add to My List show up here.",
        "home.browseLive": "Browse Live TV",
        "home.preparing": "Getting your lists ready...",
        "home.preparingStage": "{name}: {stage}",
        "home.preparingCount": "{name}: {stage} {done} of {total}",
        "home.syncFailed": "Couldn't load {name}",
        "home.updating": "Updating {name}",
        "home.season": "1 season",
        "home.seasons": "{count} seasons",
        "home.rated": "Rated {rating}",
        "action.resume": "Resume",
        "action.play": "Play",
        "action.watch": "Watch",
        "action.details": "Details",
        "action.episodes": "View episodes",
        "action.series": "Go to series",
        "action.start": "Play from the beginning",
        "action.addMyList": "Add to My List",
        "action.removeMyList": "Remove from My List",
        "action.addFav": "Add to Favorites",
        "action.removeFav": "Remove from Favorites",
        "action.removeResume": "Remove from Continue watching",
        "action.watched": "Mark as watched",
        "action.removeHistory": "Remove from Recently watched",
        "action.openLive": "Show in Live TV",
        "toast.addedMyList": "Added to My List",
        "toast.removedMyList": "Removed from My List",
        "toast.addedFav": "Added to Favorites",
        "toast.removedFav": "Removed from Favorites",
        "toast.removed": "Removed",
        "toast.watched": "Marked as watched",
        "toast.cleared": "Cleared",
        "toast.wrongPin": "That PIN isn't right. Try again.",
        "toast.gone": "That's no longer in the list. Refresh its source in Sources.",
        "pin.title": "Enter your PIN",
        "pin.body": "Parental controls lock this.",
        "search.title": "Search",
        "search.prompt": "Find channels, movies and series",
        "search.promptBody": "Type with the keyboard, or press * to use voice and the full keyboard.",
        "search.tooShort": "Type at least 2 letters",
        "search.searching": "Searching...",
        "search.results": "{count} results for ""{query}""",
        "search.oneResult": "1 result for ""{query}""",
        "search.noResults": "No matches for ""{query}""",
        "search.noResultsBody": "Check the spelling or try fewer words. A new title shows up after its source refreshes.",
        "search.channels": "Channels",
        "search.movies": "Movies",
        "search.series": "Series",
        "search.recent": "Recent searches",
        "search.voice": "Voice",
        "search.keyboardTitle": "Search",
        "search.keyboardBody": "Say or type a channel, movie or series",
        "search.removeRecent": "Remove from recent searches",
        "search.clearRecent": "Clear recent searches",
        "search.results.hint": "Results",
        "search.timeout": "Search took too long. Press Play to try again.",
        "search.failed": "Search didn't work",
        "library.title": "Library",
        "library.favorites": "Favorites",
        "library.mylist": "My List",
        "library.resume": "Continue watching",
        "library.recent": "Recently watched",
        "library.channels": "Channels",
        "library.movies": "Movies",
        "library.series": "Series",
        "library.loading": "Loading your library...",
        "library.emptyFavorites": "No favorites yet",
        "library.emptyFavoritesBody": "Press * on a channel, movie or series and choose Add to Favorites.",
        "library.emptyMylist": "My List is empty",
        "library.emptyMylistBody": "Press * on a movie or series and choose Add to My List.",
        "library.emptyResume": "Nothing to continue",
        "library.emptyResumeBody": "Movies and episodes you stop partway through show up here.",
        "library.emptyRecent": "No channels watched yet",
        "library.emptyRecentBody": "Channels you watch show up here, newest first.",
        "library.clear": "Clear {list}",
        "library.clearTitle": "Clear {list}?",
        "library.clearBody": "This removes everything in {list}. It can't be undone.",
        "library.clearConfirm": "Clear",
        "hint.tabs": "Tabs",
        "hint.optionsLabel": "Options"
    }
    return m.homeStrings
end function

' The Store entries Home asks HomeTask to resolve (render thread): newest first, capped.
function home_requestLists(names as object) as object
    out = {}
    for each name in names
        if name = "resume" then
            out.resume = home_take(st_continueWatching(), st_caps().positions, "")
            for each entry in out.resume
                p = mdl_parseRef(entry.r)
                if p <> invalid then
                    source = st_source(p.sourceId)
                    entry.restore = u_aa(source).type = "xtream" and par_canRestore(p.sourceId, p.kind)
                end if
            end for
        else if name = "favorites" then
            out.favorites = home_take(st_newestFirst(st_list("favorites")), 150, "")
        else if name = "favLive" then
            out.favLive = home_take(st_newestFirst(st_list("favorites")), 30, "live")
        else if name = "history" then
            out.history = home_take(st_history(), 20, "live")
        else if name = "mylist" then
            out.mylist = home_take(st_newestFirst(st_list("mylist")), 100, "")
        end if
    end for
    return out
end function

' The first `limit` entries of a list (of one ref kind when `kind` is set), as copies.
function home_take(list as object, limit as integer, kind as string) as object
    out = []
    for each e in list
        if out.Count() >= limit then exit for
        if type(e) = "roAssociativeArray" then
            if kind = "" or home_refKind(u_str(e.r)) = kind then out.Push(u_copy(e))
        end if
    end for
    return out
end function

function home_refKind(ref as string) as string
    p = mdl_parseRef(ref)
    if p = invalid then return ""
    return p.kind
end function

' One details request per missing movie or parent series, even with several saved episodes.
function home_missingDetails(cards as object, asked as object) as object
    queue = []
    seen = u_copy(asked)
    for each card in cards
        kind = card.kind
        item = card.item
        if kind = "episode" then
            kind = "series"
            item = card.series
        end if
        if u_aa(item).needsInfo = true then
            ref = mdl_ref(card.sourceId, kind, item.id)
            if not seen.DoesExist(ref) then
                seen[ref] = true
                queue.Push({ ref: ref, sourceId: card.sourceId, kind: kind, id: item.id })
            end if
        end if
    end for
    return queue
end function

' ---- cards ---------------------------------------------------------------------------------------

' Card models for one list from home_load's result (`resolved` = [{ entry, res }]). Items that
' are gone or hidden by parental controls drop out. listId names the rail (it decides the
' context menu). At most `limit` cards.
function home_cards(listId as string, resolved as object, limit as integer) as object
    out = []
    for each r in u_arr(resolved)
        if out.Count() >= limit then exit for
        card = home_cardFromResolved(listId, u_aa(r.entry), r.res)
        if card <> invalid then out.Push(card)
    end for
    return out
end function

function home_cardFromResolved(listId as string, entry as object, res as dynamic) as dynamic
    if type(res) <> "roAssociativeArray" then return invalid
    if res.kind = "episode" then
        if res.item = invalid and res.series = invalid then return invalid
        seriesRef = mdl_ref(res.sourceId, "series", res.seriesId)
        if par_isHidden(res.ref, res.group) or par_isHidden(seriesRef, res.group) then return invalid
        card = home_baseCard(listId, "episode", res.sourceId, res.id, res.ref, res.group, res.item)
        series = u_aa(res.series)
        card.title = u_text(series.name)
        if card.title = "" then card.title = u_text(entry.n)
        card.image = u_text(series.poster)
        if card.image = "" then card.image = u_text(u_aa(res.item).still)
        card.series = res.series
        card.seriesId = res.seriesId
        card.list = res.list
        card.index = res.index
        card.season = res.season
        label = u_text(entry.e)
        if label = "" and res.item <> invalid then label = mdl_episodeLabel(res.season, u_num(res.item.num))
        home_applyResume(card, entry, label)
        return card
    end if
    if type(res.item) <> "roAssociativeArray" then return invalid
    if par_isHidden(res.ref, res.group) then return invalid
    card = home_itemCard(listId, res.kind, res.sourceId, res.item, res.group)
    if listId = "resume" then home_applyResume(card, entry, "")
    return card
end function

' A card for a catalog item (search results and Recently added use it directly).
function home_itemCard(listId as string, kind as string, sourceId as string, item as object, group as string) as object
    id = u_text(item.id)
    card = home_baseCard(listId, kind, sourceId, id, mdl_ref(sourceId, kind, id), group, item)
    card.title = u_text(item.name)
    if kind = "live" then
        card.cardType = "channel"
        card.image = u_text(item.logo)
        card.subtitle = group
        card.quality = u_str(item.quality)
    else
        card.image = u_text(item.poster)
        card.subtitle = u_text(item.year)
        saved = st_position(card.key)
        if saved <> invalid then card.progress = u_fraction(saved.p, saved.d)
        card.watched = st_isWatched(card.key)
        if card.watched then card.progress = 0
    end if
    return card
end function

function home_baseCard(listId as string, kind as string, sourceId as string, id as string, ref as string, group as string, item as dynamic) as object
    return { key: ref, kind: kind, sourceId: sourceId, id: id, cardType: "poster", title: "", subtitle: "", image: "", progress: 0.0, watched: false, item: item, group: group, listId: listId, position: 0, duration: 0, quality: "" }
end function

' Resume details from a positions entry { p, d }: progress, position, and "S1 E2 · 12m left".
sub home_applyResume(card as object, entry as object, label as string)
    p = u_num(entry.p)
    d = u_num(entry.d)
    card.position = p
    card.duration = d
    card.progress = u_fraction(p, d)
    remain = home_remainText(p, d)
    if label <> "" and remain <> "" then
        card.subtitle = label + " · " + remain
    else if label <> "" then
        card.subtitle = label
    else
        card.subtitle = remain
    end if
end sub

' "12m left", or "Resume at 4:05" when the length is unknown, "" without a position.
function home_remainText(position as dynamic, duration as dynamic) as string
    p = u_num(position)
    d = u_num(duration)
    if d > p and p > 0 then return home_f("home.left", { time: u_durationText(d - p) })
    if p > 0 then return home_f("home.resumeAt", { time: u_positionText(p) })
    return ""
end function

' Cards for Recently added (home_recent's entries), without hidden ones.
function home_recentCards(listId as string, kind as string, entries as object, limit as integer) as object
    out = []
    for each e in u_arr(entries)
        if out.Count() >= limit then exit for
        item = u_aa(e.item)
        ref = mdl_ref(u_text(e.sourceId), kind, u_text(item.id))
        if not par_isHidden(ref, u_text(e.group)) then out.Push(home_itemCard(listId, kind, u_text(e.sourceId), item, u_text(e.group)))
    end for
    return out
end function

' Cards of one kind from a list of cards.
function home_ofKind(cards as object, kind as string) as object
    out = []
    for each c in cards
        if c.kind = kind then out.Push(c)
    end for
    return out
end function

' Home's rails in screen order: [{ id, title, cardType, cards }] (empty ones included; the screen
' hides them). `data` is home_load's result for lists resume, favLive, history and mylist.
function home_homeRails(data as object) as object
    lists = u_aa(data.lists)
    recent = u_aa(data.recent)
    return [
        { id: "resume", title: home_t("home.resume"), cardType: "poster", cards: home_cards("resume", lists.resume, st_caps().positions) },
        { id: "favLive", title: home_t("home.favChannels"), cardType: "channel", cards: home_cards("favLive", lists.favLive, 30) },
        { id: "history", title: home_t("home.recentChannels"), cardType: "channel", cards: home_cards("history", lists.history, 20) },
        { id: "mylist", title: home_t("home.myList"), cardType: "poster", cards: home_cards("mylist", lists.mylist, 30) },
        { id: "recentMovie", title: home_t("home.recentMovies"), cardType: "poster", cards: home_recentCards("recentMovie", "movie", recent.movie, 30) },
        { id: "recentSeries", title: home_t("home.recentSeries"), cardType: "poster", cards: home_recentCards("recentSeries", "series", recent.series, 30) }
    ]
end function

' The library tabs in order: [{ id, label }].
function home_libraryTabs() as object
    return [
        { id: "favorites", label: home_t("library.favorites") },
        { id: "mylist", label: home_t("library.mylist") },
        { id: "resume", label: home_t("library.resume") },
        { id: "recent", label: home_t("library.recent") }
    ]
end function

' The rails of one library tab: [{ id, title, cardType, cards }], empty ones left out. `data` is
' home_load's result for lists favorites, mylist, resume and history.
function home_librarySections(tabId as string, data as object) as object
    lists = u_aa(data.lists)
    out = []
    if tabId = "favorites" then
        cards = home_cards("favorites", lists.favorites, 150)
        home_pushSection(out, "favLive", home_t("library.channels"), "channel", home_ofKind(cards, "live"))
        home_pushSection(out, "favMovie", home_t("library.movies"), "poster", home_ofKind(cards, "movie"))
        home_pushSection(out, "favSeries", home_t("library.series"), "poster", home_ofKind(cards, "series"))
    else if tabId = "mylist" then
        cards = home_cards("mylist", lists.mylist, 100)
        home_pushSection(out, "mylistMovie", home_t("library.movies"), "poster", home_ofKind(cards, "movie"))
        home_pushSection(out, "mylistSeries", home_t("library.series"), "poster", home_ofKind(cards, "series"))
    else if tabId = "resume" then
        home_pushSection(out, "resume", home_t("library.resume"), "poster", home_cards("resume", lists.resume, 60))
    else if tabId = "recent" then
        home_pushSection(out, "history", home_t("library.channels"), "channel", home_cards("history", lists.history, 20))
    end if
    return out
end function

sub home_pushSection(out as object, id as string, title as string, cardType as string, cards as object)
    if cards.Count() = 0 then return
    for each c in cards
        c.listId = id
    end for
    out.Push({ id: id, title: title, cardType: cardType, cards: cards })
end sub

' The store list a library rail removes from, by rail id: favorites, mylist, positions, history.
function home_listSection(listId as string) as string
    if Left(listId, 3) = "fav" then return "favorites"
    if Left(listId, 6) = "mylist" then return "mylist"
    if listId = "resume" then return "positions"
    if listId = "history" then return "history"
    return ""
end function

' Search results ([{ ref, kind, name, sourceId, groupIndex, group, item }]) as rails: Channels,
' Movies, Series, without hidden items. Empty rails included.
function home_searchRails(results as object) as object
    rails = [
        { id: "searchLive", kind: "live", title: home_t("search.channels"), cardType: "channel", cards: [] },
        { id: "searchMovie", kind: "movie", title: home_t("search.movies"), cardType: "poster", cards: [] },
        { id: "searchSeries", kind: "series", title: home_t("search.series"), cardType: "poster", cards: [] }
    ]
    for each r in u_arr(results)
        if type(r) = "roAssociativeArray" and type(r.item) = "roAssociativeArray" then
            for each rail in rails
                if rail.kind = r.kind then
                    if not par_isHidden(u_str(r.ref), u_text(r.group)) then rail.cards.Push(home_itemCard(rail.id, r.kind, u_text(r.sourceId), r.item, u_text(r.group)))
                end if
            end for
        end if
    end for
    return rails
end function

' ---- hero ----------------------------------------------------------------------------------------

' The hero: the top Continue watching card, else the newest Recently added title. -> { card,
' kicker } or invalid.
function home_pickHero(rails as object) as dynamic
    byId = {}
    for each rail in rails
        byId[rail.id] = rail.cards
    end for
    resume = u_arr(byId.resume)
    if resume.Count() > 0 then return { card: resume[0], kicker: home_t("home.kickerResume") }
    best = invalid
    for each id in ["recentMovie", "recentSeries"]
        list = u_arr(byId.Lookup(id))
        if list.Count() > 0 then
            if best = invalid then
                best = list[0]
            else if u_num(u_aa(list[0].item).added) > u_num(u_aa(best.item).added) then
                best = list[0]
            end if
        end if
    end for
    if best = invalid then return invalid
    return { card: best, kicker: home_t("home.kickerNew") }
end function

' The hero's buttons: [{ id, label, icon }].
function home_heroActions(card as object) as object
    if card.kind = "episode" then
        if card.item = invalid then return [home_action("series", "action.series", "series")]
        return [home_action("resume", "action.resume", "play"), home_action("series", "action.series", "series")]
    end if
    if card.kind = "series" then
        if st_inMyList(card.key) then return [home_action("details", "action.episodes", "series"), home_action("mylist", "action.removeMyList", "check")]
        return [home_action("details", "action.episodes", "series"), home_action("mylist", "action.addMyList", "plus")]
    end if
    if card.kind = "movie" then
        if card.position > 0 then return [home_action("resume", "action.resume", "play"), home_action("details", "action.details", "info")]
        return [home_action("play", "action.play", "play"), home_action("details", "action.details", "info")]
    end if
    return [home_action("play", "action.watch", "play")]
end function

function home_action(id as string, key as string, icon as string) as object
    return { id: id, label: home_t(key), icon: icon }
end function

' The hero's line under the title: year, genre, length or what's left, seasons, rating, from the
' card and its MovieInfo / SeriesInfo (`info`, invalid until it arrives).
function home_heroMeta(card as object, info as dynamic) as string
    item = u_aa(card.item)
    extra = u_aa(info)
    parts = []
    if card.kind = "episode" then
        if card.item <> invalid then
            parts.Push(mdl_episodeLabel(u_num(card.season), u_num(item.num)))
            if u_text(item.title) <> "" then parts.Push(u_text(item.title))
            remain = home_remainText(card.position, card.duration)
            if remain <> "" then parts.Push(remain)
        else if card.subtitle <> "" then
            parts.Push(card.subtitle)
        end if
        return u_join(parts, "  ·  ")
    end if
    year = u_text(item.year)
    if year = "" then year = u_text(extra.year)
    if year <> "" then parts.Push(year)
    genre = u_truncate(u_text(extra.genre), 32)
    if genre <> "" then parts.Push(genre)
    if card.kind = "movie" then
        if card.position > 0 and card.subtitle <> "" then
            parts.Push(card.subtitle)
        else if u_num(extra.duration) > 0 then
            parts.Push(u_durationText(u_num(extra.duration)))
        end if
    else if card.kind = "series" then
        n = u_arr(extra.seasons).Count()
        if n = 1 then parts.Push(home_t("home.season"))
        if n > 1 then parts.Push(home_f("home.seasons", { count: n }))
    end if
    rating = u_text(item.rating)
    if rating = "" then rating = u_text(extra.rating)
    if rating <> "" and rating <> "0" then parts.Push(home_f("home.rated", { rating: rating }))
    return u_join(parts, "  ·  ")
end function

' What OK on a card does: "resume" (resume cards), "play" (channels), "details" (movies, series),
' "series" (an episode whose episode item couldn't be found).
function home_defaultAction(card as object) as string
    if card.kind = "live" then return "play"
    if card.kind = "episode" then
        if card.item = invalid then return "series"
        return "resume"
    end if
    if card.listId = "resume" and card.position > 0 then return "resume"
    return "details"
end function

' The options (*) menu of a card: [{ id, label }].
function home_menuItems(card as object) as object
    out = []
    kind = card.kind
    if kind = "live" then
        out.Push(home_menuItem("play", "action.watch"))
        home_pushToggle(out, "fav", st_isFavorite(card.key), "action.removeFav", "action.addFav")
        if card.listId = "history" then out.Push(home_menuItem("removeHistory", "action.removeHistory"))
        out.Push(home_menuItem("openLive", "action.openLive"))
        return out
    end if
    resume = card.listId = "resume" or kind = "episode"
    if resume then
        if card.item <> invalid then
            out.Push(home_menuItem("resume", "action.resume"))
            out.Push(home_menuItem("start", "action.start"))
        end if
        if kind = "episode" then
            out.Push(home_menuItem("series", "action.series"))
        else
            out.Push(home_menuItem("details", "action.details"))
        end if
        out.Push(home_menuItem("removeResume", "action.removeResume"))
        out.Push(home_menuItem("watched", "action.watched"))
        return out
    end if
    if kind = "movie" then
        if card.progress > 0 then
            out.Push(home_menuItem("resume", "action.resume"))
            out.Push(home_menuItem("start", "action.start"))
        else
            out.Push(home_menuItem("play", "action.play"))
        end if
        out.Push(home_menuItem("details", "action.details"))
    else
        out.Push(home_menuItem("details", "action.episodes"))
    end if
    home_pushToggle(out, "mylist", st_inMyList(card.key), "action.removeMyList", "action.addMyList")
    home_pushToggle(out, "fav", st_isFavorite(card.key), "action.removeFav", "action.addFav")
    return out
end function

function home_menuItem(id as string, key as string) as object
    return { id: id, label: home_t(key) }
end function

sub home_pushToggle(out as object, id as string, isOn as boolean, onKey as string, offKey as string)
    if isOn then
        out.Push(home_menuItem(id, onKey))
    else
        out.Push(home_menuItem(id, offKey))
    end if
end sub

' The PlayerView request for a card (design.md, Playback), plus `kind` (live | movie | episode)
' so the player knows which stream to ask for. mode "resume" starts at the saved position,
' "start" and "play" at 0 (a movie's "play" resumes when it has a position). `zap` holds the
' rail's channel cards for zapping (only those from the card's source).
function home_playRequest(card as object, mode as string, zap as object) as object
    if card.kind = "live" then
        list = []
        index = 0
        for each c in u_arr(zap)
            if c.kind = "live" and c.sourceId = card.sourceId then
                if c.key = card.key then index = list.Count()
                list.Push(c.item)
            end if
        end for
        if list.Count() = 0 then list.Push(card.item)
        return { mode: "live", kind: "live", sourceId: card.sourceId, item: card.item, list: list, index: index, startPosition: 0, title: card.title, subtitle: card.group }
    end if
    start = 0
    if mode = "resume" or (mode = "play" and card.kind = "movie") then
        start = card.position
        if start <= 0 then
            saved = st_position(card.key)
            if saved <> invalid and not st_isWatched(card.key) then start = u_num(saved.p)
        end if
    end if
    if card.kind = "episode" then
        item = u_aa(card.item)
        subtitle = mdl_episodeLabel(u_num(card.season), u_num(item.num))
        if u_text(item.title) <> "" then subtitle = subtitle + " · " + u_text(item.title)
        return { mode: "vod", kind: "episode", sourceId: card.sourceId, item: card.item, list: card.list, index: card.index, startPosition: start, title: card.title, subtitle: subtitle, series: card.series, seriesId: card.seriesId }
    end if
    return { mode: "vod", kind: "movie", sourceId: card.sourceId, item: card.item, list: [card.item], index: 0, startPosition: start, title: card.title, subtitle: u_text(u_aa(card.item).year) }
end function

' ---- now playing ---------------------------------------------------------------------------------

' Channel cards grouped by source for EpgTask's nowNext: [{ sourceId, channels: [Channel] }].
function home_channelsBySource(cards as object) as object
    out = []
    for each c in cards
        if c.kind = "live" and type(c.item) = "roAssociativeArray" then
            found = invalid
            for each g in out
                if g.sourceId = c.sourceId then found = g
            end for
            if found = invalid then
                found = { sourceId: c.sourceId, channels: [] }
                out.Push(found)
            end if
            found.channels.Push(c.item)
        end if
    end for
    return out
end function

' What a channel card shows from nowNext's answer ({ channelId: { now, next } }): { subtitle,
' progress }, or invalid when the guide has nothing on now.
function home_nowPatch(card as object, nowNext as object, nowSec as integer) as dynamic
    entry = nowNext.Lookup(u_text(u_aa(card.item).id))
    if type(entry) <> "roAssociativeArray" then return invalid
    nowProg = entry.Lookup("now")
    if type(nowProg) <> "roAssociativeArray" then return invalid
    title = u_text(nowProg.title)
    if title = "" then return invalid
    start = u_num(nowProg.start)
    return { subtitle: title, progress: u_fraction(nowSec - start, u_num(nowProg.stop) - start) }
end function

' ---- recent searches -----------------------------------------------------------------------------

' The recent searches with `query` first: trimmed, no repeat (case and accents aside), at most
' `max`.
function home_pushRecent(list as object, query as string, max as integer) as object
    q = query.Trim()
    out = []
    if q <> "" then out.Push(q)
    key = LCase(q)
    for each old in u_arr(list)
        s = u_text(old).Trim()
        if s <> "" and LCase(s) <> key and out.Count() < max then out.Push(s)
    end for
    return out
end function

function home_recentSearches() as object
    out = []
    for each s in u_arr(st_getSetting("recentSearches"))
        if u_isString(s) and s <> "" then out.Push(s)
    end for
    return out
end function

sub home_saveRecentSearch(query as string)
    st_setSetting("recentSearches", home_pushRecent(home_recentSearches(), query, 8))
end sub

sub home_removeRecentSearch(query as string)
    out = []
    for each s in home_recentSearches()
        if s <> query then out.Push(s)
    end for
    st_setSetting("recentSearches", out)
end sub
