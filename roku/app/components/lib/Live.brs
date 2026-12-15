' Live.brs (prefix live_, owner: live): the pure logic behind LiveScreen and PlayerView, so it
' runs in the interpreter (tests/live.test.brs). Needs Util.brs, Model.brs and Strings.brs.
'
' Groups column, Favorites and Recently watched built from Store entries, the quality filter,
' channel row fields, which rows need guide data, the OK rule of the preview, zapping, resume
' and Up next maths, the sleep timer fade, stream errors and the stream info panel. Nothing here
' touches SceneGraph nodes or the registry.

' ---- strings -----------------------------------------------------------------------------------

' The area's user-facing text (Live TV and the player). Falls back to str_t for shared keys.
function live_t(key as string) as string
    if m.liveStrings = invalid then m.liveStrings = live_strings()
    v = m.liveStrings.Lookup(key)
    if u_isString(v) then return v
    return str_t(key)
end function

function live_f(key as string, values as object) as string
    return str_fill(live_t(key), values)
end function

' A playback time as "1:02:03" or "2:03" (negative values count as 0).
function live_hms(sec as integer) as string
    if sec < 0 then sec = 0
    h = sec \ 3600
    mins = (sec mod 3600) \ 60
    s = sec mod 60
    if h > 0 then return h.ToStr() + ":" + u_pad2(mins) + ":" + u_pad2(s)
    return mins.ToStr() + ":" + u_pad2(s)
end function

' Where a seek of `delta` seconds from `base` lands: not before 0, and when the duration is known
' not within the last 5 s (a seek to the very end would finish the title).
function live_seekTarget(base as integer, delta as integer, duration as integer) as integer
    t = base + delta
    if duration > 0 and t > duration - 5 then t = duration - 5
    if t < 0 then t = 0
    return t
end function

' A title to search other versions of a movie by: the provider's "EN - " style prefix and a
' trailing "(2025)" are dropped.
function live_searchTitle(name as string) as string
    t = name.Trim()
    if m.liveSearchRe = invalid then m.liveSearchRe = CreateObject("roRegex", "^[A-Za-z0-9+/\-]{2,8}\s*[-|:]\s+", "")
    t = m.liveSearchRe.Replace(t, "")
    if m.liveYearRe = invalid then m.liveYearRe = CreateObject("roRegex", "\s*[\(\[]\d{4}[\)\]]\s*$", "")
    t = m.liveYearRe.Replace(t, "")
    return t.Trim()
end function

