package com.philly.tsrustiptv.tv.ui.streaming.looks

import com.philly.tsrustiptv.tv.ui.streaming.look.CaptionMode
import com.philly.tsrustiptv.tv.ui.streaming.look.CardKind
import com.philly.tsrustiptv.tv.ui.streaming.look.Faces
import com.philly.tsrustiptv.tv.ui.streaming.look.FeaturedVariant
import com.philly.tsrustiptv.tv.ui.streaming.look.FocusKind
import com.philly.tsrustiptv.tv.ui.streaming.look.LookCaps
import com.philly.tsrustiptv.tv.ui.streaming.look.LookEntrance
import com.philly.tsrustiptv.tv.ui.streaming.look.LookFocus
import com.philly.tsrustiptv.tv.ui.streaming.look.LookPalette
import com.philly.tsrustiptv.tv.ui.streaming.look.LookShape
import com.philly.tsrustiptv.tv.ui.streaming.look.LookSpec
import com.philly.tsrustiptv.tv.ui.streaming.look.LookType
import com.philly.tsrustiptv.tv.ui.streaming.look.MarkTone
import com.philly.tsrustiptv.tv.ui.streaming.look.WordmarkPath
import com.philly.tsrustiptv.tv.ui.streaming.look.WordmarkSpec

/**
 * Netflix: a near-black screening room, from the desktop look (services/netflix/theme.css).
 *
 * The page is the service's #141414 with greys stepping up from it, white titles and #b3b3b3
 * secondary text. The brand red #e50914 is a fill and a mark only: the wordmark, the focused
 * button, progress bars and the ring. Red text takes a lighter tone (#ff5f66) that holds 4.5:1
 * on every surface. The ring is the red over an 80 % black band, so it stands off red box art and
 * the red wordmark alike, as on the desktop.
 *
 * Wide box art with no caption until a card has focus. Focus grows the card to 1.08 with a dark
 * shadow rather than a coloured glow, the nearest a remote gets to the service's expanding card.
 * The numbered top row takes Bebas Neue numerals. Titles and headings are Hanken Grotesk
 * ExtraBold, set a little tight, as the desktop sets them. Corners are the service's 4 px, which
 * is 3 dp at the TV's scale.
 */
val NetflixLook: LookSpec = LookSpec(
    id = "netflix",
    palette = LookPalette(
        bg = 0xFF141414,
        surface = 0xFF181818,
        surface2 = 0xFF222222,
        // The resting button fill: the service's grey veil over dark art, lighter than the cards.
        surface3 = 0xFF3A3A3A,
        selected = 0xFF333333,
        edge = 0xFF2E2E2E,
        fg = 0xFFFFFFFF,
        fgMuted = 0xFFB3B3B3,
        // The desktop's #999 reads 4.4:1 on the selected grey; one step lighter reads 4.7:1.
        fgSubtle = 0xFFA6A6A6,
        accent = 0xFFE50914,
        accentFg = 0xFFFFFFFF,
        accentText = 0xFFFF5F66,
        danger = 0xFFFF7A7A,
        success = 0xFF46D369,
        live = 0xFFE50914,
        scrim = 0xB8000000,
        plate = 0xFFE5E5E5,
        onImage = 0xFFFFFFFF,
        onImageMuted = 0xFFD6D6D6,
        band = 0xCC000000,
        // A shadow, not a light: the service lifts a card off the page without colouring it.
        glow = 0xFF000000,
        brand = 0xFFE50914,
        brandInk = 0xFFFFFFFF,
        mark = 0xFFE50914,
        // The desktop's top-ten outline grey (4.7:1 on the page).
        numeral = 0xFF808080,
    ),
    type = LookType(
        face = Faces.HankenGrotesk,
        displaySp = 38f,
        headlineSp = 24f,
        titleSp = 20f,
        displayWeight = 800,
        titleWeight = 600,
        trackingEm = -0.015f,
        numerals = Faces.BebasNeue,
        // The desktop sets only the kicker in capitals, tracked wide; buttons and rail titles stay in sentence case.
        capitals = LookCaps(kicker = true, trackingEm = 0.28f),
        // Bebas Neue ships 400 only: the desktop's numerals use it at 400.
        numeralsWeight = 400,
    ),
    shape = LookShape(
        cardRadiusDp = 3f,
        buttonRadiusDp = 3f,
        cardKind = CardKind.WIDE,
        continueKind = CardKind.WIDE,
    ),
    focus = LookFocus(kind = FocusKind.GROW, scale = 1.08f, ms = 220, caption = CaptionMode.FOCUSED),
    featured = FeaturedVariant.BILLBOARD,
    entrance = LookEntrance(durationMs = 1100),
    wordmark = WordmarkSpec(
        viewBoxW = 282.12f,
        viewBoxH = 85.99f,
        paths = listOf(
            WordmarkPath(
                "M16.80 85.99L0 85.99L0 0.05L17.68 0.05L25.59 41.21L25.59 0.05L42.19 0.05L42.19 85.99L25.39" +
                " 85.99L16.80 43.02L16.80 85.99Z" +
                "M86.30 85.99L50.80 85.99L50.80 0.05L85.18 0.05L85.18 16.65L68.29 16.65L68.29 33.40L84.50" +
                " 33.40L84.50 49.56L68.29 49.56L68.29 69.24L86.30 69.24L86.30 85.99Z" +
                "M117.53 85.99L100.34 85.99L100.34 16.55L90.13 16.55L90.13 0.05L127.73 0.05L127.73 16.55L117.53" +
                " 16.55L117.53 85.99Z" +
                "M150.80 85.99L133.52 85.99L133.52 0.05L167.89 0.05L167.89 16.80L150.80 16.80L150.80" +
                " 30.47L167.01 30.47L167.01 47.02L150.80 47.02L150.80 85.99Z" +
                "M209.27 85.99L174.41 85.99L174.41 0.05L191.60 0.05L191.60 71.34L209.27 71.34L209.27 85.99Z" +
                "M230.98 85.99L214.38 85.99L214.38 0.05L230.98 0.05L230.98 85.99Z" +
                "M253.75 85.99L236.32 85.99L245.55 40.43L238.23 0L255.02 0L259.47 29.54L263.42 0L280.27 0L272.94" +
                " 40.43L282.12 85.99L264.74 85.99L259.32 52.39L253.75 85.99Z",
                MarkTone.MARK,
            ),
        ),
    ),
)
