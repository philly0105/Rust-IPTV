package com.philly.tsrustiptv.tv.ui.streaming.looks

import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.Matrix
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.unit.dp
import com.philly.tsrustiptv.tv.ui.streaming.look.EntranceArt
import com.philly.tsrustiptv.tv.ui.streaming.look.EntranceBeats

/*
 * The Disney+ entrance, "first star", after the desktop's DisneyPlusIdent (services/disney-plus,
 * dp-ident-*): a navy sky with a scatter of stars that wake one after another, a thin band of
 * light opening along the horizon, and the wordmark rising into place while a cyan glint crosses
 * its letters. 1000 ms; the host fades it over its last 200 ms.
 *
 * Two changes for the TV. The sky is there from the first frame, where the desktop fades it in:
 * on the TV the page is already drawn beneath, and a fade-in would flash it first. The mark rises
 * without the desktop's blur (no blur on a Fire TV), so it rises from a little smaller instead.
 * Nothing here comes from the service's animated logo: no arc, no castle.
 */

/** Star centres (share of the screen), diameters (dp) and wake times (ms), from the desktop's STARS. */
private val STAR_X = floatArrayOf(0.18f, 0.31f, 0.44f, 0.57f, 0.69f, 0.82f, 0.12f, 0.26f, 0.74f, 0.88f, 0.50f, 0.38f, 0.63f, 0.07f, 0.94f)
private val STAR_Y = floatArrayOf(0.28f, 0.16f, 0.34f, 0.20f, 0.30f, 0.22f, 0.62f, 0.72f, 0.70f, 0.60f, 0.78f, 0.64f, 0.58f, 0.40f, 0.42f)
private val STAR_D = floatArrayOf(4.5f, 3f, 3f, 6f, 3f, 4.5f, 3f, 4.5f, 3f, 4.5f, 3f, 3f, 3f, 3f, 3f)
private val STAR_MS = floatArrayOf(40f, 130f, 210f, 80f, 170f, 250f, 290f, 150f, 100f, 230f, 320f, 270f, 190f, 140f, 70f)

private const val LENGTH_MS = 1000f
private const val STAR_MS_LONG = 480f

private val StarEase = CubicBezierEasing(0.25f, 0.46f, 0.45f, 0.94f)
private val RiseEase = CubicBezierEasing(0.22f, 1f, 0.36f, 1f)
private val GlintEase = CubicBezierEasing(0.45f, 0f, 0.2f, 1f)

private val SkyTop = Color(0xFF0B1130)
private val SkyLight = Color(0xFF16245A)
private val StarLight = Color(0xFFBDF3FF)
private val Aurora = Color(0xFF02D6E8)

/** The wordmark's height on the stage, and the horizon line's width under it. */
private val MarkHeight = 84.dp
private val HorizonWidth = 460.dp

/** Where `t` stands between `from` and `to`, as 0 to 1. */
private fun span(t: Float, from: Float, to: Float): Float = ((t - from) / (to - from)).coerceIn(0f, 1f)

/**
 * Where the host times the page (EntranceBeats): the picture rests at 800 ms, the last star settled, the horizon open and the glint gone;
 * the host's fade shows the page from there.
 */
internal val DisneyPlusBeats = EntranceBeats(rest = 800f / 1000f, reveal = 800f / 1000f)

