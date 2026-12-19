package com.philly.tsrustiptv.tv.ui

import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import com.philly.tsrustiptv.tv.ui.streaming.look.DefaultLook
import com.philly.tsrustiptv.tv.ui.streaming.look.toTsrColors
import com.philly.tsrustiptv.tv.ui.streaming.look.toTsrLook
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

/** The look a screen may override: its defaults must be today's values, so no existing screen changes. */
class ThemeTest {
    @Test fun defaultLookIsTodays() {
        val look = TsrLook()
        assertEquals(Tsr.layout.radius, look.radius)
        assertEquals(Tsr.layout.radius, look.buttonRadius)
        assertEquals(Tsr.layout.focusMs, look.focusMs)
        assertEquals(Tsr.layout.focusScale, look.focusScale, 0f)
        assertTrue(look.halo)
        assertNull("the halo keeps the theme rule", look.haloColor)
        assertNull("no band inside the ring", look.ringBand)
        assertNull("the system face", look.display)
        assertEquals(RoundedCornerShape(Tsr.layout.radius), look.shape)
        assertEquals(RoundedCornerShape(Tsr.layout.radius), look.buttonShape)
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

    @Test fun theDefaultServiceLookIsMidnightWithAmber() {
        assertEquals(Tsr.palette("midnight", "amber"), DefaultLook.toTsrColors())
        val look = DefaultLook.toTsrLook()
        assertEquals(TsrLook().radius, look.radius)
        assertEquals(TsrLook().buttonRadius, look.buttonRadius)
        assertEquals(TsrLook().focusMs, look.focusMs)
        assertEquals(TsrLook().focusScale, look.focusScale, 0f)
        assertTrue(look.halo)
        assertEquals("the band is the page colour", Color(DefaultLook.palette.bg), look.ringBand)
    }
}
