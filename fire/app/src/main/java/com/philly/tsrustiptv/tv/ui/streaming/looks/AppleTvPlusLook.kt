package com.philly.tsrustiptv.tv.ui.streaming.looks

import com.philly.tsrustiptv.tv.ui.streaming.look.CaptionMode
import com.philly.tsrustiptv.tv.ui.streaming.look.CardKind
import com.philly.tsrustiptv.tv.ui.streaming.look.Faces
import com.philly.tsrustiptv.tv.ui.streaming.look.FeaturedVariant
import com.philly.tsrustiptv.tv.ui.streaming.look.FocusKind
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
 * Apple TV+: a black screening room where the art carries all the colour, from the desktop look
 * (services/apple-tv-plus/theme.css).
 *
 * True black with the near-blacks Apple uses for raised material, off-white #f5f5f7 text in a few
 * quieter tones, and no hue of its own. Buttons are pills: the focused one turns into the white
 * pill with black text, the others stay dark glass. The ring is the same off-white over a black
 * band, so it stands off a white pill or pale art.
 *
 * Upright posters with a caption always under them, wide cards for Continue watching, and a
 * numbered top row. Focus grows a card slowly (1.045 over 260 ms, the tvOS feel) and lights a
 * faint grey halo around it, as a lit tile shows on black. Type is Inter Bold, large and tight.
 * The card's 12 px corner is 8 dp at the TV's scale.
 */
