' The router (design.md, Screen interface and Remote control model). Prefix ms_.
'
' m.stack holds { name, node, focused } entries, root first. The root is a top-level screen
' (m.rootId is its rail id) or WelcomeScreen (m.rootId "welcome"). Only the top screen's fields
' are acted on.

sub init()
    m.screens = m.top.findNode("screens")
    m.rail = m.top.findNode("rail")
    m.hints = m.top.findNode("hints")
    m.playerLayer = m.top.findNode("playerLayer")
    m.player = m.top.findNode("player")
    m.dialogs = m.top.findNode("dialogs")
    m.toast = m.top.findNode("toast")
    m.syncTimer = m.top.findNode("syncTimer")
    m.stack = []
    m.rootId = ""
    m.playerActive = false
    m.railFocus = invalid
    m.openDialogs = []
    m.syncNames = {}
    m.lay = th_layout()

    ms_initGlobals()
    m.top.backgroundColor = th_colors().bg
    m.top.findNode("bg").color = th_colors().bg

    m.rail.items = nav_railItems()
    m.rail.observeField("chosen", "ms_onRailChosen")
    m.player.observeField("close", "ms_onPlayerClose")
    m.global.observeField("toast", "ms_onToast")
    m.syncTimer.observeField("fire", "ms_syncStale")

    ms_importSources()
    start = st_getSetting("startScreen")
    if st_sources().Count() = 0 then
        ms_setRoot("WelcomeScreen", {}, "welcome")
    else if start = "lastChannel" and st_history().Count() > 0 then
        ' Live TV on Recently watched, playing the newest entry (LiveScreen handles playLast).
        ms_goTop("live", { playLast: true })
    else
        ms_goTop(nav_startId(start), {})
    end if
    m.syncTimer.control = "start"
end sub

' Sources bundled in a private install (pkg:/import/sources.json, git-ignored, never published):
' each one the channel doesn't have yet (same type, address and user) is added. This moves sources
' from a computer to the TV over Wi-Fi with the developer installer. Never prints their values.
' The file is a list of sources, or { sources: [...], relay: { url, key, sourceId | sourceName } }
' to also turn on the VOD relay for one Xtream source (lib/Relay.brs); m.global.relay gets the
' settings, {} without them.
sub ms_importSources()
    m.global.relay = {}
    text = ReadAsciiFile("pkg:/import/sources.json")
    if text = "" then return
    parsed = ParseJson(text)
    list = parsed
    relayRaw = invalid
    if type(parsed) = "roAssociativeArray" then
        list = parsed.sources
        relayRaw = parsed.relay
    end if
    if type(list) = "roArray" then ms_addSources(list)
    ' A user may have renamed the imported account. Bind its original name to the
    ' saved account with the same server and login, just as ms_addSources does.
    sources = st_sources()
    if type(relayRaw) = "roAssociativeArray" and u_text(relayRaw.sourceId) = "" then
        name = LCase(u_text(relayRaw.sourceName).Trim())
        for each raw in u_arr(list)
            if type(raw) = "roAssociativeArray" and raw.type = "xtream" and name <> "" and LCase(u_text(raw.name).Trim()) = name then
                for each saved in sources
                    if ms_sourceKey(saved) = ms_sourceKey(raw) then relayRaw.sourceId = saved.id
                end for
                exit for
            end if
        end for
    end if
    relay = rly_config(relayRaw, sources)
    m.global.relay = relay
    if relay.Count() > 0 then print "MainScene: VOD relay on for one source"
    if relayRaw <> invalid and relay.Count() = 0 then print "MainScene: relay settings ignored (url, key or Xtream source missing)"
end sub

sub ms_addSources(list as object)
    have = {}
    for each s in st_sources()
        have[ms_sourceKey(s)] = true
    end for
    added = 0
    for each raw in list
        if type(raw) = "roAssociativeArray" then
            src = mdl_newSource(u_text(raw.type))
            for each k in ["name", "url", "epgUrl", "server", "username", "password", "portal", "mac", "userAgent"]
                if raw.DoesExist(k) then src[k] = u_text(raw[k])
            end for
            key = ms_sourceKey(src)
            if not have.DoesExist(key) and st_saveSource(src) then
                have[key] = true
                added = added + 1
            end if
        end if
    end for
    if added > 0 then print "MainScene: imported "; added; " source(s)"
