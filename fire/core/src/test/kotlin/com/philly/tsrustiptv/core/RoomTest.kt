package com.philly.tsrustiptv.core

import kotlin.math.abs
import kotlin.math.pow
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The room: what a picture lends it, and that white and quiet text read in every room there is. */
class RoomTest {
    private fun holds(ok: Boolean, what: String = "") = assertTrue(what, ok)
    private fun argb(hex: String): Int = 0xFF000000.toInt() or hex.removePrefix("#").toInt(16)
    private fun hex(argb: Int): String = "#%06x".format(argb and 0xFFFFFF)

    /** Degrees between two hues. */
    private fun apart(a: Double, b: Double): Double = abs((a - b + 540) % 360 - 180)

    private fun pixels(vararg parts: Pair<String, Int>, alpha: Int = 255): IntArray =
        parts.flatMap { (color, count) -> List(count) { argb(color) and 0xFFFFFF or (alpha shl 24) } }.toIntArray()

    private fun luminance(argb: Int): Double {
        fun part(shift: Int): Double {
            val c = (argb shr shift and 0xFF) / 255.0
            return if (c <= 0.04045) c / 12.92 else ((c + 0.055) / 1.055).pow(2.4)
        }
        return 0.2126 * part(16) + 0.7152 * part(8) + 0.0722 * part(0)
    }

    private fun contrast(a: Int, b: Int): Double {
        val (hi, lo) = listOf(luminance(a), luminance(b)).sortedDescending()
        return (hi + 0.05) / (lo + 0.05)
    }

    @Test fun theDefaultRoomsAreTheDesktopApps() {
        // src/styles/tokens.css, the values its first paint uses.
        val dark = Room.colors(Room.DEFAULT, RoomTheme.DARK)
        assertEquals(
            listOf("#1b2a21", "#101c15", "#303d35", "#3f4c45", "#49554d", "#9da3a0", "#d6d9d7", "#bbbfbc", "#09130d", "#2e3d34", "#d6e8dd", "#111b15", "#6d907b"),
            with(dark) { listOf(bg, surface, surface2, surface3, selected, border, fgMuted, fgSubtle, deep, lift, pale, ink, light) }.map(::hex),
        )
        val light = Room.colors(Room.DEFAULT, RoomTheme.LIGHT)
        assertEquals(listOf("#324238", "#26332a", "#404f46", "#1e2922", "#85a893"), with(light) { listOf(bg, surface, surface2, deep, this.light) }.map(::hex))
        val oled = Room.colors(Room.DEFAULT, RoomTheme.OLED)
        assertEquals(listOf("#000000", "#000000", "#171717", "#060d09", "#d6e8dd"), with(oled) { listOf(bg, surface, surface2, deep, pale) }.map(::hex))
    }

    @Test fun textReadsInEveryRoom() {
        for (theme in RoomTheme.entries) for (c in listOf(0.0, 0.03, 0.1, 0.25)) for (h in 0 until 360 step 5) {
            val room = Room.colors(RoomSeed(c, h.toDouble()), theme)
            val at = "$theme c $c h $h"
            for (ground in listOf(room.bg, room.surface, room.surface2, room.surface3, room.deep, room.lift)) {
                holds(contrast(argb("#ffffff"), ground) >= 7, "white, $at on ${hex(ground)}")
                holds(contrast(room.fgMuted, ground) >= 4.5, "muted, $at on ${hex(ground)}")
                holds(contrast(room.fgSubtle, ground) >= 4.5, "subtle, $at on ${hex(ground)}")
            }
            holds(contrast(argb("#ffffff"), room.selected) >= 4.5, "white on selected, $at")
            holds(contrast(room.ink, room.pale) >= 7, "ink on pale, $at")
            holds(contrast(room.pale, room.bg) >= 4.5, "pale on the page, $at")
            holds(contrast(room.light, room.bg) >= 3, "the room's own tone as a mark, $at")
        }
    }

    @Test fun everyHueGivesAPageAsLightAsTheNext() {
        for (theme in listOf(RoomTheme.DARK, RoomTheme.LIGHT)) {
            val pages = (0 until 36).map { Room.oklch(Room.colors(RoomSeed(0.12, it * 10.0), theme).bg).first }
            holds(pages.max() - pages.min() < 0.02, "$theme")
        }
    }

