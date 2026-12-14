' LiveChannelItem: one channel row (see the XML header). Prefix lci_.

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
    m.archive = m.top.findNode("archive")
    m.quality = m.top.findNode("quality")
    m.fav = m.top.findNode("fav")
    m.locked = m.top.findNode("locked")
    th_font(m.num, "body", false)
    th_font(m.name, "body", true)
    th_font(m.now, "caption", false)
    th_font(m.quality, "caption", true)
    lci_layout()
end sub

sub lci_layout()
    w = m.top.width
    h = m.top.height
    m.bg.width = w
    m.bg.height = h
    m.ring.width = w
    m.ring.height = h
    m.num.height = h
    m.logo.translation = [72, (h - 68) / 2]
    textW = w - 212 - 24 - lci_marksWidth()
    if textW < 120 then textW = 120
    m.name.width = textW
    m.now.width = textW
    m.marks.translation = [w - 20, h / 2]
    lci_content()
end sub

' Room the visible marks take on the right.
function lci_marksWidth() as integer
    total = 0
    for each n in [m.playing, m.archive, m.fav, m.locked]
        if n.visible then total = total + 36
    end for
    if m.quality.visible then total = total + 56
    return total
end function

sub lci_content()
    item = m.top.itemContent
    if item = invalid then return
    c = th_colors()
    m.name.text = item.title
    m.now.text = item.description
    m.logo.name = item.title
    m.logo.uri = item.HDPosterUrl
    m.num.text = lci_field(item, "num", "")
    progress = lci_field(item, "nowProgress", 0.0)
    m.nowBar.progress = progress
    m.nowBar.visible = progress > 0
    m.quality.text = mdl_qualityLabel(lci_field(item, "quality", ""))
    m.quality.visible = m.quality.text <> ""
    m.quality.color = c.fgSubtle
    m.fav.visible = lci_field(item, "fav", false) = true
    m.fav.blendColor = c.accent
    m.locked.visible = lci_field(item, "locked", false) = true
    m.locked.blendColor = c.fgSubtle
    m.archive.visible = lci_field(item, "archive", false) = true
    m.archive.blendColor = c.fgSubtle
    m.playing.visible = lci_field(item, "playing", false) = true
    m.playing.blendColor = c.live
    textW = m.top.width - 212 - 24 - lci_marksWidth()
    if textW < 120 then textW = 120
    m.name.width = textW
    m.now.width = textW
    lci_focus()
end sub

function lci_field(item as object, name as string, fallback as dynamic) as dynamic
    if not item.hasField(name) then return fallback
    v = item.getField(name)
    if v = invalid then return fallback
    return v
end function

sub lci_focus()
    c = th_colors()
    hasFocus = m.top.listHasFocus or m.top.gridHasFocus
    f = m.top.focusPercent
    ' Out of focus the list still shows where it is, softly, so coming back lands where expected.
    if hasFocus then
        m.bg.blendColor = c.selected
        m.bg.opacity = f
        m.ring.blendColor = c.accent
        m.ring.opacity = f
    else
        m.bg.blendColor = c.surface2
        m.bg.opacity = f
        m.ring.opacity = 0
    end if
    m.name.color = c.fg
    m.num.color = c.fgSubtle
    if hasFocus and f > 0.5 then
        m.now.color = c.fg
    else
        m.now.color = c.fgMuted
    end if
end sub
