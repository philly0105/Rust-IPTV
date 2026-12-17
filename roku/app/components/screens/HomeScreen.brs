' HomeScreen (owner: home): see HomeScreen.xml.
'
' Rows, top to bottom: the hero (when there is one) and the visible rails. Up/Down move between
' rows, the page slides so the focused row is in view, Back from a lower row returns to the top.
' Data: HomeTask resolves the Store lists (resume, favLive, history, mylist) and Recently added;
' the result is applied in place, so focus stays on the same item across reloads. Reloads happen
' on show, after a sync, and after any Store write while the screen is on top (the m.global
' observers are on only while it is).

sub init()
    m.page = m.top.findNode("page")
    m.hero = m.top.findNode("hero")
    m.backdrop = m.top.findNode("backdrop")
    m.fadeLeft = m.top.findNode("fadeLeft")
    m.fadeBottom = m.top.findNode("fadeBottom")
    m.art = m.top.findNode("art")
    m.kicker = m.top.findNode("kicker")
    m.heroTitle = m.top.findNode("heroTitle")
    m.heroMeta = m.top.findNode("heroMeta")
    m.heroPlot = m.top.findNode("heroPlot")
    m.heroBar = m.top.findNode("heroBar")
    m.heroButtons = m.top.findNode("heroButtons")
    m.quickLinks = m.top.findNode("quickLinks")
    home_buildQuickLinks()
    m.pageTitle = m.top.findNode("pageTitle")
    m.railGroup = m.top.findNode("rails")
    m.status = m.top.findNode("status")
    m.statusBg = m.top.findNode("statusBg")
    m.statusSpin = m.top.findNode("statusSpin")
    m.statusLabel = m.top.findNode("statusLabel")
    m.loading = m.top.findNode("loading")
    m.empty = m.top.findNode("empty")
    m.nowTimer = m.top.findNode("nowTimer")
    m.reloadTimer = m.top.findNode("reloadTimer")
    m.pageAnim = m.top.findNode("pageAnim")
    m.pageInterp = m.top.findNode("pageInterp")

    c = th_colors()
    m.fadeLeft.blendColor = c.bg
    m.fadeBottom.blendColor = c.bg
    th_font(m.kicker, "caption", true)
    m.kicker.color = c.accent
    th_font(m.heroTitle, "display", true)
    m.heroTitle.color = c.fg
    th_font(m.heroMeta, "body", false)
    m.heroMeta.color = c.fgMuted
    th_font(m.heroPlot, "body", false)
    m.heroPlot.color = c.fgMuted
    th_font(m.pageTitle, "headline", true)
    m.pageTitle.color = c.fg
    m.pageTitle.text = str_t("nav.home")
    th_font(m.statusLabel, "caption", false)
    m.statusLabel.color = c.fgMuted
    m.statusBg.blendColor = c.surface2
    m.heroBar.translation = [208, 410]

    m.rails = []
    for each def in home_homeRails({})
        rail = CreateObject("roSGNode", "HomeRail")
        rail.id = def.id
        rail.cardType = def.cardType
        rail.title = def.title
        rail.viewWidth = th_layout().contentRight - th_layout().contentX
        rail.clipWidth = 1920 - th_layout().contentX
        rail.visible = false
        rail.observeField("selected", "home_onRailSelected")
        rail.observeField("played", "home_onRailPlayed")
        rail.observeField("focusIndex", "home_updateHints")
        m.railGroup.appendChild(rail)
        m.rails.Push(rail)
    end for

    m.task = invalid
    m.loaded = false
    m.shown = false
    m.needsFocus = true
    m.row = 0
    m.heroCard = invalid
    m.heroInfo = invalid
    m.heroReq = ""
    m.heroActions = []
    m.resumeReq = ""
    m.resumePaused = false
    m.resumeAsked = {}
    m.syncAsked = {}
    m.syncReqs = {}
    m.syncError = invalid
    m.syncing = false
    m.nowReqs = {}
    m.nowCache = {}
    m.nowCache.SetModeCaseSensitive()
    m.emptyMode = ""

    home_initCommon()
    m.empty.observeField("action", "home_onEmptyAction")
    m.backdrop.observeField("loadStatus", "home_onBackdrop")
    m.nowTimer.observeField("fire", "home_requestNow")
    m.reloadTimer.observeField("fire", "home_reload")
    m.top.observeField("focusedChild", "home_onFocus")
    m.loading.text = str_t("common.loading")
    m.loading.active = true
    home_updateHints()
