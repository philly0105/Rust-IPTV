' VodLogic.brs (prefix vod_, owner: vod): the pure logic behind Movies, Series and their detail
' pages, unit-tested in tests/vod-logic.test.brs. Ported from the desktop app:
'   categories and names      src/features/vod/lib/categoryName.ts
'   sort keys                 src/features/vod/lib/paging.ts (added and year newest first, A-Z)
'   decades                   src/features/vod/lib/years.ts
'   resume and progress       src/features/vod/lib/format.ts (isResumable, progressFraction)
'   episode order, Up next    src/features/vod/lib/merge.ts (sortSeasons, nextEpisode, resumeTarget)
'                             and episodeQueue.ts (a regular season never runs into the specials)
'   series watched marks      src/features/vod/lib/seriesWatched.ts
'   episode titles            cleanEpisodeTitle in src/features/vod/lib/format.ts
' Needs Util.brs, Model.brs, Strings.brs and VodText.brs.
'
' Marks: the screens read the Store on the render thread and hand these pure functions
'   watched   an associative array set of refs (vod_watchedSet)
'   positions Store "positions" entries { r, n, t, p, d, s? }, newest first
' Position entries of episodes carry s = the series ref (the play request asks the player for it).

' ---- settings ----------------------------------------------------------------------------------

function vod_sortKeys() as object
    return ["added", "name", "year"]
end function

' A sort key from a setting value; "added" for anything unknown.
function vod_sortKey(v as dynamic) as string
    s = u_str(v)
    for each k in vod_sortKeys()
        if k = s then return s
    end for
    return "added"
end function

function vod_sortName(key as string) as string
    return vod_t("vod.sort." + vod_sortKey(key))
end function

' ---- categories --------------------------------------------------------------------------------

' The category column: All, Continue watching, My List, Recently added, then the provider's groups
' (already filtered for parental controls) as [{ id, name, groupIndex, groupName, count }]. id is
' "all", "continue", "mylist", "recent" or "g{index}"; count is -1 when unknown.
' counts: { all, continue, mylist } (the caller's best guesses; -1 hides one).
function vod_categories(kind as string, groups as object, counts as object) as object
    c = u_aa(counts)
    ' A source whose groups are fetched on demand (Xtream) has no All or Recently added: they would
    ' need every group, hundreds of provider requests.
    lazy = vod_isLazy(groups)
    out = []
    if not lazy then out.Push({ id: "all", name: vod_t("vod.cat.all"), groupIndex: -1, groupName: "", count: vod_countOr(c.all) })
    out.Push({ id: "continue", name: vod_t("vod.cat.continue"), groupIndex: -1, groupName: "", count: vod_countOr(c.Lookup("continue")) })
    out.Push({ id: "mylist", name: vod_t("vod.cat.mylist"), groupIndex: -1, groupName: "", count: vod_countOr(c.mylist) })
    if not lazy then out.Push({ id: "recent", name: vod_t("vod.cat.recent"), groupIndex: -1, groupName: "", count: -1 })
    for i = 0 to groups.Count() - 1
        g = groups[i]
        index = i
        if g.DoesExist("index") then index = u_num(g.index)
        name = u_text(g.name)
        label = vod_sectionlessName(name, kind)
        if u_bool(g.is4k) and Instr(1, UCase(label), "4K") = 0 then label = "4K " + label
        out.Push({ id: "g" + index.ToStr(), name: label, groupIndex: index, groupName: name, count: u_num(g.count), lazy: u_bool(g.lazy) })
    end for
    return out
end function

function vod_countOr(v as dynamic) as integer
    if v = invalid then return -1
    t = type(v)
    if t = "roInt" or t = "Integer" or t = "roInteger" or t = "LongInteger" or t = "roLongInteger" then return v
    return -1
end function

' The sum of the groups' counts (the All category).
function vod_totalCount(groups as object) as integer
    total = 0
    for each g in groups
        c = u_num(g.count)
        if c > 0 then total = total + c
    end for
    return total
