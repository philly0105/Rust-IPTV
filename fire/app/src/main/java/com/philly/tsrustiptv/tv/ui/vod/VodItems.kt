// The pieces of the VOD screens (the Roku channel's VodPosterItem, VodCategoryItem and
// VodEpisodeItem): poster art, the grid's poster cell, a category row, an episode card, the facts
// of a detail page as chips, the backdrop under its scrims, and the skeleton shown while details
// load.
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
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawOutline
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.tv.material3.Icon
import androidx.tv.material3.Text
import coil3.compose.AsyncImage
import coil3.request.ImageRequest
import com.philly.tsrustiptv.core.initials
import com.philly.tsrustiptv.tv.R
import com.philly.tsrustiptv.tv.ui.Tsr
import com.philly.tsrustiptv.tv.ui.TsrLook
import com.philly.tsrustiptv.tv.ui.widgets.ProgressBar
import com.philly.tsrustiptv.tv.ui.widgets.TsrShape
import com.philly.tsrustiptv.tv.ui.widgets.focusRing

/** The caption under a grid poster: two lines of caption text. */
val VodCaptionH = 40.dp

/** An episode card's still (16:9) and the card's height with its two lines of text. */
val VodEpisodeW = 184.dp
val VodEpisodeH = 104.dp
val VodEpisodeCardH = 150.dp

/**
 * A 2:3 picture. The title's initials show until the image loads, and stay when there is none.
 * Coil loads the image at the size it is drawn. `progress` (0..1) draws a resume bar, `watched` a
 * tick instead.
 */
