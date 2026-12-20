// One row of the guide grid: the channel column and the programme cells of the two hours on
// screen (a port of roku/app/components/widgets/GuideRow). It draws only: focus and keys stay with
// GuideScreen, which composes just the rows on screen.
package com.philly.tsrustiptv.tv.ui.guide

import androidx.compose.foundation.background
import androidx.compose.foundation.border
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
import com.philly.tsrustiptv.core.ProgrammeWhen
import com.philly.tsrustiptv.core.clockText
import com.philly.tsrustiptv.tv.R
import com.philly.tsrustiptv.tv.ui.Tsr
import com.philly.tsrustiptv.tv.ui.widgets.LogoPlate

/**
 * The screen's measures in dp, under the tab bar: the context block and the groups column on the
 * left (`sideW`), the details panel above the grid, and the grid down to the footer.
 */
internal object GuideDims {
    val sideW = 160.dp
    val gridX = Tsr.layout.contentX + sideW + 16.dp
    val gridW = Tsr.layout.contentRight - gridX
    val panelH = 120.dp

    /** The top of the grid and of the groups column, level with each other. */
    val gridTop = Tsr.layout.contentTop + panelH + 10.dp
    val gridH = Tsr.layout.contentBottom - gridTop
    val chanW = 176.dp
    val timeX = chanW + 4.dp
    val timeW = gridW - timeX
    val rulerH = 26.dp

    /** [EpgGuide.ROWS] rows of this pitch fit between the ruler and the footer. */
    val rowH = 44.dp
    val cellH = 40.dp
    val cellShape = RoundedCornerShape(6.dp)

    /** On a light theme the logo plate is as white as the surface it sits on: an edge marks it. */
    @Composable
    fun plateEdge(): Modifier = if (Tsr.colors.isLight) Modifier.border(1.dp, Tsr.colors.edge, RoundedCornerShape(4.dp)) else Modifier

    /** How wide a stretch of time is. */
    fun width(seconds: Long): Dp = timeW * (seconds.toFloat() / EpgGuide.SPAN)
}

/** The `focusTime` of a row that does not hold focus: no cell holds it. */
internal const val NO_FOCUS = Long.MIN_VALUE

/**
 * What a row is told of where focus is: the view's focus time for the row holding focus, and one
 * constant for every other row. Left and Right change `view.focusTime` alone, so only the focused
 * row is composed again, and in it only the cell focus left and the one it reached.
 */
internal fun rowFocusTime(focused: Boolean, view: GuideView): Long = if (focused) view.focusTime else NO_FOCUS

/** True for the cell that holds `focusTime`. */
internal fun GuideCell.holds(focusTime: Long): Boolean = s <= focusTime && focusTime < e

/**
 * `cells` are the row's cells over the view (`EpgGuide.viewCells`), `viewStart` and `now` the
 * view's. `loading` means the row's guide isn't here yet. `focusTime` is [rowFocusTime]: the cell
 * holding it is filled with the accent, and the row holding focus marks its channel.
 */
