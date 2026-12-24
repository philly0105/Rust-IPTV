// List items shared by the areas: PosterCard (movies and series) and ChannelRow (live channels).
package com.philly.tsrustiptv.tv.ui.widgets

import androidx.annotation.DrawableRes
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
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
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import androidx.tv.material3.Icon
import androidx.tv.material3.Text
import coil3.compose.AsyncImage
import com.philly.tsrustiptv.core.qualityLabel
import com.philly.tsrustiptv.tv.R
import com.philly.tsrustiptv.tv.ui.Tsr

/**
 * A 2:3 poster. A wall of them carries no words: the focused one grows (see [focusLift]) and shows
 * its title under it.
 * `progress` (0..1) draws a resume bar, `watched` a tick, `locked` a padlock instead of the
 * picture. Until the image loads, or when there is none, the poster shows a film mark and the
 * title.
 */
@Composable
fun PosterCard(
    title: String,
    posterUrl: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    onMenu: (() -> Unit)? = null,
    width: Dp = Tsr.layout.posterW,
    progress: Float? = null,
    watched: Boolean = false,
    locked: Boolean = false,
    onFocus: ((Boolean) -> Unit)? = null,
) {
    val colors = Tsr.colors
    var focused by remember { mutableStateOf(false) }
    var loaded by remember(posterUrl) { mutableStateOf(false) }
    Column(modifier.width(width).zIndex(if (focused) 1f else 0f)) {
        Box(
            Modifier
                .size(width, width * 1.5f)
                .focusLift(focused)
                .focusRing(onClick, onMenu, TsrShape, onFocus = {
                    focused = it
                    onFocus?.invoke(it)
                })
                .clip(TsrShape)
                .background(colors.surface2),
            contentAlignment = Alignment.Center,
        ) {
            if (locked) {
                PosterFace(R.drawable.ic_lock, "")
            } else {
                if (!loaded) PosterFace(R.drawable.ic_movies, title)
                if (posterUrl.isNotEmpty()) {
                    AsyncImage(
                        model = CellPicture(posterUrl),
                        contentDescription = null,
                        modifier = Modifier.fillMaxSize(),
                        contentScale = ContentScale.Crop,
                        onSuccess = { loaded = true },
                    )
                }
            }
            if (progress != null && progress > 0f) {
                // A dark fade under the bar so it reads on a pale poster as well as a dark one.
                Box(
                    Modifier
                        .align(Alignment.BottomCenter)
                        .fillMaxWidth()
                        .height(28.dp)
                        .background(Brush.verticalGradient(listOf(Color.Transparent, Color.Black.copy(alpha = 0.7f)))),
                )
                ProgressBar(
                    progress,
                    Modifier.align(Alignment.BottomCenter).fillMaxWidth().padding(start = 8.dp, end = 8.dp, bottom = 8.dp),
                    height = 4.dp,
                    trackColor = colors.onImage.copy(alpha = 0.3f),
                )
            }
            if (watched) {
                // The rim in the background colour keeps the badge apart from any picture.
                Box(
                    Modifier
                        .align(Alignment.TopEnd)
                        .padding(6.dp)
                        .size(22.dp)
                        .clip(CircleShape)
                        .background(colors.success)
                        .border(2.dp, colors.bg, CircleShape),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(painterResource(R.drawable.ic_check), contentDescription = null, modifier = Modifier.size(13.dp), tint = colors.bg)
                }
            }
        }
        // Room for the poster's growth, so the focused poster never covers its title.
        Spacer(Modifier.height(10.dp))
        // The line keeps its height without focus, so a wall never moves.
        Text(if (focused) title else "", style = Tsr.type.caption, color = colors.fg, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/** A poster's face without a picture: a mark over a soft gradient, with the title under it. */
@Composable
private fun PosterFace(@DrawableRes icon: Int, title: String) {
    val colors = Tsr.colors
    Column(
        Modifier.fillMaxSize().background(Brush.verticalGradient(listOf(colors.surface3, colors.surface2))).padding(10.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Icon(painterResource(icon), contentDescription = null, modifier = Modifier.size(30.dp), tint = colors.fgSubtle)
        if (title.isNotEmpty()) {
            Spacer(Modifier.height(10.dp))
            Text(title, style = Tsr.type.caption, color = colors.fgMuted, textAlign = TextAlign.Center, maxLines = 3, overflow = TextOverflow.Ellipsis)
        }
    }
}

/**
 * A 48 dp live channel row: number, logo, name, what is on now with its progress, and marks for
 * favorite, quality, lock and "playing". The focused row is filled with the accent; it does not
 * grow, because a row spans its list and growing would push it past the list's clipped edges.
 */
@Composable
fun ChannelRow(
    name: String,
    logoUrl: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    onMenu: (() -> Unit)? = null,
    num: Int = 0,
    nowPlaying: String = "",
    nowProgress: Float? = null,
    favorite: Boolean = false,
    quality: String = "",
    locked: Boolean = false,
    playing: Boolean = false,
    onFocus: ((Boolean) -> Unit)? = null,
) {
    val colors = Tsr.colors
    FocusBox(onClick, modifier.fillMaxWidth().height(Tsr.layout.rowH), onMenu = onMenu, fill = true, selected = playing, onFocus = onFocus) { focused ->
        val ink = if (focused) colors.accentFg else colors.fg
        val muted = if (focused) colors.accentFg.copy(alpha = 0.8f) else colors.fgMuted
        Row(Modifier.fillMaxSize().padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            if (num > 0) {
                Text(num.toString(), Modifier.width(36.dp), style = Tsr.type.caption, fontWeight = FontWeight.Medium, color = muted, maxLines = 1)
            }
            LogoPlate(logoUrl, name)
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Text(name, style = Tsr.type.body, fontWeight = FontWeight.Medium, color = ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (nowPlaying.isNotEmpty()) {
                    Text(nowPlaying, style = Tsr.type.caption, color = muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                if (nowProgress != null) {
                    ProgressBar(
                        nowProgress, Modifier.padding(top = 2.dp).width(120.dp), height = 2.dp,
                        color = if (focused) colors.accentFg else colors.light,
                        trackColor = if (focused) colors.accentFg.copy(alpha = 0.25f) else colors.track,
                    )
                }
            }
            val label = qualityLabel(quality)
            if (label.isNotEmpty()) {
                Spacer(Modifier.width(8.dp))
                Box(
                    Modifier
                        .clip(RoundedCornerShape(4.dp))
                        .background(if (focused) colors.accentFg.copy(alpha = 0.16f) else colors.surface3)
                        .padding(horizontal = 6.dp, vertical = 1.dp),
                ) {
                    Text(label, style = Tsr.type.caption, fontWeight = FontWeight.Medium, color = muted)
                }
            }
            if (favorite) {
                Spacer(Modifier.width(8.dp))
                Icon(painterResource(R.drawable.ic_star), contentDescription = null, modifier = Modifier.size(16.dp), tint = if (focused) colors.accentFg else colors.accentText)
            }
            if (locked) {
                Spacer(Modifier.width(8.dp))
                Icon(painterResource(R.drawable.ic_lock), contentDescription = null, modifier = Modifier.size(16.dp), tint = muted)
            }
            if (playing) {
                Spacer(Modifier.width(8.dp))
                Icon(painterResource(R.drawable.ic_play), contentDescription = null, modifier = Modifier.size(16.dp), tint = if (focused) colors.accentFg else colors.fg)
            }
        }
    }
}
