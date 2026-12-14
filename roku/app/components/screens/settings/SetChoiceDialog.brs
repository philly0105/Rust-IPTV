' SetChoiceDialog (owner: settings). See SetChoiceDialog.xml.

sub init()
    m.scrim = m.top.findNode("scrim")
    m.panel = m.top.findNode("panel")
    m.titleLabel = m.top.findNode("titleLabel")
    m.messageLabel = m.top.findNode("messageLabel")
    m.list = m.top.findNode("list")
    th_font(m.titleLabel, "title", true)
    th_font(m.messageLabel, "caption", false)
    m.done = false
    m.list.observeField("itemFocused", "scd_onFocus")
    m.list.observeField("itemSelected", "scd_onSelect")
    m.top.observeField("focusedChild", "scd_onFocusChange")
    ' The accent picker previews each accent as focus moves; the observer goes when it closes.
    if m.global <> invalid then m.global.observeFieldScoped("accent", "scd_onAccent")
    scd_layout()
end sub

sub scd_onAccent()
    scd_layout()
    content = m.list.content
    if content = invalid then return
    for i = 0 to content.getChildCount() - 1
        child = content.getChild(i)
        child.rev = child.rev + 1
    end for
end sub

sub scd_layout()
    c = th_colors()
    m.scrim.color = c.scrim
    m.panel.color = c.surface
    m.titleLabel.color = c.fg
    m.titleLabel.text = m.top.title
    m.messageLabel.color = c.fgMuted
    m.messageLabel.text = m.top.message
    y = 96 + m.titleLabel.boundingRect().height + 16
    m.messageLabel.translation = [1296, y]
    if m.top.message <> "" then y = y + m.messageLabel.boundingRect().height + 16
    if y < 200 then y = 200
    m.list.translation = [1296, y + 24]
end sub

sub scd_items()
    items = u_arr(m.top.items)
    content = CreateObject("roSGNode", "ContentNode")
    start = 0
    for i = 0 to items.Count() - 1
        it = items[i]
        child = content.createChild("ContentNode")
        child.title = u_str(it.label)
        isCurrent = u_str(it.id) = m.top.selectedId
        if isCurrent then start = i
        child.addFields({ kind: "check", current: isCurrent, swatch: u_str(it.color), w: 568, h: 80, rev: 0 })
    end for
    m.list.content = content
    if items.Count() > 0 then m.list.jumpToItem = start
    scd_layout()
end sub

sub scd_onFocusChange()
    if m.top.hasFocus() then m.list.setFocus(true)
end sub

sub scd_onFocus()
    items = u_arr(m.top.items)
    i = m.list.itemFocused
    if i < 0 or i >= items.Count() then return
    m.top.focusedId = u_str(items[i].id)
end sub

sub scd_onSelect()
    items = u_arr(m.top.items)
    i = m.list.itemSelected
    if i < 0 or i >= items.Count() then return
    scd_finish(u_str(items[i].id))
end sub

sub scd_finish(id as string)
    if m.done then return
    m.done = true
    if m.global <> invalid then m.global.unobserveFieldScoped("accent")
    m.top.chosen = id
    m.top.close = true
end sub

function onKeyEvent(key as string, press as boolean) as boolean
    if not press then return true
    if key = "back" or key = "options" or key = "left" then
        scd_finish("")
        return true
    end if
    ' Every other key stays here: nothing behind the panel reacts while it is open.
    return true
end function
