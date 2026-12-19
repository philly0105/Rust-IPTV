// Prime Video's entrance, after the desktop's PrimeVideoIdent: the page dims to the look's
// midnight, a blue glow rises from below, the white lowercase wordmark settles in, a single blue
// rule draws out beneath it from the start edge, and the whole card lifts away. 1100 ms.
// Every animated value is read inside a draw or layer lambda, and the brushes are built once per
// size, so a frame recomposes nothing and allocates nothing. The glow is a gradient, not a blur.
package com.philly.tsrustiptv.tv.ui.streaming.looks

import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.unit.dp
import com.philly.tsrustiptv.tv.ui.streaming.Wordmark
import com.philly.tsrustiptv.tv.ui.streaming.look.EntranceArt
import com.philly.tsrustiptv.tv.ui.streaming.look.EntranceBeats

/** The look's settling curve and its in-out twin (theme.css `--svc-ease`, `--svc-ease-in-out`). */
private val Settle = CubicBezierEasing(0.2f, 0.45f, 0f, 1f)
private val Draw = CubicBezierEasing(0.45f, 0f, 0.1f, 1f)

private val Blue = Color(0xFF1A98FF)
private val BlueLight = Color(0xFF79C0FF)

private val MarkH = 60.dp
private val RuleH = 5.dp

/** Where `p` sits between `a` and `b`, as 0 to 1. */
private fun span(p: Float, a: Float, b: Float): Float = ((p - a) / (b - a)).coerceIn(0f, 1f)

/**
 * Where the host times the page (EntranceBeats): the picture rests at 836 ms, the mark settled over its drawn rule; the field lifts away to
 * the page from there.
 */
internal val PrimeVideoBeats = EntranceBeats(rest = 0.76f, reveal = 0.76f)

val PrimeVideoEntrance: EntranceArt = { progress, look ->
    val bg = Color(look.spec.palette.bg)
    // The midnight field and the glow under it, away over the last quarter. The desktop fades the
    // field in over its first tenth; here it covers the page from the first frame, because a slow
    // first frame on a Fire TV Stick would otherwise show the page and then hide it again.
    Box(
        Modifier
            .fillMaxSize()
            .drawWithCache {
                val r = size.height * 0.5f
                val glow = Brush.radialGradient(
                    0f to Blue.copy(alpha = 0.5f),
                    0.55f to Blue.copy(alpha = 0.12f),
                    1f to Blue.copy(alpha = 0f),
                    center = Offset(size.width / 2f, size.height * 1.05f),
                    radius = r,
                )
                // The desktop's glow is an ellipse 1.4 screens wide and one screen tall.
                val stretch = size.width * 0.7f / r
                onDrawBehind {
                    val p = progress()
                    val field = 1f - span(p, 0.76f, 1f)
                    drawRect(bg, alpha = field)
                    val rise = Settle.transform(span(p, 0f, 0.5f))
                    val glowA = if (p < 0.5f) rise else 1f - 0.4f * span(p, 0.5f, 1f)
                    val dy = size.height * (0.18f * (1f - rise) - 0.06f * span(p, 0.5f, 1f))
                    translate(top = dy) {
                        scale(scaleX = stretch, scaleY = 1f, pivot = Offset(size.width / 2f, size.height * 1.05f)) {
                            drawCircle(glow, radius = r, center = Offset(size.width / 2f, size.height * 1.05f), alpha = glowA * field)
                        }
                    }
                }
            },
    )
    val spec = look.spec.wordmark
    val markW = MarkH * (spec.viewBoxW / spec.viewBoxH)
    Column(
        Modifier.align(Alignment.Center),
        verticalArrangement = Arrangement.spacedBy(16.dp),
        horizontalAlignment = Alignment.Start,
    ) {
        Wordmark(
            spec = spec,
            height = MarkH,
            ink = look.wordmarkInk,
            mark = look.wordmarkMark,
            gradient = look.gradient,
            modifier = Modifier.graphicsLayer {
                val p = progress()
                val inT = Settle.transform(span(p, 0.12f, 0.45f))
                val out = Settle.transform(span(p, 0.8f, 1f))
                alpha = inT * (1f - out)
                translationY = MarkH.toPx() * (0.35f * (1f - inT) - 0.2f * out)
                val s = 0.94f + 0.06f * inT + 0.02f * out
                scaleX = s
                scaleY = s
            },
        )
        // The rule draws out from the start edge under the whole mark, with a soft light around it.
        Box(
            Modifier
                .size(markW, RuleH)
                .graphicsLayer {
                    val p = progress()
                    scaleX = Draw.transform(span(p, 0.28f, 0.64f))
                    alpha = 1f - span(p, 0.82f, 1f)
                    transformOrigin = TransformOrigin(0f, 0.5f)
                }
                .drawWithCache {
                    val line = Brush.horizontalGradient(0f to Blue, 0.6f to BlueLight, 1f to Blue)
                    val round = CornerRadius(size.height / 2f)
                    onDrawBehind {
                        // Stacked translucent outlines stand in for the desktop's shadow glow.
                        for (i in 3 downTo 1) {
                            val g = i * 3.dp.toPx()
                            drawRoundRect(
                                Blue,
                                topLeft = Offset(-g, -g),
                                size = Size(size.width + 2 * g, size.height + 2 * g),
                                cornerRadius = CornerRadius(size.height / 2f + g),
                                alpha = 0.12f,
                            )
                        }
                        drawRoundRect(line, cornerRadius = round)
                    }
                },
        )
    }
}
