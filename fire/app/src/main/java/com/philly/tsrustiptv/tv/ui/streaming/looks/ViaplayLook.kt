// The Viaplay look, from the desktop's finished design (services/viaplay): a blue-violet night
// floor, near-white type, pill buttons, and the brand's magenta to red gradient only where it marks
// something (the i's dot in the wordmark). Rounded posters grow a little under focus inside a
// magenta halo and show their title only then, as the desktop's rows carry no title lines. Titles
// are Figtree ExtraBold.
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
import com.philly.tsrustiptv.tv.ui.streaming.look.WordmarkCircle
import com.philly.tsrustiptv.tv.ui.streaming.look.WordmarkPath
import com.philly.tsrustiptv.tv.ui.streaming.look.WordmarkSpec

val ViaplayLook: LookSpec = LookSpec(
    id = "viaplay",
    palette = LookPalette(
        bg = 0xFF1B1B24,
        surface = 0xFF252433,
        surface2 = 0xFF302F3E,
        surface3 = 0xFF3B3A4A,
        selected = 0xFF43304A,
        edge = 0xFF3B3A4A,
        fg = 0xFFF1F0FA,
        fgMuted = 0xFFD4D3DD,
        fgSubtle = 0xFFB9B7C5,
        // The desktop's focus rose: the magenta (#d80c50) reads only 2.5:1 on the highest panel,
        // and no magenta both rings 3:1 there and carries white text at 4.5:1. The focused button
        // therefore takes the rose with the floor colour as its text, as the desktop's own
        // accent buttons do; the magenta stays in the halo, the wall tile and the gradient.
        accent = 0xFFFF5C86,
        accentFg = 0xFF1B1B24,
        accentText = 0xFFFE9CA5,
        danger = 0xFFFAA090,
        success = 0xFF84D989,
        live = 0xFFFF9AA6,
        scrim = 0xB80E0E14,
        plate = 0xFFF1F0FA,
        onImage = 0xFFFFFFFF,
        onImageMuted = 0xFFDCDBE5,
        band = 0xFF1B1B24,
        glow = 0x80D80C50,
        brand = 0xFFD80C50,
        brandInk = 0xFFFFFFFF,
        mark = 0xFFFF4D7A,
        gradient = listOf(0xFFCC0099, 0xFFFF0000),
    ),
    type = LookType(
        face = Faces.Figtree,
        displaySp = 36f,
        headlineSp = 24f,
        titleSp = 18f,
        displayWeight = 800,
        titleWeight = 600,
        trackingEm = -0.01f,
        // The desktop sets only the kicker in tracked capitals.
        capitals = LookCaps(kicker = true, trackingEm = 0.12f),
    ),
    shape = LookShape(
        // Desktop 8 px tiles at 0.66; buttons are pills.
        cardRadiusDp = 5f,
        buttonRadiusDp = 999f,
        cardKind = CardKind.POSTER,
        continueKind = CardKind.WIDE,
    ),
    focus = LookFocus(kind = FocusKind.GROW, scale = 1.05f, ms = 200, caption = CaptionMode.FOCUSED),
    featured = FeaturedVariant.BILLBOARD,
    entrance = LookEntrance(durationMs = 960),
    wordmark = WordmarkSpec(
        viewBoxW = 324.6f,
        viewBoxH = 95.2f,
        paths = listOf(
            WordmarkPath(
                "M35.80 74L20.30 74L0 24L16.10 24L28.10 56.20L40 24L56.10 24L35.80 74Z" +
                "M76.30 74L60.70 74L60.70 24L76.30 24L76.30 74Z" +
                "M101.50 75.20L101.50 75.20Q92.60 75.20 87.70 71.20Q82.80 67.20 82.80 59.90L82.80 59.90Q82.80 52" +
                " 87.90 48.10Q93.00 44.20 102.20 44.20L102.20 44.20L114.40 44.20Q113.90 40.20 112.05" +
                " 37.95Q110.20 35.70 106.10 35.70L106.10 35.70Q103.30 35.70 101.20 37Q99.10 38.30 97.60" +
                " 40.60L97.60 40.60L84.00 36.10Q85.70 32.40 88.65 29.40Q91.60 26.40 95.90 24.60Q100.20 22.80" +
                " 105.90 22.80L105.90 22.80Q113.70 22.80 119.10 25.70Q124.50 28.60 127.20 33.80Q129.90 39 129.90" +
                " 46.10L129.90 46.10L129.70 74L115.10 74L114.90 68.90Q112.90 72 109.50 73.60Q106.10 75.20 101.50" +
                " 75.20Z" +
                "M104.90 63.40L104.90 63.40Q107.80 63.40 110.00 62.20Q112.20 61 113.45 58.95Q114.70 56.90 114.70" +
                " 54.50L114.70 54.50L114.70 54.20L108.10 54.20Q103.10 54.20 100.90 55.60Q98.70 57 98.70" +
                " 59.50L98.70 59.50Q98.70 61.30 100.35 62.35Q102.00 63.40 104.90 63.40Z" +
                "M153.50 94L137.90 94L137.90 24L152.60 24L153.20 30.40Q155.60 26.70 159.25 24.75Q162.90 22.80" +
                " 167.70 22.80L167.70 22.80Q174.70 22.80 179.80 25.95Q184.90 29.10 187.60 34.95Q190.30 40.80" +
                " 190.30 49L190.30 49Q190.30 57.10 187.60 63Q184.90 68.90 179.80 72.05Q174.70 75.20 167.70" +
                " 75.20L167.70 75.20Q163.00 75.20 159.45 73.35Q155.90 71.50 153.50 68L153.50 68L153.50 94Z" +
                "M163.70 60.80L163.70 60.80Q166.70 60.80 169.00 59.30Q171.30 57.80 172.70 55.15Q174.10 52.50" +
                " 174.10 49L174.10 49Q174.10 45.50 172.80 42.85Q171.50 40.20 169.15 38.70Q166.80 37.20 163.80" +
                " 37.20L163.80 37.20Q160.80 37.20 158.45 38.70Q156.10 40.20 154.80 42.90Q153.50 45.60 153.50" +
                " 49L153.50 49Q153.50 52.50 154.80 55.15Q156.10 57.80 158.40 59.30Q160.70 60.80 163.70 60.80Z" +
                "M211.50 74L195.90 74L195.90 4L211.50 4L211.50 74Z" +
                "M235.80 75.20L235.80 75.20Q226.90 75.20 222.00 71.20Q217.10 67.20 217.10 59.90L217.10" +
                " 59.90Q217.10 52 222.20 48.10Q227.30 44.20 236.50 44.20L236.50 44.20L248.70 44.20Q248.20 40.20" +
                " 246.35 37.95Q244.50 35.70 240.40 35.70L240.40 35.70Q237.60 35.70 235.50 37Q233.40 38.30 231.90" +
                " 40.60L231.90 40.60L218.30 36.10Q220.00 32.40 222.95 29.40Q225.90 26.40 230.20 24.60Q234.50" +
                " 22.80 240.20 22.80L240.20 22.80Q248.00 22.80 253.40 25.70Q258.80 28.60 261.50 33.80Q264.20 39" +
                " 264.20 46.10L264.20 46.10L264 74L249.40 74L249.20 68.90Q247.20 72 243.80 73.60Q240.40 75.20" +
                " 235.80 75.20Z" +
                "M239.20 63.40L239.20 63.40Q242.10 63.40 244.30 62.20Q246.50 61 247.75 58.95Q249.00 56.90 249.00" +
                " 54.50L249.00 54.50L249.00 54.20L242.40 54.20Q237.40 54.20 235.20 55.60Q233.00 57 233.00" +
                " 59.50L233.00 59.50Q233.00 61.30 234.65 62.35Q236.30 63.40 239.20 63.40Z" +
                "M282.60 95.20L282.60 95.20Q279.40 95.20 275.85 94Q272.30 92.80 269.90 91.40L269.90 91.40L275.70" +
                " 78.70Q277.10 79.70 278.45 80.20Q279.80 80.70 280.90 80.70L280.90 80.70Q282.80 80.70 284.30" +
                " 79.75Q285.80 78.80 286.70 76.70L286.70 76.70L288.10 73.20L265.10 24L282.40 24L295.20" +
                " 55.70L307.30 24L324.60 24L302.50 77Q300.30 82.40 297.90 86.50Q295.50 90.60 291.95 92.90Q288.40" +
                " 95.20 282.60 95.20Z",
                MarkTone.INK,
            ),
        ),
        circles = listOf(
            WordmarkCircle(68.5f, 8.8f, 8.8f, MarkTone.GRADIENT),
        ),
    ),
)
