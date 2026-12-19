// Crunchyroll's entrance, after the desktop's CrunchyrollIdent: a slanted orange band cuts across
// the page from the start edge (0 to 32 %), the black wordmark is struck out of it from the start
// edge (25 to 46 %), the band holds, then runs on off the far edge (70 to 100 %) to uncover the
// page. A pale orange sliver races ahead of it in the first half. Nothing covers the page before
// the band arrives, as on the desktop. The slanted shapes are paths built once per size; every
// animated value is read inside a layer or draw lambda, so a frame recomposes nothing and
// allocates nothing.
package com.philly.tsrustiptv.tv.ui.streaming.looks

import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.width
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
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

val CrunchyrollEntrance: EntranceArt = { progress, look ->
    val orange = Color(look.spec.palette.brand)
    // The band and the mark inside it move together.
    Box(
        Modifier
            .fillMaxSize()
            .graphicsLayer {
                val p = progress()
                val travel = size.width * (1f + 2f * OVERHANG) * TRAVEL
                translationX = when {
                    p < 0.32f -> -travel * (1f - Cut.transform(span(p, 0f, 0.32f)))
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
                translationX = size.width * (-1.2f + 9.4f * t)
            }
            .drawWithCache {
                val sliver = slant(size, 0f, size.width)
                onDrawBehind { drawPath(sliver, Sliver) }
            },
    )
}
