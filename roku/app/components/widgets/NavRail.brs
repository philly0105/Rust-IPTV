sub init()
    m.bg = m.top.findNode("bg")
    m.edge = m.top.findNode("edge")
    m.appName = m.top.findNode("appName")
    m.list = m.top.findNode("list")
    m.widthAnim = m.top.findNode("widthAnim")
    m.widthInterp = m.top.findNode("widthInterp")
    m.rows = []
    m.index = 0
    m.lay = th_layout()
    th_font(m.appName, "title", true)
    m.appName.text = "Tsrust IPTV"
    m.top.observeField("focusedChild", "nr_onFocus")
    if m.global <> invalid then m.global.observeField("accent", "nr_paint")
    nr_paint()
end sub

' One row per item: focus pill, selected bar, icon, label.
sub nr_build()
    m.list.removeChildrenIndex(m.list.getChildCount(), 0)
    m.rows = []
    y = 0
    for each item in m.top.items
        row = m.list.createChild("Group")
        row.translation = [0, y]
        pill = row.createChild("Poster")
        pill.uri = th_image("pill")
        pill.translation = [72, 0]
        pill.width = 80
        pill.height = 72
        bar = row.createChild("Rectangle")
        bar.translation = [56, 16]
        bar.width = 6
        bar.height = 40
        icon = row.createChild("Poster")
        icon.uri = th_icon(item.icon)
        icon.width = 40
        icon.height = 40
        icon.translation = [92, 16]
        label = row.createChild("Label")
        label.text = item.label
        label.translation = [152, 0]
        label.height = 72
        label.width = 220
        label.vertAlign = "center"
        th_font(label, "body", true)
        m.rows.Push({ id: item.id, pill: pill, bar: bar, icon: icon, label: label })
        y = y + 84
    end for
    nr_paint()
end sub

sub nr_onFocus()
    focused = m.top.isInFocusChain()
    if focused = m.top.expanded then return
    m.top.expanded = focused
    if focused then
        m.index = 0
        for i = 0 to m.rows.Count() - 1
            if m.rows[i].id = m.top.selectedId then m.index = i
        end for
        nr_animateWidth(m.lay.railExpanded)
    else
        nr_animateWidth(m.lay.railCollapsed)
    end if
    nr_paint()
end sub

sub nr_animateWidth(target as integer)
    m.widthAnim.control = "stop"
    m.widthInterp.keyValue = [m.bg.width, target]
    m.widthAnim.control = "start"
    m.edge.translation = [target - 2, 0]
end sub

sub nr_paint()
    c = th_colors()
    expanded = m.top.expanded
    m.bg.color = c.surface
    m.edge.color = c.edge
    m.appName.color = c.fg
    m.appName.visible = expanded
    for i = 0 to m.rows.Count() - 1
        r = m.rows[i]
        focused = expanded and i = m.index
        selected = r.id = m.top.selectedId
        r.label.visible = expanded
        if expanded then
            r.pill.width = 300
        else
            r.pill.width = 80
        end if
        r.pill.visible = focused
        r.pill.blendColor = c.accent
        r.bar.visible = selected and not focused
        r.bar.color = c.accent
        if focused then
            r.icon.blendColor = c.accentFg
            r.label.color = c.accentFg
        else if selected then
            r.icon.blendColor = c.accent
            r.label.color = c.fg
        else
            r.icon.blendColor = c.fgMuted
            r.label.color = c.fgMuted
        end if
    end for
end sub

function onKeyEvent(key as string, press as boolean) as boolean
    if not press or m.rows.Count() = 0 then return false
    if key = "up" then
        if m.index > 0 then m.index = m.index - 1
        nr_paint()
        return true
    else if key = "down" then
        if m.index < m.rows.Count() - 1 then m.index = m.index + 1
        nr_paint()
        return true
    else if key = "OK" then
        m.top.chosen = m.rows[m.index].id
        return true
    else if key = "left" then
        return true
    end if
    return false
end function
