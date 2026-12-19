// Discovery+'s entrance, after the desktop's DiscoveryPlusIdent: on the graphite page a blue to
// violet glow swells from the centre (0 to 860 ms), the white wordmark rises into it (100 to
// 640 ms), and its blue plus turns a quarter into place with a small overshoot (260 to 710 ms).
// EntranceHost fades the whole overlay over the last 200 ms. The glow is a radial gradient built
// once per size, and every animated value is read inside a layer lambda, so a frame recomposes
// nothing and allocates nothing.
package com.philly.tsrustiptv.tv.ui.streaming.looks

import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.unit.dp
import com.philly.tsrustiptv.tv.ui.streaming.Wordmark
import com.philly.tsrustiptv.tv.ui.streaming.look.EntranceArt
import com.philly.tsrustiptv.tv.ui.streaming.look.EntranceBeats

/** The desktop keyframes' curves: the glow's swell, the mark's rise and the plus's overshoot. */
private val Swell = CubicBezierEasing(0.2f, 0.7f, 0.2f, 1f)
private val Rise = CubicBezierEasing(0.2f, 0.8f, 0.2f, 1f)
private val Turn = CubicBezierEasing(0.34f, 1.56f, 0.64f, 1f)

private const val MS = 950f
private val MarkH = 72.dp

/** The glow is a circle stretched 1.6 wide, as the desktop's ellipse. */
private val GlowD = 480.dp
private const val GLOW_ASPECT = 1.6f

/** The wordmark split in two over the same viewBox, so the plus can turn on its own. */
private val Letters = DiscoveryPlusLook.wordmark.copy(paths = DiscoveryPlusLook.wordmark.paths.take(1))
private val Plus = DiscoveryPlusLook.wordmark.copy(paths = DiscoveryPlusLook.wordmark.paths.drop(1))

/** The plus's centre in the viewBox (the desktop draws it around 514, 38). */
private val PlusPivot = TransformOrigin(514f / 538f, 38f / 98.9f)

/** Where the time `p * MS` sits between `a` and `b` ms, as 0 to 1. */
private fun span(p: Float, a: Float, b: Float): Float = ((p * MS - a) / (b - a)).coerceIn(0f, 1f)

/**
 * Where the host times the page (EntranceBeats): the picture rests at 750 ms, the mark risen and its plus turned into place; the host's fade
 * shows the page from there.
 */
internal val DiscoveryPlusBeats = EntranceBeats(rest = 750f / 950f, reveal = 750f / 950f)

val DiscoveryPlusEntrance: EntranceArt = { progress, look ->
    val page = Color(look.spec.palette.bg)
    Box(Modifier.fillMaxSize().drawBehind { drawRect(page) })
    Box(
        Modifier
            .align(Alignment.Center)
            .size(GlowD)
            .graphicsLayer {
                val p = progress()
                val s = 0.25f + 0.9f * Swell.transform(span(p, 0f, 860f))
                scaleX = s * GLOW_ASPECT
                scaleY = s
                // Up to full by 45 % of its run, then settling to three quarters.
                val t = span(p, 0f, 860f)
                alpha = if (t < 0.45f) t / 0.45f else 1f - 0.25f * ((t - 0.45f) / 0.55f)
            }
            .drawWithCache {
                val glow = Brush.radialGradient(
                    0f to Color(0xD92789FF),
                    0.38f to Color(0x8C1968C7),
                    0.62f to Color(0x4D5B3DF0),
                    1f to Color(0x005B3DF0),
                    radius = size.minDimension / 2f,
                )
                onDrawBehind { drawCircle(glow) }
            },
    )
    Box(
        Modifier
            .align(Alignment.Center)
            .graphicsLayer {
                val t = Rise.transform(span(progress(), 100f, 640f))
                alpha = t
                // From a third of the mark's height below, at 94 %.
                translationY = (1f - t) * MarkH.toPx() * 0.35f
                val s = 0.94f + 0.06f * t
                scaleX = s
                scaleY = s
            },
    ) {
        Wordmark(spec = Letters, height = MarkH, ink = look.wordmarkInk, mark = look.wordmarkInk)
        Wordmark(
            spec = Plus,
            height = MarkH,
            ink = look.wordmarkMark,
            mark = look.wordmarkMark,
            modifier = Modifier.graphicsLayer {
                val t = Turn.transform(span(progress(), 260f, 710f))
                transformOrigin = PlusPivot
                rotationZ = -90f * (1f - t)
                val s = 0.3f + 0.7f * t
                scaleX = s
                scaleY = s
            },
        )
    }
}
