' VodEpisodeItem (owner: vod): see VodEpisodeItem.xml.

sub init()
    m.plate = m.top.findNode("plate")
    m.focusPlate = m.top.findNode("focusPlate")
    m.ring = m.top.findNode("ring")
    m.stillBox = m.top.findNode("stillBox")
    m.still = m.top.findNode("still")
    m.resumeTrack = m.top.findNode("resumeTrack")
    m.resumeFill = m.top.findNode("resumeFill")
    m.tickPlate = m.top.findNode("tickPlate")
    m.tick = m.top.findNode("tick")
    m.title = m.top.findNode("title")
    m.meta = m.top.findNode("meta")
    m.plot = m.top.findNode("plot")
    m.status = m.top.findNode("status")
    th_font(m.title, "body", true)
    th_font(m.meta, "caption", false)
    th_font(m.plot, "caption", false)
    th_font(m.status, "caption", true)
    m.statusKind = ""
    m.content = invalid
    vei_layout()
end sub

sub vei_layout()
    c = th_colors()
    w = m.top.width
    h = m.top.height
    m.plate.width = w
    m.plate.height = h
    m.plate.blendColor = c.surface
    m.plate.opacity = 0.7
    m.focusPlate.width = w
    m.focusPlate.height = h
    m.focusPlate.blendColor = c.selected
    m.ring.translation = [-4, -4]
    m.ring.width = w + 8
    m.ring.height = h + 8
    m.ring.blendColor = c.accent
    m.stillBox.color = c.surface3
    m.resumeTrack.color = c.scrim
    m.resumeFill.color = c.accent
    m.tickPlate.blendColor = c.success
    m.tick.blendColor = c.accentFg
    m.title.width = w - 260 - 200
    m.meta.translation = [w - 200, 16]
    m.meta.width = 180
    m.meta.color = c.fgMuted
    m.plot.width = w - 260 - 24
    m.plot.color = c.fgMuted
    m.status.width = w - 260 - 24
    vei_content()
end sub

sub vei_content()
    item = m.top.itemContent
    vei_watch(item)
    if item = invalid then return
    m.title.text = item.title
    m.still.uri = item.HDPosterUrl
    m.plot.text = item.description
    m.meta.text = vei_text(item, "meta")
    vei_marks()
end sub

' The screen updates the marks on the content node in place: follow them.
sub vei_watch(item as dynamic)
    fields = ["progress", "watched", "status"]
    if m.content <> invalid then
        if item <> invalid and m.content.isSameNode(item) then return
        for each f in fields
            m.content.unobserveFieldScoped(f)
        end for
    end if
    m.content = item
    if item = invalid then return
    for each f in fields
        if item.hasField(f) then item.observeFieldScoped(f, "vei_marks")
    end for
end sub

sub vei_marks()
    item = m.top.itemContent
    if item = invalid then return
    m.status.text = vei_text(item, "status")
    m.statusKind = vei_text(item, "statusKind")
    progress = 0.0
    if item.hasField("progress") then progress = item.progress
    watched = false
    if item.hasField("watched") then watched = item.watched = true
    showBar = progress > 0 and not watched
    m.resumeTrack.visible = showBar
    m.resumeFill.visible = showBar
    m.resumeFill.width = 224 * progress
    m.tickPlate.visible = watched
    m.tick.visible = watched
    vei_focus()
end sub

function vei_text(item as object, field as string) as string
    if not item.hasField(field) then return ""
    v = item.getField(field)
    if type(v) = "roString" or type(v) = "String" then return v
    return ""
end function

sub vei_focus()
    c = th_colors()
    f = 0.0
    if m.top.listHasFocus then f = m.top.focusPercent
    m.focusPlate.opacity = f
    m.ring.opacity = f
    if f > 0.5 then
        m.title.color = c.fg
    else
        m.title.color = c.fgMuted
    end if
    if m.statusKind = "watched" then
        m.status.color = c.success
    else if m.statusKind = "progress" then
        m.status.color = c.accent
    else
        m.status.color = c.fgSubtle
    end if
end sub
