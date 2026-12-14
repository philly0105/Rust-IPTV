sub init()
    m.plate = m.top.findNode("plate")
    m.initials = m.top.findNode("initials")
    m.logo = m.top.findNode("logo")
    th_font(m.initials, "title", true)
    m.logo.observeField("loadStatus", "lp_status")
    lp_layout()
end sub

sub lp_layout()
    c = th_colors()
    w = m.top.width
    h = m.top.height
    pad = 6
    m.plate.width = w
    m.plate.height = h
    m.plate.blendColor = c.plate
    m.initials.width = w
    m.initials.height = h
    m.initials.color = c.surface3
    m.initials.text = u_initials(m.top.name)
    m.logo.translation = [pad, pad]
    m.logo.width = w - pad * 2
    m.logo.height = h - pad * 2
    m.logo.loadWidth = w - pad * 2
    m.logo.loadHeight = h - pad * 2
    lp_status()
end sub

sub lp_load()
    m.logo.uri = m.top.uri
    lp_status()
end sub

sub lp_status()
    loaded = m.top.uri <> "" and m.logo.loadStatus = "ready"
    m.initials.visible = not loaded
    m.logo.visible = loaded
end sub