end sub

sub onShow(params as object)
    if not m.shown then
        m.global.observeFieldScoped("storeChanged", "home_onDataChanged")
        m.global.observeFieldScoped("sourcesChanged", "home_onDataChanged")
        m.global.observeFieldScoped("syncProgress", "home_onSyncProgress")
    end if
    m.shown = true
    if params.returning <> true then
        m.needsFocus = true
        m.focusShortcut = u_str(params.focusShortcut)
    end if
    home_reload()
    home_onSyncProgress()
    m.nowTimer.control = "start"
end sub

sub onHide()
    if m.shown then
        m.global.unobserveFieldScoped("storeChanged")
        m.global.unobserveFieldScoped("sourcesChanged")
        m.global.unobserveFieldScoped("syncProgress")
    end if
    if m.task <> invalid then m.task.unobserveField("result")
    m.task = invalid
    m.shown = false
    if m.resumeReq <> "" then cat_cancel(m.resumeReq)
    m.resumeReq = ""
    m.resumeAsked = {}
    m.resumePaused = false
    m.resumeQueue = []
    m.nowTimer.control = "stop"
    m.reloadTimer.control = "stop"
    if m.heroReq <> "" then cat_cancel(m.heroReq)
    m.heroReq = ""
    for each id in m.nowReqs
        epg_cancel(id)
    end for
    m.nowReqs = {}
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
    ids = []
    for each s in st_sources()
        ids.Push(s.id)
    end for
    task = CreateObject("roSGNode", "HomeTask")
    task.request = { lists: home_requestLists(["resume", "favLive", "history", "mylist"]), sourceIds: ids, recentLimit: 30 }
    task.observeField("result", "home_onLoaded")
    m.task = task
    task.control = "RUN"
end sub

sub home_onLoaded(event as object)
    task = event.getRoSGNode()
    if m.task = invalid or not task.isSameNode(m.task) then return
    m.task.unobserveField("result")
    m.task = invalid
    home_apply(u_aa(event.getData()))
end sub

' Puts HomeTask's result on screen.
sub home_apply(data as object)
    m.loaded = true
    defs = home_homeRails(data)
    for i = 0 to defs.Count() - 1
        cards = defs[i].cards
        if defs[i].cardType = "channel" then home_applyNowCache(cards)
        m.rails[i].items = cards
        m.rails[i].visible = cards.Count() > 0
    end for
    home_showHero(home_pickHero(defs))
    home_layoutPage()
    home_syncMissing(u_arr(data.missing))
    m.resumeQueue = home_missingDetails(defs[0].cards, m.resumeAsked)
    home_nextResumeInfo()
    home_updateState()
    home_requestNow()
    if m.needsFocus and m.top.isInFocusChain() then
        m.needsFocus = false
        target = 0
        quick = nav_homeQuickIndex(u_str(m.focusShortcut))
        m.focusShortcut = ""
        if quick >= 0 and m.quickLinks.visible then
            m.quickIndex = quick
            if m.hero.visible and m.heroButtons.getChildCount() > 0 then target = 1
        end if
        home_focusRow(target)
    else
        home_checkFocus()
    end if
    home_scrollPage(false)
    home_updateHints()
end sub

' Fetch one missing title at a time so a foreground request can go next.
' HomeTask reads the newly cached artwork and episode lists in batches.
sub home_nextResumeInfo()
    if m.resumePaused = true or m.resumeReq <> "" or not m.shown or m.resumeQueue.Count() = 0 then return
    req = m.resumeQueue.Shift()
    m.resumeAsked[req.ref] = true
    m.resumeReq = cat_send(req.kind + "Info", { sourceId: req.sourceId, id: req.id }, m.top, "onResumeInfo")
end sub

sub onResumeInfo(res as object)
    if res.reqId <> m.resumeReq or not m.shown then return
    m.resumeReq = ""
    if not res.ok and u_aa(res.error).code <> "notFound" then m.resumePaused = true
    if m.resumePaused = true or m.resumeQueue.Count() mod 6 = 0 then home_onDataChanged()
    home_nextResumeInfo()
end sub

