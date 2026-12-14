' SourcesScreen (owner: sources): saved sources with status, account info and actions.
'
' Focus is in one of two places: a SourceListRow of the list (m.index; the last row is "Add
' source"), or the panel on the right (the Refresh / Edit / Delete buttons of a source, or the
' Add cards). The row whose panel has focus is drawn `current`.
'
' Per source, while this screen lives: m.progress (sync progress from m.global.syncProgress),
' m.refreshing (a refresh asked here, by reqId), m.failed (what the last failed refresh said) and
' m.accounts (the account op's answer, fetched for the focused source after a short pause so
' scrolling doesn't send a request per row; one request at a time).
' params: {} (none)

sub init()
    c = th_colors()
    m.title = m.top.findNode("title")
    m.subtitle = m.top.findNode("subtitle")
    m.list = m.top.findNode("list")
    m.detailBg = m.top.findNode("detailBg")
    m.sourceDetail = m.top.findNode("sourceDetail")
    m.dName = m.top.findNode("dName")
    m.dMeta = m.top.findNode("dMeta")
    m.tiles = m.top.findNode("tiles")
    m.dUpdatedLabel = m.top.findNode("dUpdatedLabel")
    m.dUpdated = m.top.findNode("dUpdated")
    m.dProgress = m.top.findNode("dProgress")
    m.dError = m.top.findNode("dError")
    m.dAccountLabel = m.top.findNode("dAccountLabel")
    m.dAccount = m.top.findNode("dAccount")
    m.dAccountSpinner = m.top.findNode("dAccountSpinner")
    m.actions = m.top.findNode("actions")
    m.refreshButton = m.top.findNode("refreshButton")
    m.editButton = m.top.findNode("editButton")
    m.deleteButton = m.top.findNode("deleteButton")
    m.addDetail = m.top.findNode("addDetail")
    m.aTitle = m.top.findNode("aTitle")
    m.aText = m.top.findNode("aText")
    m.addPhone = m.top.findNode("addPhone")
    m.addRemote = m.top.findNode("addRemote")
    m.addDemo = m.top.findNode("addDemo")
    m.accountTimer = m.top.findNode("accountTimer")
    m.focusTimer = m.top.findNode("focusTimer")

    th_font(m.title, "headline", true)
    th_font(m.subtitle, "body", false)
    th_font(m.dName, "headline", true)
    th_font(m.dMeta, "body", false)
    th_font(m.dUpdatedLabel, "caption", false)
    th_font(m.dUpdated, "body", false)
    th_font(m.dError, "body", false)
    th_font(m.dAccountLabel, "caption", false)
    th_font(m.dAccount, "body", false)
    th_font(m.aTitle, "headline", true)
    th_font(m.aText, "body", false)
    m.title.color = c.fg
    m.subtitle.color = c.fgMuted
    m.detailBg.blendColor = c.surface
    m.dName.color = c.fg
    m.dMeta.color = c.fgMuted
    m.dUpdatedLabel.color = c.fgSubtle
    m.dUpdated.color = c.fg
    m.dError.color = c.danger
    m.dAccountLabel.color = c.fgSubtle
    m.aTitle.color = c.fg
    m.aText.color = c.fgMuted
    m.title.text = src_t("screen.sources")
    m.dUpdatedLabel.text = UCase(src_t("sources.updated"))
    m.dAccountLabel.text = UCase(src_t("sources.account"))
    m.aTitle.text = src_t("sources.add")
    m.refreshButton.text = src_t("sources.refresh")
    m.editButton.text = src_t("sources.edit")
    m.deleteButton.text = src_t("sources.delete")
    m.addPhone.title = src_t("sources.addPhone")
    m.addPhone.text = src_t("sources.addPhoneHint")
    m.addPhone.badge = src_t("welcome.recommended")
    m.addRemote.title = src_t("sources.addRemote")
    m.addRemote.text = src_t("sources.addRemoteHint")
    m.addDemo.title = src_t("sources.addDemo")
    m.addDemo.text = src_t("sources.addDemoHint")
    ss_buildTiles()

    m.refreshButton.observeField("selected", "ss_onRefreshButton")
    m.editButton.observeField("selected", "ss_onEditButton")
    m.deleteButton.observeField("selected", "ss_onDeleteButton")
    m.addPhone.observeField("selected", "ss_addPhone")
    m.addRemote.observeField("selected", "ss_addRemote")
    m.addDemo.observeField("selected", "ss_addDemo")
    m.accountTimer.observeField("fire", "ss_onAccountTimer")
    m.focusTimer.observeField("fire", "ss_onFocusTimer")
    m.top.observeField("focusedChild", "onFocusChange")

    m.sources = []
    m.rows = []
    m.index = 0
    m.listTop = 0
    m.progress = {}
    m.refreshing = {}
    m.refreshIds = {}
    m.failed = {}
    m.accounts = {}
    m.accountReq = ""
    m.accountFor = ""
    m.focusId = ""
    m.hintMode = ""
    m.goWelcome = false
