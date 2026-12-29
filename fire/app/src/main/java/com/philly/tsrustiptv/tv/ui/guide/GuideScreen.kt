// The TV guide (epg area), under the tab bar: at the top the programme focus is on, over its
// channel's own colour; the groups as a row of chips (Favorites and Recently watched first); and
// the grid across the whole width: a time ruler in half-hour slots, the channel column, programme
// cells sized by duration, the now line, past cells faded, a run of no guide data as one quiet
// cell. Only the rows on screen are composed, and only they ask for listings.
//
// Keys in the grid: the D-pad moves (a run of no data is one stop; Up on the top row goes to the
// groups), Select plays (airing: live; ended on an archived channel: catch-up; otherwise
// details), Play watches live, Rewind and Fast forward jump a day, Menu opens the options ("Jump
// to now" among them; the last-channel key does it too), Back goes to the groups. In the groups:
// Left and Right pick, Select and Down open, Up and Back go to the tab bar.
//
// The grid is one focusable: GuideState keeps the row and time of focus and the grid paints the
// focused cell, so moving through thousands of channels never builds or focuses new elements.
package com.philly.tsrustiptv.tv.ui.guide

import androidx.compose.foundation.background
import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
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
import androidx.compose.ui.text.style.TextAlign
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
import com.philly.tsrustiptv.tv.ui.isMenuKey
import com.philly.tsrustiptv.tv.ui.isRepeat
import com.philly.tsrustiptv.tv.ui.isUpKey
import com.philly.tsrustiptv.tv.ui.onKeys
import com.philly.tsrustiptv.tv.ui.widgets.Art
import com.philly.tsrustiptv.tv.ui.widgets.ArtKind
import com.philly.tsrustiptv.tv.ui.widgets.ChipGap
import com.philly.tsrustiptv.tv.ui.widgets.EmptyState
import com.philly.tsrustiptv.tv.ui.widgets.GroupChip
import com.philly.tsrustiptv.tv.ui.widgets.HERO_REST_MS
import com.philly.tsrustiptv.tv.ui.widgets.HeroArt
import com.philly.tsrustiptv.tv.ui.widgets.LiveLine
import com.philly.tsrustiptv.tv.ui.widgets.ProgressBar
import com.philly.tsrustiptv.tv.ui.widgets.ROOM_REST_MS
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
            // the row comes back with the new list, and its layout lags a frame behind.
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
        GuideHero(state)
        GuideStatusLine(state)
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
 * The grid's focused cell at the top: a programme (its title, channel, time and how far it is from
 * now, its description) or a gap, over the channel's own card.
 */
