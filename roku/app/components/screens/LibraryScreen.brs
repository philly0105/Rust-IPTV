' LibraryScreen (owner: home): see LibraryScreen.xml.
'
' Focus areas: the tab row (Left/Right move and switch tabs, Left on the first tab opens the nav
' rail) and the rails under it (Up from the first rail and Back return to the tabs). HomeTask
' resolves all four lists at once, so switching tabs is instant; Store writes while the screen
' is on top reload it in place.

sub init()
    m.railGroup = m.top.findNode("rails")
    m.pageAnim = m.top.findNode("pageAnim")
    m.pageInterp = m.top.findNode("pageInterp")
    m.header = m.top.findNode("header")
    m.title = m.top.findNode("title")
    m.tabs = m.top.findNode("tabs")
    m.underline = m.top.findNode("underline")
    m.loading = m.top.findNode("loading")
    m.empty = m.top.findNode("empty")
    m.reloadTimer = m.top.findNode("reloadTimer")
    m.clearTimer = m.top.findNode("clearTimer")
    c = th_colors()
    lay = th_layout()
    m.header.color = c.bg
    th_font(m.title, "headline", true)
    m.title.color = c.fg
    m.title.text = home_t("library.title")
    m.underline.color = c.accent

    m.tabsY = 128
    m.tabs.translation = [lay.contentX, m.tabsY]
    m.tabList = home_libraryTabs()
    for each tabDef in m.tabList
        b = CreateObject("roSGNode", "ActionButton")
        b.id = tabDef.id
        b.text = tabDef.label
        b.minWidth = 0
        b.height = 60
        b.observeField("selected", "home_onTabSelected")
        m.tabs.appendChild(b)
    end for

    m.rails = []
    for i = 0 to 2
        rail = CreateObject("roSGNode", "HomeRail")
        rail.viewWidth = lay.contentRight - lay.contentX
        rail.clipWidth = 1920 - lay.contentX
        rail.visible = false
        rail.observeField("selected", "home_onRailSelected")
        rail.observeField("played", "home_onRailPlayed")
        rail.observeField("focusIndex", "home_updateHints")
        m.railGroup.appendChild(rail)
        m.rails.Push(rail)
    end for

    m.tab = "favorites"
    m.data = invalid
    m.task = invalid
    m.shown = false
    m.row = 0
    home_initCommon()
    m.empty.observeField("action", "home_onEmptyAction")
    m.reloadTimer.observeField("fire", "home_reload")
    m.clearTimer.observeField("fire", "home_askClear")
    m.top.observeField("focusedChild", "home_onFocus")
    m.loading.text = home_t("library.loading")
    m.loading.active = true
end sub

sub onShow(params as object)
    if not m.shown then
        m.global.observeFieldScoped("storeChanged", "home_onDataChanged")
        m.global.observeFieldScoped("sourcesChanged", "home_onDataChanged")
    end if
    m.shown = true
    if params.returning <> true then
        tabId = u_str(params.tab)
        if tabId = "continue" then tabId = "resume"
        if home_tabIndex(tabId) >= 0 then m.tab = tabId
        home_paintTabs()
        home_tabButton(m.tab).setFocus(true)
    end if
    home_reload()
end sub

sub onHide()
    if m.shown then
        m.global.unobserveFieldScoped("storeChanged")
        m.global.unobserveFieldScoped("sourcesChanged")
    end if
    if m.task <> invalid then m.task.unobserveField("result")
    m.task = invalid
    m.shown = false
    m.reloadTimer.control = "stop"
end sub

' ---- data ----------------------------------------------------------------------------------------

sub home_onDataChanged()
    if not m.shown then return
    m.reloadTimer.control = "stop"
    m.reloadTimer.control = "start"
end sub

sub home_reload()
    m.reloadTimer.control = "stop"
    if m.task <> invalid then m.task.unobserveField("result")
    task = CreateObject("roSGNode", "HomeTask")
    task.request = { lists: home_requestLists(["favorites", "mylist", "resume", "history"]), sourceIds: [], recentLimit: 0 }
    task.observeField("result", "home_onLoaded")
    m.task = task
    task.control = "RUN"
end sub

sub home_onLoaded(event as object)
    task = event.getRoSGNode()
    if m.task = invalid or not task.isSameNode(m.task) then return
    m.task.unobserveField("result")
    m.task = invalid
    m.data = u_aa(event.getData())
    home_render(false)
end sub

