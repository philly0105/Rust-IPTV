' VodPosterItem (owner: vod): see VodPosterItem.xml.

sub init()
    m.art = m.top.findNode("art")
    m.placeholder = m.top.findNode("placeholder")
    m.placeholderText = m.top.findNode("placeholderText")
    m.poster = m.top.findNode("poster")
    m.resumeTrack = m.top.findNode("resumeTrack")
    m.resumeFill = m.top.findNode("resumeFill")
    m.tickPlate = m.top.findNode("tickPlate")
    m.tick = m.top.findNode("tick")
    m.ring = m.top.findNode("ring")
    m.title = m.top.findNode("title")
    m.meta = m.top.findNode("meta")
    th_font(m.title, "caption", false)
    th_font(m.meta, "caption", false)
    th_font(m.placeholderText, "body", true)
    m.poster.observeField("loadStatus", "vpi_status")
    m.content = invalid
    m.posterH = 330
    vpi_layout()
end sub

sub vpi_layout()
    c = th_colors()
    w = m.top.width
    h = w * 1.5
    m.posterH = h
    m.art.scaleRotateCenter = [w / 2, h / 2]
    m.placeholder.width = w
    m.placeholder.height = h
    m.placeholder.color = c.surface2
    m.placeholderText.width = w - 24
    m.placeholderText.height = h
    m.placeholderText.translation = [12, 0]
    m.placeholderText.color = c.fgSubtle
    m.poster.width = w
    m.poster.height = h
    m.poster.loadWidth = w
    m.poster.loadHeight = h
    m.resumeTrack.width = w
    m.resumeTrack.translation = [0, h - 8]
    m.resumeTrack.color = c.scrim
    m.resumeFill.translation = [0, h - 8]
    m.resumeFill.color = c.accent
    m.tickPlate.translation = [w - 52, 8]
    m.tickPlate.blendColor = c.success
    m.tick.translation = [w - 46, 14]
    m.tick.blendColor = c.accentFg
    m.ring.translation = [-6, -6]
    m.ring.width = w + 12
    m.ring.height = h + 12
    m.ring.blendColor = c.accent
    m.title.width = w
    m.meta.width = w
    m.meta.color = c.fgMuted
    vpi_content()
end sub

sub vpi_content()
    item = m.top.itemContent
    vpi_watch(item)
    if item = invalid then return
    m.title.text = item.title
    m.placeholderText.text = item.title
    m.poster.uri = item.HDPosterUrl
    meta = ""
    if item.hasField("meta") then meta = item.meta
    m.meta.text = meta
    vpi_marks()
    vpi_status()
    vpi_focus()
end sub

' The screen updates progress and watched on the content node in place: follow them.
sub vpi_watch(item as dynamic)
    if m.content <> invalid then
        if item <> invalid and m.content.isSameNode(item) then return
        m.content.unobserveFieldScoped("progress")
        m.content.unobserveFieldScoped("watched")
    end if
    m.content = item
    if item = invalid then return
    if item.hasField("progress") then item.observeFieldScoped("progress", "vpi_marks")
    if item.hasField("watched") then item.observeFieldScoped("watched", "vpi_marks")
end sub

sub vpi_marks()
    item = m.top.itemContent
    if item = invalid then return
    progress = 0.0
    if item.hasField("progress") then progress = item.progress
    watched = false
    if item.hasField("watched") then watched = item.watched = true
    showBar = progress > 0 and not watched
    m.resumeTrack.visible = showBar
    m.resumeFill.visible = showBar
    m.resumeFill.width = m.top.width * progress
    m.tickPlate.visible = watched
    m.tick.visible = watched
end sub

sub vpi_status()
    m.poster.visible = m.poster.loadStatus = "ready"
end sub

' Grows the poster up to 6 % with the grid's focus animation; the labels move down with it.
sub vpi_focus()
    c = th_colors()
    f = 0.0
    if m.top.gridHasFocus then f = m.top.focusPercent
    s = 1 + 0.06 * f
    m.art.scale = [s, s]
    m.ring.opacity = f
    grow = m.posterH * 0.03 * f
    m.title.translation = [0, m.posterH + 14 + grow]
    m.meta.translation = [0, m.posterH + 46 + grow]
    m.meta.opacity = f
    if f > 0.5 then
        m.title.color = c.fg
    else
        m.title.color = c.fgMuted
    end if
end sub