end function

' true when the groups are fetched on demand (each carries lazy: true).
function vod_isLazy(groups as object) as boolean
    for each g in groups
        if type(g) = "roAssociativeArray" and u_bool(g.lazy) then return true
    end for
    return false
end function

' The index of a category by id, or -1.
function vod_categoryIndex(categories as object, id as string) as integer
    for i = 0 to categories.Count() - 1
        if categories[i].id = id then return i
    end for
    return -1
end function

function vod_isSpecialCategory(id as string) as boolean
    return id = "all" or id = "continue" or id = "mylist" or id = "recent"
end function

' "Movies | Action" reads "Action" on the Movies page: a leading section word followed by "|",
' ":" or "-" goes when something is left; a country tag ("EN |") stays (sectionlessCategoryName).
function vod_sectionlessName(name as string, kind as string) as string
    if kind = "series" then
        words = ["tv series", "tv shows", "tv show", "series", "vod"]
    else
        words = ["movies", "movie", "films", "film", "vod"]
    end if
    lower = LCase(name)
    lead = 1
    while lead <= Len(name) and Mid(name, lead, 1) = " "
        lead = lead + 1
    end while
    for each w in words
        if Mid(lower, lead, Len(w)) = w then
            i = lead + Len(w)
            while i <= Len(name) and Mid(name, i, 1) = " "
                i = i + 1
            end while
            sep = Mid(name, i, 1)
            if sep = "|" or sep = ":" or sep = "-" or sep = "–" then
                rest = Mid(name, i + 1).Trim()
                if rest <> "" then return rest
            end if
            return name
        end if
    end for
    return name
end function

' ---- marks -------------------------------------------------------------------------------------

' The Store's watched refs as a set.
function vod_watchedSet(refs as object) as object
    out = {}
    for each r in refs
        if u_isString(r) then out[r] = true
    end for
    return out
end function

function vod_isWatched(watched as object, ref as string) as boolean
    return watched.DoesExist(ref)
end function

' The player's own resume threshold (MIN_RESUME_SECONDS) and the end share past which "Resume"
' is no longer offered (format.ts isResumable).
function vod_minResumeSec() as integer
    return 5
end function

' A saved position worth offering Resume for: past 5 s and before 95 % (or no known duration).
function vod_isResumable(entry as dynamic) as boolean
    if type(entry) <> "roAssociativeArray" then return false
    p = u_num(entry.p)
    if p <= vod_minResumeSec() then return false
    d = u_num(entry.d)
    if d <= 0 then return true
    return p < d * 0.95
end function

' The resume position of a ref in seconds, 0 when it isn't resumable (or watched).
function vod_resumeOf(positions as object, watched as object, ref as string) as integer
    if vod_isWatched(watched, ref) then return 0
    for each e in positions
        if e.r = ref then
            if vod_isResumable(e) then return u_num(e.p)
            return 0
        end if
    end for
    return 0
end function

function vod_positionEntry(positions as object, ref as string) as dynamic
    for each e in positions
        if e.r = ref then return e
    end for
    return invalid
end function

' Poster progress per ref: movies by their own resume point, series by the newest resumable
' episode. Watched titles get no bar (they get a tick). -> { ref: 0..1 }
function vod_progressMap(positions as object, watched as object, kind as string, sourceId as string) as object
    out = {}
    moviePrefix = sourceId + "|movie|"
    seriesPrefix = sourceId + "|series|"
    for each e in positions
        ref = u_str(e.r)
        if kind = "movie" then
            if u_startsWith(ref, moviePrefix) and vod_isResumable(e) and not vod_isWatched(watched, ref) then out[ref] = u_fraction(e.p, e.d)
        else
            s = u_str(e.s)
            if s <> "" and u_startsWith(s, seriesPrefix) and not out.DoesExist(s) then
                if vod_isResumable(e) and not vod_isWatched(watched, ref) then out[s] = u_fraction(e.p, e.d)
            end if
        end if
    end for
    return out