' Syncs (once per screen) the sources that have no catalog yet, e.g. the demo source just added.
sub home_syncMissing(missing as object)
    for each sid in missing
        if not m.syncAsked.DoesExist(sid) then
            m.syncAsked[sid] = true
            reqId = cat_send("sync", { sourceId: sid, force: false }, m.top, "onSyncDone")
            m.syncReqs[reqId] = sid
        end if
    end for
end sub

sub onSyncDone(res as object)
    sid = m.syncReqs.Lookup(res.reqId)
    m.syncReqs.Delete(res.reqId)
    if not u_isString(sid) then return
    if res.ok then
        home_onDataChanged()
    else
        source = st_source(sid)
        name = ""
        if source <> invalid then name = u_text(source.name)
        m.syncError = { name: name, error: res.error }
        nav_toast(home_f("home.syncFailed", { name: name }) + ". " + str_errorOf(res.error), "error")
        home_updateState()
    end if
end sub

' The small "Updating {name}" pill while a catalog sync runs, also the big spinner's text while
' Home has nothing to show yet.
sub home_onSyncProgress()
    p = m.global.syncProgress
    active = type(p) = "roAssociativeArray" and p.active = true and p.stage <> "done" and p.stage <> "error"
    if active then
        source = st_source(u_text(p.sourceId))
        name = ""
        if source <> invalid then name = u_text(source.name)
        stage = str_t("sync.stage." + u_str(p.stage))
        if u_num(p.total) > 0 then
            text = home_f("home.preparingCount", { name: name, stage: stage, done: u_num(p.done), total: u_num(p.total) })
        else
            text = home_f("home.preparingStage", { name: name, stage: stage })
        end if
        m.statusLabel.width = 0
        m.statusLabel.text = text
        w = m.statusLabel.boundingRect().width + 84
        m.statusBg.width = w
        m.status.translation = [th_layout().contentRight - w, th_layout().safeY]
        m.status.visible = true
        m.statusSpin.active = true
        m.loading.text = text
    else
        m.status.visible = false
        m.statusSpin.active = false
        if m.syncing then home_onDataChanged()
    end if
    changed = active <> m.syncing
    m.syncing = active
    if changed or home_rows().Count() = 0 then home_updateState()
end sub

' Spinner, empty state or content.
sub home_updateState()
    hasRows = m.hero.visible and m.heroButtons.getChildCount() > 0
    for each rail in m.rails
        if rail.visible then hasRows = true
    end for
    m.quickLinks.visible = hasRows
    waiting = not m.loaded or m.syncReqs.Count() > 0 or m.syncing
    if hasRows then
        m.loading.active = false
        m.loading.visible = false
        m.empty.visible = false
        m.emptyMode = ""
    else if waiting and m.syncError = invalid then
        m.empty.visible = false
        m.emptyMode = ""
        if m.loading.text = "" or not m.syncing then m.loading.text = home_t("home.preparing")
        m.loading.visible = true
        m.loading.active = true
    else
        m.loading.active = false
        m.loading.visible = false
        if m.syncError <> invalid then
            m.emptyMode = "retry"
            m.empty.icon = "alert"
            m.empty.title = home_f("home.syncFailed", { name: m.syncError.name })
            m.empty.message = str_errorOf(m.syncError.error)
            m.empty.actionLabel = str_t("common.retry")
        else
            m.emptyMode = "live"
            m.empty.icon = "home"
            m.empty.title = home_t("home.emptyTitle")
            m.empty.message = home_t("home.emptyBody")
            m.empty.actionLabel = home_t("home.browseLive")
        end if
        m.empty.visible = true
        if m.top.isInFocusChain() and not m.empty.isInFocusChain() then m.empty.setFocus(true)
    end if
    home_updateHints()
end sub

sub home_onEmptyAction()
    if m.emptyMode = "retry" then
        m.syncError = invalid
        m.syncAsked = {}
        home_updateState()
        home_reload()
    else if m.emptyMode = "live" then
        nav_go("live")
    end if
end sub

' ---- now playing ---------------------------------------------------------------------------------

function home_channelRails() as object
    out = []
    for each rail in m.rails
        if rail.cardType = "channel" then out.Push(rail)
    end for
    return out
end function

sub home_requestNow()
    for each id in m.nowReqs
        epg_cancel(id)
    end for
    m.nowReqs = {}
    cards = []
    for each rail in home_channelRails()
        cards.Append(u_arr(rail.items))
    end for
    for each g in home_channelsBySource(cards)
        reqId = epg_send("nowNext", { sourceId: g.sourceId, channels: g.channels }, m.top, "onNowNext")
        m.nowReqs[reqId] = g.sourceId
    end for
