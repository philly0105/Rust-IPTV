package com.philly.tsrustiptv.tv.ui.streaming

import com.philly.tsrustiptv.tv.ui.streaming.look.Contrast
import com.philly.tsrustiptv.tv.ui.streaming.look.DefaultLook
import com.philly.tsrustiptv.tv.ui.streaming.look.LookSpec
import com.philly.tsrustiptv.tv.ui.streaming.look.Looks
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.util.Locale

/**
 * Every look's text reads 4.5:1 and its focus ring 3:1 (success criterion 7, contract C section 1).
 * Text over pictures is judged in the emulator captures, not here. Every failing pair of every
 * look is listed at once, so a look builder sees the whole picture in one run.
 */
class LookContrastTest {
    private class Pair(val name: String, val fg: Long, val bg: Long, val min: Double)

    private fun pairs(look: LookSpec): List<Pair> = with(look.palette) {
        val text = listOf("fg" to fg, "fgMuted" to fgMuted, "fgSubtle" to fgSubtle)
        val grounds = listOf("bg" to bg, "surface" to surface, "surface2" to surface2, "surface3" to surface3, "selected" to selected)
        buildList {
            for ((t, tc) in text) for ((g, gc) in grounds) add(Pair("$t on $g", tc, gc, TEXT))
            for ((g, gc) in grounds.take(3)) add(Pair("accentText on $g", accentText, gc, TEXT))
            add(Pair("accentFg on accent", accentFg, accent, TEXT))
            add(Pair("danger on bg", danger, bg, TEXT))
            add(Pair("danger on surface2", danger, surface2, TEXT))
            add(Pair("brandInk on brand (wall tile)", brandInk, brand, TEXT))
            for ((g, gc) in grounds.take(3)) add(Pair("accent (ring) on $g", accent, gc, RING))
            // A translucent band is judged as drawn: over the page.
            add(Pair("accent (ring) on band", accent, Contrast.over(band, bg), RING))
            add(Pair("mark on bg (page wordmark)", mark, bg, RING))
            // Rank numerals are large outlined figures: the large-text minimum, on the page.
            numeral?.let { add(Pair("numeral on bg (rank numerals)", it, bg, RING)) }
        }
    }

    @Test fun everyLookReads() {
        val failures = (Looks.all + DefaultLook).flatMap { look ->
            pairs(look).mapNotNull { p ->
                val r = Contrast.ratio(p.fg, p.bg)
                if (r + 1e-9 < p.min) {
                    String.format(Locale.ROOT, "%s: %s is %.2f:1, needs %.1f:1", look.id, p.name, r, p.min)
                } else {
                    null
                }
            }
        }
        if (failures.isNotEmpty()) fail(failures.joinToString("\n", prefix = "${failures.size} pairs below their minimum:\n"))
    }

    @Test fun aNumeralColourIsJudged() {
        val look = Looks.get("hbo-max")!!
        val dim = look.copy(palette = look.palette.copy(numeral = 0xFF202020))
        assertTrue(pairs(dim).any { it.name.startsWith("numeral") && Contrast.ratio(it.fg, it.bg) < it.min })
        assertTrue(pairs(look.copy(palette = look.palette.copy(numeral = null))).none { it.name.startsWith("numeral") })
    }

    @Test fun theMathsMatchesWcag() {
        assertEquals(21.0, Contrast.ratio(0xFF000000, 0xFFFFFFFF), 1e-9)
        assertEquals(21.0, Contrast.ratio(0xFFFFFFFF, 0xFF000000), 1e-9)
        assertEquals(1.0, Contrast.ratio(0xFF777777, 0xFF777777), 1e-9)
        assertEquals(0.0, Contrast.luminance(0xFF000000), 1e-12)
        assertEquals(1.0, Contrast.luminance(0xFFFFFFFF), 1e-12)
        // #767676 on white is the well-known 4.54:1.
        assertEquals(4.54, Contrast.ratio(0xFF767676, 0xFFFFFFFF), 0.01)
        // Netflix red with white ink, as the desktop reports it.
        assertTrue(Contrast.ratio(0xFFFFFFFF, 0xFFE50914) > 4.5)
    }

    @Test fun translucentColoursAreJudgedAsDrawn() {
        assertEquals(0xFF000000, Contrast.over(0x00FFFFFF, 0xFF000000))
        assertEquals(0xFFFFFFFF, Contrast.over(0xFFFFFFFF, 0xFF000000))
        assertEquals(0xFF808080, Contrast.over(0x80FFFFFF, 0xFF000000))
        // 80 % black over white is a dark grey, far from white.
        val band = Contrast.over(0xCC000000, 0xFFFFFFFF)
        assertTrue(Contrast.ratio(0xFFFFFFFF, band) > 10)
        // A translucent ground sits on black.
        assertEquals(Contrast.ratio(0xFFFFFFFF, 0xFF000000), Contrast.ratio(0xFFFFFFFF, 0x00FFFFFF), 1e-9)
    }

    private companion object {
        const val TEXT = 4.5
        const val RING = 3.0
    }
}
