' SettingsScreen (owner: settings). What each section holds comes from lib/Settings.brs
' (set_rows); this file draws it, takes the keys and runs the actions: choices
' (SetChoiceDialog), PIN steps (PinDialog), confirmations (ConfirmDialog), refresh through the
' catalog worker and cache clearing in SetDataTask.
'
' Dialog steps chain from a dialog's own callback (set_later): MainScene keeps focus on a dialog
' opened while another closes.

sub init()
    m.titleLabel = m.top.findNode("title")
    m.sectionList = m.top.findNode("sections")
    m.divider = m.top.findNode("divider")
    m.paneTitle = m.top.findNode("paneTitle")
    m.paneLead = m.top.findNode("paneLead")
    m.optionList = m.top.findNode("options")
    m.busyGroup = m.top.findNode("busy")
    m.busyScrim = m.top.findNode("busyScrim")
    m.busySpinner = m.top.findNode("busySpinner")
    m.tick = m.top.findNode("tick")

    th_font(m.titleLabel, "headline", true)
    th_font(m.paneTitle, "title", true)
    th_font(m.paneLead, "caption", false)
    m.titleLabel.text = str_t("nav.settings")

    m.sections = set_sections()
    m.sectionIndex = 0
    m.rows = []
    m.rowIds = []
    m.rebuild = true
    m.pane = "sections"
    m.busy = ""
    m.flow = invalid
    m.pinValue = invalid
    m.authOk = false
    m.accentBefore = ""
    m.refreshPending = {}
    m.refreshFailed = []
    m.refreshTotal = 0
    m.dataTask = invalid
    m.version = set_appVersion()

    set_paint()
    set_buildSections()

    m.sectionList.observeField("itemFocused", "set_onSectionFocused")
    m.sectionList.observeField("itemSelected", "set_onSectionSelected")
    m.optionList.observeField("itemFocused", "set_onOptionFocused")
    m.optionList.observeField("itemSelected", "set_onOptionSelected")
    m.tick.observeField("fire", "set_onTick")
    m.top.observeField("focusedChild", "set_onFocusChange")
    set_selectSection(0)
end sub

' m.global observers live while the screen is shown (onShow to onHide, which also runs when it is
' removed), so a screen that is gone stops reacting and can be freed.
sub set_watchGlobals(on as boolean)
    g = m.global
    if g = invalid then return
    for each f in [["accent", "set_onAccent"], ["storeChanged", "set_onStoreChanged"], ["sourcesChanged", "set_onStoreChanged"], ["syncProgress", "set_onSyncProgress"]]
        if g.hasField(f[0]) then
            g.unobserveFieldScoped(f[0])
            if on then g.observeFieldScoped(f[0], f[1])
        end if
    end for
end sub

' The accent changed (the picker previews each one): the screen and every row repaint.
sub set_onAccent()
    set_paint()
    for each list in [m.sectionList, m.optionList]
        content = list.content
        if content <> invalid then
            for i = 0 to content.getChildCount() - 1
                child = content.getChild(i)
                child.rev = child.rev + 1
            end for
        end if
    end for
end sub

' ---- screen interface --------------------------------------------------------------------------

sub onShow(params as object)
    set_watchGlobals(true)
    if not u_bool(u_aa(params).returning) then
        id = u_str(u_aa(params).section)
        i = 0
        if id <> "" then i = set_sectionIndex(id)
        m.sectionList.jumpToItem = i
        set_selectSection(i)
        set_focusPane("sections")
    else
        set_refreshRows()
    end if
end sub

sub onHide()
    ' PIN grace ends when the screen goes; a refresh started here keeps running in the worker.
    m.authOk = false
    m.tick.control = "stop"
    set_watchGlobals(false)
end sub

' Focus on the screen root goes to the pane that had it.
sub set_onFocusChange()
    if m.top.hasFocus() then set_focusPane(m.pane)
end sub

' ---- look --------------------------------------------------------------------------------------

