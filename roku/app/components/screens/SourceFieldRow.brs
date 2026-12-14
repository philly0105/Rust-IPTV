sub init()
    m.bg = m.top.findNode("bg")
    m.ring = m.top.findNode("ring")
    m.errorBar = m.top.findNode("errorBar")
    m.labelLabel = m.top.findNode("labelLabel")
    m.valueLabel = m.top.findNode("valueLabel")
    m.noteLabel = m.top.findNode("noteLabel")
    m.editIcon = m.top.findNode("editIcon")
    th_font(m.labelLabel, "caption", false)
    th_font(m.valueLabel, "body", true)
    th_font(m.noteLabel, "caption", false)
    m.top.observeField("focusedChild", "sfr_paint")
    if m.global <> invalid then m.global.observeField("accent", "sfr_paint")
    sfr_layout()
end sub

sub sfr_layout()
    w = m.top.width
    m.bg.width = w
    m.ring.width = w
    m.labelLabel.width = w - 120
    m.valueLabel.width = w - 120
    m.noteLabel.width = w - 64
    m.editIcon.translation = [w - 72, 38]
    m.labelLabel.text = m.top.label
    m.valueLabel.text = m.top.value
    sfr_paint()
end sub

sub sfr_paint()
    c = th_colors()
    focused = m.top.hasFocus()
    m.ring.visible = focused
    m.ring.blendColor = c.accent
    if focused then
        m.bg.blendColor = c.selected
        m.editIcon.blendColor = c.accent
        m.labelLabel.color = c.fg
    else
        m.bg.blendColor = c.surface2
        m.editIcon.blendColor = c.fgSubtle
        m.labelLabel.color = c.fgMuted
    end if
    if m.top.placeholder then
        m.valueLabel.color = c.fgSubtle
    else
        m.valueLabel.color = c.fg
    end if
    err = m.top.error
    warn = m.top.warning
    m.errorBar.visible = err <> ""
    m.errorBar.color = c.danger
    if err <> "" then
        m.noteLabel.text = err
        m.noteLabel.color = c.danger
    else if warn <> "" then
        m.noteLabel.text = warn
        m.noteLabel.color = c.accent
    else if focused then
        m.noteLabel.text = m.top.hint
        m.noteLabel.color = c.fgSubtle
    else
        m.noteLabel.text = ""
    end if
end sub

function onKeyEvent(key as string, press as boolean) as boolean
    if press and key = "OK" then
        m.top.selected = true
        return true
    end if
    return false
end function
