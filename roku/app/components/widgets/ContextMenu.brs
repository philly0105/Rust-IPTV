sub init()
    m.scrim = m.top.findNode("scrim")
    m.panel = m.top.findNode("panel")
    m.titleLabel = m.top.findNode("titleLabel")
    m.list = m.top.findNode("list")
    th_font(m.titleLabel, "title", true)
    m.list.font = "font:MediumSystemFont"
    m.list.font.size = th_fontSize("body")
    m.list.focusedFont = "font:MediumBoldSystemFont"
    m.list.focusedFont.size = th_fontSize("body")
    m.list.observeField("itemSelected", "cm_onSelect")
    m.top.observeField("focusedChild", "cm_onFocus")
    cm_layout()
end sub

sub cm_layout()
    c = th_colors()
    m.scrim.color = c.scrim
    m.panel.color = c.surface
    m.titleLabel.color = c.fg
    m.titleLabel.text = m.top.title
    m.list.color = c.fg
    m.list.focusedColor = c.accentFg
    m.list.focusBitmapBlendColor = c.accent
end sub

sub cm_items()
    content = CreateObject("roSGNode", "ContentNode")
    for each item in m.top.items
        child = content.createChild("ContentNode")
        child.title = "   " + item.label
    end for
    m.list.content = content
    m.list.jumpToItem = 0
end sub

sub cm_onFocus()
    if m.top.hasFocus() then m.list.setFocus(true)
end sub

sub cm_onSelect()
    i = m.list.itemSelected
    if i < 0 or i >= m.top.items.Count() then return
    m.top.chosen = m.top.items[i].id
    m.top.close = true
end sub

function onKeyEvent(key as string, press as boolean) as boolean
    if not press then return false
    if key = "back" or key = "options" then
        m.top.chosen = ""
        m.top.close = true
        return true
    end if
    ' The menu keeps every other key: nothing behind it reacts while it is open.
    return true
end function
