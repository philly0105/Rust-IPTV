// The room: the app's surfaces, lines and quiet text, all worked out from one colour. A port of the
// desktop app's src/ui/room.ts, tint.ts and theme names, free of Android so RoomTest holds every
// room to its contrast on the JVM.
//
// The app has no colour scheme of its own. A page takes the colour of the picture it shows (the app
// reads it from a small copy, ui/Room.kt), and everything on it is white on that colour. From a hue
// and a chroma [roomColors] returns every colour that depends on them. It fixes the lightness
// itself, so white text reads the same over a snowfield as over a night street.
//
// Colours are set in OKLCH, where a lightness looks the same in every hue, and returned as
// 0xAARRGGBB, opaque.
package com.philly.tsrustiptv.core

import kotlin.math.atan2
import kotlin.math.cbrt
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.hypot
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.roundToInt
import kotlin.math.sin

/** What a picture lends the room: OKLCH chroma and hue (degrees). */
data class RoomSeed(val c: Double, val h: Double)

/** `DARK` and `LIGHT` are the same room with the lamps down or up; `OLED` is true black. */
enum class RoomTheme(val id: String) {
    DARK("dark"), LIGHT("light"), OLED("oled");

    companion object {
        /**
         * The theme of a `theme` setting. The seven palettes the app had before the room are read as
         * the nearest of the three: Daylight was the light one, the rest were dark.
         */
        fun of(id: String): RoomTheme = when (id) {
            "light", "daylight" -> LIGHT
            "oled" -> OLED
            else -> DARK
        }
    }
}

/**
 * The colours that follow the room. `deep` is the tone of dark buttons, menus and the bar's pill,
 * `lift` that of raised things, `pale` with `ink` on it says "this is on", and `light` is the
 * room's own tone where it is drawn as a mark.
 */
data class RoomColors(
    val bg: Int,
    val surface: Int,
    val surface2: Int,
    val surface3: Int,
    val selected: Int,
    val border: Int,
    val fgMuted: Int,
    val fgSubtle: Int,
    val deep: Int,
    val lift: Int,
    val pale: Int,
    val ink: Int,
    val light: Int,
)

/**
 * What a picture's pixels say: the colour it lends (null: nothing to read), and for a channel's
 * logo what it can stand on. `solid`: it brings its own background, out to every edge. `darkInk`:
 * drawn in dark ink on nothing, it needs a light plate; any other logo reads on a dark one.
 */
data class ArtReading(val seed: RoomSeed?, val solid: Boolean, val darkInk: Boolean)

object Room {
    /** The room before any picture has lent it a colour: a grey with a little pine in it. */
    val DEFAULT = RoomSeed(0.03, 158.0)

    /** The accents of Settings fix the room's hue instead of taking it from the picture; amber follows the picture. */
    val accents: Map<String, RoomSeed> = linkedMapOf(
        "teal" to RoomSeed(0.1, 190.0),
        "violet" to RoomSeed(0.1, 300.0),
        "rose" to RoomSeed(0.1, 10.0),
        "lime" to RoomSeed(0.1, 128.0),
        "sky" to RoomSeed(0.1, 235.0),
        "coral" to RoomSeed(0.1, 38.0),
    )

    /** The accent that is no colour of its own: the room follows the picture. */
    const val FOLLOW = "amber"

    /** The lightness of a theme's room, and how much white lies over it for each step. */
    private class Steps(
        val room: Double,
        val deep: Double,
        val lift: Double,
        val step2: Double,
        val step3: Double,
        val selected: Double,
        val muted: Double,
        val subtle: Double,
        val border: Double,
        val light: Double,
    )

    // The light room's veils are thinner and its quiet text whiter: its surfaces start lighter, and
    // the same steps would leave third-level text under 4.5:1 on the topmost one.
    private fun steps(theme: RoomTheme): Steps = when (theme) {
        RoomTheme.DARK -> Steps(0.268, 0.173, 0.343, 0.09, 0.16, 0.2, 0.82, 0.7, 0.57, 0.62)
        RoomTheme.LIGHT -> Steps(0.362, 0.267, 0.437, 0.07, 0.12, 0.16, 0.88, 0.8, 0.62, 0.7)
        RoomTheme.OLED -> Steps(0.0, 0.15, 0.26, 0.09, 0.16, 0.2, 0.8, 0.68, 0.48, 0.62)
    }