' Shows the current tab's rails (or its empty state). `fresh` = the tab just changed: rails start
' at their first card.
sub home_render(fresh as boolean)
    if m.data = invalid then return
    m.loading.active = false
    m.loading.visible = false
    inRails = home_railRow() >= 0
    sections = home_librarySections(m.tab, m.data)
    y = 256
    for i = 0 to m.rails.Count() - 1
        rail = m.rails[i]
        if i < sections.Count() then
            s = sections[i]
            if rail.cardType <> s.cardType then rail.cardType = s.cardType
            rail.title = s.title
            rail.id = s.id
            rail.items = s.cards
            if fresh then rail.jumpTo = 0
            rail.visible = true
            rail.translation = [th_layout().contentX, y]
            y = y + rail.railHeight + 36
        else
            rail.visible = false
            rail.items = []
        end if
    end for
    if fresh then m.railGroup.translation = [0, 0]
    if sections.Count() = 0 then
        home_showEmpty()
    else
        m.empty.visible = false
    end if
    if inRails then
        visible = home_visibleRails()
        if visible.Count() > 0 then
            home_focusRail(u_clamp(m.row, 0, visible.Count() - 1))
        else
            home_tabButton(m.tab).setFocus(true)
        end if
    end if
    home_updateHints()
end sub

sub home_showEmpty()
    keys = { favorites: "Favorites", mylist: "Mylist", resume: "Resume", recent: "Recent" }
    suffix = keys[m.tab]
    m.empty.icon = "library"
    if m.tab = "recent" then m.empty.icon = "live"
    m.empty.title = home_t("library.empty" + suffix)
    m.empty.message = home_t("library.empty" + suffix + "Body")
    if m.tab = "recent" then
        m.empty.actionLabel = home_t("home.browseLive")
    else
        m.empty.actionLabel = ""
    end if
    m.empty.visible = true
end sub

sub home_onEmptyAction()
    nav_go("live")
end sub

' ---- tabs ----------------------------------------------------------------------------------------

function home_tabIndex(tabId as string) as integer
    for i = 0 to m.tabList.Count() - 1
        if m.tabList[i].id = tabId then return i
    end for
    return -1
end function

function home_tabButton(tabId as string) as object
    i = home_tabIndex(tabId)
    if i < 0 then i = 0
    return m.tabs.getChild(i)
end function

function home_tabLabel(tabId as string) as string
    i = home_tabIndex(tabId)
    if i < 0 then return ""
    return m.tabList[i].label
end function

' The accent bar under the current tab (a shape, not colour alone, marks it while the focus is
' elsewhere).
sub home_paintTabs()
    x = th_layout().contentX
    index = home_tabIndex(m.tab)
    for i = 0 to index - 1
        x = x + u_float(m.tabs.getChild(i).width) + 16
    end for
    b = home_tabButton(m.tab)
    m.underline.width = u_float(b.width) - 32
    m.underline.translation = [x + 16, m.tabsY + u_float(b.height) + 10]
end sub

sub home_switchTab(tabId as string)
    if tabId = m.tab then return
    m.tab = tabId
    m.row = 0
    home_paintTabs()
    home_render(true)
end sub

sub home_onTabSelected(event as object)
    home_switchTab(event.getRoSGNode().id)
    visible = home_visibleRails()
    if visible.Count() > 0 then home_focusRail(0)
end sub

' Index of the focused tab, -1 when focus is elsewhere.
function home_focusedTab() as integer
    for i = 0 to m.tabs.getChildCount() - 1
        if m.tabs.getChild(i).hasFocus() then return i
    end for
    return -1
end function

' ---- rails and focus -----------------------------------------------------------------------------

function home_visibleRails() as object
    out = []
    for each rail in m.rails
        if rail.visible then out.Push(rail)
    end for
    return out
end function

function home_railRow() as integer
    visible = home_visibleRails()
    for i = 0 to visible.Count() - 1
        if visible[i].isInFocusChain() then return i
    end for
    return -1
end function

sub home_focusRail(i as integer)
    visible = home_visibleRails()
    if visible.Count() = 0 then return
    i = u_clamp(i, 0, visible.Count() - 1)
    m.row = i
    rail = visible[i]
    rail.setFocus(true)
    target = home_pageY(rail.translation[1], rail.railHeight, 256, 990)
    m.pageAnim.control = "stop"
    m.pageInterp.keyValue = [m.railGroup.translation, [0, target]]
    m.pageAnim.control = "start"
    home_updateHints()
end sub

sub home_onFocus()
    if m.top.hasFocus() then home_tabButton(m.tab).setFocus(true)
    home_updateHints()
end sub

