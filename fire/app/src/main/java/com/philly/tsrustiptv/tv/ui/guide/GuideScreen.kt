// The TV guide (epg area), a port of roku/app/components/screens/GuideScreen, under the tab bar:
// on the left the source and open group, then the groups (Favorites and Recently watched first);
// on the right a details panel for what focus is on, then the grid: a time ruler in half-hour
// slots, the channel column, programme cells sized by duration, a now line, past cells faded, a
// run of no guide data as one quiet cell. Only the rows on screen are composed, and only they ask
// for listings.
//
// Keys in the grid: the D-pad moves (a run of no data is one stop; Up on the top row goes to the
// tab bar), Select plays (airing: live; ended on an archived channel: catch-up; otherwise
// details), Play watches live, Rewind and Fast forward jump a day, Menu opens the options ("Jump
// to now" among them; the last-channel key does it too), Back goes to the groups. In the groups:
// Up and Down pick (Up from the first goes to the tab bar), Select and Right open, Back goes to
// the tab bar.
//
// The grid is one focusable: GuideState keeps the row and time of focus and the grid paints the
// focused cell, so moving through thousands of channels never builds or focuses new elements.
package com.philly.tsrustiptv.tv.ui.guide

import androidx.compose.foundation.background
import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.tv.material3.Icon
import androidx.tv.material3.Text
import com.philly.tsrustiptv.core.Epg
import com.philly.tsrustiptv.core.EpgGuide
import com.philly.tsrustiptv.core.Kind
import com.philly.tsrustiptv.core.ProgrammeWhen
import com.philly.tsrustiptv.core.clockText
import com.philly.tsrustiptv.core.localDay
import com.philly.tsrustiptv.core.ref
import com.philly.tsrustiptv.tv.App
import com.philly.tsrustiptv.tv.R
import com.philly.tsrustiptv.tv.ui.LocalNav
import com.philly.tsrustiptv.tv.ui.LocalScreen
import com.philly.tsrustiptv.tv.ui.LocalScreenActive
import com.philly.tsrustiptv.tv.ui.OnResult
import com.philly.tsrustiptv.tv.ui.PlayerResult
import com.philly.tsrustiptv.tv.ui.ScreenHints
import com.philly.tsrustiptv.tv.ui.Tsr
import com.philly.tsrustiptv.tv.ui.dayText
import com.philly.tsrustiptv.tv.ui.isBackKey
import com.philly.tsrustiptv.tv.ui.isLeftKey
import com.philly.tsrustiptv.tv.ui.isMenuKey
import com.philly.tsrustiptv.tv.ui.isRepeat
import com.philly.tsrustiptv.tv.ui.onKeys
import com.philly.tsrustiptv.tv.ui.widgets.EmptyState
import com.philly.tsrustiptv.tv.ui.widgets.FocusBox
import com.philly.tsrustiptv.tv.ui.widgets.LogoPlate
import com.philly.tsrustiptv.tv.ui.widgets.ProgressBar
import com.philly.tsrustiptv.tv.ui.widgets.Spinner
import com.philly.tsrustiptv.tv.ui.widgets.focusRing
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.drop

@Composable
fun GuideScreen() {
    val app = App.get()
    val nav = LocalNav.current
    val context = LocalContext.current
    val active = LocalScreenActive.current
    val scope = rememberCoroutineScope()
    val state = remember { GuideState(app, nav, context, scope) }
    val change by app.store.changes.collectAsState()
    val sourcesChanged by app.store.sourcesChanged.collectAsState()

    LaunchedEffect(Unit) { state.start() }
    LaunchedEffect(active) {
        state.onActive(active)
        while (active) {
            delay(30_000)
            state.onClock()
        }
    }
    // The first value is an ingest that ended before this screen opened.
    LaunchedEffect(Unit) { app.epg.progress.drop(1).collect { if (it != null) state.onEpgProgress(it) } }
    LaunchedEffect(change) { state.onStoreChanged(change.section) }
    LaunchedEffect(sourcesChanged) { state.onSourcesChanged() }
    OnResult { result -> (result.value as? PlayerResult)?.item?.let { state.focusPlayed(it.id) } }

    val gridFocus = remember { FocusRequester() }
    val groupFocus = remember { FocusRequester() }
    val emptyFocus = remember { FocusRequester() }
    val groupList = rememberLazyListState()

    // Focus goes where the state asks. A wish made while a dialog or the player covers the screen,
    // or while the nav rail holds focus, waits until the screen has it again.
    val railOpen = LocalScreen.current.railOpen
    LaunchedEffect(state.focusRequest, active, railOpen) {
        val wish = state.focusRequest ?: return@LaunchedEffect
        if (!active || railOpen) return@LaunchedEffect
        val target = when (wish.area) {
            GuideArea.GRID -> gridFocus
            GuideArea.GROUPS -> groupFocus
            else -> emptyFocus
        }
        // The target may be composed by the same change that asked for focus: try for a few frames.
        for (attempt in 0 until 5) {
            // The selected group must be composed to take focus. Checked on each try: after a reload
            // the column comes back with the new list, and its layout lags a frame behind.
            if (wish.area == GuideArea.GROUPS && state.groupIdx >= 0 && groupList.layoutInfo.visibleItemsInfo.none { it.index == state.groupIdx }) {
                groupList.scrollToItem(state.groupIdx)
            }
            val done = try {
                target.requestFocus()
            } catch (e: IllegalStateException) {
                false
            }
            if (done) break
            withFrameNanos { }
        }
        state.focusHandled(wish)
    }

    // Each part reads only what it shows, so a key press redraws that part alone.
    GuideHints(state)
    Box(Modifier.fillMaxSize()) {
        GuideContext(state)
        GuideDetailPanel(state)
        if (!state.groups.isNullOrEmpty()) {
            GuideGroups(state, groupList, groupFocus)
            GuideGrid(state, gridFocus, change.stamp)
        }
        GuideOverlays(state, emptyFocus)
    }
}

