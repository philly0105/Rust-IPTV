// Live TV (live area): at the top the focused channel (what is on as the title, the channel, times
// and what comes next) over its own colour or, at the right, its preview; under it the groups as a
// row of chips (Favorites and Recently watched first, then the source's groups), and the open
// group's channels as a wall of cards. Select on a channel previews it; Select again (or Play) goes
// full screen through nav.play: the player takes the preview's stream over when it plays that
// channel, and in every other case the preview stops first, so a source never sees two streams.
//
// With several sources a source button heads the chips (Left from the first group). Up from the
// chips goes to the tab bar and Down into the channels; Up from the first row of channels, or
// Back, goes to the chips, and Back from the chips on to the shell, which focuses the tabs. Menu
// opens the channel or group menu: favorite, hide, lock, refresh source.
//
// Route params: sourceId, groupId, channelRef to open on a group or channel, playLast to open
// Recently watched and play its newest channel; none of them opens the last place. Coming back
// from the player focuses the channel that played last.
//
// LiveState.kt holds what the screen knows and does; LiveItems.kt draws the channel at the top.
package com.philly.tsrustiptv.tv.ui.live

import androidx.annotation.DrawableRes
import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.gestures.LocalBringIntoViewSpec
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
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
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyGridState
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.itemsIndexed
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusDirection
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.input.key.KeyEvent
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.tv.material3.Text
import com.philly.tsrustiptv.core.Channel
import com.philly.tsrustiptv.core.Kind
import com.philly.tsrustiptv.core.Live
import com.philly.tsrustiptv.core.ref
import com.philly.tsrustiptv.tv.App
import com.philly.tsrustiptv.tv.R
import com.philly.tsrustiptv.tv.ui.Hint
import com.philly.tsrustiptv.tv.ui.LocalNav
import com.philly.tsrustiptv.tv.ui.LocalScreenActive
import com.philly.tsrustiptv.tv.ui.OnResult
import com.philly.tsrustiptv.tv.ui.PlayerResult
import com.philly.tsrustiptv.tv.ui.Route
import com.philly.tsrustiptv.tv.ui.ScreenEntry
import com.philly.tsrustiptv.tv.ui.ScreenHints
import com.philly.tsrustiptv.tv.ui.Tsr
import com.philly.tsrustiptv.tv.ui.fadeInto
import com.philly.tsrustiptv.tv.ui.isBackKey
import com.philly.tsrustiptv.tv.ui.isChannelDownKey
import com.philly.tsrustiptv.tv.ui.isChannelUpKey
import com.philly.tsrustiptv.tv.ui.isDownKey
import com.philly.tsrustiptv.tv.ui.isFwdKey
import com.philly.tsrustiptv.tv.ui.isLeftKey
import com.philly.tsrustiptv.tv.ui.isPlayKey
import com.philly.tsrustiptv.tv.ui.isRepeat
import com.philly.tsrustiptv.tv.ui.isRewKey
import com.philly.tsrustiptv.tv.ui.isRightKey
import com.philly.tsrustiptv.tv.ui.isUpKey
import com.philly.tsrustiptv.tv.ui.onKeys
import com.philly.tsrustiptv.tv.ui.syncStageText
import com.philly.tsrustiptv.tv.ui.vod.rememberRowAtTop
import com.philly.tsrustiptv.tv.ui.widgets.Art
import com.philly.tsrustiptv.tv.ui.widgets.ArtKind
import com.philly.tsrustiptv.tv.ui.widgets.ChannelCard
import com.philly.tsrustiptv.tv.ui.widgets.ChipGap
import com.philly.tsrustiptv.tv.ui.widgets.ChipH
import com.philly.tsrustiptv.tv.ui.widgets.EmptyState
import com.philly.tsrustiptv.tv.ui.widgets.GroupChip
import com.philly.tsrustiptv.tv.ui.widgets.HERO_REST_MS
import com.philly.tsrustiptv.tv.ui.widgets.HeroArt
import com.philly.tsrustiptv.tv.ui.widgets.LocalFocusLayer
import com.philly.tsrustiptv.tv.ui.widgets.ROOM_REST_MS
import com.philly.tsrustiptv.tv.ui.widgets.Spinner
import com.philly.tsrustiptv.tv.ui.widgets.focusRing
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.first

