// Paramount+'s entrance, after the desktop's ParamountIdent: on a night-navy screen a blue bloom
// opens from the centre (0 to 840 ms), a beam of light runs out to both edges under the name (90
// to 810 ms), and the wordmark rises into place (130 to 750 ms) before the host fades the layer.
// Every animated value is read inside a layer or draw lambda and the brushes are built once per
// size, so a frame recomposes nothing and allocates nothing.
package com.philly.tsrustiptv.tv.ui.streaming.looks

import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.unit.dp
import com.philly.tsrustiptv.tv.ui.streaming.Wordmark
import com.philly.tsrustiptv.tv.ui.streaming.look.EntranceArt
import com.philly.tsrustiptv.tv.ui.streaming.look.EntranceBeats

/** The desktop ident's one curve, a fast start and a long settle. */
private val Settle = CubicBezierEasing(0.2f, 0.8f, 0.2f, 1f)

private val Night = Color(0xFF04060E)
private val BeamPale = Color(0xFF8FB6FF)

private val MarkH = 56.dp

/** The timeline in parts of 960 ms. */
private const val BLOOM_TO = 840f / 960f
private const val BEAM_FROM = 90f / 960f
private const val BEAM_TO = 810f / 960f
private const val MARK_FROM = 130f / 960f
private const val MARK_TO = 750f / 960f

/** Where `p` sits between `a` and `b`, as 0 to 1. */
private fun span(p: Float, a: Float, b: Float): Float = ((p - a) / (b - a)).coerceIn(0f, 1f)

/**
 * Where the host times the page (EntranceBeats): the picture rests at 760 ms, the name risen over its beam; the host's fade shows the page
 * from there.
 */
internal val ParamountPlusBeats = EntranceBeats(rest = 760f / 960f, reveal = 760f / 960f)

val ParamountPlusEntrance: EntranceArt = { progress, look ->
    val blue = Color(look.spec.palette.brand)
    // The page's own white for the name and the lighter blue for the plus, as the page draws them.
    val ink = look.wordmarkInk
    val mark = look.wordmarkMark
    Box(
        Modifier
            .fillMaxSize()
            .drawBehind { drawRect(Night) },
    ) {
        // The bloom: a disc of blue light, 120 % of the long side across, opening from a point.
        Box(
            Modifier
                .fillMaxSize()
                .graphicsLayer {
                    val t = span(progress(), 0f, BLOOM_TO)
                    val s = 0.08f + 0.92f * Settle.transform(t)
                    scaleX = s
                    scaleY = s
                    // In over the first 35 %, then easing back to 55 % as the name takes over.
                    alpha = if (t < 0.35f) t / 0.35f else 1f - 0.45f * ((t - 0.35f) / 0.65f)
                }
                .drawWithCache {
                    val r = maxOf(size.width, size.height) * 0.6f
                    val c = Offset(size.width / 2f, size.height / 2f)
                    val light = Brush.radialGradient(
                        0f to blue.copy(alpha = 0.85f),
                        0.22f to Color(0xFF0046C8).copy(alpha = 0.45f),
                        0.45f to Color(0xFF00288C).copy(alpha = 0.15f),
                        0.65f to Night.copy(alpha = 0f),
                        center = c,
                        radius = r,
                    )
                    onDrawBehind { drawCircle(light, r, c) }
                },
        )
        // The beam under the name: a pale core with a soft blue glow around it, drawn as two
        // stacked strips because Fire OS draws no blur.
        Box(
            Modifier
                .align(Alignment.Center)
                // The desktop sets the beam 0.7 of the mark's size below the centre, just under the
                // letters. This strip is centred on its own middle, so the offset is that and no more.
                .offset(y = MarkH * 0.7f)
                .fillMaxWidth()
                .height(24.dp)
                .graphicsLayer {
                    val t = span(progress(), BEAM_FROM, BEAM_TO)
                    scaleX = Settle.transform(t)
                    alpha = if (t < 0.3f) t / 0.3f else 1f - 0.3f * ((t - 0.3f) / 0.7f)
                }
                .drawWithCache {
                    val cy = size.height / 2f
                    val glow = Brush.verticalGradient(
                        0f to blue.copy(alpha = 0f),
                        0.5f to blue.copy(alpha = 0.55f),
                        1f to blue.copy(alpha = 0f),
                    )
                    val core = Brush.horizontalGradient(
                        0f to blue.copy(alpha = 0f),
                        0.3f to BeamPale,
                        0.5f to Color.White,
                        0.7f to BeamPale,
                        1f to blue.copy(alpha = 0f),
                    )
                    val coreH = 2.dp.toPx()
                    onDrawBehind {
                        drawRect(glow)
                        drawRect(core, topLeft = Offset(0f, cy - coreH / 2f), size = size.copy(height = coreH))
                    }
                },
        )
        Wordmark(
            spec = look.spec.wordmark,
            height = MarkH,
            ink = ink,
            mark = mark,
            gradient = look.gradient,
            modifier = Modifier
                .align(Alignment.Center)
                .graphicsLayer {
                    val t = Settle.transform(span(progress(), MARK_FROM, MARK_TO))
                    alpha = t
                    translationY = size.height * 0.35f * (1f - t)
                    val s = 0.92f + 0.08f * t
                    scaleX = s
                    scaleY = s
                },
        )
    }
}
