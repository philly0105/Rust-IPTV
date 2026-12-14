sub init()
    m.bg = m.top.findNode("bg")
    m.iconPoster = m.top.findNode("iconPoster")
    m.label = m.top.findNode("label")
    th_font(m.label, "body", true)
    m.top.observeField("focusedChild", "ab_paint")
    if m.global <> invalid then m.global.observeField("accent", "ab_paint")
    ab_layout()
end sub

sub ab_layout()
    h = m.top.height
    pad = 28
    x = pad
    if m.top.icon <> "" then
        m.iconPoster.uri = th_icon(m.top.icon)
        m.iconPoster.translation = [pad, (h - 32) / 2]
        m.iconPoster.visible = true
        x = pad + 32 + 12
    else
        m.iconPoster.visible = false
    end if
    m.label.width = 0
    m.label.text = m.top.text
    rect = m.label.boundingRect()
    w = x + rect.width + pad
    if w < m.top.minWidth then w = m.top.minWidth
    m.label.translation = [x, 0]
    m.label.height = h
    m.label.width = w - x - pad
    m.bg.width = w
    m.bg.height = h
    m.top.width = w
    ab_paint()
end sub

sub ab_paint()
    c = th_colors()
    if m.top.hasFocus() then
        m.bg.blendColor = c.accent
        m.label.color = c.accentFg
        m.iconPoster.blendColor = c.accentFg
    else
        m.bg.blendColor = c.surface3
        m.label.color = c.fg
        m.iconPoster.blendColor = c.fg
    end if
end sub

function onKeyEvent(key as string, press as boolean) as boolean
    if press and key = "OK" then
        m.top.selected = true
        return true
    end if
    return false
end function
