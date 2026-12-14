' MovieDetailScreen (owner: vod): see MovieDetailScreen.xml.
' params: { sourceId, item (Movie), groupName?, unlocked? }; pushed
'
' Buttons sit in one row; Left/Right move along the visible ones. Play resumes from the saved
' position (vod_isResumable), Play from start ignores it. Coming back from the player redraws the
' resume point, My List and watched state from the Store.

sub init()
    m.bg = m.top.findNode("bg")
    m.content = m.top.findNode("content")
    m.backdrop = m.top.findNode("backdrop")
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
    m.playButton = m.top.findNode("playButton")
    m.startButton = m.top.findNode("startButton")
    m.listButton = m.top.findNode("listButton")
    m.watchedButton = m.top.findNode("watchedButton")
    m.retryButton = m.top.findNode("retryButton")
    m.resumeBar = m.top.findNode("resumeBar")
    m.resumeText = m.top.findNode("resumeText")

    c = th_colors()
    m.bg.color = c.bg
    m.posterBox.color = c.surface2
    vod_style(m.posterText, "title", true, c.fgSubtle)
    vod_style(m.titleLabel, "display", true, c.fg)
    vod_style(m.meta, "body", false, c.fgMuted)
    vod_style(m.genre, "body", false, c.fgSubtle)
    vod_style(m.plot, "body", false, c.fg)
    vod_style(m.credits, "caption", false, c.fgMuted)
    vod_style(m.resumeText, "caption", false, c.fgMuted)
    for i = 1 to 5
        m.top.findNode("sk" + i.ToStr()).color = c.surface3
    end for
    m.startButton.text = vod_t("vod.playFromStart")
    m.retryButton.text = str_t("common.retry")

    m.sourceId = ""
    m.item = {}
    m.ref = ""
    m.groupName = ""
    m.info = invalid
    m.infoFailed = false
    m.infoReq = ""
    m.resumeAt = 0
    m.buttonList = []

    for each b in [m.playButton, m.startButton, m.listButton, m.watchedButton, m.retryButton]
        b.observeField("selected", "onButton")
    end for
    m.backdrop.observeField("loadStatus", "onBackdropStatus")
    m.top.observeField("focusedChild", "onFocusChange")
    m.buttons.observeField("focusedChild", "onButtonFocus")
    m.preloadTimer = m.top.createChild("Timer")
    m.preloadTimer.duration = 1
    m.preloadTimer.observeField("fire", "md_preload")
    m.starting = false
    m.top.hints = [nav_hint(str_t("hint.ok"), str_t("hint.select")), nav_hint(str_t("hint.play"), vod_t("vod.play")), nav_hint(str_t("hint.options"), vod_t("vod.options")), nav_hint(str_t("hint.back"), str_t("common.back"))]
end sub

sub onShow(params as object)
    m.starting = false
    if params.returning = true then
        md_refreshState()
        if m.info = invalid and not m.infoFailed and m.content.visible then md_loadInfo()
        return
    end if
    m.sourceId = u_text(params.sourceId)
    m.item = u_aa(params.item)
    m.groupName = u_str(params.groupName)
    m.ref = mdl_ref(m.sourceId, "movie", u_text(m.item.id))
    md_fillFromItem()
    md_refreshState()
    if params.unlocked <> true and par_needsPin(m.ref, m.groupName) then
        vod_askPin({})
        return
    end if
    md_reveal()
end sub

sub onHide()
    m.preloadTimer.control = "stop"
    ' Leaving for the player keeps the preload: it is what starts playing.
    if not m.starting then nav_cancelPreload()
    if m.infoReq <> "" then
        cat_cancel(m.infoReq)
        m.infoReq = ""
        md_skeleton(false)
    end if
end sub

' Shows the page (after the PIN when the title is locked) and loads MovieInfo.
sub md_reveal()
    m.content.visible = true
    m.playButton.setFocus(true)
    md_loadInfo()
end sub

' ---- content -----------------------------------------------------------------------------------

sub md_fillFromItem()
    item = m.item
    name = u_text(item.name)
    m.titleLabel.text = name
    m.posterText.text = name
    poster = u_text(item.poster)
    m.poster.uri = poster
    if poster <> "" then m.backdrop.uri = poster
    m.meta.text = vod_metaLine(item, 0)
    m.genre.text = ""
    m.plot.text = ""
    m.credits.text = ""
    md_layoutText()