val DisneyPlusEntrance: EntranceArt = { progress, look ->
    val bg = Color(look.spec.palette.bg)
    val ink = Color(look.spec.palette.mark)
    val spec = look.spec.wordmark
    val markWidth = MarkHeight * (spec.viewBoxW / spec.viewBoxH)
    val markPath = remember(spec) {
        Path().apply { spec.paths.forEach { addPath(PathParser().parsePathString(it.d).toPath()) } }
    }
    // The glint leans as the desktop's does (skewX(-18deg)), in the wordmark's own units.
    val lean = remember { Matrix().apply { values[Matrix.SkewX] = -0.325f } }

    // The sky: navy lifting toward the top, with a soft light low in the middle.
    Box(
        Modifier.fillMaxSize().drawWithCache {
            val down = Brush.verticalGradient(0f to SkyTop, 0.8f to bg)
            val light = Brush.radialGradient(
                0f to SkyLight,
                0.7f to SkyLight.copy(alpha = 0f),
                center = Offset(size.width / 2f, size.height * 0.55f),
                radius = size.width * 0.7f,
            )
            onDrawBehind {
                drawRect(down)
                // The desktop's light is an ellipse 70 % wide and 50 % high: a circle pressed flat.
                scale(1f, (size.height * 0.5f) / (size.width * 0.7f), Offset(size.width / 2f, size.height * 0.55f)) {
                    drawRect(light, topLeft = Offset(0f, -size.height), size = Size(size.width, size.height * 3f))
                }
            }
        },
    )

    // The stars wake one by one: they flare to half again their size, then settle a little dimmer.
    Canvas(Modifier.fillMaxSize()) {
        val ms = progress() * LENGTH_MS
        for (i in STAR_X.indices) {
            val t = span(ms, STAR_MS[i], STAR_MS[i] + STAR_MS_LONG)
            if (t <= 0f) continue
            val alpha: Float
            val grow: Float
            if (t < 0.45f) {
                val f = StarEase.transform(t / 0.45f)
                alpha = f
                grow = 1.5f * f
            } else {
                val f = StarEase.transform((t - 0.45f) / 0.55f)
                alpha = 1f - 0.3f * f
                grow = 1.5f - 0.5f * f
            }
            val r = STAR_D[i].dp.toPx() / 2f * grow
            val c = Offset(size.width * STAR_X[i], size.height * STAR_Y[i])
            drawCircle(StarLight, radius = r + 3.dp.toPx(), center = c, alpha = 0.22f * alpha)
            drawCircle(StarLight, radius = r + 1.5.dp.toPx(), center = c, alpha = 0.35f * alpha)
            drawCircle(Color.White, radius = r, center = c, alpha = alpha)
        }
    }

    // The wordmark rises from a little lower and smaller, and a glint crosses it. The layer is
    // offscreen so the glint lands on the letters only.
    Canvas(
        Modifier
            .align(Alignment.Center)
            .offset(y = (-12).dp)
            .size(markWidth, MarkHeight)
            .graphicsLayer {
                val f = RiseEase.transform(span(progress() * LENGTH_MS, 100f, 560f))
                alpha = f
                translationY = (1f - f) * 12.dp.toPx()
                val s = 0.94f + 0.06f * f
                scaleX = s
                scaleY = s
                compositingStrategy = CompositingStrategy.Offscreen
            },
    ) {
        val unit = size.height / spec.viewBoxH
        scale(unit, unit, Offset.Zero) {
            drawPath(markPath, ink)
            val t = span(progress() * LENGTH_MS, 330f, 710f)
            if (t > 0f && t < 1f) {
                val x = -90f + 560f * GlintEase.transform(t)
                withTransform({ transform(lean) }) {
                    translate(x, 0f) {
                        drawRect(GLINT, topLeft = Offset(0f, -10f), size = Size(80f, 112f), blendMode = BlendMode.SrcAtop)
                    }
                }
            }
        }
    }

    // The horizon: a thin line of light opening from its middle under the mark, with a glow.
    Box(
        Modifier
            .align(Alignment.Center)
            .offset(y = MarkHeight / 2 + 8.dp)
            .size(HorizonWidth, 24.dp)
            .graphicsLayer {
                val t = span(progress() * LENGTH_MS, 190f, 670f)
                scaleX = RiseEase.transform(t)
                alpha = if (t < 0.6f) RiseEase.transform(t / 0.6f) else 1f - 0.15f * RiseEase.transform((t - 0.6f) / 0.4f)
            }
            .drawWithCache {
                val core = Brush.horizontalGradient(0f to Aurora.copy(alpha = 0f), 0.5f to StarLight, 1f to Aurora.copy(alpha = 0f))
                val haze = Brush.horizontalGradient(0f to Aurora.copy(alpha = 0f), 0.5f to Aurora, 1f to Aurora.copy(alpha = 0f))
                val mid = size.height / 2f
                onDrawBehind {
                    for (i in 0 until 3) {
                        val h = (6 + 8 * i).dp.toPx()
                        drawRect(haze, topLeft = Offset(0f, mid - h / 2f), size = Size(size.width, h), alpha = 0.22f - 0.06f * i)
                    }
                    val line = 2.dp.toPx()
                    drawRect(core, topLeft = Offset(0f, mid - line / 2f), size = Size(size.width, line))
                }
            },
    )
}

/** The glint across the letters: clear at its edges, a cyan sheen, white at its heart. */
private val GLINT = Brush.horizontalGradient(
    0f to Color(0x003CC8F0),
    0.3f to Color(0xE68FE0F8),
    0.5f to Color(0xF2FFFFFF),
    0.7f to Color(0xE68FE0F8),
    1f to Color(0x003CC8F0),
    startX = 0f,
    endX = 80f,
)