end function

' The Continue watching category: refs of this source's movies with a resume point, or of the
' series whose newest episode has one, newest first, none watched.
function vod_continueRefs(positions as object, watched as object, kind as string, sourceId as string) as object
    out = []
    seen = {}
    moviePrefix = sourceId + "|movie|"
    seriesPrefix = sourceId + "|series|"
    for each e in positions
        ref = u_str(e.r)
        if vod_isResumable(e) and not vod_isWatched(watched, ref) then
            if kind = "movie" then
                if u_startsWith(ref, moviePrefix) and not seen.DoesExist(ref) then
                    seen[ref] = true
                    out.Push(ref)
                end if
            else
                s = u_str(e.s)
                if s <> "" and u_startsWith(s, seriesPrefix) and not seen.DoesExist(s) and not vod_isWatched(watched, s) then
                    seen[s] = true
                    out.Push(s)
                end if
            end if
        end if
    end for
    return out
end function

' My List refs of this source and kind, newest first (entries come oldest first from the Store).
function vod_myListRefs(entries as object, kind as string, sourceId as string) as object
    out = []
    prefix = sourceId + "|" + kind + "|"
    for i = entries.Count() - 1 to 0 step -1
        ref = u_str(entries[i].r)
        if u_startsWith(ref, prefix) then out.Push(ref)
    end for
    return out
end function

' ---- years -------------------------------------------------------------------------------------

' The year of an item as a number (1900..2100), 0 when it has none: "2010", "2010-05-01", 2010.
function vod_yearOf(item as object) as integer
    text = u_text(item.year).Trim()
    if Len(text) < 4 then return 0
    head = Left(text, 4)
    for i = 1 to 4
        if Instr(1, "0123456789", Mid(head, i, 1)) = 0 then return 0
    end for
    y = Val(head, 10)
    if y < 1900 or y > 2100 then return 0
    return y
end function

function vod_decadeOf(year as integer) as integer
    if year <= 0 then return 0
    return (year \ 10) * 10
end function

' The decades the items cover with their counts, newest first: [{ decade, count }].
function vod_decades(items as object) as object
    counts = {}
    for each item in items
        d = vod_decadeOf(vod_yearOf(item))
        if d > 0 then
            key = d.ToStr()
            counts[key] = u_num(counts.Lookup(key)) + 1
        end if
    end for
    out = []
    for each key in counts
        out.Push({ decade: Val(key, 10), count: counts[key] })
    end for
    out.SortBy("decade", "r")
    return out
end function

' "2010s", or "All years" for 0.
function vod_decadeLabel(decade as integer) as string
    if decade <= 0 then return vod_t("vod.allYears")
    return vod_f("vod.decade", { decade: decade })
end function

' ---- the grid view -----------------------------------------------------------------------------