sub set_paint()
    c = th_colors()
    m.titleLabel.color = c.fg
    m.paneTitle.color = c.fg
    m.paneLead.color = c.fgMuted
    m.divider.color = c.edge
    m.busyScrim.color = c.scrim
end sub

function set_appVersion() as string
    info = CreateObject("roAppInfo")
    if info = invalid then return ""
    return info.GetVersion()
end function

' ---- sections ----------------------------------------------------------------------------------

sub set_buildSections()
    content = CreateObject("roSGNode", "ContentNode")
    for i = 0 to m.sections.Count() - 1
        s = m.sections[i]
        child = content.createChild("ContentNode")
        child.title = s.label
        child.addFields({ kind: "section", icon: s.icon, current: (i = m.sectionIndex), w: 360, h: 72, rev: 0 })
    end for
    m.sectionList.content = content
end sub

sub set_selectSection(i as integer)
    if i < 0 or i >= m.sections.Count() then i = 0
    m.sectionIndex = i
    content = m.sectionList.content
    if content <> invalid then
        for j = 0 to content.getChildCount() - 1
            child = content.getChild(j)
            child.current = (j = i)
            child.rev = child.rev + 1
        end for
    end if
    s = m.sections[i]
    m.paneTitle.text = s.label
    m.paneLead.text = s.lead
    m.rebuild = true
    set_refreshRows()
    set_updateTick()
end sub

sub set_onSectionFocused()
    i = m.sectionList.itemFocused
    if i >= 0 and i <> m.sectionIndex then set_selectSection(i)
end sub

sub set_onSectionSelected()
    set_focusPane("options")
end sub

function set_sectionId() as string
    return m.sections[m.sectionIndex].id
end function

' ---- rows --------------------------------------------------------------------------------------

function set_ctx() as object
    usage = {}
    if set_sectionId() = "data" then usage = st_usage()
    return { syncText: set_refreshText(), busy: m.busy, version: m.version, usage: usage }
end function

' Redraws the open section's rows. The same rows are updated in place (focus stays put); a
' different set keeps focus on the same row id, or the same position when that row went away.
sub set_refreshRows()
    rows = set_rows(set_sectionId(), set_ctx())
    ids = []
    for each r in rows
        ids.Push(r.id)
    end for
    content = m.optionList.content
    same = not m.rebuild and content <> invalid and ids.Count() = m.rowIds.Count()
    if same then
        for i = 0 to ids.Count() - 1
            if ids[i] <> m.rowIds[i] then
                same = false
                exit for
            end if
        end for
    end if
    m.rows = rows
    if same then
        for i = 0 to rows.Count() - 1
            set_fillRow(content.getChild(i), rows[i])
        end for
    else
        focusIndex = 0
        if not m.rebuild and m.rowIds.Count() > 0 and content <> invalid then
            old = m.optionList.itemFocused
            if old >= 0 and old < m.rowIds.Count() then
                focusIndex = old
                oldId = m.rowIds[old]
                for i = 0 to ids.Count() - 1
                    if ids[i] = oldId then focusIndex = i
                end for
            end if
        end if
        content = CreateObject("roSGNode", "ContentNode")
        for each r in rows
            child = content.createChild("ContentNode")
            child.addFields({ kind: "", value: "", on: false, danger: false, icon: "", swatch: "", meter: 0.0, current: false, w: 1208, h: 112, rev: 0 })
            set_fillRow(child, r)
        end for
        m.rowIds = ids
        m.rebuild = false
        m.optionList.content = content
        if rows.Count() > 0 then m.optionList.jumpToItem = u_clamp(focusIndex, 0, rows.Count() - 1)
    end if
    if m.pane = "options" and rows.Count() = 0 then set_focusPane("sections")
    set_updateHints()
end sub

sub set_fillRow(child as object, r as object)
    child.title = r.title
    child.description = r.desc
    child.setFields({ kind: r.kind, value: r.value, on: r.on, danger: r.danger, icon: r.icon, swatch: r.swatch, meter: r.meter })
    child.rev = child.rev + 1
