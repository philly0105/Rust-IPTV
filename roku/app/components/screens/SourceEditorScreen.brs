' SourceEditorScreen (owner: sources): add or edit a source with the remote.
'
' Steps (m.step): "type" (the picker, new sources only), "fields" (a SourceFieldRow per field and
' the Test and save / Cancel buttons), "testing" (the sync runs; progress panel), "ok" and
' "failed" (its result). The source under test is saved before the sync, because the Catalog
' worker syncs saved sources only; a failed sync puts the store back (deletes a new source,
' restores an edited one) unless the person picks "Save anyway".
'
' The keyboard (KeyboardDialog) and the dialogs return focus through MainScene when they close,
' so moves that must happen after that (to the next field, an Xtream offer) wait for deferTimer.
' params: { sourceId } to edit, { type } for a new source of a type, {} for the type picker.
' result on close: { saved: true, sourceId } or {}

sub init()
    c = th_colors()
    m.title = m.top.findNode("title")
    m.subtitle = m.top.findNode("subtitle")
    m.picker = m.top.findNode("picker")
    m.cards = [m.top.findNode("cardM3u"), m.top.findNode("cardXtream"), m.top.findNode("cardStalker")]
    m.phoneButton = m.top.findNode("phoneButton")
    m.form = m.top.findNode("form")
    m.rowsGroup = m.top.findNode("rows")
    m.formButtons = m.top.findNode("formButtons")
    m.saveButton = m.top.findNode("saveButton")
    m.cancelButton = m.top.findNode("cancelButton")
    m.formMessage = m.top.findNode("formMessage")
    m.asideBg = m.top.findNode("asideBg")
    m.asideIcon = m.top.findNode("asideIcon")
    m.asideTitle = m.top.findNode("asideTitle")
    m.asideText = m.top.findNode("asideText")
    m.asideTip = m.top.findNode("asideTip")
    m.overlay = m.top.findNode("overlay")
    m.scrim = m.top.findNode("scrim")
    m.panel = m.top.findNode("panel")
    m.spinner = m.top.findNode("spinner")
    m.overlayIcon = m.top.findNode("overlayIcon")
    m.overlayTitle = m.top.findNode("overlayTitle")
    m.overlayText = m.top.findNode("overlayText")
    m.overlayProgress = m.top.findNode("overlayProgress")
    m.overlayHint = m.top.findNode("overlayHint")
    m.okButton = m.top.findNode("okButton")
    m.fixButton = m.top.findNode("fixButton")
    m.anywayButton = m.top.findNode("anywayButton")
    m.deferTimer = m.top.findNode("deferTimer")

    th_font(m.title, "headline", true)
    th_font(m.subtitle, "body", false)
    th_font(m.formMessage, "body", false)
    th_font(m.asideTitle, "title", true)
    th_font(m.asideText, "body", false)
    th_font(m.asideTip, "caption", false)
    th_font(m.overlayTitle, "title", true)
    th_font(m.overlayText, "body", false)
    th_font(m.overlayHint, "caption", false)
    m.title.color = c.fg
    m.subtitle.color = c.fgMuted
    m.formMessage.color = c.danger
    m.asideBg.blendColor = c.surface
    m.asideIcon.blendColor = c.accent
    m.asideTitle.color = c.fg
    m.asideText.color = c.fgMuted
    m.asideTip.color = c.fgSubtle
    m.scrim.color = c.scrim
    m.panel.blendColor = c.surface2
    m.overlayTitle.color = c.fg
    m.overlayText.color = c.fgMuted
    m.overlayHint.color = c.fgSubtle

    types = src_addableTypes()
    for i = 0 to 2
        card = m.cards[i]
        card.id = "card-" + types[i]
        card.icon = src_typeIcon(types[i])
        card.title = src_typeLabel(types[i])
        card.text = src_t("typeHint." + types[i])
        card.observeField("selected", "se_onCard")
    end for
    m.phoneButton.text = src_t("sources.addPhone")
    m.saveButton.text = src_t("editor.save")
    m.cancelButton.text = src_t("editor.cancel")
    m.okButton.text = src_t("editor.done")
    m.fixButton.text = src_t("editor.fix")
    m.anywayButton.text = src_t("editor.saveAnyway")
    m.phoneButton.observeField("selected", "se_onPhone")
    m.saveButton.observeField("selected", "se_save")
    m.cancelButton.observeField("selected", "se_back")
    m.okButton.observeField("selected", "se_onOk")
    m.fixButton.observeField("selected", "se_onFix")
    m.anywayButton.observeField("selected", "se_onSaveAnyway")
    m.deferTimer.observeField("fire", "se_onDefer")
    m.top.observeField("focusedChild", "onFocusChange")

    m.step = ""
    m.type = ""
    m.values = {}
    m.initial = {}
    m.errors = {}
    m.original = invalid
    m.fromPicker = false
    m.draftId = ""
    m.rows = []
    m.pending = invalid
    m.syncReq = ""
    m.leaving = false
    m.deferred = invalid
    m.failField = ""
    m.lastCard = 0