end sub

' The three count tiles of the panel: live, movies, series.
sub ss_buildTiles()
    c = th_colors()
    labels = [src_t("sources.live"), src_t("sources.movies"), src_t("sources.series")]
    m.tileValues = []
    for i = 0 to 2
        g = m.tiles.createChild("Group")
        g.translation = [i * 244, 0]
        bg = g.createChild("Poster")
        bg.uri = th_image("fill")
        bg.width = 228
        bg.height = 112
        bg.blendColor = c.surface2
        v = g.createChild("Label")
        th_font(v, "headline", true)
        v.color = c.fg
        v.translation = [24, 12]
        v.width = 188
        cap = g.createChild("Label")
        th_font(cap, "caption", false)
        cap.color = c.fgMuted
        cap.translation = [24, 68]
        cap.text = labels[i]
        m.tileValues.Push(v)
    end for
end sub

sub onShow(params as object)
    m.global.observeFieldScoped("syncProgress", "ss_onProgress")
    m.global.observeFieldScoped("sourcesChanged", "ss_onSourcesChanged")
    p = u_aa(params)
    if p.returning = true then
        r = u_aa(p.result)
        if r.saved = true and u_str(r.sourceId) <> "" then
            m.focusId = r.sourceId
            m.accounts.Delete(r.sourceId)
            m.failed.Delete(r.sourceId)
        end if
        ss_reload()
        ' MainScene restores the remembered focus after onShow; a new source is focused after it.
        if m.focusId <> "" then ss_later()
        return
    end if
    ss_reload()
    ss_focusRow(m.index)
end sub

sub onHide()
    m.global.unobserveFieldScoped("syncProgress")
    m.global.unobserveFieldScoped("sourcesChanged")
    m.accountTimer.control = "stop"
    m.focusTimer.control = "stop"
end sub

sub onFocusChange()
    if m.top.hasFocus() and m.rows.Count() > 0 then ss_focusRow(m.index)
    ss_paintCurrent()
end sub

' ---- list --------------------------------------------------------------------------------------

sub ss_onSourcesChanged()
    ss_reload()
end sub

' Reads the sources again and redraws the list, keeping focus on the same source (or m.focusId).
sub ss_reload()
    oldIds = []
    for each s in m.sources
        oldIds.Push(s.id)
    end for
    m.sources = st_sources()
    if m.sources.Count() = 0 then
        ' Nothing left to show: back to the first-run screen, once MainScene is done with this one.
        m.goWelcome = true
        ss_later()
        return
    end if
    newIds = []
    for each s in m.sources
        newIds.Push(s.id)
    end for
    count = m.sources.Count() + 1
    m.index = src_keepIndex(oldIds, m.index, newIds, count)
    if m.focusId <> "" then
        for i = 0 to newIds.Count() - 1
            if newIds[i] = m.focusId then m.index = i
        end for
    end if
    rowHadFocus = false
    for each row in m.rows
        if row.isInFocusChain() then rowHadFocus = true
    end for
    ss_buildRows()
    m.subtitle.text = src_f("sources.count", { n: m.sources.Count(), max: st_maxSources() })
    ss_scrollTo(m.index)
    ss_showDetail()
    if rowHadFocus then m.rows[m.index].setFocus(true)
    ss_paintCurrent()
    ss_scheduleAccount()
end sub

