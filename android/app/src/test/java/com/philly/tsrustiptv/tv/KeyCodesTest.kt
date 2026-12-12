package com.philly.tsrustiptv.tv

import android.view.KeyEvent
import org.junit.Assert.assertEquals
import org.junit.Test

/** [PlayerKeys] spells out Android's key codes so the logic tests need no Android; they must match. */
class KeyCodesTest {
    @Test
    fun matchAndroidsKeyCodes() {
        assertEquals(KeyEvent.KEYCODE_DPAD_UP, PlayerKeys.DPAD_UP)
        assertEquals(KeyEvent.KEYCODE_DPAD_DOWN, PlayerKeys.DPAD_DOWN)
        assertEquals(KeyEvent.KEYCODE_DPAD_LEFT, PlayerKeys.DPAD_LEFT)
        assertEquals(KeyEvent.KEYCODE_DPAD_RIGHT, PlayerKeys.DPAD_RIGHT)
        assertEquals(KeyEvent.KEYCODE_DPAD_CENTER, PlayerKeys.DPAD_CENTER)
        assertEquals(KeyEvent.KEYCODE_ENTER, PlayerKeys.ENTER)
        assertEquals(KeyEvent.KEYCODE_BACK, PlayerKeys.BACK)
        assertEquals(KeyEvent.KEYCODE_ESCAPE, PlayerKeys.ESCAPE)
        assertEquals(KeyEvent.KEYCODE_MENU, PlayerKeys.MENU)
        assertEquals(KeyEvent.KEYCODE_INFO, PlayerKeys.INFO)
        assertEquals(KeyEvent.KEYCODE_CHANNEL_UP, PlayerKeys.CHANNEL_UP)
        assertEquals(KeyEvent.KEYCODE_CHANNEL_DOWN, PlayerKeys.CHANNEL_DOWN)
        assertEquals(KeyEvent.KEYCODE_PAGE_UP, PlayerKeys.PAGE_UP)
        assertEquals(KeyEvent.KEYCODE_PAGE_DOWN, PlayerKeys.PAGE_DOWN)
        assertEquals(KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE, PlayerKeys.MEDIA_PLAY_PAUSE)
        assertEquals(KeyEvent.KEYCODE_MEDIA_PLAY, PlayerKeys.MEDIA_PLAY)
        assertEquals(KeyEvent.KEYCODE_MEDIA_PAUSE, PlayerKeys.MEDIA_PAUSE)
        assertEquals(KeyEvent.KEYCODE_MEDIA_STOP, PlayerKeys.MEDIA_STOP)
        assertEquals(KeyEvent.KEYCODE_MEDIA_NEXT, PlayerKeys.MEDIA_NEXT)
        assertEquals(KeyEvent.KEYCODE_MEDIA_PREVIOUS, PlayerKeys.MEDIA_PREVIOUS)
    }
}
