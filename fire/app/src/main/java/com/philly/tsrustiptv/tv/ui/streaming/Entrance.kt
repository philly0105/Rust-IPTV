// A service's entrance: about a second of the look's own choreography over its page, the first
// time the service opens while the app runs. Any key ends it.
//
// Motion and work side by side, a little work at a time. The entrance moves from the frame that
// pushes the page, over an overlay that covers the screen until the look's reveal point. The page
// beneath is composed once the overlay has drawn and builds its first screen a small step a frame
// while the opening plays, and only in a frame that follows one on time, so a step that runs long
// costs the motion a frame and never a stall. When the page is whole as the picture comes to rest
// (each look names that point: its wordmark standing whole) the entrance plays straight on and
// ends at the look's own length. When it is not, the clock waits there while the page finishes
// beneath the cover, and then plays the rest, the hand-over included, over a page that is whole:
// a slow device shows the mark standing a little longer, never a page that builds in sight. The
// page's read from the index does not wait for any of this: ServiceScreen starts it when the page
// is pushed, or shows the read the wall made ahead.
//
// The clock is the host's own, not a tween: each frame moves it on by the time since the last
// frame, but never by more than ENTRANCE_STEP_MS, so a long frame slows the entrance for a moment
// and never skips a beat.
package com.philly.tsrustiptv.tv.ui.streaming

import android.provider.Settings
import androidx.compose.foundation.focusable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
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
import com.philly.tsrustiptv.tv.ui.widgets.LocalFocusLayer

/** The overlay fades out over its last 200 ms, in a look's own time (see PACE). */
internal const val FADE_MS = 200f

/**
 * The entrances play in this share of the length their look gives: every beat is a share of the
 * whole, so they keep their choreography and the page is there about 350 ms sooner.
 */
internal const val PACE = 0.65f

/** The longest entrance a look may ask for (contract C 1). */
internal const val MAX_MS = 1200

/**
 * The most one frame moves the entrance on, in ms. A device that keeps up ten frames a second (a
 * frame lands on the sixth or seventh 60 Hz vsync, 100 to 117 ms apart) plays the entrance at its
 * true length; a longer frame is counted as this much. So a stall of any length uses up at most
 * 120 ms of the entrance, a tenth of the longest, and every later beat is still seen.
 */
internal const val ENTRANCE_STEP_MS = 120f

/**
 * Frames in a row the page must report its first screen whole before the picture may leave its
 * rest. The frame that composes the last card draws it after the clock has run, so the second
 * frame is the first that knows the card has been drawn (and its pictures uploaded) beneath the
 * cover.
 */
internal const val WHOLE_FRAMES = 2

/**
 * The picture leaves its rest on a quiet frame: one that came at most this many ms after the one
 * before. Work that lands just after the first screen is whole (its pictures arriving) makes long
 * frames, and a hand-over that started on them would show its 200 ms fade in a frame or two. A
 * device that keeps up meets this at once.
 */
internal const val QUIET_MS = 50f

/**
 * The longest the clock rests for the page, in ms of real time from the moment the picture came
 * to rest. Past it the entrance goes on over whatever the page has, so it never holds a viewer who
 * presses nothing. A Fire TV builds a first screen well inside it; it is generous for the slowest
 * boxes and the emulator's software renderer.
 */
internal const val REST_LIMIT_MS = 2500f

/** How far one frame moves the entrance: the time since the last frame, at most ENTRANCE_STEP_MS. */
internal fun entranceStep(lastNanos: Long, nowNanos: Long): Float =
    ((nowNanos - lastNanos) / 1_000_000f).coerceIn(0f, ENTRANCE_STEP_MS)

/** What the page beneath sees of its entrance. */
enum class EntranceStage {
    /** No entrance, or it has ended: the page is in sight. */
    NONE,

    /** The opening plays over the page: build the first screen a step at a time, beside the motion. */
    OPENING,

    /** The picture rests over the page: build the first screen as fast as frames allow. */
    RESTING,

    /** The rest of the entrance plays and still covers the page. */
    COVERED,

    /** The entrance is showing the page (its fade or its own reveal): nothing may arrive now. */
    SHOWING,
}