end sub

function ms_sourceKey(s as object) as string
    return LCase(u_text(s.type) + "|" + u_text(s.server) + u_text(s.portal) + u_text(s.url) + "|" + u_text(s.username) + u_text(s.mac))
end function

' The m.global fields every component can use (design.md, Screen interface), and the workers.
sub ms_initGlobals()
    g = m.global
    g.addField("catalog", "node", false)
    g.addField("epg", "node", false)
    g.addField("syncProgress", "assocarray", true)
    g.addField("epgProgress", "assocarray", true)
    g.addField("sourcesChanged", "integer", true)
    g.addField("storeChanged", "assocarray", true)
    g.addField("accent", "string", false)
    g.addField("toast", "assocarray", true)
    g.addField("parentalUnlocked", "boolean", true)
    g.addField("relay", "assocarray", false)
    g.accent = u_str(st_getSetting("accent"))

    catalog = CreateObject("roSGNode", "CatalogTask")
    catalog.id = "catalog"
    g.catalog = catalog
    epg = CreateObject("roSGNode", "EpgTask")
    epg.id = "epg"
    g.epg = epg
    for each worker in [catalog, epg]
        worker.observeField("state", "ms_onWorkerState")
        worker.control = "run"
    end for
end sub

' A worker that stopped (it never should) starts again, so requests keep getting answers.
sub ms_onWorkerState(event as object)
    worker = event.getRoSGNode()
    state = event.getData()
    if state = "stop" or state = "done" then
        print "MainScene: worker "; worker.id; " stopped, restarting"
        worker.control = "run"
    end if
end sub

' ---- stack -------------------------------------------------------------------------------------

function ms_top() as dynamic
    return nav_stackTop(m.stack)
end function

function ms_create(name as string) as dynamic
    node = CreateObject("roSGNode", name)
    if node = invalid then
        print "MainScene: no screen named "; name
        nav_toast(str_t("error.unknown"), "error")
        return invalid
    end if
    for each field in ["pushScreen", "replaceScreen", "navigate", "close", "hints"]
        node.observeFieldScoped(field, "ms_onScreenField")
    end for
    node.visible = false
    m.screens.appendChild(node)
    return node
end function

' Removes every screen and starts a new stack with one root.
sub ms_setRoot(name as string, params as object, rootId as string)
    ms_closeRail(false)
    while m.stack.Count() > 0
        ms_destroy(m.stack.Pop())
    end while
    node = ms_create(name)
    if node = invalid then return
    m.rootId = rootId
    m.stack.Push({ name: name, node: node, focused: invalid })
    m.rail.selectedId = rootId
    ms_show(ms_top(), params, false)
end sub

' Opens a top-level screen by rail id.
sub ms_goTop(id as string, params as object)
    item = nav_railItem(id)
    if item = invalid then item = nav_railItem("home")
    m.homeReturnShortcut = ""
    shortcut = u_str(params.homeShortcut)
    if shortcut = item.id and nav_homeQuickIndex(shortcut) >= 0 then m.homeReturnShortcut = shortcut
    ms_setRoot(item.screen, u_merge(item.params, params), item.id)
end sub

sub ms_push(name as string, params as object)
    top = ms_top()
    node = ms_create(name)
    if node = invalid then return
    if top <> invalid then ms_cover(top)
    m.stack.Push({ name: name, node: node, focused: invalid })
    ms_show(ms_top(), params, false)
end sub

sub ms_replace(name as string, params as object)
    if m.stack.Count() <= 1 then
        ' Replacing the root keeps the rail id when the new screen is a top-level one.
        ms_setRoot(name, params, ms_rootIdFor(name))
        return
    end if
    node = ms_create(name)
    if node = invalid then return
    ms_destroy(m.stack.Pop())
    m.stack.Push({ name: name, node: node, focused: invalid })
    ms_show(ms_top(), params, false)