' The titles a category shows, filtered and sorted. items: every item the category draws from (one
' group's items, or every group's for the special categories). opts:
'   category     "all" | "continue" | "mylist" | "recent" | "g{n}"
'   order        refs for continue and mylist, in their order
'   sort         "added" | "name" | "year"
'   hideWatched  boolean        watched   set of refs
'   decade       0 (all) or a decade such as 1990
'   sourceId, kind
' -> { items (new array), decades (before the decade filter) }
function vod_buildView(items as object, opts as object) as object
    category = u_str(opts.category)
    kind = u_str(opts.kind)
    sourceId = u_str(opts.sourceId)
    watched = u_aa(opts.watched)
    picked = []
    natural = false
    if category = "continue" or category = "mylist" then
        byId = {}
        for each item in items
            byId[u_text(item.id)] = item
        end for
        prefix = sourceId + "|" + kind + "|"
        for each ref in u_arr(opts.order)
            if u_startsWith(ref, prefix) then
                found = byId.Lookup(Mid(ref, Len(prefix) + 1))
                if type(found) = "roAssociativeArray" then
                    picked.Push(found)
                    byId.Delete(Mid(ref, Len(prefix) + 1))
                end if
            end if
        end for
        natural = true
    else if category = "recent" then
        for each item in items
            if u_num(item.added) > 0 then picked.Push(item)
        end for
        vod_sortItems(picked, "added")
        while picked.Count() > vod_recentLimit()
            picked.Pop()
        end while
        natural = true
    else
        for each item in items
            picked.Push(item)
        end for
    end if

    if opts.hideWatched = true then
        kept = []
        for each item in picked
            if not watched.DoesExist(mdl_ref(sourceId, kind, u_text(item.id))) then kept.Push(item)
        end for
        picked = kept
    end if

    decades = vod_decades(picked)
    decade = u_num(opts.decade)
    if decade > 0 then
        kept = []
        for each item in picked
            if vod_decadeOf(vod_yearOf(item)) = decade then kept.Push(item)
        end for
        picked = kept
    end if

    sort = vod_sortKey(opts.sort)
    if not (natural and sort = "added") then vod_sortItems(picked, sort)
    return { items: picked, decades: decades }
end function

' How many titles Recently added shows.
function vod_recentLimit() as integer
    return 100
end function

' Sorts items in place: added and year newest first, A-Z by name (case-insensitive). Ties go A-Z.
' Writes a sort key into each item as vodkey (the worker's own copies).
function vod_sortItems(items as object, key as string) as object
    if key = "name" then
        for each item in items
            item.vodkey = LCase(u_text(item.name))
        end for
    else if key = "year" then
        for each item in items
            item.vodkey = vod_pad((9999 - vod_yearOf(item)).ToStr(), 4) + LCase(u_text(item.name))
        end for
    else
        for each item in items
            added = u_num(item.added)
            if added < 0 then added = 0
            item.vodkey = vod_pad((2147483647 - added).ToStr(), 10) + LCase(u_text(item.name))
        end for
    end if
    items.SortBy("vodkey")
    for each item in items
        item.Delete("vodkey")
    end for
    return items
end function

function vod_pad(s as string, width as integer) as string
    out = s
    while Len(out) < width
        out = "0" + out
    end while
    return out
end function

' The index a rev/fwd page jump lands on in a grid: whole rows, clamped to what is loaded.
function vod_pageJump(current as integer, pages as integer, columns as integer, rows as integer, loaded as integer) as integer
    if loaded <= 0 then return 0
    return u_clamp(current + pages * columns * rows, 0, loaded - 1)
end function

' ---- text --------------------------------------------------------------------------------------

' A provider rating (0..10) to one decimal: "7.4"; "" for none or 0.
function vod_ratingText(rating as dynamic) as string
    v = u_float(rating)
    if v <= 0 then return ""
    if v > 10 then v = 10
    tenths = Int(v * 10 + 0.5)
    return (tenths \ 10).ToStr() + "." + (tenths mod 10).ToStr()
end function

' The line under a focused poster or a detail title: "2010 · 1h 32m · 7.4/10" (parts left out
' when unknown).
function vod_metaLine(item as object, durationSec as integer) as string
    parts = []
    y = vod_yearOf(item)
    if y > 0 then parts.Push(y.ToStr())
    if durationSec > 0 then parts.Push(u_durationText(durationSec))
    r = vod_ratingText(item.rating)
    if r <> "" then parts.Push(vod_f("vod.rating", { rating: r }))
    return u_join(parts, " · ")
end function

' "1 title" / "1,234 titles".
function vod_titlesText(count as integer) as string
    if count = 1 then return vod_t("vod.oneTitle")
    return vod_f("vod.titles", { count: vod_thousands(count) })
end function