function live_strings() as object
    return {
        "vod.noAudioTitle": "No sound on this movie",
        "vod.noAudioToast": "This file's audio (usually DTS) can't play on this Roku and TV. Another version of the movie often can.",
        "vod.stallTitle": "This movie isn't starting",
        "vod.stallToast": "The file may use a format this Roku can't play (often DTS audio in MKV files).",
        "vod.findOthers": "Find other versions",
        "vod.keepWatching": "Keep watching",
        "vod.keepWaiting": "Keep waiting",
        "vod.pause": "Pause",
        "vod.play": "Play",
        "vod.back10": "-10 s",
        "vod.fwd30": "+30 s",
        "vod.audio": "Audio",
        "vod.subs": "Subtitles",
        "vod.restart": "Start over",
        "vod.more": "More",
        "vod.paused": "Paused",
        "vod.left": "{time} left",
        "vod.hint": "Left/Right: seek 10 s     Rew/FF: 30 s     Up or Back: hide     *: more options",
        "live.favorites": "Favorites",
        "live.recent": "Recently watched",
        "live.source": "Source",
        "live.sourcePick": "Choose a source",
        "live.loadingGroups": "Loading channel groups...",
        "live.loadingChannels": "Loading channels...",
        "live.findingChannels": "Finding your channels...",
        "live.syncing": "{stage}: {done} of {total}",
        "live.syncingNoTotal": "{stage}...",
        "live.noSourcesTitle": "No sources yet",
        "live.noSourcesBody": "Add an M3U playlist, an Xtream account or a Stalker portal to watch live TV.",
        "live.addSource": "Add a source",
        "live.noGroupsTitle": "No live channels",
        "live.noGroupsBody": "This source has no live channels. Pick another source, or refresh it if the provider added some.",
        "live.emptyGroupTitle": "No channels in this group",
        "live.emptyGroupBody": "Pick another group on the left. Hidden channels and the quality filter in Settings can leave a group empty.",
        "live.noFavoritesTitle": "No favorite channels",
        "live.noFavoritesBody": "Press * on a channel and choose Add to favorites. They show up here.",
        "live.noRecentTitle": "Nothing watched yet",
        "live.noRecentBody": "Channels you watch show up here, newest first.",
        "live.lockedGroupTitle": "This group is locked",
        "live.lockedGroupBody": "Enter the parental PIN to see its channels.",
        "live.unlock": "Unlock",
        "live.loadFailed": "Couldn't load channels",
        "live.previewIdle": "Press OK to preview",
        "live.previewOff": "Press OK to watch",
        "live.previewLoading": "Starting preview...",
        "live.previewAgain": "Press OK again for full screen",
        "live.previewLocked": "Locked. Press OK and enter the PIN.",
        "live.noGuide": "No guide information",
        "live.next": "Next: {title}",
        "live.minLeft": "{n} min left",
        "live.nextAt": "{time} {title}",
        "live.archive": "Catch-up",
        "live.archiveDays": "Catch-up {days} days",
        "live.channelCount": "{count} channels",
        "live.hintPreview": "Preview",
        "live.hintFull": "Full screen",
        "live.hintGroups": "Groups",
        "live.hintChannels": "Channels",
        "live.hintSource": "Source",
        "menu.channelTitle": "{name}",
        "menu.groupTitle": "{name}",
        "menu.watch": "Watch full screen",
        "menu.addFavorite": "Add to favorites",
        "menu.removeFavorite": "Remove from favorites",
        "menu.hideChannel": "Hide channel",
        "menu.hideGroup": "Hide group",
        "menu.lockChannel": "Lock channel",
        "menu.unlockChannel": "Unlock channel",
        "menu.lockGroup": "Lock group",
        "menu.unlockGroup": "Unlock group",
        "menu.refresh": "Refresh source",
        "menu.clearRecent": "Clear recently watched",
        "toast.favAdded": "Added {name} to favorites",
        "toast.favRemoved": "Removed {name} from favorites",
        "toast.hidden": "{name} is hidden. Show it again in Settings, Parental.",
        "toast.locked": "{name} is locked",
        "toast.unlocked": "{name} is unlocked",
        "toast.lockFull": "You have 100 locks already. Remove one in Settings first.",
        "toast.storageFull": "The TV's storage for settings is full. Remove some locks or a source in Settings, then try again.",
        "toast.needPin": "Set a parental PIN in Settings first.",
        "toast.wrongPin": "That PIN isn't right. Try again.",
        "toast.refreshing": "Refreshing {name}...",
        "pin.title": "Enter parental PIN",
        "pin.channel": "{name} is locked.",
        "pin.group": "The group {name} is locked.",
        "player.loading": "Loading {name}...",
        "player.buffering": "Buffering {percent}%",
        "player.retrying": "Trying again...",
        "player.relayCompat": "Trying a more compatible version...",
        "player.relayDirect": "The relay isn't answering, so this plays straight from the provider.",
        "player.errorTitle": "Can't play {name}",
        "player.errorHintLive": "OK try again   Up/Down other channel   Back return",
        "player.errorHintVod": "OK try again   Back return",
        "player.live": "LIVE",
        "player.catchup": "CATCH-UP",
        "player.paused": "Paused",
        "player.channelsTitle": "Channels",
        "player.guideTitle": "On {name}",
        "player.guideEmpty": "No guide for this channel.",
        "player.guideLoading": "Loading the guide...",
        "player.guideWatch": "OK watch from the start",
        "player.nowOn": "Now",
        "player.optionsTitle": "Player",
        "player.audio": "Audio track",
        "player.subtitles": "Subtitles",
        "player.sleep": "Sleep timer",
        "player.sleepOn": "Sleep timer: {left}",
        "player.streamInfo": "Stream info",
        "player.hideInfo": "Hide stream info",
        "player.markWatched": "Mark as watched",
        "player.markUnwatched": "Mark as unwatched",
        "player.restart": "Start over",
        "player.noAudio": "This stream has one audio track.",
        "player.noSubtitles": "This stream has no subtitles.",
        "player.subtitlesOff": "Off",
        "player.current": "{label}  (on)",
        "player.track": "Track {n}",
        "player.sleepOff": "Off",
        "player.sleepMinutes": "{n} minutes",
        "player.sleepSet": "Sleep timer set for {n} minutes",
        "player.sleepCanceled": "Sleep timer off",
        "player.sleepWarning": "Playback stops in 1 minute. Press * to change the sleep timer.",
        "player.sleepDone": "The sleep timer stopped playback",
        "player.sleepLeft": "{n} min",
        "player.sleepLeftSec": "{n} s",
        "player.upNext": "Up next",
        "player.upNextIn": "Starts in {n}",
        "player.playNow": "Play now",
        "player.upNextHint": "OK play now   Back keep watching",
        "player.watched": "Marked as watched",
        "player.unwatched": "Marked as unwatched",
        "player.lastChannel": "Back to {name}",
        "player.noLastChannel": "No previous channel yet",
        "player.hintsLive": "Up/Down zap   OK info   Left channels   Right guide   Replay last   * options",
        "info.title": "Stream info",
        "info.resolution": "Resolution",
        "info.video": "Video",
        "info.audio": "Audio",
        "info.bitrate": "Stream bitrate",
        "info.measured": "Connection",
        "info.format": "Format",
        "info.buffer": "Buffering",
        "info.unknown": "Not reported",
        "stream.tsFormat": "This channel's stream type doesn't play on Roku. Pick another channel, or ask your provider for HLS (m3u8) streams.",
        "stream.auth": "The provider refused this stream. Check the account in Sources, then try again.",
        "stream.refused": "The provider refused this stream. The account may be in use on another device, or the channel isn't in your package.",
        "stream.notFound": "The provider has no stream for this right now. Try again later, or refresh the source.",
        "stream.limit": "Too many devices are using this account. Stop playback on another device, then try again.",
        "stream.unsupported": "This stream's format doesn't play on Roku. Pick another channel or title.",
        "stream.network": "The stream stopped arriving. Check that the TV is online, then try again.",
        "stream.drm": "This stream is protected and can't play here.",
        "stream.unknown": "The stream couldn't start. Try again, or pick another channel."
    }