/** Where the entrance's clock stands. */
internal enum class EntrancePhase { OPENING, RESTING, CLOSING, DONE }

/**
 * The entrance's clock, kept apart from Compose so it can be tested on the JVM. `rest` and
 * `reveal` are the look's two points as shares of its length (Entrances.beats).
 *
 * The first frame starts it at progress 0. Each later frame moves it on by the real time since the
 * frame before, at most ENTRANCE_STEP_MS. The page is ready once it has been whole for
 * WHOLE_FRAMES frames in a row and a frame comes on time (QUIET_MS). A clock that reaches `rest`
 * with the page ready runs straight on, so the entrance lasts exactly its own length. Otherwise
 * it holds at `rest` (no step carries past that point) until the page is ready, or until `limitMs`
 * of real time have passed, and then runs on to the end.
 */
internal class EntranceClock(
    durationMs: Int,
    rest: Float,
    reveal: Float,
    private val limitMs: Float = REST_LIMIT_MS,
) {
    val durationMs: Float = durationMs.coerceIn(1, MAX_MS).toFloat()
    private val restMs = rest.coerceIn(0f, 1f) * this.durationMs
    private val reveal = reveal.coerceIn(rest.coerceIn(0f, 1f), 1f)

    var phase = EntrancePhase.OPENING
        private set

    /** 0 to 1: how far the choreography has run. */
    var progress = 0f
        private set

    private var started = false
    private var last = 0L
    private var elapsed = 0f
    private var restFrom = 0L
    private var wholeFrames = 0

    /** The stage the page sees at this point of the clock. */
    val stage: EntranceStage
        get() = when (phase) {
            EntrancePhase.OPENING -> EntranceStage.OPENING
            EntrancePhase.DONE -> EntranceStage.NONE
            EntrancePhase.RESTING -> EntranceStage.RESTING
            EntrancePhase.CLOSING -> if (progress < reveal) EntranceStage.COVERED else EntranceStage.SHOWING
        }

    /** One frame at `nowNanos`; `pageWhole` says whether the page's first screen is whole. */
    fun frame(nowNanos: Long, pageWhole: Boolean) {
        if (phase == EntrancePhase.DONE) return
        if (!started) {
            started = true
            last = nowNanos
            return
        }
        val gapMs = (nowNanos - last) / 1_000_000f
        val step = entranceStep(last, nowNanos)
        last = nowNanos
        // Counted through the opening too: the page builds beneath it and is often whole before the rest.
        wholeFrames = if (pageWhole) wholeFrames + 1 else 0
        val ready = wholeFrames >= WHOLE_FRAMES && gapMs <= QUIET_MS
        when (phase) {
            EntrancePhase.OPENING -> when {
                elapsed + step < restMs -> elapsed += step
                // Nothing to rest for: the picture plays on past its rest in the same step.
                ready -> {
                    phase = EntrancePhase.CLOSING
                    close(step)
                }
                else -> {
                    elapsed = restMs
                    phase = EntrancePhase.RESTING
                    restFrom = nowNanos
                }
            }
            EntrancePhase.RESTING -> {
                val rested = (nowNanos - restFrom) / 1_000_000f
                if (ready || rested >= limitMs) phase = EntrancePhase.CLOSING
            }
            EntrancePhase.CLOSING -> close(step)
            EntrancePhase.DONE -> Unit
        }
        progress = elapsed / durationMs
    }

    private fun close(step: Float) {
        elapsed = minOf(elapsed + step, durationMs)
        if (elapsed >= durationMs) phase = EntrancePhase.DONE
    }

    /** A key ended it. */
    fun stop() {
        phase = EntrancePhase.DONE
    }
}

/**
 * Plays the look's entrance when it is due and composes `content` beneath it once the overlay has
 * drawn its first frame, which is the overlay's alone; without an entrance `content` composes at
 * once, as it always has. `content` receives whether the entrance still plays and a reader of
 * the stage it is under; the stage is read where it is used (not in composition), so the steps of
 * an entrance recompose nothing. `pageWhole` tells the clock when the page's first screen is
 * composed and can be shown.
 */
