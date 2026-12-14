' LiveGuideItem: one programme of the player's mini guide (see the XML header). Prefix lgu_.

sub init()
    m.bg = m.top.findNode("bg")
    m.ring = m.top.findNode("ring")
    m.time = m.top.findNode("time")
    m.title = m.top.findNode("title")
    m.subLabel = m.top.findNode("sub")
    m.bar = m.top.findNode("bar")
    m.archive = m.top.findNode("archive")
    th_font(m.time, "caption", true)
    th_font(m.title, "body", true)
    th_font(m.subLabel, "caption", false)
    lgu_layout()
end sub

sub lgu_layout()
    w = m.top.width
    h = m.top.height
    m.bg.width = w
    m.bg.height = h
    m.ring.width = w
    m.ring.height = h
    m.title.width = w - 136 - 56
    m.subLabel.width = w - 136 - 24
    m.archive.translation = [w - 46, 16]
    lgu_content()
end sub

sub lgu_content()
    item = m.top.itemContent
    if item = invalid then return
    m.time.text = item.description
    m.title.text = item.title
    m.subLabel.text = item.shortDescriptionLine2
    progress = lgu_field(item, "nowProgress", 0.0)
    m.bar.progress = progress
    m.bar.visible = lgu_field(item, "isNow", false) = true
    m.archive.visible = lgu_field(item, "archive", false) = true
    lgu_focus()
end sub

function lgu_field(item as object, name as string, fallback as dynamic) as dynamic
    if not item.hasField(name) then return fallback
    v = item.getField(name)
    if v = invalid then return fallback
    return v
end function

sub lgu_focus()
    item = m.top.itemContent
    c = th_colors()
    f = m.top.focusPercent
    if m.top.listHasFocus then
        m.bg.blendColor = c.selected
        m.bg.opacity = f
        m.ring.blendColor = c.accent
        m.ring.opacity = f
    else
        m.bg.opacity = 0
        m.ring.opacity = 0
    end if
    isNow = false
    faded = false
    if item <> invalid then
        isNow = lgu_field(item, "isNow", false) = true
        faded = lgu_field(item, "past", false) = true and lgu_field(item, "archive", false) <> true
    end if
    if isNow then
        m.time.color = c.accent
    else
        m.time.color = c.fgSubtle
    end if
    if faded then
        m.title.color = c.fgSubtle
    else
        m.title.color = c.fg
    end if
    m.subLabel.color = c.fgMuted
    m.archive.blendColor = c.fgSubtle
end sub
