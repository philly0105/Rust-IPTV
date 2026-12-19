// The Crunchyroll look, from the desktop's finished design (services/crunchyroll): a true black
// page, the service's charcoal panels, white type, and the current orange as the one fill colour:
// the wordmark, the focused button, progress and the ring. Lato carries every heading, with the
// heavy 900 weight and capitals on titles and buttons. Posters have square corners and their
// titles always beneath, and focus neither grows nor lifts a card: it draws the ring and its
// black band only, as the desktop's cards stay in place.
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

val CrunchyrollLook: LookSpec = LookSpec(
    id = "crunchyroll",
    palette = LookPalette(
        bg = 0xFF000000,
        surface = 0xFF141519,
        surface2 = 0xFF23252B,
        surface3 = 0xFF2F3239,
        selected = 0xFF33363E,
        edge = 0xFF2E3037,
        fg = 0xFFFFFFFF,
        fgMuted = 0xFFDADADA,
        fgSubtle = 0xFFA0A0A0,
        // The exact orange: 5:1 as a ring on the highest panel, 7:1 under black button text. On the
        // TV the ring and the focused button are one colour, so the desktop's paler ring, which
        // kept clear of orange fills beside it, is not needed.
        accent = 0xFFFF640A,
        accentFg = 0xFF000000,
        // A lighter orange for small text, which reads on every charcoal.
        accentText = 0xFFFF8A3D,
        danger = 0xFFFF8080,
        success = 0xFF4FD18B,
        live = 0xFFFF7A7A,
        scrim = 0xCC000000,
        plate = 0xFFECEEF2,
        onImage = 0xFFFFFFFF,
        onImageMuted = 0xFFDADADA,
        band = 0xFF000000,
        glow = 0x59FF640A,
        brand = 0xFFFF640A,
        brandInk = 0xFF000000,
        mark = 0xFFFF640A,
    ),
    type = LookType(
        face = Faces.Lato,
        // Heavy capitals run wide: a little under the default so two lines hold a long title.
        displaySp = 34f,
        headlineSp = 22f,
        titleSp = 17f,
        displayWeight = 900,
        titleWeight = 700,
        trackingEm = 0.01f,
        // The desktop sets only its square buttons in capitals: the kicker, rail titles and titles
        // are in mixed case (reference picture streaming-crunchyroll-desktop.png). Buttons at 0.04em.
        capitals = LookCaps(buttons = true, buttonTrackingEm = 0.04f),
    ),
    shape = LookShape(
        // The desktop's posters, buttons and panels are square.
        cardRadiusDp = 0f,
        buttonRadiusDp = 0f,
        cardKind = CardKind.POSTER,
        continueKind = CardKind.WIDE,
    ),
    focus = LookFocus(kind = FocusKind.OUTLINE, scale = 1f, ms = 150, caption = CaptionMode.ALWAYS),
    featured = FeaturedVariant.BILLBOARD,
    entrance = LookEntrance(durationMs = 980),
    wordmark = WordmarkSpec(
        viewBoxW = 583.3f,
        viewBoxH = 90f,
        paths = listOf(
            WordmarkPath(
                "M27 72L27 72Q19.50 72 13.55 69.35Q7.60 66.70 4.05 61.55Q0.50 56.40 0.10 49.10L0.10 49.10Q0" +
                " 47.50 0 45.10Q0 42.70 0.10 41L0.10 41Q0.50 33.60 4 28.45Q7.50 23.30 13.50 20.65Q19.50 18 27" +
                " 18L27 18Q34.40 18 39.65 20.10Q44.90 22.20 48.15 25.30Q51.40 28.40 53.00 31.50Q54.60 34.60" +
                " 54.70 36.70L54.70 36.70Q54.80 37.80 53.95 38.55Q53.10 39.30 52.10 39.30L52.10 39.30L36.00" +
                " 39.30Q34.90 39.30 34.30 38.80Q33.70 38.30 33.20 37.30L33.20 37.30Q32.20 35.10 30.90" +
                " 34.05Q29.60 33 27.40 33L27.40 33Q24.30 33 22.80 35.15Q21.30 37.30 21.20 41.50L21.20 41.50Q21" +
                " 45.60 21.20 48.60L21.20 48.60Q21.40 52.90 22.85 54.95Q24.30 57 27.40 57L27.40 57Q29.90 57" +
                " 31.10 55.95Q32.30 54.90 33.20 52.70L33.20 52.70Q33.60 51.70 34.25 51.15Q34.90 50.60 36.00" +
                " 50.60L36.00 50.60L52.10 50.60Q53.10 50.60 53.95 51.40Q54.80 52.20 54.70 53.30L54.70" +
                " 53.30Q54.60 54.70 53.65 57.05Q52.70 59.40 50.75 61.95Q48.80 64.50 45.60 66.80Q42.40 69.10" +
                " 37.80 70.55Q33.20 72 27 72Z" +
                "M79.70 71L64 71Q62.90 71 62.15 70.25Q61.40 69.50 61.40 68.40L61.40 68.40L61.40 21.60Q61.40" +
                " 20.50 62.15 19.75Q62.90 19 64 19L64 19L78.50 19Q79.60 19 80.35 19.75Q81.10 20.50 81.10" +
                " 21.60L81.10 21.60L81.10 25.30Q84.10 22.40 87.95 20.70Q91.80 19 96.40 19L96.40 19L100.90 19Q102" +
                " 19 102.80 19.75Q103.60 20.50 103.60 21.60L103.60 21.60L103.60 34.50Q103.60 35.60 102.80" +
                " 36.35Q102 37.10 100.90 37.10L100.90 37.10L89.70 37.10Q86.10 37.10 84.20 39Q82.30 40.90 82.30" +
                " 44.50L82.30 44.50L82.30 68.40Q82.30 69.50 81.55 70.25Q80.80 71 79.70 71L79.70 71Z" +
                "M128 72L128 72Q122.70 72 118.25 69.50Q113.80 67 111.15 62Q108.50 57 108.50 49.40L108.50" +
                " 49.40L108.50 21.60Q108.50 20.50 109.25 19.75Q110 19 111.10 19L111.10 19L126.90 19Q128 19" +
                " 128.75 19.75Q129.50 20.50 129.50 21.60L129.50 21.60L129.50 48.70Q129.50 56.40 136.40" +
                " 56.40L136.40 56.40Q139.70 56.40 141.55 54.40Q143.40 52.40 143.40 48.70L143.40 48.70L143.40" +
                " 21.60Q143.40 20.50 144.15 19.75Q144.90 19 146 19L146 19L161.80 19Q162.80 19 163.60" +
                " 19.75Q164.40 20.50 164.40 21.60L164.40 21.60L164.40 68.40Q164.40 69.50 163.60 70.25Q162.80 71" +
                " 161.80 71L161.80 71L147.20 71Q146.10 71 145.35 70.25Q144.60 69.50 144.60 68.40L144.60" +
                " 68.40L144.60 64.80Q142.10 68.50 137.80 70.25Q133.50 72 128 72Z" +
                "M192 71L176.30 71Q175.20 71 174.45 70.25Q173.70 69.50 173.70 68.40L173.70 68.40L173.70" +
                " 21.60Q173.70 20.50 174.45 19.75Q175.20 19 176.30 19L176.30 19L190.80 19Q191.90 19 192.65" +
                " 19.75Q193.40 20.50 193.40 21.60L193.40 21.60L193.40 25.20Q196 22.20 200.30 20.10Q204.60 18" +
                " 210.10 18L210.10 18Q215.50 18 219.90 20.50Q224.30 23 227 28Q229.70 33 229.70 40.60L229.70" +
                " 40.60L229.70 68.40Q229.70 69.50 228.90 70.25Q228.10 71 227 71L227 71L211.20 71Q210.10 71" +
                " 209.35 70.25Q208.60 69.50 208.60 68.40L208.60 68.40L208.60 41.30Q208.60 37.60 206.80 35.60Q205" +
                " 33.60 201.70 33.60L201.70 33.60Q198.40 33.60 196.50 35.60Q194.60 37.60 194.60 41.30L194.60" +
                " 41.30L194.60 68.40Q194.60 69.50 193.85 70.25Q193.10 71 192 71L192 71Z" +
                "M263.70 72L263.70 72Q256.20 72 250.25 69.35Q244.30 66.70 240.75 61.55Q237.20 56.40 236.80" +
                " 49.10L236.80 49.10Q236.70 47.50 236.70 45.10Q236.70 42.70 236.80 41L236.80 41Q237.20 33.60" +
                " 240.70 28.45Q244.20 23.30 250.20 20.65Q256.20 18 263.70 18L263.70 18Q271.10 18 276.35" +
                " 20.10Q281.60 22.20 284.85 25.30Q288.10 28.40 289.70 31.50Q291.30 34.60 291.40 36.70L291.40" +
                " 36.70Q291.50 37.80 290.65 38.55Q289.80 39.30 288.80 39.30L288.80 39.30L272.70 39.30Q271.60" +
                " 39.30 271 38.80Q270.40 38.30 269.90 37.30L269.90 37.30Q268.90 35.10 267.60 34.05Q266.30 33" +
                " 264.10 33L264.10 33Q261 33 259.50 35.15Q258 37.30 257.90 41.50L257.90 41.50Q257.70 45.60" +
                " 257.90 48.60L257.90 48.60Q258.10 52.90 259.55 54.95Q261 57 264.10 57L264.10 57Q266.60 57" +
                " 267.80 55.95Q269 54.90 269.90 52.70L269.90 52.70Q270.30 51.70 270.95 51.15Q271.60 50.60 272.70" +
                " 50.60L272.70 50.60L288.80 50.60Q289.80 50.60 290.65 51.40Q291.50 52.20 291.40 53.30L291.40" +
                " 53.30Q291.30 54.70 290.35 57.05Q289.40 59.40 287.45 61.95Q285.50 64.50 282.30 66.80Q279.10" +
                " 69.10 274.50 70.55Q269.90 72 263.70 72Z" +
                "M316.90 71L300.70 71Q299.60 71 298.85 70.25Q298.10 69.50 298.10 68.40L298.10 68.40L298.10" +
                " 2.60Q298.10 1.50 298.85 0.75Q299.60 0 300.70 0L300.70 0L316.90 0Q317.90 0 318.70 0.75Q319.50" +
                " 1.50 319.50 2.60L319.50 2.60L319.50 24.50Q322.10 21.50 326.05 19.75Q330.00 18 335.00 18L335.00" +
                " 18Q340.40 18 344.95 20.50Q349.50 23 352.25 28Q355.00 33 355.00 40.60L355.00 40.60L355.00" +
                " 68.40Q355.00 69.50 354.20 70.25Q353.40 71 352.40 71L352.40 71L336.10 71Q335.00 71 334.25" +
                " 70.25Q333.50 69.50 333.50 68.40L333.50 68.40L333.50 41.30Q333.50 37.60 331.70 35.60Q329.90" +
                " 33.60 326.60 33.60L326.60 33.60Q323.30 33.60 321.40 35.60Q319.50 37.60 319.50 41.30L319.50" +
                " 41.30L319.50 68.40Q319.50 69.50 318.70 70.25Q317.90 71 316.90 71L316.90 71Z" +
                "M387.50 90L373.80 90Q372.90 90 372.25 89.40Q371.60 88.80 371.60 87.90L371.60 87.90Q371.60 87.70" +
                " 371.65 87.40Q371.70 87.10 371.80 86.70L371.80 86.70L379.80 67.80L360.50 22.30Q360.30 21.70" +
                " 360.30 21.30L360.30 21.30Q360.50 20.40 361.15 19.70Q361.80 19 362.70 19L362.70 19L376.80" +
                " 19Q378.30 19 378.95 19.75Q379.60 20.50 379.90 21.20L379.90 21.20L389.70 47.20L399.80" +
                " 21.20Q400.20 20.40 400.90 19.70Q401.60 19 403 19L403 19L417 19Q417.80 19 418.50 19.65Q419.20" +
                " 20.30 419.20 21.10L419.20 21.10Q419.20 21.70 419 22.30L419 22.30L390.80 87.80Q390.40 88.60" +
                " 389.65 89.30Q388.90 90 387.50 90L387.50 90Z" +
                "M442.80 71L427.10 71Q426 71 425.25 70.25Q424.50 69.50 424.50 68.40L424.50 68.40L424.50" +
                " 21.60Q424.50 20.50 425.25 19.75Q426 19 427.10 19L427.10 19L441.60 19Q442.70 19 443.45" +
                " 19.75Q444.20 20.50 444.20 21.60L444.20 21.60L444.20 25.30Q447.20 22.40 451.05 20.70Q454.90 19" +
                " 459.50 19L459.50 19L464 19Q465.10 19 465.90 19.75Q466.70 20.50 466.70 21.60L466.70" +
                " 21.60L466.70 34.50Q466.70 35.60 465.90 36.35Q465.10 37.10 464 37.10L464 37.10L452.80" +
                " 37.10Q449.20 37.10 447.30 39Q445.40 40.90 445.40 44.50L445.40 44.50L445.40 68.40Q445.40 69.50" +
                " 444.65 70.25Q443.90 71 442.80 71L442.80 71Z" +
                "M498.20 72L498.20 72Q489.40 72 483.35 69.40Q477.30 66.80 474.10 61.75Q470.90 56.70 470.50" +
                " 49.60L470.50 49.60Q470.40 47.50 470.40 45Q470.40 42.50 470.50 40.40L470.50 40.40Q470.90 33.20" +
                " 474.30 28.20Q477.70 23.20 483.75 20.60Q489.80 18 498.20 18L498.20 18Q506.60 18 512.65" +
                " 20.60Q518.70 23.20 522.10 28.20Q525.50 33.20 525.90 40.40L525.90 40.40Q526.10 42.50 526.10" +
                " 45Q526.10 47.50 525.90 49.60L525.90 49.60Q525.50 56.70 522.30 61.75Q519.10 66.80 513.05" +
                " 69.40Q507.00 72 498.20 72Z" +
                "M498.20 57.90L498.20 57.90Q501.90 57.90 503.30 55.70Q504.70 53.50 504.90 49.10L504.90" +
                " 49.10Q505.00 47.60 505.00 45Q505.00 42.40 504.90 40.90L504.90 40.90Q504.70 36.60 503.30" +
                " 34.35Q501.90 32.10 498.20 32.10L498.20 32.10Q494.60 32.10 493.20 34.35Q491.80 36.60 491.50" +
                " 40.90L491.50 40.90Q491.40 42.40 491.40 45Q491.40 47.60 491.50 49.10L491.50 49.10Q491.80 53.50" +
                " 493.20 55.70Q494.60 57.90 498.20 57.90Z" +
                "M551.20 71L536.30 71Q535.20 71 534.45 70.25Q533.70 69.50 533.70 68.40L533.70 68.40L533.70" +
                " 2.60Q533.70 1.50 534.45 0.75Q535.20 0 536.30 0L536.30 0L551.20 0Q552.20 0 553 0.75Q553.80 1.50" +
                " 553.80 2.60L553.80 2.60L553.80 68.40Q553.80 69.50 553 70.25Q552.20 71 551.20 71L551.20 71Z" +
                "M580.70 71L565.80 71Q564.70 71 563.95 70.25Q563.20 69.50 563.20 68.40L563.20 68.40L563.20" +
                " 2.60Q563.20 1.50 563.95 0.75Q564.70 0 565.80 0L565.80 0L580.70 0Q581.70 0 582.50 0.75Q583.30" +
                " 1.50 583.30 2.60L583.30 2.60L583.30 68.40Q583.30 69.50 582.50 70.25Q581.70 71 580.70 71L580.70" +
                " 71Z",
                MarkTone.MARK,
            ),
        ),
    ),
)
