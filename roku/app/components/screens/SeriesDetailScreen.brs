' SeriesDetailScreen (owner: vod): see SeriesDetailScreen.xml.
' params: { sourceId, item (Series), groupName?, unlocked? }; pushed
'
' Focus areas: the button column (Up/Down), the season tabs (Left/Right switch season, Down to the
' episodes) and the episode list (Up from the top to the tabs, Left to the buttons). The Resume
' button follows vod_resumeTarget; marks come from the Store and are redrawn after the player
' and after every change made here.

sub init()
    m.bg = m.top.findNode("bg")
    m.content = m.top.findNode("content")
    m.backdrop = m.top.findNode("backdrop")
    m.dim = m.top.findNode("dim")
    m.posterBox = m.top.findNode("posterBox")
    m.posterText = m.top.findNode("posterText")
    m.poster = m.top.findNode("poster")
    m.titleLabel = m.top.findNode("title")
    m.meta = m.top.findNode("meta")
    m.genre = m.top.findNode("genre")
    m.plot = m.top.findNode("plot")
    m.credits = m.top.findNode("credits")
    m.skeleton = m.top.findNode("skeleton")
    m.pulse = m.top.findNode("pulse")
    m.buttons = m.top.findNode("buttons")
    m.resumeButton = m.top.findNode("resumeButton")
    m.listButton = m.top.findNode("listButton")
    m.seasonButton = m.top.findNode("seasonButton")
    m.tabs = m.top.findNode("tabs")
    m.tabRow = m.top.findNode("tabRow")
    m.episodes = m.top.findNode("episodes")
    m.empty = m.top.findNode("empty")

    c = th_colors()
    m.bg.color = c.bg
    m.dim.color = c.bg
    m.posterBox.color = c.surface2
    vod_style(m.posterText, "body", true, c.fgSubtle)
    vod_style(m.titleLabel, "headline", true, c.fg)
    vod_style(m.meta, "body", false, c.fgMuted)
    vod_style(m.genre, "caption", false, c.fgSubtle)
    vod_style(m.plot, "body", false, c.fg)
    vod_style(m.credits, "caption", false, c.fgMuted)
    for each id in ["sk1", "sk2", "sk3", "sk4", "tab1", "tab2"]
        m.top.findNode(id).color = c.surface3
    end for
    for each id in ["ep1", "ep2", "ep3"]
        m.top.findNode(id).color = c.surface2
    end for

    m.sourceId = ""
    m.item = {}
    m.ref = ""
    m.groupName = ""
    m.info = invalid
    m.infoReq = ""
    m.seasons = []
    m.order = []
    m.seasonStart = []
    m.seasonIndex = 0
    m.tabNodes = []
    m.watched = {}
    m.positions = []
    m.target = invalid
    m.emptyAction = ""
    m.lastHints = ""

    for each b in [m.resumeButton, m.listButton, m.seasonButton]
        b.observeField("selected", "onButton")
    end for
    m.episodes.observeField("itemSelected", "onEpisodeSelected")
    m.empty.observeField("action", "onEmptyAction")
    m.backdrop.observeField("loadStatus", "onBackdropStatus")
    m.top.observeField("focusedChild", "onFocusChange")
    m.buttons.observeField("focusedChild", "onButtonFocus")
    m.preloadTimer = m.top.createChild("Timer")
    m.preloadTimer.duration = 1
    m.preloadTimer.observeField("fire", "sd_preload")
    m.starting = false
    m.tabs.observeField("focusedChild", "onTabsFocus")
end sub

sub onShow(params as object)
    m.starting = false
    if params.returning = true then
        if u_str(params.from) = "player" then sd_focusPlayed(u_aa(params.result))
        sd_refreshMarks()
        if m.info = invalid and m.content.visible and m.infoReq = "" and m.emptyAction = "" then sd_loadInfo()
        return
    end if
    m.sourceId = u_text(params.sourceId)
    m.item = u_aa(params.item)
    m.groupName = u_str(params.groupName)
    m.ref = mdl_ref(m.sourceId, "series", u_text(m.item.id))
    sd_fillFromItem()
    sd_refreshMarks()
    if params.unlocked <> true and par_needsPin(m.ref, m.groupName) then
        vod_askPin({})
        return
    end if
    sd_reveal()
