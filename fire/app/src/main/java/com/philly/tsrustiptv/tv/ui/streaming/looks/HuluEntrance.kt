// Hulu's entrance, after the desktop's HuluIdent: the screen comes up in the brand's black-to-slate
// gradient, a green bar sweeps across and leaves the wordmark behind it (80 to 540 ms), a white
// rule draws under the mark (540 to 780 ms), the mark holds, and the card lifts away (880 to
// 1100 ms). Every animated value is read inside a draw or layer lambda and the brushes are built
// once per size, so a frame recomposes nothing and allocates nothing.
package com.philly.tsrustiptv.tv.ui.streaming.looks

import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.unit.dp
import com.philly.tsrustiptv.tv.ui.streaming.Wordmark
import com.philly.tsrustiptv.tv.ui.streaming.look.EntranceArt
import com.philly.tsrustiptv.tv.ui.streaming.look.EntranceBeats

/** The look's standard curve, and the deceleration the rule draws on (theme.css). */
private val Standard = CubicBezierEasing(0.4f, 0f, 0.2f, 1f)
private val Decel = CubicBezierEasing(0f, 0f, 0.2f, 1f)

private val Slate = Color(0xFF183949)
private val Black = Color(0xFF040405)
private val Rule = Color(0xFFFFFFFF)

private val MarkH = 96.dp

/** The timeline in parts of 1100 ms. */
private const val SWEEP_FROM = 80f / 1100f
private const val SWEEP_TO = 540f / 1100f
private const val RULE_TO = 780f / 1100f

/** Where `p` sits between `a` and `b`, as 0 to 1. */
private fun span(p: Float, a: Float, b: Float): Float = ((p - a) / (b - a)).coerceIn(0f, 1f)

/**
 * Where the host times the page (EntranceBeats): the picture rests at 880 ms, the end of the mark's hold over its rule; the card lifts away to
 * the page from there.
 */
internal val HuluBeats = EntranceBeats(rest = 0.8f, reveal = 0.8f)

val HuluEntrance: EntranceArt = { progress, look ->
    val spec = look.spec.wordmark
    val green = Color(look.spec.palette.brand)
    val markW = MarkH * (spec.viewBoxW / spec.viewBoxH)
    // The whole card, held, then up and away over the last fifth. The desktop fades it in over its
    // first tenth; here it covers the page from the first frame, because a slow first frame on a
    // Fire TV Stick would otherwise show the page and then hide it again.
    Box(
        Modifier
            .fillMaxSize()
            .graphicsLayer {
                val p = progress()
                val out = span(p, 0.8f, 1f)
                alpha = 1f - out
                translationY = -size.height * 0.02f * out
            }
            .drawWithCache {
                // radial-gradient(120% 100% at 100% 100%, slate, black 65%), drawn as a circle stretched sideways.
                val r = size.height
                val c = Offset(size.width, size.height)
                val field = Brush.radialGradient(0f to Slate, 0.65f to Black, center = c, radius = r)
                val stretch = size.width * 1.2f / r
                onDrawBehind {
                    drawRect(Black)
                    scale(scaleX = stretch, scaleY = 1f, pivot = c) { drawCircle(field, r, c) }
                }
            },
    ) {
        // The reveal: the mark shows only where the bar has passed.
        Box(
            Modifier
                .fillMaxSize()
                .drawWithContent {
                    val bar = size.width * 0.22f
                    val t = Standard.transform(span(progress(), SWEEP_FROM, SWEEP_TO))
                    val edge = -bar + t * (size.width + bar)
                    clipRect(right = edge) { this@drawWithContent.drawContent() }
                },
        ) {
            Column(Modifier.align(Alignment.Center)) {
                Wordmark(spec = spec, height = MarkH, ink = look.wordmarkInk, mark = look.wordmarkMark, gradient = look.gradient)
                Spacer(Modifier.height(MarkH * 0.24f))
                Box(
                    Modifier
                        .size(markW, MarkH * 0.06f)
                        .graphicsLayer {
                            scaleX = Decel.transform(span(progress(), SWEEP_TO, RULE_TO))
                            transformOrigin = TransformOrigin(0f, 0.5f)
                        }
                        .drawBehind { drawRoundRect(Rule, cornerRadius = CornerRadius(size.height / 2f)) },
                )
            }
        }
        // The bar itself, a fifth of the screen wide, running from just off the start edge past the end.
        Box(
            Modifier
                .fillMaxSize()
                .drawBehind {
                    val bar = size.width * 0.22f
                    val t = Standard.transform(span(progress(), SWEEP_FROM, SWEEP_TO))
                    if (t > 0f && t < 1f) {
                        drawRect(green, topLeft = Offset(-bar + t * (size.width + bar), 0f), size = Size(bar, size.height))
                    }
                },
        )
    }
}
