package com.philly.tsrustiptv.tv.ui.streaming.looks

import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.size
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.unit.dp
import com.philly.tsrustiptv.tv.ui.streaming.Wordmark
import com.philly.tsrustiptv.tv.ui.streaming.look.EntranceArt
import com.philly.tsrustiptv.tv.ui.streaming.look.EntranceBeats

/*
 * The Netflix entrance, after the desktop's NetflixIdent (services/netflix/theme.css, nf-ident-*):
 * on black, a red thread drops through the centre, widens into a band the size of the wordmark,
 * holds, then pulls away toward the end and leaves the red wordmark behind, which pushes in
 * slowly while a red light swells behind it. 1100 ms; the host fades it over its last 200 ms.
 * Drawn from the look's own wordmark and brand red, not the service's animated logo.
 *
 * Every moving value is read from progress() inside a layer or draw lambda, and the only brush is
 * built once per size, so a frame allocates nothing.
 */

/** The wordmark on the stage: 116 dp tall, about 380 dp wide, as large as the desktop draws it. */
private val MarkHeight = 116.dp

/** The light behind the mark: 80 % of the 960 dp screen wide, squashed to 40 % of its 540 dp height. */
private val GlowWidth = 768.dp
private const val GLOW_SQUASH = 216f / 768f

/** The band's curve between its keyframes (nf-ident-band). */
private val BandEase = CubicBezierEasing(0.65f, 0f, 0.35f, 1f)

/** The stage's slow push toward the viewer (nf-ident-push). */
private val PushEase = CubicBezierEasing(0.4f, 0f, 0.2f, 1f)

/** The light behind the mark (nf-ident-glow, ease-out). */
private val GlowEase = CubicBezierEasing(0f, 0f, 0.58f, 1f)

/** Where `p` stands between `from` and `to`, as 0 to 1. */
private fun span(p: Float, from: Float, to: Float): Float = ((p - from) / (to - from)).coerceIn(0f, 1f)

/** Half a thread's width, as a share of the band: the desktop's 49.4 % inset from each side. */
private const val THREAD = 0.494f

/**
 * Where the host times the page (EntranceBeats): the picture rests at 900 ms, the band gone and the wordmark standing in its light, where its
 * push is slowest; the host's fade shows the page from there.
 */
internal val NetflixBeats = EntranceBeats(rest = 900f / 1100f, reveal = 900f / 1100f)

val NetflixEntrance: EntranceArt = { progress, look ->
    val red = Color(look.spec.palette.brand)
    val spec = look.spec.wordmark
    val markWidth = MarkHeight * (spec.viewBoxW / spec.viewBoxH)

    Box(Modifier.fillMaxSize().background(Color.Black))

    // The light: an ellipse of brand red, 80 % of the screen wide and 40 % high (768 x 216 dp),
    // built as a circle squashed in its layer so the gradient stays a single cached brush. The
    // circle is taller than the screen, so it takes its size whatever the parent allows: with
    // `size` it was cut to the screen's 540 dp and the light came out 70 % of the desktop's.
    Box(
        Modifier
            .align(Alignment.Center)
            .requiredSize(GlowWidth)
            .graphicsLayer {
                val p = progress()
                alpha = when {
                    p < 0.5f -> 0f
                    p < 0.72f -> GlowEase.transform(span(p, 0.5f, 0.72f))
                    else -> 1f - 0.4f * GlowEase.transform(span(p, 0.72f, 1f))
                }
                scaleY = GLOW_SQUASH
            }
            .drawWithCache {
                val glow = Brush.radialGradient(
                    0f to red.copy(alpha = 0.34f),
                    1f to red.copy(alpha = 0f),
                    radius = size.minDimension / 2f,
                )
                onDrawBehind { drawRect(glow) }
            },
    )

    Box(
        Modifier
            .align(Alignment.Center)
            .size(markWidth, MarkHeight)
            .graphicsLayer {
                val p = progress()
                val push = if (p < 0.45f) 1f else 1f + 0.12f * PushEase.transform(span(p, 0.45f, 1f))
                scaleX = push
                scaleY = push
            },
    ) {
        // The mark waits under the band and is there, whole, the moment the band starts to leave.
        Wordmark(
            spec = spec,
            height = MarkHeight,
            ink = look.wordmarkInk,
            mark = look.wordmarkMark,
            gradient = look.gradient,
            modifier = Modifier.graphicsLayer { alpha = if (progress() < 0.41f) 0f else 1f },
        )
        Box(
            Modifier
                .matchParentSize()
                .drawBehind {
                    val p = progress()
                    if (p >= 0.7f) return@drawBehind
                    // The band reaches a little past the mark: 3 % at each side, 10 % above and below.
                    val bandLeft = -0.03f * size.width
                    val bandTop = -0.1f * size.height
                    val bandW = size.width * 1.06f
                    val bandH = size.height * 1.2f
                    // Insets of the band's own box, as the desktop's clip-path gives them.
                    var top = 0f
                    var left = THREAD
                    var right = THREAD
                    when {
                        p < 0.18f -> top = 0.5f * (1f - BandEase.transform(span(p, 0f, 0.18f)))
                        p < 0.4f -> {
                            val open = 1f - BandEase.transform(span(p, 0.18f, 0.4f))
                            left = THREAD * open
                            right = THREAD * open
                        }
                        p < 0.48f -> {
                            left = 0f
                            right = 0f
                        }
                        else -> {
                            left = BandEase.transform(span(p, 0.48f, 0.7f))
                            right = 0f
                        }
                    }
                    val w = bandW * (1f - left - right)
                    val h = bandH * (1f - 2f * top)
                    if (w > 0f && h > 0f) {
                        drawRect(
                            red,
                            topLeft = Offset(bandLeft + bandW * left, bandTop + bandH * top),
                            size = Size(w, h),
                        )
                    }
                },
        )
    }
}
