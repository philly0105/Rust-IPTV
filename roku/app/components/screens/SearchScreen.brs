' SearchScreen (owner: home): see SearchScreen.xml.
'
' Focus areas: the keyboard, the recent searches list under it, and the result rails on the
' right. Right from the keyboard's (or list's) right edge goes to the results; Left from a rail's
' first card, or Back, comes back to the keyboard. Left from the keyboard's left edge opens the
' nav rail. Up/Down move between result rails; Down from the keyboard's bottom row reaches the
' recent searches.

sub init()
    m.title = m.top.findNode("title")
    m.kb = m.top.findNode("kb")
    m.recentLabel = m.top.findNode("recentLabel")
    m.recent = m.top.findNode("recent")
    m.results = m.top.findNode("results")
    m.page = m.top.findNode("page")
    m.spin = m.top.findNode("spin")
    m.status = m.top.findNode("status")
    m.empty = m.top.findNode("empty")
    m.debounce = m.top.findNode("debounce")
    m.searchTimer = m.top.findNode("searchTimer")
    m.retry = m.top.findNode("retry")
    m.pageAnim = m.top.findNode("pageAnim")
    m.pageInterp = m.top.findNode("pageInterp")
    lay = th_layout()
    c = th_colors()

    th_font(m.title, "headline", true)
    m.title.color = c.fg
    m.title.text = home_t("search.title")
    editBox = m.kb.textEditBox
    if editBox <> invalid then editBox.hintText = home_t("search.keyboardBody")

    ' Everything right of the keyboard follows its real size.
    kbRect = m.kb.boundingRect()
    kbW = kbRect.width
    if kbW < 300 then kbW = 520
    kbBottom = 130 + kbRect.height
    if kbRect.height < 200 then kbBottom = 130 + 480
    th_font(m.recentLabel, "caption", true)
    m.recentLabel.color = c.fgSubtle
    m.recentLabel.text = UCase(home_t("search.recent"))
    m.recentLabel.translation = [lay.contentX, kbBottom + 28]
    m.recent.translation = [lay.contentX, kbBottom + 68]
    m.recent.itemSize = [kbW, 56]
    m.recent.font = "font:MediumSystemFont"
    m.recent.font.size = th_fontSize("body")
    m.recent.focusedFont = "font:MediumBoldSystemFont"
    m.recent.focusedFont.size = th_fontSize("body")
    m.recent.color = c.fgMuted
    m.recent.focusedColor = c.accentFg
    m.recent.focusBitmapBlendColor = c.accent
    rows = Int((lay.hintsY - 20 - (kbBottom + 68)) / 62)
    m.recent.numRows = u_clamp(rows, 1, 6)

    m.resultsX = lay.contentX + kbW + 64
    m.resultsW = lay.contentRight - m.resultsX
    m.results.translation = [m.resultsX, 0]
    m.spin.translation = [0, 66]
    th_font(m.status, "body", false)
    m.status.color = c.fgMuted
    m.status.width = m.resultsW
    m.empty.width = m.resultsW
    m.empty.translation = [0, 300]

    m.rails = []
    for each def in home_searchRails([])
        rail = CreateObject("roSGNode", "HomeRail")
        rail.id = def.id
        rail.cardType = def.cardType
        rail.title = def.title
        rail.viewWidth = m.resultsW
        rail.clipWidth = 1920 - m.resultsX
        rail.visible = false
        rail.observeField("selected", "home_onRailSelected")
        rail.observeField("played", "home_onRailPlayed")
        rail.observeField("focusIndex", "home_updateHints")
        m.page.appendChild(rail)
        m.rails.Push(rail)
    end for

    m.query = ""
    m.shownQuery = ""
    m.searchReq = ""
    m.state = "prompt"
    m.building = false
    m.row = 0
    home_initCommon()
    m.kb.observeField("text", "home_onText")
    m.debounce.observeField("fire", "home_runSearch")
    m.searchTimer.observeField("fire", "home_searchTimeout")
    m.retry.observeField("fire", "home_retrySearch")
    m.recent.observeField("itemSelected", "home_onRecentSelected")
    m.top.observeField("focusedChild", "home_onFocus")
    home_loadRecent()
    home_showState("prompt")
end sub

sub onShow(params as object)
    m.hidden = false
    if m.global <> invalid then
        m.global.catalog.observeFieldScoped("seriesRevision", "home_onSeriesIndexed")
        if m.revision <> m.global.catalog.seriesRevision then m.shownQuery = ""
    end if
    if params.returning = true then
        home_loadRecent()
        home_runSearch()
        return
    end if
    q = u_str(params.query)
    if q <> "" then m.kb.text = q
    m.kb.setFocus(true)
end sub

sub onHide()
    m.hidden = true
    if m.global <> invalid then m.global.catalog.unobserveFieldScoped("seriesRevision")
    home_cancelSearch()
    m.spin.active = false
end sub

' ---- typing and searching ------------------------------------------------------------------------

sub home_cancelSearch()
    m.debounce.control = "stop"
    m.searchTimer.control = "stop"
    m.retry.control = "stop"
    if m.searchReq <> "" then cat_cancel(m.searchReq)
    m.searchReq = ""
end sub

sub home_onText()
    m.query = m.kb.text
    m.retries = 0
    home_cancelSearch()
    if Len(m.query.Trim()) < 2 then
        m.shownQuery = ""
        home_setResults([])
        if m.query.Trim() = "" then
            home_showState("prompt")
        else
            home_showState("short")
        end if
        return
    end if
    m.debounce.control = "start"
end sub

' A query can finish before its series category has downloaded. Retry in place
' until we have series matches, without moving focus while someone browses.
sub home_onSeriesIndexed()
    if m.hidden = true or m.searchReq <> "" or m.shownQuery = "" then return
    if m.shownQuery <> m.query.Trim() or home_resultRow() >= 0 then return
    if m.hasSeries = true then return
    m.shownQuery = ""
    home_runSearch()
end sub

sub home_runSearch()
    q = m.query.Trim()
    if m.hidden = true or Len(q) < 2 or m.searchReq <> "" then return
    if q = m.shownQuery and (m.state = "results" or m.state = "none") then return
    if m.global <> invalid then m.revision = m.global.catalog.seriesRevision
    m.pending = q
    m.searchReq = cat_send("search", { query: q, limit: 30 }, m.top, "onSearchResults")
    m.searchTimer.control = "start"
    home_showState("searching")
end sub

' The relay was still building its index of the relay source: ask again, unless someone is
' browsing the results (as home_onSeriesIndexed).
sub home_retrySearch()
    if m.building <> true or m.hidden = true or m.searchReq <> "" or m.shownQuery = "" or m.shownQuery <> m.query.Trim() then return
    if home_resultRow() >= 0 then
        m.retry.control = "start"
        return
    end if
    m.shownQuery = ""
    home_runSearch()
end sub

' A restarted worker can lose a reply. Let the user retry the same query.
sub home_searchTimeout()
    if m.searchReq = "" then return
    home_cancelSearch()
    m.shownQuery = ""
    home_setResults([])
    home_showState("timeout")
end sub

sub onSearchResults(res as object)
    if m.searchReq = "" or res.reqId <> m.searchReq then return
    m.searchTimer.control = "stop"
    m.searchReq = ""
    if not res.ok then
        m.shownQuery = ""
        m.error = res.error
        home_setResults([])
        home_showState("error")
        return
    end if
    m.shownQuery = m.pending
    m.building = u_bool(res.building) and u_num(m.retries) < 20
    if m.building then
        m.retries = u_num(m.retries) + 1
        m.retry.control = "start"
    end if
    rails = home_searchRails(res.data)
    count = 0
    m.hasSeries = false
    sections = []
    for each r in rails
        n = r.cards.Count()
        count = count + n
        if n > 0 then sections.Push(r.title + " " + n.ToStr())
        if r.kind = "series" and n > 0 then m.hasSeries = true
    end for
    m.breakdown = ""
    if m.hasSeries and sections.Count() > 1 then m.breakdown = sections.Join("   /   ")
    home_setResults(rails)
    m.count = count
    if count = 0 then
        home_showState("none")
    else
        home_showState("results")
    end if
end sub

' Puts result rails on screen (empty ones hidden), keeping focus sensible.
sub home_setResults(rails as object)
    inResults = home_resultRow() >= 0
    y = 130
    for i = 0 to m.rails.Count() - 1
        cards = []
        if i < rails.Count() then cards = rails[i].cards
        rail = m.rails[i]
        rail.items = cards
        rail.visible = cards.Count() > 0
        if rail.visible then
            rail.translation = [0, y]
            y = y + rail.railHeight + 36
        end if
    end for
    m.page.translation = [0, 0]
    if inResults then
        visible = home_resultRails()
        if visible.Count() > 0 then
            home_focusResult(u_clamp(m.row, 0, visible.Count() - 1))
        else
            m.kb.setFocus(true)
        end if
    end if
    home_updateHints()
end sub

' What the right side says: prompt, short (one letter), searching, results, none, error.
sub home_showState(state as string)
    m.state = state
    c = th_colors()
    m.spin.active = state = "searching"
    m.spin.visible = state = "searching"
    if state = "searching" then
        m.status.translation = [48, 66]
    else
        m.status.translation = [0, 66]
    end if
    m.empty.visible = false
    m.status.color = c.fgMuted
    if state = "prompt" then
        m.status.text = ""
        m.empty.icon = "search"
        m.empty.title = home_t("search.prompt")
        m.empty.message = home_t("search.promptBody")
        m.empty.visible = true
    else if state = "short" then
        m.status.text = home_t("search.tooShort")
    else if state = "searching" then
        m.status.text = home_t("search.searching")
    else if state = "results" then
        if m.breakdown <> "" then
            m.status.text = m.breakdown
        else if m.count = 1 then
            m.status.text = home_f("search.oneResult", { query: m.shownQuery })
        else
            m.status.text = home_f("search.results", { count: m.count, query: m.shownQuery })
        end if
    else if state = "none" then
        m.status.text = ""
        m.empty.icon = "search"
        m.empty.title = home_f("search.noResults", { query: m.shownQuery })
        m.empty.message = home_t("search.noResultsBody")
        m.empty.visible = true
    else if state = "error" or state = "timeout" then
        m.status.text = ""
        m.empty.icon = "alert"
        m.empty.title = home_t("search.failed")
        if state = "timeout" then
            m.empty.message = home_t("search.timeout")
        else
            m.empty.message = str_errorOf(m.error)
        end if
        m.empty.visible = true
    end if
    home_updateHints()
end sub

' ---- recent searches -----------------------------------------------------------------------------

sub home_loadRecent()
    m.recentList = home_recentSearches()
    content = CreateObject("roSGNode", "ContentNode")
    for each q in m.recentList
        child = content.createChild("ContentNode")
        child.title = "   " + q
    end for
    hadFocus = m.recent.hasFocus()
    m.recent.content = content
    has = m.recentList.Count() > 0
    m.recent.visible = has
    m.recentLabel.visible = has
    if hadFocus and not has then m.kb.setFocus(true)
end sub

sub home_onRecentSelected()
    i = m.recent.itemSelected
    if i < 0 or i >= m.recentList.Count() then return
    m.kb.text = m.recentList[i]
    m.debounce.control = "stop"
    home_runSearch()
end sub

' Remembers the query when a result is opened.
sub home_rememberQuery()
    if m.shownQuery = "" then return
    home_saveRecentSearch(m.shownQuery)
    home_loadRecent()
end sub

' The relay finds titles in categories this Roku hasn't fetched. Once one is opened, the worker
' fetches its category when idle, so My List and Continue watching can find the title later.
sub home_fetchCategory(card as dynamic)
    if type(card) <> "roAssociativeArray" then return
    kind = u_str(card.kind)
    groupId = u_text(u_aa(card.item).groupId)
    if groupId = "" or (kind <> "live" and kind <> "movie" and kind <> "series") then return
    cat_post("fetchLater", { sourceId: u_text(card.sourceId), kind: kind, groupId: groupId })
end sub

sub home_showRecentMenu()
    i = m.recent.itemFocused
    if i < 0 or i >= m.recentList.Count() then return
    menu = CreateObject("roSGNode", "ContextMenu")
    menu.title = m.recentList[i]
    menu.items = [{ id: "removeRecent", label: home_t("search.removeRecent") }, { id: "clearRecent", label: home_t("search.clearRecent") }]
    menu.context = { query: m.recentList[i] }
    menu.observeField("chosen", "home_onRecentMenu")
    nav_showDialog(menu)
end sub

sub home_onRecentMenu(event as object)
    id = u_str(event.getData())
    query = u_str(u_aa(event.getRoSGNode().context).query)
    if id = "removeRecent" then
        home_removeRecentSearch(query)
    else if id = "clearRecent" then
        st_setSetting("recentSearches", [])
    else
        return
    end if
    home_loadRecent()
end sub

sub home_openVoice()
    dlg = CreateObject("roSGNode", "KeyboardDialog")
    dlg.title = home_t("search.keyboardTitle")
    dlg.message = [home_t("search.keyboardBody")]
    dlg.text = m.kb.text
    dlg.observeField("submitted", "home_onVoiceText")
    nav_showDialog(dlg)
end sub

sub home_onVoiceText(event as object)
    m.kb.text = u_str(event.getData())
    m.debounce.control = "stop"
    home_runSearch()
end sub

' ---- focus and keys ------------------------------------------------------------------------------

function home_resultRails() as object
    out = []
    for each rail in m.rails
        if rail.visible then out.Push(rail)
    end for
    return out
end function

' Index of the focused result rail among the visible ones, -1 when focus is elsewhere.
function home_resultRow() as integer
    rails = home_resultRails()
    for i = 0 to rails.Count() - 1
        if rails[i].isInFocusChain() then return i
    end for
    return -1
end function

sub home_focusResult(i as integer)
    rails = home_resultRails()
    if rails.Count() = 0 then return
    i = u_clamp(i, 0, rails.Count() - 1)
    m.row = i
    rails[i].setFocus(true)
    target = home_pageY(rails[i].translation[1], rails[i].railHeight, 110, 990)
    goal = [0, target]
    m.pageAnim.control = "stop"
    m.pageInterp.keyValue = [m.page.translation, goal]
    m.pageAnim.control = "start"
    home_updateHints()
end sub

sub home_onFocus()
    if m.top.hasFocus() then m.kb.setFocus(true)
    home_updateHints()
end sub

function onKeyEvent(key as string, press as boolean) as boolean
    if not press then return false
    if m.state = "timeout" and key = "play" then
        home_runSearch()
        return true
    end if
    row = home_resultRow()
    if row >= 0 then
        if key = "up" then
            if row > 0 then home_focusResult(row - 1)
            return true
        else if key = "down" then
            home_focusResult(row + 1)
            return true
        else if key = "left" or key = "back" then
            m.kb.setFocus(true)
            return true
        else if key = "options" then
            rail = home_resultRails()[row]
            card = home_railCard(rail)
            if card <> invalid then home_showMenu(card, u_arr(rail.items), [])
            return true
        end if
        return false
    end if
    inKb = m.kb.isInFocusChain()
    inRecent = m.recent.hasFocus()
    if key = "right" and (inKb or inRecent) then
        if home_resultRails().Count() > 0 then home_focusResult(m.row)
        return true
    else if key = "down" and inKb then
        if m.recent.visible then m.recent.setFocus(true)
        return true
    else if key = "up" and inRecent then
        m.kb.setFocus(true)
        return true
    else if key = "options" then
        if inRecent then
            home_showRecentMenu()
        else
            home_openVoice()
        end if
        return true
    else if key = "back" and inRecent then
        m.kb.setFocus(true)
        return true
    end if
    return false
end function

sub home_onRailSelected(event as object)
    rail = event.getRoSGNode()
    items = u_arr(rail.items)
    i = event.getData()
    if i < 0 or i >= items.Count() then return
    home_rememberQuery()
    home_fetchCategory(items[i])
    home_act(items[i], home_defaultAction(items[i]), items)
end sub

sub home_onRailPlayed(event as object)
    rail = event.getRoSGNode()
    items = u_arr(rail.items)
    i = event.getData()
    if i < 0 or i >= items.Count() then return
    home_rememberQuery()
    home_fetchCategory(items[i])
    home_act(items[i], home_playAction(items[i]), items)
end sub

' Menu choices that open something also remember the query.
function home_screenOption(id as string, card as object) as boolean
    if home_needsGate(id) then home_rememberQuery()
    home_fetchCategory(card)
    return false
end function

sub home_updateHints()
    hints = []
    row = home_resultRow()
    if row >= 0 then
        card = home_railCard(home_resultRails()[row])
        if card <> invalid then hints.Push(nav_hint(str_t("hint.ok"), home_okLabel(card)))
        hints.Push(nav_hint(str_t("hint.options"), home_t("hint.optionsLabel")))
        hints.Push(nav_hint(str_t("hint.left"), home_t("search.keyboardTitle")))
    else if m.recent.hasFocus() then
        hints.Push(nav_hint(str_t("hint.ok"), home_t("search.title")))
        hints.Push(nav_hint(str_t("hint.options"), home_t("hint.optionsLabel")))
        if home_resultRails().Count() > 0 then hints.Push(nav_hint(str_t("hint.right"), home_t("search.results.hint")))
    else
        hints.Push(nav_hint(str_t("hint.options"), home_t("search.voice")))
        if home_resultRails().Count() > 0 then hints.Push(nav_hint(str_t("hint.right"), home_t("search.results.hint")))
        hints.Push(nav_hint(str_t("hint.left"), str_t("hint.menu")))
    end if
    home_setHints(hints)
end sub