val AppleTvPlusLook: LookSpec = LookSpec(
    id = "apple-tv-plus",
    palette = LookPalette(
        bg = 0xFF000000,
        surface = 0xFF161617,
        surface2 = 0xFF1D1D1F,
        surface3 = 0xFF2A2A2D,
        selected = 0xFF2C2C2F,
        edge = 0xFF2E2E31,
        fg = 0xFFF5F5F7,
        fgMuted = 0xFFA1A1A6,
        // The desktop's #949499 reads 4.6:1 on the selected grey; a step lighter keeps a margin.
        fgSubtle = 0xFF98989D,
        accent = 0xFFF5F5F7,
        accentFg = 0xFF000000,
        // The kicker in a quieter white, as the service sets it: the look has no hue of its own.
        accentText = 0xFFD2D2D7,
        danger = 0xFFFF6961,
        success = 0xFF30D158,
        live = 0xFFD70015,
        scrim = 0xB8000000,
        plate = 0xFFF5F5F7,
        onImage = 0xFFFFFFFF,
        onImageMuted = 0xFFD2D2D7,
        band = 0xFF000000,
        glow = 0xFF8E8E93,
        brand = 0xFFF5F5F7,
        brandInk = 0xFF000000,
        mark = 0xFFF5F5F7,
        // The quiet grey of the desktop's top-ten numerals.
        numeral = 0xFF808085,
    ),
    type = LookType(
        face = Faces.Inter,
        displaySp = 40f,
        headlineSp = 26f,
        titleSp = 20f,
        displayWeight = 700,
        titleWeight = 700,
        trackingEm = -0.02f,
        // The desktop's charts set the rank in the heavy cut.
        numeralsWeight = 800,
    ),
    shape = LookShape(
        cardRadiusDp = 8f,
        buttonRadiusDp = 999f,
        cardKind = CardKind.POSTER,
        continueKind = CardKind.WIDE,
    ),
    focus = LookFocus(kind = FocusKind.GROW, scale = 1.045f, ms = 260, caption = CaptionMode.ALWAYS),
    featured = FeaturedVariant.BILLBOARD,
    entrance = LookEntrance(durationMs = 1100),
    wordmark = WordmarkSpec(
        viewBoxW = 486.59f,
        viewBoxH = 93.16f,
        paths = listOf(
            WordmarkPath(
                "M14.26 72.75L0 72.75L25.39 0L41.94 0L67.92 72.75L53.61 72.75L40.67 34.96Q38.77 29.10 36.72" +
                " 21.70Q34.67 14.31 32.18 4.88L32.18 4.88L34.91 4.88Q32.47 14.40 30.49 21.85Q28.52 29.30 26.76" +
                " 34.96L26.76 34.96L14.26 72.75ZM53.13 54.74L14.79 54.74L14.79 44.24L53.13 44.24L53.13 54.74Z" +
                "M87.75 93.16L75.05 93.16L75.05 18.16L87.45 18.16L87.45 27.20L88.28 27.20Q89.26 25.24 91.07" +
                " 23.00Q92.87 20.75 95.97 19.12Q99.07 17.48 103.91 17.48L103.91 17.48Q110.26 17.48 115.33" +
                " 20.70Q120.41 23.93 123.42 30.20Q126.42 36.47 126.42 45.56L126.42 45.56Q126.42 54.54 123.49" +
                " 60.84Q120.56 67.14 115.46 70.43Q110.35 73.73 103.86 73.73L103.86 73.73Q99.22 73.73 96.10" +
                " 72.14Q92.97 70.56 91.12 68.31Q89.26 66.06 88.28 64.11L88.28 64.11L87.75 64.11L87.75 93.16Z" +
                "M100.44 63.28L100.44 63.28Q104.69 63.28 107.57 60.96Q110.45 58.64 111.92 54.61Q113.38 50.59" +
                " 113.38 45.51L113.38 45.51Q113.38 40.43 111.94 36.45Q110.50 32.47 107.62 30.20Q104.74 27.93" +
                " 100.44 27.93L100.44 27.93Q96.24 27.93 93.36 30.13Q90.48 32.32 88.99 36.25Q87.50 40.19 87.50" +
                " 45.51L87.50 45.51Q87.50 50.83 88.99 54.83Q90.48 58.84 93.39 61.06Q96.29 63.28 100.44 63.28Z" +
                "M148.15 93.16L135.45 93.16L135.45 18.16L147.86 18.16L147.86 27.20L148.69 27.20Q149.66 25.24" +
                " 151.47 23.00Q153.28 20.75 156.38 19.12Q159.48 17.48 164.31 17.48L164.31 17.48Q170.66 17.48" +
                " 175.74 20.70Q180.81 23.93 183.82 30.20Q186.82 36.47 186.82 45.56L186.82 45.56Q186.82 54.54" +
                " 183.89 60.84Q180.96 67.14 175.86 70.43Q170.76 73.73 164.26 73.73L164.26 73.73Q159.62 73.73" +
                " 156.50 72.14Q153.37 70.56 151.52 68.31Q149.66 66.06 148.69 64.11L148.69 64.11L148.15" +
                " 64.11L148.15 93.16Z" +
                "M160.84 63.28L160.84 63.28Q165.09 63.28 167.97 60.96Q170.85 58.64 172.32 54.61Q173.78 50.59" +
                " 173.78 45.51L173.78 45.51Q173.78 40.43 172.34 36.45Q170.90 32.47 168.02 30.20Q165.14 27.93" +
                " 160.84 27.93L160.84 27.93Q156.64 27.93 153.76 30.13Q150.88 32.32 149.39 36.25Q147.90 40.19" +
                " 147.90 45.51L147.90 45.51Q147.90 50.83 149.39 54.83Q150.88 58.84 153.79 61.06Q156.69 63.28" +
                " 160.84 63.28ZM195.86 0L208.55 0L208.55 72.75L195.86 72.75L195.86 0Z" +
                "M244.15 73.88L244.15 73.88Q235.90 73.88 229.96 70.41Q224.03 66.94 220.83 60.64Q217.63 54.35" +
                " 217.63 45.80L217.63 45.80Q217.63 37.35 220.78 31.01Q223.93 24.66 229.72 21.07Q235.51 17.48" +
                " 243.32 17.48L243.32 17.48Q248.30 17.48 252.82 19.09Q257.33 20.70 260.82 24.07Q264.31 27.44" +
                " 266.29 32.64Q268.27 37.84 268.27 45.02L268.27 45.02L268.27 49.02L223.64 49.02L223.64" +
                " 40.38L261.97 40.38L256.01 42.92Q256.01 38.33 254.60 34.84Q253.18 31.35 250.37 29.39Q247.57" +
                " 27.44 243.37 27.44L243.37 27.44Q239.17 27.44 236.24 29.42Q233.31 31.40 231.77 34.69Q230.23" +
                " 37.99 230.23 42.04L230.23 42.04L230.23 48.00Q230.23 53.17 231.99 56.74Q233.75 60.30 236.92" +
                " 62.11Q240.10 63.92 244.29 63.92L244.29 63.92Q247.08 63.92 249.35 63.11Q251.62 62.30 253.28" +
                " 60.72Q254.94 59.13 255.77 56.84L255.77 56.84L267.44 59.23Q266.12 63.62 262.95 66.92Q259.77" +
                " 70.21 255.01 72.05Q250.25 73.88 244.15 73.88Z" +
                "M320.13 10.99L297.67 10.99L297.67 0L355.58 0L355.58 10.99L333.17 10.99L333.17 72.75L320.13" +
                " 72.75L320.13 10.99Z" +
                "M402.50 72.75L386 72.75L360.07 0L374.38 0L387.27 37.79Q389.08 43.46 391.18 50.85Q393.28 58.25" +
                " 395.72 67.58L395.72 67.58L392.98 67.58Q395.42 58.11 397.45 50.78Q399.48 43.46 401.23" +
                " 37.79L401.23 37.79L413.73 0L427.99 0L402.50 72.75Z" +
                "M467.54 68.46L456.51 68.46L456.51 19.34L467.54 19.34L467.54 68.46Z" +
                "M486.59 49.07L437.52 49.07L437.52 38.67L486.59 38.67L486.59 49.07Z",
                MarkTone.MARK,
            ),
        ),
    ),
)
