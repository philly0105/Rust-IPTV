// The pieces of the VOD screens (the Roku channel's VodPosterItem, VodCategoryItem and
// VodEpisodeItem): poster art, the grid's poster cell, a category row, an episode row, the
// backdrop under its scrims, and the skeleton shown while details load.
package com.philly.tsrustiptv.tv.ui.vod

import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.basicMarquee
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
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
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawOutline
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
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
import com.philly.tsrustiptv.tv.ui.widgets.ProgressBar
import com.philly.tsrustiptv.tv.ui.widgets.TsrShape
import com.philly.tsrustiptv.tv.ui.widgets.focusRing

/** The size of a grid cell: a 110x165 poster, its title and, while focused, year and rating. */
val VodCellW = 110.dp
val VodCellH = 200.dp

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
    Box(modifier.clip(TsrShape).background(colors.surface2), contentAlignment = Alignment.Center) {
        Text(initials(name), style = initialsStyle, color = colors.fgSubtle)
        if (url.isNotEmpty()) {
            AsyncImage(model = url, contentDescription = null, modifier = Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
        }
        Marks(progress, watched)
    }
}

/** The resume bar along the bottom, or the watched tick in the top right corner. */
@Composable
private fun androidx.compose.foundation.layout.BoxScope.Marks(progress: Float, watched: Boolean, tick: Dp = 20.dp) {
    val colors = Tsr.colors
    if (watched) {
        Box(Modifier.align(Alignment.TopEnd).padding(4.dp).size(tick).clip(CircleShape).background(colors.success), contentAlignment = Alignment.Center) {
            Icon(painterResource(R.drawable.ic_check), contentDescription = null, modifier = Modifier.size(tick * 0.7f), tint = colors.accentFg)
        }
    } else if (progress > 0f) {
        ProgressBar(progress, Modifier.align(Alignment.BottomCenter).fillMaxWidth(), height = 4.dp, trackColor = colors.scrim)
    }
}

/**
 * A poster of the Movies / Series grid. The focused poster grows a little inside an accent ring
 * and shows `meta` ("2010 · 7.4/10") under its title.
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
    // Read only while drawing, so the focus animation never recomposes the cell.
    val focus = animateFloatAsState(if (focused) 1f else 0f, tween(Tsr.layout.focusMs), label = "poster")
    Column(
        modifier
            .size(VodCellW, VodCellH)
            .focusRing(onClick, onMenu, ring = false, onFocus = {
                focused = it
                onFocus(it)
            }),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        PosterArt(
            title, posterUrl,
            Modifier
                .size(VodCellW, VodCellW * 1.5f)
                .graphicsLayer {
                    scaleX = 1f + 0.06f * focus.value
                    scaleY = 1f + 0.06f * focus.value
                }
                .drawWithContent {
                    drawContent()
                    val f = focus.value
                    if (f > 0f) {
                        val stroke = 2.dp.toPx()
                        drawOutline(TsrShape.createOutline(size, layoutDirection, this), colors.accent.copy(alpha = f), style = Stroke(stroke))
                    }
                },
            progress = progress,
            watched = watched,
        )
        Spacer(Modifier.height(9.dp))
        Text(
            title, style = Tsr.type.caption, color = if (focused) colors.fg else colors.fgMuted,
            maxLines = 1, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center,
        )
        if (focused && meta.isNotEmpty()) {
            Text(meta, style = Tsr.type.caption, color = colors.fgMuted, maxLines = 1, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center)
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
            .height(30.dp)
            .focusRing(onClick, onMenu, ring = false, onFocus = {
                focused = it
                onFocus(it)
            })
            .background(if (active) colors.surface3 else Color.Transparent, TsrShape)
            .background(colors.accent.copy(alpha = fill), TsrShape),
        contentAlignment = Alignment.CenterStart,
    ) {
        if (active && !focused) Box(Modifier.padding(vertical = 6.dp).width(3.dp).fillMaxHeight().background(colors.accent))
        Row(Modifier.padding(start = 11.dp, end = 9.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(
                name,
                Modifier.weight(1f).then(if (focused) Modifier.basicMarquee(iterations = Int.MAX_VALUE) else Modifier),
                style = Tsr.type.body,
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

/** How an episode row's status line is coloured. */
enum class EpisodeStatus { None, Progress, Watched }

