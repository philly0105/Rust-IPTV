// One row of the guide grid: the channel column and the programme cells of the two hours on
// screen (a port of roku/app/components/widgets/GuideRow). It draws only: focus and keys stay with
// GuideScreen, which composes just the rows on screen.
package com.philly.tsrustiptv.tv.ui.guide

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.tv.material3.Icon
import androidx.tv.material3.Text
import com.philly.tsrustiptv.core.Channel
import com.philly.tsrustiptv.core.Epg
import com.philly.tsrustiptv.core.EpgGuide
import com.philly.tsrustiptv.core.GuideCell
import com.philly.tsrustiptv.core.GuideView
import com.philly.tsrustiptv.core.ProgrammeWhen
import com.philly.tsrustiptv.tv.R
import com.philly.tsrustiptv.tv.ui.Tsr
import com.philly.tsrustiptv.tv.ui.widgets.LogoPlate

/**
 * The screen's measures in dp: the words at the top end at `wordsBottom`, the groups lie under them
 * on the foot of the picture, and the grid takes the full width down to the footer.
 */
internal object GuideDims {
    val artH = 270.dp
    val wordsBottom = 178.dp
    val chipsY = 186.dp
    val gridX = Tsr.layout.contentX
    val gridW = Tsr.layout.contentRight - gridX
    val gridTop = 234.dp
    val gridH = Tsr.layout.contentBottom + 4.dp - gridTop
    val chanW = 172.dp
    val timeX = chanW + 4.dp
    val timeW = gridW - timeX
    val rulerH = 24.dp

    /** [EpgGuide.ROWS] rows of this pitch fit between the ruler and the footer. */
    val rowH = 40.dp
    val cellH = 37.dp
    val cellShape = RoundedCornerShape(8.dp)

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
 * holding it is pale with dark text, and the row holding focus lights its channel.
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
    modifier: Modifier = Modifier,
) {
    val colors = Tsr.colors
    val focused = focusTime != NO_FOCUS
    Box(modifier.size(GuideDims.gridW, GuideDims.cellH)) {
        // The channel column: logo, name, number; the focused row's is lit.
        Row(
            Modifier.size(GuideDims.chanW, GuideDims.cellH).clip(GuideDims.cellShape).background(if (focused) colors.selected else Color.Transparent).padding(horizontal = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            LogoPlate(channel.logo, channel.name, width = 44.dp, height = 28.dp)
            Spacer(Modifier.width(9.dp))
            Text(
                channel.name, Modifier.weight(1f), style = Tsr.type.caption.copy(lineHeight = 15.sp), fontWeight = FontWeight.Medium,
                color = if (focused) colors.fg else colors.fgMuted, maxLines = 2, overflow = TextOverflow.Ellipsis,
            )
            if (favorite) Icon(painterResource(R.drawable.ic_star), contentDescription = null, modifier = Modifier.padding(start = 4.dp).size(11.dp), tint = colors.fg)
            if (channel.num > 0) Text(channel.num.toString(), Modifier.padding(start = 6.dp), style = Tsr.type.caption, color = colors.fgSubtle, maxLines = 1)
        }

        Box(Modifier.offset(x = GuideDims.timeX).size(GuideDims.timeW, GuideDims.cellH)) {
            for (cell in cells) {
                GuideCellBox(cell, channel, viewStart, now, loading, focused = cell.holds(focusTime))
            }
        }
    }
}

/**
 * One cell: the title on one line, as the ruler and the words at the top say the times. Focused:
 * pale with dark text. On now: a step lighter, with how far it is along its foot. Ended: no fill,
 * quiet text. A gap (one cell for a whole run, see [EpgGuide.viewCells]): an outline and one quiet line.
 */
@Composable
private fun GuideCellBox(cell: GuideCell, channel: Channel, viewStart: Long, now: Long, loading: Boolean, focused: Boolean) {
    val width = GuideDims.width(cell.e - cell.s) - 3.dp
    if (width < 2.dp) return
    val colors = Tsr.colors
    val p = cell.p
    val at = p?.let { Epg.whenOf(it, now) }
    val fill = when {
        focused -> colors.accent
        p == null -> Color.Transparent
        at == ProgrammeWhen.NOW -> colors.surface3
        at == ProgrammeWhen.PAST -> colors.surface2.copy(alpha = 0.45f)
        else -> colors.surface2
    }
    val ink = when {
        focused -> colors.accentFg
        p == null || at == ProgrammeWhen.PAST -> colors.fgSubtle
        else -> colors.fg
    }
    val pad = if (width < 30.dp) 3.dp else 10.dp
    Box(
        Modifier
            .offset(x = GuideDims.width(cell.s - viewStart))
            .size(width, GuideDims.cellH)
            .clip(GuideDims.cellShape)
            .background(fill)
            .then(if (p == null && !focused) Modifier.border(1.dp, colors.edge, GuideDims.cellShape) else Modifier),
    ) {
        if (width - pad * 2 >= 12.dp) {
            Row(Modifier.fillMaxSize().padding(horizontal = pad), verticalAlignment = Alignment.CenterVertically) {
                if (p == null) {
                    Text(
                        stringResource(if (loading) R.string.guide_loading else R.string.guide_no_info), style = Tsr.type.caption,
                        color = ink, maxLines = 1, overflow = TextOverflow.Ellipsis,
                    )
                } else {
                    Text(
                        p.title.ifEmpty { stringResource(R.string.guide_untitled) }, Modifier.weight(1f), style = Tsr.type.body,
                        fontWeight = if (at == ProgrammeWhen.PAST && !focused) FontWeight.Normal else FontWeight.Medium,
                        color = ink, maxLines = 1, overflow = TextOverflow.Ellipsis,
                    )
                    // Catch-up plays this one.
                    if (width >= 80.dp && at != ProgrammeWhen.FUTURE && Epg.canCatchUp(channel, p, now)) {
                        Icon(painterResource(R.drawable.ic_live_catchup), contentDescription = null, modifier = Modifier.padding(start = 5.dp).size(12.dp), tint = ink)
                    }
                }
            }
        }
        if (p != null && at == ProgrammeWhen.NOW) {
            val progress = Epg.progress(p, now).toFloat()
            if (progress > 0f) {
                Box(Modifier.align(Alignment.BottomStart).fillMaxWidth(progress).height(2.5.dp).background(if (focused) colors.accentFg else colors.fg.copy(alpha = 0.85f)))
            }
        }
    }
}
