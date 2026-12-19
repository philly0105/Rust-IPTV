// The Peacock look, from the desktop's finished design (services/peacock): a true black stage,
// white titles in DM Sans ExtraBold set tight, and one warm yellow that lights every primary
// action, the ring and progress. The brand's six-colour spectrum appears only as a thin rule: here
// under the wordmark, where the desktop draws it under the current link, and in the entrance.
// Rows are upright posters with soft corners that grow 5 % and name the title only under focus;
// the ring's band is black, the line the desktop keeps between a yellow ring and yellow art.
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

val PeacockLook: LookSpec = LookSpec(
    id = "peacock",
    palette = LookPalette(
        bg = 0xFF000000,
        surface = 0xFF1D1E20,
        surface2 = 0xFF26282B,
        surface3 = 0xFF323538,
        selected = 0xFF3D4044,
        edge = 0xFF34373A,
        fg = 0xFFFFFFFF,
        fgMuted = 0xFFCFD0D2,
        // The desktop's #a4a5a7 drops to 4.2:1 on the selected panel; this keeps 5:1 there.
        fgSubtle = 0xFFB3B4B6,
        // The yellow holds 8:1 or more on black and on every panel, so one tone does every job.
        accent = 0xFFFCCC12,
        accentFg = 0xFF000000,
        accentText = 0xFFFCCC12,
        danger = 0xFFFF6F86,
        success = 0xFF3CCF6E,
        live = 0xFFFF7A7A,
        scrim = 0xC7000000,
        plate = 0xFFF4F4F4,
        onImage = 0xFFFFFFFF,
        onImageMuted = 0xFFD1D2D3,
        band = 0xFF000000,
        glow = 0x4DFCCC12,
        brand = 0xFFFCCC12,
        brandInk = 0xFF000000,
        mark = 0xFFFCCC12,
        // Yellow, orange, red, violet, blue, green: the brand's colours in spectrum order.
        gradient = listOf(0xFFFCCC12, 0xFFFF6A08, 0xFFF5003A, 0xFF8A5CF0, 0xFF00A1DF, 0xFF00AB49),
    ),
    type = LookType(
        face = Faces.DmSans,
        displaySp = 40f,
        headlineSp = 25f,
        titleSp = 19f,
        displayWeight = 800,
        titleWeight = 800,
        trackingEm = -0.02f,
    ),
    shape = LookShape(
        // Desktop 8 px posters and 4 px buttons, at 0.66.
        cardRadiusDp = 5f,
        buttonRadiusDp = 3f,
        cardKind = CardKind.POSTER,
        continueKind = CardKind.WIDE,
    ),
    focus = LookFocus(kind = FocusKind.GROW, scale = 1.05f, ms = 200, caption = CaptionMode.FOCUSED),
    featured = FeaturedVariant.BILLBOARD,
    entrance = LookEntrance(durationMs = 1060),
    wordmark = WordmarkSpec(
        viewBoxW = 366.5f,
        viewBoxH = 107f,
        paths = listOf(
            WordmarkPath(
                "M29.10 73.90L29.10 73.90Q24.40 73.90 20.40 72.20L20.40 72.20Q18.60 71.40 17 70.40L17 70.40L17" +
                " 93.60L0 93.60L0 24L17.40 24L17.40 26.60Q18.80 25.60 20.50 24.80L20.50 24.80Q24.40 23 29.10" +
                " 23L29.10 23Q36.20 23 41.60 26.25Q47 29.50 50.05 35.30Q53.10 41.10 53.10 48.50L53.10" +
                " 48.50Q53.10 55.80 50.05 61.55Q47 67.30 41.60 70.60Q36.20 73.90 29.10 73.90Z" +
                "M25.80 58.40L25.80 58.40Q28.70 58.40 30.90 57.10Q33.10 55.80 34.30 53.55Q35.50 51.30 35.50" +
                " 48.40Q35.50 45.50 34.30 43.30Q33.10 41.10 30.90 39.80Q28.70 38.50 25.90 38.50L25.90" +
                " 38.50Q23.20 38.50 21 39.75Q18.80 41 17.60 43.25Q16.40 45.50 16.40 48.40Q16.40 51.30 17.60" +
                " 53.55Q18.80 55.80 20.95 57.10Q23.10 58.40 25.80 58.40Z" +
                "M82.00 74L82.00 74Q73.80 74 67.50 70.75Q61.20 67.50 57.60 61.70Q54 55.90 54 48.40L54 48.40Q54" +
                " 41 57.50 35.25Q61.00 29.50 67.05 26.15Q73.10 22.80 80.70 22.80L80.70 22.80Q88.10 22.80 93.85" +
                " 25.95Q99.60 29.10 102.85 34.65Q106.10 40.20 106.10 47.30L106.10 47.30Q106.10 48.80 105.95" +
                " 50.35Q105.80 51.90 105.30 53.90L105.30 53.90L71.00 54.10Q71.30 54.80 71.60 55.50L71.60" +
                " 55.50Q73.00 58.50 75.60 60.00Q78.20 61.50 82.00 61.50L82.00 61.50Q85.60 61.50 88.35" +
                " 60.30Q91.10 59.10 93.30 56.60L93.30 56.60L102.40 65.70Q98.80 69.80 93.65 71.90Q88.50 74 82.00" +
                " 74Z" +
                "M71.00 42.80L71.00 42.80L90.00 42.70Q89.80 41.60 89.40 40.70L89.40 40.70Q88.30 38.10 86.20" +
                " 36.70Q84.10 35.30 80.90 35.30L80.90 35.30Q77.60 35.30 75.20 36.90Q72.80 38.50 71.50" +
                " 41.40L71.50 41.40Q71.20 42.10 71.00 42.80Z" +
                "M130.10 73.90L130.10 73.90Q123.30 73.90 118.00 70.60Q112.70 67.30 109.70 61.55Q106.70 55.80" +
                " 106.70 48.50L106.70 48.50Q106.70 41.10 109.70 35.30Q112.70 29.50 118.00 26.25Q123.30 23 130.10" +
                " 23L130.10 23Q134.70 23 138.50 24.60L138.50 24.60Q140.90 25.70 142.70 27.20L142.70 27.20L142.70" +
                " 24L159.80 24L159.80 72.90L142.70 72.90L142.70 69.60Q140.90 71.10 138.50 72.20L138.50" +
                " 72.20Q134.70 73.90 130.10 73.90Z" +
                "M133.80 58.40L133.80 58.40Q138.10 58.40 140.75 55.60Q143.40 52.80 143.40 48.40L143.40" +
                " 48.40Q143.40 45.50 142.20 43.30Q141.00 41.10 138.85 39.80Q136.70 38.50 133.90 38.50Q131.10" +
                " 38.50 128.95 39.80Q126.80 41.10 125.55 43.35Q124.30 45.60 124.30 48.40L124.30 48.40Q124.30" +
                " 51.30 125.50 53.55Q126.70 55.80 128.90 57.10Q131.10 58.40 133.80 58.40Z" +
                "M191.20 74L191.20 74Q183.40 74 177.15 70.70Q170.90 67.40 167.30 61.60Q163.70 55.80 163.70" +
                " 48.50L163.70 48.50Q163.70 41.10 167.35 35.30Q171.00 29.50 177.25 26.15Q183.50 22.80 191.40" +
                " 22.80L191.40 22.80Q197.10 22.80 201.80 24.70Q206.50 26.60 210.40 30.40L210.40 30.40L199.40" +
                " 41.40Q197.90 39.90 195.95 39.15Q194.00 38.40 191.40 38.40L191.40 38.40Q188.60 38.40 186.35" +
                " 39.65Q184.10 40.90 182.75 43.10Q181.40 45.30 181.40 48.40L181.40 48.40Q181.40 51.40 182.75" +
                " 53.65Q184.10 55.90 186.35 57.20Q188.60 58.50 191.40 58.50L191.40 58.50Q194.20 58.50 196.20" +
                " 57.60Q198.20 56.70 199.70 55L199.70 55L210.80 66Q206.70 70 201.95 72Q197.20 74 191.20 74Z" +
                "M236.90 74L236.90 74Q229.00 74 222.85 70.65Q216.70 67.30 213.10 61.45Q209.50 55.60 209.50" +
                " 48.30L209.50 48.30Q209.50 41 213.05 35.25Q216.60 29.50 222.80 26.15Q229.00 22.80 236.80" +
                " 22.80L236.80 22.80Q244.60 22.80 250.75 26.15Q256.90 29.50 260.50 35.25Q264.10 41 264.10" +
                " 48.30L264.10 48.30Q264.10 55.60 260.55 61.45Q257 67.30 250.85 70.65Q244.70 74 236.90 74Z" +
                "M236.80 58.50L236.80 58.50Q239.70 58.50 241.85 57.25Q244.00 56 245.20 53.70Q246.40 51.40 246.40" +
                " 48.40L246.40 48.40Q246.40 45.40 245.15 43.15Q243.90 40.90 241.80 39.65Q239.70 38.40 236.80" +
                " 38.40L236.80 38.40Q234.00 38.40 231.80 39.70Q229.60 41 228.40 43.25Q227.20 45.50 227.20" +
                " 48.50L227.20 48.50Q227.20 51.40 228.40 53.70Q229.60 56 231.80 57.25Q234.00 58.50 236.80 58.50Z" +
                "M292.20 74L292.20 74Q284.40 74 278.15 70.70Q271.90 67.40 268.30 61.60Q264.70 55.80 264.70" +
                " 48.50L264.70 48.50Q264.70 41.10 268.35 35.30Q272 29.50 278.25 26.15Q284.50 22.80 292.40" +
                " 22.80L292.40 22.80Q298.10 22.80 302.80 24.70Q307.50 26.60 311.40 30.40L311.40 30.40L300.40" +
                " 41.40Q298.90 39.90 296.95 39.15Q295 38.40 292.40 38.40L292.40 38.40Q289.60 38.40 287.35" +
                " 39.65Q285.10 40.90 283.75 43.10Q282.40 45.30 282.40 48.40L282.40 48.40Q282.40 51.40 283.75" +
                " 53.65Q285.10 55.90 287.35 57.20Q289.60 58.50 292.40 58.50L292.40 58.50Q295.20 58.50 297.20" +
                " 57.60Q299.20 56.70 300.70 55L300.70 55L311.80 66Q307.70 70 302.95 72Q298.20 74 292.20 74Z" +
                "M366.50 72.90L346.50 72.90L332.50 49.60L332.50 72.90L315.10 72.90L315.10 0L332.50 0L332.50" +
                " 45.20L346.40 24L365.50 24L349 46.90L366.50 72.90Z",
                MarkTone.INK,
            ),
            // The spectrum rule, 7 units under the descender of the p and as wide as the word.
            WordmarkPath("M3 101h360.5a3 3 0 0 1 0 6h-360.5a3 3 0 0 1 0 -6Z", MarkTone.GRADIENT),
        ),
    ),
)