end sub

sub md_loadInfo()
    if m.infoReq <> "" then cat_cancel(m.infoReq)
    m.infoFailed = false
    m.retryButton.visible = false
    m.plot.text = ""
    md_skeleton(true)
    md_layoutButtons()
    m.infoReq = cat_send("movieInfo", { sourceId: m.sourceId, id: u_text(m.item.id) }, m.top, "onInfo")
end sub

sub onInfo(res as object)
    if res.reqId <> m.infoReq then return
    m.infoReq = ""
    md_skeleton(false)
    if not res.ok then
        m.infoFailed = true
        m.plot.text = vod_t("vod.infoFailed") + " " + str_errorOf(res.error)
        m.retryButton.visible = true
        md_layoutText()
        md_layoutButtons()
        md_schedulePreload()
        return
    end if
    info = u_aa(res.data)
    m.info = info
    merged = u_copy(m.item)
    if u_text(info.year) <> "" then merged.year = info.year
    if u_text(info.rating) <> "" then merged.rating = info.rating
    m.meta.text = vod_metaLine(merged, u_num(info.duration))
    m.genre.text = u_text(info.genre)
    m.plot.text = u_text(info.plot)
    lines = []
    if u_text(info.cast) <> "" then lines.Push(vod_f("vod.cast", { names: u_text(info.cast) }))
    if u_text(info.director) <> "" then lines.Push(vod_f("vod.director", { names: u_text(info.director) }))
    m.credits.text = u_join(lines, Chr(10))
    backdrop = u_text(info.backdrop)
    if backdrop <> "" and backdrop <> m.backdrop.uri then
        m.backdrop.opacity = 0
        m.backdrop.uri = backdrop
    end if
    md_layoutText()
    md_refreshState()
    md_schedulePreload()
end sub

sub onBackdropStatus()
    if m.backdrop.loadStatus = "ready" then m.backdrop.opacity = 1
end sub

' Stacks the text under the title by the height each line took.
sub md_layoutText()
    x = 456
    y = 120 + m.titleLabel.boundingRect().height + 12
    m.meta.translation = [x, y]
    if m.meta.text <> "" then y = y + m.meta.boundingRect().height + 8
    m.genre.translation = [x, y]
    if m.genre.text <> "" then y = y + m.genre.boundingRect().height
    y = y + 28
    m.plot.translation = [x, y]
    m.skeleton.translation = [x, y + 6]
    if m.plot.text <> "" then y = y + m.plot.boundingRect().height + 20
    m.credits.translation = [x, y]
end sub

sub md_skeleton(on as boolean)
    m.skeleton.visible = on
    if on then
        m.pulse.control = "start"
    else
        m.pulse.control = "stop"
    end if
end sub

' ---- state and buttons -------------------------------------------------------------------------

' Resume point, My List and watched, from the Store.
sub md_refreshState()
    if m.ref = "" then return
    watchedRefs = vod_watchedSet(st_list("watched"))
    positions = st_positionsNewestFirst()
    m.resumeAt = vod_resumeOf(positions, watchedRefs, m.ref)
    if m.resumeAt > 0 then
        m.playButton.text = vod_f("vod.resumeAt", { time: u_positionText(m.resumeAt) })
    else
        m.playButton.text = vod_t("vod.play")
    end if
    m.startButton.visible = m.resumeAt > 0
    if st_inMyList(m.ref) then
        m.listButton.text = vod_t("vod.inMyList")
        m.listButton.icon = "check"
    else
        m.listButton.text = vod_t("vod.addMyList")
        m.listButton.icon = "plus"
    end if
    if vod_isWatched(watchedRefs, m.ref) then
        m.watchedButton.text = vod_t("vod.markUnwatched")
    else
        m.watchedButton.text = vod_t("vod.markWatched")
    end if
    entry = vod_positionEntry(positions, m.ref)
    m.resumeBar.visible = m.resumeAt > 0
    m.resumeText.text = ""
    if m.resumeAt > 0 and entry <> invalid then
        d = u_num(entry.d)
        m.resumeBar.progress = u_fraction(m.resumeAt, d)
        if d > m.resumeAt then m.resumeText.text = vod_f("vod.leftOf", { time: u_durationText(d - m.resumeAt) })
    end if
    md_layoutButtons()
