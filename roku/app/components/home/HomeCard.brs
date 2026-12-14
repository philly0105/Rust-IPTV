' HomeCard (owner: home): see HomeCard.xml.

sub init()
    m.bg = m.top.findNode("bg")
    m.placeholder = m.top.findNode("placeholder")
    m.image = m.top.findNode("image")
    m.logo = m.top.findNode("logo")
    m.quality = m.top.findNode("quality")
    m.track = m.top.findNode("track")
    m.fill = m.top.findNode("fill")
    m.tick = m.top.findNode("tick")
    m.ring = m.top.findNode("ring")
    m.title = m.top.findNode("title")
    m.subtitle = m.top.findNode("subtitle")
    m.image.observeField("loadStatus", "hc_status")
    hc_layout()
end sub

sub hc_layout()
    c = th_colors()
    met = home_cardMetrics(m.top.cardType)
    w = met.w
    h = met.h
    m.isChannel = m.top.cardType = "channel"
    m.bg.width = w
    m.bg.height = h
    m.ring.translation = [-6, -6]
    m.ring.width = w + 12
    m.ring.height = h + 12
    m.ring.blendColor = c.accent
    if m.isChannel then
        m.logo.visible = true
        m.logo.translation = [20, 20]
        m.logo.width = 144
        m.logo.height = 81
        m.image.visible = false
        m.placeholder.visible = false
        m.tick.visible = false
        th_font(m.quality, "caption", true)
        m.quality.translation = [w - 120, 20]
        m.quality.width = 100
        m.quality.color = c.fgSubtle
        th_font(m.title, "body", true)
        m.title.translation = [20, 110]
        m.title.width = w - 40
        m.title.height = 34
        th_font(m.subtitle, "caption", false)
        m.subtitle.translation = [20, 142]
        m.subtitle.width = w - 40
        m.subtitle.height = 26
        m.track.translation = [20, h - 12]
        m.track.width = w - 40
        m.track.height = 4
        m.fill.translation = [20, h - 12]
        m.fill.height = 4
    else
        m.logo.visible = false
        m.quality.visible = false
        th_font(m.placeholder, "body", true)
        m.placeholder.translation = [12, 0]
        m.placeholder.width = w - 24
        m.placeholder.height = h
        m.image.width = w
        m.image.height = h
        m.image.loadWidth = w
        m.image.loadHeight = h
        m.tick.translation = [w - 46, 10]
        th_font(m.title, "caption", false)
        m.title.translation = [0, h + 12]
        m.title.width = w
        m.title.height = 30
        th_font(m.subtitle, "caption", false)
        m.subtitle.translation = [0, h + 42]
        m.subtitle.width = w
        m.subtitle.height = 30
        m.track.translation = [0, h - 6]
        m.track.width = w
        m.track.height = 6
        m.fill.translation = [0, h - 6]
        m.fill.height = 6
    end if
    hc_model()
end sub

sub hc_model()
    c = th_colors()
    model = m.top.model
    if type(model) <> "roAssociativeArray" then return
    met = home_cardMetrics(m.top.cardType)
    title = u_text(model.title)
    m.title.text = title
    m.subtitle.text = u_text(model.subtitle)
    progress = u_float(model.progress)
    if progress < 0 then progress = 0
    if progress > 1 then progress = 1
    shown = progress > 0
    m.track.visible = shown
    m.fill.visible = shown
    if m.isChannel then
        m.track.color = c.surface3
        m.fill.width = (met.w - 40) * progress
        m.logo.name = title
        q = mdl_qualityLabel(u_str(model.quality))
        m.quality.text = q
        m.quality.visible = q <> ""
    else
        m.track.color = c.scrim
        m.fill.width = met.w * progress
        m.placeholder.text = title
        m.placeholder.color = c.fgSubtle
        m.tick.visible = model.watched = true
        m.tick.blendColor = c.success
    end if
    m.fill.color = c.accent
    hc_image()
    hc_paint()
end sub

' Loads or drops the image (HomeRail decides which cards are near enough to the view).
sub hc_image()
    model = m.top.model
    uri = ""
    if m.top.showImage and type(model) = "roAssociativeArray" then uri = u_text(model.image)
    if m.isChannel then
        if m.logo.uri <> uri then m.logo.uri = uri
    else
        if m.image.uri <> uri then m.image.uri = uri
        hc_status()
    end if
end sub

sub hc_status()
    m.image.visible = (not m.isChannel) and m.image.uri <> "" and m.image.loadStatus = "ready"
    m.placeholder.visible = (not m.isChannel) and not m.image.visible
end sub

sub hc_paint()
    c = th_colors()
    f = m.top.focused
    if f then
        m.ring.opacity = 1
        m.title.color = c.fg
    else
        m.ring.opacity = 0
        if m.isChannel then
            m.title.color = c.fg
        else
            m.title.color = c.fgMuted
        end if
    end if
    if m.isChannel then
        if f then
            m.bg.blendColor = c.selected
            m.subtitle.color = c.fg
        else
            m.bg.blendColor = c.surface2
            m.subtitle.color = c.fgMuted
        end if
    else
        m.bg.blendColor = c.surface2
        m.subtitle.color = c.fgSubtle
    end if
end sub