end sub

function set_focusedRow() as dynamic
    i = m.optionList.itemFocused
    if i < 0 or i >= m.rows.Count() then return invalid
    return m.rows[i]
end function

sub set_onOptionFocused()
    set_updateHints()
end sub

sub set_updateHints()
    m.top.hints = set_hints(m.pane, set_focusedRow(), m.rows.Count())
end sub

sub set_focusPane(pane as string)
    if m.busy = "reset" then
        m.busyGroup.setFocus(true)
        return
    end if
    if pane = "options" and m.rows.Count() > 0 then
        m.pane = "options"
        m.optionList.setFocus(true)
    else
        m.pane = "sections"
        m.sectionList.setFocus(true)
    end if
    set_updateHints()
end sub

sub set_onStoreChanged()
    if m.busy = "reset" then return
    set_refreshRows()
    set_updateTick()
end sub

' The wrong-PIN pause counts down on the Parental status row.
sub set_updateTick()
    if set_sectionId() = "parental" and par_retryAfter() > 0 then
        m.tick.control = "start"
    else
        m.tick.control = "stop"
    end if
end sub

sub set_onTick()
    set_refreshRows()
    set_updateTick()
end sub

' ---- keys --------------------------------------------------------------------------------------

function onKeyEvent(key as string, press as boolean) as boolean
    if not press then return false
    if m.busy = "reset" then return true
    if m.pane = "options" then
        if key = "left" or key = "back" then
            set_focusPane("sections")
            return true
        end if
        if key = "rewind" or key = "fastforward" then
            stepBy = 1
            if key = "rewind" then stepBy = -1
            m.optionList.animateToItem = u_pageIndex(m.optionList.itemFocused, stepBy, 6, m.rows.Count())
            return true
        end if
        if key = "options" then
            set_openRowMenu(set_focusedRow())
            return true
        end if
        return false
    end if
    if key = "right" then
        set_focusPane("options")
        return true
    end if
    return false
end function

' ---- row actions -------------------------------------------------------------------------------

sub set_onOptionSelected()
    i = m.optionList.itemSelected
    if i < 0 or i >= m.rows.Count() then return
    row = m.rows[i]
    kind = row.kind
    if kind = "toggle" then
        set_flip(row)
    else if kind = "choice" then
        set_openChoice(row.id)
    else if kind = "lock" then
        set_removeLock(row)
    else if kind = "action" then
        set_action(row.id)
    end if
end sub

sub set_flip(row as object)
    if row.id = "autoLockAdult" then
        set_authorize({ op: "setting", key: row.id, value: not row.on }, set_t("set.pinAuthTitle"), [set_t("set.pinAuth")])
    else
        st_setSetting(row.id, not row.on)
    end if
end sub

sub set_action(id as string)
    if id = "setPin" then
        set_startNewPin(set_t("set.pinChooseTitle"), false)
    else if id = "changePin" then
        set_authorize({ op: "changePin" }, set_t("set.pinCurrentTitle"), [set_t("set.pinCurrent")])
    else if id = "unlock" then
        if par_retryAfter() > 0 then
            nav_toast(par_pinErrorText(), "error")
            return
        end if
        p = par_unlockPrompt("")
        m.flow = { step: "auth", unlock: true, action: { op: "unlocked" }, title: p.title }
        set_askPin(p.title, [set_t("set.unlockDesc")])
    else if id = "lockNow" then
        par_lock()
        m.authOk = false
        nav_toast(set_t("set.lockedNow"), "success")
        set_refreshRows()
    else if id = "turnOff" then
        set_confirm("turnOff", set_t("set.turnOffTitle"), set_t("set.turnOffText"), set_t("set.turnOffButton"))
    else if id = "refresh" then
        set_refreshAll(false)
    else if id = "clearCache" then
        if m.busy <> "" then return
        set_confirm("clearCache", set_t("set.clearCacheTitle"), set_t("set.clearCacheText"), set_t("set.clearCacheButton"))
    else if id = "reset" then
        if m.busy <> "" then return
        set_confirm("reset", set_t("set.resetTitle"), set_t("set.resetText"), set_t("set.resetButton"))
    end if