/**
 * An episode of a series page: still with a resume bar or a watched tick, number and title,
 * duration, two lines of plot and a status line ("12m left", "Watched").
 */
@Composable
fun VodEpisodeRow(
    title: String,
    stillUrl: String,
    plot: String,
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
    Row(
        modifier
            .fillMaxWidth()
            .height(73.dp)
            .focusRing(onClick, onMenu, onFocus = {
                focused = it
                onFocus(it)
            })
            .background(if (focused) colors.selected else colors.surface.copy(alpha = 0.7f), TsrShape)
            .padding(5.dp),
    ) {
        Box(Modifier.size(112.dp, 63.dp).clip(RoundedCornerShape(4.dp)).background(colors.surface3)) {
            if (stillUrl.isNotEmpty()) {
                AsyncImage(model = stillUrl, contentDescription = null, modifier = Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
            }
            Marks(progress, statusKind == EpisodeStatus.Watched, tick = 17.dp)
        }
        Spacer(Modifier.width(13.dp))
        Column(Modifier.weight(1f).fillMaxHeight().padding(end = 6.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    title, Modifier.weight(1f), style = Tsr.type.body, fontWeight = FontWeight.SemiBold,
                    color = if (focused) colors.fg else colors.fgMuted, maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
                if (duration.isNotEmpty()) {
                    Spacer(Modifier.width(10.dp))
                    Text(duration, style = Tsr.type.caption, color = colors.fgMuted, maxLines = 1)
                }
            }
            Text(plot, Modifier.weight(1f), style = Tsr.type.caption, color = colors.fgMuted, maxLines = if (status.isEmpty()) 3 else 2, overflow = TextOverflow.Ellipsis)
            if (status.isNotEmpty()) {
                Text(
                    status, style = Tsr.type.caption, fontWeight = FontWeight.SemiBold, maxLines = 1,
                    color = when (statusKind) {
                        EpisodeStatus.Watched -> colors.success
                        EpisodeStatus.Progress -> colors.accent
                        EpisodeStatus.None -> colors.fgSubtle
                    },
                )
            }
        }
    }
}

/**
 * The picture behind a detail page, fading in once loaded, under a scrim from the left and one
 * from the bottom so the text stays readable. `dim` darkens it as a whole (the series page puts a
 * list over it).
 */
@Composable
fun VodBackdrop(url: String, dim: Float = 0f) {
    val colors = Tsr.colors
    val context = LocalContext.current
    var loaded by remember(url) { mutableStateOf(false) }
    val alpha by animateFloatAsState(if (loaded) 1f else 0f, tween(400), label = "backdrop")
    Box(Modifier.fillMaxSize().background(colors.bg)) {
        if (url.isNotEmpty()) {
            // Decoded at 720p: it sits under two scrims.
            val request = remember(url) { ImageRequest.Builder(context).data(url).size(1280, 720).build() }
            AsyncImage(
                model = request, contentDescription = null, contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize().graphicsLayer { this.alpha = alpha },
                onSuccess = { loaded = true },
            )
        }
        if (dim > 0f) Box(Modifier.fillMaxSize().background(colors.bg.copy(alpha = dim)))
        Box(Modifier.fillMaxSize().background(Brush.horizontalGradient(0f to colors.bg.copy(alpha = 0.95f), 0.45f to colors.bg.copy(alpha = 0.7f), 1f to Color.Transparent)))
        Box(Modifier.fillMaxWidth().fillMaxHeight(0.55f).align(Alignment.BottomCenter).background(Brush.verticalGradient(listOf(Color.Transparent, colors.bg))))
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
