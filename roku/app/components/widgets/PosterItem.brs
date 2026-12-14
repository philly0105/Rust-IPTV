sub init()
    m.placeholder = m.top.findNode("placeholder")
    m.placeholderText = m.top.findNode("placeholderText")
    m.poster = m.top.findNode("poster")
    m.resumeTrack = m.top.findNode("resumeTrack")
    m.resumeFill = m.top.findNode("resumeFill")
    m.tick = m.top.findNode("tick")
    m.ring = m.top.findNode("ring")
    m.title = m.top.findNode("title")
    th_font(m.title, "caption", false)
    th_font(m.placeholderText, "body", true)
    m.poster.observeField("loadStatus", "pi_status")
    pi_layout()
end sub

sub pi_layout()
    c = th_colors()
    w = m.top.width
    ph = w * 1.5
    m.placeholder.width = w
    m.placeholder.height = ph
    m.placeholder.color = c.surface2
    m.placeholderText.width = w - 24
    m.placeholderText.height = ph
    m.placeholderText.translation = [12, 0]
    m.placeholderText.color = c.fgSubtle
    m.poster.width = w
    m.poster.height = ph
    m.poster.loadWidth = w
    m.poster.loadHeight = ph
    m.resumeTrack.width = w
    m.resumeTrack.translation = [0, ph - 6]
    m.resumeTrack.color = c.scrim
    m.resumeFill.translation = [0, ph - 6]
    m.resumeFill.color = c.accent
    m.tick.translation = [w - 46, 10]
    m.tick.blendColor = c.success
    m.ring.translation = [-6, -6]
    m.ring.width = w + 12
    m.ring.height = ph + 12
    m.ring.blendColor = c.accent
    m.title.width = w
    m.title.translation = [0, ph + 12]
    pi_content()
end sub

sub pi_content()
    item = m.top.itemContent
    if item = invalid then return
    m.title.text = item.title
    m.placeholderText.text = item.title
    m.poster.uri = item.HDPosterUrl
    progress = 0.0
    if item.hasField("progress") then progress = item.progress
    m.resumeTrack.visible = progress > 0
    m.resumeFill.visible = progress > 0
    m.resumeFill.width = m.top.width * progress
    watched = false
    if item.hasField("watched") then watched = item.watched = true
    m.tick.visible = watched
    pi_status()
    pi_focus()
end sub

sub pi_status()
    m.poster.visible = m.poster.loadStatus = "ready"
end sub

sub pi_focus()
    c = th_colors()
    hasFocus = m.top.gridHasFocus or m.top.rowListHasFocus or m.top.listHasFocus
    f = 0.0
    if hasFocus then f = m.top.focusPercent
    m.ring.opacity = f
    if f > 0.5 then
        m.title.color = c.fg
    else
        m.title.color = c.fgMuted
    end if
end sub