end function

' ---- groups column -----------------------------------------------------------------------------

function live_favId() as string
    return "@fav"
end function

function live_recentId() as string
    return "@recent"
end function

function live_isSpecial(groupId as string) as boolean
    return groupId = live_favId() or groupId = live_recentId()
end function

' Store list entries ({ r, n, t, ... }) whose ref points into one source's items of a kind, in
' the order given.
function live_sourceEntries(entries as object, sourceId as string, kind as string) as object
    prefix = sourceId + "|" + kind + "|"
    out = []
    for each e in entries
        if type(e) = "roAssociativeArray" then
            if u_startsWith(u_str(e.r), prefix) then out.Push(e)
        end if
    end for
    return out
end function

' The groups column: Favorites and Recently watched first, then the source's groups in order.
' Each entry is { id, name, count, index (group file index, -1 for the special two), special }.
function live_groupColumn(groups as object, favCount as integer, recentCount as integer) as object
    out = [
        { id: live_favId(), name: live_t("live.favorites"), count: favCount, index: -1, special: true },
        { id: live_recentId(), name: live_t("live.recent"), count: recentCount, index: -1, special: true }
    ]
    for i = 0 to groups.Count() - 1
        g = groups[i]
        index = i
        if g.DoesExist("index") then index = u_num(g.index)
        out.Push({ id: u_text(g.id), name: u_text(g.name), count: u_num(g.count), index: index, special: false })
    end for
    return out
end function

' The position of a group id in the column, or -1.
function live_columnIndex(column as object, groupId as string) as integer
    for i = 0 to column.Count() - 1
        if column[i].id = groupId then return i
    end for
    return -1
end function

' ---- Favorites / Recently watched: entries to channels ----------------------------------------

' The item ids of entries' refs, in entry order.
function live_entryIds(entries as object) as object
    out = []
    for each e in entries
        p = mdl_parseRef(e.r)
        if p <> invalid then out.Push(p.id)
    end for
    return out
end function