end sub

sub onShow(params as object)
    m.global.observeFieldScoped("syncProgress", "se_onProgress")
    p = u_aa(params)
    if p.returning = true then return
    id = u_str(p.sourceId)
    if id <> "" then
        s = st_source(id)
        if s = invalid then
            nav_toast(str_errorText("notFound"), "error")
            nav_close({})
            return
        end if
        m.original = s
        m.type = u_str(s.type)
        m.values = {}
        for each f in src_fields(m.type)
            m.values[f.id] = u_text(s.Lookup(f.id))
        end for
        m.initial = u_copy(m.values)
        m.title.text = src_f("editor.titleEdit", { name: u_str(s.name) })
        se_showForm()
        return
    end if
    m.title.text = src_t("editor.titleNew")
    t = u_str(p.type)
    known = false
    for each a in src_addableTypes()
        if a = t then known = true
    end for
    if known then
        se_startType(t)
    else
        m.fromPicker = true
        se_showPicker()
    end if
end sub

sub onHide()
    m.global.unobserveFieldScoped("syncProgress")
    m.deferTimer.control = "stop"
end sub

sub onFocusChange()
    if m.top.hasFocus() then se_focusDefault()
end sub

sub se_focusDefault()
    if m.step = "type" then
        m.cards[m.lastCard].setFocus(true)
    else if m.step = "fields" then
        if m.rows.Count() > 0 then m.rows[0].node.setFocus(true)
    else if m.step = "ok" then
        m.okButton.setFocus(true)
    else if m.step = "failed" then
        m.fixButton.setFocus(true)
    else
        m.overlay.setFocus(true)
    end if
end sub

' ---- type picker -------------------------------------------------------------------------------

sub se_showPicker()
    m.step = "type"
    m.picker.visible = true
    m.form.visible = false
    m.overlay.visible = false
    m.subtitle.text = src_t("editor.pickType")
    for i = 0 to 2
        if src_addableTypes()[i] = m.type then m.lastCard = i
    end for
    m.cards[m.lastCard].setFocus(true)
    m.top.hints = [nav_hint(str_t("hint.ok"), src_t("hint.choose")), nav_hint(str_t("hint.back"), str_t("common.cancel"))]
end sub

sub se_onCard(event as object)
    t = Mid(event.getRoSGNode().id, 6)
    if t <> m.type or m.values.Count() = 0 then
        se_startType(t)
    else
        se_showForm()
    end if
end sub

sub se_onPhone()
    nav_replace("PhoneAddScreen", {})
end sub

sub se_startType(t as string)
    m.type = t
    m.values = {}
    for each f in src_fields(t)
        m.values[f.id] = ""
    end for
    m.initial = u_copy(m.values)
    m.errors = {}
    se_showForm()
end sub

' ---- fields ------------------------------------------------------------------------------------

