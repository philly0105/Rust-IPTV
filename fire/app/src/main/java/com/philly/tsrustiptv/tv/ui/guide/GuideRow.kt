// One row of the guide grid: the channel column and the programme cells of the two hours on
// screen (a port of roku/app/components/widgets/GuideRow). It draws only: focus and keys stay with
// GuideScreen, which composes just the rows on screen.
package com.philly.tsrustiptv.tv.ui.guide

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.tv.material3.Icon
import androidx.tv.material3.Text
import com.philly.tsrustiptv.core.Channel
import com.philly.tsrustiptv.core.Epg
import com.philly.tsrustiptv.core.EpgGuide
import com.philly.tsrustiptv.core.GuideCell
import com.philly.tsrustiptv.core.GuideView
import com.philly.tsrustiptv.core.Programme
import com.philly.tsrustiptv.core.ProgrammeWhen
import com.philly.tsrustiptv.core.clockText
import com.philly.tsrustiptv.tv.R
import com.philly.tsrustiptv.tv.ui.Tsr
import com.philly.tsrustiptv.tv.ui.widgets.LogoPlate

/** The grid's measures in dp: half the Roku channel's pixels. */
internal object GuideDims {
    val gridX = 248.dp
    val gridW = 664.dp
    val chanW = 144.dp
    val timeX = 148.dp
    val timeW = 516.dp
    val rulerH = 26.dp
    val rowH = 43.dp
    val cellH = 40.dp

    /** How wide a stretch of time is. */
    fun width(seconds: Long): Dp = timeW * (seconds.toFloat() / EpgGuide.SPAN)
}

/**
 * `programmes` null means the row's guide isn't loaded yet. `focused` is true for the row holding
 * focus; its cell under `view.focusTime` is filled with the accent.
 */
@Composable
internal fun GuideRow(
    channel: Channel,
    favorite: Boolean,
    programmes: List<Programme>?,
    view: GuideView,
    focused: Boolean,
    ingesting: Boolean,
    use24h: Boolean,
    modifier: Modifier = Modifier,
) {
    val colors = Tsr.colors
    Box(modifier.size(GuideDims.gridW, GuideDims.cellH)) {
        // The channel column: number, logo, name; the focused row is marked with an accent bar.
        Box(Modifier.size(GuideDims.chanW, GuideDims.cellH).clip(RoundedCornerShape(4.dp)).background(if (focused) colors.selected else colors.surface)) {
            if (focused) Box(Modifier.width(3.dp).fillMaxHeight().background(colors.accent))
            Row(Modifier.fillMaxSize().padding(start = 4.dp, end = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(
                    if (channel.num > 0) channel.num.toString() else "", Modifier.width(22.dp), style = Tsr.type.caption,
                    color = if (focused) colors.fg else colors.fgSubtle, textAlign = TextAlign.End, maxLines = 1,
                )
                Spacer(Modifier.width(4.dp))
                LogoPlate(channel.logo, channel.name, width = 44.dp, height = 25.dp)
                Spacer(Modifier.width(6.dp))
                Text(
                    channel.name, Modifier.weight(1f), style = Tsr.type.caption, fontWeight = FontWeight.Medium,
                    color = if (focused) colors.fg else colors.fgMuted, maxLines = 2, overflow = TextOverflow.Ellipsis,
                )
            }
            if (favorite) {
                Icon(painterResource(R.drawable.ic_star), contentDescription = null, modifier = Modifier.align(Alignment.TopEnd).padding(3.dp).size(10.dp), tint = colors.accent)
            }
        }

        val cells = remember(programmes, view.viewStart, view.tz) { EpgGuide.viewCells(view, programmes) }
        // While the guide downloads, a row without programmes is still waiting for them.
        val loading = programmes == null || (ingesting && programmes.isEmpty())
        Box(Modifier.offset(x = GuideDims.timeX).size(GuideDims.timeW, GuideDims.cellH)) {
            for (cell in cells) {
                GuideCellBox(
                    cell, channel, view, loading, use24h,
                    focused = focused && cell.s <= view.focusTime && view.focusTime < cell.e,
                )
            }
        }
    }
}

@Composable
private fun GuideCellBox(cell: GuideCell, channel: Channel, view: GuideView, loading: Boolean, use24h: Boolean, focused: Boolean) {
    val width = GuideDims.width(cell.e - cell.s) - 2.dp
    if (width < 2.dp) return
    val colors = Tsr.colors
    val p = cell.p
    val at = p?.let { Epg.whenOf(it, view.now) }
    val dim = at == null || at == ProgrammeWhen.PAST
    val fill = when {
        focused -> colors.accent
        at == ProgrammeWhen.NOW -> colors.surface3
        dim -> colors.surface
        else -> colors.surface2
    }
    val ink = when {
        focused -> colors.accentFg
        dim -> colors.fgSubtle
        else -> colors.fg
    }
    val timeInk = when {
        focused -> colors.accentFg
        dim -> colors.fgSubtle
        else -> colors.fgMuted
    }
    val pad = if (width < 30.dp) 3.dp else 7.dp
    Box(
        Modifier
            .offset(x = GuideDims.width(cell.s - view.viewStart))
            .size(width, GuideDims.cellH)
            .clip(RoundedCornerShape(4.dp))
            .background(fill),
    ) {
        if (width - pad * 2 >= 12.dp) {
            val title = when {
                p == null -> stringResource(if (loading) R.string.guide_loading else R.string.guide_no_info)
                p.title.isEmpty() -> stringResource(R.string.guide_untitled)
                else -> p.title
            }
            Column(Modifier.fillMaxSize().padding(horizontal = pad), verticalArrangement = Arrangement.Center) {
                Text(title, style = Tsr.type.body, fontWeight = FontWeight.Medium, color = ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (p != null && width >= 55.dp) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(
                            clockText(p.start, use24h) + " – " + clockText(p.stop, use24h), Modifier.weight(1f),
                            style = Tsr.type.caption, color = timeInk, maxLines = 1, overflow = TextOverflow.Ellipsis,
                        )
                        // Catch-up plays this one.
                        if (width >= 75.dp && at != ProgrammeWhen.FUTURE && Epg.canCatchUp(channel, p, view.now)) {
                            Icon(painterResource(R.drawable.ic_play), contentDescription = null, modifier = Modifier.size(11.dp), tint = timeInk)
                        }
                    }
                }
            }
        }
        if (p != null && at == ProgrammeWhen.NOW) {
            val progress = Epg.progress(p, view.now).toFloat()
            if (progress > 0f) {
                Box(Modifier.align(Alignment.BottomStart).fillMaxWidth(progress).height(2.dp).background(if (focused) colors.accentFg else colors.accent))
            }
        }
    }
}