    /** Every colour of the room for a seed in a theme. */
    fun colors(seed: RoomSeed, theme: RoomTheme): RoomColors {
        val s = steps(theme)
        val h = seed.h
        val oled = theme == RoomTheme.OLED
        // A grey picture still gives a room with a breath of colour; a neon one is calmed.
        val c = if (oled) min(seed.c, 0.02) else (seed.c * 0.72).coerceIn(0.026, 0.098)
        val room = if (oled) BLACK else oklchFit(s.room, c, h)
        val deep = oklchFit(s.deep, c * 0.72, h)
        return RoomColors(
            bg = room,
            surface = if (oled) BLACK else mix(deep, room, 0.62),
            surface2 = mix(WHITE, room, s.step2),
            surface3 = mix(WHITE, room, s.step3),
            selected = mix(WHITE, room, s.selected),
            border = mix(WHITE, room, s.border),
            fgMuted = mix(WHITE, room, s.muted),
            fgSubtle = mix(WHITE, room, s.subtle),
            deep = deep,
            lift = oklchFit(s.lift, c * 0.96, h),
            pale = oklchFit(0.915, min(0.055, 0.016 + seed.c * 0.3), h),
            ink = oklchFit(0.21, min(0.05, c * 0.7), h),
            light = oklchFit(s.light, (seed.c * 1.15).coerceIn(0.05, 0.17), h),
        )
    }

    // ---- what a picture lends ----------------------------------------------------------------------

    /** Yellow and green go muddy when they are darkened. */
    private fun muddy(h: Double): Boolean = h in 70.0..156.0

    /**
     * Darkened, yellow turns to mud and grass turns to olive. Those pictures lend the room a
     * neighbour instead: yellow-browns go warmer, to bronze, and grass goes cooler, to a deep pine,
     * both with less colour. Amber, next to them, leans to chestnut. Every other hue stays.
     */
    fun flatterSeed(seed: RoomSeed): RoomSeed {
        val (c, h) = seed
        return when {
            h >= 54 && h < 70 -> RoomSeed(min(c, 0.105), 48 + (h - 54) * 0.5)
            !muddy(h) -> seed
            h < 104 -> RoomSeed(min(c, 0.074), 56 + (h - 70) * 0.3)
            else -> RoomSeed(min(c, 0.066), 157 + (h - 104) * 0.17)
        }
    }

    /**
     * The colour that carries a picture, from its pixels (0xAARRGGBB): common beats rare, colourful
     * beats grey, and very dark or very light counts for less. Pixels are gathered by hue, 24 bins
     * round the wheel, each lending its neighbours a share, so a sky in two blues is one colour.
     * Null for a picture with no opaque pixel.
     */
    fun seedOfPixels(pixels: IntArray): RoomSeed? {
        val weight = DoubleArray(BINS)
        val chroma = DoubleArray(BINS)
        val x = DoubleArray(BINS)
        val y = DoubleArray(BINS)
        var seen = 0
        for (p in pixels) {
            if (p ushr 24 < 128) continue
            seen++
            val (l, c, h) = oklch(p)
            val shown = if (l < 0.2) 0.35 + l * 2 else if (l > 0.88) 0.5 else 1.0
            // Squared: a small bright subject on a large grey wall is what the picture is about.
            val w = (min(c, 0.17) + 0.006).pow(2) * shown
            val bin = floor(h / 360 * BINS).toInt() % BINS
            val rad = Math.toRadians(h)
            weight[bin] += w
            chroma[bin] += w * c
            x[bin] += w * cos(rad)
            y[bin] += w * sin(rad)
        }
        if (seen == 0) return null
        fun around(from: DoubleArray, i: Int) = from[i] + 0.6 * (from[(i + 1) % BINS] + from[(i + BINS - 1) % BINS])
        var best = 0
        var bestWeight = -1.0
        for (i in 0 until BINS) {
            // Grass and foliage fill the edges of many pictures without being what they show.
            val w = around(weight, i) * if (muddy((i + 0.5) / BINS * 360)) 0.72 else 1.0
            if (w > bestWeight) {
                best = i
                bestWeight = w
            }
        }
        val total = around(weight, best)
        if (total <= 0) return null
        val h = (Math.toDegrees(atan2(around(y, best), around(x, best))) + 360) % 360
        return flatterSeed(RoomSeed(around(chroma, best) / total, h))
    }

    /** Everything one look at a picture's pixels (0xAARRGGBB) says. */
    fun read(pixels: IntArray): ArtReading {
        var ink = 0.0
        var n = 0
        for (p in pixels) {
            if (p ushr 24 < 128) continue
            ink += (0.2126 * (p shr 16 and 0xFF) + 0.7152 * (p shr 8 and 0xFF) + 0.0722 * (p and 0xFF)) / 255
            n++
        }
        // Under a tenth see-through: it fills its own box.
        val solid = n > 0 && (pixels.size - n) * 10 < pixels.size
        return ArtReading(seedOfPixels(pixels), solid, darkInk = n > 0 && !solid && ink / n < 0.32)
    }

