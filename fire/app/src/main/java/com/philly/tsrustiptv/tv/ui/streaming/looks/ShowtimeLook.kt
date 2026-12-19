// The Showtime look, from the desktop's finished design (services/showtime): a black screening
// room cut by one signal red. Headings, buttons and card names are heavy Montserrat capitals,
// corners are nearly square (the brand's shapes are bars, not pills), and every poster carries its
// title under it. The red at full strength fills the focused button and draws the ring; a lighter
// red carries small text, where the full red falls under 4.5:1.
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

val ShowtimeLook: LookSpec = LookSpec(
    id = "showtime",
    palette = LookPalette(
        bg = 0xFF000000,
        surface = 0xFF141414,
        surface2 = 0xFF1C1C1C,
        surface3 = 0xFF262626,
        selected = 0xFF2C2C2C,
        edge = 0xFF2E2E2E,
        fg = 0xFFFFFFFF,
        fgMuted = 0xFFBDBDBD,
        fgSubtle = 0xFF9E9E9E,
        // The tile red (#c8000a) reads only 2.8:1 on the panels, so the ring and the focused button
        // take a brighter cut of it: 3.4:1 on the highest panel, white on it 5:1.
        accent = 0xFFE0000C,
        accentFg = 0xFFFFFFFF,
        accentText = 0xFFFF5C5C,
        danger = 0xFFFF7A70,
        success = 0xFF4FD48A,
        live = 0xFFFF6A6A,
        scrim = 0xCC000000,
        plate = 0xFFEFEFEF,
        onImage = 0xFFFFFFFF,
        onImageMuted = 0xFFD6D6D6,
        band = 0xFF000000,
        glow = 0x61FF2A2A,
        brand = 0xFFC8000A,
        brandInk = 0xFFFFFFFF,
        // The screen red of the desktop's wordmark and marks.
        mark = 0xFFFF2A2A,
    ),
    type = LookType(
        face = Faces.Montserrat,
        // Heavy capitals run wide: smaller than the other looks so two lines hold a long title.
        displaySp = 34f,
        headlineSp = 22f,
        titleSp = 17f,
        displayWeight = 800,
        titleWeight = 800,
        trackingEm = 0.03f,
        // Capitals everywhere, captions under the cards too; the labels tracked as the desktop's rail
        // titles, and its buttons a little wider, at 0.12em.
        capitals = LookCaps(kicker = true, buttons = true, headings = true, brands = true, titles = true, captions = true, trackingEm = 0.1f, buttonTrackingEm = 0.12f),
    ),
    shape = LookShape(
        // Desktop 3 px posters and 2 px buttons, at 0.66, held at the 2 dp floor.
        cardRadiusDp = 2f,
        buttonRadiusDp = 2f,
        cardKind = CardKind.POSTER,
        continueKind = CardKind.WIDE,
    ),
    focus = LookFocus(kind = FocusKind.GROW, scale = 1.05f, ms = 220, caption = CaptionMode.ALWAYS),
    featured = FeaturedVariant.BILLBOARD,
    entrance = LookEntrance(durationMs = 1050),
    wordmark = WordmarkSpec(
        viewBoxW = 328.1f,
        viewBoxH = 89.1f,
        paths = listOf(
            WordmarkPath(
                "M0 83.1h328.1v6h-328.1Z",
                MarkTone.MARK,
            ),
            WordmarkPath(
                "M15.2 75.1L15.2 75.1Q10.8 75.1 7.8 73.6Q4.9 72.1 3.2 69.3Q1.4 66.5 0.7 62.6Q0 58.6 0 53.7L0" +
                " 53.7L10.6 52.7Q10.6 55.1 10.8 57.3Q10.9 59.5 11.4 61.3Q11.9 63.1 12.8 64.1Q13.8 65.2 15.2" +
                " 65.2L15.2 65.2Q17.6 65.2 18.6 63.0Q19.6 60.8 19.6 57.6L19.6 57.6Q19.6 54.4 17.9 51.0Q16.3 47.6" +
                " 14 44.6L14 44.6Q10.1 39.4 7.2 34.9Q4.3 30.5 2.6 26.2Q1.0 21.9 1.0 17.2L1.0 17.2Q1.0 13.5 1.9" +
                " 10.4Q2.9 7.3 4.7 4.9Q6.5 2.6 9.2 1.3Q11.8 0 15.1 0L15.1 0Q19.3 0 22.1 1.4Q25 2.8 26.8 5.4Q28.6" +
                " 8 29.4 11.6Q30.2 15.1 30.2 19.5L30.2 19.5L19.6 20.5Q19.6 18.6 19.4 16.8Q19.3 14.9 18.8" +
                " 13.3Q18.4 11.8 17.5 10.8Q16.6 9.9 15.3 9.9L15.3 9.9Q13.2 9.9 12.4 11.7Q11.6 13.4 11.6" +
                " 16.7L11.6 16.7Q11.6 20.9 13.8 24.8Q16.1 28.7 19.9 33.9L19.9 33.9Q24.4 40.0 27.3 45.2Q30.2 50.3" +
                " 30.2 56.6L30.2 56.6Q30.2 60.5 29.4 63.9Q28.5 67.3 26.7 69.8Q24.9 72.3 22.0 73.7Q19.2 75.1 15.2" +
                " 75.1Z" +
                "M52.8 74.3L42.0 74.3L42.0 0.8L52.8 0.8L52.8 31.2L61.2 31.2L61.2 0.8L72.0 0.8L72.0 74.3L61.2" +
                " 74.3L61.2 42.3L52.8 42.3L52.8 74.3Z" +
                "M99.9 75.1L99.9 75.1Q95.4 75.1 92.2 73Q89.0 70.9 87.2 67.3Q85.5 63.7 85.5 59.2L85.5 59.2L85.5" +
                " 15.9Q85.5 11.3 87.2 7.8Q89.0 4.2 92.2 2.1Q95.4 0 99.9 0L99.9 0Q104.4 0 107.6 2.1Q110.9 4.2" +
                " 112.6 7.8Q114.3 11.4 114.3 15.9L114.3 15.9L114.3 59.2Q114.3 63.7 112.6 67.3Q110.9 70.9 107.6" +
                " 73Q104.4 75.1 99.9 75.1Z" +
                "M99.9 64.6L99.9 64.6Q101.9 64.6 102.7 62.9Q103.5 61.3 103.5 59.2L103.5 59.2L103.5 15.9Q103.5" +
                " 13.8 102.7 12.2Q101.8 10.5 99.9 10.5L99.9 10.5Q98.1 10.5 97.2 12.2Q96.3 13.8 96.3 15.9L96.3" +
                " 15.9L96.3 59.2Q96.3 61.3 97.2 62.9Q98.0 64.6 99.9 64.6Z" +
                "M143.6 74.3L135.2 74.3L125.3 0.8L135.3 0.8L139.6 39.0L139.8 41.4L140.6 41.4L140.9 39.0L145.5" +
                " 0.8L153.3 0.8L157.9 39.0L158.2 41.4L159 41.4L159.2 39.0L163.5 0.8L173.5 0.8L163.6 74.3L155.2" +
                " 74.3L150.2 39.5L149.6 35.2L149.2 35.2L148.6 39.5L143.6 74.3Z" +
                "M203 74.3L192.2 74.3L192.2 11.9L182 11.9L182 0.8L213.2 0.8L213.2 11.9L203 11.9L203 74.3Z" +
                "M235 74.3L224.2 74.3L224.2 0.8L235 0.8L235 74.3Z" +
                "M259 74.3L249 74.3L249 0.8L262.7 0.8L268.6 38.9L269.1 42.8L269.3 42.8L269.8 38.9L275.7" +
                " 0.8L289.4 0.8L289.4 74.3L279.4 74.3L279.4 25.0L278.8 25.0L278.4 28.1L272 74.3L266.4 74.3L260" +
                " 28.1L259.6 25.0L259 25.0L259 74.3Z" +
                "M328.1 74.3L303.4 74.3L303.4 0.8L328.1 0.8L328.1 11.9L314.2 11.9L314.2 31.7L324.2 31.7L324.2" +
                " 42.5L314.2 42.5L314.2 63.2L328.1 63.2L328.1 74.3Z",
                MarkTone.MARK,
            ),
        ),
    ),
)