    @Test fun theRoomKeepsThePicturesHue() {
        for (h in listOf(15.0, 44.0, 160.0, 200.0, 250.0, 300.0, 345.0)) {
            val room = Room.colors(RoomSeed(0.14, h), RoomTheme.DARK)
            for (color in listOf(room.bg, room.deep, room.lift, room.pale)) holds(apart(Room.oklch(color).third, h) < 6, "${hex(color)} at $h")
        }
        holds(Room.oklch(Room.colors(RoomSeed(0.3, 300.0), RoomTheme.DARK).bg).second < 0.105, "a neon picture is calmed")
        holds(Room.oklch(Room.colors(RoomSeed(0.0, 250.0), RoomTheme.DARK).bg).second > 0.015, "a grey one gives a breath of colour")
    }

    @Test fun oldThemesReadAsTheNearestRoom() {
        for (id in listOf("midnight", "graphite", "cinema", "nord", "evergreen", "", "dark")) assertEquals(id, RoomTheme.DARK, RoomTheme.of(id))
        assertEquals(RoomTheme.LIGHT, RoomTheme.of("daylight"))
        for (theme in RoomTheme.entries) assertEquals(theme, RoomTheme.of(theme.id))
    }

    @Test fun yellowLeansToBronzeAndGrassToPine() {
        val yellow = Room.flatterSeed(RoomSeed(0.15, 90.0))
        assertEquals(0.074, yellow.c, 0.0)
        holds(yellow.h < 70)
        holds(Room.flatterSeed(RoomSeed(0.15, 130.0)).h > 156)
        for (h in listOf(0.0, 40.0, 180.0, 260.0, 330.0)) assertEquals(RoomSeed(0.15, h), Room.flatterSeed(RoomSeed(0.15, h)))
    }

    @Test fun findsTheHueAPictureIsAbout() {
        fun hue(color: String) = Room.oklch(argb(color)).third
        val blue = Room.seedOfPixels(pixels("#1a4f9c" to 300, "#2b6cc4" to 200))!!
        holds(apart(blue.h, hue("#1a4f9c")) < 8)
        holds(blue.c > 0.08)
        val subject = Room.seedOfPixels(pixels("#8a8d90" to 500, "#d62828" to 60))!!
        holds(apart(subject.h, hue("#d62828")) < 10, "a small bright subject wins over a grey wall")
        val sky = Room.seedOfPixels(pixels("#3f7fd0" to 570, "#d62828" to 6))!!
        holds(apart(sky.h, hue("#3f7fd0")) < 10, "but not a few stray pixels")
    }

    @Test fun anEmptyOrSeeThroughPictureLendsNothing() {
        assertNull(Room.seedOfPixels(IntArray(0)))
        assertNull(Room.seedOfPixels(pixels("#ff0000" to 50, alpha = 0)))
        for (color in listOf("#000000", "#ffffff", "#777777")) {
            val seed = Room.seedOfPixels(pixels(color to 100))!!
            holds(seed.h.isFinite() && seed.c < 0.02, color)
        }
    }

    @Test fun aLogoSaysWhatItCanStandOn() {
        val nothing = pixels("#000000" to 300, alpha = 0)
        val black = Room.read(nothing + pixels("#101010" to 100))
        holds(black.darkInk && !black.solid, "a black wordmark needs a light plate")
        val white = Room.read(nothing + pixels("#f4f4f4" to 100))
        holds(!white.darkInk && !white.solid, "a white one reads on the dark plate")
        val tile = Room.read(pixels("#101010" to 400))
        holds(tile.solid && !tile.darkInk, "a logo that fills its box brings its own ground")
        val empty = Room.read(nothing)
        holds(empty.seed == null && !empty.solid && !empty.darkInk)
    }

    @Test fun aNameHasOneTintOfTwelve() {
        assertEquals(Room.nameHue("Orbit News"), Room.nameHue("Orbit News"), 0.0)
        val hues = (0 until 400).map { Room.nameHue("channel $it") }.toSet()
        assertEquals(12, hues.size)
        for (h in hues) assertEquals(15.0, h % 30, 0.0)
        // Hashes that pass 2^31 wrap as the desktop app's unsigned ones do.
        holds(Room.nameHue("A very long channel name that overflows") in hues)
        for (i in 0 until 40) {
            val (top, foot) = Room.nameTones("channel $i")
            holds(contrast(argb("#ffffff"), top) >= 4.5 && contrast(argb("#ffffff"), foot) >= 7)
        }
    }

    @Test fun anIdentIsLitFromTheTop() {
        val (top, foot) = Room.identTones(RoomSeed(0.15, 25.0))
        holds(Room.oklch(top).first > Room.oklch(foot).first + 0.1)
        holds(apart(Room.oklch(top).third, 25.0) < 6)
    }
}
