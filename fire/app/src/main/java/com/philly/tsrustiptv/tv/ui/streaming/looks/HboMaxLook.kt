// The HBO Max look, from the desktop's finished design (services/hbo-max): a black screening room,
// white type, a white ring and white buttons with black text, neutral greys with a faint cool cast.
// The pale violet of the brand wash appears only as light: the halo of a focused card and the
// kicker over the featured title. Titles are set in Outfit ExtraBold, drawn a touch tight. Tall
// posters with small exact corners grow a little and show their title only under focus.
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

val HboMaxLook: LookSpec = LookSpec(
    id = "hbo-max",
    palette = LookPalette(
        bg = 0xFF000000,
        surface = 0xFF111114,
        surface2 = 0xFF1A1A1F,
        surface3 = 0xFF24242A,
        selected = 0xFF2B2B33,
        edge = 0xFF2A2A31,
        fg = 0xFFFFFFFF,
        fgMuted = 0xFFC4C4CC,
        fgSubtle = 0xFFA0A0AA,
        // White ring, white focused button with black text: the 2025 identity is black and white.
        accent = 0xFFFFFFFF,
        accentFg = 0xFF000000,
        accentText = 0xFFC8C3FF,
        danger = 0xFFFF8F8F,
        success = 0xFF62D9A0,
        live = 0xFFFF8080,
        scrim = 0xCC000000,
        plate = 0xFFECECF0,
        onImage = 0xFFFFFFFF,
        onImageMuted = 0xFFD8D8DE,
        // A black band between card and ring: a white ring alone vanishes on white art.
        band = 0xFF000000,
        glow = 0x4DB0A8FF,
        brand = 0xFFF2F2F4,
        brandInk = 0xFF000000,
        mark = 0xFFFFFFFF,
        // The lilac of the desktop's brushed-chrome numerals: the page's one violet accent.
        numeral = 0xFFB9B5D8,
    ),
    type = LookType(
        face = Faces.Outfit,
        displaySp = 36f,
        headlineSp = 26f,
        titleSp = 19f,
        displayWeight = 800,
        titleWeight = 600,
        trackingEm = -0.015f,
        numeralsWeight = 800,
    ),
    shape = LookShape(
        // Desktop posters 6 px and buttons 4 px, at 0.66.
        cardRadiusDp = 4f,
        buttonRadiusDp = 3f,
        cardKind = CardKind.POSTER,
        continueKind = CardKind.WIDE,
    ),
    focus = LookFocus(kind = FocusKind.GROW, scale = 1.05f, ms = 200, caption = CaptionMode.FOCUSED),
    featured = FeaturedVariant.BILLBOARD,
    entrance = LookEntrance(durationMs = 1000),
    wordmark = WordmarkSpec(
        viewBoxW = 424f,
        viewBoxH = 73.5f,
        paths = listOf(
            WordmarkPath(
                "M17.90 72.20L0 72.20L0 1.30L17.90 1.30L17.90 28.40L43.40 28.40L43.40 1.30L61.30 1.30L61.30" +
                " 72.20L43.40 72.20L43.40 43.40L17.90 43.40L17.90 72.20Z" +
                "M107.40 72.20L75.90 72.20L75.90 1.30L108.10 1.30Q114.70 1.30 119.55 3.80Q124.40 6.30 127.00" +
                " 10.50Q129.60 14.70 129.60 20L129.60 20Q129.60 27.10 124.80 31.70L124.80 31.70Q123.20 33.30" +
                " 121.10 34.40L121.10 34.40Q124.10 35.90 126.30 38L126.30 38Q131.70 43.40 131.70 51.50L131.70" +
                " 51.50Q131.70 57.50 128.70 62.15Q125.70 66.80 120.25 69.50Q114.80 72.20 107.40 72.20L107.40" +
                " 72.20Z" +
                "M104.90 41.90L93.50 41.90L93.50 58.90L104.90 58.90Q109.10 58.90 111.55 56.55Q114.00 54.20" +
                " 114.00 50.40L114.00 50.40Q114.00 47.90 112.90 45.95Q111.80 44 109.75 42.95Q107.70 41.90 104.90" +
                " 41.90L104.90 41.90Z" +
                "M103.80 14.60L93.50 14.60L93.50 29L103.80 29Q107.30 29 109.55 27.25Q111.80 25.50 111.80" +
                " 21.80Q111.80 18.10 109.55 16.35Q107.30 14.60 103.80 14.60L103.80 14.60Z" +
                "M177.40 73.50L177.40 73.50Q169.20 73.50 162.30 70.70Q155.40 67.90 150.25 62.90Q145.10 57.90" +
                " 142.20 51.15Q139.30 44.40 139.30 36.60L139.30 36.60Q139.30 28.80 142.15 22.15Q145 15.50 150.10" +
                " 10.50Q155.20 5.50 162.10 2.75Q169 0 177.20 0L177.20 0Q185.40 0 192.30 2.75Q199.20 5.50 204.30" +
                " 10.50Q209.40 15.50 212.25 22.20Q215.10 28.90 215.10 36.70L215.10 36.70Q215.10 44.50 212.25" +
                " 51.20Q209.40 57.90 204.30 62.95Q199.20 68 192.35 70.75Q185.50 73.50 177.40 73.50Z" +
                "M177.20 57.50L177.20 57.50Q183.20 57.50 187.60 54.90Q192 52.30 194.40 47.60Q196.80 42.90 196.80" +
                " 36.60L196.80 36.60Q196.80 32 195.45 28.20Q194.10 24.40 191.50 21.65Q188.90 18.90 185.30" +
                " 17.40Q181.70 15.90 177.20 15.90L177.20 15.90Q171.20 15.90 166.80 18.45Q162.40 21 160" +
                " 25.70Q157.60 30.40 157.60 36.60L157.60 36.60Q157.60 41.40 158.95 45.25Q160.30 49.10 162.90" +
                " 51.85Q165.50 54.60 169.10 56.05Q172.70 57.50 177.20 57.50Z",
                MarkTone.MARK,
            ),
            WordmarkPath(
                "M247 72.2L238 72.2L238 24.7L247 24.7L247 30.2Q249.1 27.6 252.1 25.9L252.1 25.9Q256.2 23.7 261.3" +
                " 23.7L261.3 23.7Q266.3 23.7 270.35 25.9Q274.4 28.1 276.8 32.1L276.8 32.1Q276.8 32.2 276.9" +
                " 32.3L276.9 32.3Q276.9 32.2 277 32.1L277 32.1Q279.6 28.2 283.8 25.95Q288 23.7 293 23.7L293" +
                " 23.7Q298.2 23.7 302.3 25.9Q306.4 28.1 308.85 32.1Q311.3 36.1 311.3 41.7L311.3 41.7L311.3" +
                " 72.2L302.2 72.2L302.2 43.5Q302.2 38.2 298.95 35.15Q295.7 32.1 290.9 32.1L290.9 32.1Q287.6 32.1" +
                " 284.95 33.5Q282.3 34.9 280.7 37.4Q279.1 39.9 279.1 43.4L279.1 43.4L279.1 72.2L270.1 72.2L270.1" +
                " 43.5Q270.1 38.2 266.85 35.15Q263.6 32.1 258.7 32.1L258.7 32.1Q255.4 32.1 252.8 33.5Q250.2 34.9" +
                " 248.6 37.4Q247 39.9 247 43.4L247 43.4L247 72.2Z" +
                "M343.7 73.2L343.7 73.2Q337.2 73.2 331.9 69.95Q326.6 66.7 323.55 61.1Q320.5 55.5 320.5" +
                " 48.5Q320.5 41.5 323.55 35.9Q326.6 30.3 331.85 27Q337.1 23.7 343.7 23.7L343.7 23.7Q349.1 23.7" +
                " 353.4 25.9L353.4 25.9Q357.1 27.9 359.5 31.2L359.5 31.2L359.5 24.7L368.6 24.7L368.6 72.2L359.5" +
                " 72.2L359.5 65.8Q357.1 69 353.5 70.9L353.5 70.9Q349.2 73.2 343.7 73.2Z" +
                "M345.2 64.7L345.2 64.7Q351.9 64.7 356 60.15Q360.1 55.6 360.1 48.5L360.1 48.5Q360.1 43.6 358.25" +
                " 39.95Q356.4 36.3 353 34.25Q349.6 32.2 345.1 32.2Q340.6 32.2 337.15 34.3Q333.7 36.4 331.75" +
                " 40.05Q329.8 43.7 329.8 48.4L329.8 48.4Q329.8 53.2 331.75 56.85Q333.7 60.5 337.2 62.6Q340.7" +
                " 64.7 345.2 64.7Z" +
                "M423.8 72.2L412.9 72.2L400.2 54.3L387.4 72.2L376.8 72.2L394.9 47.8L377.7 24.7L388.6 24.7L400.7" +
                " 41.3L412.4 24.7L422.9 24.7L406 47.6L423.8 72.2Z",
                MarkTone.MARK,
            ),
        ),
    ),
)