sub ss_buildRows()
    m.list.removeChildrenIndex(m.list.getChildCount(), 0)
    m.rows = []
    for i = 0 to m.sources.Count()
        row = m.list.createChild("SourceListRow")
        row.width = 780
        row.translation = [0, i * 116]
        m.rows.Push(row)
        ss_fillRow(i)
    end for
end sub

sub ss_fillRow(i as integer)
    row = m.rows[i]
    if i >= m.sources.Count() then
        row.icon = "plus"
        row.title = src_t("sources.add")
        if m.sources.Count() >= st_maxSources() then
            row.subtitle = src_t("sources.full")
        else
            row.subtitle = src_t("sources.addHint")
        end if
        row.status = ""
        row.progress = -1
        return
    end if
    s = m.sources[i]
    row.icon = src_typeIcon(u_str(s.type))
    row.title = u_str(s.name)
    row.subtitle = src_typeLabel(u_str(s.type)) + " · " + src_countsText(s.counts)
    st = ss_status(s)
    row.status = st.text
    row.statusTone = st.tone
    row.progress = st.progress
end sub

' What a source's row and panel say about its catalog: { text, tone, progress (-1 = none) }.
function ss_status(s as object) as object
    id = s.id
    p = m.progress.Lookup(id)
    if type(p) = "roAssociativeArray" then return { text: src_progressText(p), tone: "accent", progress: src_progressFraction(p) }
    if m.refreshing.DoesExist(id) then return { text: src_t("sources.queued"), tone: "accent", progress: -1 }
    if m.failed.DoesExist(id) then return { text: src_t("sources.lastError"), tone: "bad", progress: -1 }
    return { text: src_ageText(s.lastSync, u_nowSec()), tone: "muted", progress: -1 }
end function

function ss_visibleRows() as integer
    return 7
end function

sub ss_scrollTo(i as integer)
    n = ss_visibleRows()
    if i < m.listTop then m.listTop = i
    if i >= m.listTop + n then m.listTop = i - n + 1
    maxTop = m.rows.Count() - n
    if maxTop < 0 then maxTop = 0
    if m.listTop > maxTop then m.listTop = maxTop
    m.list.translation = [0, -m.listTop * 116]
end sub

sub ss_focusRow(i as integer)
    if m.rows.Count() = 0 then return
    i = u_clamp(i, 0, m.rows.Count() - 1)
    changed = i <> m.index
    m.index = i
    ss_scrollTo(i)
    m.rows[i].setFocus(true)
    if changed then
        ss_showDetail()
        ss_scheduleAccount()
    end if
    ss_paintCurrent()
end sub

function ss_focused() as dynamic
    if m.index < m.sources.Count() then return m.sources[m.index]
    return invalid
end function

function ss_inPanel() as boolean
    return m.actions.isInFocusChain() or m.addDetail.isInFocusChain()
end function

' Marks the row whose panel has focus and sets the key hints to match.
sub ss_paintCurrent()
    inPanel = ss_inPanel()
    for i = 0 to m.rows.Count() - 1
        m.rows[i].current = inPanel and i = m.index
    end for
    ss_hints()
end sub

sub ss_hints()
    mode = "add"
    if ss_inPanel() then
        mode = "panel"
    else if ss_focused() <> invalid then
        mode = "source"
    end if
    if mode = m.hintMode then return
    m.hintMode = mode
    if mode = "panel" then
        m.top.hints = [nav_hint(str_t("hint.ok"), str_t("hint.select")), nav_hint(str_t("hint.back"), src_t("sources.hint.list"))]
    else if mode = "source" then
        m.top.hints = [nav_hint(str_t("hint.ok"), src_t("sources.hint.actions")), nav_hint(str_t("hint.play"), src_t("sources.refresh")), nav_hint(str_t("hint.options"), str_t("hint.more")), nav_hint(str_t("hint.left"), str_t("hint.menu"))]
    else
        m.top.hints = [nav_hint(str_t("hint.ok"), str_t("hint.open")), nav_hint(str_t("hint.left"), str_t("hint.menu"))]
    end if
end sub

' ---- panel -------------------------------------------------------------------------------------

