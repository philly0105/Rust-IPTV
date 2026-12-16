// Live TV (live area), a port of the Roku LiveScreen: a groups column (Favorites and Recently
// watched first, then the source's groups), the channel list of the open group, a preview player
// and the focused channel's details. Select on a channel previews it; Select again (or Play) goes
// full screen through nav.play; the preview stops first, so a source never sees two streams.
// With several sources a source button sits in the header (Up from the top of either list).
// Menu opens the channel or group menu: favorite, hide, lock, refresh source.
//
// Route params: sourceId, groupId, channelRef to open on a group or channel, playLast to open
// Recently watched and play its newest channel; none of them opens the last place. Coming back
// from the player focuses the channel that played last.
//
// LiveState.kt holds what the screen knows and does; LiveItems.kt draws the rows.
package com.philly.tsrustiptv.tv.ui.live

import androidx.annotation.DrawableRes
import androidx.compose.foundation.background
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
import com.philly.tsrustiptv.core.clockText
import com.philly.tsrustiptv.core.qualityLabel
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

// The Roku layout at half size: groups 180 wide, channels 340, preview and details 264.
private val HeaderY = 24.dp
private val ListsY = 70.dp
private val GroupsW = 180.dp
private val ChannelsX = 296.dp
private val ChannelsW = 340.dp
private val SideX = 648.dp
private val SideW = 264.dp
private val ListsH = 417.dp
private val ChannelsH = 412.dp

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
    // the nav rail is open: the wish waits until it closes.
    val want = state.want
    val railOpen = (layer as? ScreenEntry)?.railOpen == true
    LaunchedEffect(want, active, railOpen) {
        if (want == null || !active || railOpen) return@LaunchedEffect
        val requester = when (want.area) {
            Area.SOURCE -> state.sourceFocus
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
    LiveHints(state, sourceVisible)

    Box(Modifier.fillMaxSize()) {
        Row(Modifier.padding(start = Tsr.layout.contentX, top = HeaderY).height(36.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(stringResource(R.string.nav_live), style = Tsr.type.headline, color = Tsr.colors.fg)
            if (sourceVisible) {
                Spacer(Modifier.width(16.dp))
                ActionButton(
                    state.sourceName,
                    onClick = state::sourceMenu,
                    modifier = Modifier
                        .focusRequester(state.sourceFocus)
                        .onFocusChanged { if (it.hasFocus) state.onFocused(Area.SOURCE) }
                        .onKeys { key ->
                            when {
                                key.isDownKey -> {
                                    // Back to the group last focused there, or to the pane while the column loads.
                                    if (state.column.isNotEmpty()) state.focusGroups(state.groupFocus) else state.focusPane()
                                    true
                                }
                                key.isUpKey || key.isRightKey -> true
                                else -> false
                            }
                        },
                    icon = R.drawable.ic_sources,
                )
            }
        }

        Box(Modifier.padding(start = Tsr.layout.contentX, top = ListsY).size(GroupsW, ListsH)) {
            GroupsColumn(state, sourceVisible)
        }
        Box(Modifier.padding(start = ChannelsX, top = ListsY).size(ChannelsW, ChannelsH)) {
            ChannelsPane(state, sourceVisible)
        }
        Column(Modifier.padding(start = SideX, top = ListsY).width(SideW)) {
            PreviewBox(state, active)
            Spacer(Modifier.height(14.dp))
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

@Composable
private fun LiveHints(state: LiveState, sourceVisible: Boolean) {
    val area = state.hintArea()
    val hints = ArrayList<Hint>()
    val ok = stringResource(R.string.hint_ok)
    val left = stringResource(R.string.hint_left)
    val groups = stringResource(R.string.live_hint_groups)
    val menu = stringResource(R.string.hint_menu)
    when {
        area == Area.PANE && state.listState == ListState.LIST -> {
            val item = state.list.items.getOrNull(state.channelFocus)
            val full = item != null && state.okAction(item) == "full"
            hints.add(Hint(ok, stringResource(if (full) R.string.live_hint_full else R.string.live_hint_preview)))
            hints.add(Hint(stringResource(R.string.hint_play), stringResource(R.string.live_hint_full)))
            hints.add(Hint(stringResource(R.string.hint_options), stringResource(R.string.hint_more)))
            hints.add(Hint(stringResource(R.string.hint_revfwd), stringResource(R.string.hint_page)))
            hints.add(Hint(left, groups))
        }
        area == Area.GROUPS -> {
            hints.add(Hint(ok, stringResource(R.string.hint_open)))
            hints.add(Hint(stringResource(R.string.hint_right), stringResource(R.string.live_hint_channels)))
            hints.add(Hint(stringResource(R.string.hint_options), stringResource(R.string.hint_more)))
            if (sourceVisible) hints.add(Hint(stringResource(R.string.hint_updown), stringResource(R.string.live_hint_source)))
            hints.add(Hint(left, menu))
        }
        area == Area.SOURCE -> {
            hints.add(Hint(ok, stringResource(R.string.live_source_pick)))
            hints.add(Hint(stringResource(R.string.hint_updown), groups))
            hints.add(Hint(left, menu))
        }
        // What stands in for the list: its button when it has one, and the way back to the groups.
        area == Area.PANE && (ListState.hasAction(state.listState) || state.column.isNotEmpty()) -> {
            if (ListState.hasAction(state.listState)) {
                hints.add(Hint(ok, emptyStateOf(state.listState).action?.let { stringResource(it) } ?: ""))
            }
            if (state.column.isNotEmpty()) hints.add(Hint(left, groups))
        }
        else -> {
            hints.add(Hint(left, menu))
            hints.add(Hint(stringResource(R.string.hint_back), stringResource(R.string.nav_home)))
        }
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

@Composable
private fun GroupsColumn(state: LiveState, sourceVisible: Boolean) {
    val column = state.column
    if (column.isEmpty()) {
        if (state.groupsLoading) Spinner(Modifier.padding(top = 60.dp), text = loadingText(state, R.string.live_loading_groups))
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
                key.isUpKey && state.groupFocus == 0 -> {
                    if (sourceVisible) state.focusSource()
                    true
                }
                page != 0 -> {
                    state.pageGroups(page)
                    true
                }
                else -> false
            }
        },
        state = state.groupsList,
        verticalArrangement = Arrangement.spacedBy(3.dp),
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

@Composable
private fun ChannelsPane(state: LiveState, sourceVisible: Boolean) {
    // Keys of whatever stands in for the list: back to the groups, up to the source button.
    // Without a groups column (no sources, the first load) Left goes on to the nav rail.
    val standInKeys: (KeyEvent) -> Boolean = { key ->
        when {
            key.isLeftKey && state.column.isNotEmpty() -> {
                state.focusGroups()
                true
            }
            key.isUpKey && sourceVisible -> {
                state.focusSource()
                true
            }
            key.isRightKey || key.isDownKey || key.isUpKey -> true
            else -> false
        }
    }
    when (val kind = state.listState) {
        ListState.LIST -> ChannelList(state, sourceVisible)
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
                Modifier.align(Alignment.TopCenter).padding(top = 50.dp),
                message = if (kind == ListState.ERROR) state.errorText else text.message?.let { stringResource(it) } ?: "",
                icon = text.icon,
                actionLabel = text.action?.let { stringResource(it) } ?: "",
                onAction = state::emptyAction,
            )
        }
    }
}

@Composable
private fun ChannelList(state: LiveState, sourceVisible: Boolean) {
    val items = state.list.items
    val sourceId = state.sourceId
    LazyColumn(
        Modifier.fillMaxSize().onKeys { key ->
            val page = pageKey(key)
            when {
                key.isLeftKey -> {
                    state.focusGroups()
                    true
                }
                key.isRightKey -> true
                key.isUpKey && state.channelFocus == 0 -> {
                    if (sourceVisible) state.focusSource()
                    true
                }
                key.isPlayKey -> {
                    if (!key.isRepeat) state.channelAction("play", state.channelFocus)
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

@Composable
private fun PreviewBox(state: LiveState, active: Boolean) {
    val colors = Tsr.colors
    val preview = state.preview
    Box(Modifier.size(SideW, 148.5.dp).clip(RoundedCornerShape(Tsr.layout.radius)).background(colors.surface)) {
        // The one video surface: only while this screen is on top and a preview runs.
        if (active && preview.ref.isNotEmpty() && preview.state != "error") {
            VideoSurface(App.get().player, Modifier.fillMaxSize())
        }
        val message = when {
            preview.state == "error" -> preview.message
            preview.ref.isNotEmpty() -> ""
            state.previewOn -> stringResource(R.string.live_preview_idle)
            else -> stringResource(R.string.live_preview_off)
        }
        if (message.isNotEmpty()) {
            Text(
                message, Modifier.align(Alignment.Center).padding(horizontal = 16.dp), style = Tsr.type.body,
                color = colors.fgMuted, textAlign = TextAlign.Center, maxLines = 5, overflow = TextOverflow.Ellipsis,
            )
        }
        if (preview.state == "loading" || preview.state == "buffering") Spinner(Modifier.align(Alignment.Center), size = 32.dp)
        if (preview.state == "playing") {
            Box(Modifier.align(Alignment.BottomStart).fillMaxWidth().height(24.dp).background(colors.scrim), contentAlignment = Alignment.CenterStart) {
                Text(
                    preview.item?.name ?: "", Modifier.padding(horizontal = 8.dp), style = Tsr.type.caption,
                    fontWeight = FontWeight.Bold, color = colors.fg, maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

/** The focused channel: logo, name, number, group and quality, what is on now and next, what Select does. */
@Composable
private fun Details(state: LiveState) {
    val item = (if (state.listState == ListState.LIST) state.list.items.getOrNull(state.channelFocus) else null) ?: return
    val colors = Tsr.colors
    val nowSec = state.nowSec
    val entry = state.nowCache[item.id]
    val now = Live.cachedNow(entry, nowSec)
    val next = Live.cachedNext(entry, nowSec)
    Column {
        Row {
            LogoPlate(item.logo, item.name, width = 80.dp, height = 45.dp)
            Spacer(Modifier.width(12.dp))
            Column {
                Text(item.name, style = Tsr.type.title, fontWeight = FontWeight.Bold, color = colors.fg, maxLines = 2, overflow = TextOverflow.Ellipsis)
                val parts = ArrayList<String>()
                if (item.num > 0) parts.add(item.num.toString())
                state.groupNameOf(item).let { if (it.isNotEmpty()) parts.add(it) }
                qualityLabel(item.quality).let { if (it.isNotEmpty()) parts.add(it) }
                if (item.archive) {
                    parts.add(if (item.archiveDays > 0) stringResource(R.string.live_archive_days, item.archiveDays) else stringResource(R.string.live_archive))
                }
                Text(parts.joinToString("  ·  "), style = Tsr.type.caption, color = colors.fgSubtle, maxLines = 2, overflow = TextOverflow.Ellipsis)
            }
        }
        Spacer(Modifier.height(12.dp))
        Text(
            now?.title ?: stringResource(R.string.live_no_guide), style = Tsr.type.body, fontWeight = FontWeight.Bold,
            color = colors.fg, maxLines = 1, overflow = TextOverflow.Ellipsis,
        )
        if (now != null) {
            var time = Live.timeRange(now, state.use24h)
            val left = Live.minutesLeft(now, nowSec)
            if (left > 0) time += "  ·  " + stringResource(R.string.live_min_left, left)
            Text(time, style = Tsr.type.caption, color = colors.fgMuted, maxLines = 1)
            ProgressBar(Live.progressOf(now, nowSec), Modifier.padding(top = 4.dp).fillMaxWidth())
        }
        if (next != null) {
            val at = stringResource(R.string.live_next_at, clockText(next.start, state.use24h), next.title)
            Text(
                stringResource(R.string.live_next, at), Modifier.padding(top = 6.dp), style = Tsr.type.caption,
                color = colors.fgMuted, maxLines = 1, overflow = TextOverflow.Ellipsis,
            )
        }
        if (now != null && now.desc.isNotEmpty()) {
            Text(
                now.desc, Modifier.padding(top = 6.dp), style = Tsr.type.caption, color = colors.fgSubtle,
                maxLines = 3, overflow = TextOverflow.Ellipsis,
            )
        }
        Text(
            stringResource(state.okHint(item)), Modifier.padding(top = 12.dp), style = Tsr.type.caption,
            fontWeight = FontWeight.Bold, color = colors.accent,
        )
    }
}