end sub

sub onHide()
    m.preloadTimer.control = "stop"
    ' Leaving for the player keeps the preload: it is what starts playing.
    if not m.starting then nav_cancelPreload()
    if m.infoReq <> "" then
        cat_cancel(m.infoReq)
        m.infoReq = ""
        sd_skeleton(false)
    end if
end sub

sub sd_reveal()
    m.content.visible = true
    m.resumeButton.setFocus(true)
    sd_loadInfo()
end sub

' ---- header ------------------------------------------------------------------------------------

sub sd_fillFromItem()
    name = u_text(m.item.name)
    m.titleLabel.text = name
    m.posterText.text = name
    poster = u_text(m.item.poster)
    m.poster.uri = poster
    if poster <> "" then m.backdrop.uri = poster
    m.meta.text = vod_metaLine(m.item, 0)
    m.genre.text = ""
    m.plot.text = ""
    m.credits.text = ""
    m.resumeButton.text = vod_t("vod.loadingEpisodes")
    m.seasonButton.visible = false
    sd_layoutHeader()
    sd_layoutButtons()
end sub

sub sd_layoutHeader()
    y = 76 + m.titleLabel.boundingRect().height + 10
    m.meta.translation = [324, y]
    if m.meta.text <> "" then y = y + m.meta.boundingRect().height + 6
    m.genre.translation = [324, y]
    plotY = 412
    m.plot.translation = [96, plotY]
    y = plotY
    if m.plot.text <> "" then y = y + m.plot.boundingRect().height + 16
    m.credits.translation = [96, y]
end sub

sub onBackdropStatus()
    if m.backdrop.loadStatus = "ready" then m.backdrop.opacity = 1
end sub

sub sd_skeleton(on as boolean)
    m.skeleton.visible = on
    if on then
        m.pulse.control = "start"
    else
        m.pulse.control = "stop"
    end if
end sub

' ---- seasons and episodes ----------------------------------------------------------------------

sub sd_loadInfo()
    if m.infoReq <> "" then cat_cancel(m.infoReq)
    sd_hideEmpty()
    sd_skeleton(true)
    m.infoReq = cat_send("seriesInfo", { sourceId: m.sourceId, id: u_text(m.item.id) }, m.top, "onInfo")
end sub

sub onInfo(res as object)
    if res.reqId <> m.infoReq then return
    m.infoReq = ""
    sd_skeleton(false)
    if not res.ok then
        m.resumeButton.text = vod_t("vod.episodesFailed")
        sd_showEmpty("alert", vod_t("vod.episodesFailed"), str_errorOf(res.error), str_t("common.retry"), "retry")
        return
    end if
    info = u_aa(res.data)
    m.info = info
    m.seasons = vod_sortedSeasons(info.seasons)
    m.order = vod_episodeOrder(m.seasons)
    m.seasonIndex = 0
    m.seasonStart = []
    at = 0
    for each s in m.seasons
        m.seasonStart.Push(at)
        at = at + s.episodes.Count()
    end for

    merged = u_copy(m.item)
    if u_text(info.year) <> "" then merged.year = info.year
    if u_text(info.rating) <> "" then merged.rating = info.rating
    parts = []
    y = vod_yearOf(merged)
    if y > 0 then parts.Push(y.ToStr())
    if m.seasons.Count() = 1 then
        parts.Push(vod_t("vod.oneSeason"))
    else if m.seasons.Count() > 1 then
        parts.Push(vod_f("vod.seasons", { count: m.seasons.Count() }))
    end if
    r = vod_ratingText(merged.rating)
    if r <> "" then parts.Push(vod_f("vod.rating", { rating: r }))
    m.meta.text = u_join(parts, " · ")
    m.genre.text = u_text(info.genre)
    m.plot.text = u_text(info.plot)
    if u_text(info.cast) <> "" then
        m.credits.text = vod_f("vod.cast", { names: u_text(info.cast) })
    else
        m.credits.text = ""
    end if
    backdrop = u_text(info.backdrop)
    if backdrop <> "" and backdrop <> m.backdrop.uri then
        m.backdrop.opacity = 0
        m.backdrop.uri = backdrop
    end if
    sd_layoutHeader()

    if m.order.Count() = 0 then
        m.tabRow.removeChildrenIndex(m.tabRow.getChildCount(), 0)
        m.tabNodes = []
        m.episodes.content = CreateObject("roSGNode", "ContentNode")
        sd_showEmpty("series", vod_t("vod.noEpisodes"), vod_t("vod.noEpisodesBody"), "", "")
        sd_refreshMarks()
        return
    end if
    sd_buildTabs()
    sd_refreshMarks()
    start = 0
    if m.target <> invalid then start = sd_seasonOf(m.target.index)
    sd_selectSeason(start)
    if m.target <> invalid then m.episodes.jumpToItem = m.target.index - m.seasonStart[start]