function onKeyEvent(key as string, press as boolean) as boolean
    if not press then return false
    tabAt = home_focusedTab()
    if tabAt >= 0 then
        if key = "right" then
            if tabAt < m.tabList.Count() - 1 then
                m.tabs.getChild(tabAt + 1).setFocus(true)
                home_switchTab(m.tabList[tabAt + 1].id)
            end if
            return true
        else if key = "left" then
            if tabAt > 0 then
                m.tabs.getChild(tabAt - 1).setFocus(true)
                home_switchTab(m.tabList[tabAt - 1].id)
                return true
            end if
            return false
        else if key = "down" then
            if home_visibleRails().Count() > 0 then
                home_focusRail(0)
            else if m.empty.visible and m.empty.actionLabel <> "" then
                m.empty.setFocus(true)
            end if
            return true
        else if key = "options" then
            home_showClearMenu()
            return true
        end if
        return false
    end if
    if m.empty.isInFocusChain() then
        if key = "up" or key = "back" then
            home_tabButton(m.tab).setFocus(true)
            return true
        end if
        return false
    end if
    row = home_railRow()
    if row < 0 then return false
    if key = "up" then
        if row > 0 then
            home_focusRail(row - 1)
        else
            home_tabButton(m.tab).setFocus(true)
        end if
        return true
    else if key = "down" then
        home_focusRail(row + 1)
        return true
    else if key = "back" then
        home_tabButton(m.tab).setFocus(true)
        return true
    else if key = "options" then
        rail = home_visibleRails()[row]
        card = home_railCard(rail)
        if card <> invalid then home_showMenu(card, u_arr(rail.items), [home_clearItem()])
        return true
    end if
    return false
end function

sub home_onRailSelected(event as object)
    rail = event.getRoSGNode()
    items = u_arr(rail.items)
    i = event.getData()
    if i < 0 or i >= items.Count() then return
    home_act(items[i], home_defaultAction(items[i]), items)
end sub

sub home_onRailPlayed(event as object)
    rail = event.getRoSGNode()
    items = u_arr(rail.items)
    i = event.getData()
    if i < 0 or i >= items.Count() then return
    home_act(items[i], home_playAction(items[i]), items)
end sub

' ---- clearing a list -----------------------------------------------------------------------------

function home_clearItem() as object
    return { id: "clear", label: home_f("library.clear", { list: home_tabLabel(m.tab) }) }
end function

function home_tabSection(tabId as string) as string
    if tabId = "favorites" then return "favorites"
    if tabId = "mylist" then return "mylist"
    if tabId = "resume" then return "positions"
    if tabId = "recent" then return "history"
    return ""
end function

' * on the tabs: Clear, when the list has anything in it.
sub home_showClearMenu()
    if home_visibleRails().Count() = 0 then return
    menu = CreateObject("roSGNode", "ContextMenu")
    menu.title = home_tabLabel(m.tab)
    menu.items = [home_clearItem()]
    menu.observeField("chosen", "home_onClearMenu")
    nav_showDialog(menu)
end sub

sub home_onClearMenu(event as object)
    if u_str(event.getData()) = "clear" then home_screenOption("clear", {})
end sub

function home_screenOption(id as string, card as object) as boolean
    if id <> "clear" then return false
    m.clearTab = m.tab
    m.clearTimer.control = "stop"
    m.clearTimer.control = "start"
    return true
end function

' Asks before clearing (after the menu has gone, so the two dialogs don't overlap).
sub home_askClear()
    label = home_tabLabel(m.clearTab)
    dlg = CreateObject("roSGNode", "ConfirmDialog")
    dlg.title = home_f("library.clearTitle", { list: label })
    dlg.message = home_f("library.clearBody", { list: label })
    dlg.confirmLabel = home_t("library.clearConfirm")
    dlg.cancelLabel = str_t("common.cancel")
    dlg.danger = true
    dlg.observeField("confirmed", "home_onClearConfirmed")
    nav_showDialog(dlg)
end sub

sub home_onClearConfirmed(event as object)
    if event.getData() <> true then return
    section = home_tabSection(m.clearTab)
    if section = "" then return
    st_listClear(section)
    nav_toast(home_t("toast.cleared"), "success")
end sub

sub home_updateHints()
    hints = []
    if home_focusedTab() >= 0 then
        hints.Push(nav_hint(str_t("hint.left") + "/" + str_t("hint.right"), home_t("hint.tabs")))
        if home_visibleRails().Count() > 0 then hints.Push(nav_hint(str_t("hint.options"), home_t("hint.optionsLabel")))
        hints.Push(nav_hint(str_t("hint.back"), str_t("nav.home")))
    else
        row = home_railRow()
        if row >= 0 then
            card = home_railCard(home_visibleRails()[row])
            if card <> invalid then hints.Push(nav_hint(str_t("hint.ok"), home_okLabel(card)))
            hints.Push(nav_hint(str_t("hint.options"), home_t("hint.optionsLabel")))
            hints.Push(nav_hint(str_t("hint.revfwd"), str_t("hint.page")))
        end if
        hints.Push(nav_hint(str_t("hint.back"), home_t("hint.tabs")))
    end if
    home_setHints(hints)
end sub
