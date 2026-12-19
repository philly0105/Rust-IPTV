// Crunchyroll's entrance, after the desktop's CrunchyrollIdent: a slanted orange band cuts across
// the page from the start edge (0 to 32 %), the black wordmark is struck out of it from the start
// edge (25 to 46 %), the band holds, then runs on off the far edge (70 to 100 %) to uncover the
// page. A pale orange sliver races ahead of it in the first half.
//
// One change for the TV. The desktop leaves its page in view until the band arrives, but there the
// page is whole. Here the page is still building under the first frames (its rails come in a step
// per frame, and a slow first frame can last half a second), so the recording showed a half-built
// page under the sliver. Until the band has covered the screen, the page's own black stands in for
// it; the band then runs off to uncover the finished page, as on the desktop.
//
// The slanted shapes are paths built once per size; every animated value is read inside a layer or
// draw lambda, so a frame recomposes nothing and allocates nothing.
package com.philly.tsrustiptv.tv.ui.streaming.looks

import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.width
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.unit.dp
import com.philly.tsrustiptv.tv.ui.streaming.Wordmark
import com.philly.tsrustiptv.tv.ui.streaming.look.EntranceArt
import com.philly.tsrustiptv.tv.ui.streaming.look.EntranceBeats

/** The desktop keyframes' curves: the band's cut and exit, and the sliver's dash. */
private val Cut = CubicBezierEasing(0.76f, 0f, 0.24f, 1f)
private val Dash = CubicBezierEasing(0.5f, 0f, 0.2f, 1f)

private const val MS = 980f
private val MarkH = 72.dp
private val SliverW = 134.dp

/** The desktop's focus orange, the sliver's colour. */
private val Sliver = Color(0xFFFFB27A)

/** tan(14 degrees): how far the band leans across its height. */
private const val LEAN = 0.2493f

/** The band is the screen plus 30 % on each side, as the desktop's `inset: 0 -30%`. */
private const val OVERHANG = 0.3f

/** How far the band travels off screen, in band widths (the desktop's 140 %). */
private const val TRAVEL = 1.4f

/** When the band has cut all the way in (the desktop's 32 % keyframe). */
private const val BAND_IN = 0.32f

/** Where `p` sits between `a` and `b`, as 0 to 1. */
private fun span(p: Float, a: Float, b: Float): Float = ((p - a) / (b - a)).coerceIn(0f, 1f)

/** A parallelogram from `left` to `right` leaning by `LEAN`, its top shifted to the end edge. */
private fun slant(size: Size, left: Float, right: Float): Path {
    val k = LEAN * size.height / 2f
    return Path().apply {
        moveTo(left + k, 0f)
        lineTo(right + k, 0f)
        lineTo(right - k, size.height)
        lineTo(left - k, size.height)
        close()
    }
}

/**
 * Where the host times the page (EntranceBeats): the picture rests at 686 ms, the end of the band's hold with the mark struck out of it; the
 * band runs off and uncovers the page from there.
 */
internal val CrunchyrollBeats = EntranceBeats(rest = 0.70f, reveal = 0.70f)

val CrunchyrollEntrance: EntranceArt = { progress, look ->
    val orange = Color(look.spec.palette.brand)
    val page = Color(look.spec.palette.bg)
    // The page's black, until the band is all the way across (32 %); from then on the band covers.
    Box(
        Modifier
            .fillMaxSize()
            .drawBehind { if (progress() < BAND_IN) drawRect(page) },
    )
    // The band and the mark inside it move together.
    Box(
        Modifier
            .fillMaxSize()
            .graphicsLayer {
                val p = progress()
                val travel = size.width * (1f + 2f * OVERHANG) * TRAVEL
                translationX = when {
                    p < BAND_IN -> -travel * (1f - Cut.transform(span(p, 0f, BAND_IN)))
                    p < 0.70f -> 0f
                    else -> travel * Cut.transform(span(p, 0.70f, 1f))
                }
            }
            .drawWithCache {
                val band = slant(size, -size.width * OVERHANG, size.width * (1f + OVERHANG))
                onDrawBehind { drawPath(band, orange) }
            },
    ) {
        Box(
            Modifier
                .align(Alignment.Center)
                .drawWithContent {
                    val shown = span(progress(), 0.25f, 0.46f)
                    if (shown > 0f) clipRect(right = size.width * shown) { this@drawWithContent.drawContent() }
                },
        ) {
            Wordmark(spec = look.spec.wordmark, height = MarkH, ink = look.brandInk, mark = look.brandInk)
        }
    }
    Box(
        Modifier
            .fillMaxHeight()
            .width(SliverW)
            .graphicsLayer {
                val t = Dash.transform(span(progress() * MS, 0f, 520f))
                // The desktop starts the sliver at -120 % of its width, but its slant leans the top
                // further out, so a pale corner showed at the top left from the first frame and
                // stayed there while a slow first frame held the clock. It starts just off screen
                // instead (lean included) and ends where the desktop's does, at 820 %.
                val from = -1f - LEAN * size.height / 2f / size.width
                translationX = size.width * (from + (8.2f - from) * t)
            }
            .drawWithCache {
                val sliver = slant(size, 0f, size.width)
                onDrawBehind { drawPath(sliver, Sliver) }
            },
    )
}