end sub

' * on a lock row offers to remove it; other rows have nothing more than OK does.
sub set_openRowMenu(row as dynamic)
    if type(row) <> "roAssociativeArray" then return
    if row.kind <> "lock" then return
    menu = CreateObject("roSGNode", "ContextMenu")
    menu.title = row.title
    menu.items = [{ id: "removeLock", label: set_t("set.removeLock") }]
    menu.context = { key: row.key, name: row.title }
    menu.observeField("chosen", "set_onRowMenu")
    nav_showDialog(menu)
end sub

sub set_onRowMenu(event as object)
    if event.getData() <> "removeLock" then return
    ctx = event.getRoSGNode().context
    set_later({ op: "removeLock", row: { key: u_str(ctx.key), title: u_str(ctx.name) } })
end sub

sub set_removeLock(row as object)
    action = { op: "removeLock", key: row.key, name: row.title }
    set_authorize(action, set_t("set.pinRemoveLockTitle"), [set_f("set.pinRemoveLock", { name: row.title })])
end sub

' ---- choices -----------------------------------------------------------------------------------

sub set_openChoice(key as string)
    dlg = CreateObject("roSGNode", "SetChoiceDialog")
    dlg.title = set_choiceTitle(key)
    if key = "accent" then
        dlg.message = set_t("set.choose.accentText")
        m.accentBefore = th_currentAccentId()
        dlg.observeField("focusedId", "set_onAccentPreview")
    end if
    dlg.context = { key: key }
    ' selectedId first: the list then opens on the current value and never previews another.
    dlg.selectedId = u_str(set_get(key))
    dlg.items = set_choices(key)
    dlg.observeField("chosen", "set_onChoice")
    nav_showDialog(dlg)
end sub

' Trying each accent as focus moves over it.
sub set_onAccentPreview(event as object)
    id = event.getData()
    if id <> "" then set_setAccent(id)
end sub

sub set_setAccent(id as string)
    if m.global <> invalid and m.global.hasField("accent") then m.global.accent = id
end sub

sub set_onChoice(event as object)
    dlg = event.getRoSGNode()
    key = u_str(dlg.context.key)
    id = event.getData()
    if key = "accent" then
        if id = "" then
            set_setAccent(m.accentBefore)
        else
            st_setSetting("accent", id)
            set_setAccent(id)
        end if
        return
    end if
    if id = "" or id = u_str(set_get(key)) then return
    if key = "parentalMode" then
        set_later({ op: "authorize", action: { op: "setting", key: key, value: id }, title: set_t("set.pinAuthTitle"), lines: [set_t("set.pinAuth")] })
    else
        st_setSetting(key, id)
    end if
end sub

' ---- confirmations -----------------------------------------------------------------------------

sub set_confirm(what as string, title as string, message as string, confirmLabel as string)
    dlg = CreateObject("roSGNode", "ConfirmDialog")
    dlg.title = title
    dlg.message = message
    dlg.confirmLabel = confirmLabel
    dlg.cancelLabel = str_t("common.cancel")
    dlg.danger = true
    dlg.context = { what: what }
    dlg.observeField("confirmed", "set_onConfirmed")
    nav_showDialog(dlg)
end sub

sub set_onConfirmed(event as object)
    if event.getData() <> true then return
    what = u_str(event.getRoSGNode().context.what)
    if what = "turnOff" then
        set_later({ op: "authorize", action: { op: "turnOff" }, title: set_t("set.pinTurnOffTitle"), lines: [set_t("set.turnOffText")] })
    else if what = "reset" then
        set_later({ op: "authorize", action: { op: "reset" }, title: set_t("set.pinResetTitle"), lines: [set_t("set.pinReset")] })
    else if what = "clearCache" then
        set_later({ op: "clearCache" })
    end if