end sub

sub md_layoutButtons()
    x = 0
    m.buttonList = []
    for each b in [m.playButton, m.startButton, m.listButton, m.watchedButton, m.retryButton]
        if b.visible then
            b.translation = [x, 0]
            x = x + b.width + 20
            m.buttonList.Push(b)
        end if
    end for
    md_checkFocus()
end sub

' Focus never rests on a hidden button (Play from start goes once the movie is watched).
sub md_checkFocus()
    for each b in [m.startButton, m.retryButton]
        if b.hasFocus() and not b.visible then m.playButton.setFocus(true)
    end for
end sub

sub onButtonFocus()
    md_checkFocus()
    md_schedulePreload()
end sub

' Once Play has had focus for a second (and the details, which can name the container, are in),
' the player prebuffers the movie so Play starts at once.
sub md_schedulePreload()
    m.preloadTimer.control = "stop"
    if m.playButton.hasFocus() and m.infoReq = "" then m.preloadTimer.control = "start"
end sub

sub md_preload()
    if not m.playButton.hasFocus() or m.item = invalid then return
    nav_preload(vod_movieRequest(m.sourceId, m.item, m.info, m.resumeAt))
end sub

sub onFocusChange()
    if m.top.hasFocus() and m.content.visible then m.playButton.setFocus(true)
end sub

sub onButton(event as object)
    b = event.getRoSGNode()
    if b.isSameNode(m.playButton) then
        md_play(m.resumeAt)
    else if b.isSameNode(m.startButton) then
        md_play(0)
    else if b.isSameNode(m.listButton) then
        md_toggleMyList()
    else if b.isSameNode(m.watchedButton) then
        md_toggleWatched()
    else if b.isSameNode(m.retryButton) then
        m.playButton.setFocus(true)
        md_loadInfo()
    end if
end sub

sub md_play(startAt as integer)
    m.starting = true
    m.preloadTimer.control = "stop"
    nav_play(vod_movieRequest(m.sourceId, m.item, m.info, startAt))
end sub

sub md_toggleMyList()
    vod_toastMyList(st_toggleMyList(m.ref, u_text(m.item.name)))
    md_refreshState()
end sub

sub md_toggleWatched()
    on = not st_isWatched(m.ref)
    st_setWatched(m.ref, on)
    vod_toastWatched(on)
    md_refreshState()
end sub

function md_focusIndex() as integer
    for i = 0 to m.buttonList.Count() - 1
        if m.buttonList[i].hasFocus() then return i
    end for
    return -1
end function

function onKeyEvent(key as string, press as boolean) as boolean
    if not press or not m.content.visible then return false
    if key = "left" or key = "right" then
        i = md_focusIndex()
        if i < 0 then
            m.playButton.setFocus(true)
        else
            stepBy = 1
            if key = "left" then stepBy = -1
            j = u_clamp(i + stepBy, 0, m.buttonList.Count() - 1)
            m.buttonList[j].setFocus(true)
        end if
        return true
    end if
    if key = "play" then
        md_play(m.resumeAt)
        return true
    end if
    if key = "options" then
        md_showOptions()
        return true
    end if
    if key = "up" or key = "down" then return true
    return false
end function

sub md_showOptions()
    items = [{ id: "play", label: m.playButton.text }]
    if m.resumeAt > 0 then items.Push({ id: "start", label: vod_t("vod.playFromStart") })
    if st_inMyList(m.ref) then
        items.Push({ id: "mylist", label: vod_t("vod.removeMyList") })
    else
        items.Push({ id: "mylist", label: vod_t("vod.addMyList") })
    end if
    items.Push({ id: "watched", label: m.watchedButton.text })
    vod_showMenu(u_text(m.item.name), items, {})
end sub

' Menu choices and the PIN check (VodUi.brs).
sub onDeferred(action as object)
    if action.type = "pin" then
        md_reveal()
        return
    end if
    if action.type = "pinCanceled" then
        nav_close()
        return
    end if
    id = u_str(action.id)
    if id = "play" then
        md_play(m.resumeAt)
    else if id = "start" then
        md_play(0)
    else if id = "mylist" then
        md_toggleMyList()
    else if id = "watched" then
        md_toggleWatched()
    end if
end sub