sub ss_showDetail()
    s = ss_focused()
    if s = invalid then
        m.sourceDetail.visible = false
        m.addDetail.visible = true
        full = m.sources.Count() >= st_maxSources()
        hasDemo = st_source("demo") <> invalid
        m.addPhone.visible = not full
        m.addRemote.visible = not full
        m.addDemo.visible = not full and not hasDemo
        if full then
            m.aText.text = src_t("sources.full")
        else
            m.aText.text = src_t("sources.addHint")
        end if
        return
    end if
    c = th_colors()
    m.addDetail.visible = false
    m.sourceDetail.visible = true
    m.dName.text = u_str(s.name)
    meta = src_typeLabel(u_str(s.type))
    host = src_sourceHost(s)
    if host <> "" then meta = meta + " · " + host
    if s.type = "demo" then meta = src_t("typeHint.demo")
    m.dMeta.text = meta
    counts = u_aa(s.counts)
    kinds = ["live", "movie", "series"]
    for i = 0 to 2
        m.tileValues[i].text = src_formatCount(counts.Lookup(kinds[i]))
    end for
    st = ss_status(s)
    m.dUpdated.text = st.text
    if st.tone = "accent" then
        m.dUpdated.color = c.accent
    else
        m.dUpdated.color = c.fg
    end if
    m.dProgress.visible = st.progress >= 0
    if st.progress >= 0 then m.dProgress.progress = st.progress
    failText = m.failed.Lookup(s.id)
    if u_isString(failText) then
        m.dError.text = failText
    else
        m.dError.text = ""
    end if
    ss_showAccount(s)
end sub

sub ss_showAccount(s as object)
    c = th_colors()
    has = src_hasAccount(u_str(s.type))
    m.dAccountLabel.visible = has
    m.dAccount.visible = has
    m.dAccountSpinner.active = false
    if not has then return
    a = m.accounts.Lookup(s.id)
    m.dAccount.translation = [36, 498]
    if type(a) <> "roAssociativeArray" or a.state = "loading" then
        m.dAccountSpinner.active = true
        m.dAccount.translation = [84, 498]
        m.dAccount.text = src_t("acct.loading")
        m.dAccount.color = c.fgMuted
    else if a.state = "error" then
        m.dAccount.text = src_t("acct.failed")
        m.dAccount.color = c.fgMuted
    else
        info = src_accountInfo(a.data, u_nowSec())
        m.dAccount.text = u_join(info.lines, Chr(10))
        if info.tone = "bad" then
            m.dAccount.color = c.danger
        else if info.tone = "warn" then
            m.dAccount.color = c.accent
        else if info.tone = "muted" then
            m.dAccount.color = c.fgMuted
        else
            m.dAccount.color = c.fg
        end if
    end if
end sub

' ---- account -----------------------------------------------------------------------------------

sub ss_scheduleAccount()
    m.accountTimer.control = "stop"
    m.accountTimer.control = "start"
end sub

sub ss_onAccountTimer()
    s = ss_focused()
    if s = invalid or m.accountReq <> "" then return
    if not src_hasAccount(u_str(s.type)) or m.accounts.DoesExist(s.id) then return
    m.accounts[s.id] = { state: "loading" }
    m.accountFor = s.id
    m.accountReq = cat_send("account", { sourceId: s.id }, m.top, "onAccount")
end sub

sub onAccount(res as object)
    if res.reqId <> m.accountReq then return
    id = m.accountFor
    m.accountReq = ""
    m.accountFor = ""
    if res.ok then
        m.accounts[id] = { state: "ok", data: u_aa(res.data) }
    else if u_str(u_aa(res.error).code) = "unsupported" then
        m.accounts[id] = { state: "ok", data: {} }
    else
        m.accounts[id] = { state: "error" }
    end if
    s = ss_focused()
    if s <> invalid and s.id = id then ss_showAccount(s)
    ' Focus may have moved on while this one was loading.
    ss_scheduleAccount()
end sub

' ---- sync progress and refresh -----------------------------------------------------------------

sub ss_onProgress()
    p = m.global.syncProgress
    if type(p) <> "roAssociativeArray" then return
    id = u_str(p.sourceId)
    stage = u_str(p.stage)
    if p.active = true and stage <> "done" and stage <> "error" then
        m.progress[id] = p
    else
        m.progress.Delete(id)
    end if
    ss_updateSource(id)
end sub