// The words end where the chips begin; the wall runs from under them to the footer, where its last
// row fades out. The picture at the top is taller than the words: the chips lie on its foot.
private val HeroH = 300.dp
private val WordsBottom = 190.dp
private val ChipsY = 200.dp
private val WallY = 246.dp

/** Room around the wall and the chips for the ring of what has focus. */
private val RingRoom = 12.dp
private val CardW = 160.dp

/** A card with its lines. */
private val CardH = 136.dp
private val CardGap = 16.dp

@Composable
fun LiveScreen(params: Route.Live) {
    val app = App.get()
    val nav = LocalNav.current
    val layer = LocalFocusLayer.current
    val active = LocalScreenActive.current
    val scope = rememberCoroutineScope()
    val state = remember { LiveState(app, nav, scope, layer) }

    OnResult { result ->
        if (result.from == "player") ((result.value as? PlayerResult)?.item as? Channel)?.let { state.onReturn(it.id) }
    }

    // On top with nothing over it: load or catch up. Covered or gone: stop the preview, save the place.
    DisposableEffect(active) {
        if (active) state.show(params)
        onDispose { if (active) state.hide() }
    }
    // The app left (Home, screensaver): the preview stops and gives its connection back, a pending
    // address included; on return the box is idle and Select starts it again.
    LifecycleEventEffect(Lifecycle.Event.ON_STOP) { state.stopPreview() }
    LaunchedEffect(Unit) { app.store.changes.drop(1).collect { state.storeChanged() } }
    LaunchedEffect(Unit) { app.parental.unlocked.collect { state.unlocked = it } }
    // The first value is a download that ended before this screen opened.
    LaunchedEffect(Unit) { app.epg.progress.drop(1).collect { if (it != null) state.onEpgProgress(it) } }
    LaunchedEffect(Unit) {
        app.store.sourcesChanged.drop(1).collectLatest {
            delay(500)
            state.sourcesChanged()
        }
    }
    // The guide tick runs only while the screen is on top and the app is in front. While the app is
    // stopped Compose still recomposes (only frame waits pause), so the loop waits on the lifecycle.
    val stateFlow = LocalLifecycleOwner.current.lifecycle.currentStateFlow
    val lifecycle by stateFlow.collectAsState()
    val ticking = active && lifecycle.isAtLeast(Lifecycle.State.STARTED)
    LaunchedEffect(ticking) {
        while (ticking) {
            delay(30_000)
            stateFlow.first { it.isAtLeast(Lifecycle.State.STARTED) }
            state.tick()
        }
    }

    // Focus goes where the state wants it, once that row or button is there to take it. Not while
    // the tab bar has focus: the wish waits until focus comes back down.
    val want = state.want
    val railOpen = (layer as? ScreenEntry)?.railOpen == true
    LaunchedEffect(want, active, railOpen) {
        if (want == null || !active || railOpen) return@LaunchedEffect
        val requester = when (want.area) {
            Area.GROUPS -> {
                bringIntoView(state.groupsList, state.groupFocus)
                state.groupFocusTarget
            }
            else -> {
                if (state.listState == ListState.LIST) bringIntoView(state.channelsList, state.channelFocus)
                state.paneFocus
            }
        }
        repeat(40) {
            val moved = try {
                requester.requestFocus(FocusDirection.Enter)
            } catch (e: IllegalStateException) {
                false
            }
            if (moved) {
                if (state.want === want) state.want = null
                return@LaunchedEffect
            }
            withFrameNanos { }
        }
        if (state.want === want) state.want = null
    }

    LiveHints(state)

    val layout = Tsr.layout
    val item = focusedChannel(state)
    Box(Modifier.fillMaxSize()) {
        // The channel's own card, or its preview on the plain page.
        val previewing = active && state.preview.ref.isNotEmpty() && state.preview.state != "error"
        if (previewing) {
            PreviewVideo(state, Modifier.align(Alignment.TopEnd))
        } else {
            HeroArt(item?.let { Art(it.logo, it.name, ArtKind.CHANNEL) }, HeroH, restMs = HERO_REST_MS, roomRestMs = ROOM_REST_MS)
        }
        if (item != null) {
            LiveHero(state, item, Modifier.padding(start = layout.contentX, top = layout.contentTop).size(620.dp, WordsBottom - layout.contentTop))
        }
        // Each part is a focus group, so a focus search starts in its own part.
        GroupChips(state, Modifier.offset(y = ChipsY).fillMaxWidth().focusGroup())
        Box(Modifier.offset(y = WallY).fillMaxWidth().height(layout.hintsY - WallY).focusGroup()) { ChannelsPane(state) }
    }
}

