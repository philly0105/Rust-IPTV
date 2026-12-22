// Live TV (live area), a port of the Roku LiveScreen: a groups column (Favorites and Recently
// watched first, then the source's groups), the channel list of the open group, a preview player
// and the focused channel's details. Select on a channel previews it; Select again (or Play) goes
// full screen through nav.play: the player takes the preview's stream over when it plays that
// channel, and in every other case the preview stops first, so a source never sees two streams.
// With several sources a source button heads the groups column (Up from its first group). Up from
// the top of the channel list goes to the tab bar; Back from the channels goes to the groups, and
// from the groups on to the shell, which focuses the tabs. Menu opens the channel or group menu:
// favorite, hide, lock, refresh source.
//
// Route params: sourceId, groupId, channelRef to open on a group or channel, playLast to open
// Recently watched and play its newest channel; none of them opens the last place. Coming back
// from the player focuses the channel that played last.
//
// LiveState.kt holds what the screen knows and does; LiveItems.kt draws the rows.
package com.philly.tsrustiptv.tv.ui.live

import androidx.annotation.DrawableRes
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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.tv.material3.Icon
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusDirection
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.input.key.KeyEvent
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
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
import com.philly.tsrustiptv.tv.player.VideoSurface
import com.philly.tsrustiptv.tv.ui.Hint
import com.philly.tsrustiptv.tv.ui.LocalNav
import com.philly.tsrustiptv.tv.ui.LocalScreenActive
import com.philly.tsrustiptv.tv.ui.OnResult
import com.philly.tsrustiptv.tv.ui.PlayerResult
import com.philly.tsrustiptv.tv.ui.Route
import com.philly.tsrustiptv.tv.ui.ScreenEntry
import com.philly.tsrustiptv.tv.ui.ScreenHints
import com.philly.tsrustiptv.tv.ui.Tsr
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
import com.philly.tsrustiptv.tv.ui.onKeys
import com.philly.tsrustiptv.tv.ui.syncStageText
import com.philly.tsrustiptv.tv.ui.widgets.ActionButton
import com.philly.tsrustiptv.tv.ui.widgets.EmptyState
import com.philly.tsrustiptv.tv.ui.widgets.LocalFocusLayer
import com.philly.tsrustiptv.tv.ui.widgets.LogoPlate
import com.philly.tsrustiptv.tv.ui.widgets.ProgressBar
import com.philly.tsrustiptv.tv.ui.widgets.Spinner
import com.philly.tsrustiptv.tv.ui.widgets.focusRing
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.first

// Three columns under the tab bar, across the full content width: groups 200 wide on a panel,
// channels 360, then the preview and the focused channel's details 264. Each column has a 36 dp
// header (the source, the open group) and its list starts below it.
private val GroupsW = 200.dp
private val ColumnGap = 20.dp
private val ChannelsX = Tsr.layout.contentX + GroupsW + ColumnGap
private val ChannelsW = 360.dp
private val SideX = ChannelsX + ChannelsW + ColumnGap
private val SideW = Tsr.layout.contentRight - SideX
private val HeaderH = 36.dp
private val PanelPad = 6.dp
private val ListsTop = PanelPad + HeaderH + 4.dp
private val ColumnH = Tsr.layout.contentBottom - Tsr.layout.contentTop
private val PreviewH = SideW * 9 / 16
private val DetailsGap = 14.dp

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


    val sourceVisible = state.sources.size > 1
    LiveHints(state)

    // Each column is a focus group spanning contentTop..contentBottom, so a focus search starts in
    // its own column: Up from the first channel leaves the screen for the tab bar instead of
    // landing on the source button up and to the left.
    Box(Modifier.fillMaxSize()) {
        Box(
            Modifier
                .padding(start = Tsr.layout.contentX, top = Tsr.layout.contentTop)
                .size(GroupsW, ColumnH)
                .clip(RoundedCornerShape(Tsr.layout.radius))
                .background(Tsr.colors.surface)
                .focusGroup(),
        ) {
            SourceHeader(state, sourceVisible)
            Box(Modifier.padding(start = PanelPad, end = PanelPad, top = ListsTop, bottom = PanelPad).fillMaxSize()) {
                GroupsColumn(state)
            }
        }
        Box(Modifier.padding(start = ChannelsX, top = Tsr.layout.contentTop).size(ChannelsW, ColumnH).focusGroup()) {
            ChannelsHeader(state)
            Box(Modifier.padding(top = ListsTop).fillMaxSize()) {
                ChannelsPane(state)
            }
        }
        Column(Modifier.padding(start = SideX, top = Tsr.layout.contentTop).size(SideW, ColumnH)) {
            PreviewBox(state, active)
            Spacer(Modifier.height(DetailsGap))
            Details(state)
        }
    }
}