@Composable
internal fun GuideRow(
    channel: Channel,
    favorite: Boolean,
    cells: List<GuideCell>,
    loading: Boolean,
    viewStart: Long,
    now: Long,
    focusTime: Long,
    use24h: Boolean,
    modifier: Modifier = Modifier,
) {
    val colors = Tsr.colors
    val focused = focusTime != NO_FOCUS
    Box(modifier.size(GuideDims.gridW, GuideDims.cellH)) {
        // The channel column: number, logo, name; the focused row is marked with an accent bar.
        Box(Modifier.size(GuideDims.chanW, GuideDims.cellH).clip(GuideDims.cellShape).background(if (focused) colors.selected else colors.surface)) {
            if (focused) Box(Modifier.width(4.dp).fillMaxHeight().background(colors.accent))
            Row(Modifier.fillMaxSize().padding(start = 6.dp, end = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(
                    if (channel.num > 0) channel.num.toString() else "", Modifier.width(26.dp), style = Tsr.type.caption,
                    fontWeight = FontWeight.Medium, color = if (focused) colors.fg else colors.fgSubtle, textAlign = TextAlign.End, maxLines = 1,
                )
                Spacer(Modifier.width(7.dp))
                LogoPlate(channel.logo, channel.name, GuideDims.plateEdge(), width = 50.dp, height = 30.dp)
                Spacer(Modifier.width(8.dp))
                Text(
                    channel.name, Modifier.weight(1f), style = Tsr.type.caption, fontWeight = FontWeight.Medium,
                    color = if (focused) colors.fg else colors.fgMuted, maxLines = 2, overflow = TextOverflow.Ellipsis,
                )
            }
            if (favorite) {
                Icon(painterResource(R.drawable.ic_star), contentDescription = null, modifier = Modifier.align(Alignment.TopEnd).padding(3.dp).size(10.dp), tint = colors.accentText)
            }
        }

        Box(Modifier.offset(x = GuideDims.timeX).size(GuideDims.timeW, GuideDims.cellH)) {
            for (cell in cells) {
                GuideCellBox(cell, channel, viewStart, now, loading, use24h, focused = cell.holds(focusTime))
            }
        }
    }
}

/**
 * One cell. Focused: the accent fill. On now: a raised fill with a progress bar along the bottom.
 * Ended: a faded fill and text. A gap (one cell for a whole run, see [EpgGuide.viewCells]): the
 * background with an outline and one quiet line.
 */
@Composable
private fun GuideCellBox(cell: GuideCell, channel: Channel, viewStart: Long, now: Long, loading: Boolean, use24h: Boolean, focused: Boolean) {
    val width = GuideDims.width(cell.e - cell.s) - 3.dp
    if (width < 2.dp) return
    val colors = Tsr.colors
    val p = cell.p
    val at = p?.let { Epg.whenOf(it, now) }
    val fill = when {
        focused -> colors.accent
        p == null -> null
        at == ProgrammeWhen.NOW -> colors.surface3
        at == ProgrammeWhen.PAST -> colors.surface
        else -> colors.surface2
    }
    val ink = when {
        focused -> colors.accentFg
        p == null || at == ProgrammeWhen.PAST -> colors.fgSubtle
        else -> colors.fg
    }
    val timeInk = when {
        focused -> colors.accentFg
        at == ProgrammeWhen.PAST -> colors.fgSubtle
        else -> colors.fgMuted
    }
    val pad = if (width < 30.dp) 3.dp else 8.dp
    Box(
        Modifier
            .offset(x = GuideDims.width(cell.s - viewStart))
            .size(width, GuideDims.cellH)
            .clip(GuideDims.cellShape)
            .background(fill ?: colors.bg)
            .then(if (fill == null) Modifier.border(1.dp, colors.edge, GuideDims.cellShape) else Modifier),
    ) {
        if (width - pad * 2 >= 12.dp) {
            Column(Modifier.fillMaxSize().padding(horizontal = pad), verticalArrangement = Arrangement.Center) {
                if (p == null) {
                    Text(
                        stringResource(if (loading) R.string.guide_loading else R.string.guide_no_info), style = Tsr.type.caption,
                        color = ink, maxLines = 1, overflow = TextOverflow.Ellipsis,
                    )
                } else {
                    Text(
                        p.title.ifEmpty { stringResource(R.string.guide_untitled) }, style = Tsr.type.body,
                        fontWeight = if (at == ProgrammeWhen.PAST && !focused) FontWeight.Normal else FontWeight.Medium,
                        color = ink, maxLines = 1, overflow = TextOverflow.Ellipsis,
                    )
                    if (width >= 60.dp) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            // A half-hour cell has room for the start only.
                            val range = if (width >= 160.dp) clockText(p.start, use24h) + " – " + clockText(p.stop, use24h) else clockText(p.start, use24h)
                            Text(
                                range, Modifier.weight(1f),
                                style = Tsr.type.caption, color = timeInk, maxLines = 1, overflow = TextOverflow.Ellipsis,
                            )
                            // Catch-up plays this one.
                            if (width >= 80.dp && at != ProgrammeWhen.FUTURE && Epg.canCatchUp(channel, p, now)) {
                                Icon(painterResource(R.drawable.ic_live_catchup), contentDescription = null, modifier = Modifier.size(12.dp), tint = timeInk)
                            }
                        }
                    }
                }
            }
        }
        if (p != null && at == ProgrammeWhen.NOW) {
            val progress = Epg.progress(p, now).toFloat()
            if (progress > 0f) {
                Box(Modifier.align(Alignment.BottomStart).fillMaxWidth(progress).height(3.dp).background(if (focused) colors.accentFg else colors.accent))
            }
        }
    }
}
