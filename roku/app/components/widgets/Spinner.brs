sub init()
    m.ring = m.top.findNode("ring")
    m.label = m.top.findNode("label")
    m.spin = m.top.findNode("spin")
    th_font(m.label, "body", false)
    m.top.visible = false
    sp_layout()
end sub

sub sp_layout()
    s = m.top.size
    w = m.top.width
    if w < s then w = s
    m.ring.width = s
    m.ring.height = s
    m.ring.scaleRotateCenter = [s / 2, s / 2]
    m.ring.translation = [(w - s) / 2, 0]
    m.label.text = m.top.text
    m.label.width = w
    m.label.translation = [0, s + 16]
    m.label.visible = m.top.text <> ""
end sub

sub sp_update()
    c = th_colors()
    m.ring.blendColor = c.accent
    m.label.color = c.fgMuted
    m.top.visible = m.top.active
    if m.top.active then
        m.spin.control = "start"
    else
        m.spin.control = "stop"
    end if
end sub