    // ---- tints of a name ---------------------------------------------------------------------------

    /** The OKLCH hue of a name's tint: one of twelve, 30 degrees apart, the same on every page and in the desktop app. */
    fun nameHue(name: String): Double {
        var h = 0
        for (ch in name) h = h * 31 + ch.code
        val hue = ((h.toLong() and 0xFFFFFFFFL) % 360).toInt()
        return (hue % HUES) * (360 / HUES) + 15.0
    }

    /** The colour of a name, for something with no picture at all: the hue its monogram has. */
    fun nameSeed(name: String): RoomSeed = flatterSeed(RoomSeed(0.07, nameHue(name)))

    /** A name's tint: the top and bottom stop under white initials. */
    fun nameTones(name: String): Pair<Int, Int> {
        val hue = nameHue(name)
        return oklchFit(0.43, 0.07, hue) to oklchFit(0.28, 0.05, hue + 25)
    }

    /** The two tones of a card with no picture (a channel's logo on its own colour): lit at the top, falling off below. */
    fun identTones(seed: RoomSeed): Pair<Int, Int> {
        val c = (seed.c * 0.85).coerceIn(0.018, 0.12)
        return oklchFit(0.44, c, seed.h) to oklchFit(0.29, c * 0.85, seed.h)
    }

    // ---- colour maths ------------------------------------------------------------------------------

    /** `top` at `alpha` over the opaque `under`. */
    fun mix(top: Int, under: Int, alpha: Double): Int {
        fun part(shift: Int): Int {
            val a = top shr shift and 0xFF
            val b = under shr shift and 0xFF
            return (a * alpha + b * (1 - alpha)).roundToInt() shl shift
        }
        return BLACK or part(16) or part(8) or part(0)
    }

    /** A colour as OKLCH: lightness 0..1, chroma, hue in degrees. */
    fun oklch(argb: Int): Triple<Double, Double, Double> {
        val r = linear(argb shr 16 and 0xFF)
        val g = linear(argb shr 8 and 0xFF)
        val b = linear(argb and 0xFF)
        val l = cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
        val m = cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
        val s = cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
        val a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s
        val bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
        return Triple(
            0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
            hypot(a, bb),
            (Math.toDegrees(atan2(bb, a)) + 360) % 360,
        )
    }

    /**
     * OKLCH as a colour, giving up chroma, never lightness or hue, when a screen cannot show it.
     * Clipped, it would turn: the dark brown under a sunset came out blood red.
     */
    fun oklchFit(l: Double, c: Double, h: Double): Int {
        var chroma = c
        var light = oklchLight(l, chroma, h)
        while (chroma > 0 && light.any { it < -0.0005 || it > 1.0005 }) {
            chroma = maxOf(0.0, chroma - 0.004)
            light = oklchLight(l, chroma, h)
        }
        fun part(v: Double, shift: Int) = (srgb(v) * 255).roundToInt() shl shift
        return BLACK or part(light[0], 16) or part(light[1], 8) or part(light[2], 0)
    }

    private fun linear(v: Int): Double {
        val c = v / 255.0
        return if (c <= 0.04045) c / 12.92 else ((c + 0.055) / 1.055).pow(2.4)
    }

    private fun srgb(v: Double): Double {
        val c = v.coerceIn(0.0, 1.0)
        return if (c <= 0.0031308) 12.92 * c else 1.055 * c.pow(1 / 2.4) - 0.055
    }

    /** OKLCH as linear light, red to blue: under 0 or over 1 where a screen cannot show it. */
    private fun oklchLight(l: Double, c: Double, h: Double): DoubleArray {
        val rad = Math.toRadians(h)
        val a = c * cos(rad)
        val b = c * sin(rad)
        val l3 = (l + 0.3963377774 * a + 0.2158037573 * b).pow(3)
        val m3 = (l - 0.1055613458 * a - 0.0638541728 * b).pow(3)
        val s3 = (l - 0.0894841775 * a - 1.291485548 * b).pow(3)
        return doubleArrayOf(
            4.0767416621 * l3 - 3.3077115913 * m3 + 0.2309699292 * s3,
            -1.2684380046 * l3 + 2.6097574011 * m3 - 0.3413193965 * s3,
            -0.0041960863 * l3 - 0.7034186147 * m3 + 1.707614701 * s3,
        )
    }

    private const val BLACK = 0xFF000000.toInt()
    private const val WHITE = 0xFFFFFFFF.toInt()
    private const val BINS = 24
    private const val HUES = 12
}