' 1234567 -> "1,234,567".
function vod_thousands(n as integer) as string
    s = Abs(n).ToStr()
    out = ""
    while Len(s) > 3
        out = "," + Right(s, 3) + out
        s = Left(s, Len(s) - 3)
    end while
    out = s + out
    if n < 0 then out = "-" + out
    return out
end function

' ---- episodes ----------------------------------------------------------------------------------

' Seasons ascending with episodes by number, season 0 (specials) last (sortSeasons). Each season is
' a new { num, name, episodes }; each episode a copy with `season` added.
function vod_sortedSeasons(seasons as dynamic) as object
    list = []
    for each s in u_arr(seasons)
        if type(s) = "roAssociativeArray" then
            num = u_num(s.num)
            eps = []
            for each e in u_arr(s.episodes)
                if type(e) = "roAssociativeArray" then
                    copy = u_copy(e)
                    copy.season = num
                    copy.vodkey = vod_pad(u_num(e.num).ToStr(), 6)
                    eps.Push(copy)
                end if
            end for
            eps.SortBy("vodkey")
            for each e in eps
                e.Delete("vodkey")
            end for
            rank = num
            if rank <= 0 then rank = 999999
            list.Push({ num: num, name: u_text(s.name), episodes: eps, vodkey: vod_pad(rank.ToStr(), 6) })
        end if
    end for
    list.SortBy("vodkey")
    for each s in list
        s.Delete("vodkey")
    end for
    return list
end function

' Every episode in play order (episodeOrder), from vod_sortedSeasons.
function vod_episodeOrder(sorted as object) as object
    out = []
    for each s in sorted
        for each e in s.episodes
            out.Push(e)
        end for
    end for
    return out
end function

' "Season 2", or "Specials" for season 0.
function vod_seasonLabel(num as integer) as string
    if num <= 0 then return vod_t("vod.specials")
    return vod_f("vod.season", { num: num })
end function

function vod_episodeRef(sourceId as string, episode as object) as string
    return mdl_ref(sourceId, "episode", u_text(episode.id))
end function

' The index in `order` of the episode after `index`, or -1 (nextEpisode: a regular season never
' runs on into the specials).
function vod_nextEpisode(order as object, index as integer) as integer
    if index < 0 or index + 1 >= order.Count() then return -1
    cur = u_num(order[index].season)
    nxt = u_num(order[index + 1].season)
    if nxt <= 0 and cur > 0 then return -1
    return index + 1
end function

' The list the player walks for Up next from order[index]: the regular seasons for a regular
' episode, the specials for a special. -> { list, index }
function vod_playList(order as object, index as integer) as object
    if index < 0 or index >= order.Count() then return { list: [], index: 0 }
    special = u_num(order[index].season) <= 0
    list = []
    at = 0
    for i = 0 to order.Count() - 1
        isSpecial = u_num(order[i].season) <= 0
        if isSpecial = special then
            if i = index then at = list.Count()
            list.Push(order[i])
        end if
    end for
    return { list: list, index: at }
end function

' Where the series' Play button starts (resumeTarget): the newest unfinished episode (resumed);
' after the newest finished one, the next episode not watched; else the first unwatched episode;
' else the first. positions: Store entries newest first. -> { index, resume, position } or invalid
' for no episodes.
function vod_resumeTarget(order as object, positions as object, watched as object, sourceId as string) as dynamic
    if order.Count() = 0 then return invalid
    indexByRef = {}
    for i = 0 to order.Count() - 1
        indexByRef[vod_episodeRef(sourceId, order[i])] = i
    end for
    latest = invalid
    for each e in positions
        if indexByRef.DoesExist(u_str(e.r)) then
            latest = e
            exit for
        end if
    end for
    if latest <> invalid then
        i = indexByRef[latest.r]
        if vod_isResumable(latest) and not vod_isWatched(watched, latest.r) then return { index: i, resume: true, position: u_num(latest.p) }
        finished = vod_isWatched(watched, latest.r) or u_num(latest.p) > vod_minResumeSec()
        start = i
        if finished then start = i + 1
        after = vod_firstUnwatched(order, watched, sourceId, start)
        if after >= 0 then return { index: after, resume: false, position: 0 }
    end if
    first = vod_firstUnwatched(order, watched, sourceId, 0)
    if first < 0 then first = 0
    return { index: first, resume: false, position: 0 }
