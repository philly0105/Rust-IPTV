' PhoneAddScreen (owner: sources): runs PhoneAddTask while open, shows its address and QR code,
' and turns each submission into a saved, synced source.
'
' States (m.state): starting (no address yet), waiting (ready for the phone), syncing (a source
' from the phone is loading), done, failed (the sync failed; the source was taken out again), and
' fatal (the server couldn't run: no network, port busy, too many wrong codes, no sockets).
' Submissions that arrive while one is loading wait in m.queue.
' params: {}; pushed. result on close: { saved: true, sourceId } or {}

sub init()
    c = th_colors()
    m.title = m.top.findNode("title")
    m.steps = m.top.findNode("steps")
    m.address = m.top.findNode("address")
    m.statusBg = m.top.findNode("statusBg")
    m.spinner = m.top.findNode("spinner")
    m.statusIcon = m.top.findNode("statusIcon")
    m.statusTitle = m.top.findNode("statusTitle")
    m.statusText = m.top.findNode("statusText")
    m.progress = m.top.findNode("progress")
    m.queueLabel = m.top.findNode("queueLabel")
    m.buttons = m.top.findNode("buttons")
    m.doneButton = m.top.findNode("doneButton")
    m.anotherButton = m.top.findNode("anotherButton")
    m.remoteButton = m.top.findNode("remoteButton")
    m.privacy = m.top.findNode("privacy")
    m.qrBox = m.top.findNode("qrBox")
    m.qrPlate = m.top.findNode("qrPlate")
    m.qrModules = m.top.findNode("qrModules")
    m.qrSpinner = m.top.findNode("qrSpinner")

    th_font(m.title, "headline", true)
    th_font(m.address, "headline", true)
    th_font(m.statusTitle, "title", true)
    th_font(m.statusText, "body", false)
    th_font(m.queueLabel, "caption", false)
    th_font(m.privacy, "caption", false)
    m.title.color = c.fg
    m.address.color = c.accent
    m.statusBg.blendColor = c.surface2
    m.statusTitle.color = c.fg
    m.statusText.color = c.fgMuted
    m.queueLabel.color = c.fgSubtle
    m.privacy.color = c.fgSubtle
    m.title.text = src_t("phone.title")
    m.privacy.text = src_t("phone.privacy")
    m.doneButton.text = src_t("editor.done")
    m.anotherButton.text = src_t("phone.another")
    m.remoteButton.text = src_t("phone.useRemote")
    pa_drawSteps()

    m.doneButton.observeField("selected", "pa_onDone")
    m.anotherButton.observeField("selected", "pa_onAnother")
    m.remoteButton.observeField("selected", "pa_onRemote")
    m.top.observeField("focusedChild", "onFocusChange")

    m.task = invalid
    m.state = ""
    m.queue = []
    m.current = invalid
    m.savedId = ""
    m.syncReq = ""
    m.leaving = false
    pa_setState("starting")
end sub

' The three numbered steps.
sub pa_drawSteps()
    c = th_colors()
    y = 0
    for i = 1 to 3
        row = m.steps.createChild("Group")
        row.translation = [0, y]
        plate = row.createChild("Poster")
        plate.uri = th_image("pill")
        plate.width = 44
        plate.height = 44
        plate.blendColor = c.surface3
        num = row.createChild("Label")
        th_font(num, "body", true)
        num.text = i.ToStr()
        num.color = c.fg
        num.width = 44
        num.height = 44
        num.horizAlign = "center"
        num.vertAlign = "center"
        text = row.createChild("Label")
        th_font(text, "body", false)
        text.text = src_t("phone.step" + i.ToStr())
        text.color = c.fgMuted
        text.translation = [64, 6]
        text.width = 976
        y = y + 64
    end for
end sub

sub onShow(params as object)
    m.global.observeFieldScoped("syncProgress", "pa_onProgress")
    if m.task = invalid then pa_startServer()
    if u_aa(params).returning <> true then pa_focusDefault()
end sub

sub onHide()
    m.global.unobserveFieldScoped("syncProgress")
    pa_stopServer()
    if m.state = "syncing" then m.leaving = true
end sub

sub onFocusChange()
    if m.top.hasFocus() then pa_focusDefault()
end sub

' The first visible button; with none (while a submission syncs) the screen root, so a hidden
' button never keeps focus and OK does nothing until one shows again.
sub pa_focusDefault()
    for each b in [m.doneButton, m.remoteButton, m.anotherButton]
        if b.visible then
            b.setFocus(true)
            return
        end if
    end for
    if not m.top.hasFocus() then m.top.setFocus(true)
end sub

' ---- server ------------------------------------------------------------------------------------

sub pa_startServer()
    m.task = CreateObject("roSGNode", "PhoneAddTask")
    m.task.observeField("address", "pa_onAddress")
    m.task.observeField("qr", "pa_onQr")
    m.task.observeField("submitted", "pa_onSubmitted")
    m.task.observeField("error", "pa_onServerError")
    m.address.text = ""
    m.qrBox.visible = true
    m.qrModules.removeChildrenIndex(m.qrModules.getChildCount(), 0)
    m.qrSpinner.active = true
    if m.state = "" or m.state = "fatal" then pa_setState("starting")
    m.task.control = "run"
