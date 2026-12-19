// Showtime's entrance, after the desktop's ShowtimeIdent: on black, a thin red bar snaps across
// the screen (0 to 220 ms), opens into a deep red band (220 to 480 ms), the white wordmark is
// uncovered inside it from the start edge (380 to 700 ms), and from 820 ms the band runs off the
// end edge while the black lifts. Every animated value is read inside a layer or draw lambda, so a
// frame recomposes nothing and allocates nothing.
package com.philly.tsrustiptv.tv.ui.streaming.looks

import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.unit.dp
import com.philly.tsrustiptv.tv.ui.streaming.Wordmark
import com.philly.tsrustiptv.tv.ui.streaming.look.EntranceArt
import com.philly.tsrustiptv.tv.ui.streaming.look.EntranceBeats

/** The desktop keyframes' curves: the snap, the opening, the uncovering and the exit. */
private val Snap = CubicBezierEasing(0.8f, 0f, 0.15f, 1f)
private val Open = CubicBezierEasing(0.7f, 0f, 0.1f, 1f)
private val Uncover = CubicBezierEasing(0.6f, 0f, 0.1f, 1f)
private val Exit = CubicBezierEasing(0.7f, 0f, 0.84f, 0f)

private val MarkH = 84.dp
private val BandH = 168.dp
private val BarH = 6.dp

/** Where `p` sits between `a` and `b`, as 0 to 1. */
private fun span(p: Float, a: Float, b: Float): Float = ((p - a) / (b - a)).coerceIn(0f, 1f)

/**
 * Where the host times the page (EntranceBeats): the picture rests at 819 ms, the end of the band's hold with the mark uncovered in it; the
 * black lifts with the host's fade from 850 ms.
 */
internal val ShowtimeBeats = EntranceBeats(rest = 0.78f, reveal = 850f / 1050f)

val ShowtimeEntrance: EntranceArt = { progress, look ->
    val red = Color(look.spec.palette.brand)
    val white = look.brandInk
    Box(
        Modifier
            .fillMaxSize()
            .drawBehind { drawRect(Color.Black) },
    ) {
        // The bar: snaps across from the start edge, then gives way to the band it opens into.
        Box(
            Modifier
                .align(Alignment.Center)
                .fillMaxWidth()
                .height(BarH)
                .graphicsLayer {
                    val p = progress()
                    scaleX = Snap.transform(span(p, 0f, 0.21f))
                    transformOrigin = TransformOrigin(0f, 0.5f)
                    alpha = 1f - span(p, 0.21f, 0.30f)
                }
                .drawBehind { drawRect(red) },
        )
        // The band and the mark inside it move together when the band runs off.
        Box(
            Modifier
                .align(Alignment.Center)
                .fillMaxWidth()
                .height(BandH)
                .graphicsLayer {
                    translationX = size.width * 1.05f * Exit.transform(span(progress(), 0.78f, 1f))
                },
        ) {
            Box(
                Modifier
                    .fillMaxSize()
                    .graphicsLayer {
                        val p = progress()
                        scaleY = 0.03f + 0.97f * Open.transform(span(p, 0.21f, 0.46f))
                        // The desktop holds the band at 3 % from the first frame: a full-width line
                        // as thick as the bar, so the bar's snap across could not be seen (the
                        // recording showed the line at 0 ms). The band waits for the bar instead.
                        alpha = if (p < 0.21f) 0f else 1f
                    }
                    .drawBehind { drawRect(red) },
            )
            Box(
                Modifier
                    .align(Alignment.Center)
                    .drawWithContent {
                        val shown = Uncover.transform(span(progress(), 0.36f, 0.67f))
                        if (shown > 0f) clipRect(right = size.width * shown) { this@drawWithContent.drawContent() }
                    },
            ) {
                Wordmark(spec = look.spec.wordmark, height = MarkH, ink = white, mark = white)
            }
        }
    }
}