end sub

function ms_rootIdFor(name as string) as string
    if name = "WelcomeScreen" then return "welcome"
    for each item in nav_railItems()
        if item.screen = name then return item.id
    end for
    return LCase(name)
end function

sub ms_pop(result as dynamic)
    if m.stack.Count() <= 1 then return
    ms_destroy(m.stack.Pop())
    below = ms_top()
    params = { returning: true, result: result }
    ms_show(below, params, true)
end sub

' Hides a screen that something else covers, remembering its focus.
sub ms_cover(entry as object)
    entry.focused = ms_focusedIn(entry.node)
    entry.hidden = true
    entry.node.callFunc("onHide")
    entry.node.visible = false
end sub

sub ms_destroy(entry as object)
    if entry.hidden <> true then entry.node.callFunc("onHide")
    for each field in ["pushScreen", "replaceScreen", "navigate", "close", "hints"]
        entry.node.unobserveFieldScoped(field)
    end for
    m.screens.removeChild(entry.node)
end sub

' Shows a stack entry: root focus first (the screen moves it to its default child), then onShow,
' then, when coming back, the remembered focus.
sub ms_show(entry as object, params as object, restore as boolean)
    entry.hidden = false
    entry.node.visible = true
    entry.node.setFocus(true)
    entry.node.callFunc("onShow", params)
    ' onShow may have moved on (WelcomeScreen goes Home when it comes back): this entry is gone.
    top = ms_top()
    if top = invalid or not top.node.isSameNode(entry.node) then return
    if restore then ms_restoreFocus(entry)
    ms_layout()
end sub

sub ms_restoreFocus(entry as object)
    f = entry.focused
    entry.focused = invalid
    if f <> invalid and ms_isUnder(f, entry.node) then
        f.setFocus(true)
    else if not entry.node.isInFocusChain() then
        entry.node.setFocus(true)
    end if
end sub

' The focused node under `root`; while a dialog has focus (a menu choice that pushes a screen or
' starts the player), the node that dialog will give focus back to, when it is under `root`.
function ms_focusedIn(root as object) as dynamic
    f = nav_findFocused(root)
    if f <> invalid then return f
    for i = m.openDialogs.Count() - 1 to 0 step -1
        d = m.openDialogs[i]
        if d.focus <> invalid and ms_isUnder(d.focus, root) then return d.focus
    end for
    return invalid
end function

function ms_isUnder(node as object, root as object) as boolean
    n = node
    while n <> invalid
        if n.isSameNode(root) then return true
        n = n.getParent()
    end while
    return false
end function

' Rail and footer follow the top screen: the rail shows on top-level screens only.
sub ms_layout()
    top = ms_top()
    railShown = ms_railAllowed() and not m.playerActive
    m.rail.visible = railShown
    m.hints.visible = not m.playerActive
    if railShown then
        m.hints.translation = [m.lay.contentX, 1022]
    else
        m.hints.translation = [m.lay.safeX, 1022]
    end if
    if m.rail.isInFocusChain() then
        m.hints.hints = [nav_hint(str_t("hint.ok"), str_t("hint.open")), nav_hint(str_t("hint.right"), str_t("hint.close"))]
    else if top <> invalid then
        m.hints.hints = u_arr(top.node.hints)
    end if
end sub

function ms_railAllowed() as boolean
    return m.stack.Count() = 1 and nav_railItem(m.rootId) <> invalid
end function

' A field set on a screen: act on it only when the screen is on top.
sub ms_onScreenField(event as object)
    node = event.getRoSGNode()
    top = ms_top()
    if top = invalid or not top.node.isSameNode(node) then return
    field = event.getField()
    v = event.getData()
    if field = "hints" then
        ms_layout()
    else if field = "pushScreen" then
        if type(v) = "roAssociativeArray" then ms_push(u_str(v.name), u_aa(v.params))
    else if field = "replaceScreen" then
        if type(v) = "roAssociativeArray" then ms_replace(u_str(v.name), u_aa(v.params))
    else if field = "navigate" then
        if type(v) = "roAssociativeArray" then ms_navigate(v)
    else if field = "close" then
        if v = true then ms_pop(node.result)
    end if