end sub

' The season (index into m.seasons) holding order[index].
function sd_seasonOf(index as integer) as integer
    for i = m.seasonStart.Count() - 1 to 0 step -1
        if index >= m.seasonStart[i] then return i
    end for
    return 0
end function

sub sd_buildTabs()
    m.tabRow.removeChildrenIndex(m.tabRow.getChildCount(), 0)
    m.tabNodes = []
    x = 0
    for each s in m.seasons
        pillGroup = m.tabRow.createChild("Group")
        plate = pillGroup.createChild("Poster")
        plate.uri = th_image("pill")
        label = pillGroup.createChild("Label")
        th_font(label, "body", true)
        label.text = vod_seasonLabel(s.num)
        w = label.boundingRect().width + 56
        if w < 150 then w = 150
        plate.width = w
        plate.height = 56
        label.width = w
        label.height = 56
        label.horizAlign = "center"
        label.vertAlign = "center"
        pillGroup.translation = [x, 4]
        m.tabNodes.Push({ group: pillGroup, plate: plate, label: label, x: x, w: w })
        x = x + w + 12
    end for
    m.tabRow.translation = [0, 0]
end sub

' Shows a season's episodes and scrolls its tab into view.
sub sd_selectSeason(index as integer)
    if index < 0 or index >= m.seasons.Count() then return
    m.seasonIndex = index
    content = CreateObject("roSGNode", "ContentNode")
    season = m.seasons[index]
    base = m.seasonStart[index]
    for i = 0 to season.episodes.Count() - 1
        e = season.episodes[i]
        n = content.createChild("ContentNode")
        n.title = u_num(e.num).ToStr() + ". " + vod_episodeTitle(e, u_text(m.item.name))
        still = u_text(e.still)
        if still = "" then still = u_text(m.item.poster)
        n.HDPosterUrl = still
        n.description = u_text(e.plot)
        n.addFields({ meta: u_durationText(u_num(e.duration)), statusKind: "", status: "", progress: 0.0, watched: false, orderIndex: base + i })
        sd_markNode(n, e)
    end for
    m.episodes.content = content
    sd_hideEmpty()
    pill = m.tabNodes[index]
    shift = -m.tabRow.translation[0]
    if pill.x < shift then
        shift = pill.x
    else if pill.x + pill.w > shift + 1064 then
        shift = pill.x + pill.w - 1064
    end if
    m.tabRow.translation = [-shift, 0]
    sd_paintTabs()
    sd_updateSeasonButton()
end sub

sub sd_paintTabs()
    c = th_colors()
    focused = m.tabs.hasFocus()
    for i = 0 to m.tabNodes.Count() - 1
        t = m.tabNodes[i]
        if i = m.seasonIndex and focused then
            t.plate.blendColor = c.accent
            t.plate.opacity = 1
            t.label.color = c.accentFg
        else if i = m.seasonIndex then
            t.plate.blendColor = c.selected
            t.plate.opacity = 1
            t.label.color = c.fg
        else
            t.plate.blendColor = c.surface2
            t.plate.opacity = 0.8
            t.label.color = c.fgMuted
        end if
    end for