end sub

sub pa_stopServer()
    if m.task = invalid then return
    for each f in ["address", "qr", "submitted", "error"]
        m.task.unobserveField(f)
    end for
    m.task.shutdown = true
    m.task.control = "stop"
    m.task = invalid
end sub

sub pa_onAddress()
    if m.task = invalid then return
    m.address.text = m.task.address
    if m.state = "starting" then pa_setState("waiting")
end sub

sub pa_onQr()
    if m.task = invalid then return
    pa_drawQr(m.task.qr)
end sub

' Draws the code as one rectangle per run of dark modules on a white plate with a four-module
' quiet zone.
sub pa_drawQr(qr as dynamic)
    m.qrModules.removeChildrenIndex(m.qrModules.getChildCount(), 0)
    m.qrSpinner.active = false
    if type(qr) <> "roAssociativeArray" then return
    size = u_num(qr.size)
    rows = u_arr(qr.rows)
    if size <= 0 or rows.Count() <> size then return
    px = 560 \ (size + 8)
    total = px * (size + 8)
    m.qrPlate.width = total
    m.qrPlate.height = total
    offset = (560 - total) / 2
    m.qrPlate.translation = [offset, offset]
    origin = offset + px * 4
    for y = 0 to size - 1
        row = rows[y]
        x = 0
        while x < size
            if Mid(row, x + 1, 1) = "1" then
                start = x
                while x < size and Mid(row, x + 1, 1) = "1"
                    x = x + 1
                end while
                r = m.qrModules.createChild("Rectangle")
                r.color = "0x000000FF"
                r.translation = [origin + start * px, origin + y * px]
                r.width = (x - start) * px
                r.height = px
            else
                x = x + 1
            end if
        end while
    end for
end sub

sub pa_onServerError()
    if m.task = invalid then return
    code = m.task.error
    if code = "" then return
    key = "phone." + code
    text = src_t(key)
    if text = key then text = src_t("phone.unsupported")
    m.fatalText = text
    pa_stopServer()
    m.qrSpinner.active = false
    m.qrBox.visible = false
    m.address.text = ""
    if m.state = "syncing" then return
    pa_setState("fatal")
end sub

' ---- submissions -------------------------------------------------------------------------------

sub pa_onSubmitted()
    if m.task = invalid then return
    s = m.task.submitted
    if type(s) <> "roAssociativeArray" then return
    m.queue.Push(s)
    if m.state = "syncing" then
        pa_showQueue()
        pa_report(s.sid, "received", src_f("phone.queued", { n: m.queue.Count() }))
        return
    end if
    pa_next()
end sub

' Saves the next submission and starts its sync.
sub pa_next()
    if m.queue.Count() = 0 then return
    item = m.queue.Shift()
    pa_showQueue()
    source = mdl_newSource(u_str(item.type))
    for each k in ["name", "url", "epgUrl", "userAgent", "server", "username", "password", "portal", "mac"]
        v = item.Lookup(k)
        if u_isString(v) then source[k] = v
    end for
    m.current = { source: source, sid: u_num(item.sid) }
    if not st_saveSource(source) then
        m.current.saved = false
        pa_fail(src_saveFailedText(st_isFull()))
        return
    end if
    m.current.saved = true
    pa_setState("syncing")
    pa_report(m.current.sid, "syncing", src_f("phone.loading", { name: source.name }))
    m.syncReq = cat_send("sync", { sourceId: source.id, force: true }, m.top, "onSyncDone")
end sub

sub onSyncDone(res as object)
    if m.current = invalid or res.reqId <> m.syncReq then return
    m.syncReq = ""
    source = m.current.source
    if res.ok then
        m.savedId = source.id
        counts = u_aa(u_aa(res.data).counts)
        m.doneText = src_countsText(counts)
        if m.leaving then nav_toast(src_f("editor.ok", { name: source.name }), "success")
        pa_report(m.current.sid, "done", src_f("phone.done", { name: source.name }) + ": " + m.doneText)
        pa_setState("done")
    else
        text = src_errorFor(source.type, u_str(u_aa(res.error).code), src_sourceHost(source))
        if m.leaving then
            ' Gone from this screen: keep the source (Sources shows the failed update) and say so.
            m.savedId = source.id
            nav_toast(src_f("phone.failed", { name: source.name }) + ". " + text, "error")
        else
            st_deleteSource(source.id)
            cat_post("forget", { sourceId: source.id })
        end if
        pa_fail(text)
    end if
    if m.queue.Count() > 0 and not m.leaving then pa_next()
end sub

sub pa_fail(text as string)
    m.failText = text
    if m.current <> invalid then pa_report(m.current.sid, "error", text)
    pa_setState("failed")
end sub

' Tells the phone's "Sent" page what happened to its submission.
sub pa_report(sid as integer, state as string, text as string)
    if m.task = invalid then return
    m.task.status = { sid: sid, state: state, text: text }
end sub