end sub

' navigate { id, params }: a rail id, or { name, params } for another root (WelcomeScreen).
sub ms_navigate(v as object)
    id = u_str(v.id)
    if nav_railItem(id) <> invalid then
        ms_goTop(id, u_aa(v.params))
    else if u_str(v.name) <> "" then
        ms_setRoot(v.name, u_aa(v.params), ms_rootIdFor(v.name))
    end if
end sub

' ---- rail --------------------------------------------------------------------------------------

sub ms_openRail()
    top = ms_top()
    if top = invalid then return
    m.railFocus = nav_findFocused(top.node)
    m.rail.setFocus(true)
    ms_layout()
end sub

sub ms_closeRail(restore as boolean)
    if not m.rail.isInFocusChain() then return
    top = ms_top()
    if restore and top <> invalid then
        top.focused = m.railFocus
        ms_restoreFocus(top)
    end if
    m.railFocus = invalid
    ms_layout()
end sub

sub ms_onRailChosen()
    id = m.rail.chosen
    if id = m.rootId and m.stack.Count() = 1 then
        ms_closeRail(true)
    else
        ms_goTop(id, {})
    end if
end sub

' ---- keys --------------------------------------------------------------------------------------

function onKeyEvent(key as string, press as boolean) as boolean
    if not press then return false
    if m.playerActive then return true
    if m.dialogs.getChildCount() > 0 then return true
    if m.rail.isInFocusChain() then
        if key = "right" or key = "back" then ms_closeRail(true)
        return true
    end if
    if key = "left" then
        if ms_railAllowed() then ms_openRail()
        return true
    end if
    if key = "back" then
        action = nav_backAction(m.stack.Count(), m.rootId)
        if action = "pop" then
            ms_pop(invalid)
        else if action = "home" then
            ms_goTop("home", { focusShortcut: u_str(m.homeReturnShortcut) })
        else
            ms_confirmExit()
        end if
        return true
    end if
    return false
end function

sub ms_confirmExit()
    dlg = CreateObject("roSGNode", "ConfirmDialog")
    dlg.title = str_t("common.exitTitle")
    dlg.confirmLabel = str_t("common.exit")
    dlg.cancelLabel = str_t("common.stay")
    dlg.danger = true
    dlg.observeField("confirmed", "ms_onExitConfirmed")
    showDialog(dlg)
end sub

sub ms_onExitConfirmed(event as object)
    if event.getData() = true then m.top.exitChannel = true
end sub

' ---- dialogs -----------------------------------------------------------------------------------
'
' Each open dialog remembers where focus goes back to. A dialog opened from inside another (a
' menu choice that asks for the PIN or opens a submenu) inherits the outer one's place. When a
' dialog closes, focus goes back only when no other dialog is open, nothing on screen took focus
' meanwhile, and the remembered node is still on screen (under the top screen, or under the
' player while it plays). So a choice that pushed a screen, started the player or moved focus
' keeps the focus it gave, and screens can act on a menu choice straight away.

sub showDialog(node as object)
    if node = invalid then return
    focus = nav_findFocused(m.top)
    for each d in m.openDialogs
        if focus <> invalid and ms_isUnder(focus, d.node) then focus = d.focus
    end for
    m.openDialogs.Push({ node: node, focus: focus })
    if node.isSubtype("StandardDialog") then
        node.observeFieldScoped("wasClosed", "ms_onStandardDialogClosed")
        m.top.dialog = node
    else
        node.observeFieldScoped("close", "ms_onDialogClose")
        m.dialogs.appendChild(node)
        node.setFocus(true)
    end if
end sub

sub ms_onDialogClose(event as object)
    if event.getData() <> true then return
    node = event.getRoSGNode()
    node.unobserveFieldScoped("close")
    m.dialogs.removeChild(node)
    ms_dialogClosed(node)
end sub

sub ms_onStandardDialogClosed(event as object)
    node = event.getRoSGNode()
    node.unobserveFieldScoped("wasClosed")
    ms_dialogClosed(node)