/** Scrolls the chips so the one at `index` is on screen, when it isn't already. */
private suspend fun bringIntoView(list: LazyListState, index: Int) {
    val info = list.layoutInfo
    val item = info.visibleItemsInfo.firstOrNull { it.index == index }
    val shown = item != null && item.offset >= info.viewportStartOffset && item.offset + item.size <= info.viewportEndOffset
    if (!shown) list.scrollToItem((index - 1).coerceAtLeast(0))
}

/** Scrolls the wall so the card at `index` is on screen whole, when it isn't already: its row goes to the top. */
private suspend fun bringIntoView(grid: LazyGridState, index: Int) {
    val info = grid.layoutInfo
    val item = info.visibleItemsInfo.firstOrNull { it.index == index }
    val shown = item != null && item.offset.y >= info.viewportStartOffset && item.offset.y + item.size.height <= info.viewportEndOffset
    if (!shown) grid.scrollToItem(index)
}

/** Rewind and Channel Up go a page up, Fast forward and Channel Down a page down. */
private fun pageKey(key: KeyEvent): Int = when {
    key.isRewKey || key.isChannelUpKey -> -1
    key.isFwdKey || key.isChannelDownKey -> 1
    else -> 0
}

/** At most four keys for where focus is; Back says what it does there. */
@Composable
private fun LiveHints(state: LiveState) {
    val area = state.hintArea()
    val hints = ArrayList<Hint>()
    val ok = stringResource(R.string.hint_ok)
    val back = stringResource(R.string.hint_back)
    val groups = stringResource(R.string.live_hint_groups)
    val tabs = stringResource(R.string.hint_tabs)
    val options = Hint(stringResource(R.string.hint_options), stringResource(R.string.hint_options_label))
    val page = Hint(stringResource(R.string.hint_revfwd), stringResource(R.string.hint_page))
    when {
        area == Area.PANE && state.listState == ListState.LIST -> {
            val item = state.list.items.getOrNull(state.channelFocus)
            if (item != null && state.okAction(item) == "full") {
                // Select already goes full screen: Play would say the same, so paging shows instead.
                hints.add(Hint(ok, stringResource(R.string.live_hint_full)))
                hints.add(options)
                hints.add(page)
            } else {
                hints.add(Hint(ok, stringResource(R.string.live_hint_preview)))
                hints.add(Hint(stringResource(R.string.hint_play), stringResource(R.string.live_hint_full)))
                hints.add(options)
            }
            hints.add(Hint(back, groups))
        }
        area == Area.GROUPS -> {
            hints.add(Hint(ok, stringResource(R.string.live_hint_channels)))
            hints.add(options)
            hints.add(page)
            hints.add(Hint(back, tabs))
        }
        area == Area.SOURCE -> {
            hints.add(Hint(ok, stringResource(R.string.live_source_pick)))
            hints.add(Hint(stringResource(R.string.hint_right), groups))
            hints.add(Hint(back, tabs))
        }
        // What stands in for the list: its button when it has one, and the way back to the groups.
        area == Area.PANE -> {
            if (ListState.hasAction(state.listState)) {
                hints.add(Hint(ok, emptyStateOf(state.listState).action?.let { stringResource(it) } ?: ""))
            }
            hints.add(Hint(back, if (state.column.isNotEmpty()) groups else tabs))
        }
        else -> hints.add(Hint(back, tabs))
    }
    ScreenHints(*hints.toTypedArray())
}

