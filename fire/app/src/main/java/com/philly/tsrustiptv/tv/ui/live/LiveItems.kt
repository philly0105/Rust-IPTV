// The top of Live TV (live area): LiveHero, the focused channel in words, and PreviewVideo, its
// preview running at the right, melted into the page.
package com.philly.tsrustiptv.tv.ui.live

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.tv.material3.Icon
import androidx.tv.material3.Text
import com.philly.tsrustiptv.core.Channel
import com.philly.tsrustiptv.core.Live
import com.philly.tsrustiptv.tv.App
import com.philly.tsrustiptv.tv.R
import com.philly.tsrustiptv.tv.player.VideoSurface
import com.philly.tsrustiptv.tv.ui.Tsr
import com.philly.tsrustiptv.tv.ui.meltDown
import com.philly.tsrustiptv.tv.ui.widgets.LiveLine
import com.philly.tsrustiptv.tv.ui.widgets.Spinner

/** The preview: 16:9, from the top right corner, its lower part under the chips. */
private val VideoW = 480.dp
private val VideoH = 270.dp

/**
 * The focused channel: what is on as the title (its name without a guide), then the channel, its
 * group, the times and what is left, then what comes next. A preview that failed says why in the
 * last line, and a locked channel that Select asks for the PIN.
 */
@Composable
internal fun LiveHero(state: LiveState, item: Channel, modifier: Modifier) {
    val colors = Tsr.colors
    val entry = state.nowCache[item.id]
    val now = Live.cachedNow(entry, state.nowSec)
    val next = Live.cachedNext(entry, state.nowSec)
    Column(modifier, verticalArrangement = Arrangement.Bottom) {
        val title = now?.title?.ifEmpty { null } ?: item.name
        var titleLines by remember(title) { mutableIntStateOf(1) }
        Text(
            title, style = Tsr.type.bill(title, 0.64f), color = colors.onImage, maxLines = 2, overflow = TextOverflow.Ellipsis,
            onTextLayout = { titleLines = it.lineCount },
        )
        Spacer(Modifier.height(7.dp))
        val facts = ArrayList<String>()
        if (now != null) facts.add(item.name)
        state.groupNameOf(item).let { if (it.isNotEmpty()) facts.add(it) }
        if (now != null) {
            Live.timeRange(now, state.use24h).let { if (it.isNotEmpty()) facts.add(it) }
            val left = Live.minutesLeft(now, state.nowSec)
            if (left > 0) facts.add(stringResource(R.string.live_min_left, left))
        }
        if (item.archive) {
            facts.add(if (item.archiveDays > 0) stringResource(R.string.live_archive_days, item.archiveDays) else stringResource(R.string.live_archive))
        }
        LiveLine(facts.joinToString(" · "), color = colors.onImageMuted)
        if (now != null && now.desc.isNotEmpty() && titleLines == 1) {
            Text(now.desc, Modifier.padding(top = 3.dp), style = Tsr.type.body, color = colors.onImageMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        Spacer(Modifier.height(4.dp))
        val preview = state.preview
        val hint = state.okHint(item)
        when {
            preview.state == "error" -> Line(preview.message, bold = null, icon = R.drawable.ic_alert, danger = true)
            hint == R.string.live_preview_locked -> Line(stringResource(hint), bold = null, icon = R.drawable.ic_lock)
            next != null -> Line(Live.timeRange(next, state.use24h) + " · " + next.title, bold = stringResource(R.string.live_up_next))
            now == null -> Line(stringResource(if (Live.guideComing(item, entry)) R.string.live_guide_loading else R.string.live_no_guide_body), bold = null)
            else -> Line("", bold = null)
        }
    }
}

/** One quiet line under the facts, led by a word in bold or an icon. */
@Composable
private fun Line(text: String, bold: String?, icon: Int? = null, danger: Boolean = false) {
    val colors = Tsr.colors
    Row(verticalAlignment = Alignment.CenterVertically) {
        if (icon != null) {
            Icon(painterResource(icon), contentDescription = null, modifier = Modifier.size(15.dp), tint = if (danger) colors.danger else colors.onImage)
            Spacer(Modifier.width(7.dp))
        }
        if (bold != null) Text("$bold  ", style = Tsr.type.body, fontWeight = FontWeight.SemiBold, color = colors.onImage, maxLines = 1, softWrap = false)
        Text(text, style = Tsr.type.body, color = if (danger) colors.danger else colors.onImageMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/**
 * The preview at the top right, behind the tab bar: its left side fades into the page towards the
 * words and its foot under the chips. The page's colour is drawn over the video, so the picture
 * itself is never blended. Says which channel plays when focus has moved on to another.
 */
@Composable
internal fun PreviewVideo(state: LiveState, modifier: Modifier) {
    val colors = Tsr.colors
    val wash = Tsr.wash
    val preview = state.preview
    Box(modifier.size(VideoW, VideoH).background(Color.Black)) {
        // The one video surface: only while this screen is on top and a preview runs.
        VideoSurface(App.get().player, Modifier.fillMaxSize())
        Box(
            Modifier
                .fillMaxSize()
                .graphicsLayer()
                .drawWithCache {
                    val color = wash.value
                    val brush = Brush.horizontalGradient(0f to color, 0.1f to color.copy(alpha = 0.86f), 0.42f to color.copy(alpha = 0f))
                    onDrawBehind { drawRect(brush) }
                }
                .meltDown(wash, from = 0.2f),
        )
        if (preview.state == "loading" || preview.state == "buffering") Spinner(Modifier.align(Alignment.Center), size = 32.dp)
        val shown = preview.item
        if (shown != null && shown.id != state.list.items.getOrNull(state.channelFocus)?.id) {
            Text(
                shown.name,
                Modifier.align(Alignment.BottomEnd).padding(end = Tsr.layout.safeX, bottom = VideoH - 188.dp)
                    .background(colors.deep.copy(alpha = 0.78f), RoundedCornerShape(50)).padding(horizontal = 11.dp, vertical = 4.dp),
                style = Tsr.type.caption, fontWeight = FontWeight.SemiBold, color = colors.fg, maxLines = 1,
            )
        }
    }
}
