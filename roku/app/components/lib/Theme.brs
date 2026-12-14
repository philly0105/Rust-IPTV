' Theme.brs (prefix th_): the look from design.md. Colours are the desktop's dark tokens
' (src/styles/tokens.css) as 0xRRGGBBAA strings, the seven accents are the desktop's accent
' options (amber, teal, violet, rose, lime, sky, coral), and the type scale and layout constants
' every screen uses. The chosen accent lives in m.global.accent (an accent id); th_colors() applies
' it, so a component that draws accent colour observes m.global "accent" and redraws.

' The colour tokens with the current accent applied: bg, surface, surface2, surface3, selected,
' edge, fg, fgMuted, fgSubtle, accent, accentFg, danger, success, live, scrim, plate (logo plate),
' white, clear.
function th_colors() as object
    c = th_baseColors()
    a = th_accent(th_currentAccentId())
    c.accent = a.color
    c.accentFg = a.fg
    return c
end function

function th_baseColors() as object
    return {
        bg: "0x0C1320FF",
        surface: "0x121A29FF",
        surface2: "0x182131FF",
        surface3: "0x202A3CFF",
        selected: "0x233047FF",
        edge: "0x252F40FF",
        fg: "0xE3E7EEFF",
        fgMuted: "0xA9B3C5FF",
        fgSubtle: "0x8F9AB0FF",
        accent: "0xF5B544FF",
        accentFg: "0x1B1204FF",
        danger: "0xFF7A7AFF",
        success: "0x4FD49BFF",
        live: "0xD92D3AFF",
        scrim: "0x040810B8",
        plate: "0xEEF1F5FF",
        white: "0xFFFFFFFF",
        clear: "0x00000000"
    }
end function

' The accent choices in Settings order: [{ id, name, color, fg }]. Colours are the desktop's dark
' theme accent and its ink text (--color-accent / --color-accent-fg).
function th_accents() as object
    return [
        { id: "amber", name: "Amber", color: "0xF5B544FF", fg: "0x1B1204FF" },
        { id: "teal", name: "Teal", color: "0x3CCFBDFF", fg: "0x03201CFF" },
        { id: "violet", name: "Violet", color: "0xB7A0FFFF", fg: "0x170C33FF" },
        { id: "rose", name: "Rose", color: "0xFF8FB3FF", fg: "0x2E0614FF" },
        { id: "lime", name: "Lime", color: "0xB4E05AFF", fg: "0x141F02FF" },
        { id: "sky", name: "Sky", color: "0x6CC2FFFF", fg: "0x03182BFF" },
        { id: "coral", name: "Coral", color: "0xFF9474FF", fg: "0x2B0D04FF" }
    ]
end function

' One accent by id; amber for an unknown id.
function th_accent(id as string) as object
    list = th_accents()
    for each a in list
        if a.id = id then return a
    end for
    return list[0]
end function

' The accent id in use: m.global.accent when it is set, else "amber".
function th_currentAccentId() as string
    g = m.global
    if g = invalid then return "amber"
    if not g.hasField("accent") then return "amber"
    id = g.accent
    if type(id) <> "roString" and type(id) <> "String" then return "amber"
    if id = "" then return "amber"
    return id
end function

' The type scale (px): caption 22, body 26, title 32, headline 42, display 60.
function th_fontSize(role as string) as integer
    if role = "caption" then return 22
    if role = "title" then return 32
    if role = "headline" then return 42
    if role = "display" then return 60
    return 26
end function

' Sets a Label's font to the system font at a role's size: th_font(label, "title", true).
sub th_font(label as object, role as string, bold as boolean)
    if bold then
        label.font = "font:MediumBoldSystemFont"
    else
        label.font = "font:MediumSystemFont"
    end if
    label.font.size = th_fontSize(role)
end sub

' Layout constants (px, FHD 1920x1080).
'   screenW/screenH, safeX (96) / safeY (54): title-safe margins.
'   railCollapsed (176) / railExpanded (400): nav rail widths.
'   contentX (208): left edge of a top-level screen's content (right of the collapsed rail);
'   pushed screens (no rail) start at safeX. contentRight (1824): right edge for both.
'   hintsY (1000): top of the key-hint footer, hintsH (44); content should end above it.
'   gap (24), radius (12), focusMs (140): spacing, corner radius, focus animation.
'   posterW/posterH (220x330, 2:3), rowH (96): channel row height, logoW/logoH (128x72).
function th_layout() as object
    return {
        screenW: 1920,
        screenH: 1080,
        safeX: 96,
        safeY: 54,
        railCollapsed: 176,
        railExpanded: 400,
        contentX: 208,
        contentRight: 1824,
        hintsY: 1000,
        hintsH: 44,
        gap: 24,
        radius: 12,
        focusMs: 140,
        posterW: 220,
        posterH: 330,
        rowH: 96,
        logoW: 128,
        logoH: 72
    }
end function

' Images under pkg:/images that widgets tint with blendColor (white on transparent):
'   fill: rounded rectangle 9-patch (accent fill focus), ring: 4 px rounded outline 9-patch
'   (accent ring focus), pill: fully rounded 9-patch, icon(name): a 48 px glyph from
'   images/icons (home, live, guide, movies, series, search, library, sources, settings, star,
'   lock, check, play, plus, info, alert, refresh, trash, phone, keyboard, back, chevron).
function th_image(name as string) as string
    if name = "fill" then return "pkg:/images/fill.9.png"
    if name = "ring" then return "pkg:/images/ring.9.png"
    if name = "pill" then return "pkg:/images/pill.9.png"
    if name = "spinner" then return "pkg:/images/spinner.png"
    return "pkg:/images/icons/" + name + ".png"
end function

function th_icon(name as string) as string
    return "pkg:/images/icons/" + name + ".png"
end function
