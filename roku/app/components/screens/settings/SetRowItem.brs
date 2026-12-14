' SetRowItem (owner: settings): one row of a settings list. See SetRowItem.xml.

sub init()
    m.bg = m.top.findNode("bg")
    m.ring = m.top.findNode("ring")
    m.bar = m.top.findNode("bar")
    m.icon = m.top.findNode("icon")
    m.swatch = m.top.findNode("swatch")
    m.titleLabel = m.top.findNode("titleLabel")
    m.descLabel = m.top.findNode("descLabel")
    m.valueLabel = m.top.findNode("valueLabel")
    m.track = m.top.findNode("track")
    m.knob = m.top.findNode("knob")
    m.check = m.top.findNode("check")
    m.meterBar = m.top.findNode("meterBar")
    m.check.uri = th_icon("check")
    th_font(m.descLabel, "caption", false)
    th_font(m.valueLabel, "body", false)
    m.content = invalid
    m.d = invalid
    if m.global <> invalid then m.global.observeField("accent", "sri_paint")
end sub

' A new content node (lists recycle item components), or a field change on it (`rev`).
sub sri_content()
    item = m.top.itemContent
    if m.content <> invalid then
        if item = invalid or not m.content.isSameNode(item) then
            m.content.unobserveFieldScoped("rev")
            m.content = invalid
        end if
    end if
    if item = invalid then return
    if m.content = invalid or not m.content.isSameNode(item) then
        m.content = item
        if item.hasField("rev") then item.observeFieldScoped("rev", "sri_content")
    end if
    m.d = {
        kind: sri_field(item, "kind", "info"),
        title: item.title,
        desc: item.description,
        value: sri_field(item, "value", ""),
        on: sri_field(item, "on", false) = true,
        danger: sri_field(item, "danger", false) = true,
        icon: sri_field(item, "icon", ""),
        swatch: sri_field(item, "swatch", ""),
        meter: sri_field(item, "meter", 0.0),
        current: sri_field(item, "current", false) = true,
        w: sri_field(item, "w", 600),
        h: sri_field(item, "h", 80)
    }
    sri_layout()
    sri_paint()
end sub

function sri_field(item as object, name as string, fallback as dynamic) as dynamic
    if not item.hasField(name) then return fallback
    v = item.getField(name)
    if v = invalid then return fallback
    return v
end function

sub sri_layout()
    d = m.d
    w = d.w
    h = d.h
    for each n in [m.bg, m.ring]
        n.width = w
        n.height = h
    end for
    m.bar.visible = false
    m.track.visible = false
    m.knob.visible = false
    m.check.visible = false
    m.meterBar.visible = false
    m.swatch.visible = false
    m.descLabel.visible = false
    m.valueLabel.visible = false
    m.icon.visible = d.icon <> ""
    if d.icon <> "" then m.icon.uri = th_icon(d.icon)

    if d.kind = "section" then
        sri_layoutSection(w, h)
    else if d.kind = "check" then
        sri_layoutCheck(w, h)
    else
        sri_layoutOption(w, h)
    end if
end sub

sub sri_layoutSection(w as float, h as float)
    th_font(m.titleLabel, "body", true)
    m.icon.translation = [24, (h - 36) / 2]
    x = 24
    if m.icon.visible then x = 80
    m.titleLabel.translation = [x, 0]
    m.titleLabel.width = w - x - 16
    m.titleLabel.height = h
    m.titleLabel.vertAlign = "center"
    m.titleLabel.text = m.d.title
    m.bar.translation = [0, 16]
    m.bar.height = h - 32
end sub

sub sri_layoutCheck(w as float, h as float)
    th_font(m.titleLabel, "body", false)
    x = 28
    if m.d.swatch <> "" then
        m.swatch.visible = true
        m.swatch.translation = [28, (h - 36) / 2]
        x = 84
    end if
    m.titleLabel.translation = [x, 0]
    m.titleLabel.width = w - x - 88
    m.titleLabel.height = h
    m.titleLabel.vertAlign = "center"
    m.titleLabel.text = m.d.title
    m.check.translation = [w - 28 - 36, (h - 36) / 2]
    m.check.visible = m.d.current
end sub

