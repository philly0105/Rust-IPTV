// Viaplay's entrance, after the desktop's ViaplayIdent: on the blue-violet floor a magenta glow
// blooms (0 to 960 ms), the white wordmark rises into it (0 to 480 ms), the i's dot pops in with a
// small overshoot (110 to 510 ms), the brand gradient sweeps through the letters from the start
// edge (200 to 760 ms), and a thin gradient rule draws out from its middle beneath them (260 to 760 ms, fading in its
// last 30 %). EntranceHost fades the whole overlay over the last 200 ms, as the desktop's layer
// fades from 760 ms. Brushes and the floor are built once per size; every animated value is read
// inside a layer or draw lambda, so a frame recomposes nothing and allocates nothing.
package com.philly.tsrustiptv.tv.ui.streaming.looks

import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.unit.dp
import com.philly.tsrustiptv.tv.ui.streaming.Wordmark
import com.philly.tsrustiptv.tv.ui.streaming.look.EntranceArt
import com.philly.tsrustiptv.tv.ui.streaming.look.EntranceBeats

/** The service's standard ease, and the desktop keyframes' rise, sweep and pop. */
private val Standard = CubicBezierEasing(0.4f, 0f, 0.2f, 1f)
private val Rise = CubicBezierEasing(0.2f, 0.8f, 0.2f, 1f)
private val Sweep = CubicBezierEasing(0.55f, 0f, 0.25f, 1f)
private val Pop = CubicBezierEasing(0.3f, 1.5f, 0.5f, 1f)

private const val MS = 960f
private val MarkH = 104.dp
private val MarkW = MarkH * (324.6f / 95.2f)
private val RuleH = 3.dp
private val RuleGap = 22.dp

/** The glow is a circle stretched 2.4 wide, as the desktop's ellipse. */
private val GlowD = 260.dp
private const val GLOW_ASPECT = 2.4f

/** The sweep's soft leading edge, as a share of its width (the desktop's EDGE). */
private const val EDGE = 0.22f

/** The wordmark split in two over the same viewBox: the letters, and the i's dot. */
private val Letters = ViaplayLook.wordmark.copy(circles = emptyList())
private val Dot = ViaplayLook.wordmark.copy(paths = emptyList())
private val DotPivot = TransformOrigin(68.5f / 324.6f, 8.8f / 95.2f)

/** Where the time `p * MS` sits between `a` and `b` ms, as 0 to 1. */
private fun span(p: Float, a: Float, b: Float): Float = ((p * MS - a) / (b - a)).coerceIn(0f, 1f)

/**
 * Where the host times the page (EntranceBeats): the picture rests at 760 ms, the sweep through the letters and the rule both drawn; the host's
 * fade shows the page from there.
 */
internal val ViaplayBeats = EntranceBeats(rest = 760f / 960f, reveal = 760f / 960f)

val ViaplayEntrance: EntranceArt = { progress, look ->
    val floor = Color(look.spec.palette.bg)
    val ink = look.wordmarkInk
    val start = Color(look.spec.palette.gradient.first())
    val end = Color(look.spec.palette.gradient.last())
    // The floor: a faint violet lift in the middle, deepening to the page colour.
    Box(
        Modifier
            .fillMaxSize()
            .drawWithCache {
                val lift = Brush.radialGradient(
                    0f to Color(0xFF2A2236),
                    1f to floor,
                    center = Offset(size.width / 2f, size.height * 0.52f),
                    radius = size.width * 0.42f,
                )
                onDrawBehind { drawRect(lift) }
            },
    )
    Box(
        Modifier
            .align(Alignment.Center)
            .size(GlowD)
            .graphicsLayer {
                val t = span(progress(), 0f, 960f)
                val s = 0.6f + 0.5f * Standard.transform(t)
                scaleX = s * GLOW_ASPECT
                scaleY = s
                alpha = if (t < 0.55f) t / 0.55f else 1f - 0.15f * ((t - 0.55f) / 0.45f)
            }
            .drawWithCache {
                val glow = Brush.radialGradient(
                    0f to Color(0x8CD80C50),
                    0.55f to Color(0x33CC0099),
                    1f to Color(0x00CC0099),
                    radius = size.minDimension / 2f,
                )
                onDrawBehind { drawCircle(glow) }
            },
    )
    Box(
        Modifier
            .align(Alignment.Center)
            .graphicsLayer {
                val t = Rise.transform(span(progress(), 0f, 480f))
                alpha = t
                translationY = (1f - t) * 12.dp.toPx()
                val s = 0.96f + 0.04f * t
                scaleX = s
                scaleY = s
            },
    ) {
        // The white letters, with the gradient swept over them inside their own layer: SrcAtop
        // paints the sweep only where the letters are.
        Wordmark(
            spec = Letters,
            height = MarkH,
            ink = ink,
            mark = ink,
            modifier = Modifier
                .graphicsLayer { compositingStrategy = CompositingStrategy.Offscreen }
                .drawWithCache {
                    val reach = size.width / (1f - EDGE)
                    val sweep = Brush.horizontalGradient(
                        0f to start,
                        (1f - EDGE - 0.04f) to end,
                        (1f - EDGE * 0.45f) to Color(0xE6FFD1DC),
                        1f to Color(0x00FFFFFF),
                        startX = 0f,
                        endX = reach,
                    )
                    val area = Size(reach, size.height + 8f)
                    onDrawWithContent {
                        drawContent()
                        val t = Sweep.transform(span(progress(), 200f, 760f))
                        if (t > 0f) {
                            translate(left = -reach * (1f - t), top = -4f) {
                                drawRect(sweep, size = area, blendMode = BlendMode.SrcAtop)
                            }
                        }
                    }
                },
        )
        Wordmark(
            spec = Dot,
            height = MarkH,
            ink = ink,
            mark = end,
            gradient = look.gradient,
            modifier = Modifier.graphicsLayer {
                val t = Pop.transform(span(progress(), 110f, 510f))
                transformOrigin = DotPivot
                scaleX = t
                scaleY = t
            },
        )
    }
    Box(
        Modifier
            .align(Alignment.Center)
            .offset(y = MarkH / 2 + RuleGap)
            .width(MarkW)
            .height(RuleH)
            .graphicsLayer {
                val t = span(progress(), 260f, 760f)
                scaleX = Standard.transform((t / 0.7f).coerceAtMost(1f))
                alpha = if (t < 0.7f) 1f else 1f - (t - 0.7f) / 0.3f
            }
            .drawWithCache {
                val rule = Brush.horizontalGradient(listOf(start, end))
                onDrawBehind {
                    drawRoundRect(rule, cornerRadius = CornerRadius(size.height / 2f))
                }
            },
    )
}