/** The loading line: the sync's progress while this source syncs (a first load syncs first). */
@Composable
private fun loadingText(state: LiveState, base: Int): String {
    val context = LocalContext.current
    val progress by App.get().catalog.syncProgress.collectAsState()
    val p = progress
    if (p == null || !p.active || p.sourceId != state.sourceId) return stringResource(base)
    val stage = syncStageText(context, p.stage)
    return if (p.total > 0) stringResource(R.string.live_syncing, stage, p.done, p.total) else stringResource(R.string.live_syncing_no_total, stage)
}

// ---- groups --------------------------------------------------------------------------------------

/**
 * The groups as chips, the open one pale, after the source button when there are several sources
 * (it stays in place while the chips scroll). While they load a spinner stands in for them.
 */
@Composable
private fun GroupChips(state: LiveState, modifier: Modifier) {
    val column = state.column
    val layout = Tsr.layout
    Row(modifier, verticalAlignment = Alignment.CenterVertically) {
        val sourceShown = state.sources.size > 1
        if (sourceShown) {
            GroupChip(
                state.sourceName,
                onClick = state::sourceMenu,
                modifier = Modifier
                    .padding(start = layout.contentX)
                    .onKeys { key ->
                        when {
                            key.isRightKey -> {
                                // Back to the group last focused there.
                                if (column.isNotEmpty()) state.focusGroups(state.groupFocus)
                                true
                            }
                            key.isDownKey -> {
                                if (column.isNotEmpty()) state.enterChannels() else state.focusPane()
                                true
                            }
                            key.isLeftKey -> true
                            else -> false
                        }
                    },
                icon = R.drawable.ic_sources,
                onFocus = { if (it) state.onFocused(Area.SOURCE) },
            )
        }
        if (column.isEmpty()) {
            if (state.groupsLoading) {
                Row(Modifier.padding(start = if (sourceShown) 20.dp else layout.contentX).height(ChipH), verticalAlignment = Alignment.CenterVertically) {
                    Spinner(size = 20.dp)
                    Spacer(Modifier.width(10.dp))
                    Text(loadingText(state, R.string.live_loading_groups), style = Tsr.type.body, color = Tsr.colors.fgMuted)
                }
            }
            return@Row
        }
        LazyRow(
            // As in the Movies page: half of the gap after the source chip is outside the row.
            Modifier.weight(1f).padding(start = if (sourceShown) ChipGap / 2 else 0.dp).onKeys { key ->
                val page = pageKey(key)
                when {
                    key.isDownKey -> {
                        if (!key.isRepeat) state.enterChannels()
                        true
                    }
                    // Left from the first group goes to the source button, when there is one.
                    key.isLeftKey -> state.groupFocus == 0 && !sourceShown
                    key.isRightKey -> state.groupFocus >= column.size - 1
                    page != 0 -> {
                        state.pageGroups(page)
                        true
                    }
                    // Up and Back are not used: Up moves on to the tab bar, Back goes on to the
                    // shell, which focuses the tabs.
                    else -> false
                }
            },
            state = state.groupsList,
            horizontalArrangement = Arrangement.spacedBy(ChipGap),
            contentPadding = PaddingValues(start = if (sourceShown) ChipGap / 2 else layout.contentX, end = layout.safeX),
        ) {
            // A special group's id, a real group's file index: both stay the same across reloads.
            itemsIndexed(column, key = { _, entry -> if (entry.special) entry.id else entry.index }) { index, entry ->
                val isFocus by remember(index) { derivedStateOf { index == state.groupFocus } }
                val current by remember(entry.id) { derivedStateOf { entry.id == state.groupId } }
                GroupChip(
                    state.nameOf(entry),
                    onClick = { state.onGroupSelected(index) },
                    modifier = Modifier.target(if (isFocus) state.groupFocusTarget else null),
                    current = current,
                    icon = when (entry.id) {
                        Live.FAV_ID -> R.drawable.ic_star
                        Live.RECENT_ID -> R.drawable.ic_restart
                        else -> null
                    },
                    count = entry.count,
                    locked = entry.id in state.lockedGroups,
                    onMenu = { state.groupMenu(index) },
                    onFocus = { if (it) state.onGroupFocused(index) },
                )
            }
        }
    }
}

