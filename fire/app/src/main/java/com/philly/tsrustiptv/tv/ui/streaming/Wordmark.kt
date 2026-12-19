package com.philly.tsrustiptv.tv.ui.streaming

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.unit.Dp
import com.philly.tsrustiptv.tv.ui.streaming.look.MarkTone
import com.philly.tsrustiptv.tv.ui.streaming.look.WordmarkSpec

/**
 * A service's wordmark drawn from its outlines: `height` tall, as wide as the viewBox allows.
 * Each part takes its tone: `mark` for MARK, `ink` for INK, the `gradient` stops for GRADIENT
 * (bottom-left to top-right over the part, as the desktop draws Viaplay's dot), or `mark` when
 * there are fewer than two stops. On a wall tile pass the brand ink for both colours and no
 * gradient. The outlines are parsed once per spec.
 */
@Composable
fun Wordmark(
    spec: WordmarkSpec,
    height: Dp,
    ink: Color,
    mark: Color,
    modifier: Modifier = Modifier,
    gradient: List<Color> = emptyList(),
) {
    val paths = remember(spec) { spec.paths.map { PathParser().parsePathString(it.d).toPath() } }
    val width = height * (spec.viewBoxW / spec.viewBoxH)
    Canvas(modifier.size(width, height)) {
        val s = size.height / spec.viewBoxH
        scale(s, s, pivot = Offset.Zero) {
            spec.paths.forEachIndexed { i, part ->
                val path: Path = paths[i]
                drawPath(path, brush(part.tone, ink, mark, gradient) { path.getBounds() })
            }
            spec.circles.forEach { c ->
                val bounds = Rect(c.cx - c.r, c.cy - c.r, c.cx + c.r, c.cy + c.r)
                drawCircle(brush(c.tone, ink, mark, gradient) { bounds }, radius = c.r, center = Offset(c.cx, c.cy))
            }
        }
    }
}

private inline fun brush(tone: MarkTone, ink: Color, mark: Color, gradient: List<Color>, bounds: () -> Rect): Brush =
    when (tone) {
        MarkTone.INK -> SolidColor(ink)
        MarkTone.MARK -> SolidColor(mark)
        MarkTone.GRADIENT ->
            if (gradient.size < 2) {
                SolidColor(mark)
            } else {
                val b = bounds()
                Brush.linearGradient(gradient, start = b.bottomLeft, end = b.topRight)
            }
    }
