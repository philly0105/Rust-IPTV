sub init()
    m.bg = m.top.findNode("bg")
    m.ring = m.top.findNode("ring")
    m.bar = m.top.findNode("bar")
    m.iconPoster = m.top.findNode("iconPoster")
    m.titleLabel = m.top.findNode("titleLabel")
    m.subtitleLabel = m.top.findNode("subtitleLabel")
    m.statusLabel = m.top.findNode("statusLabel")
    m.progressBar = m.top.findNode("bar2")
    th_font(m.titleLabel, "title", true)
    th_font(m.subtitleLabel, "caption", false)
    th_font(m.statusLabel, "caption", false)
    m.top.observeField("focusedChild", "slr_paint")
    if m.global <> invalid then m.global.observeField("accent", "slr_paint")
    slr_layout()
end sub

sub slr_layout()
    w = m.top.width
    m.bg.width = w
    m.ring.width = w
    statusW = 300
    m.titleLabel.width = w - 92 - 28
    m.titleLabel.text = m.top.title
    m.subtitleLabel.width = w - 92 - statusW - 40
    m.subtitleLabel.text = m.top.subtitle
    m.statusLabel.width = statusW
    m.statusLabel.translation = [w - 28 - statusW, 58]
    m.statusLabel.text = m.top.status
    m.iconPoster.uri = th_icon(m.top.icon)
    p = m.top.progress
    m.progressBar.visible = p >= 0
    if p >= 0 then
        m.progressBar.width = statusW
        m.progressBar.translation = [w - 28 - statusW, 90]
        m.progressBar.progress = p
    end if
    slr_paint()
end sub

sub slr_paint()
    c = th_colors()
    focused = m.top.hasFocus()
    m.ring.visible = focused
    m.ring.blendColor = c.accent
    m.bar.visible = m.top.current and not focused
    m.bar.color = c.accent
    m.titleLabel.color = c.fg
    if focused or m.top.current then
        m.bg.blendColor = c.selected
        m.iconPoster.blendColor = c.accent
        m.subtitleLabel.color = c.fg
    else
        m.bg.blendColor = c.surface2
        m.iconPoster.blendColor = c.fgMuted
        m.subtitleLabel.color = c.fgMuted
    end if
    tone = m.top.statusTone
    if tone = "bad" then
        m.statusLabel.color = c.danger
    else if tone = "accent" then
        m.statusLabel.color = c.accent
    else
        m.statusLabel.color = c.fgSubtle
    end if
end sub