sub se_showForm()
    m.step = "fields"
    m.picker.visible = false
    m.overlay.visible = false
    m.form.visible = true
    m.subtitle.text = src_typeLabel(m.type)
    m.asideIcon.uri = th_icon(src_typeIcon(m.type))
    m.asideTitle.text = src_typeLabel(m.type)
    m.asideText.text = src_t("typeHint." + m.type)
    if m.original <> invalid then
        m.asideTip.text = src_t("editor.tipEdit")
    else
        m.asideTip.text = src_t("editor.tipNew")
    end if
    se_buildRows()
    m.rows[0].node.setFocus(true)
    m.top.hints = [nav_hint(str_t("hint.ok"), src_t("hint.type")), nav_hint(str_t("hint.play"), src_t("editor.save")), nav_hint(str_t("hint.back"), str_t("common.cancel"))]
end sub

sub se_buildRows()
    m.rowsGroup.removeChildrenIndex(m.rowsGroup.getChildCount(), 0)
    m.rows = []
    y = 0
    for each f in src_fields(m.type)
        row = m.rowsGroup.createChild("SourceFieldRow")
        row.id = f.id
        row.width = 1080
        row.translation = [0, y]
        row.label = f.label
        row.hint = f.hint
        row.observeField("selected", "se_onRowSelected")
        m.rows.Push({ field: f, node: row })
        y = y + 132
    end for
    m.formButtons.translation = [96, 180 + y + 12]
    m.formMessage.translation = [96, 180 + y + 100]
    se_refreshRows()
end sub

' Redraws every row's value, error and warning.
sub se_refreshRows()
    check = src_validate(m.type, m.values)
    for each r in m.rows
        id = r.field.id
        v = u_str(m.values.Lookup(id))
        r.node.placeholder = v = ""
        if v = "" and id = "name" then
            suggested = src_suggestName(u_str(m.values.Lookup(src_addressField(m.type))))
            if suggested <> "" then
                r.node.value = suggested
            else
                r.node.value = src_fieldDisplay(r.field, "")
            end if
        else
            r.node.value = src_fieldDisplay(r.field, v)
        end if
        err = m.errors.Lookup(id)
        if u_isString(err) then
            r.node.error = src_errorMessage(err)
        else
            r.node.error = ""
        end if
        warn = check.warnings.Lookup(id)
        if u_isString(warn) then
            r.node.warning = src_warningMessage(warn)
        else
            r.node.warning = ""
        end if
    end for
    if m.errors.Count() > 0 then
        m.formMessage.text = src_t("editor.checkFields")
    else
        m.formMessage.text = ""
    end if
end sub

function se_field(id as string) as dynamic
    for each r in m.rows
        if r.field.id = id then return r.field
    end for
    return invalid
end function

function se_rowIndex(id as string) as integer
    for i = 0 to m.rows.Count() - 1
        if m.rows[i].field.id = id then return i
    end for
    return -1
end function

sub se_onRowSelected(event as object)
    id = event.getRoSGNode().id
    f = se_field(id)
    if f = invalid then return
    dlg = CreateObject("roSGNode", "KeyboardDialog")
    dlg.title = f.label
    dlg.message = [f.hint]
    dlg.text = src_keyboardStart(id, u_str(m.values.Lookup(id)))
    dlg.secure = f.secure
    dlg.context = { field: id }
    dlg.observeField("submitted", "se_onTyped")
    nav_showDialog(dlg)
end sub

' A value typed on the keyboard. Never logged.
sub se_onTyped(event as object)
    dlg = event.getRoSGNode()
    id = u_str(u_aa(dlg.context).field)
    typed = event.getData()
    smart = src_smartInput(m.type, id, typed)
    if smart.kind = "xtream" and m.type = "xtream" then
        m.values.server = smart.server
        m.values.username = smart.username
        m.values.password = smart.password
        for each k in ["server", "username", "password"]
            m.errors.Delete(k)
        end for
        nav_toast(src_t("editor.filledFromLink"), "success")
        se_defer({ focus: "name" })
    else if smart.kind = "xtream" then
        m.values[id] = src_clean(typed)
        m.errors.Delete(id)
        m.link = smart
        se_defer({ offerXtream: true })
    else
        m.values[id] = smart.value
        m.errors.Delete(id)
        se_defer({ focusAfter: id })
    end if
    se_refreshRows()
