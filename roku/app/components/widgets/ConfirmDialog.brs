sub init()
    m.scrim = m.top.findNode("scrim")
    m.panel = m.top.findNode("panel")
    m.titleLabel = m.top.findNode("titleLabel")
    m.messageLabel = m.top.findNode("messageLabel")
    m.confirmButton = m.top.findNode("confirmButton")
    m.cancelButton = m.top.findNode("cancelButton")
    th_font(m.titleLabel, "headline", true)
    th_font(m.messageLabel, "body", false)
    m.confirmButton.observeField("selected", "cd_onConfirm")
    m.cancelButton.observeField("selected", "cd_onCancel")
    m.top.observeField("focusedChild", "cd_onFocus")
    cd_layout()
end sub

sub cd_layout()
    c = th_colors()
    m.scrim.color = c.scrim
    m.panel.blendColor = c.surface2
    m.titleLabel.color = c.fg
    m.titleLabel.text = m.top.title
    m.messageLabel.color = c.fgMuted
    m.messageLabel.text = m.top.message
    m.confirmButton.text = m.top.confirmLabel
    m.cancelButton.text = m.top.cancelLabel
    y = 330 + 420 - 56 - 64
    right = 510 + 900 - 56
    m.confirmButton.translation = [right - m.confirmButton.width, y]
    m.cancelButton.translation = [right - m.confirmButton.width - 24 - m.cancelButton.width, y]
end sub

sub cd_onFocus()
    if not m.top.hasFocus() then return
    if m.top.danger then
        m.cancelButton.setFocus(true)
    else
        m.confirmButton.setFocus(true)
    end if
end sub

sub cd_onConfirm()
    m.top.confirmed = true
    m.top.close = true
end sub

sub cd_onCancel()
    m.top.confirmed = false
    m.top.close = true
end sub

function onKeyEvent(key as string, press as boolean) as boolean
    if not press then return false
    if key = "left" then
        m.cancelButton.setFocus(true)
    else if key = "right" then
        m.confirmButton.setFocus(true)
    else if key = "back" then
        cd_onCancel()
    end if
    return true
end function
