package com.philly.tsrustiptv.tv.ui.vod

import androidx.compose.runtime.BroadcastFrameClock
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.yield
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * A focus wish (`focusWhen`) is taken after a frame and withdrawn by its `done`; the node hears of
 * the withdrawal in the next frame's composition and cancels the wish. A wish made again before
 * that composition is no change to the node, so it has to be taken without being told.
 */
class FocusWishTest {
    @Test fun aWishIsTakenOnceWhenTheNextFrameWithdrawsIt() = runBlocking {
        val clock = BroadcastFrameClock()
        var taken = 0
        var done = 0
        val wish = launch(clock, start = CoroutineStart.UNDISPATCHED) { takeWish({ taken++ }, { done++ }) }
        // Not before the frame that places the element.
        yield()
        assertEquals(0, taken)
        clock.sendFrame(0)
        yield()
        assertEquals(1, taken)
        assertEquals(1, done)
        // The next frame: the clock's waiters are resumed first, then the composition updates the
        // node, which cancels the wish before what was resumed runs.
        clock.sendFrame(1)
        wish.cancel()
        yield()
        assertEquals(1, taken)
        assertEquals(1, done)
    }

    @Test fun aWishThatStillStandsAFrameAfterDoneIsTakenAgain() = runBlocking {
        val clock = BroadcastFrameClock()
        var taken = 0
        var done = 0
        val wish = launch(clock, start = CoroutineStart.UNDISPATCHED) { takeWish({ taken++ }, { done++ }) }
        clock.sendFrame(0)
        yield()
        assertEquals(1, taken)
        // Nothing withdrew it in the next frame: it was made again in between.
        clock.sendFrame(1)
        yield()
        assertEquals(2, taken)
        assertEquals(2, done)
        // Withdrawn now: the frames after take nothing.
        clock.sendFrame(2)
        wish.cancel()
        yield()
        clock.sendFrame(3)
        yield()
        assertEquals(2, taken)
        assertEquals(2, done)
    }
}
