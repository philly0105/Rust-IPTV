// The rows of Live TV (live area): LiveGroupRow for the groups column and LiveChannelRow for the
// channel list, ports of the Roku LiveGroupItem and LiveChannelItem. A focused group is filled in
// the accent; a focused channel is filled in the selected colour and ringed in the accent. Out of
// focus each list still marks where it is (the open group, the channel focus comes back to), so
// coming back lands where expected.
package com.philly.tsrustiptv.tv.ui.live

import androidx.annotation.DrawableRes
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.basicMarquee
import androidx.compose.foundation.border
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
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.tv.material3.Icon
import androidx.tv.material3.Text
import com.philly.tsrustiptv.core.Channel
import com.philly.tsrustiptv.core.qualityLabel
import com.philly.tsrustiptv.tv.R
import com.philly.tsrustiptv.tv.ui.Tsr
import com.philly.tsrustiptv.tv.ui.widgets.LogoPlate
import com.philly.tsrustiptv.tv.ui.widgets.ProgressBar
import com.philly.tsrustiptv.tv.ui.widgets.TsrShape
import com.philly.tsrustiptv.tv.ui.widgets.focusRing

/** Height of a group row and of a channel row. */
internal val GroupRowH = 36.dp
internal val ChannelRowH = 56.dp

/**
 * The list's FocusRequester on the row focus should go to (`requester`), the row's own on the
 * others, so the modifier chain keeps its shape when the target moves.
 */
@Composable
private fun Modifier.target(requester: FocusRequester?): Modifier {
    val own = remember { FocusRequester() }
    return focusRequester(requester ?: own)
}

/** The 3 dp accent bar at the left edge that marks the open group and the channel focus returns to. */
@Composable
private fun EdgeBar() {
    Box(Modifier.padding(vertical = 8.dp).width(3.dp).fillMaxHeight().background(Tsr.colors.accent, RoundedCornerShape(2.dp)))
}

/**
 * One row of the groups column: a glyph for Favorites and Recently watched, the name, a lock and
 * the channel count. Focused, it is filled in the accent; the open group (whose channels show on
 * the right) keeps the selected fill, an accent bar and a bold name while focus is elsewhere.
 */
@Composable
internal fun LiveGroupRow(
    name: String,
    count: Int,
    @DrawableRes icon: Int?,
    current: Boolean,
    locked: Boolean,
    target: FocusRequester?,
    onFocus: () -> Unit,
    onClick: () -> Unit,
    onMenu: () -> Unit,
) {
    val colors = Tsr.colors
    var focused by remember { mutableStateOf(false) }
    val fill by animateColorAsState(
        when {
            focused -> colors.accent
            current -> colors.selected
            else -> Color.Transparent
        },
        tween(Tsr.layout.focusMs), label = "group",
    )
    val ink = when {
        focused -> colors.accentFg
        current -> colors.fg
        else -> colors.fgMuted
    }
    val quiet = if (focused) colors.accentFg else colors.fgSubtle
    Box(
        Modifier
            .fillMaxWidth()
            .height(GroupRowH)
            .target(target)
            .focusRing(onClick, onMenu, ring = false, onFocus = {
                focused = it
                if (it) onFocus()
            })
            .background(fill, TsrShape),
    ) {
        if (current && !focused) EdgeBar()
        Row(Modifier.fillMaxSize().padding(start = 12.dp, end = 10.dp), verticalAlignment = Alignment.CenterVertically) {
            if (icon != null) {
                Icon(painterResource(icon), contentDescription = null, modifier = Modifier.size(16.dp), tint = if (focused) colors.accentFg else colors.accentText)
                Spacer(Modifier.width(8.dp))
            }
            Text(
                name,
                // The focused row's name scrolls when it is too long to show, in a layer of its own:
                // each step redraws the name, not the screen around it.
                Modifier.weight(1f).then(if (focused) Modifier.graphicsLayer().basicMarquee(iterations = Int.MAX_VALUE) else Modifier),
                style = Tsr.type.body,
                fontWeight = if (current || focused) FontWeight.SemiBold else FontWeight.Normal,
                color = ink,
                maxLines = 1,
                overflow = if (focused) TextOverflow.Clip else TextOverflow.Ellipsis,
            )
            if (locked) {
                Spacer(Modifier.width(6.dp))
                Icon(painterResource(R.drawable.ic_lock), contentDescription = null, modifier = Modifier.size(13.dp), tint = quiet)
            }
            if (count >= 0) {
                Text(count.toString(), Modifier.padding(start = 8.dp), style = Tsr.type.caption, color = quiet, maxLines = 1)
            }
        }
    }
}