' Redraws one source's row (and the panel when it is focused).
sub ss_updateSource(id as string)
    for i = 0 to m.sources.Count() - 1
        if m.sources[i].id = id then
            if i < m.rows.Count() then ss_fillRow(i)
            if i = m.index then ss_showDetail()
        end if
    end for
end sub

sub ss_refresh(s as object)
    if s = invalid then return
    if m.refreshing.DoesExist(s.id) then return
    reqId = cat_send("sync", { sourceId: s.id, force: true }, m.top, "onRefreshDone")
    m.refreshing[s.id] = reqId
    m.refreshIds[reqId] = s.id
    m.failed.Delete(s.id)
    nav_toast(src_f("sources.refreshing", { name: u_str(s.name) }), "info")
    ss_updateSource(s.id)
end sub

sub onRefreshDone(res as object)
    id = m.refreshIds.Lookup(res.reqId)
    if not u_isString(id) then return
    m.refreshIds.Delete(res.reqId)
    m.refreshing.Delete(id)
    m.progress.Delete(id)
    s = st_source(id)
    name = ""
    if s <> invalid then name = u_str(s.name)
    if res.ok then
        m.failed.Delete(id)
        m.accounts.Delete(id)
        nav_toast(str_f("sync.done", { name: name }), "success")
    else
        text = str_errorOf(res.error)
        if s <> invalid then text = src_errorFor(u_str(s.type), u_str(u_aa(res.error).code), src_sourceHost(s))
        m.failed[id] = text
        nav_toast(str_f("sync.failed", { name: name }) + ". " + text, "error")
    end if
    ss_updateSource(id)
    ss_scheduleAccount()
end sub

' ---- actions -----------------------------------------------------------------------------------

sub ss_onRefreshButton()
    ss_refresh(ss_focused())
end sub

sub ss_onEditButton()
    s = ss_focused()
    if s <> invalid then nav_push("SourceEditorScreen", { sourceId: s.id })
end sub

sub ss_onDeleteButton()
    s = ss_focused()
    if s = invalid then return
    dlg = CreateObject("roSGNode", "ConfirmDialog")
    dlg.title = src_f("sources.deleteTitle", { name: u_str(s.name) })
    dlg.message = src_t("sources.deleteBody")
    dlg.confirmLabel = str_t("common.delete")
    dlg.cancelLabel = str_t("common.cancel")
    dlg.danger = true
    dlg.context = { id: s.id, name: u_str(s.name) }
    dlg.observeField("confirmed", "ss_onDeleteConfirmed")
    nav_showDialog(dlg)
end sub

sub ss_onDeleteConfirmed(event as object)
    if event.getData() <> true then return
    ctx = u_aa(event.getRoSGNode().context)
    id = u_str(ctx.id)
    if id = "" then return
    st_deleteSource(id)
    ' The cached catalog, guide and info files go too, on the worker.
    cat_post("forget", { sourceId: id })
    m.accounts.Delete(id)
    m.failed.Delete(id)
    m.progress.Delete(id)
    nav_toast(src_f("sources.deleted", { name: u_str(ctx.name) }), "info")
    ' The Delete button would get focus back when the dialog closes; the list is safer.
    m.focusId = ""
    ss_later()
end sub

sub ss_addPhone()
    nav_push("PhoneAddScreen", {})
end sub

sub ss_addRemote()
    nav_push("SourceEditorScreen", {})
end sub

sub ss_addDemo()
    demo = mdl_demoSource()
    if not st_saveSource(demo) then
        nav_toast(src_saveFailedText(st_isFull()), "error")
        return
    end if
    nav_toast(src_t("sources.demoAdded"), "success")
    m.focusId = demo.id
    ss_reload()
    ss_refresh(st_source(demo.id))
    ss_later()
end sub

' Moves focus once MainScene has finished putting it back (after a dialog or a pop).
sub ss_later()
    if m.top.getParent() = invalid then return
    m.focusTimer.control = "stop"
    m.focusTimer.control = "start"
end sub

