// The remote (docs/design.md, Remote control model): which Android key is which Roku key, and the
// one rule for handling them. Act on key down and consume the matching key up:
//
//     Modifier.onKeys { key ->
//         when {
//             key.isMenuKey -> { openMenu(); true }
//             key.isFwdKey -> { pageDown(); true }
//             else -> false          // not mine: it goes on to the shell (Back, the nav rail...)
//         }
//     }
//
// Select and Menu on a focusable come through `Modifier.focusRing(onClick, onMenu)` instead.
package com.philly.tsrustiptv.tv.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEvent
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type

/** A key going down (auto-repeats included; see [isRepeat]). */
val KeyEvent.isDown: Boolean get() = type == KeyEventType.KeyDown

/** True for the auto-repeats of a held key. */
val KeyEvent.isRepeat: Boolean get() = nativeKeyEvent.repeatCount > 0

/** Select: the centre of the D-pad, or Enter. */
val KeyEvent.isSelectKey: Boolean
    get() = key == Key.DirectionCenter || key == Key.Enter || key == Key.NumPadEnter

val KeyEvent.isBackKey: Boolean get() = key == Key.Back || key == Key.Escape

/** The Roku `*` key: Menu. (A long press of Select comes through `focusRing(onMenu)`.) */
val KeyEvent.isMenuKey: Boolean get() = key == Key.Menu

/** The Roku Play key: Play/Pause. */
val KeyEvent.isPlayKey: Boolean
    get() = key == Key.MediaPlayPause || key == Key.MediaPlay || key == Key.MediaPause

val KeyEvent.isRewKey: Boolean get() = key == Key.MediaRewind

val KeyEvent.isFwdKey: Boolean get() = key == Key.MediaFastForward

/** The Roku Replay key where a remote has it: last channel. */
val KeyEvent.isLastChannelKey: Boolean get() = key == Key.LastChannel

/** Channel up: zap in the live player, a page up in lists. */
val KeyEvent.isChannelUpKey: Boolean get() = key == Key.ChannelUp

val KeyEvent.isChannelDownKey: Boolean get() = key == Key.ChannelDown

/** Opens the Guide from anywhere outside the player. */
val KeyEvent.isGuideKey: Boolean get() = key == Key.Guide

val KeyEvent.isLeftKey: Boolean get() = key == Key.DirectionLeft

val KeyEvent.isRightKey: Boolean get() = key == Key.DirectionRight

val KeyEvent.isUpKey: Boolean get() = key == Key.DirectionUp

val KeyEvent.isDownKey: Boolean get() = key == Key.DirectionDown

/**
 * Handles keys on the way up from the focused element. `handle` runs for key downs and answers
 * whether the key was used; the key up of a used key is consumed too, so nothing else acts on it.
 */
fun Modifier.onKeys(handle: (KeyEvent) -> Boolean): Modifier = composed {
    val state = remember { KeyState() }
    val current by rememberUpdatedState(handle)
    onKeyEvent { state.process(it, current) }
}

/** [onKeys] before the focused element sees the key (for a layer that owns a key outright). */
fun Modifier.onPreviewKeys(handle: (KeyEvent) -> Boolean): Modifier = composed {
    val state = remember { KeyState() }
    val current by rememberUpdatedState(handle)
    onPreviewKeyEvent { state.process(it, current) }
}

private class KeyState {
    private var used: Key? = null

    fun process(event: KeyEvent, handle: (KeyEvent) -> Boolean): Boolean = when (event.type) {
        KeyEventType.KeyDown -> handle(event).also { if (it) used = event.key }
        KeyEventType.KeyUp -> (used == event.key).also { if (it) used = null }
        else -> false
    }
}
