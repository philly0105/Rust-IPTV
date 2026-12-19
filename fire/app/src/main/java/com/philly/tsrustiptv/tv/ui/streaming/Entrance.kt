// A service's entrance: about a second of the look's own choreography over its page, the first
// time the service opens while the app runs. The page underneath is composed in the same frame
// and takes focus as usual, so an entrance never delays anything; any key ends it.
package com.philly.tsrustiptv.tv.ui.streaming

import android.provider.Settings
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.LocalContext
import com.philly.tsrustiptv.core.ServiceId
import com.philly.tsrustiptv.tv.App
import com.philly.tsrustiptv.tv.ui.LocalScreenActive
import com.philly.tsrustiptv.tv.ui.isBackKey
import com.philly.tsrustiptv.tv.ui.streaming.look.ActiveLook
import com.philly.tsrustiptv.tv.ui.streaming.look.Entrances
import com.philly.tsrustiptv.tv.ui.streaming.look.LookLevel

/** The overlay fades out over its last 200 ms. */
private const val FADE_MS = 200f

/** The longest entrance a look may ask for (contract C 1). */
private const val MAX_MS = 1200

/**
 * Composes `content` at once and, when the entrance is due, draws the look's EntranceArt over it.
 * The animation starts after the first drawn frame and runs look.spec.entrance.durationMs.
 * `content` receives whether the overlay is still playing.
 */
@Composable
fun EntranceHost(service: ServiceId, look: ActiveLook?, content: @Composable (entrancePlaying: Boolean) -> Unit) {
    val context = LocalContext.current
    val active = LocalScreenActive.current
    // Decided once, when the page first composes: a look level or setting changed later does not start one.
    val due = remember(service) {
        look != null &&
            look.level == LookLevel.FULL &&
            App.get().store.bool("streamingEntrance") &&
            StreamingMemory.entranceDue(service) &&
            Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) != 0f
    }
    var playing by remember(service) { mutableStateOf(due) }
    val progress = remember(service) { Animatable(0f) }
    // The key that skipped the entrance: its key up is swallowed too, so the page never sees half a press.
    var skipped by remember { mutableStateOf<Key?>(null) }
    val durationMs = (look?.spec?.entrance?.durationMs ?: 0).coerceIn(1, MAX_MS)

    if (due) {
        LaunchedEffect(service) {
            // Marked as it starts, so a Back during it does not bring it back next time.
            StreamingMemory.markEntered(service)
            withFrameNanos { }
            progress.animateTo(1f, tween(durationMs, easing = LinearEasing))
            playing = false
        }
    }
    // Covered by a title page or the player: nothing animates out of sight.
    LaunchedEffect(active) { if (!active) playing = false }

    Box(
        Modifier
            .fillMaxSize()
            .onPreviewKeyEvent { event ->
                when {
                    playing && event.type == KeyEventType.KeyDown -> {
                        playing = false
                        // Back goes on to the shell (it pops to the wall); every other key is used up.
                        if (event.isBackKey) {
                            false
                        } else {
                            skipped = event.key
                            true
                        }
                    }
                    event.type == KeyEventType.KeyUp && skipped == event.key -> {
                        skipped = null
                        true
                    }
                    else -> false
                }
            },
    ) {
        content(playing)
        if (playing && look != null) {
            val art = remember(look.spec.id) { Entrances.of(look.spec.id) }
            Box(
                Modifier
                    .fillMaxSize()
                    .graphicsLayer {
                        val left = (1f - progress.value) * durationMs
                        alpha = (left / FADE_MS).coerceIn(0f, 1f)
                    },
            ) {
                art({ progress.value }, look)
            }
        }
    }
}
