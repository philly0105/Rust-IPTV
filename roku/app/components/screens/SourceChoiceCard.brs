sub init()
    m.bg = m.top.findNode("bg")
    m.ring = m.top.findNode("ring")
    m.iconPoster = m.top.findNode("iconPoster")
    m.titleLabel = m.top.findNode("titleLabel")
    m.textLabel = m.top.findNode("textLabel")
    m.badgeGroup = m.top.findNode("badgeGroup")
    m.badgeBg = m.top.findNode("badgeBg")
    m.badgeLabel = m.top.findNode("badgeLabel")
    th_font(m.titleLabel, "title", true)
    th_font(m.textLabel, "body", false)
    th_font(m.badgeLabel, "caption", true)
    m.top.observeField("focusedChild", "scc_paint")
    if m.global <> invalid then m.global.observeField("accent", "scc_paint")
    scc_layout()
end sub

sub scc_layout()
    w = m.top.width
    h = m.top.height
    pad = 32
    m.bg.width = w
    m.bg.height = h
    m.ring.width = w
    m.ring.height = h
    m.iconPoster.uri = th_icon(m.top.icon)
    m.titleLabel.text = m.top.title
    m.textLabel.text = m.top.text
    if m.top.compact then
        m.iconPoster.translation = [pad, (h - 48) / 2]
        x = pad + 48 + 24
        m.titleLabel.translation = [x, 22]
        m.titleLabel.width = w - x - pad
        m.textLabel.translation = [x, 66]
        m.textLabel.width = w - x - pad
        m.textLabel.maxLines = 1
    else
        m.iconPoster.translation = [pad, pad]
        m.titleLabel.translation = [pad, pad + 48 + 20]
        m.titleLabel.width = w - pad * 2
        m.textLabel.translation = [pad, pad + 48 + 20 + 46]
        m.textLabel.width = w - pad * 2
        m.textLabel.maxLines = 3
    end if
    badge = m.top.badge
    m.badgeGroup.visible = badge <> ""
    if badge <> "" then
        m.badgeLabel.text = badge
        m.badgeLabel.width = 0
        bw = m.badgeLabel.boundingRect().width + 32
        m.badgeLabel.width = bw
        m.badgeBg.width = bw
        m.badgeGroup.translation = [w - pad - bw, pad + 6]
        if m.top.compact then m.badgeGroup.translation = [w - pad - bw, (h - 36) / 2]
        if m.top.compact then m.titleLabel.width = w - (pad + 48 + 24) - pad - bw - 16
    end if
    scc_paint()
end sub

sub scc_paint()
    c = th_colors()
    focused = m.top.hasFocus()
    m.ring.visible = focused
    m.ring.blendColor = c.accent
    m.badgeBg.blendColor = c.accent
    m.badgeLabel.color = c.accentFg
    m.titleLabel.color = c.fg
    if focused then
        m.bg.blendColor = c.selected
        m.iconPoster.blendColor = c.accent
        m.textLabel.color = c.fg
    else
        m.bg.blendColor = c.surface2
        m.iconPoster.blendColor = c.fgMuted
        m.textLabel.color = c.fgMuted
    end if
end sub

function onKeyEvent(key as string, press as boolean) as boolean
    if press and key = "OK" then
        m.top.selected = true
        return true
    end if
    return false
end function
