' VodText.brs (prefix vod_, owner: vod): the user-facing text of Movies, Series and their detail
' pages. Kept out of Strings.brs while the areas are built in parallel; vod_t falls back to str_t,
' so shared keys ("common.retry", "hint.ok") work here too. Needs Strings.brs.
'
'   vod_t("vod.play")                          -> "Play"
'   vod_f("vod.resumeAt", { time: "12:34" })   -> "Resume from 12:34"

function vod_t(key as string) as string
    v = vod_table().Lookup(key)
    if u_isString(v) then return v
    return str_t(key)
end function

function vod_f(key as string, values as object) as string
    return str_fill(vod_t(key), values)
end function

function vod_table() as object
    if m.vodTable <> invalid then return m.vodTable
    m.vodTable = {
        "vod.titles": "{count} titles",
        "vod.oneTitle": "1 title",
        "vod.position": "{at} of {count}",
        "vod.cat.all": "All",
        "vod.cat.continue": "Continue watching",
        "vod.cat.mylist": "My List",
        "vod.cat.recent": "Recently added",
        "vod.sort.added": "Recently added",
        "vod.sort.name": "A-Z",
        "vod.sort.year": "Year",
        "vod.sortLabel": "Sort: {name}",
        "vod.sortTitle": "Sort by",
        "vod.years": "Years: {name}",
        "vod.yearsTitle": "Show years",
        "vod.allYears": "All years",
        "vod.decade": "{decade}s",
        "vod.decadeCount": "{decade}s ({count})",
        "vod.hideWatchedOn": "Hide watched: On",
        "vod.hideWatchedOff": "Hide watched: Off",
        "vod.hidingWatched": "Hiding watched",
        "vod.sourceLabel": "Source: {name}",
        "vod.sourceTitle": "Show titles from",
        "vod.refresh": "Refresh {name}",
        "vod.refreshing": "Updating {name}...",
        "vod.options": "Options",
        "vod.loadingCategories": "Loading categories...",
        "vod.loadingTitles": "Loading titles...",
        "vod.syncing": "Updating {name}: {stage}",
        "vod.syncingCount": "Updating {name}: {stage} {done} of {total}",
        "vod.loadFailed.movie": "Couldn't load movies",
        "vod.loadFailed.series": "Couldn't load series",
        "vod.noSources.title": "No sources yet",
        "vod.noSources.body": "Add an M3U playlist, Xtream account or Stalker portal in Sources.",
        "vod.noKind.movie": "No movies yet",
        "vod.noKind.series": "No series yet",
        "vod.noKind.body": "None of your sources has any. Add one that does in Sources, or refresh a source.",
        "vod.openSources": "Open Sources",
        "vod.empty.group": "This category is empty",
        "vod.empty.groupBody": "The provider lists nothing here. Pick another category.",
        "vod.empty.continue": "Nothing to continue",
        "vod.empty.continueBody": "Titles you start watching show up here so you can pick up where you left off.",
        "vod.empty.mylist": "Your list is empty",
        "vod.empty.mylistBody": "Press * on a poster and pick Add to My List to keep it here.",
        "vod.empty.recent": "Nothing new",
        "vod.empty.recentBody": "This source doesn't say when titles were added.",
        "vod.empty.filtered": "No titles match",
        "vod.empty.filteredBody": "Hide watched or the year filter leaves nothing here.",
        "vod.clearFilters": "Clear filters",
        "vod.play": "Play",
        "vod.resumeAt": "Resume from {time}",
        "vod.playFromStart": "Play from start",
        "vod.addMyList": "Add to My List",
        "vod.inMyList": "In My List",
        "vod.removeMyList": "Remove from My List",
        "vod.markWatched": "Mark as watched",
        "vod.markUnwatched": "Mark as unwatched",
        "vod.watched": "Watched",
        "vod.addedMyList": "Added to My List",
        "vod.removedMyList": "Removed from My List",
        "vod.markedWatched": "Marked as watched",
        "vod.markedUnwatched": "Marked as unwatched",
        "vod.leftOf": "{time} left",
        "vod.progressOf": "{at} of {total}",
        "vod.rating": "{rating}/10",
        "vod.cast": "Cast: {names}",
        "vod.director": "Director: {names}",
        "vod.infoFailed": "Couldn't load the details.",
        "vod.season": "Season {num}",
        "vod.specials": "Specials",
        "vod.seasons": "{count} seasons",
        "vod.oneSeason": "1 season",
        "vod.episodeNum": "Episode {num}",
        "vod.episodes": "{count} episodes",
        "vod.oneEpisode": "1 episode",
        "vod.resumeEpisode": "Resume {label} from {time}",
        "vod.playEpisode": "Play {label}",
        "vod.noEpisodes": "No episodes yet",
        "vod.noEpisodesBody": "The provider lists no episodes for this series. Refresh the source later.",
        "vod.loadingEpisodes": "Loading episodes...",
        "vod.episodesFailed": "Couldn't load episodes",
        "vod.markSeasonWatched": "Mark season watched",
        "vod.markSeasonUnwatched": "Mark season unwatched",
        "vod.markSeriesWatched": "Mark series watched",
        "vod.markSeriesUnwatched": "Mark series unwatched",
        "vod.seasonMarkedWatched": "{season} marked as watched",
        "vod.seasonMarkedUnwatched": "{season} marked as unwatched",
        "vod.pinTitle": "Enter PIN",
        "vod.pinBody": "This title is locked. Enter the parental PIN to open it.",
        "vod.pinWrong": "That PIN is wrong. Try again.",
        "vod.hint.categories": "Categories",
        "vod.hint.episodes": "Episodes",
        "vod.hint.seasons": "Seasons",
        "vod.hint.page": "Page"
    }
    return m.vodTable
end function
