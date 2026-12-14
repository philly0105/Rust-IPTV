' HomeCommon.brs (prefix home_, owner: home): render-thread helpers HomeScreen, SearchScreen and
' LibraryScreen share: opening a card through the router (asking for the parental PIN first when
' the item is locked), the options (*) menu, and running a menu's choice once the menu is gone.
' Needs Util, Theme, Strings, Model, Store, Parental, Nav and Home.brs in the including
' component. Each screen that includes it defines
'   function home_screenOption(id as string, card as object) as boolean
' for its own menu entries (true when it handled the id), and calls home_initCommon() in init.
'
' Why actions wait for the menu to close: when a dialog closes, MainScene puts focus back where it
' was before the dialog. Navigating while the dialog is still up would have that focus land on
' this screen after the pushed screen or the player took over, so choices from a menu or the PIN
' dialog run from a short timer instead (home_later).

sub home_initCommon()
    m.homeDefer = CreateObject("roSGNode", "Timer")
    m.homeDefer.duration = 0.05
    m.homeDefer.repeat = false
    m.homeDefer.observeField("fire", "home_onDeferFire")
    m.top.appendChild(m.homeDefer)
    m.homePending = invalid
    m.homeMenu = invalid
    m.homePin = invalid
    m.homeHints = ""
end sub

' Opens, plays or toggles: see home_run for the actions. Locked items ask for the PIN first.
sub home_act(card as object, action as string, zap as object)
    if home_needsGate(action) and home_isLocked(card) then
        home_askPin(card, action, zap)
        return
    end if
    home_run(card, action, zap)
end sub

' home_act after the current dialog has closed. gate = false skips the PIN (already entered).
sub home_later(card as object, action as string, zap as object, gate = true as boolean)
    m.homePending = { card: card, action: action, zap: zap, gate: gate }
    m.homeDefer.control = "stop"
    m.homeDefer.control = "start"
end sub

sub home_onDeferFire()
    p = m.homePending
    m.homePending = invalid
    if p = invalid then return
    if p.gate then
        home_act(p.card, p.action, u_arr(p.zap))
    else
        home_run(p.card, p.action, u_arr(p.zap))
    end if
end sub

function home_needsGate(action as string) as boolean
    for each a in ["play", "resume", "start", "details", "series", "openLive"]
        if a = action then return true
    end for
    return false
end function

function home_isLocked(card as object) as boolean
    if par_needsPin(u_str(card.key), u_str(card.group)) then return true
    if card.kind = "episode" and u_str(card.seriesId) <> "" then return par_needsPin(mdl_ref(card.sourceId, "series", card.seriesId), u_str(card.group))
    return false
end function

sub home_askPin(card as object, action as string, zap as object)
    m.homePin = { card: card, action: action, zap: zap, ok: false }
    dlg = CreateObject("roSGNode", "PinDialog")
    dlg.title = home_t("pin.title")
    dlg.message = [home_t("pin.body")]
    dlg.observeField("submitted", "home_onPinSubmitted")
    dlg.observeField("wasClosed", "home_onPinClosed")
    nav_showDialog(dlg)
end sub

sub home_onPinSubmitted(event as object)
    if m.homePin = invalid then return
    if par_checkPin(u_str(event.getData())) then
        m.homePin.ok = true
    else
        nav_toast(home_t("toast.wrongPin"), "error")
    end if
end sub

sub home_onPinClosed()
    p = m.homePin
    m.homePin = invalid
    if p <> invalid and p.ok then home_later(p.card, p.action, p.zap, false)
end sub