end sub

' ---- deferred steps ----------------------------------------------------------------------------

' The next step of a flow, run from the callback of the dialog that finished.
sub set_later(todo as object)
    op = todo.op
    if op = "authorize" then
        set_authorize(todo.action, todo.title, todo.lines)
    else if op = "pin" then
        set_onPinStep()
    else if op = "removeLock" then
        set_removeLock(todo.row)
    else if op = "clearCache" then
        set_clearCache()
    end if
end sub

' ---- PIN ---------------------------------------------------------------------------------------

' Runs an action that changes parental settings: straight away while controls are off, unlocked,
' or the PIN was entered on this visit; else after the PIN.
sub set_authorize(action as object, title as string, lines as object)
    if par_isEnabled() and not par_isUnlocked() and not m.authOk then
        if par_retryAfter() > 0 then
            nav_toast(par_pinErrorText(), "error")
            set_refreshRows()
            set_updateTick()
            return
        end if
        m.flow = { step: "auth", action: action, title: title }
        set_askPin(title, lines)
        return
    end if
    set_run(action)
end sub

sub set_run(action as object)
    op = action.op
    if op = "setting" then
        st_setSetting(action.key, action.value)
        nav_toast(set_t("set.saved"), "success")
    else if op = "changePin" then
        set_startNewPin(set_t("set.pinChangeTitle"), true)
    else if op = "turnOff" then
        par_clearPin()
        m.authOk = false
        nav_toast(set_t("set.turnedOff"), "success")
    else if op = "removeLock" then
        st_setLocked(action.key, action.name, false)
        nav_toast(set_f("set.lockRemoved", { name: action.name }), "success")
    else if op = "reset" then
        set_reset()
    else if op = "unlocked" then
        ' The session unlock writes nothing to the Store, so no storeChanged redraws the rows.
        nav_toast(set_t("set.unlocked"), "success")
        set_refreshRows()
    end if
end sub

sub set_startNewPin(title as string, changing as boolean)
    m.flow = { step: "new1", title: title, changing: changing, pin1: "" }
    set_askPin(title, [set_t("set.pinChoose"), set_t("set.pinNoRecovery")])
end sub

sub set_askPin(title as string, lines as object)
    dlg = CreateObject("roSGNode", "PinDialog")
    dlg.title = title
    dlg.message = lines
    m.pinValue = invalid
    dlg.observeField("submitted", "set_onPinSubmitted")
    dlg.observeField("wasClosed", "set_onPinClosed")
    nav_showDialog(dlg)
end sub

sub set_onPinSubmitted(event as object)
    m.pinValue = event.getData()
end sub

sub set_onPinClosed()
    set_later({ op: "pin" })
end sub

' The PIN dialog closed: the PIN in m.pinValue (invalid when canceled) moves m.flow on.
sub set_onPinStep()
    flow = m.flow
    pin = m.pinValue
    m.pinValue = invalid
    if flow = invalid then return
    if not u_isString(pin) then
        m.flow = invalid
        return
    end if
    if flow.step = "auth" then
        if u_bool(flow.unlock) then
            right = par_checkPin(pin)
        else
            right = par_verifyPin(pin)
        end if
        if right then
            m.flow = invalid
            m.authOk = true
            set_run(flow.action)
        else if par_retryAfter() > 0 then
            m.flow = invalid
            nav_toast(par_pinErrorText(), "error")
            set_refreshRows()
            set_updateTick()
        else
            set_askPin(flow.title, [par_pinErrorText()])
        end if
    else if flow.step = "new1" then
        flow.pin1 = pin
        flow.step = "new2"
        lines = [set_t("set.pinAgain")]
        if par_isWeakPin(pin) then lines.Push(set_t("set.pinWeak"))
        set_askPin(set_t("set.pinAgainTitle"), lines)
    else if flow.step = "new2" then
        if pin = flow.pin1 then
            m.flow = invalid
            par_setPin(pin)
            m.authOk = true
            if flow.changing then
                nav_toast(set_t("set.pinChanged"), "success")
            else
                nav_toast(set_t("set.pinSet"), "success")
            end if
        else
            flow.step = "new1"
            flow.pin1 = ""
            set_askPin(flow.title, [set_t("set.pinMismatch")])
        end if
    end if
