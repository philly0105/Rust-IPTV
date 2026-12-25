// ChannelRow: a live channel in the player's channel list.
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
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.tv.material3.Icon
import androidx.tv.material3.Text
import com.philly.tsrustiptv.core.qualityLabel
import com.philly.tsrustiptv.tv.R
import com.philly.tsrustiptv.tv.ui.Tsr

/**
 * A 48 dp live channel row: number, logo, name, what is on now with its progress, and marks for
 * favorite, quality, lock and "playing". The focused row is filled with the pale tone; it does not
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