end sub

' Redraws one episode row's marks.
sub sd_markNode(n as object, e as object)
    ref = vod_episodeRef(m.sourceId, e)
    watched = vod_isWatched(m.watched, ref)
    entry = vod_positionEntry(m.positions, ref)
    progress = 0.0
    status = ""
    kind = ""
    if watched then
        status = vod_t("vod.watched")
        kind = "watched"
    else if vod_isResumable(entry) then
        p = u_num(entry.p)
        d = u_num(entry.d)
        progress = u_fraction(p, d)
        if d > p then
            status = vod_f("vod.leftOf", { time: u_durationText(d - p) })
        else
            status = vod_f("vod.resumeAt", { time: u_positionText(p) })
        end if
        kind = "progress"
    end if
    n.statusKind = kind
    n.progress = progress
    n.watched = watched
    n.status = status
end sub

' Reads the Store again and redraws episode marks, the Resume and My List buttons.
sub sd_refreshMarks()
    if m.ref = "" then return
    m.watched = vod_watchedSet(st_list("watched"))
    m.positions = st_positionsNewestFirst()
    content = m.episodes.content
    if content <> invalid and m.seasons.Count() > 0 then
        season = m.seasons[m.seasonIndex]
        for i = 0 to content.getChildCount() - 1
            if i < season.episodes.Count() then sd_markNode(content.getChild(i), season.episodes[i])
        end for
    end if
    if st_inMyList(m.ref) then
        m.listButton.text = vod_t("vod.inMyList")
        m.listButton.icon = "check"
    else
        m.listButton.text = vod_t("vod.addMyList")
        m.listButton.icon = "plus"
    end if
    m.target = vod_resumeTarget(m.order, m.positions, m.watched, m.sourceId)
    sd_schedulePreload()
    if m.target <> invalid then
        e = m.order[m.target.index]
        label = mdl_episodeLabel(u_num(e.season), u_num(e.num))
        if m.target.resume then
            m.resumeButton.text = vod_f("vod.resumeEpisode", { label: label, time: u_positionText(m.target.position) })
        else
            m.resumeButton.text = vod_f("vod.playEpisode", { label: label })
        end if
    else if m.info <> invalid then
        m.resumeButton.text = vod_t("vod.noEpisodes")
    end if
    sd_updateSeasonButton()
end sub

sub sd_updateSeasonButton()
    if m.seasons.Count() = 0 then
        m.seasonButton.visible = false
    else
        m.seasonButton.visible = true
        if vod_allWatched(m.seasons[m.seasonIndex].episodes, m.watched, m.sourceId) then
            m.seasonButton.text = vod_t("vod.markSeasonUnwatched")
        else
            m.seasonButton.text = vod_t("vod.markSeasonWatched")
        end if
    end if
    sd_layoutButtons()
end sub

sub sd_layoutButtons()
    y = 0
    for each b in [m.resumeButton, m.listButton, m.seasonButton]
        if b.visible then
            b.translation = [0, y]
            y = y + 64 + 14
        end if
    end for
    if m.seasonButton.hasFocus() and not m.seasonButton.visible then m.resumeButton.setFocus(true)
end sub

' After the player: the episode it ended on gets focus (its season comes up first).
sub sd_focusPlayed(result as object)
    item = u_aa(result.item)
    id = u_text(item.id)
    if id = "" or m.order.Count() = 0 then return
    for i = 0 to m.order.Count() - 1
        if u_text(m.order[i].id) = id then
            season = sd_seasonOf(i)
            if season <> m.seasonIndex then sd_selectSeason(season)
            m.episodes.jumpToItem = i - m.seasonStart[season]
            return
        end if
    end for
end sub

' ---- actions -----------------------------------------------------------------------------------