' The group file indexes to read first: each entry's hint `g` (the group index it was saved
' from), distinct, in entry order. Entries without a hint add nothing.
function live_groupHints(entries as object, groupCount as integer) as object
    out = []
    seen = {}
    for each e in entries
        g = e.Lookup("g")
        t = type(g)
        if t = "roInt" or t = "Integer" or t = "roInteger" or t = "roFloat" or t = "Float" then
            n = Int(g)
            if n >= 0 and n < groupCount and not seen.DoesExist(n.ToStr()) then
                seen[n.ToStr()] = true
                out.Push(n)
            end if
        end if
    end for
    return out
end function

' Adds the items of one group whose id is wanted to `found` (id -> item) with `groupIndex`
' stamped on a copy. Returns how many were new.
function live_collect(items as object, wanted as object, found as object, groupIndex as integer) as integer
    added = 0
    for each item in items
        id = u_text(item.id)
        if wanted.DoesExist(id) and not found.DoesExist(id) then
            copy = u_copy(item)
            copy.groupIndex = groupIndex
            found[id] = copy
            added = added + 1
        end if
    end for
    return added
end function

' The found channels in entry order; entries the catalog no longer has are left out.
function live_orderByEntries(ids as object, found as object) as object
    out = []
    for each id in ids
        item = found.Lookup(id)
        if type(item) = "roAssociativeArray" then out.Push(item)
    end for
    return out
end function

' The refs Live TV asks the Catalog worker's liveList to resolve: [{ id, g? }] in entry order.
function live_entryRefs(entries as object) as object
    out = []
    for each e in entries
        p = mdl_parseRef(e.r)
        if p <> invalid then
            r = { id: p.id }
            g = e.Lookup("g")
            t = type(g)
            if t = "roInt" or t = "Integer" or t = "roInteger" or t = "roFloat" or t = "Float" then r.g = Int(g)
            out.Push(r)
        end if
    end for
    return out
end function

' ---- paging the channel list ---------------------------------------------------------------------

' Rows in the first page (shown at once) and in each later one.
function live_firstPage() as integer
    return 100
end function

function live_pageSize() as integer
    return 250
end function

' Rows loaded in the background after the first page; past it, pages load as focus nears the end.
function live_backgroundRows() as integer
    return 2000
end function

' The most channels the player gets for zapping (around the one that plays).
function live_playCap() as integer
    return 2000
end function

' Whether the list needs its next page: rows remain, and the background fill isn't done, a focus
' target lies past the loaded rows, or focus is within `ahead` rows of their end.
function live_needsPage(loaded as integer, total as integer, focused as integer, wantAt as integer) as boolean
    if loaded >= total then return false
    if loaded < live_backgroundRows() then return true
    if wantAt >= loaded then return true
    return focused >= loaded - 40
end function

' The part of a list of `count` channels the player gets: all of it up to `cap`, else `cap`
' channels around `index`. -> { first, last }
function live_playWindow(count as integer, index as integer, cap as integer) as object
    if count <= cap then return { first: 0, last: count - 1 }
    first = index - cap \ 2
    if first < 0 then first = 0
    if first + cap > count then first = count - cap
    return { first: first, last: first + cap - 1 }
end function

' A set (id -> true) of an id array.
function live_idSet(ids as object) as object
    out = {}
    for each id in ids
        out[id] = true
    end for
    return out
end function

' ---- quality filter ----------------------------------------------------------------------------

' The lowest quality order the qualityFilter setting lets through (0 = everything).
function live_qualityMin(setting as dynamic) as integer
    return mdl_qualityOrder(u_str(setting))
end function

' The core's filter (crates/iptv-core catalog/quality.rs): a tagged channel below the minimum is
' left out; a channel whose name carries no quality tag stays.
function live_filterQuality(items as object, setting as dynamic) as object
    minOrder = live_qualityMin(setting)
    if minOrder = 0 then return items
    out = []
    for each item in items
        q = mdl_qualityOrder(u_str(item.quality))
        if q = 0 or q >= minOrder then out.Push(item)
    end for
    return out
end function

' ---- rows --------------------------------------------------------------------------------------

' The ContentNode fields of a channel row (LiveChannelItem). flags: { fav, locked, playing }.
' `now` is the programme on now or invalid.
function live_rowFields(channel as object, flags as object, now as dynamic, nowSec as integer) as object
    num = u_num(channel.num)
    numText = ""
    if num > 0 then numText = num.ToStr()
    out = {
        title: u_text(channel.name),
        HDPosterUrl: u_text(channel.logo),
        num: numText,
        quality: u_str(channel.quality),
        archive: u_bool(channel.archive),
        fav: flags.fav = true,
        locked: flags.locked = true,
        playing: flags.playing = true,
        description: "",
        nowProgress: 0.0
    }
    if type(now) = "roAssociativeArray" then
        out.description = u_text(now.title)
        out.nowProgress = live_progressOf(now, nowSec)
    end if
    return out
end function

' How far through a programme nowSec is, 0..1 (0 before it starts or without times).
function live_progressOf(programme as dynamic, nowSec as integer) as float
    if type(programme) <> "roAssociativeArray" then return 0
    start = u_num(programme.start)
    stopAt = u_num(programme.stop)
    if stopAt <= start then return 0
    return u_fraction(nowSec - start, stopAt - start)
end function

' "9:00 PM - 9:30 PM" ("21:00 - 21:30" with use24h); "" without times.
function live_timeRange(programme as dynamic, use24h as boolean) as string
    if type(programme) <> "roAssociativeArray" then return ""
    start = u_num(programme.start)
    stopAt = u_num(programme.stop)
    if start <= 0 or stopAt <= 0 then return ""
    return u_clockText(start, use24h) + " - " + u_clockText(stopAt, use24h)
end function

' "12 min left" for a programme on now, "" otherwise.
function live_leftText(programme as dynamic, nowSec as integer) as string
    if type(programme) <> "roAssociativeArray" then return ""
    remain = u_num(programme.stop) - nowSec
    if remain <= 0 or nowSec < u_num(programme.start) then return ""
    return live_f("live.minLeft", { n: (remain + 59) \ 60 })
end function

' Whether a programme of an archiving channel can be watched from the archive: it has started,
' and it started within the channel's archive days (same rule as epg_canCatchUp).
function live_canCatchUp(channel as object, programme as dynamic, nowSec as integer) as boolean
    if type(programme) <> "roAssociativeArray" then return false
    if not u_bool(channel.archive) then return false
    window = mdl_archiveSecs(channel)
    if window <= 0 then window = 86400
    start = u_num(programme.start)
    if start <= 0 or start >= nowSec then return false
    return start >= nowSec - window
end function

' The index of the programme on at nowSec in a sorted list, or -1.
function live_nowIndex(programmes as object, nowSec as integer) as integer
    for i = 0 to programmes.Count() - 1
        p = programmes[i]
        if u_num(p.start) <= nowSec and nowSec < u_num(p.stop) then return i
    end for
    return -1
end function

' ---- guide data for visible rows ----------------------------------------------------------------

' The rows to ask the guide about around the focused one: { first, last } (inclusive), clamped.
function live_window(focus as integer, total as integer, before as integer, after as integer) as object
    if total <= 0 then return { first: 0, last: -1 }
    first = u_clamp(focus - before, 0, total - 1)
    last = u_clamp(focus + after, 0, total - 1)
    return { first: first, last: last }
end function

' Channels of items[first..last] whose now/next is missing, older than maxAge seconds, or whose
' programme on now has ended. cache: channelId -> { at (unix s), now, next }.
function live_staleChannels(items as object, first as integer, last as integer, cache as object, nowSec as integer, maxAge as integer) as object
    out = []
    if last >= items.Count() then last = items.Count() - 1
    for i = first to last
        item = items[i]
        id = u_text(item.id)
        entry = cache.Lookup(id)
        stale = true
        if type(entry) = "roAssociativeArray" then
            stale = nowSec - u_num(entry.at) > maxAge
            if not stale and type(entry.now) = "roAssociativeArray" then
                stale = u_num(entry.now.stop) <= nowSec
            end if
        end if
        if stale then out.Push(item)
    end for
    return out
end function

' The programme on now from a cache entry, or invalid; past its end it is the cached next one
' when that has started.
function live_cachedNow(entry as dynamic, nowSec as integer) as dynamic
    if type(entry) <> "roAssociativeArray" then return invalid
    now = entry.now
    if type(now) = "roAssociativeArray" then
        if u_num(now.start) <= nowSec and nowSec < u_num(now.stop) then return now
    end if
    nxt = entry.Lookup("next")
    if type(nxt) = "roAssociativeArray" then
        if u_num(nxt.start) <= nowSec and nowSec < u_num(nxt.stop) then return nxt
    end if
    return invalid
end function

' The next programme after the one on now from a cache entry, or invalid.
function live_cachedNext(entry as dynamic, nowSec as integer) as dynamic
    if type(entry) <> "roAssociativeArray" then return invalid
    nxt = entry.Lookup("next")
    if type(nxt) <> "roAssociativeArray" then return invalid
    if u_num(nxt.start) <= nowSec then return invalid
    return nxt
end function

' ---- preview -----------------------------------------------------------------------------------

' What OK on a channel does: "full" when the preview is off or already shows this channel and
' it plays (or is starting), else "preview" (also after a preview error: OK tries again).
function live_okAction(previewEnabled as boolean, previewRef as string, previewState as string, focusedRef as string) as string
    if not previewEnabled then return "full"
    if previewRef = "" or previewRef <> focusedRef then return "preview"
    if previewState = "error" or previewState = "stopped" or previewState = "none" or previewState = "finished" then return "preview"
    return "full"
end function

' ---- playback request --------------------------------------------------------------------------

' The item kind a play request is about: request.kind when given, "live" for live and catch-up,
' else "episode" for an episode-shaped item (title, no name) and "movie" for the rest.
function live_requestKind(request as object) as string
    k = u_str(request.kind)
    if k <> "" then return k
    mode = u_str(request.mode)
    if mode = "live" or mode = "catchup" then return "live"
    item = u_aa(request.item)
    if u_text(item.name) = "" and u_text(item.title) <> "" then return "episode"
    return "movie"
end function

' A display name for an item: name, else title.
function live_itemName(item as dynamic) as string
    it = u_aa(item)
    n = u_text(it.name)
    if n = "" then n = u_text(it.title)
    return n
end function

' Where VOD starts: the request's startPosition when given, else a saved position that isn't at
' the end (past the watched mark), else 0.
function live_resumeFrom(startPosition as dynamic, saved as dynamic) as integer
    start = u_num(startPosition)
    if start > 0 then return start
    if type(saved) <> "roAssociativeArray" then return 0
    p = u_num(saved.p)
    d = u_num(saved.d)
    if p <= 0 then return 0
    if d > 0 and mdl_isWatchedAt(p, d) then return 0
    return p
end function

' Saves are due every 10 s of wall time while VOD plays.
function live_saveDue(lastSaveSec as integer, nowSec as integer) as boolean
    return nowSec - lastSaveSec >= 10
end function

' The Up next card shows during the last 20 s of an episode that has a next one.
function live_upNextDue(position as dynamic, duration as dynamic) as boolean
    d = u_float(duration)
    p = u_float(position)
    if d <= 0 or p <= 0 then return false
    return d - p <= 20
end function

' Seconds a trick-play key moves while the Up next card has focus (it dismisses the card).
function live_upNextSeek(key as string) as integer
    if key = "rewind" or key = "left" then return -10
    if key = "fastforward" or key = "right" then return 10
    return 0
end function

' The next index in a list, or -1 at its end.
function live_nextIndex(list as object, index as integer) as integer
    if index < 0 or index + 1 >= list.Count() then return -1
    return index + 1
end function

' Seconds left on the Up next countdown (10 s from when the card showed), never below 0.
function live_countdown(shownAtSec as integer, nowSec as integer) as integer
    remain = 10 - (nowSec - shownAtSec)
    if remain < 0 then return 0
    return remain
end function

' ---- zapping -----------------------------------------------------------------------------------

' Up goes to the channel above in the list, Down to the one below, wrapping (desktop zap('up')
' steps to the previous neighbour).
function live_zapStep(key as string) as integer
    if key = "up" then return -1
    if key = "down" then return 1
    return 0
end function

' The position of an item id in a list, or -1.
function live_indexOfId(items as object, id as string) as integer
    for i = 0 to items.Count() - 1
        if u_text(items[i].id) = id then return i
    end for
    return -1
end function

' ---- sleep timer -------------------------------------------------------------------------------

' The sleep timer choices in minutes (0 = off).
function live_sleepChoices() as object
    return [0, 15, 30, 60, 90]
end function

' The fade length at the end of a sleep timer, in seconds (desktop SLEEP_FADE_MS).
function live_sleepFadeSec() as integer
    return 30
end function

' How dark the fade-out curtain is with `remaining` seconds left: 0 until the last 30 s, then a
' straight ramp to 1 at zero.
function live_sleepFade(remaining as integer) as float
    fade = live_sleepFadeSec()
    if remaining >= fade then return 0
    if remaining <= 0 then return 1
    return 1 - remaining / fade
end function

' "14 min" (rounded up) or "45 s" in the last minute.
function live_sleepLeftText(remaining as integer) as string
    if remaining < 60 then return live_f("player.sleepLeftSec", { n: u_clamp(remaining, 0, 59) })
    return live_f("player.sleepLeft", { n: (remaining + 59) \ 60 })
end function

' ---- stream errors -----------------------------------------------------------------------------

' A stream failure as one of the player's error codes: tsFormat (an MPEG-TS URL Roku refused:
' design.md, Playback), auth (401), refused (403), notFound (404/410), limit (429/458/509),
' unsupported (Video errorCode -5), drm (-6), network (-1, -2, timeouts), unknown.
' errorCode: the Video node's errorCode; text: its errorMsg/errorStr; format: the streamFormat
' that was played.
function live_streamError(errorCode as integer, text as string, format as string) as string
    t = LCase(text)
    status = live_httpStatus(t)
    if status = 401 then return "auth"
    if status = 403 then return "refused"
    if status = 404 or status = 410 then return "notFound"
    if status = 429 or status = 458 or status = 509 then return "limit"
    if format = "ts" then return "tsFormat"
    if errorCode = -5 then return "unsupported"
    if errorCode = -6 or Instr(1, t, "drm") > 0 then return "drm"
    if errorCode = -1 or errorCode = -2 or Instr(1, t, "timed out") > 0 or Instr(1, t, "timeout") > 0 then return "network"
    if status >= 500 then return "network"
    return "unknown"
end function

' The first HTTP status written as "http 403", "http: 403", "http_403" or "status 403" in an
' error text, or 0.
function live_httpStatus(text as string) as integer
    re = CreateObject("roRegex", "(?:http|status)[^0-9]{0,3}([1-5][0-9][0-9])", "i")
    found = re.Match(text)
    if found.Count() < 2 then return 0
    return Val(found[1])
end function

' The sentence for a player error code.
function live_streamErrorText(code as string) as string
    key = "stream." + code
    if m.liveStrings = invalid then m.liveStrings = live_strings()
    v = m.liveStrings.Lookup(key)
    if u_isString(v) then return v
    return live_t("stream.unknown")
end function

' The Video node's streamFormat for a streamUrl answer: its format, else from the URL.
function live_formatOf(data as object) as string
    f = u_str(data.format)
    if f <> "" then return f
    return u_streamFormat(u_str(data.url))
end function

' ---- relay ---------------------------------------------------------------------------------------

' true when a play request goes through the relay: m.global.relay ({} or { url, key, sourceId })
' is set for this source, and the request is a VOD movie or episode. Live TV and catch-up stay
' direct.
function live_relayApplies(cfg as dynamic, sourceId as string, mode as string, kind as string) as boolean
    if type(cfg) <> "roAssociativeArray" or sourceId = "" then return false
    if u_str(cfg.url) = "" or u_text(cfg.sourceId) <> sourceId then return false
    if mode <> "vod" then return false
    return kind = "movie" or kind = "episode"
end function

' The relay mode a title starts in: "compat" once compat worked for it this session, else "copy".
function live_relayMode(compatRefs as dynamic, ref as string) as string
    if type(compatRefs) = "roAssociativeArray" and compatRefs.DoesExist(ref) then return "compat"
    return "copy"
end function

' true for a relay start failure the player may answer by playing straight from the provider: the
' relay can't be reached (or isn't there), so it holds no provider connection.
function live_relayDirectOk(code as string) as boolean
    return code = "network" or code = "unsupported"
end function

' true when a relayed title "finished" more than a minute before its full length: the relay
' stopped, not the movie.
function live_relayEndedEarly(position as integer, duration as integer) as boolean
    if duration <= 0 then return false
    return duration - position > 60
end function

' Provider headers ({ userAgent, referrer, origin }) as the ContentNode's HttpHeaders strings.
function live_httpHeaders(headers as dynamic) as object
    out = []
    if type(headers) <> "roAssociativeArray" then return out
    names = { userAgent: "User-Agent", referrer: "Referer", origin: "Origin" }
    for each k in ["userAgent", "referrer", "origin"]
        v = u_str(headers.Lookup(k))
        if v <> "" then out.Push(names[k] + ":" + v)
    end for
    return out
end function

' ---- tracks ------------------------------------------------------------------------------------

' A language code as a name ("eng" -> "English"); the code in capitals when unknown, "" for none.
function live_languageName(code as dynamic) as string
    c = LCase(u_str(code).Trim())
    if c = "" then return ""
    names = {
        en: "English", eng: "English", es: "Spanish", spa: "Spanish", fr: "French", fre: "French", fra: "French",
        de: "German", ger: "German", deu: "German", it: "Italian", ita: "Italian", pt: "Portuguese", por: "Portuguese",
        nl: "Dutch", dut: "Dutch", nld: "Dutch", ru: "Russian", rus: "Russian", ar: "Arabic", ara: "Arabic",
        tr: "Turkish", tur: "Turkish", pl: "Polish", pol: "Polish", sv: "Swedish", swe: "Swedish",
        no: "Norwegian", nor: "Norwegian", da: "Danish", dan: "Danish", fi: "Finnish", fin: "Finnish",
        el: "Greek", gre: "Greek", ell: "Greek", hi: "Hindi", hin: "Hindi", ja: "Japanese", jpn: "Japanese",
        zh: "Chinese", chi: "Chinese", zho: "Chinese", ko: "Korean", kor: "Korean", ro: "Romanian", rum: "Romanian", ron: "Romanian",
        hu: "Hungarian", hun: "Hungarian", cs: "Czech", cze: "Czech", ces: "Czech", he: "Hebrew", heb: "Hebrew",
        fa: "Persian", per: "Persian", fas: "Persian", ur: "Urdu", urd: "Urdu", sq: "Albanian", alb: "Albanian", sqi: "Albanian"
    }
    v = names.Lookup(c)
    if u_isString(v) then return v
    return UCase(c)
end function

' Options menu entries for the Video node's availableAudioTracks ([{ Language, Name, Track,
' Format }]): [{ id: Track, label }], the current one marked.
function live_audioItems(tracks as dynamic, current as string) as object
    out = []
    n = 0
    for each tr in u_arr(tracks)
        if type(tr) = "roAssociativeArray" then
            n = n + 1
            id = u_text(tr.Track)
            parts = []
            lang = live_languageName(tr.Language)
            if lang <> "" then parts.Push(lang)
            name = u_text(tr.Name)
            if name <> "" and name <> lang then parts.Push(name)
            fmt = live_codecName(u_text(tr.Format))
            if fmt <> "" then parts.Push(fmt)
            label = u_join(parts, ", ")
            if label = "" then label = live_f("player.track", { n: n })
            if id <> "" and id = current then label = live_f("player.current", { label: label })
            out.Push({ id: id, label: label })
        end if
    end for
    return out
end function

' Options menu entries for availableSubtitleTracks ([{ Language, TrackName, Description }]):
' "Off" first, then each track; the current one marked (`on` false marks Off).
function live_subtitleItems(tracks as dynamic, current as string, on as boolean) as object
    off = live_t("player.subtitlesOff")
    if not on then off = live_f("player.current", { label: off })
    out = [{ id: "@off", label: off }]
    n = 0
    for each tr in u_arr(tracks)
        if type(tr) = "roAssociativeArray" then
            n = n + 1
            id = u_text(tr.TrackName)
            label = live_languageName(tr.Language)
            desc = u_text(tr.Description)
            if desc <> "" and desc <> label then
                if label = "" then
                    label = desc
                else
                    label = label + ", " + desc
                end if
            end if
            if label = "" then label = live_f("player.track", { n: n })
            if on and id <> "" and id = current then label = live_f("player.current", { label: label })
            out.Push({ id: id, label: label })
        end if
    end for
    return out
end function

' ---- stream info -------------------------------------------------------------------------------

' A codec name from the Video node's videoFormat / audioFormat ("mpeg4 avc" -> "H.264").
function live_codecName(fmt as string) as string
    f = LCase(fmt.Trim())
    if f = "" or f = "none" then return ""
    if Instr(1, f, "avc") > 0 or Instr(1, f, "h264") > 0 or Instr(1, f, "h.264") > 0 then return "H.264"
    if Instr(1, f, "hevc") > 0 or Instr(1, f, "h265") > 0 or Instr(1, f, "hvc") > 0 then return "HEVC"
    if Instr(1, f, "vp9") > 0 then return "VP9"
    if Instr(1, f, "av1") > 0 then return "AV1"
    if Instr(1, f, "mpeg2") > 0 then return "MPEG-2"
    if Instr(1, f, "eac3") > 0 or Instr(1, f, "ec-3") > 0 or Instr(1, f, "dd+") > 0 then return "E-AC-3"
    if Instr(1, f, "ac3") > 0 or Instr(1, f, "ac-3") > 0 then return "AC-3"
    if Instr(1, f, "aac") > 0 then return "AAC"
    if Instr(1, f, "mp3") > 0 then return "MP3"
    if Instr(1, f, "opus") > 0 then return "Opus"
    if Instr(1, f, "flac") > 0 then return "FLAC"
    if Instr(1, f, "dts") > 0 then return "DTS"
    return UCase(fmt.Trim())
end function

' "4.2 Mbps", "850 kbps", "" for 0 or less.
function live_bitrateText(bps as dynamic) as string
    b = u_float(bps)
    if b <= 0 then return ""
    if b >= 1000000 then
        tenths = Int(b / 100000 + 0.5)
        whole = tenths \ 10
        frac = tenths mod 10
        return whole.ToStr() + "." + frac.ToStr() + " Mbps"
    end if
    return Int(b / 1000 + 0.5).ToStr() + " kbps"
end function

' The stream info rows [{ label, value }] from what the Video node reports. info: { width,
' height, videoFormat, audioFormat, streamBitrate, measuredBitrate, format, buffering }. Unknown
' values read "Not reported". The stream URL is never shown.
function live_streamInfoRows(info as object) as object
    unknown = live_t("info.unknown")
    res = unknown
    w = u_num(info.width)
    h = u_num(info.height)
    if w > 0 and h > 0 then res = w.ToStr() + " x " + h.ToStr()
    video = live_codecName(u_str(info.videoFormat))
    if video = "" then video = unknown
    audio = live_codecName(u_str(info.audioFormat))
    if audio = "" then audio = unknown
    rate = live_bitrateText(info.streamBitrate)
    if rate = "" then rate = unknown
    measured = live_bitrateText(info.measuredBitrate)
    if measured = "" then measured = unknown
    fmt = UCase(u_str(info.format))
    if fmt = "" then fmt = unknown
    rows = [
        { label: live_t("info.resolution"), value: res },
        { label: live_t("info.video"), value: video },
        { label: live_t("info.audio"), value: audio },
        { label: live_t("info.bitrate"), value: rate },
        { label: live_t("info.measured"), value: measured },
        { label: live_t("info.format"), value: fmt }
    ]
    return rows
end function

' Width and height from a streamingSegment / downloadedSegment report, whatever case its keys
' use: { width, height } (0 when absent).
function live_segmentSize(seg as dynamic) as object
    out = { width: 0, height: 0 }
    if type(seg) <> "roAssociativeArray" then return out
    for each k in seg
        lk = LCase(k)
        if lk = "width" then out.width = u_num(seg[k])
        if lk = "height" then out.height = u_num(seg[k])
    end for
    return out
end function

' The bitrate in a segment report (segBitrateBps, any case), or 0.
function live_segmentBitrate(seg as dynamic) as integer
    if type(seg) <> "roAssociativeArray" then return 0
    for each k in seg
        if LCase(k) = "segbitratebps" then return u_num(seg[k])
    end for
    return 0
end function

' ---- last place --------------------------------------------------------------------------------

' The remembered Live TV place ({ s: sourceId, g: group id, c: channel id }) for the setting
' liveLast; fields missing from `v` read "".
function live_lastPlace(v as dynamic) as object
    a = u_aa(v)
    return { s: u_text(a.s), g: u_text(a.g), c: u_text(a.c) }
end function

' The source to open: the requested one when it exists, else the remembered one, else the first.
function live_pickSource(sources as object, requested as string, remembered as string) as string
    if sources.Count() = 0 then return ""
    for each id in [requested, remembered]
        if id <> "" then
            for each s in sources
                if s.id = id then return id
            end for
        end if
    end for
    return sources[0].id
end function