@Composable
private fun GuideHints(state: GuideState) {
    ScreenHints(*state.hints().toTypedArray())
}

/**
 * Left of the details panel: the source, the open group and its size, and the guide download's
 * status. The tab bar above has the clock.
 */
@Composable
private fun GuideContext(state: GuideState) {
    val colors = Tsr.colors
    val source = state.source ?: return
    val group = state.groups?.getOrNull(state.groupIdx)
    Column(Modifier.offset(Tsr.layout.contentX, Tsr.layout.contentTop).size(GuideDims.sideW, GuideDims.panelH).padding(top = 10.dp)) {
        Text(source.name, style = Tsr.type.caption, fontWeight = FontWeight.Bold, color = colors.fgSubtle, maxLines = 1, overflow = TextOverflow.Ellipsis)
        if (group != null) {
            Text(group.name, Modifier.padding(top = 2.dp), style = Tsr.type.title, color = colors.fg, maxLines = 2, overflow = TextOverflow.Ellipsis)
            if (state.channels.isNotEmpty()) {
                Text(state.countText(state.channels.size), style = Tsr.type.caption, color = colors.fgMuted, maxLines = 1)
            }
        }
        Spacer(Modifier.weight(1f))
        val status = state.status
        if (status.text.isNotEmpty()) {
            Text(
                status.text, style = Tsr.type.caption, color = if (status.isError) colors.danger else colors.fgMuted,
                maxLines = 2, overflow = TextOverflow.Ellipsis,
            )
            if (status.fraction > 0f && status.fraction < 1f) ProgressBar(status.fraction, Modifier.padding(top = 3.dp).width(GuideDims.sideW - 40.dp), height = 3.dp)
        }
    }
}

/**
 * The grid's focused cell, above the grid: a programme (its channel's logo, title, catch-up, time,
 * how far it is from now with a progress bar while it airs, description) or a gap.
 */