sub pa_onProgress()
    if m.state <> "syncing" or m.current = invalid then return
    p = m.global.syncProgress
    if type(p) <> "roAssociativeArray" or u_str(p.sourceId) <> m.current.source.id then return
    line = src_progressText(p)
    m.statusText.text = line
    m.progress.progress = src_progressFraction(p)
    pa_report(m.current.sid, "syncing", line)
end sub

sub pa_showQueue()
    if m.queue.Count() > 0 then
        m.queueLabel.text = src_f("phone.queued", { n: m.queue.Count() })
    else
        m.queueLabel.text = ""
    end if
end sub

' ---- state -------------------------------------------------------------------------------------

sub pa_setState(state as string)
    m.state = state
    c = th_colors()
    name = ""
    if m.current <> invalid then name = m.current.source.name
    spin = state = "starting" or state = "waiting" or state = "syncing"
    m.spinner.active = spin
    m.statusIcon.visible = not spin
    m.progress.visible = state = "syncing"
    m.doneButton.visible = state = "done"
    m.anotherButton.visible = state = "done" or state = "failed"
    m.remoteButton.visible = state = "starting" or state = "waiting" or state = "failed" or state = "fatal"
    x = 0
    for each b in [m.doneButton, m.anotherButton, m.remoteButton]
        if b.visible then
            b.translation = [x, 0]
            x = x + b.width + 24
        end if
    end for
    if state = "starting" then
        m.statusTitle.text = src_t("phone.starting")
        m.statusText.text = ""
    else if state = "waiting" then
        m.statusTitle.text = src_t("phone.waiting")
        m.statusText.text = src_t("phone.step3")
    else if state = "syncing" then
        m.statusTitle.text = src_f("phone.loading", { name: name })
        m.statusText.text = src_progressText({ stage: "connect" })
        m.progress.progress = 0
    else if state = "done" then
        m.statusIcon.uri = th_icon("check")
        m.statusIcon.blendColor = c.success
        m.statusTitle.text = src_f("phone.done", { name: name })
        m.statusText.text = u_str(m.doneText)
    else if state = "failed" then
        m.statusIcon.uri = th_icon("alert")
        m.statusIcon.blendColor = c.danger
        m.statusTitle.text = src_f("phone.failed", { name: name })
        m.statusText.text = u_str(m.failText)
    else if state = "fatal" then
        m.statusIcon.uri = th_icon("alert")
        m.statusIcon.blendColor = c.danger
        m.statusTitle.text = src_t("phone.title")
        m.statusText.text = u_str(m.fatalText)
    end if
    pa_hints()
    if m.top.isInFocusChain() then
        focusLost = true
        for each b in [m.doneButton, m.anotherButton, m.remoteButton]
            if b.visible and b.isInFocusChain() then focusLost = false
        end for
        ' Also when focus sits on the root while a button just showed.
        if focusLost then pa_focusDefault()
    end if
end sub

sub pa_hints()
    hints = []
    if m.remoteButton.visible or m.doneButton.visible or m.anotherButton.visible then hints.Push(nav_hint(str_t("hint.ok"), str_t("hint.select")))
    if m.state = "syncing" then
        hints.Push(nav_hint(str_t("hint.back"), src_t("hint.leave")))
    else
        hints.Push(nav_hint(str_t("hint.back"), str_t("common.close")))
    end if
    m.top.hints = hints
end sub

' ---- buttons and keys --------------------------------------------------------------------------

' Buttons act only while shown: a hidden one can still hold focus for a moment.
sub pa_onDone()
    if not m.doneButton.visible then return
    pa_leave()
end sub

sub pa_onAnother()
    if not m.anotherButton.visible then return
    m.current = invalid
    if m.task = invalid then
        pa_startServer()
    else
        pa_setState("waiting")
    end if
end sub

' The keyboard instead: the editor takes this screen's place, so Back from it returns to where
' Add from phone was opened.
sub pa_onRemote()
    if not m.remoteButton.visible then return
    nav_replace("SourceEditorScreen", {})
end sub

sub pa_leave()
    if m.state = "syncing" and m.current <> invalid then
        m.leaving = true
        nav_toast(src_f("editor.keepRunning", { name: m.current.source.name }), "info")
        nav_close({ saved: true, sourceId: m.current.source.id })
        return
    end if
    if m.savedId <> "" then
        nav_close({ saved: true, sourceId: m.savedId })
    else
        nav_close({})
    end if
end sub

function onKeyEvent(key as string, press as boolean) as boolean
    if not press then return false
    if key = "back" then
        pa_leave()
        return true
    end if
    if key = "left" or key = "right" then
        visible = []
        for each b in [m.doneButton, m.anotherButton, m.remoteButton]
            if b.visible then visible.Push(b)
        end for
        for i = 0 to visible.Count() - 1
            if visible[i].isInFocusChain() then
                j = i - 1
                if key = "right" then j = i + 1
                if j >= 0 and j < visible.Count() then visible[j].setFocus(true)
                exit for
            end if
        end for
        return true
    end if
    if key = "up" or key = "down" then return true
    return false
end function
