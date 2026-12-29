// The pieces of the VOD screens (the Roku channel's VodPosterItem, VodCategoryItem and
// VodEpisodeItem): poster art, the wall's poster cell, an episode card, the facts of a detail page,
// the backdrop of one in a service's look, and the skeleton shown while details load.
package com.philly.tsrustiptv.tv.ui.vod

import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.basicMarquee
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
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
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.GraphicsLayerScope
import androidx.compose.ui.graphics.drawscope.ContentDrawScope
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.Measurable
import androidx.compose.ui.layout.MeasureResult
import androidx.compose.ui.layout.MeasureScope
import androidx.compose.ui.node.DrawModifierNode
import androidx.compose.ui.node.LayoutModifierNode
import androidx.compose.ui.node.ModifierNodeElement
import androidx.compose.ui.node.invalidateDraw
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.tv.material3.Icon
import androidx.tv.material3.Text
import coil3.compose.AsyncImage
import coil3.request.ImageRequest
import com.philly.tsrustiptv.core.initials
import com.philly.tsrustiptv.tv.R
import com.philly.tsrustiptv.tv.ui.Tsr
import com.philly.tsrustiptv.tv.ui.TsrColors
import com.philly.tsrustiptv.tv.ui.TsrLook
import com.philly.tsrustiptv.tv.ui.widgets.CardProgress
import com.philly.tsrustiptv.tv.ui.widgets.CellPicture
import com.philly.tsrustiptv.tv.ui.widgets.FocusLevel
import com.philly.tsrustiptv.tv.ui.widgets.WatchedMark
import com.philly.tsrustiptv.tv.ui.widgets.drawFocusRing
import com.philly.tsrustiptv.tv.ui.widgets.focusRing

/** An episode card's still (16:9) and the card's height with its two lines of text. */
val VodEpisodeW = 184.dp
val VodEpisodeH = 104.dp
val VodEpisodeCardH = 150.dp

/**
 * A 2:3 picture. The title's initials show until the image loads, and stay when there is none.
 * Coil loads the image at the size it is drawn: `cell` asks for no larger a file than that takes
 * ([CellPicture]); a title page gets the picture at `url`, over the cell's while it loads.
 * `progress` (0..1) draws a resume bar, `watched` a tick instead.
 */
