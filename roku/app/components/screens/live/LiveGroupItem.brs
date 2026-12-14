' LiveGroupItem: one row of the groups column (see the XML header). Prefix lgi_.

sub init()
    m.bg = m.top.findNode("bg")
    m.ring = m.top.findNode("ring")
    m.bar = m.top.findNode("bar")
    m.icon = m.top.findNode("icon")
    m.name = m.top.findNode("name")
    m.lock = m.top.findNode("lock")
    m.count = m.top.findNode("count")
    m.nameScroll = m.top.findNode("nameScroll")
    th_font(m.name, "body", false)
    th_font(m.count, "caption", false)
    lgi_layout()
end sub

sub lgi_layout()
    w = m.top.width
    h = m.top.height
    m.bg.width = w
    m.bg.height = h
    m.ring.width = w
    m.ring.height = h
    m.bar.height = h - 24
    m.bar.translation = [0, 12]
    m.icon.translation = [20, (h - 30) / 2]
    m.count.width = 80
    m.count.height = h
    m.count.translation = [w - 96, 0]
    m.lock.translation = [w - 96 - 32, (h - 24) / 2]
    m.name.height = h
    m.nameScroll.height = h
    lgi_content()
end sub

sub lgi_content()
    item = m.top.itemContent
    if item = invalid then return
    w = m.top.width
    iconName = lgi_field(item, "icon", "")
    x = 24
    if iconName <> "" then
        m.icon.uri = th_icon(iconName)
        m.icon.visible = true
        x = 62
    else
        m.icon.visible = false
    end if
    m.lock.visible = lgi_field(item, "locked", false) = true
    edge = w - 104
    if m.lock.visible then edge = edge - 32
    m.name.translation = [x, 0]
    m.name.width = edge - x
    m.name.text = item.title
    m.nameScroll.translation = [x, 0]
    m.nameScroll.maxWidth = edge - x
    m.nameScroll.text = item.title
    m.count.text = item.description
    lgi_focus()
end sub

function lgi_field(item as object, name as string, fallback as dynamic) as dynamic
    if not item.hasField(name) then return fallback
    v = item.getField(name)
    if v = invalid then return fallback
    return v
end function

sub lgi_focus()
    item = m.top.itemContent
    c = th_colors()
    f = m.top.focusPercent
    current = false
    if item <> invalid then current = lgi_field(item, "current", false) = true
    if m.top.listHasFocus then
        m.bg.blendColor = c.selected
        m.bg.opacity = f
        m.ring.blendColor = c.accent
        m.ring.opacity = f
    else
        m.bg.blendColor = c.surface2
        m.bg.opacity = 0
        m.ring.opacity = 0
    end if
    m.bar.visible = current
    m.bar.color = c.accent
    ' The focused row's name scrolls when it is too long to show.
    focused = m.top.listHasFocus and f > 0.5
    m.nameScroll.visible = focused
    m.name.visible = not focused
    if focused then
        m.nameScroll.color = c.fg
        th_font(m.nameScroll, "body", true)
    end if
    if current or focused then
        m.name.color = c.fg
        th_font(m.name, "body", true)
    else
        m.name.color = c.fgMuted
        th_font(m.name, "body", false)
    end if
    m.count.color = c.fgSubtle
    m.icon.blendColor = c.accent
    m.lock.blendColor = c.fgSubtle
end sub
