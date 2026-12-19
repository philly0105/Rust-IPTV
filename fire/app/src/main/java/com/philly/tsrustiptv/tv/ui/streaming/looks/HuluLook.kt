// The Hulu look, from the desktop's finished design (services/hulu): a near-black page with a cool
// cast whose panels climb toward the slate teal of the brand gradient, and Hulu green for
// everything that marks: the wordmark, the ring, focused buttons, progress and the kicker. Titles
// are set in Albert Sans ExtraBold. Rows are the service's wide tiles with the title always shown,
// so Continue watching holds its progress bar and episode label like every other row.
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

val HuluLook: LookSpec = LookSpec(
    id = "hulu",
    palette = LookPalette(
        bg = 0xFF0B0E12,
        surface = 0xFF141A20,
        surface2 = 0xFF1B232A,
        surface3 = 0xFF243039,
        selected = 0xFF26343F,
        edge = 0xFF29343E,
        fg = 0xFFFFFFFF,
        fgMuted = 0xFFC6CED4,
        fgSubtle = 0xFF9BA7B0,
        // Hulu green is bright enough to stand as text on every surface, so one green does both jobs.
        accent = 0xFF1CE783,
        accentFg = 0xFF040405,
        accentText = 0xFF1CE783,
        danger = 0xFFFF8077,
        success = 0xFF4FF0A0,
        live = 0xFFFF746B,
        scrim = 0xC7040405,
        plate = 0xFFEEF1F3,
        onImage = 0xFFFFFFFF,
        onImageMuted = 0xFFD6DDE2,
        band = 0xFF0B0E12,
        glow = 0x4D1CE783,
        brand = 0xFF1CE783,
        brandInk = 0xFF040405,
        mark = 0xFF1CE783,
    ),
    type = LookType(
        face = Faces.AlbertSans,
        displaySp = 36f,
        headlineSp = 26f,
        titleSp = 18f,
        displayWeight = 800,
        titleWeight = 800,
        trackingEm = -0.01f,
        // Kicker, buttons, rail titles and brand names in tracked capitals (the desktop's --hulu-caps);
        // titles stay in sentence case. Its buttons are spaced 0.1em, apart from the labels' 0.14.
        capitals = LookCaps(kicker = true, buttons = true, headings = true, brands = true, trackingEm = 0.14f, buttonTrackingEm = 0.1f),
    ),
    shape = LookShape(
        // Desktop 6 px at 0.66.
        cardRadiusDp = 4f,
        buttonRadiusDp = 4f,
        cardKind = CardKind.WIDE,
        continueKind = CardKind.WIDE,
    ),
    focus = LookFocus(kind = FocusKind.GROW, scale = 1.04f, ms = 240, caption = CaptionMode.ALWAYS),
    featured = FeaturedVariant.BILLBOARD,
    entrance = LookEntrance(durationMs = 1100),
    wordmark = WordmarkSpec(
        viewBoxW = 220.6f,
        viewBoxH = 72f,
        paths = listOf(
            WordmarkPath(
                "M22.20 71L2.70 71Q1.60 71 0.80 70.20Q0 69.40 0 68.30L0 68.30L0 2.70Q0 1.60 0.80 0.80Q1.60 0" +
                " 2.70 0L2.70 0L22.20 0Q23.30 0 24.10 0.80Q24.90 1.60 24.90 2.70L24.90 2.70L24.90 24.20Q27.50" +
                " 21.30 31.50 19.65Q35.50 18 40.10 18L40.10 18Q45.20 18 49.75 20.40Q54.30 22.80 57.15 27.80Q60" +
                " 32.80 60 40.70L60 40.70L60 68.30Q60 69.40 59.20 70.20Q58.40 71 57.30 71L57.30 71L37.70" +
                " 71Q36.60 71 35.80 70.20Q35 69.40 35 68.30L35 68.30L35 41.40Q35 38.70 33.70 37.30Q32.40 35.90" +
                " 30 35.90L30 35.90Q27.60 35.90 26.25 37.30Q24.90 38.70 24.90 41.40L24.90 41.40L24.90" +
                " 68.30Q24.90 69.40 24.10 70.20Q23.30 71 22.20 71L22.20 71Z" +
                "M85.40 72L85.40 72Q80.40 72 75.95 69.60Q71.50 67.20 68.75 62.20Q66 57.20 66 49.30L66 49.30L66" +
                " 21.70Q66 20.60 66.80 19.80Q67.60 19 68.70 19L68.70 19L87.80 19Q88.90 19 89.70 19.80Q90.50" +
                " 20.60 90.50 21.70L90.50 21.70L90.50 48.60Q90.50 54.10 95.50 54.10L95.50 54.10Q97.90 54.10" +
                " 99.20 52.70Q100.50 51.30 100.50 48.60L100.50 48.60L100.50 21.70Q100.50 20.60 101.30" +
                " 19.80Q102.10 19 103.20 19L103.20 19L122.20 19Q123.30 19 124.10 19.80Q124.90 20.60 124.90" +
                " 21.70L124.90 21.70L124.90 68.30Q124.90 69.40 124.10 70.20Q123.30 71 122.20 71L122.20 71L104.70" +
                " 71Q103.60 71 102.80 70.20Q102 69.40 102 68.30L102 68.30L102 65Q99.50 68.70 95.10 70.35Q90.70" +
                " 72 85.40 72Z" +
                "M152.50 71L134.60 71Q133.50 71 132.70 70.20Q131.90 69.40 131.90 68.30L131.90 68.30L131.90" +
                " 2.70Q131.90 1.60 132.70 0.80Q133.50 0 134.60 0L134.60 0L152.50 0Q153.60 0 154.40 0.80Q155.20" +
                " 1.60 155.20 2.70L155.20 2.70L155.20 68.30Q155.20 69.40 154.40 70.20Q153.60 71 152.50 71L152.50" +
                " 71Z" +
                "M181.10 72L181.10 72Q176.10 72 171.65 69.60Q167.20 67.20 164.45 62.20Q161.70 57.20 161.70" +
                " 49.30L161.70 49.30L161.70 21.70Q161.70 20.60 162.50 19.80Q163.30 19 164.40 19L164.40 19L183.50" +
                " 19Q184.60 19 185.40 19.80Q186.20 20.60 186.20 21.70L186.20 21.70L186.20 48.60Q186.20 54.10" +
                " 191.20 54.10L191.20 54.10Q193.60 54.10 194.90 52.70Q196.20 51.30 196.20 48.60L196.20" +
                " 48.60L196.20 21.70Q196.20 20.60 197.00 19.80Q197.80 19 198.90 19L198.90 19L217.90 19Q219.00 19" +
                " 219.80 19.80Q220.60 20.60 220.60 21.70L220.60 21.70L220.60 68.30Q220.60 69.40 219.80" +
                " 70.20Q219.00 71 217.90 71L217.90 71L200.40 71Q199.30 71 198.50 70.20Q197.70 69.40 197.70" +
                " 68.30L197.70 68.30L197.70 65Q195.20 68.70 190.80 70.35Q186.40 72 181.10 72Z",
                MarkTone.MARK,
            ),
        ),
    ),
)