end function

function vod_firstUnwatched(order as object, watched as object, sourceId as string, start as integer) as integer
    for i = start to order.Count() - 1
        if not vod_isWatched(watched, vod_episodeRef(sourceId, order[i])) then return i
    end for
    return -1
end function

' true when every episode of a list is watched (false for none).
function vod_allWatched(episodes as object, watched as object, sourceId as string) as boolean
    if episodes.Count() = 0 then return false
    for each e in episodes
        if not vod_isWatched(watched, vod_episodeRef(sourceId, e)) then return false
    end for
    return true
end function

' The writes behind a watched mark on a series (seriesWatchedWrite): for the whole series (refs
' invalid) or some episodes. allRefs: every episode ref; seriesWatched: the series' own mark.
' -> { watched, refs (episode refs to set to `watched`), series (also set the series mark) }
'   - the whole series: every episode not already in that state, and the series mark;
'   - unmarking episodes clears the series mark when it is set;
'   - marking episodes sets the series mark when that leaves no known episode unwatched.
function vod_seriesWatchedWrite(allRefs as object, watched as object, seriesWatched as boolean, refs as dynamic, on as boolean) as object
    if refs = invalid then
        out = []
        for each r in allRefs
            if vod_isWatched(watched, r) <> on then out.Push(r)
        end for
        return { watched: on, refs: out, series: true }
    end if
    if not on then return { watched: false, refs: refs, series: seriesWatched }
    after = u_copy(watched)
    for each r in refs
        after[r] = true
    end for
    series = false
    if not seriesWatched and allRefs.Count() > 0 then
        series = true
        for each r in allRefs
            if not after.DoesExist(r) then
                series = false
                exit for
            end if
        end for
    end if
    return { watched: true, refs: refs, series: series }
end function

' An episode title without the noise panels wrap around it: "Captain Kindling - S01E02 - Last
' Call" -> "Last Call" (cleanEpisodeTitle). Strips a leading series name and a leading or trailing
' code for this season and episode (S01E02, 1x02); "" when nothing else is left.
function vod_cleanEpisodeTitle(title as string, seriesName as string, season as integer, episode as integer) as string
    t = title.Trim()
    series = seriesName.Trim()
    if series <> "" then
        if LCase(t) = LCase(series) then return ""
        if LCase(Left(t, Len(series))) = LCase(series) then
            rest = Mid(t, Len(series) + 1)
            i = 1
            while i <= Len(rest) and Mid(rest, i, 1) = " "
                i = i + 1
            end while
            if i <= Len(rest) and Instr(1, "-–—:·|", Mid(rest, i, 1)) > 0 then t = Mid(rest, i + 1).Trim()
        end if
    end if
    sep = "[\s\-–—:·|.,_]*"
    code = "(?:[Ss]0*([0-9]+)\s*[.\-_ ]?\s*[Ee]0*([0-9]+)|0*([0-9]+)[xX]0*([0-9]+))(?![0-9])"
    lead = CreateObject("roRegex", "^" + code + sep, "")
    found = lead.Match(t)
    if found.Count() > 0 and vod_codeMatches(found, season, episode) then t = Mid(t, Len(found[0]) + 1)
    trail = CreateObject("roRegex", sep + code + "$", "")
    found = trail.Match(t)
    if found.Count() > 0 and vod_codeMatches(found, season, episode) then t = Left(t, Len(t) - Len(found[0]))
    t = t.Trim()
    if series <> "" and LCase(t) = LCase(series) then return ""
    return t
end function