end sub

sub onNowNext(res as object)
    sid = m.nowReqs.Lookup(res.reqId)
    m.nowReqs.Delete(res.reqId)
    if not u_isString(sid) or not res.ok then return
    data = u_aa(res.data)
    now = u_nowSec()
    for each rail in home_channelRails()
        for each card in u_arr(rail.items)
            if card.sourceId = sid then
                patch = home_nowPatch(card, data, now)
                if patch <> invalid then
                    m.nowCache[card.key] = patch
                    rail.patch = { key: card.key, fields: patch }
                end if
            end if
        end for
    end for
end sub

' What's on, from the last answer, so a reload doesn't flash the group name first.
sub home_applyNowCache(cards as object)
    for each card in cards
        patch = m.nowCache.Lookup(card.key)
        if type(patch) = "roAssociativeArray" then
            card.subtitle = patch.subtitle
            card.progress = patch.progress
        end if
    end for
end sub

' ---- hero ----------------------------------------------------------------------------------------

sub home_showHero(hero as dynamic)
    if hero = invalid then
        m.hero.visible = false
        m.heroCard = invalid
        if m.heroReq <> "" then cat_cancel(m.heroReq)
        m.heroReq = ""
        return
    end if
    card = hero.card
    same = m.heroCard <> invalid and m.heroCard.key = card.key
    m.heroCard = card
    m.hero.visible = true
    m.kicker.text = hero.kicker
    m.heroTitle.text = card.title
    if same and m.art.uri = "" and card.image <> "" then
        m.art.uri = card.image
        m.art.visible = m.backdrop.opacity = 0
    end if
    if not same then
        m.heroInfo = invalid
        m.backdrop.opacity = 0
        m.backdrop.uri = ""
        m.art.uri = card.image
        m.art.visible = card.image <> ""
        home_requestHeroInfo(card)
    end if
    home_layoutHero()
    home_buildHeroButtons()
end sub

sub home_requestHeroInfo(card as object)
    if m.heroReq <> "" then cat_cancel(m.heroReq)
    m.heroReq = ""
    if card.kind = "movie" then
        m.heroReq = cat_send("movieInfo", { sourceId: card.sourceId, id: card.id }, m.top, "onHeroInfo")
    else if card.kind = "series" then
        m.heroReq = cat_send("seriesInfo", { sourceId: card.sourceId, id: card.id }, m.top, "onHeroInfo")
    else if card.kind = "episode" and u_str(card.seriesId) <> "" then
        m.heroReq = cat_send("seriesInfo", { sourceId: card.sourceId, id: card.seriesId }, m.top, "onHeroInfo")
    end if
end sub

sub onHeroInfo(res as object)
    if res.reqId <> m.heroReq then return
    m.heroReq = ""
    if not res.ok or m.heroCard = invalid then return
    m.heroInfo = u_aa(res.data)
    backdrop = u_text(m.heroInfo.backdrop)
    if backdrop <> "" and backdrop <> m.heroCard.image then m.backdrop.uri = backdrop
    home_layoutHero()
end sub

' A wide backdrop replaces the poster art once it has loaded.
sub home_onBackdrop()
    ready = m.backdrop.loadStatus = "ready" and m.backdrop.uri <> ""
    if ready then
        m.backdrop.opacity = 1
        m.art.visible = false
    end if
end sub

sub home_layoutHero()
    card = m.heroCard
    if card = invalid then return
    m.heroMeta.text = home_heroMeta(card, m.heroInfo)
    plot = ""
    if m.heroInfo <> invalid then plot = u_text(m.heroInfo.plot)
    m.heroPlot.text = plot
    titleH = m.heroTitle.boundingRect().height
    y = 132 + titleH + 10
    m.heroMeta.translation = [208, y]
    if titleH > 100 then
        m.heroPlot.maxLines = 1
    else
        m.heroPlot.maxLines = 2
    end if
    m.heroPlot.translation = [208, y + 46]
    m.heroBar.progress = card.progress
    m.heroBar.visible = card.progress > 0
end sub