/**
 * The FocusRequester of the chip or card focus should go to (`requester`), its own on the others, so
 * the modifier chain keeps its shape when the target moves.
 */
@Composable
private fun Modifier.target(requester: FocusRequester?): Modifier {
    val own = remember { FocusRequester() }
    return focusRequester(requester ?: own)
}

// ---- channels ------------------------------------------------------------------------------------

/** What the pane shows instead of the list: the icon, title, message and button of a state. */
private class EmptyText(@DrawableRes val icon: Int, val title: Int, val message: Int?, val action: Int?)

private fun emptyStateOf(kind: String): EmptyText = when (kind) {
    ListState.LOCKED -> EmptyText(R.drawable.ic_lock, R.string.live_locked_group_title, R.string.live_locked_group_body, R.string.live_unlock)
    ListState.NO_SOURCES -> EmptyText(R.drawable.ic_sources, R.string.live_no_sources_title, R.string.live_no_sources_body, R.string.live_add_source)
    ListState.NO_GROUPS -> EmptyText(R.drawable.ic_live, R.string.live_no_groups_title, R.string.live_no_groups_body, R.string.live_menu_refresh)
    ListState.NO_FAVORITES -> EmptyText(R.drawable.ic_star, R.string.live_no_favorites_title, R.string.live_no_favorites_body, null)
    ListState.NO_RECENT -> EmptyText(R.drawable.ic_play, R.string.live_no_recent_title, R.string.live_no_recent_body, null)
    ListState.EMPTY_GROUP -> EmptyText(R.drawable.ic_live, R.string.live_empty_group_title, R.string.live_empty_group_body, null)
    else -> EmptyText(R.drawable.ic_alert, R.string.live_load_failed, null, R.string.common_retry)
}

@Composable
private fun ChannelsPane(state: LiveState) {
    // Keys of whatever stands in for the wall: Up and Back to the groups. Without groups (no
    // sources, the first load) Up goes on to the tab bar and Back to the shell.
    val standInKeys: (KeyEvent) -> Boolean = { key ->
        when {
            (key.isUpKey || key.isBackKey) && state.column.isNotEmpty() -> {
                if (!key.isRepeat) state.focusGroups()
                true
            }
            key.isLeftKey || key.isRightKey || key.isDownKey -> true
            else -> false
        }
    }
    when (val kind = state.listState) {
        ListState.LIST -> ChannelWall(state)
        // Holds the list's focus while a group loads, so it is there when the rows arrive.
        ListState.LOADING -> Box(
            Modifier
                .fillMaxSize()
                .onKeys(standInKeys)
                .focusRequester(state.paneFocus)
                .focusRing(ring = false, onFocus = { if (it) state.onFocused(Area.PANE) }),
        ) {
            val base = if (state.finding) R.string.live_finding_channels else R.string.live_loading_channels
            Spinner(Modifier.align(Alignment.TopCenter).padding(top = 90.dp), text = loadingText(state, base))
        }
        else -> Box(
            Modifier
                .fillMaxSize()
                .onKeys(standInKeys)
                .focusRequester(state.paneFocus)
                .onFocusChanged { if (it.hasFocus) state.onFocused(Area.PANE) },
        ) {
            val text = emptyStateOf(kind)
            EmptyState(
                stringResource(text.title),
                Modifier.align(Alignment.TopCenter).padding(top = 12.dp),
                message = if (kind == ListState.ERROR) state.errorText else text.message?.let { stringResource(it) } ?: "",
                icon = text.icon,
                actionLabel = text.action?.let { stringResource(it) } ?: "",
                onAction = state::emptyAction,
            )
        }
    }
}