function vod_codeMatches(found as object, season as integer, episode as integer) as boolean
    s = ""
    e = ""
    if found.Count() > 2 then
        s = u_str(found[1])
        e = u_str(found[2])
    end if
    if s = "" and found.Count() > 4 then
        s = u_str(found[3])
        e = u_str(found[4])
    end if
    if s = "" or e = "" then return false
    return Val(s, 10) = season and Val(e, 10) = episode
end function

' The title an episode row shows: the cleaned title, or "Episode 3" when nothing is left.
function vod_episodeTitle(episode as object, seriesName as string) as string
    num = u_num(episode.num)
    t = vod_cleanEpisodeTitle(u_text(episode.title), seriesName, u_num(episode.season), num)
    if t = "" then return vod_f("vod.episodeNum", { num: num })
    return t
end function

' "S1 E2 · Title" (the player's subtitle), or the code alone.
function vod_episodeSubtitle(episode as object, seriesName as string) as string
    code = mdl_episodeLabel(u_num(episode.season), u_num(episode.num))
    t = vod_cleanEpisodeTitle(u_text(episode.title), seriesName, u_num(episode.season), u_num(episode.num))
    if t = "" then return code
    return code + " · " + t
end function

' ---- play requests (PlayerView, design.md Playback) --------------------------------------------

' A movie's play request. info: MovieInfo or invalid. The item carries ref, kind and name so the
' player can save its position (st_setPosition(item.ref, item.name, ...)).
function vod_movieRequest(sourceId as string, item as object, info as dynamic, startPosition as integer) as object
    ref = mdl_ref(sourceId, "movie", u_text(item.id))
    playItem = u_merge(item, { ref: ref, kind: "movie", name: u_text(item.name) })
    duration = 0
    backdrop = ""
    if type(info) = "roAssociativeArray" then
        duration = u_num(info.duration)
        backdrop = u_text(info.backdrop)
        ' Xtream lists some movies without a container; the details know it (else mp4 is asked).
        if u_text(item.ext) = "" and u_text(info.ext) <> "" then playItem.ext = u_text(info.ext)
    end if
    return {
        mode: "vod",
        kind: "movie",
        sourceId: sourceId,
        ref: ref,
        item: playItem,
        list: [playItem],
        index: 0,
        startPosition: startPosition,
        title: u_text(item.name),
        subtitle: vod_metaLine(item, duration),
        backdrop: backdrop
    }
end function

' An episode's play request: the list holds the episodes Up next walks (vod_playList), each with
' ref, kind "episode", season, name ("Series S1 E2"), seriesRef and positionInfo { s, e } for
' st_setPosition's info argument.
function vod_episodeRequest(sourceId as string, series as object, order as object, index as integer, startPosition as integer) as object
    seriesName = u_text(series.name)
    seriesRef = mdl_ref(sourceId, "series", u_text(series.id))
    walk = vod_playList(order, index)
    list = []
    for each e in walk.list
        label = mdl_episodeLabel(u_num(e.season), u_num(e.num))
        extra = {
            ref: vod_episodeRef(sourceId, e),
            kind: "episode",
            name: seriesName + " " + label,
            seriesRef: seriesRef,
            seriesName: seriesName,
            subtitle: vod_episodeSubtitle(e, seriesName),
            positionInfo: { s: seriesRef, e: label }
        }
        if u_text(e.still) = "" then extra.still = u_text(series.poster)
        list.Push(u_merge(e, extra))
    end for
    item = invalid
    subtitle = ""
    ref = ""
    if list.Count() > 0 then
        item = list[walk.index]
        subtitle = item.subtitle
        ref = item.ref
    end if
    return {
        mode: "vod",
        kind: "episode",
        sourceId: sourceId,
        ref: ref,
        seriesRef: seriesRef,
        item: item,
        list: list,
        index: walk.index,
        startPosition: startPosition,
        title: seriesName,
        subtitle: subtitle
    }
end function