' The hero's buttons, rebuilt only when they change; focus stays on the same button.
sub home_buildHeroButtons()
    actions = home_heroActions(m.heroCard)
    same = actions.Count() = m.heroActions.Count()
    if same then
        for i = 0 to actions.Count() - 1
            if actions[i].id <> m.heroActions[i].id or actions[i].label <> m.heroActions[i].label then same = false
        end for
    end if
    if same then return
    focusedAt = home_heroButtonIndex()
    m.heroActions = actions
    while m.heroButtons.getChildCount() > 0
        m.heroButtons.removeChildIndex(0)
    end while
    for each a in actions
        b = CreateObject("roSGNode", "ActionButton")
        b.id = a.id
        b.text = a.label
        b.icon = a.icon
        b.minWidth = 220
        b.observeField("selected", "home_onHeroButton")
        m.heroButtons.appendChild(b)
    end for
    if focusedAt >= 0 then m.heroButtons.getChild(u_clamp(focusedAt, 0, actions.Count() - 1)).setFocus(true)
end sub

' The focused hero button's index, -1 when focus is elsewhere.
function home_heroButtonIndex() as integer
    for i = 0 to m.heroButtons.getChildCount() - 1
        if m.heroButtons.getChild(i).hasFocus() then return i
    end for
    return -1
end function

sub home_onHeroButton(event as object)
    if m.heroCard = invalid then return
    home_act(m.heroCard, event.getRoSGNode().id, [])
end sub

' ---- layout and focus ----------------------------------------------------------------------------

' The rows in order: { kind: "hero" } and { kind: "rail", node }.
function home_rows() as object
    out = []
    if m.hero.visible and m.heroButtons.getChildCount() > 0 then out.Push({ kind: "hero", node: m.heroButtons })
    if m.quickLinks.visible then out.Push({ kind: "quick", node: m.quickLinks })
    for each rail in m.rails
        if rail.visible then out.Push({ kind: "rail", node: rail })
    end for
    return out
end function

sub home_layoutPage()
    m.pageTitle.visible = not m.hero.visible
    quickY = 127
    if m.hero.visible then quickY = 524
    m.quickLinks.translation = [th_layout().contentX, quickY]
    y = quickY + 78
    for each rail in m.rails
        if rail.visible then
            rail.translation = [th_layout().contentX, y]
            y = y + rail.railHeight + 36
        end if
    end for
end sub

' The page's y for the focused row: the top for the hero and rows that fit, else the row near the
' top of the screen.
sub home_scrollPage(animate as boolean)
    rows = home_rows()
    target = 0
    if m.row >= 0 and m.row < rows.Count() and rows[m.row].kind = "rail" then
        rail = rows[m.row].node
        target = home_pageY(rail.translation[1], rail.railHeight, 110, 990)
    end if
    goal = [0, target]
    m.pageAnim.control = "stop"
    if m.page.translation[1] = target then return
    if animate then
        m.pageInterp.keyValue = [m.page.translation, goal]
        m.pageAnim.control = "start"
    else
        m.page.translation = goal
    end if
end sub

sub home_focusRow(i as integer)
    rows = home_rows()
    if rows.Count() = 0 then
        if m.empty.visible then m.empty.setFocus(true)
        return
    end if
    i = u_clamp(i, 0, rows.Count() - 1)
    ' focusedChild can fire while the previous rail still reports focus.
    m.movingFocus = true
    if rows[i].kind = "hero" then
        idx = home_heroButtonIndex()
        if idx < 0 then idx = 0
        m.heroButtons.getChild(idx).setFocus(true)
    else if rows[i].kind = "quick" then
        idx = home_quickIndex()
        if idx < 0 then idx = m.quickIndex
        m.quickLinks.getChild(idx).setFocus(true)
    else
        rows[i].node.setFocus(true)
    end if
    m.movingFocus = false
    m.row = i
    home_scrollPage(true)
    home_updateHints()
end sub

' Index of the row holding focus, -1 when focus is elsewhere.
function home_focusedRow() as integer
    rows = home_rows()
    for i = 0 to rows.Count() - 1
        if rows[i].node.isInFocusChain() then return i
    end for
    return -1
end function

sub home_onFocus()
    if m.movingFocus = true then return
    if m.top.hasFocus() then
        home_focusRow(m.row)
        return
    end if
    if not m.top.isInFocusChain() then return
    i = home_focusedRow()
    if i >= 0 then
        if i <> m.row then
            m.row = i
            home_scrollPage(true)
        end if
    else
        home_checkFocus()
    end if
    home_updateHints()
end sub

