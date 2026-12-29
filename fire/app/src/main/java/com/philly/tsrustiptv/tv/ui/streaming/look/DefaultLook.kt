package com.philly.tsrustiptv.tv.ui.streaming.look

/**
 * The look every service starts from, and the values its parts take below look level Full: a dark
 * navy page with an amber accent, the band in the page colour, the app's face, poster cards at
 * 8 dp, 8 dp buttons, growth to 1.06 over 140 ms, a billboard featured title, a 900 ms entrance and
 * a plain box as the wordmark. It is a look of its own: the app's room, which takes its colour from
 * the picture on the page, stops at a service page's door.
 */
val DefaultLook: LookSpec = LookSpec(
    id = "default",
    palette = LookPalette(
        bg = 0xFF0C1320,
        surface = 0xFF121A29,
        surface2 = 0xFF182131,
        surface3 = 0xFF202A3C,
        selected = 0xFF233047,
        edge = 0xFF252F40,
        fg = 0xFFE3E7EE,
        fgMuted = 0xFFA9B3C5,
        fgSubtle = 0xFF8F9AB0,
        accent = 0xFFF5B544,
        accentFg = 0xFF1B1204,
        accentText = 0xFFF5B544,
        scrim = 0xB8040810,
        band = 0xFF0C1320,
        brand = 0xFFE6E8EC,
        brandInk = 0xFF15171B,
        mark = 0xFFE3E7EE,
    ),
    type = LookType(face = null),
    shape = LookShape(
        cardRadiusDp = 8f,
        buttonRadiusDp = 8f,
        cardKind = CardKind.POSTER,
        continueKind = CardKind.POSTER,
    ),
    focus = LookFocus(kind = FocusKind.GROW, scale = 1.06f, ms = 140, caption = CaptionMode.ALWAYS),
    featured = FeaturedVariant.BILLBOARD,
    entrance = LookEntrance(durationMs = 900),
    wordmark = WordmarkSpec(
        viewBoxW = 120f,
        viewBoxH = 40f,
        // A rounded box, no letters: a service without its own mark still has a shape to place.
        paths = listOf(
            WordmarkPath(
                "M6 0h108a6 6 0 0 1 6 6v28a6 6 0 0 1 -6 6h-108a6 6 0 0 1 -6 -6v-28a6 6 0 0 1 6 -6Z",
                MarkTone.MARK,
            ),
        ),
    ),
)
