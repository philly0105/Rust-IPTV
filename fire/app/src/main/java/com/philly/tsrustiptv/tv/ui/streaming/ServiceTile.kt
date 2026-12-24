// One tile of the Streaming wall: the service's wordmark on its brand colour, and how many titles
// it holds. Tiles keep their brand colours at every look level (contract C section 6): the wall is
// where a service is recognised, before its page takes over the screen.
package com.philly.tsrustiptv.tv.ui.streaming

import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.tv.material3.Text
import com.philly.tsrustiptv.tv.R
import com.philly.tsrustiptv.tv.ui.LocalScreenActive
import com.philly.tsrustiptv.tv.ui.Tsr
import com.philly.tsrustiptv.tv.ui.streaming.look.LookSpec
import com.philly.tsrustiptv.tv.ui.widgets.TsrShape
import com.philly.tsrustiptv.tv.ui.widgets.focusLift
import com.philly.tsrustiptv.tv.ui.widgets.focusRing

/** A wall tile's size: 16:9, four to a line with 16 dp between them. */
internal val TILE_W: Dp = 204.dp
internal val TILE_H: Dp = 115.dp

/** Room kept clear around the wordmark: it never runs into the tile's edge or its count. */
private val MARK_SIDE: Dp = 20.dp

/**
 * The wordmark on the brand colour, the title count, a Loading mark while the index still fills it.
 * `loading` says a pass can still add to the tile. A tile that already holds titles keeps its
 * count and shows only the breathing dot beside it, since a relay pass can stay pending for a long
 * time over hundreds of titles; "Loading" is for a tile with none yet.
 * Select calls `onClick`; Menu, or holding Select, calls `onMenu`. Focus grows the tile with a
 * halo and rings it in whatever accent the caller's TsrScope sets.
 */
@Composable
fun ServiceTile(
    look: LookSpec,
    titles: Int,
    loading: Boolean,
    onClick: () -> Unit,
    onMenu: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val context = LocalContext.current
    var focused by remember { mutableStateOf(false) }
    val brand = Color(look.palette.brand)
    val ink = Color(look.palette.brandInk)
    // A tile nearly the page's colour (HBO Max's and Apple TV+'s white on Daylight) gets a hairline
    // edge, so it still reads as a tile and not as a word on the page.
    val page = Tsr.colors.bg
    val edge = if (contrast(brand, page) < 1.4f) Tsr.colors.edge else Color.Transparent
    Box(
        modifier
            .size(TILE_W, TILE_H)
            .focusLift(focused)
            .focusRing(onClick = onClick, onMenu = onMenu, onFocus = { focused = it })
            .clip(TsrShape)
            .background(brand)
            .border(1.dp, edge, TsrShape),
    ) {
        // A faint light from the top left gives the flat brand colour some depth. It stays under
        // 8 % white and fades out before the count, so the ink keeps its contrast.
        Box(
            Modifier
                .fillMaxSize()
                .background(Brush.linearGradient(listOf(Color.White.copy(alpha = 0.08f), Color.Transparent, Color.Transparent))),
        )
        // The mark sits a little above the middle, at 30 % of the tile's height, and shrinks to fit
        // a long one (Paramount+, Discovery+) inside the side margins. The room between them is the
        // tile's own width less both, so nothing is measured to learn it.
        Box(Modifier.fillMaxSize().padding(horizontal = MARK_SIDE).padding(bottom = 16.dp), contentAlignment = Alignment.Center) {
            val spec = look.wordmark
            val tall = TILE_H * 0.3f
            val fit = (TILE_W - MARK_SIDE * 2) * (spec.viewBoxH / spec.viewBoxW)
            Wordmark(spec, height = minOf(tall, fit), ink = ink, mark = ink)
        }
        val count = if (loading && titles == 0) stringResource(R.string.streaming_tile_loading) else StreamingText.titleCount(context, titles)
        Row(
            Modifier.align(Alignment.BottomStart).padding(start = 12.dp, end = 12.dp, bottom = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (loading) {
                Breath(ink)
                Spacer(Modifier.width(6.dp))
            }
            Text(count, style = Tsr.type.caption, color = ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

/** The WCAG contrast ratio of two colours. */
private fun contrast(a: Color, b: Color): Float {
    val la = a.luminance()
    val lb = b.luminance()
    return (maxOf(la, lb) + 0.05f) / (minOf(la, lb) + 0.05f)
}

/**
 * A small dot that breathes beside "Loading" or the count, so a tile still filling reads as busy
 * rather than stuck or finished. The text itself stays at full ink, so it keeps its contrast.
 *
 * It breathes only while the wall is the screen in front, and stands at full ink otherwise: the
 * shell keeps a covered screen composed, and under a service page, a title page or the player a
 * breathing dot still asked for a frame every vsync, for as long as a pass kept the tile filling.
 * The value is read in the layer, so a breath recomposes nothing.
 */
@Composable
private fun Breath(ink: Color) {
    val dot = Modifier.size(6.dp)
    if (!LocalScreenActive.current) {
        Box(dot.clip(CircleShape).background(ink))
        return
    }
    val transition = rememberInfiniteTransition(label = "tileLoading")
    val a = transition.animateFloat(1f, 0.25f, infiniteRepeatable(tween(900), RepeatMode.Reverse), label = "alpha")
    Box(dot.graphicsLayer { alpha = a.value }.clip(CircleShape).background(ink))
}