end sub

sub se_defer(action as object)
    m.deferred = action
    m.deferTimer.control = "stop"
    m.deferTimer.control = "start"
end sub

sub se_onDefer()
    a = m.deferred
    m.deferred = invalid
    if type(a) <> "roAssociativeArray" or m.step <> "fields" then return
    if a.offerXtream = true then
        dlg = CreateObject("roSGNode", "ConfirmDialog")
        dlg.title = src_t("editor.xtreamLinkTitle")
        dlg.message = src_t("editor.xtreamLinkBody")
        dlg.confirmLabel = src_t("editor.xtreamLinkYes")
        dlg.cancelLabel = src_t("editor.xtreamLinkNo")
        dlg.observeField("confirmed", "se_onSwitchToXtream")
        nav_showDialog(dlg)
    else if u_isString(a.focus) then
        se_focusField(a.focus)
    else if u_isString(a.focusAfter) then
        i = se_rowIndex(a.focusAfter)
        if i >= 0 and i + 1 < m.rows.Count() then
            m.rows[i + 1].node.setFocus(true)
        else
            m.saveButton.setFocus(true)
        end if
    end if
end sub

sub se_focusField(id as string)
    if id = "save" then
        m.saveButton.setFocus(true)
        return
    end if
    i = se_rowIndex(id)
    if i < 0 then i = 0
    m.rows[i].node.setFocus(true)
end sub

sub se_onSwitchToXtream(event as object)
    link = m.link
    m.link = invalid
    if event.getData() <> true or type(link) <> "roAssociativeArray" then
        se_defer({ focusAfter: "url" })
        return
    end if
    name = u_str(m.values.name)
    se_startType("xtream")
    m.values.server = link.server
    m.values.username = link.username
    m.values.password = link.password
    m.values.name = name
    se_refreshRows()
    se_defer({ focus: "name" })
end sub

' true when a field differs from how the screen opened.
function se_isDirty() as boolean
    for each k in m.values
        if u_str(m.values[k]) <> u_str(m.initial.Lookup(k)) then return true
    end for
    return false
end function

' ---- save --------------------------------------------------------------------------------------

sub se_save()
    if m.step <> "fields" then return
    r = src_validate(m.type, m.values)
    if not r.ok then
        m.errors = r.errors
        se_refreshRows()
        for each row in m.rows
            if m.errors.DoesExist(row.field.id) then
                row.node.setFocus(true)
                exit for
            end if
        end for
        return
    end if
    m.errors = {}
    se_refreshRows()
    if m.original <> invalid and m.original.type = m.type then
        base = m.original
    else if m.original <> invalid then
        ' A playlist switched to Xtream: the same id, none of the playlist's fields.
        base = mdl_newSource(m.type)
        base.id = m.original.id
    else
        base = mdl_newSource(m.type)
        if m.draftId = "" then m.draftId = base.id
        base.id = m.draftId
    end if
    source = src_applyValues(base, r.values)
    source.type = m.type
    m.pending = source

    if m.original <> invalid and not src_needsSync(m.original, source) then
        if not st_saveSource(source) then
            se_showResult(false, src_saveFailedText(st_isFull()), false)
            return
        end if
        nav_toast(src_f("editor.saved", { name: source.name }), "success")
        nav_close({ saved: true, sourceId: source.id })
        return
    end if
    if not st_saveSource(source) then
        se_showResult(false, src_saveFailedText(st_isFull()), false)
        return
    end if
    se_showTesting()
    m.syncReq = cat_send("sync", { sourceId: source.id, force: true }, m.top, "onSyncDone")
end sub

