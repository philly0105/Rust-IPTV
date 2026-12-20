package com.philly.tsrustiptv.tv.ui.widgets

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.tween
import androidx.compose.runtime.BroadcastFrameClock
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * The value behind a focus ring, a card's growth and a poster's ring. It replaced
 * `animateFloatAsState(if (focused) 1f else 0f, tween(focusMs))`, so it must move along that same
 * tween: the frames of a focus animation are the ones the app always drew.
 */
class FocusLevelTest {
    private val clock = BroadcastFrameClock()

    /** Runs a launched block at once, up to its wait for the next frame. */
    private val scope = CoroutineScope(clock + Dispatchers.Unconfined)

    private fun frameAt(ms: Int) = clock.sendFrame(ms * 1_000_000L)

    @Test fun restsWhereItsElementStarts() {
        assertEquals(0f, FocusLevel().value, 0f)
        assertEquals(1f, FocusLevel(focused = true).value, 0f)
    }

    @Test fun movesAlongTheTween() {
        val level = FocusLevel()
        level.moveTo(true, 140, scope)
        assertEquals("nothing moves before a frame", 0f, level.value, 0f)
        // The first frame is the animation's time zero.
        frameAt(1000)
        assertEquals(0f, level.value, 0f)
        frameAt(1035)
        assertEquals(FastOutSlowInEasing.transform(0.25f), level.value, 1e-4f)
        frameAt(1070)
        assertEquals(FastOutSlowInEasing.transform(0.5f), level.value, 1e-4f)
        frameAt(1140)
        assertEquals(1f, level.value, 0f)
        // Done: later frames change nothing.
        frameAt(1200)
        assertEquals(1f, level.value, 0f)
    }

    @Test fun turnsBackFromWhereItIsOverTheFullTime() {
        val level = FocusLevel()
        level.moveTo(true, 140, scope)
        frameAt(0)
        frameAt(70)
        val reached = level.value
        // Focus leaves halfway: a new tween from the value reached, begun at the frame that reached
        // it, so the turn loses no frame.
        level.moveTo(false, 140, scope)
        assertEquals(reached, level.value, 0f)
        frameAt(140)
        assertEquals(reached * (1f - FastOutSlowInEasing.transform(0.5f)), level.value, 1e-4f)
        frameAt(210)
        assertEquals(0f, level.value, 0f)
    }

    @Test fun matchesTheAnimatableItReplacedOnEveryFrame() {
        // What animateFloatAsState ran inside: an Animatable sent to each new target with the tween.
        val before = Animatable(0f)
        val level = FocusLevel()
        fun focus(focused: Boolean) {
            level.moveTo(focused, 140, scope)
            scope.launch { before.animateTo(if (focused) 1f else 0f, tween(140)) }
        }
        var ms = 0
        fun frames(count: Int) = repeat(count) {
            frameAt(ms)
            assertEquals("at $ms ms", before.value, level.value, 1e-6f)
            ms += 16
        }
        focus(true)
        frames(5)
        // Focus leaves before the ring is whole, then comes back at once.
        focus(false)
        frames(3)
        focus(true)
        frames(12)
        assertEquals(1f, level.value, 0f)
    }

    @Test fun snapsWithoutAFrame() {
        val level = FocusLevel()
        level.moveTo(true, 140, scope)
        frameAt(0)
        frameAt(70)
        level.snapTo(false)
        assertEquals(0f, level.value, 0f)
        // The animation it replaced is gone: a frame moves nothing.
        frameAt(100)
        assertEquals(0f, level.value, 0f)
        level.snapTo(true)
        assertEquals(1f, level.value, 0f)
    }
}