end sub

' ---- data --------------------------------------------------------------------------------------

' Syncs every source again (force), one request each; the worker runs them in turn.
sub set_refreshAll(quiet as boolean)
    sources = st_sources()
    if sources.Count() = 0 then
        nav_toast(set_t("set.refreshNone"), "info")
        return
    end if
    if m.refreshPending.Count() > 0 then
        if not quiet then nav_toast(set_t("set.refreshRunning"), "info")
        return
    end if
    m.refreshFailed = []
    m.refreshTotal = sources.Count()
    for each s in sources
        reqId = cat_send("sync", { sourceId: s.id, force: true }, m.top, "onSyncDone")
        m.refreshPending[reqId] = u_str(s.name)
    end for
    if not quiet then nav_toast(set_t("set.refreshStarted"), "info")
    set_refreshRows()
end sub

sub onSyncDone(res as object)
    reqId = u_str(res.reqId)
    if not m.refreshPending.DoesExist(reqId) then return
    m.refreshPending.Delete(reqId)
    if not u_bool(res.ok) then m.refreshFailed.Push(res.error)
    if m.refreshPending.Count() = 0 then
        failed = m.refreshFailed.Count()
        if failed = 0 then
            nav_toast(set_t("set.refreshDone"), "success")
        else
            nav_toast(set_f("set.refreshFailed", { count: failed, total: m.refreshTotal, error: str_errorOf(m.refreshFailed[0]) }), "error")
        end if
    end if
    set_refreshRows()
end sub

function set_refreshText() as string
    if m.refreshPending.Count() = 0 then return ""
    progress = invalid
    if m.global <> invalid and m.global.hasField("syncProgress") then progress = m.global.syncProgress
    text = set_syncText(progress, st_sources())
    if text = "" then text = set_t("set.refreshStarted")
    return text
end function

sub set_onSyncProgress()
    if m.refreshPending.Count() > 0 and set_sectionId() = "data" then set_refreshRows()
end sub

sub set_clearCache()
    if m.busy <> "" then return
    m.busy = "clearCache"
    set_refreshRows()
    set_startDataTask("clearCache")
end sub

sub set_startDataTask(op as string)
    task = CreateObject("roSGNode", "SetDataTask")
    task.op = op
    task.observeField("done", "set_onDataDone")
    m.dataTask = task
    task.control = "run"
end sub

sub set_onDataDone()
    m.dataTask = invalid
    if m.busy = "reset" then
        m.busy = ""
        m.busyGroup.visible = false
        m.busySpinner.active = false
        m.top.navigate = { id: "", name: "WelcomeScreen", params: {} }
        return
    end if
    m.busy = ""
    if st_sources().Count() > 0 then
        nav_toast(set_t("set.cleared"), "success")
        set_refreshAll(true)
    else
        nav_toast(set_t("set.clearedNoSources"), "success")
    end if
    set_refreshRows()
end sub

' Forgets everything, then opens the welcome screen once the cache is gone too.
sub set_reset()
    if m.busy <> "" then return
    m.busy = "reset"
    for each reqId in m.refreshPending
        cat_cancel(reqId)
    end for
    m.refreshPending = {}
    m.busySpinner.text = set_t("set.resetting")
    m.busySpinner.active = true
    m.busyGroup.visible = true
    m.busyGroup.setFocus(true)
    m.top.hints = []
    par_lock()
    st_clearAll()
    set_setAccent(u_str(st_getSetting("accent")))
    set_startDataTask("clearCache")
end sub