sub sd_playIndex(index as integer, fromStart as boolean)
    if index < 0 or index >= m.order.Count() then return
    m.starting = true
    m.preloadTimer.control = "stop"
    nav_play(sd_request(index, fromStart))
end sub

function sd_request(index as integer, fromStart as boolean) as object
    startAt = 0
    if not fromStart then startAt = vod_resumeOf(m.positions, m.watched, vod_episodeRef(m.sourceId, m.order[index]))
    return vod_episodeRequest(m.sourceId, m.item, m.order, index, startAt)
end function

' Once the Resume / Play button has had focus for a second, the player prebuffers that episode so
' it starts at once.
sub sd_schedulePreload()
    m.preloadTimer.control = "stop"
    if m.resumeButton.hasFocus() and m.target <> invalid then m.preloadTimer.control = "start"
end sub

sub sd_preload()
    if not m.resumeButton.hasFocus() or m.target = invalid then return
    nav_preload(sd_request(m.target.index, false))
end sub

sub sd_playTarget()
    if m.target = invalid then return
    sd_playIndex(m.target.index, false)
end sub

function sd_focusedEpisode() as integer
    content = m.episodes.content
    i = m.episodes.itemFocused
    if content = invalid or i < 0 or i >= content.getChildCount() then return -1
    return content.getChild(i).orderIndex
end function

sub onEpisodeSelected()
    content = m.episodes.content
    i = m.episodes.itemSelected
    if content = invalid or i < 0 or i >= content.getChildCount() then return
    sd_playIndex(content.getChild(i).orderIndex, false)
end sub

' Applies a watched change to episodes (refs) or the whole series (refs invalid), keeping the
' series mark in step (vod_seriesWatchedWrite).
sub sd_setWatched(refs as dynamic, on as boolean)
    all = []
    for each e in m.order
        all.Push(vod_episodeRef(m.sourceId, e))
    end for
    w = vod_seriesWatchedWrite(all, m.watched, vod_isWatched(m.watched, m.ref), refs, on)
    refsToWrite = []
    refsToWrite.Append(w.refs)
    if w.series then refsToWrite.Push(m.ref)
    ' One registry write and flush for the lot.
    st_setWatchedMany(refsToWrite, w.watched)
    sd_refreshMarks()
end sub

sub sd_toggleSeason()
    if m.seasons.Count() = 0 then return
    season = m.seasons[m.seasonIndex]
    on = not vod_allWatched(season.episodes, m.watched, m.sourceId)
    refs = []
    for each e in season.episodes
        refs.Push(vod_episodeRef(m.sourceId, e))
    end for
    sd_setWatched(refs, on)
    name = vod_seasonLabel(season.num)
    if on then
        nav_toast(vod_f("vod.seasonMarkedWatched", { season: name }), "success")
    else
        nav_toast(vod_f("vod.seasonMarkedUnwatched", { season: name }), "info")
    end if
end sub

sub sd_toggleMyList()
    vod_toastMyList(st_toggleMyList(m.ref, u_text(m.item.name)))
    sd_refreshMarks()
end sub

sub onButton(event as object)
    b = event.getRoSGNode()
    if b.isSameNode(m.resumeButton) then
        sd_playTarget()
    else if b.isSameNode(m.listButton) then
        sd_toggleMyList()
    else if b.isSameNode(m.seasonButton) then
        sd_toggleSeason()
    end if
end sub

sub onEmptyAction()
    if m.emptyAction = "retry" then
        m.resumeButton.text = vod_t("vod.loadingEpisodes")
        m.resumeButton.setFocus(true)
        sd_loadInfo()
    end if
end sub

sub sd_showEmpty(icon as string, title as string, message as string, actionLabel as string, action as string)
    m.empty.icon = icon
    m.empty.title = title
    m.empty.message = message
    m.empty.actionLabel = actionLabel
    m.emptyAction = action
    m.empty.visible = true
    m.episodes.visible = false
    m.tabs.visible = false
    if m.episodes.isInFocusChain() or m.tabs.isInFocusChain() then m.resumeButton.setFocus(true)
    sd_hints()
