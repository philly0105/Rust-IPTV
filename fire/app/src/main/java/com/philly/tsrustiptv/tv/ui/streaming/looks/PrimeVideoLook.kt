// The Prime Video look, from the desktop's finished design (services/prime-video): a blue-black
// midnight page with cool slate panels, the service's blue at full strength for the ring, focused
// buttons and progress, a lighter blue for small text, and the white lowercase wordmark. Titles
// are set in Source Sans 3 ExtraBold. Rows are upright posters with rounded corners that grow
// under focus and show their title only then; Continue watching keeps the wide frames.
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

val PrimeVideoLook: LookSpec = LookSpec(
    id = "prime-video",
    palette = LookPalette(
        bg = 0xFF00050D,
        surface = 0xFF0F171E,
        surface2 = 0xFF1A242F,
        surface3 = 0xFF232D38,
        selected = 0xFF263241,
        edge = 0xFF2A3541,
        fg = 0xFFFFFFFF,
        fgMuted = 0xFFC2CCD6,
        fgSubtle = 0xFF9AA6B2,
        // The blue itself reads 6.8:1 on the page, so it is the ring and the focused button fill;
        // dark ink sits on it because white would only reach 3:1.
        accent = 0xFF1A98FF,
        accentFg = 0xFF00050D,
        accentText = 0xFF47ABFF,
        danger = 0xFFFF7A7A,
        success = 0xFF4FD08C,
        live = 0xFFFF6B6B,
        scrim = 0xC700050D,
        plate = 0xFFE9EEF3,
        onImage = 0xFFFFFFFF,
        onImageMuted = 0xFFD0D8E0,
        band = 0xFF00050D,
        glow = 0x731A98FF,
        brand = 0xFF1A98FF,
        brandInk = 0xFF00050D,
        // The page wordmark is white, as the service sets it; the blue belongs to the controls.
        mark = 0xFFFFFFFF,
        // The middle of the desktop's white-to-slate numeral fade, as one outline colour.
        numeral = 0xFFAFB9C3,
    ),
    type = LookType(
        face = Faces.SourceSans3,
        displaySp = 36f,
        headlineSp = 26f,
        titleSp = 19f,
        displayWeight = 800,
        titleWeight = 800,
        trackingEm = -0.005f,
        numeralsWeight = 900,
    ),
    shape = LookShape(
        // Desktop 8 px at 0.66.
        cardRadiusDp = 5f,
        buttonRadiusDp = 6f,
        cardKind = CardKind.POSTER,
        continueKind = CardKind.WIDE,
    ),
    // The desktop's card expands under the pointer at 1.06; on a TV that is the growth itself.
    focus = LookFocus(kind = FocusKind.GROW, scale = 1.06f, ms = 200, caption = CaptionMode.FOCUSED),
    featured = FeaturedVariant.BILLBOARD,
    entrance = LookEntrance(durationMs = 1100),
    wordmark = WordmarkSpec(
        viewBoxW = 497.7f,
        viewBoxH = 90.8f,
        paths = listOf(
            WordmarkPath(
                "M16 90.80L0 90.80L0 23.00L13 23.00L14.20 27.70L14.50 27.70Q17.40 25.10 21 23.45Q24.60 21.80" +
                " 28.40 21.80L28.40 21.80Q34.40 21.80 38.70 24.95Q43 28.10 45.40 33.75Q47.80 39.40 47.80" +
                " 47.10L47.80 47.10Q47.80 55.70 44.80 61.70Q41.80 67.70 37.05 70.85Q32.30 74 27 74L27 74Q23.80" +
                " 74 20.90 72.65Q18 71.30 15.40 68.90L15.40 68.90L16 76.60L16 90.80Z" +
                "M23.10 61L23.10 61Q25.40 61 27.30 59.65Q29.20 58.30 30.35 55.30Q31.50 52.30 31.50 47.30L31.50" +
                " 47.30Q31.50 43 30.60 40.25Q29.70 37.50 28 36.15Q26.30 34.80 23.60 34.80L23.60 34.80Q21.60" +
                " 34.80 19.75 35.70Q17.90 36.60 16 38.80L16 38.80L16 58.20Q17.70 59.70 19.55 60.35Q21.40 61" +
                " 23.10 61Z" +
                "M71.10 72.80L55.10 72.80L55.10 23.00L68.10 23.00L69.30 31.60L69.60 31.60Q72.40 26.60 76.20" +
                " 24.20Q80 21.80 83.80 21.80L83.80 21.80Q86 21.80 87.40 22.05Q88.80 22.30 89.80 22.80L89.80" +
                " 22.80L86.80 36.30Q85.60 36.00 84.50 35.85Q83.40 35.70 81.70 35.70L81.70 35.70Q79 35.70 76" +
                " 37.65Q73 39.60 71.10 44.50L71.10 44.50L71.10 72.80Z" +
                "M109.40 72.80L93.40 72.80L93.40 23.00L109.40 23.00L109.40 72.80Z" +
                "M101.40 16.30L101.40 16.30Q97.50 16.30 95.00 14.05Q92.50 11.80 92.50 8.10L92.50 8.10Q92.50 4.40" +
                " 95.00 2.20Q97.50 0 101.40 0L101.40 0Q105.40 0 107.85 2.20Q110.30 4.40 110.30 8.10L110.30" +
                " 8.10Q110.30 11.80 107.85 14.05Q105.40 16.30 101.40 16.30Z" +
                "M135.10 72.80L119.10 72.80L119.10 23.00L132.10 23.00L133.30 29.20L133.60 29.20Q136.70 26.20" +
                " 140.20 24.00Q143.70 21.80 148.70 21.80L148.70 21.80Q153.80 21.80 157.15 23.90Q160.50 26.00" +
                " 162.40 30.00L162.40 30.00Q165.60 26.60 169.25 24.20Q172.90 21.80 177.90 21.80L177.90" +
                " 21.80Q186.10 21.80 189.85 27.25Q193.60 32.70 193.60 42L193.60 42L193.60 72.80L177.60" +
                " 72.80L177.60 44Q177.60 39.00 176.25 37.20Q174.90 35.40 172.00 35.40L172.00 35.40Q170.40 35.40" +
                " 168.45 36.40Q166.50 37.40 164.30 39.70L164.30 39.70L164.30 72.80L148.40 72.80L148.40 44Q148.40" +
                " 39.00 147.05 37.20Q145.70 35.40 142.80 35.40L142.80 35.40Q139.30 35.40 135.10 39.70L135.10" +
                " 39.70L135.10 72.80Z" +
                "M225.70 74L225.70 74Q218.50 74 212.70 70.90Q206.90 67.80 203.55 62Q200.20 56.20 200.20" +
                " 47.90L200.20 47.90Q200.20 39.80 203.60 34.00Q207.00 28.20 212.45 25.00Q217.90 21.80 223.90" +
                " 21.80L223.90 21.80Q231.20 21.80 235.95 25.00Q240.70 28.20 243.05 33.65Q245.40 39.10 245.40" +
                " 45.80L245.40 45.80Q245.40 47.90 245.15 49.80Q244.90 51.70 244.70 52.70L244.70 52.70L215.60" +
                " 52.70Q216.10 54.90 217.10 56.50L217.10 56.50Q219.00 59.50 221.85 60.65Q224.70 61.80 227.80" +
                " 61.80L227.80 61.80Q230.60 61.80 233.20 61.05Q235.80 60.30 238.50 58.70L238.50 58.70L243.60" +
                " 68.30Q239.70 71 234.85 72.50Q230.00 74 225.70 74Z" +
                "M215.40 42.10L215.40 42.10L231.70 42.10Q231.70 38.60 230.05 36.25Q228.40 33.90 224.30" +
                " 33.90L224.30 33.90Q222.00 33.90 219.80 35.15Q217.60 36.40 216.30 39.40L216.30 39.40Q215.70" +
                " 40.60 215.40 42.10Z" +
                "M300.10 72.80L281.80 72.80L265.20 23.00L281.20 23.00L287.10 45.60Q288 49.30 288.95 53.15Q289.90" +
                " 57 290.80 61L290.80 61L291.20 61Q292.20 57 293.10 53.15Q294 49.30 295 45.60L295 45.60L300.90" +
                " 23.00L316.10 23.00L300.10 72.80Z" +
                "M336.90 72.80L320.90 72.80L320.90 23.00L336.90 23.00L336.90 72.80Z" +
                "M328.90 16.30L328.90 16.30Q325 16.30 322.50 14.05Q320 11.80 320 8.10L320 8.10Q320 4.40 322.50" +
                " 2.20Q325 0 328.90 0L328.90 0Q332.90 0 335.35 2.20Q337.80 4.40 337.80 8.10L337.80 8.10Q337.80" +
                " 11.80 335.35 14.05Q332.90 16.30 328.90 16.30Z" +
                "M364.60 74L364.60 74Q355.30 74 349.80 67Q344.30 60 344.30 47.90L344.30 47.90Q344.30 39.70" +
                " 347.25 33.90Q350.20 28.10 354.90 24.95Q359.60 21.80 364.70 21.80L364.70 21.80Q368.90 21.80" +
                " 371.60 23.15Q374.30 24.50 376.60 26.90L376.60 26.90L376.10 19.50L376.10 3L392 3L392 72.80L379" +
                " 72.80L377.90 68L377.50 68Q375 70.60 371.55 72.30Q368.10 74 364.60 74Z" +
                "M368.80 61L368.80 61Q371 61 372.75 60.10Q374.50 59.20 376.10 57L376.10 57L376.10 37.60Q374.30" +
                " 36.00 372.35 35.40Q370.40 34.80 368.60 34.80L368.60 34.80Q366.50 34.80 364.65 36.10Q362.80" +
                " 37.40 361.70 40.30Q360.60 43.20 360.60 47.70L360.60 47.70Q360.60 54.70 362.80 57.85Q365 61" +
                " 368.80 61Z" +
                "M424.50 74L424.50 74Q417.30 74 411.50 70.90Q405.70 67.80 402.35 62Q399 56.20 399 47.90L399" +
                " 47.90Q399 39.80 402.40 34.00Q405.80 28.20 411.25 25.00Q416.70 21.80 422.70 21.80L422.70" +
                " 21.80Q430 21.80 434.75 25.00Q439.50 28.20 441.85 33.65Q444.20 39.10 444.20 45.80L444.20" +
                " 45.80Q444.20 47.90 443.95 49.80Q443.70 51.70 443.50 52.70L443.50 52.70L414.40 52.70Q414.90" +
                " 54.90 415.90 56.50L415.90 56.50Q417.80 59.50 420.65 60.65Q423.50 61.80 426.60 61.80L426.60" +
                " 61.80Q429.40 61.80 432 61.05Q434.60 60.30 437.30 58.70L437.30 58.70L442.40 68.30Q438.50 71" +
                " 433.65 72.50Q428.80 74 424.50 74Z" +
                "M414.20 42.10L414.20 42.10L430.50 42.10Q430.50 38.60 428.85 36.25Q427.20 33.90 423.10" +
                " 33.90L423.10 33.90Q420.80 33.90 418.60 35.15Q416.40 36.40 415.10 39.40L415.10 39.40Q414.50" +
                " 40.60 414.20 42.10Z" +
                "M473.20 74L473.20 74Q466.80 74 461.25 70.90Q455.70 67.80 452.20 62Q448.70 56.20 448.70" +
                " 47.90L448.70 47.90Q448.70 39.60 452.20 33.80Q455.70 28.00 461.25 24.90Q466.80 21.80 473.20" +
                " 21.80L473.20 21.80Q479.50 21.80 485.10 24.90Q490.70 28.00 494.20 33.80Q497.70 39.60 497.70" +
                " 47.90L497.70 47.90Q497.70 56.20 494.20 62Q490.70 67.80 485.10 70.90Q479.50 74 473.20 74Z" +
                "M473.20 61.20L473.20 61.20Q476 61.20 477.80 59.55Q479.60 57.90 480.45 54.95Q481.30 52 481.30" +
                " 47.90L481.30 47.90Q481.30 43.90 480.45 40.90Q479.60 37.90 477.80 36.25Q476 34.60 473.20" +
                " 34.60L473.20 34.60Q470.40 34.60 468.55 36.25Q466.70 37.90 465.85 40.90Q465 43.90 465 47.90L465" +
                " 47.90Q465 52 465.85 54.95Q466.70 57.90 468.55 59.55Q470.40 61.20 473.20 61.20Z",
                MarkTone.MARK,
            ),
        ),
    ),
)
