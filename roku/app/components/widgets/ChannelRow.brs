sub init()
    m.bg = m.top.findNode("bg")
    m.ring = m.top.findNode("ring")
    m.num = m.top.findNode("num")
    m.logo = m.top.findNode("logo")
    m.name = m.top.findNode("name")
    m.now = m.top.findNode("now")
    m.nowBar = m.top.findNode("nowBar")
    m.marks = m.top.findNode("marks")
    m.playing = m.top.findNode("playing")
    m.quality = m.top.findNode("quality")
    m.fav = m.top.findNode("fav")
    m.locked = m.top.findNode("locked")
    th_font(m.num, "body", false)
    th_font(m.name, "body", true)
    th_font(m.now, "caption", false)
    th_font(m.quality, "caption", true)
    cr_layout()
end sub

sub cr_layout()
    w = m.top.width
    h = m.top.height
    m.bg.width = w
    m.bg.height = h
    m.ring.width = w
    m.ring.height = h
    m.num.height = h
    m.name.width = w - 244 - 200
    m.now.width = w - 244 - 200
    m.marks.translation = [w - 24, h / 2]
    cr_content()
end sub

sub cr_content()
    item = m.top.itemContent
    if item = invalid then return
    c = th_colors()
    m.name.text = item.title
    m.now.text = item.description
    m.logo.name = item.title
    m.logo.uri = item.HDPosterUrl
    m.num.text = cr_field(item, "num", "")
    progress = cr_field(item, "nowProgress", 0.0)
    m.nowBar.progress = progress
    m.nowBar.visible = progress > 0
    q = cr_field(item, "quality", "")
    m.quality.text = mdl_qualityLabel(q)
    m.quality.visible = m.quality.text <> ""
    m.quality.color = c.fgSubtle
    m.fav.visible = cr_field(item, "fav", false) = true
    m.fav.blendColor = c.accent
    m.locked.visible = cr_field(item, "locked", false) = true
    m.locked.blendColor = c.fgSubtle
    m.playing.visible = cr_field(item, "playing", false) = true
    m.playing.blendColor = c.live
    cr_focus()
end sub

function cr_field(item as object, name as string, fallback as dynamic) as dynamic
    if not item.hasField(name) then return fallback
    v = item.getField(name)
    if v = invalid then return fallback
    return v
end function

sub cr_focus()
    c = th_colors()
    hasFocus = m.top.listHasFocus or m.top.gridHasFocus
    f = 0.0
    if hasFocus then f = m.top.focusPercent
    m.bg.blendColor = c.selected
    m.bg.opacity = f
    m.ring.blendColor = c.accent
    m.ring.opacity = f
    m.name.color = c.fg
    m.num.color = c.fgSubtle
    if f > 0.5 then
        m.now.color = c.fg
    else
        m.now.color = c.fgMuted
    end if
end sub
