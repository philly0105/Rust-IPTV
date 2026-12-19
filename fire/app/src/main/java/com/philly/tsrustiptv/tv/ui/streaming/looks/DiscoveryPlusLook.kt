// The Discovery+ look, from the desktop's finished design (services/discovery-plus): a graphite
// page with a cool cast, white type, and one blue doing all the work. Wide 16:9 tiles with small
// corners carry their title under them, and focus does not grow a tile: it lights a blue halo
// around it, as the desktop's keyboard focus does. Titles are Manrope ExtraBold. The wordmark's
// letters are white and its plus is the brighter mark blue.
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

val DiscoveryPlusLook: LookSpec = LookSpec(
    id = "discovery-plus",
    palette = LookPalette(
        bg = 0xFF1A1C21,
        surface = 0xFF1F2229,
        surface2 = 0xFF262A33,
        surface3 = 0xFF2E333E,
        selected = 0xFF2C3A52,
        edge = 0xFF343A46,
        fg = 0xFFFFFFFF,
        fgMuted = 0xFFD1D2D4,
        fgSubtle = 0xFFACAEB3,
        // The accent is both the ring and the focused button's fill. The tile blue (#1968c7) reads
        // only 2.6:1 on the highest panel, so this is the service's own hover cut of it (#2175d9):
        // 3.1:1 as a ring on that panel and still 4.5:1 under white button text.
        accent = 0xFF2175D9,
        accentFg = 0xFFFFFFFF,
        // The link blue, for small accent text such as the kicker.
        accentText = 0xFF6EB0FF,
        danger = 0xFFFF738C,
        success = 0xFF4CC77A,
        live = 0xFFFF8080,
        scrim = 0xC708090C,
        plate = 0xFFECEEF2,
        onImage = 0xFFFFFFFF,
        onImageMuted = 0xFFD8DADE,
        band = 0xFF1A1C21,
        // The desktop's focus glow, the bright mark blue at half strength.
        glow = 0x802789FF,
        brand = 0xFF1968C7,
        brandInk = 0xFFFFFFFF,
        mark = 0xFF2789FF,
    ),
    type = LookType(
        face = Faces.Manrope,
        displaySp = 36f,
        headlineSp = 24f,
        titleSp = 18f,
        displayWeight = 800,
        titleWeight = 600,
        // A touch tight, as the desktop sets its banner titles.
        trackingEm = -0.01f,
    ),
    shape = LookShape(
        // Desktop 6 px tiles and buttons, at 0.66.
        cardRadiusDp = 4f,
        buttonRadiusDp = 4f,
        cardKind = CardKind.WIDE,
        continueKind = CardKind.WIDE,
    ),
    // The desktop's hover opens a preview panel, which a remote has no use for; its keyboard focus
    // is a blue ring in a blue halo with no growth. 150 ms is the service's own control timing.
    focus = LookFocus(kind = FocusKind.GLOW, scale = 1f, ms = 150, caption = CaptionMode.ALWAYS),
    featured = FeaturedVariant.BILLBOARD,
    entrance = LookEntrance(durationMs = 950),
    wordmark = WordmarkSpec(
        viewBoxW = 538f,
        viewBoxH = 98.9f,
        paths = listOf(
            WordmarkPath(
                "M26.90 79.50L26.90 79.50Q19.30 79.50 13.20 76.05Q7.10 72.60 3.55 66.40Q0 60.20 0 51.80L0" +
                " 51.80Q0 43.30 3.55 37.10Q7.10 30.90 13.20 27.50Q19.30 24.10 26.90 24.10L26.90 24.10Q33.70" +
                " 24.10 38.80 27.10Q43.90 30.10 46.70 36.20Q49.50 42.30 49.50 51.80L49.50 51.80Q49.50 61.20" +
                " 46.80 67.35Q44.10 73.50 39.05 76.50Q34 79.50 26.90 79.50Z" +
                "M29.60 66.70L29.60 66.70Q33.40 66.70 36.50 64.90Q39.60 63.10 41.45 59.75Q43.30 56.40 43.30" +
                " 51.80L43.30 51.80Q43.30 47.10 41.45 43.80Q39.60 40.50 36.50 38.70Q33.40 36.90 29.60" +
                " 36.90L29.60 36.90Q25.70 36.90 22.60 38.70Q19.50 40.50 17.65 43.80Q15.80 47.10 15.80" +
                " 51.80L15.80 51.80Q15.80 56.40 17.65 59.75Q19.50 63.10 22.60 64.90Q25.70 66.70 29.60 66.70Z" +
                "M58.60 78.70L43.70 78.70L43.70 67.70L44.00 51.70L43.00 35.80L43.00 4.50L58.60 4.50L58.60 78.70Z" +
                "M86.60 78.70L71 78.70L71 24.90L86.60 24.90L86.60 78.70Z" +
                "M78.80 17.40L78.80 17.40Q74.50 17.40 71.80 14.90Q69.10 12.40 69.10 8.70L69.10 8.70Q69.10 5" +
                " 71.80 2.50Q74.50 0 78.80 0L78.80 0Q83.10 0 85.80 2.35Q88.50 4.70 88.50 8.40L88.50 8.40Q88.50" +
                " 12.30 85.85 14.85Q83.20 17.40 78.80 17.40Z" +
                "M117.20 79.50L117.20 79.50Q110.30 79.50 103.95 77.85Q97.60 76.20 93.90 73.70L93.90 73.70L99.10" +
                " 62.50Q102.80 64.80 107.85 66.25Q112.90 67.70 117.80 67.70L117.80 67.70Q123.20 67.70 125.45" +
                " 66.40Q127.70 65.10 127.70 62.80L127.70 62.80Q127.70 60.90 125.95 59.95Q124.20 59 121.30" +
                " 58.50Q118.40 58 114.95 57.50Q111.50 57 108 56.15Q104.50 55.30 101.60 53.60Q98.70 51.90 96.95" +
                " 49Q95.20 46.10 95.20 41.50L95.20 41.50Q95.20 36.40 98.15 32.50Q101.10 28.60 106.70" +
                " 26.35Q112.30 24.10 120.10 24.10L120.10 24.10Q125.60 24.10 131.30 25.30Q137 26.50 140.80" +
                " 28.80L140.80 28.80L135.60 39.90Q131.70 37.60 127.75 36.75Q123.80 35.90 120.10 35.90L120.10" +
                " 35.90Q114.90 35.90 112.50 37.30Q110.10 38.70 110.10 40.90L110.10 40.90Q110.10 42.90 111.85" +
                " 43.90Q113.60 44.90 116.50 45.50Q119.40 46.10 122.85 46.55Q126.30 47 129.80 47.90Q133.30 48.80" +
                " 136.15 50.45Q139 52.10 140.80 54.95Q142.60 57.80 142.60 62.40L142.60 62.40Q142.60 67.40 139.60" +
                " 71.25Q136.60 75.10 130.95 77.30Q125.30 79.50 117.20 79.50Z" +
                "M176.20 79.50L176.20 79.50Q167.50 79.50 160.70 75.95Q153.90 72.40 150.05 66.10Q146.20 59.80" +
                " 146.20 51.80L146.20 51.80Q146.20 43.70 150.05 37.45Q153.90 31.20 160.70 27.65Q167.50 24.10" +
                " 176.20 24.10L176.20 24.10Q184.70 24.10 191 27.65Q197.30 31.20 200.30 37.80L200.30 37.80L188.20" +
                " 44.30Q186.10 40.50 182.95 38.70Q179.80 36.90 176.10 36.90L176.10 36.90Q172.10 36.90 168.90" +
                " 38.70Q165.70 40.50 163.85 43.80Q162 47.10 162 51.80L162 51.80Q162 56.50 163.85 59.80Q165.70" +
                " 63.10 168.90 64.90Q172.10 66.70 176.10 66.70L176.10 66.70Q179.80 66.70 182.95 64.95Q186.10" +
                " 63.20 188.20 59.30L188.20 59.30L200.30 65.90Q197.30 72.40 191 75.95Q184.70 79.50 176.20 79.50Z" +
                "M232.90 79.50L232.90 79.50Q224.30 79.50 217.65 75.90Q211 72.30 207.15 66.05Q203.30 59.80 203.30" +
                " 51.80L203.30 51.80Q203.30 43.70 207.15 37.45Q211 31.20 217.65 27.65Q224.30 24.10 232.90" +
                " 24.10L232.90 24.10Q241.40 24.10 248.10 27.65Q254.80 31.20 258.60 37.40Q262.40 43.60 262.40" +
                " 51.80L262.40 51.80Q262.40 59.80 258.60 66.05Q254.80 72.30 248.10 75.90Q241.40 79.50 232.90" +
                " 79.50Z" +
                "M232.90 66.70L232.90 66.70Q236.80 66.70 239.90 64.90Q243 63.10 244.80 59.75Q246.60 56.40 246.60" +
                " 51.80L246.60 51.80Q246.60 47.10 244.80 43.80Q243 40.50 239.90 38.70Q236.80 36.90 232.90" +
                " 36.90L232.90 36.90Q229 36.90 225.90 38.70Q222.80 40.50 220.95 43.80Q219.10 47.10 219.10" +
                " 51.80L219.10 51.80Q219.10 56.40 220.95 59.75Q222.80 63.10 225.90 64.90Q229 66.70 232.90 66.70Z" +
                "M301.50 78.70L285.40 78.70L262.80 24.90L278.90 24.90L297.70 71.20L289.70 71.20L309.20" +
                " 24.90L324.20 24.90L301.50 78.70Z" +
                "M355.30 79.50L355.30 79.50Q346.10 79.50 339.15 75.90Q332.20 72.30 328.40 66.05Q324.60 59.80" +
                " 324.60 51.80L324.60 51.80Q324.60 43.70 328.35 37.45Q332.10 31.20 338.60 27.65Q345.10 24.10" +
                " 353.30 24.10L353.30 24.10Q361.20 24.10 367.55 27.45Q373.90 30.80 377.60 37.05Q381.30 43.30" +
                " 381.30 52L381.30 52Q381.30 52.90 381.20 54.05Q381.10 55.20 381.00 56.20L381.00 56.20L337.30" +
                " 56.20L337.30 47.10L372.80 47.10L366.80 49.80Q366.80 45.60 365.10 42.50Q363.40 39.40 360.40" +
                " 37.65Q357.40 35.90 353.40 35.90L353.40 35.90Q349.40 35.90 346.35 37.65Q343.30 39.40 341.60" +
                " 42.55Q339.90 45.70 339.90 50L339.90 50L339.90 52.40Q339.90 56.80 341.85 60.15Q343.80 63.50" +
                " 347.35 65.25Q350.90 67 355.70 67L355.70 67Q360.00 67 363.25 65.70Q366.50 64.40 369.20" +
                " 61.80L369.20 61.80L377.50 70.80Q373.80 75 368.20 77.25Q362.60 79.50 355.30 79.50Z" +
                "M405.30 78.70L389.70 78.70L389.70 24.90L404.60 24.90L404.60 40.10L402.50 35.70Q404.90 30 410.20" +
                " 27.05Q415.50 24.10 423.10 24.10L423.10 24.10L423.10 38.50Q422.10 38.40 421.30 38.35Q420.50" +
                " 38.30 419.60 38.30L419.60 38.30Q413.20 38.30 409.25 41.95Q405.30 45.60 405.30 53.30L405.30" +
                " 53.30L405.30 78.70Z" +
                "M437.60 98.90L437.60 98.90Q433.40 98.90 429.30 97.60Q425.20 96.30 422.60 94L422.60 94L428.30" +
                " 82.90Q430.10 84.50 432.45 85.40Q434.80 86.30 437.10 86.30L437.10 86.30Q440.40 86.30 442.35" +
                " 84.75Q444.30 83.20 445.90 79.60L445.90 79.60L448.70 73L449.90 71.30L469.20 24.90L484.20" +
                " 24.90L459.90 82Q457.30 88.50 453.95 92.20Q450.60 95.90 446.55 97.40Q442.50 98.90 437.60 98.90Z" +
                "M457.50 69.90L446.80 80.80L422.80 24.90L438.90 24.90L457.50 69.90Z",
                MarkTone.INK,
            ),
            WordmarkPath(
                "M497.2 31.5h33.6a5.2 5.2 0 0 1 5.2 5.2v2.6a5.2 5.2 0 0 1 -5.2 5.2h-33.6a5.2 5.2 0 0 1 -5.2" +
                " -5.2v-2.6a5.2 5.2 0 0 1 5.2 -5.2Z" +
                "M512.7 16h2.6a5.2 5.2 0 0 1 5.2 5.2v33.6a5.2 5.2 0 0 1 -5.2 5.2h-2.6a5.2 5.2 0 0 1 -5.2" +
                " -5.2v-33.6a5.2 5.2 0 0 1 5.2 -5.2Z",
                MarkTone.MARK,
            ),
        ),
    ),
)