' The actions: play, resume, start (playback), details, series (detail screens), openLive (Live
' TV on the channel), fav, mylist (toggles), removeResume, watched, removeHistory (list edits).
sub home_run(card as object, action as string, zap as object)
    kind = card.kind
    item = card.item
    if action = "play" or action = "resume" or action = "start" then
        if kind = "series" then
            home_run(card, "details", zap)
        else if kind = "episode" and item = invalid then
            home_run(card, "series", zap)
        else if item = invalid then
            nav_toast(home_t("toast.gone"), "error")
        else
            nav_play(home_playRequest(card, action, zap))
        end if
    else if action = "details" then
        if kind = "movie" then
            nav_push("MovieDetailScreen", { sourceId: card.sourceId, item: item })
        else if kind = "series" then
            nav_push("SeriesDetailScreen", { sourceId: card.sourceId, item: item })
        else if kind = "episode" then
            home_run(card, "series", zap)
        else
            home_run(card, "play", zap)
        end if
    else if action = "series" then
        if type(card.series) = "roAssociativeArray" then
            nav_push("SeriesDetailScreen", { sourceId: card.sourceId, item: card.series })
        else
            nav_toast(home_t("toast.gone"), "error")
        end if
    else if action = "openLive" then
        nav_go("live", { sourceId: card.sourceId, groupId: u_text(u_aa(item).groupId), channelRef: card.key })
    else if action = "fav" then
        if st_toggleFavorite(card.key, card.title) then
            nav_toast(home_t("toast.addedFav"), "success")
        else
            nav_toast(home_t("toast.removedFav"), "info")
        end if
    else if action = "mylist" then
        if st_toggleMyList(card.key, card.title) then
            nav_toast(home_t("toast.addedMyList"), "success")
        else
            nav_toast(home_t("toast.removedMyList"), "info")
        end if
    else if action = "removeResume" then
        st_clearPosition(card.key)
        nav_toast(home_t("toast.removed"), "info")
    else if action = "watched" then
        st_setWatched(card.key, true)
        st_clearPosition(card.key)
        nav_toast(home_t("toast.watched"), "success")
    else if action = "removeHistory" then
        st_listRemove("history", card.key)
        nav_toast(home_t("toast.removed"), "info")
    end if
end sub

' The options menu for a card: home_menuItems plus the screen's `extras` ([{ id, label }]).
' The choice goes to home_screenOption first, then runs as an action once the menu is gone.
sub home_showMenu(card as object, zap as object, extras as object)
    items = home_menuItems(card)
    for each e in u_arr(extras)
        items.Push(e)
    end for
    menu = CreateObject("roSGNode", "ContextMenu")
    menu.title = card.title
    menu.items = items
    m.homeMenu = { card: card, zap: zap }
    menu.observeField("chosen", "home_onMenuChosen")
    nav_showDialog(menu)
end sub

sub home_onMenuChosen(event as object)
    id = u_str(event.getData())
    ctx = m.homeMenu
    m.homeMenu = invalid
    if id = "" or ctx = invalid then return
    if home_screenOption(id, ctx.card) then return
    home_later(ctx.card, id, ctx.zap)
end sub

' The hint label for OK on a card.
function home_okLabel(card as object) as string
    action = home_defaultAction(card)
    if action = "play" then return home_t("action.watch")
    if action = "resume" then return home_t("action.resume")
    if action = "series" then return home_t("action.series")
    if card.kind = "series" then return home_t("action.episodes")
    return home_t("action.details")
end function

' What Play on a card does: playback for channels, movies and episodes, the series page for a
' series.
function home_playAction(card as object) as string
    if card.kind = "series" then return "details"
    if card.kind = "episode" then return "resume"
    return "play"
end function

' Sets the screen's key hint footer, only when it changed (MainScene redraws it on every set).
sub home_setHints(hints as object)
    text = FormatJson(hints)
    if text = m.homeHints then return
    m.homeHints = text
    m.top.hints = hints
end sub

' The card a rail has focused, or invalid.
function home_railCard(rail as dynamic) as dynamic
    if rail = invalid then return invalid
    items = u_arr(rail.items)
    i = rail.focusIndex
    if i < 0 or i >= items.Count() then return invalid
    return items[i]
end function
