package com.philly.tsrustiptv.tv.ui.streaming.looks

import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.unit.dp
import com.philly.tsrustiptv.tv.ui.streaming.look.EntranceArt
import com.philly.tsrustiptv.tv.ui.streaming.look.EntranceBeats

/*
 * The Apple TV+ entrance, after the desktop's AppleIdent (services/apple-tv-plus, atv-ident-*):
 * a dark room before the lights come up. A soft white bloom opens behind the centre, the wordmark
 * settles from a slight overscale, a band of light glances across it the way a focused tile
 * catches a highlight, and the room lifts away to the page. 1100 ms; the host also fades the
 * overlay over its last 200 ms.
 *
 * The desktop brings the mark out of a blur; a Fire TV draws no blur, so the mark settles from
 * 1.1 and a touch lower instead, which carries the same "coming into focus" on a slow box.
 */

private const val LENGTH_MS = 1100f

/** The room's lift at the end (atv-ident-room), the bloom (atv-ident-bloom), the mark, the glint. */
private val RoomEase = CubicBezierEasing(0.4f, 0f, 0.2f, 1f)
private val BloomEase = CubicBezierEasing(0.25f, 0.1f, 0.25f, 1f)
private val MarkEase = CubicBezierEasing(0.16f, 1f, 0.3f, 1f)
private val GlintEase = CubicBezierEasing(0.45f, 0f, 0.25f, 1f)

/** The wordmark's height on the stage (about 335 dp wide), and the bloom's diameter. */
private val MarkHeight = 64.dp
private val BloomSize = 486.dp

/** The desktop's glancing band: 110 degrees in CSS, a direction of (sin 110, -cos 110). */
private const val GLINT_DX = 0.940f
private const val GLINT_DY = 0.342f

/** The mark rests at 74 % strength outside the band, as the desktop's mask leaves it. */
private const val REST = 0.74f

/** Where `t` stands between `from` and `to`, as 0 to 1. */
private fun span(t: Float, from: Float, to: Float): Float = ((t - from) / (to - from)).coerceIn(0f, 1f)

/**
 * Where the host times the page (EntranceBeats): the picture rests at 814 ms, the mark settled and the glint off its letters; the room lifts
 * away to the page from there.
 */
internal val AppleTvPlusBeats = EntranceBeats(rest = 0.74f, reveal = 0.74f)

val AppleTvPlusEntrance: EntranceArt = { progress, look ->
    val ink = Color(look.spec.palette.mark)
    val spec = look.spec.wordmark
    val markWidth = MarkHeight * (spec.viewBoxW / spec.viewBoxH)
    val markPath = remember(spec) {
        Path().apply { spec.paths.forEach { addPath(PathParser().parsePathString(it.d).toPath()) } }
    }

    // The room: black, fading and growing a little at the end as the page comes up through it.
    Box(
        Modifier
            .fillMaxSize()
            .graphicsLayer {
                val out = RoomEase.transform(span(progress(), 0.74f, 1f))
                alpha = 1f - out
                val s = 1f + 0.03f * out
                scaleX = s
                scaleY = s
            },
    ) {
        Box(Modifier.fillMaxSize().background(Color.Black))

        Box(
            Modifier
                .align(Alignment.Center)
                .size(BloomSize)
                .graphicsLayer {
                    val t = span(progress() * LENGTH_MS, 0f, 900f)
                    alpha = if (t < 0.55f) BloomEase.transform(t / 0.55f) else 1f - 0.4f * BloomEase.transform((t - 0.55f) / 0.45f)
                    val s = 0.55f + 0.6f * BloomEase.transform(t)
                    scaleX = s
                    scaleY = s
                }
                .drawWithCache {
                    val bloom = Brush.radialGradient(
                        0f to Color.White.copy(alpha = 0.14f),
                        0.55f to Color.White.copy(alpha = 0.045f),
                        1f to Color.White.copy(alpha = 0f),
                        radius = size.minDimension / 2f,
                    )
                    onDrawBehind { drawCircle(bloom) }
                },
        )

        // The mark, in an offscreen layer so the light band can set the strength of its letters only.
        Spacer(
            Modifier
                .align(Alignment.Center)
                .size(markWidth, MarkHeight)
                .graphicsLayer {
                    val f = MarkEase.transform(span(progress() * LENGTH_MS, 60f, 760f))
                    alpha = f
                    translationY = (1f - f) * 0.12f * MarkHeight.toPx()
                    val s = 1.1f - 0.1f * f
                    scaleX = s
                    scaleY = s
                    compositingStrategy = CompositingStrategy.Offscreen
                }
                .drawWithCache {
                    // The band, centred on x = 0: the desktop's mask is 3.2 times the mark wide, and its
                    // bright stretch is the middle fifth of that, measured along the 110 degree line.
                    val half = 0.1f * (3.2f * size.width * GLINT_DX + size.height * GLINT_DY)
                    val mid = size.height / 2f
                    val band = Brush.linearGradient(
                        0f to Color.Black.copy(alpha = REST),
                        0.5f to Color.Black,
                        1f to Color.Black.copy(alpha = REST),
                        start = Offset(-half * GLINT_DX, mid - half * GLINT_DY),
                        end = Offset(half * GLINT_DX, mid + half * GLINT_DY),
                    )
                    val unit = size.height / spec.viewBoxH
                    onDrawBehind {
                        scale(unit, unit, Offset.Zero) { drawPath(markPath, ink) }
                        // The band crosses from 0.6 mark-widths before the start to 1.6 after it.
                        val g = GlintEase.transform(span(progress() * LENGTH_MS, 420f, 940f))
                        val x = size.width * (-0.6f + 2.2f * g)
                        translate(x, 0f) {
                            drawRect(band, topLeft = Offset(-x, 0f), size = size, blendMode = BlendMode.DstIn)
                        }
                    }
                },
        )
    }
}