' After a reload: focus that sat on a row that is gone moves to the nearest row.
sub home_checkFocus()
    if not m.top.isInFocusChain() then return
    if home_focusedRow() >= 0 then
        m.row = home_focusedRow()
        return
    end if
    if m.empty.visible and m.empty.isInFocusChain() then return
    home_focusRow(m.row)
end sub

function onKeyEvent(key as string, press as boolean) as boolean
    if not press then return false
    rows = home_rows()
    i = home_focusedRow()
    if key = "up" or key = "down" then
        if i < 0 then return false
        if rows[i].kind = "quick" and home_quickIndex() >= 0 then m.quickIndex = home_quickIndex()
        if key = "up" and i > 0 then home_focusRow(i - 1)
        if key = "down" and i < rows.Count() - 1 then home_focusRow(i + 1)
        return true
    end if
    if key = "back" and i > 0 then
        if rows[i].kind = "quick" and home_quickIndex() >= 0 then m.quickIndex = home_quickIndex()
        home_focusRow(0)
        return true
    end if
    if i < 0 then return false
    row = rows[i]
    if row.kind = "quick" then
        idx = home_quickIndex()
        if idx < 0 then return false
        m.quickIndex = idx
        if key = "right" then
            if idx < m.quickLinks.getChildCount() - 1 then m.quickLinks.getChild(idx + 1).setFocus(true)
            return true
        else if key = "left" and idx > 0 then
            m.quickLinks.getChild(idx - 1).setFocus(true)
            return true
        end if
        return false
    end if
    if row.kind = "hero" then
        idx = home_heroButtonIndex()
        n = m.heroButtons.getChildCount()
        if key = "right" then
            if idx < n - 1 then m.heroButtons.getChild(idx + 1).setFocus(true)
            return true
        else if key = "left" then
            if idx > 0 then
                m.heroButtons.getChild(idx - 1).setFocus(true)
                return true
            end if
            return false
        else if key = "options" then
            if m.heroCard <> invalid then home_showMenu(m.heroCard, [], [])
            return true
        else if key = "play" then
            if m.heroCard <> invalid then home_act(m.heroCard, home_playAction(m.heroCard), [])
            return true
        end if
        return false
    end if
    if key = "options" then
        card = home_railCard(row.node)
        if card <> invalid then home_showMenu(card, u_arr(row.node.items), [])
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

' Screen-specific menu entries: none on Home.
function home_screenOption(id as string, card as object) as boolean
    return false
end function

sub home_updateHints()
    hints = []
    rows = home_rows()
    i = home_focusedRow()
    if i >= 0 and rows[i].kind = "rail" then
        card = home_railCard(rows[i].node)
        if card <> invalid then hints.Push(nav_hint(str_t("hint.ok"), home_okLabel(card)))
        hints.Push(nav_hint(str_t("hint.options"), home_t("hint.optionsLabel")))
        hints.Push(nav_hint(str_t("hint.revfwd"), str_t("hint.page")))
    else if i >= 0 and rows[i].kind = "quick" then
        hints.Push(nav_hint(str_t("hint.ok"), str_t("hint.select")))
    else if i >= 0 then
        hints.Push(nav_hint(str_t("hint.ok"), str_t("hint.select")))
        hints.Push(nav_hint(str_t("hint.options"), home_t("hint.optionsLabel")))
    else if m.empty.visible then
        hints.Push(nav_hint(str_t("hint.ok"), m.empty.actionLabel))
    end if
    hints.Push(nav_hint(str_t("hint.left"), str_t("hint.menu")))
    home_setHints(hints)
end sub


' Visible remote shortcuts; the full nav still handles all destinations.
sub home_buildQuickLinks()
    m.quickIndex = 0
    for each id in nav_homeQuickIds()
        item = nav_railItem(id)
        button = CreateObject("roSGNode", "ActionButton")
        button.id = id
        button.text = item.label
        button.icon = item.icon
        button.minWidth = 166
        button.observeField("selected", "home_onQuickLink")
        m.quickLinks.appendChild(button)
    end for
end sub

function home_quickIndex() as integer
    for i = 0 to m.quickLinks.getChildCount() - 1
        if m.quickLinks.getChild(i).isInFocusChain() then return i
    end for
    return -1
end function

sub home_onQuickLink(event as object)
    idx = home_quickIndex()
    if idx >= 0 then m.quickIndex = idx
    id = event.getRoSGNode().id
    nav_go(id, { homeShortcut: id })
end sub
