// The TV guide (epg area), a port of roku/app/components/screens/GuideScreen: a groups column on
// the left like Live TV (Favorites and Recently watched first), then a grid: a time ruler in
// half-hour slots, the channel column, programme cells sized by duration, a now line, past cells
// dimmed. Only the rows on screen are composed, and only they ask for listings.
//
// Keys in the grid: the D-pad moves, Select plays (airing: live; ended on an archived channel:
// catch-up; otherwise details), Play watches live, Rewind and Fast forward jump a day, Menu opens
// the options ("Jump to now" among them; the last-channel key does it too), Back goes to the
// groups. In the groups: Up and Down pick, Select and Right open, Left the nav rail.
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
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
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
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.tv.material3.Text
import com.philly.tsrustiptv.core.Epg
import com.philly.tsrustiptv.core.EpgGuide
import com.philly.tsrustiptv.core.Kind
import com.philly.tsrustiptv.core.clockText
import com.philly.tsrustiptv.core.ref
import com.philly.tsrustiptv.tv.App
import com.philly.tsrustiptv.tv.R
import com.philly.tsrustiptv.tv.ui.LocalNav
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
    val colors = Tsr.colors
    val layout = Tsr.layout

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
    ScreenHints(*state.hints().toTypedArray())

    val gridFocus = remember { FocusRequester() }
    val groupFocus = remember { FocusRequester() }
    val emptyFocus = remember { FocusRequester() }
    val groupList = rememberLazyListState()

    // Focus goes where the state asks. A wish made while a dialog or the player covers the screen
    // waits until the screen shows again.
    LaunchedEffect(state.focusRequest, active) {
        val wish = state.focusRequest ?: return@LaunchedEffect
        if (!active) return@LaunchedEffect
        if (wish.area == GuideArea.GROUPS && state.groupIdx >= 0 && groupList.layoutInfo.visibleItemsInfo.none { it.index == state.groupIdx }) {
            groupList.scrollToItem(state.groupIdx)
        }
        val target = when (wish.area) {
            GuideArea.GRID -> gridFocus
            GuideArea.GROUPS -> groupFocus
            else -> emptyFocus
        }
        // The target may be composed by the same change that asked for focus: try for a few frames.
        for (attempt in 0 until 5) {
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

    val source = state.source
    val groups = state.groups
    val channels = state.channels
    val view = state.view
    val use24h = state.use24h
    val gridFocused = state.area == GuideArea.GRID

    Box(Modifier.fillMaxSize()) {
        // ---- header: title, source and group, clock, the guide download's status ----
        Row(Modifier.offset(layout.contentX, 25.dp).width(560.dp), verticalAlignment = Alignment.Bottom) {
            Text(stringResource(R.string.nav_guide), style = Tsr.type.headline, color = colors.fg)
            Spacer(Modifier.width(12.dp))
            Text(
                listOfNotNull(source?.name, groups?.getOrNull(state.groupIdx)?.name).joinToString("  ·  "), Modifier.padding(bottom = 3.dp),
                style = Tsr.type.body, color = colors.fgMuted, maxLines = 1, overflow = TextOverflow.Ellipsis,
            )
        }
        Text(
            clockText(view.now, use24h), Modifier.align(Alignment.TopEnd).padding(top = 27.dp, end = layout.safeX),
            style = Tsr.type.title, fontWeight = FontWeight.Medium, color = colors.fg,
        )
        val status = state.status
        if (status.text.isNotEmpty()) {
            Column(Modifier.align(Alignment.TopEnd).padding(top = 51.dp, end = layout.safeX).width(400.dp), horizontalAlignment = Alignment.End) {
                Text(
                    status.text, style = Tsr.type.caption, color = if (status.isError) colors.danger else colors.fgMuted,
                    textAlign = TextAlign.End, maxLines = 2, overflow = TextOverflow.Ellipsis,
                )
                if (status.fraction > 0f && status.fraction < 1f) ProgressBar(status.fraction, Modifier.padding(top = 2.dp).width(100.dp), height = 2.dp)
            }
        }

        // ---- what focus is on ----
        val detail = state.detail()
        Column(Modifier.offset(layout.contentX, 62.dp).width(808.dp)) {
            Text(detail.title, Modifier.width(395.dp), style = Tsr.type.title, color = colors.fg, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(detail.meta, style = Tsr.type.body, color = colors.fgMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Box(Modifier.height(7.dp), contentAlignment = Alignment.CenterStart) {
                if (detail.progress != null) ProgressBar(detail.progress, Modifier.width(160.dp))
            }
            Text(detail.desc, style = Tsr.type.body, color = colors.fgSubtle, maxLines = 2, overflow = TextOverflow.Ellipsis)
        }

        // ---- groups ----
        if (!groups.isNullOrEmpty()) {
            Text(
                stringResource(R.string.guide_groups).uppercase(), Modifier.offset(layout.contentX, 153.dp),
                style = Tsr.type.caption, fontWeight = FontWeight.Bold, color = colors.fgSubtle,
            )
            LazyColumn(
                Modifier
                    .offset(layout.contentX, 176.dp)
                    .size(136.dp, 301.dp)
                    .onKeys(state::groupsKey),
                state = groupList,
                verticalArrangement = Arrangement.spacedBy(3.dp),
            ) {
                itemsIndexed(groups, key = { _, g -> g.key }) { i, g ->
                    val selected = i == state.groupIdx
                    FocusBox(
                        onClick = { state.onGroupSelected(i) },
                        modifier = Modifier.fillMaxWidth().height(31.dp).then(if (selected) Modifier.focusRequester(groupFocus) else Modifier),
                        onMenu = { state.showMenu(false) },
                        fill = true,
                        selected = selected,
                        onFocus = { if (it) state.onGroupFocused(i) },
                    ) { focused ->
                        Text(
                            g.name, Modifier.padding(horizontal = 8.dp), style = Tsr.type.body,
                            fontWeight = if (focused || selected) FontWeight.Medium else FontWeight.Normal,
                            color = if (focused) colors.accentFg else if (selected) colors.fg else colors.fgMuted,
                            maxLines = 1, overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
            }

            // ---- the grid: one focusable; the state knows the row and time of focus ----
            Box(
                Modifier
                    .offset(GuideDims.gridX, 150.dp)
                    .size(GuideDims.gridW, 327.dp)
                    .focusRequester(gridFocus)
                    .onKeys(state::gridKey)
                    .focusRing(
                        onClick = { state.activate(false) },
                        onMenu = { state.showMenu(true) },
                        ring = false,
                        onFocus = { if (it) state.onGridFocused() },
                    ),
            ) {
                if (channels.isNotEmpty()) {
                    // The ruler: the day, then a label and a tick per half hour.
                    Text(
                        dayText(context, view.viewStart, view.now), Modifier.width(GuideDims.chanW).padding(top = 3.dp),
                        style = Tsr.type.caption, fontWeight = FontWeight.Bold, color = colors.fg, maxLines = 1,
                    )
                    for (k in 0 until 4) {
                        val t = view.viewStart + k * Epg.SLOT
                        val x = GuideDims.timeX + GuideDims.width(k * Epg.SLOT)
                        Text(
                            clockText(t, use24h), Modifier.offset(x + 5.dp, 3.dp), style = Tsr.type.caption, fontWeight = FontWeight.Bold,
                            color = if (t + Epg.SLOT <= view.now) colors.fgSubtle else colors.fg, maxLines = 1,
                        )
                        Box(Modifier.offset(x, 17.dp).size(1.dp, 7.dp).background(colors.edge))
                    }
                    Box(Modifier.offset(y = 24.dp).size(GuideDims.gridW, 1.dp).background(colors.edge))

                    var shown = 0
                    for (i in 0 until EpgGuide.ROWS) {
                        val index = state.rowTop + i
                        val channel = channels.getOrNull(index) ?: break
                        shown++
                        key(channel.id) {
                            val channelRef = ref(source?.id ?: "", Kind.LIVE, channel.id)
                            GuideRow(
                                channel = channel,
                                // Read so the star follows the store.
                                favorite = remember(change, channelRef) { app.store.isFavorite(channelRef) },
                                programmes = state.progs[channel.id],
                                view = view,
                                focused = gridFocused && index == state.focusRow,
                                ingesting = state.ingesting,
                                use24h = use24h,
                                modifier = Modifier.offset(y = GuideDims.rulerH + GuideDims.rowH * i),
                            )
                        }
                    }

                    if (view.nowInView) {
                        val x = GuideDims.timeX + GuideDims.width(view.now - view.viewStart)
                        Box(Modifier.offset(x - 3.dp, 12.dp).size(6.dp).background(colors.live))
                        Box(Modifier.offset(x - 1.dp, 15.dp).size(2.dp, 11.dp + GuideDims.rowH * shown - 3.dp).background(colors.live))
                    }
                }
            }
        }

        // ---- loading, empty and error states ----
        if (state.busy.isNotEmpty()) {
            Box(Modifier.offset(GuideDims.gridX, 260.dp).width(GuideDims.gridW), contentAlignment = Alignment.Center) {
                Spinner(text = state.busy)
            }
        }
        val empty = state.empty
        if (empty != null && channels.isEmpty()) {
            Box(
                Modifier
                    .offset(GuideDims.gridX, 200.dp)
                    .width(GuideDims.gridW)
                    .onKeys { key ->
                        when {
                            // Back and Left lead to the groups when there are any.
                            (key.isBackKey || key.isLeftKey) && !groups.isNullOrEmpty() -> {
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
    }
}
