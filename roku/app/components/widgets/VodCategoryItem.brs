' VodCategoryItem (owner: vod): see VodCategoryItem.xml.

sub init()
    m.plate = m.top.findNode("plate")
    m.fill = m.top.findNode("fill")
    m.bar = m.top.findNode("bar")
    m.name = m.top.findNode("name")
    m.count = m.top.findNode("count")
    m.nameScroll = m.top.findNode("nameScroll")
    th_font(m.name, "body", false)
    th_font(m.nameScroll, "body", false)
    th_font(m.count, "caption", false)
    m.active = false
    m.content = invalid
    vci_layout()
end sub

sub vci_layout()
    w = m.top.width
    h = m.top.height
    m.plate.width = w
    m.plate.height = h
    m.fill.width = w
    m.fill.height = h
    m.bar.height = h - 24
    m.bar.translation = [0, 12]
    m.name.translation = [22, 0]
    m.name.width = w - 22 - 88
    m.name.height = h
    m.nameScroll.translation = [22, 0]
    m.nameScroll.maxWidth = w - 22 - 88
    m.nameScroll.height = h
    m.count.translation = [w - 84, 0]
    m.count.width = 66
    m.count.height = h
    vci_paint()
end sub

sub vci_content()
    item = m.top.itemContent
    vci_watch(item)
    if item = invalid then return
    m.name.text = item.title
    m.nameScroll.text = item.title
    vci_state()
end sub

' The screen flips active and updates count on the content node in place: follow them.
sub vci_watch(item as dynamic)
    if m.content <> invalid then
        if item <> invalid and m.content.isSameNode(item) then return
        m.content.unobserveFieldScoped("active")
        m.content.unobserveFieldScoped("count")
    end if
    m.content = item
    if item = invalid then return
    if item.hasField("active") then item.observeFieldScoped("active", "vci_state")
    if item.hasField("count") then item.observeFieldScoped("count", "vci_state")
end sub

sub vci_state()
    item = m.top.itemContent
    if item = invalid then return
    count = ""
    if item.hasField("count") then count = item.count
    m.count.text = count
    m.active = false
    if item.hasField("active") then m.active = item.active = true
    vci_paint()
end sub

sub vci_paint()
    c = th_colors()
    f = 0.0
    if m.top.listHasFocus then f = m.top.focusPercent
    m.fill.blendColor = c.accent
    m.fill.opacity = f
    m.plate.blendColor = c.surface3
    m.plate.visible = m.active and f < 1
    m.bar.color = c.accent
    m.bar.visible = m.active and f < 0.5
    ' The focused row's name scrolls when it is too long to show.
    m.nameScroll.visible = f > 0.5
    m.name.visible = not m.nameScroll.visible
    if f > 0.5 then
        m.name.color = c.accentFg
        m.nameScroll.color = c.accentFg
        m.count.color = c.accentFg
    else if m.active then
        m.name.color = c.fg
        m.count.color = c.fgMuted
    else
        m.name.color = c.fgMuted
        m.count.color = c.fgSubtle
    end if
end sub
