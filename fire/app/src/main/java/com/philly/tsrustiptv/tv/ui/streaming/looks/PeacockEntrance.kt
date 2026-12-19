// Peacock's entrance, after the desktop's PeacockIdent: on black, six thin bands in the brand's
// colours sweep across one after another (0 to 605 ms), fold together into one spectrum rule (470
// to 820 ms), and the lowercase word rises off that rule (520 to 900 ms), ending as the page's
// wordmark: the word over its spectrum rule. Every animated value is read inside a layer or draw
// lambda and the brushes are built once per size, so a frame recomposes nothing and allocates
// nothing.
package com.philly.tsrustiptv.tv.ui.streaming.looks

import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.unit.dp
import com.philly.tsrustiptv.tv.ui.streaming.Wordmark
import com.philly.tsrustiptv.tv.ui.streaming.look.EntranceArt
import com.philly.tsrustiptv.tv.ui.streaming.look.EntranceBeats
import com.philly.tsrustiptv.tv.ui.streaming.look.MarkTone

/** The look's toolkit curve, the bands' sweep and the word's slight overshoot (theme.css). */
private val Standard = CubicBezierEasing(0.4f, 0f, 0.2f, 1f)
private val Sweep = CubicBezierEasing(0.7f, 0f, 0.2f, 1f)
private val Rise = CubicBezierEasing(0.2f, 0.9f, 0.3f, 1.15f)

/** Yellow, orange, red, violet, blue, green, as in PeacockLook's gradient. */
private val Bands = listOf(
    Color(0xFFFCCC12), Color(0xFFFF6A08), Color(0xFFF5003A),
    Color(0xFF8A5CF0), Color(0xFF00A1DF), Color(0xFF00AB49),
)

/** The word's own height inside the wordmark's viewBox (PeacockLook puts the rule below it). */
private const val WORD_UNITS = 93.6f
private const val RULE_TOP_UNITS = 101f
private const val RULE_UNITS = 6f

private val WordH = 88.dp

/** The bands sweep over a stage this much wider than the word, then gather to its width. */
private const val STAGE = 1.6f

private val BandStride = 5.dp
private val BandH = 3.dp

private const val MS = 1060f

/** Where `p` sits between `a` and `b`, as 0 to 1. */
private fun span(p: Float, a: Float, b: Float): Float = ((p - a) / (b - a)).coerceIn(0f, 1f)

/**
 * Where the host times the page (EntranceBeats): the picture rests at 860 ms, the rule gathered and the word risen onto it; the host's fade
 * shows the page from there.
 */
internal val PeacockBeats = EntranceBeats(rest = 860f / 1060f, reveal = 860f / 1060f)

val PeacockEntrance: EntranceArt = { progress, look ->
    val spec = look.spec.wordmark
    // The word alone; the rule under it is drawn here, where it gathers out of the bands.
    val word = remember(spec) {
        spec.copy(viewBoxH = WORD_UNITS, paths = spec.paths.filter { it.tone != MarkTone.GRADIENT })
    }
    val unit = WordH / WORD_UNITS
    val wordW = unit * spec.viewBoxW
    val ruleTop = unit * RULE_TOP_UNITS
    val ruleH = unit * RULE_UNITS
    val stageW = wordW * STAGE
    Box(
        Modifier
            .fillMaxSize()
            .drawBehind { drawRect(Color.Black) },
    ) {
        Box(
            Modifier
                .align(Alignment.Center)
                .size(stageW, ruleTop + ruleH + BandStride * 6)
                .drawWithCache {
                    val stride = BandStride.toPx()
                    val bandH = BandH.toPx()
                    val corner = CornerRadius(bandH / 2f)
                    val ruleY = ruleTop.toPx()
                    val ruleHpx = ruleH.toPx()
                    val wordWpx = wordW.toPx()
                    val ruleLeft = (size.width - wordWpx) / 2f
                    val spectrum = Brush.horizontalGradient(Bands, startX = ruleLeft, endX = ruleLeft + wordWpx)
                    val ruleSize = Size(wordWpx, ruleHpx)
                    val ruleCorner = CornerRadius(ruleHpx / 2f)
                    // The bands start where the rule will lie, a little above it, and fold onto it.
                    val bandsTop = ruleY - stride
                    val center = Offset(size.width / 2f, ruleY + ruleHpx / 2f)
                    onDrawBehind {
                        val p = progress()
                        val fold = Standard.transform(span(p, 470f / MS, 730f / MS))
                        for (i in Bands.indices) {
                            val t = Sweep.transform(span(p, i * 45f / MS, (i * 45f + 380f) / MS))
                            if (t <= 0f || fold >= 1f) continue
                            val y = bandsTop + i * stride
                            drawRoundRect(
                                Bands[i],
                                topLeft = Offset(0f, y + (ruleY - y) * fold),
                                size = Size(size.width * t, bandH),
                                cornerRadius = corner,
                                alpha = 1f - fold,
                            )
                        }
                        val gather = Standard.transform(span(p, 480f / MS, 820f / MS))
                        if (gather > 0f) {
                            val sx = STAGE + (1f - STAGE) * gather
                            scale(sx, 1f, pivot = center) {
                                drawRoundRect(
                                    spectrum,
                                    topLeft = Offset(ruleLeft, ruleY),
                                    size = ruleSize,
                                    cornerRadius = ruleCorner,
                                    alpha = gather,
                                )
                            }
                        }
                    }
                },
        ) {
            // The word rises out of a window that ends at its own foot.
            Box(
                Modifier
                    .align(Alignment.TopCenter)
                    .size(wordW, WordH)
                    .clipToBounds(),
            ) {
                Wordmark(
                    spec = word,
                    height = WordH,
                    ink = look.wordmarkInk,
                    mark = look.wordmarkMark,
                    modifier = Modifier.graphicsLayer {
                        val t = Rise.transform(span(progress(), 520f / MS, 900f / MS))
                        alpha = t.coerceIn(0f, 1f)
                        translationY = size.height * 1.05f * (1f - t)
                    },
                )
            }
        }
    }
}