@Composable
fun PosterArt(
    name: String,
    url: String,
    modifier: Modifier = Modifier,
    progress: Float = 0f,
    watched: Boolean = false,
    initialsStyle: TextStyle = Tsr.type.headline,
) {
    val colors = Tsr.colors
    Box(modifier.clip(Tsr.look.shape).background(colors.surface2), contentAlignment = Alignment.Center) {
        Text(initials(name), style = initialsStyle, color = colors.fgSubtle)
        if (url.isNotEmpty()) {
            AsyncImage(model = url, contentDescription = null, modifier = Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
        }
        Marks(progress, watched)
    }
}

/** The resume bar along the bottom, or the watched tick in the top right corner. */
@Composable
private fun BoxScope.Marks(progress: Float, watched: Boolean, tick: Dp = 20.dp) {
    val colors = Tsr.colors
    if (watched) {
        // The page colour on the success green reads in light and dark themes alike.
        Box(Modifier.align(Alignment.TopEnd).padding(4.dp).size(tick).clip(CircleShape).background(colors.success), contentAlignment = Alignment.Center) {
            Icon(painterResource(R.drawable.ic_check), contentDescription = null, modifier = Modifier.size(tick * 0.7f), tint = colors.bg)
        }
    } else if (progress > 0f) {
        ProgressBar(progress, Modifier.align(Alignment.BottomCenter).fillMaxWidth(), height = 4.dp, trackColor = colors.scrim)
    }
}

/**
 * In front of `basicMarquee`: the scrolling line gets a layer of its own, so each step redraws
 * the line and not the whole screen around it.
 */
private fun Modifier.ownLayer(): Modifier = graphicsLayer()

/**
 * Grows a card by the look's focus scale and draws the 3 dp `accent` ring inside it in the look's
 * shape as `focus` (0..1, animated) rises, with the look's dark band just inside the ring when it
 * has one. Read only while drawing, so the animation never recomposes the card. Under the default
 * look this is today's 1.06 and 8 dp ring with no band.
 */
private fun Modifier.growRing(focus: State<Float>, accent: Color, look: TsrLook): Modifier {
    val grow = look.focusScale - 1f
    val shape = look.shape
    val band = look.ringBand
    return graphicsLayer {
        val scale = 1f + grow * focus.value
        scaleX = scale
        scaleY = scale
    }.drawWithContent {
        drawContent()
        val f = focus.value
        if (f > 0f) {
            val stroke = 3.dp.toPx()
            val outline = shape.createOutline(Size(size.width - stroke, size.height - stroke), layoutDirection, this)
            translate(stroke / 2, stroke / 2) { drawOutline(outline, accent.copy(alpha = f), style = Stroke(stroke)) }
            if (band != null) {
                // The same band as focusRing's: it keeps the ring readable over bright art.
                val width = 2.dp.toPx()
                val inset = stroke + width / 2
                val inner = shape.createOutline(Size(size.width - 2 * inset, size.height - 2 * inset), layoutDirection, this)
                translate(inset, inset) { drawOutline(inner, band.copy(alpha = band.alpha * f), style = Stroke(width)) }
            }
        }
    }
}

/**
 * A poster of the Movies / Series grid, as wide as its grid cell. The focused poster grows inside
 * an accent ring; under it the title takes two lines, and while focused one scrolling line over
 * `meta` ("2010 · 7.4/10").
 */
@Composable
fun VodPosterCell(
    title: String,
    posterUrl: String,
    meta: String,
    progress: Float,
    watched: Boolean,
    onClick: () -> Unit,
    onMenu: () -> Unit,
    onFocus: (Boolean) -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = Tsr.colors
    var focused by remember { mutableStateOf(false) }
    val look = Tsr.look
    val focus = animateFloatAsState(if (focused) 1f else 0f, tween(look.focusMs), label = "poster")
    Column(
        modifier
            .fillMaxWidth()
            .focusRing(onClick, onMenu, ring = false, onFocus = {
                focused = it
                onFocus(it)
            }),
    ) {
        PosterArt(title, posterUrl, Modifier.fillMaxWidth().aspectRatio(2f / 3f).growRing(focus, colors.accent, look), progress = progress, watched = watched)
        Spacer(Modifier.height(6.dp))
        Column(Modifier.fillMaxWidth().height(VodCaptionH - 6.dp)) {
            if (focused && meta.isNotEmpty()) {
                Text(
                    title, Modifier.ownLayer().basicMarquee(iterations = Int.MAX_VALUE), style = Tsr.type.caption,
                    fontWeight = FontWeight.Medium, color = colors.fg, maxLines = 1,
                )
                Text(meta, style = Tsr.type.caption, color = colors.fgMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
            } else {
                Text(
                    title, style = Tsr.type.caption, fontWeight = if (focused) FontWeight.Medium else FontWeight.Normal,
                    color = if (focused) colors.fg else colors.fgMuted, maxLines = 2, overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

/**
 * A row of the category column: accent fill with ink text while focused (a long name scrolls);
 * the category the grid shows keeps a plate and an accent bar while focus is elsewhere.
 */
@Composable
fun VodCategoryRow(
    name: String,
    count: String,
    active: Boolean,
    onClick: () -> Unit,
    onMenu: () -> Unit,
    onFocus: (Boolean) -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = Tsr.colors
    var focused by remember { mutableStateOf(false) }
    val fill by animateFloatAsState(if (focused) 1f else 0f, tween(Tsr.layout.focusMs), label = "category")
    Box(
        modifier
            .fillMaxWidth()
            .height(32.dp)
            .focusRing(onClick, onMenu, ring = false, onFocus = {
                focused = it
                onFocus(it)
            })
            .background(if (active) colors.surface3 else Color.Transparent, TsrShape)
            .background(colors.accent.copy(alpha = fill), TsrShape),
        contentAlignment = Alignment.CenterStart,
    ) {
        if (active && !focused) Box(Modifier.padding(vertical = 7.dp).width(3.dp).fillMaxHeight().background(colors.accent))
        Row(Modifier.padding(start = 12.dp, end = 10.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(
                name,
                Modifier.weight(1f).then(if (focused) Modifier.ownLayer().basicMarquee(iterations = Int.MAX_VALUE) else Modifier),
                style = Tsr.type.body,
                fontWeight = if (active || focused) FontWeight.Medium else FontWeight.Normal,
                color = when {
                    focused -> colors.accentFg
                    active -> colors.fg
                    else -> colors.fgMuted
                },
                maxLines = 1,
                overflow = if (focused) TextOverflow.Clip else TextOverflow.Ellipsis,
            )
            if (count.isNotEmpty()) {
                Spacer(Modifier.width(8.dp))
                Text(
                    count, style = Tsr.type.caption, maxLines = 1,
                    color = when {
                        focused -> colors.accentFg
                        active -> colors.fgMuted
                        else -> colors.fgSubtle
                    },
                )
            }
        }
    }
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
    val focus = animateFloatAsState(if (focused) 1f else 0f, tween(look.focusMs), label = "episode")
    Column(
        modifier
            .width(VodEpisodeW)
            .height(VodEpisodeCardH)
            .focusRing(onClick, onMenu, ring = false, onFocus = {
                focused = it
                onFocus(it)
            }),
    ) {
        Box(Modifier.size(VodEpisodeW, VodEpisodeH).growRing(focus, colors.accent, look).clip(look.shape).background(colors.surface3), contentAlignment = Alignment.Center) {
            Text(number.toString(), style = Tsr.type.display, color = colors.fgSubtle)
            if (stillUrl.isNotEmpty()) {
                AsyncImage(model = stillUrl, contentDescription = null, modifier = Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
            }
            Marks(progress, statusKind == EpisodeStatus.Watched, tick = 18.dp)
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
 * The facts of a detail page as small plates on one line: `facts` (year, length, seasons) filled,
 * the rating with a star, then `genres` outlined.
 */
@Composable
fun VodChips(facts: List<String>, rating: String, genres: List<String>, modifier: Modifier = Modifier) {
    val colors = Tsr.colors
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
 * The picture behind a detail page, full bleed, fading in once loaded. A scrim in the page colour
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
    // A light page needs more cover: dark text over a pale wash of a busy picture blurs.
    val cover = if (colors.isLight) 0.06f else 0f
    Box(Modifier.fillMaxSize().background(colors.bg)) {
        if (url.isNotEmpty()) {
            // Decoded at 720p: it sits under the scrims.
            val request = remember(url) { ImageRequest.Builder(context).data(url).size(1280, 720).build() }
            AsyncImage(
                model = request, contentDescription = null, contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize().graphicsLayer { this.alpha = alpha },
                onSuccess = { loaded = true },
            )
        }
        if (dim > 0f) Box(Modifier.fillMaxSize().background(colors.bg.copy(alpha = dim)))
        Box(
            Modifier.fillMaxSize().background(
                Brush.horizontalGradient(
                    0f to colors.bg.copy(alpha = 0.94f + cover),
                    0.4f to colors.bg.copy(alpha = 0.86f + cover),
                    0.7f to colors.bg.copy(alpha = 0.5f + cover),
                    1f to colors.bg.copy(alpha = 0.1f + cover),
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