/** Scrolls a list so the row at `index` is on screen, when it isn't already. */
private suspend fun bringIntoView(list: LazyListState, index: Int) {
    val info = list.layoutInfo
    val item = info.visibleItemsInfo.firstOrNull { it.index == index }
    val shown = item != null && item.offset >= info.viewportStartOffset && item.offset + item.size <= info.viewportEndOffset
    if (!shown) list.scrollToItem((index - 2).coerceAtLeast(0))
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
            hints.add(Hint(stringResource(R.string.hint_down), groups))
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
 * The head of the groups column: with several sources a button that switches them (Up from the
 * first group lands on it, Up again goes on to the tab bar); with one, its name.
 */
@Composable
private fun SourceHeader(state: LiveState, sourceVisible: Boolean) {
    val colors = Tsr.colors
    val name = state.sourceName
    if (sourceVisible) {
        ActionButton(
            name,
            onClick = state::sourceMenu,
            modifier = Modifier
                .padding(start = PanelPad, top = PanelPad, end = PanelPad)
                .fillMaxWidth()
                .height(HeaderH)
                .onFocusChanged { if (it.hasFocus) state.onFocused(Area.SOURCE) }
                .onKeys { key ->
                    when {
                        key.isDownKey -> {
                            // Back to the group last focused there, or to the pane while the column loads.
                            if (state.column.isNotEmpty()) state.focusGroups(state.groupFocus) else state.focusPane()
                            true
                        }
                        key.isRightKey -> true
                        else -> false
                    }
                },
            icon = R.drawable.ic_sources,
        )
    } else if (name.isNotEmpty()) {
        Row(
            Modifier.padding(start = PanelPad + 12.dp, top = PanelPad, end = PanelPad).height(HeaderH),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(painterResource(R.drawable.ic_sources), contentDescription = null, modifier = Modifier.size(16.dp), tint = colors.fgSubtle)
            Spacer(Modifier.width(8.dp))
            Text(name, style = Tsr.type.caption, fontWeight = FontWeight.Medium, color = colors.fgMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

@Composable
private fun GroupsColumn(state: LiveState) {
    val column = state.column
    if (column.isEmpty()) {
        if (state.groupsLoading) {
            Column(Modifier.padding(start = 8.dp, top = 16.dp, end = 8.dp)) {
                Spinner(size = 22.dp)
                Spacer(Modifier.height(10.dp))
                Text(loadingText(state, R.string.live_loading_groups), style = Tsr.type.caption, color = Tsr.colors.fgMuted)
            }
        }
        return
    }
    LazyColumn(
        Modifier.fillMaxSize().onKeys { key ->
            val page = pageKey(key)
            when {
                key.isRightKey -> {
                    if (!key.isRepeat) state.enterChannels()
                    true
                }
                page != 0 -> {
                    state.pageGroups(page)
                    true
                }
                // Up from the first group and Back are not used: Up moves on to the source button or
                // the tab bar, Back goes on to the shell, which focuses the tabs.
                else -> false
            }
        },
        state = state.groupsList,
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        // A special group's id, a real group's file index: both stay the same across reloads.
        itemsIndexed(column, key = { _, entry -> if (entry.special) entry.id else entry.index }) { index, entry ->
            val isFocus by remember(index) { derivedStateOf { index == state.groupFocus } }
            val current by remember(entry.id) { derivedStateOf { entry.id == state.groupId } }
            LiveGroupRow(
                name = state.nameOf(entry),
                count = entry.count,
                icon = when (entry.id) {
                    Live.FAV_ID -> R.drawable.ic_star
                    Live.RECENT_ID -> R.drawable.ic_play
                    else -> null
                },
                current = current,
                locked = entry.id in state.lockedGroups,
                target = if (isFocus) state.groupFocusTarget else null,
                onFocus = { state.onGroupFocused(index) },
                onClick = { state.onGroupSelected(index) },
                onMenu = { state.groupMenu(index) },
            )
        }
    }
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

/** The head of the channel column: the open group's name and, once loaded, how many channels it has. */
@Composable
private fun ChannelsHeader(state: LiveState) {
    val colors = Tsr.colors
    val entry = state.column.getOrNull(Live.columnIndex(state.column, state.groupId)) ?: return
    Row(Modifier.padding(start = 10.dp, top = PanelPad, end = 10.dp).height(HeaderH), verticalAlignment = Alignment.CenterVertically) {
        Text(
            state.nameOf(entry), Modifier.weight(1f, fill = false), style = Tsr.type.title, fontWeight = FontWeight.SemiBold,
            color = colors.fg, maxLines = 1, overflow = TextOverflow.Ellipsis,
        )
        if (state.listState == ListState.LIST) {
            Text(
                pluralStringResource(R.plurals.live_channels, state.list.size, state.list.size), Modifier.padding(start = 12.dp),
                style = Tsr.type.caption, color = colors.fgSubtle, maxLines = 1,
            )
        }
    }
}

@Composable
private fun ChannelsPane(state: LiveState) {
    // Keys of whatever stands in for the list: Left and Back to the groups, Up on to the tab bar.
    // Without a groups column (no sources, the first load) Back goes on to the shell.
    val standInKeys: (KeyEvent) -> Boolean = { key ->
        when {
            (key.isLeftKey || key.isBackKey) && state.column.isNotEmpty() -> {
                if (!key.isRepeat) state.focusGroups()
                true
            }
            key.isRightKey || key.isDownKey -> true
            else -> false
        }
    }
    when (val kind = state.listState) {
        ListState.LIST -> ChannelList(state)
        // Holds the list's focus while a group loads, so it is there when the rows arrive.
        ListState.LOADING -> Box(
            Modifier
                .fillMaxSize()
                .onKeys(standInKeys)
                .focusRequester(state.paneFocus)
                .focusRing(onFocus = { if (it) state.onFocused(Area.PANE) }),
        ) {
            val base = if (state.finding) R.string.live_finding_channels else R.string.live_loading_channels
            Spinner(Modifier.align(Alignment.TopCenter).padding(top = 110.dp), text = loadingText(state, base))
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
                Modifier.align(Alignment.TopCenter).padding(top = 50.dp, start = 16.dp, end = 16.dp),
                message = if (kind == ListState.ERROR) state.errorText else text.message?.let { stringResource(it) } ?: "",
                icon = text.icon,
                actionLabel = text.action?.let { stringResource(it) } ?: "",
                onAction = state::emptyAction,
            )
        }
    }
}

@Composable
private fun ChannelList(state: LiveState) {
    val items = state.list.items
    val sourceId = state.sourceId
    LazyColumn(
        Modifier.fillMaxSize().onKeys { key ->
            val page = pageKey(key)
            when {
                key.isLeftKey || key.isBackKey -> {
                    if (!key.isRepeat) state.focusGroups()
                    true
                }
                key.isRightKey -> true
                key.isPlayKey -> {
                    if (!key.isRepeat) state.channelAction("play", state.channelFocus)
                    true
                }
                page != 0 -> {
                    state.pageChannels(page)
                    true
                }
                // Up from the first channel is not used: it moves on to the tab bar.
                else -> false
            }
        },
        state = state.channelsList,
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        itemsIndexed(items, key = { _, channel -> channel.id }, contentType = { _, _ -> 0 }) { index, channel ->
            // Derived, so moving focus redraws the two rows it touches and not every row on screen.
            val channelRef = remember(sourceId, channel.id) { ref(sourceId, Kind.LIVE, channel.id) }
            val isFocus by remember(index) { derivedStateOf { index == state.channelFocus } }
            val soft by remember(index) { derivedStateOf { index == state.channelFocus && !state.paneHasFocus() } }
            val playing by remember(channelRef) { derivedStateOf { channelRef == state.preview.ref } }
            val now = Live.cachedNow(state.nowCache[channel.id], state.nowSec)
            LiveChannelRow(
                channel = channel,
                nowTitle = now?.title ?: "",
                nowProgress = Live.progressOf(now, state.nowSec),
                favorite = channelRef in state.favs,
                locked = state.locks?.isLocked(channelRef, state.groupNameOf(channel)) == true,
                playing = playing,
                soft = soft,
                target = if (isFocus) state.paneFocus else null,
                onFocus = { state.onChannelFocused(index) },
                onClick = { state.channelAction("ok", index) },
                onMenu = { state.channelMenu(index) },
            )
        }
    }
}

// ---- preview and details ---------------------------------------------------------------------------

/** The focused channel, or null while the pane shows something other than the list. */
private fun focusedChannel(state: LiveState): Channel? =
    if (state.listState == ListState.LIST) state.list.items.getOrNull(state.channelFocus) else null

/**
 * The preview: the video while one runs, else the one line that says what Select does on the
 * focused channel (preview, full screen, or the PIN first), or why the preview failed.
 */
@Composable
private fun PreviewBox(state: LiveState, active: Boolean) {
    val colors = Tsr.colors
    val preview = state.preview
    val video = active && preview.ref.isNotEmpty() && preview.state != "error"
    Box(
        Modifier
            .size(SideW, PreviewH)
            .clip(RoundedCornerShape(Tsr.layout.radius))
            .background(if (video) Color.Black else colors.surface),
    ) {
        // The one video surface: only while this screen is on top and a preview runs.
        if (video) VideoSurface(App.get().player, Modifier.fillMaxSize())
        val item = focusedChannel(state)
        val failed = preview.state == "error"
        val message = when {
            failed -> preview.message
            preview.ref.isNotEmpty() -> ""
            item != null -> stringResource(state.okHint(item))
            else -> ""
        }
        if (message.isNotEmpty()) {
            Column(
                Modifier.align(Alignment.Center).padding(horizontal = 20.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Icon(
                    painterResource(if (failed) R.drawable.ic_alert else R.drawable.ic_play), contentDescription = null,
                    modifier = Modifier.size(28.dp), tint = if (failed) colors.danger else colors.accentText,
                )
                Spacer(Modifier.height(8.dp))
                Text(
                    message, style = Tsr.type.body, color = colors.fgMuted, textAlign = TextAlign.Center,
                    maxLines = if (failed) 3 else 2, overflow = TextOverflow.Ellipsis,
                )
            }
        }
        if (preview.state == "loading" || preview.state == "buffering") Spinner(Modifier.align(Alignment.Center), size = 32.dp)
        if (preview.state == "playing") {
            Box(Modifier.align(Alignment.BottomStart).fillMaxWidth().height(26.dp).background(colors.scrim), contentAlignment = Alignment.CenterStart) {
                Text(
                    preview.item?.name ?: "", Modifier.padding(horizontal = 10.dp), style = Tsr.type.caption,
                    fontWeight = FontWeight.Bold, color = colors.onImage, maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

/** The focused channel: logo, name and facts, then what is on now and next, or the no-guide note. */
@Composable
private fun Details(state: LiveState) {
    val item = focusedChannel(state) ?: return
    val colors = Tsr.colors
    val nowSec = state.nowSec
    val entry = state.nowCache[item.id]
    val now = Live.cachedNow(entry, nowSec)
    val next = Live.cachedNext(entry, nowSec)
    // Clipped to the column, so the longest texts never reach the key hints.
    Column(Modifier.fillMaxSize().clipToBounds()) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            LogoPlate(item.logo, item.name, width = 72.dp, height = 40.dp)
            Spacer(Modifier.width(12.dp))
            Column {
                Text(item.name, style = Tsr.type.title, fontWeight = FontWeight.SemiBold, color = colors.fg, maxLines = 2, overflow = TextOverflow.Ellipsis)
                val parts = ArrayList<String>()
                if (item.num > 0) parts.add(item.num.toString())
                state.groupNameOf(item).let { if (it.isNotEmpty()) parts.add(it) }
                if (item.archive) {
                    parts.add(if (item.archiveDays > 0) stringResource(R.string.live_archive_days, item.archiveDays) else stringResource(R.string.live_archive))
                }
                Text(parts.joinToString("  ·  "), style = Tsr.type.caption, color = colors.fgSubtle, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        Spacer(Modifier.height(16.dp))
        if (now == null && next == null) {
            NoGuide(loading = Live.guideComing(item, entry))
            return@Column
        }
        if (now != null) {
            var time = Live.timeRange(now, state.use24h)
            val left = Live.minutesLeft(now, nowSec)
            if (left > 0) time += "  ·  " + stringResource(R.string.live_min_left, left)
            Kicker(stringResource(R.string.live_on_now), time)
            Text(
                now.title, Modifier.padding(top = 2.dp), style = Tsr.type.body, fontWeight = FontWeight.SemiBold,
                color = colors.fg, maxLines = 2, overflow = TextOverflow.Ellipsis,
            )
            ProgressBar(Live.progressOf(now, nowSec), Modifier.padding(top = 6.dp).fillMaxWidth())
            if (now.desc.isNotEmpty()) {
                Text(
                    now.desc, Modifier.padding(top = 6.dp), style = Tsr.type.caption, color = colors.fgMuted,
                    maxLines = 3, overflow = TextOverflow.Ellipsis,
                )
            }
        }
        if (next != null) {
            if (now != null) Spacer(Modifier.height(14.dp))
            Kicker(stringResource(R.string.live_up_next), Live.timeRange(next, state.use24h))
            Text(
                next.title, Modifier.padding(top = 2.dp), style = Tsr.type.body, color = colors.fg,
                maxLines = 1, overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

/** A small accent label ("On now", "Up next") with the programme's times beside it. */
@Composable
private fun Kicker(label: String, time: String) {
    val colors = Tsr.colors
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text(label, style = Tsr.type.caption, fontWeight = FontWeight.Bold, color = colors.accentText, maxLines = 1)
        if (time.isNotEmpty()) {
            Text(time, Modifier.padding(start = 10.dp), style = Tsr.type.caption, color = colors.fgMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

/** The details' state for a channel the guide has nothing for, or whose answer is still `loading`. */
@Composable
private fun NoGuide(loading: Boolean) {
    val colors = Tsr.colors
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(Tsr.layout.radius)).background(colors.surface).padding(14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(painterResource(R.drawable.ic_guide), contentDescription = null, modifier = Modifier.size(22.dp), tint = colors.fgSubtle)
        Spacer(Modifier.width(12.dp))
        Column {
            val title = if (loading) R.string.live_guide_loading else R.string.live_no_guide
            Text(stringResource(title), style = Tsr.type.body, fontWeight = FontWeight.SemiBold, color = colors.fg, maxLines = 1)
            if (!loading) {
                Text(stringResource(R.string.live_no_guide_body), style = Tsr.type.caption, color = colors.fgMuted, maxLines = 2, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}