' Settings rows: title and description on the left, the value (or a switch) on the right.
sub sri_layoutOption(w as float, h as float)
    d = m.d
    pad = 32
    th_font(m.titleLabel, "body", true)
    x = pad
    if m.icon.visible then
        m.icon.translation = [pad, 18]
        if d.desc = "" then m.icon.translation = [pad, (h - 36) / 2]
        x = pad + 36 + 20
    end if

    value = d.value
    rightW = 0
    if d.kind = "toggle" then
        rightW = 76 + 16 + 80
    else if value <> "" then
        rightW = 420
    end if
    textW = w - x - pad
    if rightW > 0 then textW = textW - rightW - 24

    m.titleLabel.translation = [x, 16]
    m.titleLabel.width = textW
    m.titleLabel.height = 36
    m.titleLabel.vertAlign = "center"
    m.titleLabel.text = d.title
    if d.desc = "" then
        m.titleLabel.translation = [x, 0]
        m.titleLabel.height = h
    else
        m.descLabel.visible = true
        m.descLabel.translation = [x, 56]
        m.descLabel.width = textW
        if d.kind = "meter" then
            m.descLabel.maxLines = 1
        else
            m.descLabel.maxLines = 2
        end if
        m.descLabel.text = d.desc
    end if

    right = w - pad
    if d.kind = "toggle" then
        m.track.visible = true
        m.knob.visible = true
        m.track.translation = [right - 76, (h - 40) / 2]
        if d.on then
            m.knob.translation = [right - 76 + 40, (h - 32) / 2]
        else
            m.knob.translation = [right - 76 + 4, (h - 32) / 2]
        end if
        right = right - 76 - 16
    end if

    if value <> "" or d.kind = "toggle" then
        m.valueLabel.visible = true
        m.valueLabel.text = value
        m.valueLabel.width = 0
        rectW = m.valueLabel.boundingRect().width
        maxW = rightW
        if d.kind = "toggle" then maxW = 80
        if d.swatch <> "" then maxW = maxW - 52
        if rectW > maxW then rectW = maxW
        m.valueLabel.width = rectW
        m.valueLabel.height = h
        m.valueLabel.horizAlign = "right"
        m.valueLabel.translation = [right - rectW, 0]
        if d.swatch <> "" then
            m.swatch.visible = true
            m.swatch.translation = [right - rectW - 16 - 36, (h - 36) / 2]
        end if
    end if

    if d.kind = "meter" then
        m.meterBar.visible = true
        m.meterBar.translation = [x, h - 26]
        m.meterBar.width = textW
        m.meterBar.progress = d.meter
    end if
end sub

sub sri_paint()
    if m.d = invalid then return
    c = th_colors()
    d = m.d
    f = 0.0
    if m.top.listHasFocus then f = m.top.focusPercent
    focused = f >= 0.5

    if d.kind = "section" or d.kind = "check" then
        m.ring.opacity = 0
        if m.top.listHasFocus then
            m.bg.blendColor = c.accent
            m.bg.opacity = f
        else if d.current and d.kind = "section" then
            m.bg.blendColor = c.selected
            m.bg.opacity = 1
        else
            m.bg.opacity = 0
        end if
        m.bar.color = c.accent
        m.bar.visible = d.kind = "section" and d.current and not m.top.listHasFocus
        if focused then
            ink = c.accentFg
        else if d.current or d.kind = "check" then
            ink = c.fg
        else
            ink = c.fgMuted
        end if
        m.titleLabel.color = ink
        m.icon.blendColor = ink
        if d.kind = "check" then
            if focused then
                m.check.blendColor = c.accentFg
            else
                m.check.blendColor = c.accent
            end if
            m.swatch.blendColor = d.swatch
        end if
        return
    end if

    m.bg.blendColor = c.selected
    m.bg.opacity = f
    m.ring.blendColor = c.accent
    m.ring.opacity = f
    if d.danger then
        m.titleLabel.color = c.danger
        m.icon.blendColor = c.danger
    else
        m.titleLabel.color = c.fg
        if focused then
            m.icon.blendColor = c.accent
        else
            m.icon.blendColor = c.fgMuted
        end if
    end if
    if focused then
        m.descLabel.color = c.fg
    else
        m.descLabel.color = c.fgMuted
    end if
    if d.kind = "choice" then
        m.valueLabel.color = c.fg
    else if d.kind = "lock" then
        m.valueLabel.color = c.accent
        m.valueLabel.visible = focused
    else
        m.valueLabel.color = c.fgMuted
    end if
    if d.swatch <> "" then m.swatch.blendColor = d.swatch
    if d.kind = "toggle" then
        if d.on then
            m.track.blendColor = c.accent
            m.knob.blendColor = c.accentFg
        else
            m.track.blendColor = c.surface3
            m.knob.blendColor = c.fgMuted
        end if
    end if
    if d.kind = "meter" then m.meterBar.color = c.accent
end sub
