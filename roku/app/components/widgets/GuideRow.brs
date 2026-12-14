' GuideRow (owner: guide). See GuideRow.xml. Prefix gr_.

sub init()
    m.chanBg = m.top.findNode("chanBg")
    m.chanBar = m.top.findNode("chanBar")
    m.num = m.top.findNode("num")
    m.logo = m.top.findNode("logo")
    m.name = m.top.findNode("name")
    m.fav = m.top.findNode("fav")
    m.cellLayer = m.top.findNode("cellLayer")
    m.pool = []
    th_font(m.num, "caption", false)
    th_font(m.name, "caption", true)
    gr_layout()
end sub

sub gr_layout()
    h = m.top.rowH
    cw = m.top.chanW
    m.chanBg.width = cw
    m.chanBg.height = h
    m.chanBar.height = h
    m.num.height = h
    m.logo.translation = [60, (h - 50) / 2]
    m.name.width = cw - 160 - 30
    m.name.height = h
    m.fav.translation = [cw - 28, 8]
    m.cellLayer.translation = [cw + 8, 0]
    gr_paintChannel()
    gr_cells()
end sub

sub gr_channel()
    ch = m.top.channel
    if type(ch) <> "roAssociativeArray" then return
    m.num.text = u_text(ch.num)
    m.name.text = u_str(ch.name)
    m.logo.name = u_str(ch.name)
    m.logo.uri = u_str(ch.logo)
    m.fav.visible = u_bool(ch.fav)
    gr_paintChannel()
end sub

sub gr_paintChannel()
    c = th_colors()
    if m.top.rowFocused then
        m.chanBg.blendColor = c.selected
        m.chanBar.color = c.accent
        m.chanBar.visible = true
        m.name.color = c.fg
        m.num.color = c.fg
    else
        m.chanBg.blendColor = c.surface
        m.chanBar.visible = false
        m.name.color = c.fgMuted
        m.num.color = c.fgSubtle
    end if
    m.fav.blendColor = c.accent
end sub

' Lays out the cells, reusing pooled nodes; unused ones hide.
sub gr_cells()
    cells = m.top.cells
    if type(cells) <> "roArray" then cells = []
    c = th_colors()
    h = m.top.rowH
    for i = 0 to cells.Count() - 1
        if i >= m.pool.Count() then m.pool.Push(gr_newCell())
        gr_drawCell(m.pool[i], cells[i], h, c)
    end for
    for i = cells.Count() to m.pool.Count() - 1
        m.pool[i].group.visible = false
    end for
end sub

function gr_newCell() as object
    g = m.cellLayer.createChild("Group")
    bg = g.createChild("Poster")
    bg.uri = "pkg:/images/fill.9.png"
    bar = g.createChild("Rectangle")
    title = g.createChild("Label")
    th_font(title, "body", true)
    title.vertAlign = "center"
    timeLbl = g.createChild("Label")
    th_font(timeLbl, "caption", false)
    timeLbl.vertAlign = "center"
    icon = g.createChild("Poster")
    icon.uri = th_icon("play")
    icon.width = 22
    icon.height = 22
    return { group: g, bg: bg, bar: bar, title: title, time: timeLbl, icon: icon }
end function

sub gr_drawCell(node as object, cell as object, h as float, c as object)
    w = u_float(cell.w) - 4
    if w < 4 then
        node.group.visible = false
        return
    end if
    node.group.visible = true
    node.group.translation = [u_float(cell.x), 0]
    state = u_str(cell.state)
    focused = u_bool(cell.focused)

    bgColor = c.surface2
    titleColor = c.fg
    timeColor = c.fgMuted
    if state = "now" then
        bgColor = c.surface3
    else if state = "past" or state = "none" or state = "loading" then
        bgColor = c.surface
        titleColor = c.fgSubtle
        timeColor = c.fgSubtle
    end if
    if focused then
        bgColor = c.accent
        titleColor = c.accentFg
        timeColor = c.accentFg
    end if

    node.bg.width = w
    node.bg.height = h
    node.bg.blendColor = bgColor

    pad = 14
    if w < 60 then pad = 6
    inner = w - pad * 2
    hasTime = u_str(cell.time) <> "" and w >= 110
    showIcon = u_bool(cell.catchup) and w >= 150
    node.title.text = u_str(cell.title)
    node.title.color = titleColor
    node.title.visible = inner >= 24
    node.title.translation = [pad, 0]
    node.title.width = inner
    if hasTime then
        node.title.height = h * 0.55
    else
        node.title.height = h
    end if

    node.time.visible = hasTime
    node.time.text = u_str(cell.time)
    node.time.color = timeColor
    node.time.translation = [pad, h * 0.5]
    node.time.height = h * 0.42
    timeW = inner
    if showIcon then timeW = inner - 30
    node.time.width = timeW

    node.icon.visible = showIcon and hasTime
    node.icon.blendColor = timeColor
    node.icon.translation = [w - pad - 22, h * 0.5 + (h * 0.42 - 22) / 2]

    progress = u_float(cell.progress)
    node.bar.visible = state = "now" and progress > 0
    node.bar.width = w * progress
    node.bar.height = 4
    node.bar.translation = [0, h - 4]
    if focused then
        node.bar.color = c.accentFg
    else
        node.bar.color = c.accent
    end if
end sub