sub se_showTesting()
    m.step = "testing"
    m.overlay.visible = true
    m.spinner.active = true
    m.overlayIcon.visible = false
    m.overlayTitle.text = src_f("editor.testing", { name: m.pending.name })
    m.overlayText.text = src_progressText({ stage: "connect" })
    m.overlayProgress.visible = true
    m.overlayProgress.progress = 0
    m.overlayHint.text = src_t("editor.testingHint")
    m.okButton.visible = false
    m.fixButton.visible = false
    m.anywayButton.visible = false
    m.overlay.setFocus(true)
    m.top.hints = [nav_hint(str_t("hint.back"), src_t("hint.leave"))]
end sub

sub se_onProgress()
    if m.step <> "testing" or m.pending = invalid then return
    p = m.global.syncProgress
    if type(p) <> "roAssociativeArray" or u_str(p.sourceId) <> m.pending.id then return
    m.overlayText.text = src_progressText(p)
    m.overlayProgress.progress = src_progressFraction(p)
end sub

sub onSyncDone(res as object)
    if res.reqId <> m.syncReq or m.pending = invalid then return
    m.syncReq = ""
    source = m.pending
    code = u_str(u_aa(res.error).code)
    if m.leaving then
        if res.ok then
            nav_toast(src_f("editor.ok", { name: source.name }), "success")
        else
            nav_toast(src_f("editor.failed", { name: source.name }) + ". " + src_errorFor(source.type, code, src_sourceHost(source)), "error")
        end if
        return
    end if
    if res.ok then
        se_showResult(true, src_countsText(u_aa(u_aa(res.data).counts)), false)
        return
    end if
    ' Put the store back the way it was; "Save anyway" saves it again.
    if m.original <> invalid then
        st_saveSource(m.original)
    else
        st_deleteSource(source.id)
        cat_post("forget", { sourceId: source.id })
    end if
    m.failField = src_fieldForError(source.type, code)
    se_showResult(false, src_errorFor(source.type, code, src_sourceHost(source)), true)
end sub

sub se_showResult(success as boolean, text as string, canSaveAnyway as boolean)
    c = th_colors()
    m.overlay.visible = true
    m.spinner.active = false
    m.overlayIcon.visible = true
    m.overlayProgress.visible = false
    m.overlayHint.text = ""
    m.overlayText.text = text
    name = ""
    if m.pending <> invalid then name = m.pending.name
    if success then
        m.step = "ok"
        m.overlayIcon.uri = th_icon("check")
        m.overlayIcon.blendColor = c.success
        m.overlayTitle.text = src_f("editor.ok", { name: name })
        m.okButton.visible = true
        m.fixButton.visible = false
        m.anywayButton.visible = false
        m.okButton.setFocus(true)
        m.top.hints = [nav_hint(str_t("hint.ok"), src_t("editor.done"))]
    else
        m.step = "failed"
        m.overlayIcon.uri = th_icon("alert")
        m.overlayIcon.blendColor = c.danger
        m.overlayTitle.text = src_f("editor.failed", { name: name })
        m.okButton.visible = false
        m.fixButton.visible = true
        m.anywayButton.visible = canSaveAnyway
        m.anywayButton.translation = [m.fixButton.width + 24, 0]
        m.fixButton.setFocus(true)
        m.top.hints = [nav_hint(str_t("hint.ok"), str_t("hint.select")), nav_hint(str_t("hint.back"), src_t("editor.fix"))]
    end if
end sub

sub se_onOk()
    nav_close({ saved: true, sourceId: m.pending.id })
end sub

sub se_onFix()
    se_showForm()
    if m.failField <> "" then se_focusField(m.failField)
end sub

sub se_onSaveAnyway()
    if m.pending = invalid then return
    if not st_saveSource(m.pending) then
        nav_toast(src_saveFailedText(st_isFull()), "error")
        return
    end if
    nav_toast(src_f("editor.saved", { name: m.pending.name }), "success")
    nav_close({ saved: true, sourceId: m.pending.id })