sub ss_onFocusTimer()
    if m.top.getParent() = invalid then return
    if m.goWelcome = true then
        m.goWelcome = false
        m.top.navigate = { id: "", name: "WelcomeScreen", params: {} }
        return
    end if
    if m.focusId <> "" then
        for i = 0 to m.sources.Count() - 1
            if m.sources[i].id = m.focusId then m.index = i
        end for
        m.focusId = ""
    end if
    if m.rows.Count() = 0 then return
    m.index = u_clamp(m.index, 0, m.rows.Count() - 1)
    ss_scrollTo(m.index)
    m.rows[m.index].setFocus(true)
    ss_showDetail()
    ss_paintCurrent()
end sub

' The * menu: the panel's actions for the focused row.
sub ss_showMenu()
    s = ss_focused()
    items = []
    if s <> invalid then
        items = [{ id: "refresh", label: src_t("sources.refresh") }, { id: "edit", label: src_t("sources.edit") }, { id: "delete", label: src_t("sources.delete") }]
        title = u_str(s.name)
    else
        if m.sources.Count() >= st_maxSources() then return
        items = [{ id: "phone", label: src_t("sources.addPhone") }, { id: "remote", label: src_t("sources.addRemote") }]
        if st_source("demo") = invalid then items.Push({ id: "demo", label: src_t("sources.addDemo") })
        title = src_t("sources.add")
    end if
    menu = CreateObject("roSGNode", "ContextMenu")
    menu.title = title
    menu.items = items
    menu.observeField("chosen", "ss_onMenu")
    nav_showDialog(menu)
end sub

sub ss_onMenu(event as object)
    id = event.getData()
    if id = "refresh" then
        ss_onRefreshButton()
    else if id = "edit" then
        ss_onEditButton()
    else if id = "delete" then
        ss_onDeleteButton()
    else if id = "phone" then
        ss_addPhone()
    else if id = "remote" then
        ss_addRemote()
    else if id = "demo" then
        ss_addDemo()
    end if
end sub

' ---- keys --------------------------------------------------------------------------------------

sub ss_enterPanel()
    if ss_focused() <> invalid then
        m.refreshButton.setFocus(true)
    else
        for each card in [m.addPhone, m.addRemote, m.addDemo]
            if card.visible then
                card.setFocus(true)
                exit for
            end if
        end for
    end if
    ss_paintCurrent()
end sub

function onKeyEvent(key as string, press as boolean) as boolean
    if not press then return false
    if key = "options" then
        ss_showMenu()
        return true
    end if
    if ss_inPanel() then return ss_panelKey(key)
    if key = "up" then
        ss_focusRow(m.index - 1)
        return true
    end if
    if key = "down" then
        ss_focusRow(m.index + 1)
        return true
    end if
    if key = "rewind" or key = "fastforward" then
        stepBy = -1
        if key = "fastforward" then stepBy = 1
        ss_focusRow(u_pageIndex(m.index, stepBy, ss_visibleRows() - 1, m.rows.Count()))
        return true
    end if
    if key = "right" or key = "OK" then
        ss_enterPanel()
        return true
    end if
    if key = "play" then
        ss_refresh(ss_focused())
        return true
    end if
    ' left opens the nav rail, back goes Home (MainScene).
    return false
end function

function ss_panelKey(key as string) as boolean
    if key = "back" then
        ss_focusRow(m.index)
        return true
    end if
    if m.actions.isInFocusChain() then
        buttons = [m.refreshButton, m.editButton, m.deleteButton]
        at = 0
        for i = 0 to 2
            if buttons[i].isInFocusChain() then at = i
        end for
        if key = "left" then
            if at = 0 then
                ss_focusRow(m.index)
            else
                buttons[at - 1].setFocus(true)
            end if
        else if key = "right" and at < 2 then
            buttons[at + 1].setFocus(true)
        end if
        ss_paintCurrent()
        return key = "left" or key = "right" or key = "up" or key = "down"
    end if
    cards = []
    for each card in [m.addPhone, m.addRemote, m.addDemo]
        if card.visible then cards.Push(card)
    end for
    at = 0
    for i = 0 to cards.Count() - 1
        if cards[i].isInFocusChain() then at = i
    end for
    if key = "left" then
        ss_focusRow(m.index)
    else if key = "up" and at > 0 then
        cards[at - 1].setFocus(true)
    else if key = "down" and at + 1 < cards.Count() then
        cards[at + 1].setFocus(true)
    end if
    return key = "left" or key = "right" or key = "up" or key = "down"
end function