end sub

sub ms_dialogClosed(node as object)
    f = invalid
    kept = []
    for each d in m.openDialogs
        if d.node.isSameNode(node) then
            f = d.focus
        else
            kept.Push(d)
        end if
    end for
    m.openDialogs = kept
    if kept.Count() > 0 then
        ' Another dialog (opened by this one's choice) is up: it keeps focus.
        last = kept[kept.Count() - 1].node
        if not last.isSubtype("StandardDialog") and not last.isInFocusChain() then last.setFocus(true)
        return
    end if
    ms_restoreDialogFocus(f)
end sub

sub ms_restoreDialogFocus(f as dynamic)
    if m.playerActive then
        root = m.player
    else
        top = ms_top()
        if top = invalid then return
        root = top.node
    end if
    ' Focus already on the screen or the player: whoever put it there meant it.
    if root.isInFocusChain() then return
    if f <> invalid and ms_isUnder(f, root) then
        f.setFocus(true)
    else
        root.setFocus(true)
    end if
end sub

' Closes every open dialog without a choice: the player failed, moved on or closed under its menu,
' and a menu left without focus would stay drawn while onKeyEvent swallows every key. The caller
' places focus afterwards.
sub closeDialogs()
    openList = m.openDialogs
    m.openDialogs = []
    for i = openList.Count() - 1 to 0 step -1
        node = openList[i].node
        if node.isSubtype("StandardDialog") then
            node.unobserveFieldScoped("wasClosed")
            node.close = true
        else
            node.unobserveFieldScoped("close")
            m.dialogs.removeChild(node)
        end if
    end for
end sub

sub ms_onToast()
    m.toast.message = m.global.toast
end sub

' ---- player ------------------------------------------------------------------------------------

sub play(request as object)
    if not m.playerActive then
        ms_closeRail(false)
        top = ms_top()
        if top <> invalid then ms_cover(top)
        m.playerActive = true
        m.screens.visible = false
        m.playerLayer.visible = true
        ms_layout()
    end if
    m.player.setFocus(true)
    m.player.callFunc("play", request)
end sub

' A details page's likely next title: the player prebuffers it while it is closed.
sub preload(request as object)
    if not m.playerActive then m.player.callFunc("preload", request)
end sub

sub cancelPreload()
    if not m.playerActive then m.player.callFunc("cancelPreload")
end sub

sub ms_onPlayerClose()
    if not m.playerActive then return
    closeDialogs()
    m.player.callFunc("stopPlayback")
    m.playerActive = false
    m.playerLayer.visible = false
    m.screens.visible = true
    top = ms_top()
    result = u_aa(m.player.result)
    if top <> invalid then ms_show(top, { returning: true, from: "player", result: result }, true)
    ms_layout()
    ' "Find other versions" from the player: Search with the title.
    if u_str(result.search) <> "" then ms_goTop("search", { query: u_str(result.search) })
end sub

' ---- background sync ---------------------------------------------------------------------------

' Refreshes every source whose catalog is older than mdl_syncMaxAge(), one toast for the lot.
sub ms_syncStale()
    now = u_nowSec()
    stale = []
    for each s in st_sources()
        if mdl_isStale(s, now, mdl_syncMaxAge()) then stale.Push(s)
    end for
    if stale.Count() = 0 then return
    if stale.Count() = 1 then
        nav_toast(str_f("sync.updating", { name: stale[0].name }), "info")
    else
        nav_toast(str_f("sync.updatingMany", { count: stale.Count() }), "info")
    end if
    for each s in stale
        reqId = cat_send("sync", { sourceId: s.id, force: false }, m.top, "onSyncDone")
        m.syncNames[reqId] = s.name
    end for
end sub

sub onSyncDone(res as object)
    name = m.syncNames.Lookup(res.reqId)
    m.syncNames.Delete(res.reqId)
    if not u_isString(name) then name = ""
    if res.ok then
        nav_toast(str_f("sync.done", { name: name }), "success")
    else
        nav_toast(str_f("sync.failed", { name: name }) + " " + str_errorOf(res.error), "error")
    end if
end sub
