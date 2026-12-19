// The Paramount+ look, from the desktop's finished design (services/paramount-plus): a night-navy
// page whose panels climb toward the brand blue rather than toward grey, white titles in Plus
// Jakarta Sans ExtraBold pulled tight, and the brand blue (#0064ff) in every fill that marks: the
// focused button, the ring, its halo and progress. A lighter tone of it carries small text, as on
// the desktop, where the full blue drops under 4.5:1. Rows are upright posters that grow 5 % and
// name the title only under focus; Continue watching keeps its wide frames.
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

val ParamountPlusLook: LookSpec = LookSpec(
    id = "paramount-plus",
    palette = LookPalette(
        bg = 0xFF080B17,
        surface = 0xFF10152A,
        surface2 = 0xFF161D38,
        surface3 = 0xFF1E2747,
        selected = 0xFF243064,
        edge = 0xFF2A3456,
        fg = 0xFFF5F7FC,
        fgMuted = 0xFFB9C1D9,
        // The desktop's #97a1bf falls just under 4.5:1 on the selected navy; one step lighter holds it.
        fgSubtle = 0xFF9AA4C2,
        // The brand blue itself, so Play lights the way the service's Watch Now button does. It
        // keeps 3.4:1 on the highest panel and 3.9:1 on the page, and the band and the blue halo
        // carry it over art.
        accent = 0xFF0064FF,
        accentFg = 0xFFFFFFFF,
        accentText = 0xFF6FA2FF,
        danger = 0xFFFF8F8F,
        success = 0xFF5FD99A,
        live = 0xFFFF7F7F,
        scrim = 0xC703050C,
        plate = 0xFFEEF1F8,
        onImage = 0xFFFFFFFF,
        onImageMuted = 0xFFD3D9EA,
        band = 0xFF080B17,
        glow = 0x8C0064FF,
        brand = 0xFF0064FF,
        brandInk = 0xFFFFFFFF,
        // The plus on the page: a lighter blue than the brand's, so it reads on the navy (5.4:1).
        mark = 0xFF3A82FF,
    ),
    type = LookType(
        face = Faces.PlusJakartaSans,
        displaySp = 40f,
        headlineSp = 25f,
        titleSp = 19f,
        displayWeight = 800,
        titleWeight = 800,
        trackingEm = -0.02f,
        // Only the buttons are in capitals on the desktop, spaced 0.08em.
        capitals = LookCaps(buttons = true, buttonTrackingEm = 0.08f),
    ),
    shape = LookShape(
        // Desktop 6 px cards and 4 px squared plates for the calls to action, at 0.66.
        cardRadiusDp = 4f,
        buttonRadiusDp = 3f,
        cardKind = CardKind.POSTER,
        continueKind = CardKind.WIDE,
        // The desktop's faint light edge around every poster at rest.
        restBorder = 0x0FFFFFFF,
    ),
    focus = LookFocus(kind = FocusKind.GROW, scale = 1.05f, ms = 220, caption = CaptionMode.FOCUSED),
    featured = FeaturedVariant.BILLBOARD,
    entrance = LookEntrance(durationMs = 960),
    wordmark = WordmarkSpec(
        viewBoxW = 627f,
        viewBoxH = 70.7f,
        paths = listOf(
            WordmarkPath(
                "M13.0 70L0 70L0 0L28.8 0Q38.1 0 44.8 3Q51.4 6 55.0 11.6Q58.6 17.2 58.6 24.9L58.6 24.9Q58.6 32.6" +
                " 55.0 38.2Q51.4 43.8 44.8 46.8Q38.1 49.8 28.8 49.8L28.8 49.8L7.2 49.8L13.0 43.7L13.0 70Z" +
                "M13.0 4.6L13.0 45.1L7.2 38.8L28.2 38.8Q36.8 38.8 41.2 35.1Q45.5 31.5 45.5 24.9L45.5 24.9Q45.5" +
                " 18.2 41.2 14.6Q36.8 11 28.2 11L28.2 11L7.2 11L13.0 4.6Z" +
                "M115.1 70L103.3 70L103.3 59.2L102.6 56.9L102.6 38Q102.6 32.5 99.3 29.4Q96 26.4 89.3 26.4L89.3" +
                " 26.4Q84.8 26.4 80.5 27.8Q76.1 29.2 73.1 31.7L73.1 31.7L68.2 22.6Q72.5 19.3 78.5 17.6Q84.4 16" +
                " 90.8 16L90.8 16Q102.4 16 108.8 21.5Q115.1 27.1 115.1 38.7L115.1 38.7L115.1 70Z" +
                "M86.5 70.7L86.5 70.7Q80.5 70.7 76 68.7Q71.5 66.6 69.0 63.0Q66.6 59.3 66.6 54.7L66.6 54.7Q66.6" +
                " 50.2 68.8 46.6Q70.9 43 75.8 40.9Q80.7 38.8 88.8 38.8L88.8 38.8L104.3 38.8L104.3 47.1L89.7" +
                " 47.1Q83.3 47.1 81.1 49.1Q78.9 51.2 78.9 54.2L78.9 54.2Q78.9 57.6 81.6 59.6Q84.3 61.6 89.1" +
                " 61.6L89.1 61.6Q93.7 61.6 97.3 59.5Q101 57.4 102.6 53.3L102.6 53.3L104.7 60.8Q102.9 65.5 98.3" +
                " 68.1Q93.6 70.7 86.5 70.7Z" +
                "M142.6 70L130.1 70L130.1 16.6L142 16.6L142 31.3L140.6 27Q143 21.6 148.2 18.8Q153.3 16 161" +
                " 16L161 16L161 27.9Q160.2 27.7 159.5 27.6Q158.8 27.6 158.1 27.6L158.1 27.6Q151 27.6 146.8" +
                " 31.8Q142.6 35.9 142.6 44.1L142.6 44.1L142.6 70Z" +
                "M215.8 70L204 70L204 59.2L203.3 56.9L203.3 38Q203.3 32.5 200 29.4Q196.7 26.4 190 26.4L190" +
                " 26.4Q185.5 26.4 181.2 27.8Q176.8 29.2 173.8 31.7L173.8 31.7L168.9 22.6Q173.2 19.3 179.2" +
                " 17.6Q185.1 16 191.5 16L191.5 16Q203.1 16 209.5 21.5Q215.8 27.1 215.8 38.7L215.8 38.7L215.8 70Z" +
                "M187.2 70.7L187.2 70.7Q181.2 70.7 176.7 68.7Q172.2 66.6 169.8 63.0Q167.3 59.3 167.3 54.7L167.3" +
                " 54.7Q167.3 50.2 169.5 46.6Q171.6 43 176.5 40.9Q181.4 38.8 189.5 38.8L189.5 38.8L205 38.8L205" +
                " 47.1L190.4 47.1Q184 47.1 181.8 49.1Q179.6 51.2 179.6 54.2L179.6 54.2Q179.6 57.6 182.3 59.6Q185" +
                " 61.6 189.8 61.6L189.8 61.6Q194.4 61.6 198.1 59.5Q201.7 57.4 203.3 53.3L203.3 53.3L205.4" +
                " 60.8Q203.6 65.5 199.0 68.1Q194.3 70.7 187.2 70.7Z" +
                "M243.3 70L230.8 70L230.8 16.6L242.7 16.6L242.7 30.8L240.6 26.6Q243.3 21.4 248.5 18.7Q253.6 16" +
                " 260.2 16L260.2 16Q267.7 16 273.3 19.7Q278.8 23.4 280.6 30.9L280.6 30.9L275.7 29.2Q278.3 23.2" +
                " 284.3 19.6Q290.3 16 298.2 16L298.2 16Q304.6 16 309.6 18.5Q314.5 21 317.3 26.1Q320.1 31.3 320.1" +
                " 39.4L320.1 39.4L320.1 70L307.6 70L307.6 41Q307.6 33.9 304.5 30.4Q301.4 26.9 295.6 26.9L295.6" +
                " 26.9Q291.5 26.9 288.4 28.7Q285.2 30.5 283.5 34Q281.7 37.5 281.7 42.9L281.7 42.9L281.7 70L269.2" +
                " 70L269.2 41Q269.2 33.9 266.1 30.4Q263 26.9 257.2 26.9L257.2 26.9Q253.1 26.9 250.0 28.7Q246.8" +
                " 30.5 245.0 34Q243.3 37.5 243.3 42.9L243.3 42.9L243.3 70Z" +
                "M359.1 70.7L359.1 70.7Q350.9 70.7 344.5 67.2Q338.1 63.6 334.4 57.4Q330.7 51.2 330.7 43.3L330.7" +
                " 43.3Q330.7 35.3 334.4 29.1Q338.1 23 344.5 19.5Q350.9 16 359.1 16L359.1 16Q367.4 16 373.9" +
                " 19.5Q380.3 23 384.0 29.1Q387.6 35.2 387.6 43.3L387.6 43.3Q387.6 51.2 384.0 57.4Q380.3 63.6" +
                " 373.9 67.2Q367.4 70.7 359.1 70.7Z" +
                "M359.1 60L359.1 60Q363.7 60 367.3 58Q370.9 56 373.0 52.2Q375.0 48.4 375.0 43.3L375.0 43.3Q375.0" +
                " 38.1 373.0 34.4Q370.9 30.6 367.3 28.6Q363.7 26.6 359.2 26.6L359.2 26.6Q354.6 26.6 351.1" +
                " 28.6Q347.5 30.6 345.4 34.4Q343.3 38.1 343.3 43.3L343.3 43.3Q343.3 48.4 345.4 52.2Q347.5 56" +
                " 351.1 58Q354.6 60 359.1 60Z" +
                "M421.2 70.7L421.2 70.7Q414.4 70.7 409.2 68.2Q404.0 65.6 401.1 60.4Q398.2 55.1 398.2 47.1L398.2" +
                " 47.1L398.2 16.6L410.7 16.6L410.7 45.4Q410.7 52.6 414.0 56.1Q417.2 59.7 423.2 59.7L423.2" +
                " 59.7Q427.6 59.7 430.9 57.9Q434.1 56.1 436.0 52.5Q437.8 48.9 437.8 43.6L437.8 43.6L437.8" +
                " 16.6L450.3 16.6L450.3 70L438.4 70L438.4 55.6L440.5 60Q437.8 65.2 432.6 68.0Q427.4 70.7 421.2" +
                " 70.7Z" +
                "M478.2 70L465.7 70L465.7 16.6L477.6 16.6L477.6 31L475.5 26.6Q478.3 21.5 483.7 18.8Q489.0 16" +
                " 496.0 16L496.0 16Q502.4 16 507.5 18.5Q512.5 21 515.4 26.1Q518.3 31.3 518.3 39.4L518.3" +
                " 39.4L518.3 70L505.8 70L505.8 41Q505.8 33.9 502.5 30.4Q499.1 26.9 493.1 26.9L493.1 26.9Q488.7" +
                " 26.9 485.3 28.7Q481.9 30.5 480.1 34.0Q478.2 37.6 478.2 43L478.2 43L478.2 70Z" +
                "M553.3 70.7L553.3 70.7Q544.5 70.7 539.7 66.2Q534.9 61.6 534.9 52.7L534.9 52.7L534.9 4.8L547.4" +
                " 4.8L547.4 52.4Q547.4 56.2 549.4 58.3Q551.3 60.4 554.8 60.4L554.8 60.4Q559.0 60.4 561.8" +
                " 58.2L561.8 58.2L565.3 67.1Q563.1 68.9 559.9 69.8Q556.7 70.7 553.3 70.7Z" +
                "M561.7 26.6L526.1 26.6L526.1 16.6L561.7 16.6L561.7 26.6Z",
                MarkTone.INK,
            ),
            WordmarkPath(
                "M598.5 0h11v17.5h17.5v11h-17.5v17.5h-11v-17.5h-17.5v-11h17.5z",
                MarkTone.MARK,
            ),
        ),
    ),
)