@Composable
fun EntranceHost(
    service: ServiceId,
    look: ActiveLook?,
    pageWhole: () -> Boolean = { true },
    content: @Composable (entrancePlaying: Boolean, stage: () -> EntranceStage) -> Unit,
) {
    val context = LocalContext.current
    val active = LocalScreenActive.current
    val layer = LocalFocusLayer.current
    // Decided once, when the page first composes: a look level or setting changed later does not start one.
    val due = remember(service) {
        look != null &&
            look.level == LookLevel.FULL &&
            App.get().store.bool("streamingEntrance") &&
            StreamingMemory.entranceDue(service) &&
            Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) != 0f
    }
    // The clock starts in the frame that composes it: that frame draws progress 0, the next moves.
    val clock = remember(service) {
        if (!due || look == null) {
            null
        } else {
            val beats = Entrances.beats(look.spec.id)
            EntranceClock((look.spec.entrance.durationMs * PACE).toInt(), beats.rest, beats.reveal).also { it.frame(System.nanoTime(), false) }
        }
    }
    var playing by remember(service) { mutableStateOf(clock != null) }
    // The page is composed once the overlay has drawn its first frame (at once without an entrance,
    // or once a key ended it): the frame that pushes the page composes the overlay alone.
    var composed by remember(service) { mutableStateOf(clock == null) }
    var stage by remember(service) { mutableStateOf(clock?.stage ?: EntranceStage.NONE) }
    val stageOf = remember(service) { { if (playing) stage else EntranceStage.NONE } }
    // Read only in the overlay's layer and draw lambdas, so a frame of the entrance recomposes nothing.
    var progress by remember(service) { mutableFloatStateOf(0f) }
    // The key that ended the entrance: its key up is used up too, so the page never sees half a press.
    var skipped by remember { mutableStateOf<Key?>(null) }
    // Until the page can take focus, the host holds it, or keys would go to the covered wall or the
    // shell and never reach the check below.
    var holding by remember(service) { mutableStateOf(clock != null) }
    val holder = remember { FocusRequester() }
    val whole by rememberUpdatedState(pageWhole)

    if (clock != null) {
        LaunchedEffect(service) {
            // Marked as it starts, so a Back during it does not bring it back next time.
            StreamingMemory.markEntered(service)
            try {
                holder.requestFocus()
            } catch (e: IllegalStateException) {
                // Not placed yet: the shell offers the screen focus a frame later and finds the holder.
            }
            while (playing) {
                val now = withFrameNanos { it }
                if (!playing) break
                clock.frame(now, composed && whole())
                progress = clock.progress
                if (clock.phase == EntrancePhase.DONE) {
                    playing = false
                } else {
                    stage = clock.stage
                    composed = true
                }
            }
        }
    }
    // Covered by a title page or the player: nothing animates out of sight.
    LaunchedEffect(active) { if (!active) playing = false }
    // Once the entrance has ended (or a key ended it) the page is composed and in sight.
    val pageComposed = composed || !playing

    // Focus goes to the page's own default as soon as the page offers one. When the entrance has
    // ended and the page offers none yet (still loading), the holder lets go and the shell gives
    // the page focus when it can, as it does without an entrance.
    if (holding && pageComposed) {
        LaunchedEffect(Unit) {
            while (true) {
                withFrameNanos { }
                val target = layer?.defaultFocus
                if (target != null && target.takeFocus()) break
                if (!playing) break
            }
            holding = false
        }
    }

    Box(
        Modifier
            .fillMaxSize()
            .onPreviewKeyEvent { event ->
                when {
                    playing && event.type == KeyEventType.KeyDown -> {
                        playing = false
                        clock?.stop()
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
        if (holding) Box(Modifier.fillMaxSize().focusRequester(holder).focusable())
        if (pageComposed) content(playing, stageOf)
        if (playing && look != null) {
            val art = remember(look.spec.id) { Entrances.of(look.spec.id) }
            Box(
                Modifier
                    .fillMaxSize()
                    .graphicsLayer {
                        val left = (1f - progress) * (clock?.durationMs ?: 1f)
                        alpha = (left / (FADE_MS * PACE)).coerceIn(0f, 1f)
                    },
            ) {
                art({ progress }, look)
            }
        }
    }
}
