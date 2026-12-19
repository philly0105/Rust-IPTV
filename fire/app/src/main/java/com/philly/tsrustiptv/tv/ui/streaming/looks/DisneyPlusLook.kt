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
 * Disney+: a navy so deep it reads as night, from the desktop look (services/disney-plus/theme.css).
 *
 * The page is #040714 with navy surfaces, the service's soft white #f9f9f9 for text and a light
 * aurora cyan for the kicker. Focus is the desktop card's signature: the hairline edge every card
 * carries at rest (10 % white) turns into a near-white ring, the card grows 5 % over 250 ms, and
 * a cyan light rises around it. The focused button is the same soft white with navy text, as Play
 * is on the service.
 *
 * Posters for the rows, wide cards for Continue watching, no captions until focus. The featured
 * title sits in a large rounded frame, the TV's form of the desktop's banner carousel. Type is
 * Nunito Sans ExtraBold. The card's 10.7 px corner is 7 dp at the TV's scale and the buttons'
 * 4 px is 3 dp.
 */
val DisneyPlusLook: LookSpec = LookSpec(
    id = "disney-plus",
    palette = LookPalette(
        bg = 0xFF040714,
        surface = 0xFF0F1323,
        surface2 = 0xFF171B2C,
        surface3 = 0xFF20253A,
        selected = 0xFF262C44,
        edge = 0xFF2B3149,
        fg = 0xFFF9F9F9,
        fgMuted = 0xFFCACACA,
        fgSubtle = 0xFFA0A4B2,
        accent = 0xFFF9F9F9,
        accentFg = 0xFF040714,
        accentText = 0xFF66D3F4,
        danger = 0xFFFF8A80,
        success = 0xFF4FD8A5,
        live = 0xFFC8303A,
        scrim = 0xCC040714,
        plate = 0xFFEEF0F4,
        onImage = 0xFFF9F9F9,
        onImageMuted = 0xFFD6D8DE,
        band = 0xFF040714,
        // The desktop's glow token, the aurora cyan: a light that rises around a focused card.
        glow = 0xFF02D6E8,
        brand = 0xFF0063E5,
        brandInk = 0xFFFFFFFF,
        mark = 0xFFF9F9F9,
    ),
    type = LookType(
        face = Faces.NunitoSans,
        displaySp = 36f,
        headlineSp = 24f,
        titleSp = 19f,
        displayWeight = 800,
        titleWeight = 800,
        // Tracked capitals on the kicker, the buttons and the brand names, all 0.12em on the desktop;
        // rail titles and titles stay as written.
        capitals = LookCaps(kicker = true, buttons = true, brands = true, trackingEm = 0.12f, buttonTrackingEm = 0.12f),
    ),
    shape = LookShape(
        cardRadiusDp = 7f,
        buttonRadiusDp = 3f,
        cardKind = CardKind.POSTER,
        continueKind = CardKind.WIDE,
        restBorder = 0x1AF9F9F9,
    ),
    focus = LookFocus(kind = FocusKind.GROW, scale = 1.05f, ms = 250, caption = CaptionMode.FOCUSED),
    featured = FeaturedVariant.FRAMED,
    entrance = LookEntrance(durationMs = 1000),
    wordmark = WordmarkSpec(
        viewBoxW = 362.5f,
        viewBoxH = 91.9f,
        paths = listOf(
            WordmarkPath(
                "M6.10 1.90L30 1.90Q37.20 1.90 42.80 4.60Q48.40 7.30 52.25 12.15Q56.10 17 58.05 23.35Q60 29.70" +
                " 60 36.90L60 36.90Q60 46.60 56.50 54.55Q53 62.50 46.35 67.20Q39.70 71.90 30 71.90L30 71.90L6.10" +
                " 71.90Q3.50 71.90 1.75 70.15Q0 68.40 0 65.80L0 65.80L0 8Q0 5.40 1.75 3.65Q3.50 1.90 6.10" +
                " 1.90L6.10 1.90Z" +
                "M11.90 60.40L29 60.40Q35.30 60.40 39.30 57.15Q43.30 53.90 45.15 48.55Q47 43.20 47 36.90L47" +
                " 36.90Q47 32.20 45.95 27.95Q44.90 23.70 42.70 20.45Q40.50 17.20 37.10 15.30Q33.70 13.40 29" +
                " 13.40L29 13.40L11.50 13.40L12.50 12.50L12.50 61.50L11.90 60.40Z" +
                "M80.80 24.50L80.80 65.80Q80.80 68.40 79.10 70.15Q77.40 71.90 74.80 71.90L74.80 71.90Q72.20" +
                " 71.90 70.50 70.15Q68.80 68.40 68.80 65.80L68.80 65.80L68.80 24.50Q68.80 21.90 70.50" +
                " 20.15Q72.20 18.40 74.80 18.40L74.80 18.40Q77.40 18.40 79.10 20.15Q80.80 21.90 80.80" +
                " 24.50L80.80 24.50Z" +
                "M74.70 11.90L74.70 11.90Q71.30 11.90 69.90 10.80Q68.50 9.70 68.50 6.90L68.50 6.90L68.50 5Q68.50" +
                " 2.10 70.05 1.05Q71.60 0 74.80 0L74.80 0Q78.30 0 79.70 1.10Q81.10 2.20 81.10 5L81.10 5L81.10" +
                " 6.90Q81.10 9.80 79.60 10.85Q78.10 11.90 74.70 11.90Z" +
                "M89 63.60L89 63.60Q88 62.20 88.10 60.00Q88.20 57.80 90.70 56.20L90.70 56.20Q92.30 55.20 94.10" +
                " 55.35Q95.90 55.50 97.60 57.20L97.60 57.20Q100.50 60.10 103.70 61.70Q106.90 63.30 111.70" +
                " 63.30L111.70 63.30Q113.20 63.20 115 62.85Q116.80 62.50 118.15 61.25Q119.50 60.00 119.50" +
                " 57.40L119.50 57.40Q119.50 55.20 118 53.90Q116.50 52.60 114.05 51.70Q111.60 50.80 108.60" +
                " 50L108.60 50Q105.50 49.10 102.25 48Q99 46.90 96.30 45.15Q93.60 43.40 91.90 40.50Q90.20 37.60" +
                " 90.20 33.20L90.20 33.20Q90.20 28.20 93 24.70Q95.80 21.20 100.25 19.30Q104.70 17.40 109.60" +
                " 17.40L109.60 17.40Q112.70 17.40 116.10 18.15Q119.50 18.90 122.60 20.55Q125.70 22.20 127.80" +
                " 24.90L127.80 24.90Q128.90 26.40 129.10 28.50Q129.30 30.60 127.20 32.30L127.20 32.30Q125.70" +
                " 33.50 123.70 33.35Q121.70 33.20 120.40 32L120.40 32Q118.70 29.80 115.85 28.50Q113 27.20 109.30" +
                " 27.20L109.30 27.20Q107.80 27.20 106.05 27.55Q104.30 27.90 103 29.05Q101.70 30.20 101.70" +
                " 32.70L101.70 32.70Q101.70 35.00 103.20 36.35Q104.70 37.70 107.25 38.55Q109.80 39.40 112.70" +
                " 40.20L112.70 40.20Q115.70 41 118.80 42.10Q121.90 43.20 124.50 45Q127.10 46.80 128.70" +
                " 49.65Q130.30 52.50 130.30 56.90L130.30 56.90Q130.30 62.00 127.30 65.60Q124.30 69.20 119.80" +
                " 71.05Q115.30 72.90 110.60 72.90L110.60 72.90Q104.70 72.90 98.80 70.85Q92.90 68.80 89 63.60Z" +
                "M167.90 17.40L167.90 17.40Q175.30 17.40 179.15 20.50Q183 23.60 184.45 28.75Q185.90 33.90 185.90" +
                " 40.20L185.90 40.20L185.90 65.80Q185.90 68.40 184.20 70.15Q182.50 71.90 179.90 71.90L179.90" +
                " 71.90Q177.30 71.90 175.60 70.15Q173.90 68.40 173.90 65.80L173.90 65.80L173.90 40.20Q173.90" +
                " 36.90 173.05 34.25Q172.20 31.60 170 30Q167.80 28.40 163.70 28.40L163.70 28.40Q159.70 28.40" +
                " 156.95 30Q154.20 31.60 152.75 34.25Q151.30 36.90 151.30 40.20L151.30 40.20L151.30 65.80Q151.30" +
                " 68.40 149.60 70.15Q147.90 71.90 145.30 71.90L145.30 71.90Q142.70 71.90 141 70.15Q139.30 68.40" +
                " 139.30 65.80L139.30 65.80L139.30 24.50Q139.30 21.90 141 20.15Q142.70 18.40 145.30 18.40L145.30" +
                " 18.40Q147.90 18.40 149.60 20.15Q151.30 21.90 151.30 24.50L151.30 24.50L151.30 28.80L149.80" +
                " 28.50Q150.70 26.80 152.40 24.85Q154.10 22.90 156.40 21.20Q158.70 19.50 161.60 18.45Q164.50" +
                " 17.40 167.90 17.40Z" +
                "M223.10 72.90L223.10 72.90Q214.60 72.90 208.35 69.35Q202.10 65.80 198.75 59.70Q195.40 53.60" +
                " 195.40 45.90L195.40 45.90Q195.40 36.90 199.05 30.55Q202.70 24.20 208.60 20.80Q214.50 17.40" +
                " 221.10 17.40L221.10 17.40Q226.20 17.40 230.75 19.50Q235.30 21.60 238.80 25.25Q242.30 28.90" +
                " 244.35 33.70Q246.40 38.50 246.40 43.90L246.40 43.90Q246.30 46.30 244.50 47.80Q242.70 49.30" +
                " 240.30 49.30L240.30 49.30L202.10 49.30L199.10 39.30L235.80 39.30L233.60 41.30L233.60" +
                " 38.60Q233.40 35.70 231.55 33.40Q229.70 31.10 226.95 29.75Q224.20 28.40 221.10 28.40L221.10" +
                " 28.40Q218.10 28.40 215.50 29.20Q212.90 30 211 31.90Q209.10 33.80 208 37.00Q206.90 40.20 206.90" +
                " 45.10L206.90 45.10Q206.90 50.50 209.15 54.25Q211.40 58.00 214.95 59.95Q218.50 61.90 222.50" +
                " 61.90L222.50 61.90Q226.20 61.90 228.40 61.30Q230.60 60.70 231.95 59.85Q233.30 59.00 234.40" +
                " 58.40L234.40 58.40Q236.20 57.50 237.80 57.50L237.80 57.50Q240 57.50 241.45 59.00Q242.90 60.50" +
                " 242.90 62.50L242.90 62.50Q242.90 65.20 240.10 67.40L240.10 67.40Q237.50 69.60 232.80" +
                " 71.25Q228.10 72.90 223.10 72.90Z" +
                "M295.10 18.40L295.10 18.40Q297.70 18.40 299.40 20.15Q301.10 21.90 301.10 24.50L301.10" +
                " 24.50L301.10 67Q301.10 76.20 297.65 81.65Q294.20 87.10 288.40 89.50Q282.60 91.90 275.40" +
                " 91.90L275.40 91.90Q272.20 91.90 268.60 91.40Q265 90.90 262.70 89.90L262.70 89.90Q259.70 88.60" +
                " 258.55 86.65Q257.40 84.70 258.10 82.50L258.10 82.50Q259 79.60 261 78.55Q263 77.50 265.20" +
                " 78.30L265.20 78.30Q266.80 78.80 269.40 79.85Q272 80.90 275.40 80.90L275.40 80.90Q280 80.90" +
                " 283.05 79.65Q286.10 78.40 287.65 75.45Q289.20 72.50 289.20 67.40L289.20 67.40L289.20" +
                " 60.70L291.30 63.10Q289.60 66.40 287.05 68.55Q284.50 70.70 281 71.80Q277.50 72.90 273 72.90L273" +
                " 72.90Q267.70 72.90 263.75 70.45Q259.80 68 257.60 63.65Q255.40 59.30 255.40 53.70L255.40" +
                " 53.70L255.40 24.50Q255.40 21.90 257.10 20.15Q258.80 18.40 261.40 18.40L261.40 18.40Q264 18.40" +
                " 265.70 20.15Q267.40 21.90 267.40 24.50L267.40 24.50L267.40 50.10Q267.40 56.60 270.25" +
                " 59.25Q273.10 61.90 278.20 61.90L278.20 61.90Q281.70 61.90 284.10 60.55Q286.50 59.20 287.80" +
                " 56.55Q289.10 53.90 289.10 50.10L289.10 50.10L289.10 24.50Q289.10 21.90 290.80 20.15Q292.50" +
                " 18.40 295.10 18.40Z" +
                "M356.90 44.30L316.20 44.30Q313.80 44.30 312.20 42.70Q310.60 41.10 310.60 38.70L310.60" +
                " 38.70Q310.60 36.30 312.20 34.80Q313.80 33.30 316.20 33.30L316.20 33.30L356.90 33.30Q359.30" +
                " 33.30 360.90 34.85Q362.50 36.40 362.50 38.80L362.50 38.80Q362.50 41.20 360.90 42.75Q359.30" +
                " 44.30 356.90 44.30L356.90 44.30Z" +
                "M336.40 63.80L336.40 63.80Q333.60 63.80 331.75 62.00Q329.90 60.20 329.90 57.40L329.90" +
                " 57.40L329.90 18.40Q329.90 15.60 331.80 13.80Q333.70 12 336.50 12L336.50 12Q339.40 12 341.15" +
                " 13.80Q342.90 15.60 342.90 18.40L342.90 18.40L342.90 57.40Q342.90 60.20 341.10 62.00Q339.30" +
                " 63.80 336.40 63.80Z",
                MarkTone.MARK,
            ),
        ),
    ),
)