@Composable
private fun GuideDetailPanel(state: GuideState) {
    val colors = Tsr.colors
    val detail = state.detail() ?: return
    Row(
        Modifier
            .offset(GuideDims.gridX, Tsr.layout.contentTop)
            .size(GuideDims.gridW, GuideDims.panelH)
            .clip(RoundedCornerShape(Tsr.layout.radius))
            .background(colors.surface)
            .padding(horizontal = 16.dp, vertical = 12.dp),
    ) {
        val ch = detail.channel
        Column(Modifier.width(96.dp)) {
            LogoPlate(ch.logo, ch.name, GuideDims.plateEdge(), width = 96.dp, height = 54.dp)
            // A gap's title is already the channel's name.
            if (detail.title != ch.name) {
                Text(
                    if (ch.num > 0) "${ch.num}  ${ch.name}" else ch.name, Modifier.padding(top = 6.dp), style = Tsr.type.caption,
                    color = colors.fgMuted, maxLines = 2, overflow = TextOverflow.Ellipsis,
                )
            }
        }
        Spacer(Modifier.width(18.dp))
        Column(Modifier.weight(1f)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(detail.title, Modifier.weight(1f, fill = false), style = Tsr.type.headline, color = colors.fg, maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (detail.catchUp) CatchUpChip(Modifier.padding(start = 12.dp))
            }
            Row(Modifier.padding(top = 2.dp).height(22.dp), verticalAlignment = Alignment.CenterVertically) {
                if (detail.time.isNotEmpty()) Text(detail.time, style = Tsr.type.body, color = colors.fgMuted, maxLines = 1)
                if (detail.progress != null) {
                    ProgressBar(detail.progress, Modifier.padding(horizontal = 12.dp).width(96.dp), height = 4.dp)
                } else if (detail.time.isNotEmpty() && detail.status.isNotEmpty()) {
                    Text("  ·  ", style = Tsr.type.body, color = colors.fgSubtle)
                }
                if (detail.status.isNotEmpty()) {
                    Text(
                        detail.status, Modifier.weight(1f, fill = false), style = Tsr.type.body,
                        fontWeight = if (detail.at == ProgrammeWhen.NOW) FontWeight.Medium else FontWeight.Normal,
                        color = when (detail.at) {
                            ProgrammeWhen.NOW -> colors.accentText
                            ProgrammeWhen.PAST -> colors.fgSubtle
                            else -> colors.fgMuted
                        },
                        maxLines = 1, overflow = TextOverflow.Ellipsis,
                    )
                }
            }
            if (detail.desc.isNotEmpty()) {
                Text(detail.desc, Modifier.padding(top = 6.dp), style = Tsr.type.body, color = colors.fgMuted, maxLines = 2, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}

/** "Catch-up" with its mark: the programme can be played from its start. */
@Composable
private fun CatchUpChip(modifier: Modifier = Modifier) {
    val colors = Tsr.colors
    Row(
        modifier.clip(RoundedCornerShape(50)).background(colors.surface3).padding(start = 8.dp, end = 10.dp, top = 3.dp, bottom = 3.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(painterResource(R.drawable.ic_live_catchup), contentDescription = null, modifier = Modifier.size(14.dp), tint = colors.accentText)
        Spacer(Modifier.width(5.dp))
        Text(stringResource(R.string.guide_catchup), style = Tsr.type.caption, fontWeight = FontWeight.Medium, color = colors.fg, maxLines = 1)
    }
}

/**
 * The groups, level with the grid's top so Up from either reaches the tab bar. The open group is
 * marked with the selected fill and an accent bar; the focused one with the accent fill.
 */
@Composable
private fun GuideGroups(state: GuideState, list: LazyListState, selectedFocus: FocusRequester) {
    val colors = Tsr.colors
    val groups = state.groups ?: return
    LazyColumn(
        Modifier
            .offset(Tsr.layout.contentX, GuideDims.gridTop)
            .size(GuideDims.sideW, GuideDims.gridH)
            .onKeys(state::groupsKey)
            // The focus search from the grid sees the column as one box, level with the grid, never
            // a part-scrolled row above it.
            .focusGroup(),
        state = list,
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        itemsIndexed(groups, key = { _, g -> g.key }) { i, g ->
            val selected = i == state.groupIdx
            FocusBox(
                onClick = { state.onGroupSelected(i) },
                modifier = Modifier.fillMaxWidth().height(32.dp).then(if (selected) Modifier.focusRequester(selectedFocus) else Modifier),
                onMenu = { state.showMenu(false) },
                fill = true,
                selected = selected,
                onFocus = { if (it) state.onGroupFocused(i) },
            ) { focused ->
                if (selected && !focused) Box(Modifier.align(Alignment.CenterStart).size(3.dp, 16.dp).background(colors.accent))
                Text(
                    g.name, Modifier.padding(horizontal = 10.dp), style = Tsr.type.body,
                    fontWeight = if (focused || selected) FontWeight.Medium else FontWeight.Normal,
                    color = if (focused) colors.accentFg else if (selected) colors.fg else colors.fgMuted,
                    maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

/**
 * The grid: one focusable; the state knows the row and time of focus. `storeStamp` changes with
 * the store, so the favorite stars follow it.
 */
@Composable
private fun GuideGrid(state: GuideState, focus: FocusRequester, storeStamp: Long) {
    val app = App.get()
    val context = LocalContext.current
    val colors = Tsr.colors
    val channels = state.channels
    val view = state.view
    val use24h = state.use24h
    val sourceId = state.source?.id ?: ""
    Box(
        Modifier
            .offset(GuideDims.gridX, GuideDims.gridTop)
            .size(GuideDims.gridW, GuideDims.gridH)
            .focusRequester(focus)
            .onKeys(state::gridKey)
            .focusRing(
                onClick = { state.activate(false) },
                onMenu = { state.showMenu(true) },
                ring = false,
                onFocus = { if (it) state.onGridFocused() },
            ),
    ) {
        if (channels.isEmpty()) return@Box
        // The ruler: the day over the channel column (in the accent when it isn't today, after
        // Rewind or Fast forward), then a label and a tick per half hour.
        val today = localDay(view.viewStart) == localDay(view.now)
        Text(
            dayText(context, view.viewStart, view.now), Modifier.width(GuideDims.chanW).padding(start = 6.dp, top = 2.dp),
            style = Tsr.type.caption, fontWeight = FontWeight.Bold, color = if (today) colors.fg else colors.accentText, maxLines = 1,
        )
        for (k in 0 until 4) {
            val t = view.viewStart + k * Epg.SLOT
            val x = GuideDims.timeX + GuideDims.width(k * Epg.SLOT)
            Text(
                clockText(t, use24h), Modifier.offset(x + 6.dp, 2.dp), style = Tsr.type.caption, fontWeight = FontWeight.Bold,
                color = if (t + Epg.SLOT <= view.now) colors.fgSubtle else colors.fg, maxLines = 1,
            )
            Box(Modifier.offset(x, 17.dp).size(1.dp, 6.dp).background(colors.edge))
        }
        Box(Modifier.offset(x = GuideDims.timeX, y = 23.dp).size(GuideDims.timeW, 1.dp).background(colors.edge))

        // The now line, behind the cells so it never crosses their text: it shows on the ruler and
        // between rows, and an airing programme's progress bar marks it inside its cell.
        val first = state.rowTop
        val last = minOf(first + EpgGuide.ROWS, channels.size) - 1
        if (view.nowInView) {
            val x = GuideDims.timeX + GuideDims.width(view.now - view.viewStart)
            // A dot on the ruler's line, under the time labels, then down to the last row's bottom.
            val bottom = GuideDims.rulerH + GuideDims.rowH * (last - first) + GuideDims.cellH
            Box(Modifier.offset(x - 4.dp, 19.dp).size(8.dp).clip(CircleShape).background(colors.live))
            Box(Modifier.offset(x - 1.dp, 23.dp).size(2.dp, bottom - 23.dp).background(colors.live))
        }

        // Only the rows on screen; a row keeps its composition while it scrolls.
        val gridFocused = state.area == GuideArea.GRID
        for (index in first..last) {
            val channel = channels[index]
            key(channel.id) {
                val channelRef = ref(sourceId, Kind.LIVE, channel.id)
                // Null while the row's guide isn't loaded yet.
                val programmes = state.progs[channel.id]
                GuideRow(
                    channel = channel,
                    favorite = remember(storeStamp, channelRef) { app.store.isFavorite(channelRef) },
                    cells = remember(programmes, view.viewStart, view.tz) { EpgGuide.viewCells(view, programmes) },
                    // While the guide downloads, a row without programmes is still waiting for them.
                    loading = programmes == null || (state.ingesting && programmes.isEmpty()),
                    viewStart = view.viewStart,
                    now = view.now,
                    focusTime = rowFocusTime(gridFocused && index == state.focusRow, view),
                    use24h = use24h,
                    modifier = Modifier.offset(y = GuideDims.rulerH + GuideDims.rowH * (index - first)),
                )
            }
        }
    }
}

/**
 * Loading, empty and error states over the grid's place, or over the whole width while there are no
 * groups to show beside them.
 */
@Composable
private fun GuideOverlays(state: GuideState, emptyFocus: FocusRequester) {
    val hasGroups = !state.groups.isNullOrEmpty()
    val x = if (hasGroups) GuideDims.gridX else Tsr.layout.contentX
    val w = if (hasGroups) GuideDims.gridW else Tsr.layout.contentRight - Tsr.layout.contentX
    if (state.busy.isNotEmpty()) {
        Box(Modifier.offset(x, GuideDims.gridTop + 100.dp).width(w), contentAlignment = Alignment.Center) {
            Spinner(text = state.busy)
        }
    }
    val empty = state.empty
    if (empty == null || state.channels.isNotEmpty()) return
    Box(
        Modifier
            .offset(x, if (hasGroups) GuideDims.gridTop + 40.dp else Tsr.layout.contentTop + 100.dp)
            .width(w)
            .onKeys { key ->
                when {
                    // Back and Left lead to the groups when there are any.
                    (key.isBackKey || key.isLeftKey) && hasGroups -> {
                        if (!key.isRepeat) state.toGroups()
                        true
                    }
                    key.isMenuKey -> {
                        if (!key.isRepeat) state.showMenu(false)
                        true
                    }
                    else -> false
                }
            }
            .onFocusChanged { if (it.hasFocus) state.onEmptyFocused() }
            .focusRequester(emptyFocus)
            .focusGroup(),
        contentAlignment = Alignment.TopCenter,
    ) {
        EmptyState(
            empty.title,
            message = empty.message,
            icon = if (empty.isError) R.drawable.ic_alert else R.drawable.ic_guide,
            actionLabel = empty.actionLabel,
            onAction = state::onEmptyAction,
        )
    }
}