/**
 * One channel: number, logo on the light plate, name, the programme on now with its progress, and
 * marks for playing, catch-up, favorite and lock, then the quality badge. `soft` marks the row
 * focus comes back to while it is elsewhere (a fill and the accent bar).
 */
@Composable
internal fun LiveChannelRow(
    channel: Channel,
    nowTitle: String,
    nowProgress: Float,
    favorite: Boolean,
    locked: Boolean,
    playing: Boolean,
    soft: Boolean,
    target: FocusRequester?,
    onFocus: () -> Unit,
    onClick: () -> Unit,
    onMenu: () -> Unit,
) {
    val colors = Tsr.colors
    var focused by remember { mutableStateOf(false) }
    val fill by animateColorAsState(
        when {
            focused -> colors.selected
            soft -> colors.surface2
            else -> Color.Transparent
        },
        tween(Tsr.layout.focusMs), label = "channel",
    )
    Box(
        Modifier
            .fillMaxWidth()
            .height(ChannelRowH)
            .target(target)
            .focusRing(onClick, onMenu, onFocus = {
                focused = it
                if (it) onFocus()
            })
            .background(fill, TsrShape),
    ) {
        if (soft && !focused) EdgeBar()
        Row(Modifier.fillMaxSize().padding(start = 6.dp, end = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(
                if (channel.num > 0) channel.num.toString() else "", Modifier.width(34.dp), style = Tsr.type.caption,
                color = if (focused) colors.fgMuted else colors.fgSubtle, textAlign = TextAlign.End, maxLines = 1, overflow = TextOverflow.Clip,
            )
            Spacer(Modifier.width(10.dp))
            LogoPlate(channel.logo, channel.name, width = Tsr.layout.logoW, height = Tsr.layout.logoH)
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Text(
                    channel.name, style = Tsr.type.body, fontWeight = FontWeight.SemiBold, color = colors.fg,
                    maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
                if (nowTitle.isNotEmpty()) {
                    Text(
                        nowTitle, style = Tsr.type.caption, color = if (focused) colors.fg else colors.fgMuted,
                        maxLines = 1, overflow = TextOverflow.Ellipsis,
                    )
                }
                if (nowProgress > 0f) ProgressBar(nowProgress, Modifier.padding(top = 4.dp).width(120.dp), height = 2.dp)
            }
            if (playing) Mark(R.drawable.ic_play, colors.live)
            if (channel.archive) Mark(R.drawable.ic_live_catchup, colors.fgSubtle)
            if (favorite) Mark(R.drawable.ic_star, colors.accentText)
            if (locked) Mark(R.drawable.ic_lock, colors.fgSubtle)
            val quality = qualityLabel(channel.quality)
            if (quality.isNotEmpty()) {
                Spacer(Modifier.width(8.dp))
                QualityBadge(quality)
            }
        }
    }
}

/** A quality label (HD, FHD, 4K) in an outlined badge, readable on any row fill. */
@Composable
internal fun QualityBadge(text: String) {
    val colors = Tsr.colors
    val shape = RoundedCornerShape(4.dp)
    Box(Modifier.border(1.dp, colors.fgSubtle, shape).padding(horizontal = 5.dp)) {
        Text(text, style = Tsr.type.caption, fontWeight = FontWeight.Bold, color = colors.fgMuted, maxLines = 1)
    }
}

@Composable
private fun Mark(@DrawableRes icon: Int, tint: Color) {
    Spacer(Modifier.width(6.dp))
    Icon(painterResource(icon), contentDescription = null, modifier = Modifier.size(14.dp), tint = tint)
}