end sub

sub sd_hideEmpty()
    if m.empty.isInFocusChain() then m.resumeButton.setFocus(true)
    m.empty.visible = false
    m.emptyAction = ""
    m.episodes.visible = true
    m.tabs.visible = true
end sub

' ---- focus and keys ----------------------------------------------------------------------------

function sd_area() as string
    if m.episodes.isInFocusChain() then return "episodes"
    if m.tabs.isInFocusChain() then return "tabs"
    if m.buttons.isInFocusChain() then return "buttons"
    if m.empty.isInFocusChain() then return "empty"
    return "none"
end function

sub onFocusChange()
    if m.top.hasFocus() and m.content.visible then m.resumeButton.setFocus(true)
    sd_hints()
end sub

sub onButtonFocus()
    if m.seasonButton.hasFocus() and not m.seasonButton.visible then m.resumeButton.setFocus(true)
    sd_schedulePreload()
end sub

sub onTabsFocus()
    sd_paintTabs()
    sd_hints()
end sub

function sd_hasEpisodes() as boolean
    return m.episodes.visible and m.episodes.content <> invalid and m.episodes.content.getChildCount() > 0
end function

function sd_visibleButtons() as object
    out = []
    for each b in [m.resumeButton, m.listButton, m.seasonButton]
        if b.visible then out.Push(b)
    end for
    return out
end function

function onKeyEvent(key as string, press as boolean) as boolean
    if not press or not m.content.visible then return false
    area = sd_area()
    if key = "options" then
        sd_showOptions(area)
        return true
    end if
    if area = "buttons" then
        list = sd_visibleButtons()
        at = 0
        for i = 0 to list.Count() - 1
            if list[i].hasFocus() then at = i
        end for
        if key = "up" or key = "down" then
            stepBy = 1
            if key = "up" then stepBy = -1
            list[u_clamp(at + stepBy, 0, list.Count() - 1)].setFocus(true)
            return true
        end if
        if key = "right" then
            if sd_hasEpisodes() then
                m.episodes.setFocus(true)
            else if m.empty.visible and m.emptyAction <> "" then
                m.empty.setFocus(true)
            end if
            return true
        end if
        if key = "play" then
            sd_playTarget()
            return true
        end if
        if key = "left" then return true
        return false
    end if
    if area = "tabs" then
        if key = "left" then
            if m.seasonIndex > 0 then
                sd_selectSeason(m.seasonIndex - 1)
            else
                m.resumeButton.setFocus(true)
            end if
            return true
        end if
        if key = "right" then
            if m.seasonIndex < m.seasons.Count() - 1 then sd_selectSeason(m.seasonIndex + 1)
            return true
        end if
        if (key = "down" or key = "OK") and sd_hasEpisodes() then
            m.episodes.setFocus(true)
            return true
        end if
        if key = "up" or key = "down" or key = "OK" then return true
        return false
    end if
    if area = "episodes" then
        if key = "left" then
            m.resumeButton.setFocus(true)
            return true
        end if
        if key = "up" then
            m.tabs.setFocus(true)
            return true
        end if
        if key = "play" then
            sd_playIndex(sd_focusedEpisode(), false)
            return true
        end if
        if key = "rewind" or key = "fastforward" then
            n = m.episodes.numRows
            if key = "rewind" then n = -n
            count = m.episodes.content.getChildCount()
            m.episodes.jumpToItem = u_clamp(m.episodes.itemFocused + n, 0, count - 1)
            return true
        end if
        if key = "down" or key = "right" then return true
        return false
    end if
    if area = "empty" then
        if key = "left" then
            m.resumeButton.setFocus(true)
            return true
        end if
        if key = "up" or key = "down" or key = "right" then return true
        return false
    end if
    if key = "up" or key = "down" or key = "left" or key = "right" or key = "OK" then
        m.resumeButton.setFocus(true)
        return true
    end if
    return false
end function

