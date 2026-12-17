' Nav.brs (prefix nav_): the screen interface helpers screens call, plus the pure navigation rules
' MainScene follows. See design.md, "Screen interface". Needs Util.brs and Strings.brs.
'
' From a screen's own script (m.top is the screen):
'   nav_push("MovieDetailScreen", { sourceId, item })  open a pushed screen over this one
'   nav_replace("SourcesScreen", {})                    swap this screen for another
'   nav_go("live", { ... })                             switch to a top-level screen (rail id)
'   nav_close({ saved: true })                          pop this pushed screen with a result
' From any component in the scene:
'   nav_play(request)        full-screen playback (PlayerView.play, design.md Playback)
'   nav_showDialog(node)     show a dialog (ContextMenu, ConfirmDialog, KeyboardDialog, PinDialog)
'   nav_toast(text, kind)    a toast: kind "info" | "success" | "error"
'   nav_hint("OK", "Play")   one entry of a screen's `hints` footer

' ---- the rail ----------------------------------------------------------------------------------

' The top-level screens, in rail order: [{ id, label, icon, screen, params }].
function nav_railItems() as object
    return [
        { id: "home", label: str_t("nav.home"), icon: "home", screen: "HomeScreen", params: {} },
        { id: "live", label: str_t("nav.live"), icon: "live", screen: "LiveScreen", params: {} },
        { id: "guide", label: str_t("nav.guide"), icon: "guide", screen: "GuideScreen", params: {} },
        { id: "movies", label: str_t("nav.movies"), icon: "movies", screen: "VodBrowseScreen", params: { kind: "movie" } },
        { id: "series", label: str_t("nav.series"), icon: "series", screen: "VodBrowseScreen", params: { kind: "series" } },
        { id: "search", label: str_t("nav.search"), icon: "search", screen: "SearchScreen", params: {} },
        { id: "library", label: str_t("nav.library"), icon: "library", screen: "LibraryScreen", params: {} },
        { id: "sources", label: str_t("nav.sources"), icon: "sources", screen: "SourcesScreen", params: {} },
        { id: "settings", label: str_t("nav.settings"), icon: "settings", screen: "SettingsScreen", params: {} }
    ]
end function

function nav_railItem(id as string) as dynamic
    for each item in nav_railItems()
        if item.id = id then return item
    end for
    return invalid
end function

' The rail id to start on for the startScreen setting; "home" when it names no rail item.
function nav_startId(setting as dynamic) as string
    id = u_str(setting)
    if id = "" or nav_railItem(id) = invalid then return "home"
    return id
end function

' Home quick destinations in remote order, shared by navigation and focus restoration.
function nav_homeQuickIds() as object
    return ["live", "guide", "movies", "series", "search", "library"]
end function

function nav_homeQuickIndex(id as string) as integer
    ids = nav_homeQuickIds()
    for i = 0 to ids.Count() - 1
        if ids[i] = id then return i
    end for
    return -1
end function

' What an unhandled Back does: "pop" on a pushed screen (depth > 1), "home" on a top-level screen
' other than Home, "exit" (ask first) on Home. A root that isn't a rail screen (WelcomeScreen)
' asks to exit too.
function nav_backAction(depth as integer, rootId as string) as string
    if depth > 1 then return "pop"
    if rootId <> "home" and nav_railItem(rootId) <> invalid then return "home"
    return "exit"
end function

' ---- stack (pure) ------------------------------------------------------------------------------

' Stack entries are { name, node, params, focused (node or invalid) }, root first.
function nav_stackTop(stack as object) as dynamic
    if stack.Count() = 0 then return invalid
    return stack[stack.Count() - 1]
end function

' The entry below the top, which a pop returns to, or invalid.
function nav_stackBelow(stack as object) as dynamic
    if stack.Count() < 2 then return invalid
    return stack[stack.Count() - 2]
end function

' ---- from a screen -----------------------------------------------------------------------------

sub nav_push(name as string, params = invalid as dynamic)
    m.top.pushScreen = { name: name, params: u_aa(params) }
end sub

sub nav_replace(name as string, params = invalid as dynamic)
    m.top.replaceScreen = { name: name, params: u_aa(params) }
end sub

sub nav_go(railId as string, params = invalid as dynamic)
    m.top.navigate = { id: railId, params: u_aa(params) }
end sub

sub nav_close(result = invalid as dynamic)
    if type(result) = "roAssociativeArray" then m.top.result = result
    m.top.close = true
end sub

sub nav_play(request as object)
    scene = m.top.getScene()
    if scene <> invalid then scene.callFunc("play", request)
end sub

' Prebuffers a VOD request the user is likely to play (details pages), or drops it.
sub nav_preload(request as object)
    scene = m.top.getScene()
    if scene <> invalid then scene.callFunc("preload", request)
end sub

sub nav_cancelPreload()
    scene = m.top.getScene()
    if scene <> invalid then scene.callFunc("cancelPreload")
end sub

sub nav_showDialog(node as object)
    scene = m.top.getScene()
    if scene <> invalid then scene.callFunc("showDialog", node)
end sub

sub nav_toast(text as string, kind = "info" as string)
    if m.global <> invalid then m.global.toast = { text: text, kind: kind }
end sub

function nav_hint(key as string, label as string) as object
    return { key: key, label: label }
end function

' ---- focus -------------------------------------------------------------------------------------

' The deepest node under `root` that has focus, or invalid when focus is elsewhere.
function nav_findFocused(root as dynamic) as dynamic
    if root = invalid then return invalid
    if root.hasFocus() then return root
    if not root.isInFocusChain() then return invalid
    for i = 0 to root.getChildCount() - 1
        found = nav_findFocused(root.getChild(i))
        if found <> invalid then return found
    end for
    return invalid
end function
