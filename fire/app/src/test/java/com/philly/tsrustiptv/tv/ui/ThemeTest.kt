package com.philly.tsrustiptv.tv.ui

import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import com.philly.tsrustiptv.core.Room
import com.philly.tsrustiptv.tv.ui.streaming.look.DefaultLook
import com.philly.tsrustiptv.tv.ui.streaming.look.toTsrColors
import com.philly.tsrustiptv.tv.ui.streaming.look.toTsrLook
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

/** The app's look and colours, and the look a service page starts from. */
class ThemeTest {
    @Test fun theDefaultLookIsTheApps() {
        val look = TsrLook()
        assertEquals(Tsr.layout.radius, look.radius)
        assertTrue("buttons are pills", look.pills)
        assertEquals(999.dp, look.buttonRadius)
        assertNotNull("the ring stands off what has focus", look.ringGap)
        assertEquals(Tsr.layout.focusMs, look.focusMs)
        assertEquals(Tsr.layout.focusScale, look.focusScale, 0f)
        assertFalse("no halo", look.halo)
        assertNull("no band inside the ring", look.ringBand)
        assertNull("the app's face", look.display)
        assertEquals(RoundedCornerShape(Tsr.layout.radius), look.shape)
        assertEquals(RoundedCornerShape(999.dp), look.buttonShape)
    }

    @Test fun headingKeepsTheStyleUnderTheDefaultLook() {
        assertSame(Tsr.type.display, TsrLook().heading(Tsr.type.display))
        assertSame(Tsr.type.headline, TsrLook().heading(Tsr.type.headline))
        val face = FontFamily.Serif
        val styled = TsrLook(display = face).heading(Tsr.type.display)
        assertEquals(face, styled.fontFamily)
        assertEquals("a face changes nothing but the face", Tsr.type.display.copy(fontFamily = face), styled)
    }

    @Test fun shapesFollowTheirRadii() {
        val look = TsrLook(radius = 4.dp, buttonRadius = 999.dp)
        assertEquals(RoundedCornerShape(4.dp), look.shape)
        assertEquals(RoundedCornerShape(999.dp), look.buttonShape)
    }

    @Test fun aServicePageKeepsItsOwnFocusAndButtons() {
        val look = DefaultLook.toTsrLook()
        assertNull("the ring is drawn inside, over the band", look.ringGap)
        assertEquals("the band is the page colour", Color(DefaultLook.palette.bg), look.ringBand)
        assertFalse(look.pills)
        assertTrue(look.halo)
        val colors = DefaultLook.toTsrColors()
        assertEquals("the ring is the accent", colors.accent, colors.focus)
        assertEquals(colors.accent, colors.solid)
    }

    @Test fun anAccentIsARoomAndTheFirstFollowsThePicture() {
        assertNull(Tsr.accent("amber").seed)
        assertEquals("amber", Tsr.accents.first().id)
        assertEquals("one it doesn't know follows the picture too", Tsr.accents.first(), Tsr.accent("mauve"))
        for (accent in Tsr.accents.drop(1)) assertNotNull(accent.id, accent.seed)
        assertEquals(Tsr.accents.size, Tsr.accents.map { it.color }.toSet().size)
    }

    @Test fun aThemeOfAnEarlierVersionIsReadAsTheNearest() {
        assertEquals(listOf("dark", "light", "oled"), Tsr.themes.map { it.id })
        for ((old, now) in listOf("midnight" to "dark", "cinema" to "dark", "daylight" to "light", "oled" to "oled", "sepia" to "dark")) {
            assertEquals(old, now, Tsr.theme(old).id)
        }
        assertEquals(Color.Black, Tsr.palette("oled", Room.DEFAULT).bg)
        assertEquals(Tsr.palette("light", Room.DEFAULT), Tsr.palette("daylight", Room.DEFAULT))
    }

    @Test fun aLongerTitleIsBilledSmaller() {
        val sizes = listOf("Dune", "The Night Manager", "The Lord of the Rings: The Two Towers", "A very long title that no poster would ever have room for")
            .map { Tsr.type.bill(it).fontSize.value }
        assertEquals(sizes.sortedDescending(), sizes)
        assertEquals("each a step smaller", 4, sizes.toSet().size)
        assertEquals("a wide letter counts twice", Tsr.type.bill("a".repeat(16)).fontSize, Tsr.type.bill("\u5343".repeat(8)).fontSize)
    }
}
