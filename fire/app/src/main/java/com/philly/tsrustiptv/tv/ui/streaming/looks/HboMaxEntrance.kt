// The HBO Max entrance, after the desktop's HboMaxIdent: on black, a violet-blue light rises from
// below while the wordmark comes up in graphite, a band of white light sweeps across it from the
// start edge and leaves the whole mark lit, then everything dims away. 1000 ms.
// Every animated value is read inside a draw or layer lambda and the brushes are built once per
// size, so a frame recomposes nothing and allocates nothing. The light is gradients, not blur.
package com.philly.tsrustiptv.tv.ui.streaming.looks

import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.unit.dp
import com.philly.tsrustiptv.tv.ui.streaming.Wordmark
import com.philly.tsrustiptv.tv.ui.streaming.look.EntranceArt
import com.philly.tsrustiptv.tv.ui.streaming.look.EntranceBeats

/** The look's one decelerating curve, and the sweep's own in-out (theme.css). */
private val Decel = CubicBezierEasing(0.2f, 0f, 0f, 1f)
private val Sweep = CubicBezierEasing(0.45f, 0f, 0.25f, 1f)

private val Violet = Color(0xFF6E5CEC)
private val Periwinkle = Color(0xFF6096FF)
private val Graphite = Color(0xFF3A3A44)
private val Lit = Color(0xFFFFFFFF)

private val MarkH = 64.dp

/** The sweep's direction, 100 degrees in CSS: (sin 100, -cos 100), with y pointing down. */
private const val LEAN_X = 0.985f
private const val LEAN_Y = 0.174f

/** Where `p` sits between `a` and `b`, as 0 to 1. */
private fun span(p: Float, a: Float, b: Float): Float = ((p - a) / (b - a)).coerceIn(0f, 1f)

/**
 * Where the host times the page (EntranceBeats): the picture rests at 740 ms, the sweep gone and the whole mark lit; the black dims away to the
 * page from 760 ms.
 */
internal val HboMaxBeats = EntranceBeats(rest = 0.74f, reveal = 0.76f)

val HboMaxEntrance: EntranceArt = { progress, look ->
    val bg = Color(look.spec.palette.bg)
    // Black, then the bloom from below: two soft ellipses of the brand wash.
    Box(
        Modifier
            .fillMaxSize()
            .drawWithCache {
                val w = size.width
                val h = size.height
                // radial-gradient(60% 46% at 50% 104%) and (40% 30% at 64% 100%), drawn as circles
                // stretched sideways.
                val r1 = h * 0.46f
                val c1 = Offset(w * 0.5f, h * 1.04f)
                val bloom1 = Brush.radialGradient(0f to Violet.copy(alpha = 0.55f), 0.7f to Violet.copy(alpha = 0f), center = c1, radius = r1)
                val r2 = h * 0.30f
                val c2 = Offset(w * 0.64f, h)
                val bloom2 = Brush.radialGradient(0f to Periwinkle.copy(alpha = 0.3f), 0.7f to Periwinkle.copy(alpha = 0f), center = c2, radius = r2)
                val s1 = w * 0.6f / r1
                val s2 = w * 0.4f / r2
                onDrawBehind {
                    val p = progress()
                    val screen = 1f - span(p, 0.76f, 1f)
                    drawRect(bg, alpha = screen)
                    val rise = Decel.transform(span(p, 0f, 0.45f))
                    val a = (if (p < 0.45f) rise else 1f - 0.4f * span(p, 0.45f, 1f)) * screen
                    translate(top = h * 0.12f * (1f - rise)) {
                        scale(scaleX = s1, scaleY = 1f, pivot = c1) { drawCircle(bloom1, r1, c1, alpha = a) }
                        scale(scaleX = s2, scaleY = 1f, pivot = c2) { drawCircle(bloom2, r2, c2, alpha = a) }
                    }
                }
            },
    )
    val spec = look.spec.wordmark
    // The mark: graphite underneath, the white band sweeping across, then the whole mark lit.
    Box(
        Modifier
            .align(Alignment.Center)
            .graphicsLayer {
                val p = progress()
                alpha = span(p, 0f, 0.22f) * (1f - span(p, 0.76f, 1f))
                val s = 0.94f + 0.08f * Decel.transform(p)
                scaleX = s
                scaleY = s
            },
    ) {
        Wordmark(spec = spec, height = MarkH, ink = Graphite, mark = Graphite)
        Wordmark(
            spec = spec,
            height = MarkH,
            ink = Lit,
            mark = Lit,
            modifier = Modifier
                // Offscreen, so the mask below cuts this copy only and not the graphite beneath it.
                .graphicsLayer { compositingStrategy = CompositingStrategy.Offscreen }
                .drawWithCache {
                    // The desktop's mask: clear, white at the middle, clear, over 60 % of the mark's
                    // width, along a line at 100 degrees (CSS), so the band leans 10 degrees with its
                    // top ahead. Built once around x = 0 and moved; past its ends the gradient stays
                    // clear, so it cuts the lit copy to the band without a clip.
                    val half = size.width * 0.3f
                    val mid = size.height / 2f
                    val mask = Brush.linearGradient(
                        0f to Color.Transparent,
                        0.5f to Color.Black,
                        1f to Color.Transparent,
                        start = Offset(-half * LEAN_X, mid - half * LEAN_Y),
                        end = Offset(half * LEAN_X, mid + half * LEAN_Y),
                    )
                    onDrawWithContent {
                        // 140 to 700 ms of the 1000: the band's middle runs from half a mark before to half after.
                        val t = Sweep.transform(span(progress(), 0.14f, 0.70f))
                        if (t > 0f && t < 1f) {
                            val x = size.width * (-0.5f + 2f * t)
                            this@onDrawWithContent.drawContent()
                            translate(left = x) { drawRect(mask, topLeft = Offset(-x, 0f), size = size, blendMode = BlendMode.DstIn) }
                        }
                    }
                },
        )
        Wordmark(
            spec = spec,
            height = MarkH,
            ink = Lit,
            mark = Lit,
            modifier = Modifier.graphicsLayer { alpha = span(progress(), 0.58f, 0.74f) },
        )
    }
}