end sub

' ---- back and keys -----------------------------------------------------------------------------

' Back from the fields: ask first when something was typed; a new source goes back to the picker.
sub se_back()
    if m.step = "testing" then
        m.leaving = true
        nav_toast(src_f("editor.keepRunning", { name: m.pending.name }), "info")
        nav_close({ saved: true, sourceId: m.pending.id })
        return
    end if
    if m.step = "ok" then
        se_onOk()
        return
    end if
    if m.step = "failed" then
        se_onFix()
        return
    end if
    if m.step = "fields" and se_isDirty() then
        dlg = CreateObject("roSGNode", "ConfirmDialog")
        dlg.title = src_t("editor.discardTitle")
        dlg.message = src_t("editor.discardBody")
        dlg.confirmLabel = src_t("editor.discard")
        dlg.cancelLabel = src_t("editor.keepEditing")
        dlg.danger = true
        dlg.observeField("confirmed", "se_onDiscard")
        nav_showDialog(dlg)
        return
    end if
    if m.step = "fields" and m.fromPicker then
        se_showPicker()
        return
    end if
    nav_close({})
end sub

sub se_onDiscard(event as object)
    if event.getData() = true then nav_close({})
end sub

function onKeyEvent(key as string, press as boolean) as boolean
    if not press then return false
    if key = "back" then
        se_back()
        return true
    end if
    if m.step = "type" then return se_pickerKey(key)
    if m.step = "fields" then return se_fieldsKey(key)
    if m.step = "ok" or m.step = "failed" then
        if key = "left" and m.anywayButton.isInFocusChain() then m.fixButton.setFocus(true)
        if key = "right" and m.fixButton.isInFocusChain() and m.anywayButton.visible then m.anywayButton.setFocus(true)
    end if
    ' Nothing behind the panel reacts while it is up.
    return true
end function

function se_pickerKey(key as string) as boolean
    if m.phoneButton.isInFocusChain() then
        if key = "up" then m.cards[m.lastCard].setFocus(true)
        return key = "up" or key = "down" or key = "left" or key = "right"
    end if
    for i = 0 to 2
        if m.cards[i].isInFocusChain() then m.lastCard = i
    end for
    if key = "left" and m.lastCard > 0 then
        m.lastCard = m.lastCard - 1
        m.cards[m.lastCard].setFocus(true)
    else if key = "right" and m.lastCard < 2 then
        m.lastCard = m.lastCard + 1
        m.cards[m.lastCard].setFocus(true)
    else if key = "down" then
        m.phoneButton.setFocus(true)
    end if
    return key = "up" or key = "down" or key = "left" or key = "right"
end function

function se_fieldsKey(key as string) as boolean
    if key = "play" then
        se_save()
        return true
    end if
    onButtons = m.saveButton.isInFocusChain() or m.cancelButton.isInFocusChain()
    if onButtons then
        if key = "up" then
            m.rows[m.rows.Count() - 1].node.setFocus(true)
        else if key = "right" and m.saveButton.isInFocusChain() then
            m.cancelButton.setFocus(true)
        else if key = "left" and m.cancelButton.isInFocusChain() then
            m.saveButton.setFocus(true)
        end if
        return key = "up" or key = "down" or key = "left" or key = "right"
    end if
    current = -1
    for i = 0 to m.rows.Count() - 1
        if m.rows[i].node.isInFocusChain() then current = i
    end for
    if key = "up" and current > 0 then
        m.rows[current - 1].node.setFocus(true)
    else if key = "down" then
        if current + 1 < m.rows.Count() then
            m.rows[current + 1].node.setFocus(true)
        else
            m.saveButton.setFocus(true)
        end if
    else if key = "rewind" then
        m.rows[0].node.setFocus(true)
    else if key = "fastforward" then
        m.saveButton.setFocus(true)
    end if
    return key = "up" or key = "down" or key = "left" or key = "right" or key = "rewind" or key = "fastforward"
end function