@Composable
private fun GuideHero(state: GuideState) {
    val colors = Tsr.colors
    val detail = state.detail()
    val channel = detail?.channel ?: state.focusChannel
    HeroArt(channel?.let { Art(it.logo, it.name, ArtKind.CHANNEL) }, GuideDims.artH, restMs = HERO_REST_MS, roomRestMs = ROOM_REST_MS)
    if (detail == null) return
    Column(
        Modifier.offset(Tsr.layout.contentX, Tsr.layout.contentTop).size(620.dp, GuideDims.wordsBottom - Tsr.layout.contentTop),
        verticalArrangement = Arrangement.Bottom,
    ) {
        Text(detail.title, style = Tsr.type.bill(detail.title, 0.6f), color = colors.onImage, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Spacer(Modifier.height(6.dp))
        // A gap's title is already the channel's name.
        val facts = listOf(if (detail.title != detail.channel.name) detail.channel.name else "", detail.time, detail.status).filter { it.isNotEmpty() }.joinToString(" · ")
        Row(verticalAlignment = Alignment.CenterVertically) {
            if (detail.at == ProgrammeWhen.NOW) {
                LiveLine(facts, Modifier.weight(1f, fill = false), color = colors.onImageMuted)
            } else {
                Text(facts, Modifier.weight(1f, fill = false), style = Tsr.type.body, color = colors.onImageMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            if (detail.catchUp) CatchUpChip(Modifier.padding(start = 10.dp))
        }
        if (detail.desc.isNotEmpty()) {
            Text(detail.desc, Modifier.padding(top = 4.dp), style = Tsr.type.body, color = colors.onImageMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

/** At the right over the grid: the guide download's status while it runs, else the source and how many channels the group has. */
@Composable
private fun GuideStatusLine(state: GuideState) {
    val colors = Tsr.colors
    val source = state.source ?: return
    val status = state.status
    Column(
        Modifier.offset(Tsr.layout.contentRight - 230.dp, Tsr.layout.contentTop).size(230.dp, GuideDims.wordsBottom - Tsr.layout.contentTop),
        horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.Bottom,
    ) {
        if (status.text.isNotEmpty()) {
            Text(
                status.text, style = Tsr.type.caption, color = if (status.isError) colors.danger else colors.onImageMuted,
                textAlign = TextAlign.End, maxLines = 3, overflow = TextOverflow.Ellipsis,
            )
            if (status.fraction > 0f && status.fraction < 1f) ProgressBar(status.fraction, Modifier.padding(top = 5.dp).width(140.dp), height = 3.dp)
        } else {
            val count = if (state.channels.isEmpty()) "" else state.countText(state.channels.size)
            Text(
                listOf(source.name, count).filter { it.isNotEmpty() }.joinToString(" · "), style = Tsr.type.caption,
                color = colors.onImageMuted, maxLines = 1, overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

/** "Catch-up" with its mark: the programme can be played from its start. */
@Composable
private fun CatchUpChip(modifier: Modifier = Modifier) {
    val colors = Tsr.colors
    Row(
        modifier.clip(RoundedCornerShape(50)).background(colors.deep.copy(alpha = 0.78f)).padding(start = 8.dp, end = 10.dp, top = 2.dp, bottom = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(painterResource(R.drawable.ic_live_catchup), contentDescription = null, modifier = Modifier.size(13.dp), tint = colors.fg)
        Spacer(Modifier.width(5.dp))
        Text(stringResource(R.string.guide_catchup), style = Tsr.type.caption, fontWeight = FontWeight.Medium, color = colors.fg, maxLines = 1)
    }
}

/** The groups as chips over the grid, the open one pale. */
@Composable
private fun GuideGroups(state: GuideState, list: LazyListState, selectedFocus: FocusRequester) {
    val groups = state.groups ?: return
    LazyRow(
        Modifier.offset(y = GuideDims.chipsY).fillMaxWidth().onKeys(state::groupsKey).focusGroup(),
        state = list,
        horizontalArrangement = Arrangement.spacedBy(ChipGap),
        contentPadding = PaddingValues(horizontal = Tsr.layout.contentX),
    ) {
        itemsIndexed(groups, key = { _, g -> g.key }) { i, g ->
            val selected = i == state.groupIdx
            GroupChip(
                g.name,
                onClick = { state.onGroupSelected(i) },
                modifier = if (selected) Modifier.focusRequester(selectedFocus) else Modifier,
                current = selected,
                icon = when (g.kind) {
                    "fav" -> R.drawable.ic_star
                    "recent" -> R.drawable.ic_restart
                    else -> null
                },
                onMenu = { state.showMenu(false) },
                onFocus = { if (it) state.onGroupFocused(i) },
            )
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
        // The ruler: the day over the channel column (a pill when it isn't today, after Rewind or
        // Fast forward), then a label per half hour.
        val today = localDay(view.viewStart) == localDay(view.now)
        Text(
            dayText(context, view.viewStart, view.now),
            Modifier.offset(x = 4.dp, y = 1.dp)
                .then(if (today) Modifier.padding(horizontal = 2.dp) else Modifier.background(colors.accent, RoundedCornerShape(50)).padding(horizontal = 9.dp)),
            style = Tsr.type.caption, fontWeight = FontWeight.SemiBold, color = if (today) colors.fg else colors.accentFg, maxLines = 1,
        )
        for (k in 0 until 4) {
            val t = view.viewStart + k * Epg.SLOT
            // The time of now stands over a label it meets (the pill is 32 dp to each side of now).
            val gap = GuideDims.width(view.now - t)
            if (view.nowInView && gap > (-32).dp && gap < 100.dp) continue
            Text(
                clockText(t, use24h), Modifier.offset(GuideDims.timeX + GuideDims.width(k * Epg.SLOT) + 10.dp, 1.dp), style = Tsr.type.caption,
                fontWeight = FontWeight.Medium, color = if (t + Epg.SLOT <= view.now) colors.fgSubtle else colors.fgMuted, maxLines = 1,
            )
        }

        // The now line, behind the cells so it never crosses their text: it shows on the ruler and
        // between rows, and an airing programme's progress bar marks it inside its cell. The time
        // stands on it in a white pill, in place of the ruler's label where they meet.
        val first = state.rowTop
        val last = minOf(first + EpgGuide.ROWS, channels.size) - 1
        if (view.nowInView) {
            val x = GuideDims.timeX + GuideDims.width(view.now - view.viewStart)
            val bottom = GuideDims.rulerH + GuideDims.rowH * (last - first) + GuideDims.cellH
            Box(Modifier.offset(x - 1.dp, 17.dp).size(2.dp, bottom - 17.dp).background(colors.fg))
            Text(
                clockText(view.now, use24h),
                Modifier.offset(x = x - 32.dp).width(64.dp).background(colors.solid, RoundedCornerShape(50)).padding(vertical = 1.dp),
                style = Tsr.type.caption, fontWeight = FontWeight.SemiBold, color = colors.solidFg, textAlign = TextAlign.Center, maxLines = 1, softWrap = false,
            )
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
                    modifier = Modifier.offset(y = GuideDims.rulerH + GuideDims.rowH * (index - first)),
                )
            }
        }
    }
}

/** Loading, empty and error states in the grid's place, or higher while there are no groups over them. */
@Composable
private fun GuideOverlays(state: GuideState, emptyFocus: FocusRequester) {
    val hasGroups = !state.groups.isNullOrEmpty()
    val x = GuideDims.gridX
    val w = GuideDims.gridW
    if (state.busy.isNotEmpty()) {
        Box(Modifier.offset(x, GuideDims.gridTop + 80.dp).width(w), contentAlignment = Alignment.Center) {
            Spinner(text = state.busy)
        }
    }
    val empty = state.empty
    if (empty == null || state.channels.isNotEmpty()) return
    Box(
        Modifier
            .offset(x, if (hasGroups) GuideDims.gridTop + 10.dp else Tsr.layout.contentTop + 80.dp)
            .width(w)
            .onKeys { key ->
                when {
                    // Back and Up lead to the groups when there are any.
                    (key.isBackKey || key.isUpKey) && hasGroups -> {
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