sub sd_hints()
    area = sd_area()
    h = []
    if area = "episodes" then
        h.Push(nav_hint(str_t("hint.ok"), vod_t("vod.play")))
        h.Push(nav_hint(str_t("hint.options"), vod_t("vod.options")))
        h.Push(nav_hint(str_t("hint.revfwd"), vod_t("vod.hint.page")))
        h.Push(nav_hint(str_t("hint.back"), str_t("common.back")))
    else if area = "tabs" then
        h.Push(nav_hint(str_t("hint.left") + "/" + str_t("hint.right"), vod_t("vod.hint.seasons")))
        h.Push(nav_hint(str_t("hint.ok"), vod_t("vod.hint.episodes")))
        h.Push(nav_hint(str_t("hint.back"), str_t("common.back")))
    else
        h.Push(nav_hint(str_t("hint.ok"), str_t("hint.select")))
        if sd_hasEpisodes() then h.Push(nav_hint(str_t("hint.right"), vod_t("vod.hint.episodes")))
        h.Push(nav_hint(str_t("hint.options"), vod_t("vod.options")))
        h.Push(nav_hint(str_t("hint.back"), str_t("common.back")))
    end if
    text = FormatJson(h)
    if text = m.lastHints then return
    m.lastHints = text
    m.top.hints = h
end sub

' ---- options -----------------------------------------------------------------------------------

sub sd_showOptions(area as string)
    items = []
    context = { area: area }
    title = u_text(m.item.name)
    if area = "episodes" then
        index = sd_focusedEpisode()
        if index >= 0 then
            e = m.order[index]
            ref = vod_episodeRef(m.sourceId, e)
            context.index = index
            title = vod_episodeSubtitle(e, u_text(m.item.name))
            items.Push({ id: "playEpisode", label: vod_t("vod.play") })
            if vod_resumeOf(m.positions, m.watched, ref) > 0 then items.Push({ id: "startEpisode", label: vod_t("vod.playFromStart") })
            if vod_isWatched(m.watched, ref) then
                items.Push({ id: "episodeUnwatched", label: vod_t("vod.markUnwatched") })
            else
                items.Push({ id: "episodeWatched", label: vod_t("vod.markWatched") })
            end if
        end if
    end if
    if m.seasons.Count() > 0 then items.Push({ id: "season", label: m.seasonButton.text })
    if m.order.Count() > 0 then
        if vod_isWatched(m.watched, m.ref) then
            items.Push({ id: "seriesUnwatched", label: vod_t("vod.markSeriesUnwatched") })
        else
            items.Push({ id: "seriesWatched", label: vod_t("vod.markSeriesWatched") })
        end if
    end if
    if st_inMyList(m.ref) then
        items.Push({ id: "mylist", label: vod_t("vod.removeMyList") })
    else
        items.Push({ id: "mylist", label: vod_t("vod.addMyList") })
    end if
    vod_showMenu(title, items, context)
end sub

' Menu choices and the PIN check (VodUi.brs).
sub onDeferred(action as object)
    if action.type = "pin" then
        sd_reveal()
        return
    end if
    if action.type = "pinCanceled" then
        nav_close()
        return
    end if
    ctx = u_aa(action.context)
    id = u_str(action.id)
    index = -1
    if ctx.DoesExist("index") then index = u_num(ctx.index)
    if id = "playEpisode" then
        sd_playIndex(index, false)
    else if id = "startEpisode" then
        sd_playIndex(index, true)
    else if id = "episodeWatched" or id = "episodeUnwatched" then
        if index >= 0 and index < m.order.Count() then
            on = (id = "episodeWatched")
            sd_setWatched([vod_episodeRef(m.sourceId, m.order[index])], on)
            vod_toastWatched(on)
        end if
    else if id = "season" then
        sd_toggleSeason()
    else if id = "seriesWatched" or id = "seriesUnwatched" then
        on = (id = "seriesWatched")
        sd_setWatched(invalid, on)
        vod_toastWatched(on)
    else if id = "mylist" then
        sd_toggleMyList()
    end if
end sub
