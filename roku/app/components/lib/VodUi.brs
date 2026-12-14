' VodUi.brs (prefix vod_, owner: vod): render-thread helpers the three VOD screens share: the
' options menu, the parental PIN prompt and deferred actions. Needs Util.brs, Theme.brs,
' Strings.brs, Store.brs, Parental.brs, Nav.brs and VodText.brs.
'
' A screen that includes this file defines
'   sub onDeferred(action as object)   runs a menu choice or a passed PIN check, after the dialog
'                                       has gone and MainScene has put focus back
' Actions: { type: "menu", id, context }, { type: "pin", context }, { type: "pinCanceled", context }.
' Deferring matters: opening a screen or another dialog while a dialog is still closing would let
' MainScene hand focus back to the screen underneath.

' Sets a label's font, size and colour.
sub vod_style(label as object, role as string, bold as boolean, color as string)
    th_font(label, role, bold)
    label.color = color
end sub

' The options (*) menu: items [{ id, label }]; the choice reaches onDeferred as
' { type: "menu", id, context }. Dismissing it does nothing.
sub vod_showMenu(title as string, items as object, context as object)
    menu = CreateObject("roSGNode", "ContextMenu")
    menu.title = title
    menu.items = items
    menu.context = context
    menu.observeField("chosen", "vod_onMenuChosen")
    nav_showDialog(menu)
end sub

sub vod_onMenuChosen(event as object)
    id = event.getData()
    if not u_isString(id) or id = "" then return
    menu = event.getRoSGNode()
    vod_defer({ type: "menu", id: id, context: u_aa(menu.context) })
end sub

' A menu label with a mark for the current choice: "• A-Z".
function vod_choiceLabel(label as string, current as boolean) as string
    if current then return "• " + label
    return label
end function

' Asks for the parental PIN; a right PIN reaches onDeferred as { type: "pin", context }, Cancel
' as { type: "pinCanceled", context }; a wrong one shows a toast.
sub vod_askPin(context as object)
    m.vodPin = { tried: false, ok: false, context: context }
    dlg = CreateObject("roSGNode", "PinDialog")
    dlg.title = vod_t("vod.pinTitle")
    dlg.message = [vod_t("vod.pinBody")]
    dlg.context = context
    dlg.observeField("submitted", "vod_onPinSubmitted")
    dlg.observeField("wasClosed", "vod_onPinClosed")
    nav_showDialog(dlg)
end sub

sub vod_onPinSubmitted(event as object)
    if m.vodPin = invalid then return
    m.vodPin.tried = true
    m.vodPin.ok = par_checkPin(u_str(event.getData()))
end sub

sub vod_onPinClosed()
    p = m.vodPin
    m.vodPin = invalid
    if p = invalid then return
    if p.ok then
        vod_defer({ type: "pin", context: p.context })
    else
        if p.tried then nav_toast(vod_t("vod.pinWrong"), "error")
        vod_defer({ type: "pinCanceled", context: p.context })
    end if
end sub

' Runs onDeferred(action) a moment later, once dialogs have closed and focus has settled.
sub vod_defer(action as object)
    if m.vodTimer = invalid then
        m.vodTimer = CreateObject("roSGNode", "Timer")
        m.vodTimer.duration = 0.05
        m.vodTimer.repeat = false
        m.vodTimer.observeField("fire", "vod_onDeferTimer")
        m.top.appendChild(m.vodTimer)
        m.vodQueue = []
    end if
    m.vodQueue.Push(action)
    m.vodTimer.control = "start"
end sub

sub vod_onDeferTimer()
    queue = m.vodQueue
    m.vodQueue = []
    for each action in queue
        onDeferred(action)
    end for
end sub

' The toast after a My List toggle.
sub vod_toastMyList(on as boolean)
    if on then
        nav_toast(vod_t("vod.addedMyList"), "success")
    else
        nav_toast(vod_t("vod.removedMyList"), "info")
    end if
end sub

sub vod_toastWatched(on as boolean)
    if on then
        nav_toast(vod_t("vod.markedWatched"), "success")
    else
        nav_toast(vod_t("vod.markedUnwatched"), "info")
    end if
end sub
