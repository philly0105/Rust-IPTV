sub init()
    m.track = m.top.findNode("track")
    m.fill = m.top.findNode("fill")
    pb_draw()
end sub

sub pb_draw()
    c = th_colors()
    p = m.top.progress
    if p < 0 then p = 0
    if p > 1 then p = 1
    m.track.width = m.top.width
    m.track.height = m.top.height
    m.fill.width = m.top.width * p
    m.fill.height = m.top.height
    if m.top.trackColor <> "" then
        m.track.color = m.top.trackColor
    else
        m.track.color = c.surface3
    end if
    if m.top.color <> "" then
        m.fill.color = m.top.color
    else
        m.fill.color = c.accent
    end if
end sub