@Composable
private fun ChannelWall(state: LiveState) {
    val items = state.list.items
    val sourceId = state.sourceId
    val layout = Tsr.layout
    Box(Modifier.fillMaxSize()) {
        CompositionLocalProvider(LocalBringIntoViewSpec provides rememberRowAtTop(RingRoom)) {
            LazyVerticalGrid(
                GridCells.FixedSize(CardW),
                Modifier.fillMaxSize().onKeys { key ->
                    val page = pageKey(key)
                    val at = state.channelFocus
                    val lastRow = at / CHANNEL_COLUMNS == (items.size - 1) / CHANNEL_COLUMNS
                    when {
                        key.isBackKey || (key.isUpKey && at < CHANNEL_COLUMNS) -> {
                            if (!key.isRepeat) state.focusGroups()
                            true
                        }
                        key.isLeftKey -> at % CHANNEL_COLUMNS == 0
                        key.isRightKey -> at % CHANNEL_COLUMNS == CHANNEL_COLUMNS - 1 || at >= items.size - 1
                        key.isDownKey -> {
                            // From over the end of a shorter last row, to its last channel.
                            if (!lastRow && at + CHANNEL_COLUMNS >= items.size) state.focusPane(items.size - 1)
                            lastRow || at + CHANNEL_COLUMNS >= items.size
                        }
                        key.isPlayKey -> {
                            if (!key.isRepeat) state.channelAction("play", at)
                            true
                        }
                        page != 0 -> {
                            state.pageChannels(page)
                            true
                        }
                        else -> false
                    }
                },
                state = state.channelsList,
                contentPadding = PaddingValues(start = layout.contentX, end = layout.safeX, top = RingRoom, bottom = layout.hintsY - WallY - RingRoom - CardH),
                horizontalArrangement = Arrangement.spacedBy(CardGap),
                verticalArrangement = Arrangement.spacedBy(CardGap),
            ) {
                itemsIndexed(items, key = { _, channel -> channel.id }, contentType = { _, _ -> 0 }) { index, channel ->
                    // Derived, so moving focus composes the two cards it touches and not every one on screen.
                    val channelRef = remember(sourceId, channel.id) { ref(sourceId, Kind.LIVE, channel.id) }
                    val isFocus by remember(index) { derivedStateOf { index == state.channelFocus } }
                    val playing by remember(channelRef) { derivedStateOf { channelRef == state.preview.ref } }
                    val now = Live.cachedNow(state.nowCache[channel.id], state.nowSec)
                    ChannelCard(
                        channel.name, channel.logo,
                        onClick = { state.channelAction("ok", index) },
                        modifier = Modifier.target(if (isFocus) state.paneFocus else null),
                        onMenu = { state.channelMenu(index) },
                        onFocus = { if (it) state.onChannelFocused(index) },
                        now = now?.title ?: "",
                        progress = Live.progressOf(now, state.nowSec),
                        num = channel.num,
                        quality = channel.quality,
                        favorite = channelRef in state.favs,
                        archive = channel.archive,
                        locked = state.locks?.isLocked(channelRef, state.groupNameOf(channel)) == true,
                        playing = playing,
                    )
                }
            }
        }
        // Rows running on under the footer fade out.
        Box(Modifier.align(Alignment.BottomStart).fillMaxWidth().height(34.dp).fadeInto(Tsr.wash))
    }
}

/** The focused channel, or null while something stands in for the wall. */
private fun focusedChannel(state: LiveState): Channel? =
    if (state.listState == ListState.LIST) state.list.items.getOrNull(state.channelFocus) else null
