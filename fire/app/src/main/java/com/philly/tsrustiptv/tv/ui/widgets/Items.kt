// List items shared by the areas: PosterCard (movies and series) and ChannelRow (live channels).
package com.philly.tsrustiptv.tv.ui.widgets

import androidx.compose.foundation.background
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
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.tv.material3.Icon
import androidx.tv.material3.Text
import coil3.compose.AsyncImage
import com.philly.tsrustiptv.core.qualityLabel
import com.philly.tsrustiptv.tv.R
import com.philly.tsrustiptv.tv.ui.Tsr

/**
 * A 2:3 poster with its title under it. `progress` (0..1) draws a resume bar, `watched` a tick,
 * `locked` a padlock instead of the picture. The title shows on the poster until the image loads.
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
    Column(modifier.width(width)) {
        Box(
            Modifier
                .size(width, width * 1.5f)
                .focusRing(onClick, onMenu, RoundedCornerShape(6.dp), onFocus = onFocus)
                .clip(RoundedCornerShape(6.dp))
                .background(colors.surface2),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                title, Modifier.padding(8.dp), style = Tsr.type.caption, color = colors.fgSubtle,
                textAlign = TextAlign.Center, maxLines = 4, overflow = TextOverflow.Ellipsis,
            )
            if (locked) {
                Box(Modifier.fillMaxSize().background(colors.surface2), contentAlignment = Alignment.Center) {
                    Icon(painterResource(R.drawable.ic_lock), contentDescription = null, modifier = Modifier.size(28.dp), tint = colors.fgSubtle)
                }
            } else if (posterUrl.isNotEmpty()) {
                AsyncImage(model = posterUrl, contentDescription = null, modifier = Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
            }
            if (watched) {
                Box(Modifier.align(Alignment.TopEnd).padding(6.dp).size(18.dp).clip(CircleShape).background(colors.success), contentAlignment = Alignment.Center) {
                    Icon(painterResource(R.drawable.ic_check), contentDescription = null, modifier = Modifier.size(12.dp), tint = colors.bg)
                }
            }
            if (progress != null && progress > 0f) {
                ProgressBar(progress, Modifier.align(Alignment.BottomCenter).fillMaxWidth().padding(6.dp))
            }
        }
        Spacer(Modifier.height(5.dp))
        Text(title, style = Tsr.type.caption, color = colors.fgMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/**
 * A 48 dp live channel row: number, logo, name, what is on now with its progress, and marks for
 * favorite, quality, lock and "playing". The focused row is filled with the accent.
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
        val muted = if (focused) colors.accentFg else colors.fgMuted
        Row(Modifier.fillMaxSize().padding(horizontal = 10.dp), verticalAlignment = Alignment.CenterVertically) {
            if (num > 0) {
                Text(num.toString(), Modifier.width(34.dp), style = Tsr.type.caption, color = muted, maxLines = 1)
            }
            LogoPlate(logoUrl, name)
            Spacer(Modifier.width(10.dp))
            Column(Modifier.weight(1f)) {
                Text(name, style = Tsr.type.body, fontWeight = FontWeight.Medium, color = ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (nowPlaying.isNotEmpty()) {
                    Text(nowPlaying, style = Tsr.type.caption, color = muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                if (nowProgress != null) {
                    ProgressBar(nowProgress, Modifier.padding(top = 2.dp).width(120.dp), height = 2.dp, color = if (focused) colors.accentFg else colors.accent)
                }
            }
            val label = qualityLabel(quality)
            if (label.isNotEmpty()) {
                Spacer(Modifier.width(8.dp))
                Box(Modifier.clip(RoundedCornerShape(3.dp)).background(if (focused) colors.accentFg.copy(alpha = 0.18f) else colors.surface3).padding(horizontal = 5.dp, vertical = 1.dp)) {
                    Text(label, style = Tsr.type.caption, color = muted)
                }
            }
            if (favorite) {
                Spacer(Modifier.width(8.dp))
                Icon(painterResource(R.drawable.ic_star), contentDescription = null, modifier = Modifier.size(14.dp), tint = if (focused) colors.accentFg else colors.accent)
            }
            if (locked) {
                Spacer(Modifier.width(8.dp))
                Icon(painterResource(R.drawable.ic_lock), contentDescription = null, modifier = Modifier.size(14.dp), tint = muted)
            }
            if (playing) {
                Spacer(Modifier.width(8.dp))
                Icon(painterResource(R.drawable.ic_play), contentDescription = null, modifier = Modifier.size(14.dp), tint = if (focused) colors.accentFg else colors.live)
            }
        }
    }
}