@Composable
fun PosterArt(
    name: String,
    url: String,
    modifier: Modifier = Modifier,
    cell: Boolean = false,
    progress: Float = 0f,
    watched: Boolean = false,
    initialsStyle: TextStyle = Tsr.type.headline,
) {
    val colors = Tsr.colors
    Box(modifier.clip(Tsr.look.shape).background(colors.surface2), contentAlignment = Alignment.Center) {
        Text(initials(name), style = initialsStyle, color = colors.fgSubtle)
        if (url.isNotEmpty()) {
            val context = LocalContext.current
            val model = remember(url, cell) {
                if (cell) CellPicture(url) else ImageRequest.Builder(context).data(url).placeholderMemoryCacheKey(CellPicture.memoryKey(url)).build()
            }
            AsyncImage(model = model, contentDescription = null, modifier = Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
        }
        Marks(progress, watched)
    }
}

/** The resume bar along the bottom, or the watched tick in the top right corner. */
@Composable
private fun BoxScope.Marks(progress: Float, watched: Boolean) {
    if (watched) WatchedMark(Modifier.align(Alignment.TopEnd)) else if (progress > 0f) CardProgress(progress)
}

/**
 * In front of `basicMarquee`: the scrolling line gets a layer of its own, so each step redraws
 * the line and not the whole screen around it.
 */
private fun Modifier.ownLayer(): Modifier = graphicsLayer()

/**
 * Grows a card by the look's focus scale while `focused` (animated over the look's focus time)
 * and draws the focus ring as it grows (`drawFocusRing`: around the card in the app, inside its edge
 * on a service page). The animation runs in the modifier's node and is read only in its layer and
 * while drawing, so it never recomposes the card.
 */
private fun Modifier.growRing(focused: Boolean, colors: TsrColors, look: TsrLook): Modifier = this.then(GrowRingElement(focused, colors, look))

private data class GrowRingElement(val focused: Boolean, val colors: TsrColors, val look: TsrLook) : ModifierNodeElement<GrowRingNode>() {
    override fun create() = GrowRingNode(focused, colors, look)

    override fun update(node: GrowRingNode) = node.update(focused, colors, look)
}

private class GrowRingNode(private var focused: Boolean, private var colors: TsrColors, private var look: TsrLook) :
    Modifier.Node(), LayoutModifierNode, DrawModifierNode {
    private val level = FocusLevel(focused)
    private var drawn = false

    private val grow: GraphicsLayerScope.() -> Unit = {
        val scale = 1f + (look.focusScale - 1f) * level.value
        scaleX = scale
        scaleY = scale
    }

    // The level is watched where it is read: an update measures nothing again.
    override val shouldAutoInvalidate: Boolean get() = false

    fun update(focused: Boolean, colors: TsrColors, look: TsrLook) {
        if (colors != this.colors || look != this.look) {
            this.colors = colors
            this.look = look
            invalidateDraw()
        }
        if (focused == this.focused) return
        this.focused = focused
        // A card that has not been drawn yet is grown (or not) from its first frame.
        if (drawn && isAttached) level.moveTo(focused, look.focusMs, coroutineScope) else level.snapTo(focused)
    }

    override fun MeasureScope.measure(measurable: Measurable, constraints: Constraints): MeasureResult {
        val placeable = measurable.measure(constraints)
        return layout(placeable.width, placeable.height) { placeable.placeWithLayer(0, 0, layerBlock = grow) }
    }

    override fun ContentDrawScope.draw() {
        drawn = true
        drawContent()
        val f = level.value
        if (f > 0f) drawFocusRing(look.shape, look, colors, f)
    }

    /** A lazy grid hands the node to another cell, which starts as its `focused` says. */
    override fun onReset() {
        drawn = false
        level.snapTo(focused)
    }
}

/**
 * A poster of the Movies / Shows wall, as wide as its cell. It carries no words: the page says at
 * the top what the focused one is.
 */
@Composable
fun VodPosterCell(
    title: String,
    posterUrl: String,
    progress: Float,
    watched: Boolean,
    onClick: () -> Unit,
    onMenu: () -> Unit,
    onFocus: (Boolean) -> Unit,
    modifier: Modifier = Modifier,
) {
    var focused by remember { mutableStateOf(false) }
    PosterArt(
        title, posterUrl,
        modifier
            .fillMaxWidth()
            .focusRing(onClick, onMenu, ring = false, onFocus = {
                focused = it
                onFocus(it)
            })
            .aspectRatio(2f / 3f)
            .growRing(focused, Tsr.colors, Tsr.look),
        cell = true, progress = progress, watched = watched,
    )
}

/** How an episode card's status is coloured. */
enum class EpisodeStatus { None, Progress, Watched }

/**
 * An episode of a series page: its still (the episode number when there is none) with a resume
 * bar or a watched tick, then "3. Title" and a line with the length and the status ("12m left",
 * "Watched"). The focused card grows inside an accent ring and scrolls a long title.
 */
@Composable
fun VodEpisodeCard(
    number: Int,
    title: String,
    stillUrl: String,
    duration: String,
    status: String,
    statusKind: EpisodeStatus,
    progress: Float,
    onClick: () -> Unit,
    onMenu: () -> Unit,
    onFocus: (Boolean) -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = Tsr.colors
    var focused by remember { mutableStateOf(false) }
    val look = Tsr.look
    Column(
        modifier
            .width(VodEpisodeW)
            .height(VodEpisodeCardH)
            .focusRing(onClick, onMenu, ring = false, onFocus = {
                focused = it
                onFocus(it)
            }),
    ) {
        Box(Modifier.size(VodEpisodeW, VodEpisodeH).growRing(focused, colors, look).clip(look.shape).background(colors.surface3), contentAlignment = Alignment.Center) {
            Text(number.toString(), style = Tsr.type.display, color = colors.fgSubtle)
            if (stillUrl.isNotEmpty()) {
                AsyncImage(model = stillUrl, contentDescription = null, modifier = Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
            }
            Marks(progress, statusKind == EpisodeStatus.Watched)
        }
        Spacer(Modifier.height(8.dp))
        Text(
            title,
            if (focused) Modifier.ownLayer().basicMarquee(iterations = Int.MAX_VALUE) else Modifier,
            style = Tsr.type.body, fontWeight = FontWeight.Medium, color = if (focused) colors.fg else colors.fgMuted,
            maxLines = 1, overflow = if (focused) TextOverflow.Clip else TextOverflow.Ellipsis,
        )
        Row {
            if (duration.isNotEmpty()) {
                Text(duration, style = Tsr.type.caption, color = colors.fgSubtle, maxLines = 1)
                if (status.isNotEmpty()) Text("  ·  ", style = Tsr.type.caption, color = colors.fgSubtle, maxLines = 1)
            }
            if (status.isNotEmpty()) {
                Text(
                    status, style = Tsr.type.caption, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis,
                    color = if (statusKind == EpisodeStatus.Watched) colors.success else colors.accentText,
                )
            }
        }
    }
}

/**
 * The facts of a detail page on one line: `facts` (year, length, seasons), the rating with a star,
 * then `genres`. In the app they are one quiet line; a service page shows them as small plates.
 */
@Composable
fun VodChips(facts: List<String>, rating: String, genres: List<String>, modifier: Modifier = Modifier) {
    val colors = Tsr.colors
    if (Tsr.look.pills) {
        Row(modifier, verticalAlignment = Alignment.CenterVertically) {
            val style = Tsr.type.body
            Text(facts.joinToString("  ·  "), style = style, fontWeight = FontWeight.SemiBold, color = colors.onImage, maxLines = 1, softWrap = false)
            if (rating.isNotEmpty()) {
                if (facts.isNotEmpty()) Spacer(Modifier.width(14.dp))
                Icon(painterResource(R.drawable.ic_star), contentDescription = null, modifier = Modifier.size(14.dp), tint = colors.onImage)
                Spacer(Modifier.width(5.dp))
                Text(rating, style = style, fontWeight = FontWeight.SemiBold, color = colors.onImage, maxLines = 1, softWrap = false)
            }
            if (genres.isNotEmpty()) {
                if (facts.isNotEmpty() || rating.isNotEmpty()) Spacer(Modifier.width(14.dp))
                Text(genres.joinToString(", "), style = style, color = colors.onImageMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        return
    }
    val shape = RoundedCornerShape(4.dp)
    Row(modifier, horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
        for (fact in facts) {
            Text(
                fact, Modifier.clip(shape).background(colors.surface3).padding(horizontal = 9.dp, vertical = 3.dp),
                style = Tsr.type.body, fontWeight = FontWeight.Medium, color = colors.fg, maxLines = 1,
            )
        }
        if (rating.isNotEmpty()) {
            Row(Modifier.clip(shape).background(colors.surface3).padding(horizontal = 9.dp, vertical = 3.dp), verticalAlignment = Alignment.CenterVertically) {
                Icon(painterResource(R.drawable.ic_star), contentDescription = null, modifier = Modifier.size(15.dp), tint = colors.accentText)
                Spacer(Modifier.width(5.dp))
                Text(rating, style = Tsr.type.body, fontWeight = FontWeight.Medium, color = colors.fg, maxLines = 1)
            }
        }
        for (genre in genres) {
            Text(
                genre, Modifier.border(1.dp, colors.edge, shape).padding(horizontal = 9.dp, vertical = 3.dp),
                style = Tsr.type.body, color = colors.fgMuted, maxLines = 1, overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

/** "Action, Crime / Thriller" as at most three genre names. */
fun genreList(genre: String): List<String> =
    genre.split(',', '/', '|').map { it.trim() }.filter { it.isNotEmpty() }.distinct().take(3)

/**
 * The picture behind a detail page in a service's look (the app's own pages have HeroArt), full bleed, fading in once loaded. A scrim in the page colour
 * runs from the left, where the text is, and another rises from the bottom, so text in the
 * theme's colours reads over any picture and the key hint footer sits on the page colour. `dim`
 * darkens the picture as a whole (the series page puts its episodes over it).
 */
@Composable
fun VodBackdrop(url: String, dim: Float = 0f) {
    val colors = Tsr.colors
    val context = LocalContext.current
    var loaded by remember(url) { mutableStateOf(false) }
    val alpha by animateFloatAsState(if (loaded) 1f else 0f, tween(400), label = "backdrop")
    Box(Modifier.fillMaxSize().background(colors.bg)) {
        if (url.isNotEmpty()) {
            // Decoded at 720p: it sits under the scrims.
            val request = remember(url) { ImageRequest.Builder(context).data(url).size(1280, 720).build() }
            AsyncImage(
                model = request, contentDescription = null, contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize().graphicsLayer {
                    this.alpha = alpha
                    // The layer holds one picture and nothing over it, so its alpha goes onto the
                    // picture as it is drawn. Left to itself a fading layer is first drawn into a
                    // buffer the size of the screen, on every frame of the fade.
                    compositingStrategy = CompositingStrategy.ModulateAlpha
                },
                onSuccess = { loaded = true },
            )
        }
        if (dim > 0f) Box(Modifier.fillMaxSize().background(colors.bg.copy(alpha = dim)))
        Box(
            Modifier.fillMaxSize().background(
                Brush.horizontalGradient(
                    0f to colors.bg.copy(alpha = 0.94f),
                    0.4f to colors.bg.copy(alpha = 0.86f),
                    0.7f to colors.bg.copy(alpha = 0.5f),
                    1f to colors.bg.copy(alpha = 0.1f),
                ),
            ),
        )
        Box(Modifier.fillMaxWidth().fillMaxHeight(0.6f).align(Alignment.BottomCenter).background(Brush.verticalGradient(listOf(Color.Transparent, colors.bg))))
    }
}

/** Pulsing bars where text will be, one per width, while details load. */
@Composable
fun VodSkeleton(widths: List<Dp>, modifier: Modifier = Modifier, barHeight: Dp = 11.dp, gap: Dp = 10.dp, color: Color = Tsr.colors.surface3) {
    val pulse by rememberInfiniteTransition(label = "skeleton").animateFloat(
        0.35f, 0.8f, infiniteRepeatable(tween(700), RepeatMode.Reverse), label = "pulse",
    )
    Column(modifier.graphicsLayer { alpha = pulse }, verticalArrangement = Arrangement.spacedBy(gap)) {
        for (w in widths) Box(Modifier.size(w, barHeight).clip(RoundedCornerShape(3.dp)).background(color))
    }
}
