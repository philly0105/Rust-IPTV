// What Live TV knows and does (live area): a port of the Roku LiveScreen.brs without its drawing.
// LiveScreen.kt draws this and hands it keys.
//
// Data flow: groups (Catalog.groups) fill the row of chips; a focused group opens after a short pause
// (Live.loadGroup, or Live.loadRefs for Favorites and Recently watched: read, filtered and indexed
// off the main thread); the whole list is kept here and the lazy grid draws the cards on screen.
// Channels around the focused one get now/next from the guide (LiveGuide in :core): what it holds at
// once, a listing only the provider has one channel at a time, the focused row first. Nothing here
// touches the network itself: provider calls go through the Catalog, guide data through the
// EpgService.
package com.philly.tsrustiptv.tv.ui.live

import android.os.SystemClock
import android.util.Log
import androidx.annotation.OptIn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.grid.LazyGridState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.focus.FocusRequester
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.HttpDataSource
import com.philly.tsrustiptv.core.Channel
import com.philly.tsrustiptv.core.EpgProgress
import com.philly.tsrustiptv.core.ErrorCode
import com.philly.tsrustiptv.core.Group
import com.philly.tsrustiptv.core.Kind
import com.philly.tsrustiptv.core.Live
import com.philly.tsrustiptv.core.LiveGroupEntry
import com.philly.tsrustiptv.core.LiveGuide
import com.philly.tsrustiptv.core.LiveList
import com.philly.tsrustiptv.core.LivePlace
import com.philly.tsrustiptv.core.LockSnapshot
import com.philly.tsrustiptv.core.NowEntry
import com.philly.tsrustiptv.core.Outcome
import com.philly.tsrustiptv.core.Parental
import com.philly.tsrustiptv.core.Source
import com.philly.tsrustiptv.core.Store
import com.philly.tsrustiptv.core.StreamError
import com.philly.tsrustiptv.core.StreamRetries
import com.philly.tsrustiptv.core.Vod
import com.philly.tsrustiptv.core.nowSec
import com.philly.tsrustiptv.core.pageIndex
import com.philly.tsrustiptv.core.parseRef
import com.philly.tsrustiptv.core.ref
import com.philly.tsrustiptv.tv.App
import com.philly.tsrustiptv.tv.R
import com.philly.tsrustiptv.tv.ui.FocusLayer
import com.philly.tsrustiptv.tv.ui.Navigator
import com.philly.tsrustiptv.tv.ui.PlayRequest
import com.philly.tsrustiptv.tv.ui.Route
import com.philly.tsrustiptv.tv.ui.ToastKind
import com.philly.tsrustiptv.tv.ui.errorText
import com.philly.tsrustiptv.tv.ui.syncDoneText
import com.philly.tsrustiptv.tv.ui.pinErrorText
import com.philly.tsrustiptv.tv.ui.unlockPromptText
import com.philly.tsrustiptv.tv.ui.widgets.MenuItem
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** Channels in a row of the wall. */
internal const val CHANNEL_COLUMNS = 5

/** What a page of Rewind or Fast forward moves: about what each shows at once. */
private const val CHANNEL_PAGE = 2 * CHANNEL_COLUMNS
private const val GROUP_PAGE = 5

/** A held key passes rows without each asking the guide: the ask waits this long after a move. */
private const val GUIDE_SETTLE_MS = 80L

/** The parts of the screen that take focus. PANE is the channel list or what stands in for it. */
internal enum class Area { NONE, SOURCE, GROUPS, PANE }

/** Where focus should go; the screen moves it there. A new one each time. */
internal class FocusWant(val area: Area)

/** What the channel pane shows instead of the list ("" is the list itself). */
internal object ListState {
    const val LIST = ""
    const val LOADING = "loading"
    const val ERROR = "error"
    const val LOCKED = "locked"
    const val NO_SOURCES = "noSources"
    const val NO_GROUPS = "noGroups"
    const val EMPTY_GROUP = "emptyGroup"
    const val NO_FAVORITES = "noFavorites"
    const val NO_RECENT = "noRecent"

    /** The states whose message comes with a button. */
    fun hasAction(state: String): Boolean = state == ERROR || state == LOCKED || state == NO_SOURCES || state == NO_GROUPS
}

/** The preview: `state` is none, loading, playing, buffering or error (`message` then says why). */
internal data class Preview(
    val ref: String = "",
    val item: Channel? = null,
    val state: String = "none",
    val message: String = "",
)

internal class LiveState(
    private val app: App,
    private val nav: Navigator,
    private val scope: CoroutineScope,
    private val layer: FocusLayer?,
) {
    private val store get() = app.store
    private val parental get() = app.parental

    // ---- what the screen draws -------------------------------------------------------------------

    var sources by mutableStateOf<List<Source>>(emptyList())
        private set
    var sourceId by mutableStateOf("")
        private set
    var column by mutableStateOf<List<LiveGroupEntry>>(emptyList())
        private set

    /** Ids of the groups that show a lock. */
    var lockedGroups by mutableStateOf<Set<String>>(emptySet())
        private set
    var groupId by mutableStateOf("")
        private set
    var groupsLoading by mutableStateOf(false)
        private set
    var listState by mutableStateOf(ListState.LOADING)
        private set

    /** True while the list being loaded is Favorites or Recently watched. */
    var finding by mutableStateOf(false)
        private set
    var errorText by mutableStateOf("")
        private set
    var list by mutableStateOf(LiveList.empty)
        private set

    /** Refs of this source's favorite channels. */
    var favs by mutableStateOf<Set<String>>(emptySet())
        private set
    var locks by mutableStateOf<LockSnapshot?>(null)
        private set
    val nowCache = mutableStateMapOf<String, NowEntry>()
    var nowSec by mutableLongStateOf(nowSec())
        private set
    var use24h by mutableStateOf(false)
        private set
    var previewOn by mutableStateOf(true)
        private set
    var preview by mutableStateOf(Preview())
        private set

    /** Follows Parental.unlocked, so the details line redraws once the PIN was entered. */
    var unlocked by mutableStateOf(false)

    // ---- focus -----------------------------------------------------------------------------------

    val groupsList = LazyListState()
    val channelsList = LazyGridState()
    val groupFocusTarget = FocusRequester()
    val paneFocus = FocusRequester()

    /** The focused (or last focused) row of each list; that row carries the list's FocusRequester. */
    var groupFocus by mutableIntStateOf(0)
        private set
    var channelFocus by mutableIntStateOf(0)
        private set
    var want by mutableStateOf<FocusWant?>(null)
    private var area by mutableStateOf(Area.NONE)
    private var everFocused = false

    /** Set when the screen comes back on top, until focus has come back with it. */
    private var returning = false

    /**
     * Where focus is, a pending move counted as made, and where it was while a dialog or the
     * player covers the screen (it comes back there). NONE while it is in the tab bar.
     */
    private fun at(): Area = want?.area ?: if (layer?.hasFocus == true || !shown || returning) area else Area.NONE

    /** Where focus is for the hints: it stays put under a dialog, and is NONE in the tab bar. */
    fun hintArea(): Area = if (layer?.hasFocus == true || !shown) area else Area.NONE

    /** True while a channel row (or what stands in for the list) has focus. */
    fun paneHasFocus(): Boolean = layer?.hasFocus == true && area == Area.PANE

    /** True before anything on the screen had focus: the shell holds it meanwhile. */
    private fun unplaced(): Boolean = !everFocused && want == null

    fun onFocused(where: Area) {
        everFocused = true
        returning = false
        area = where
    }

    fun focusGroups(index: Int = Live.columnIndex(column, groupId)) {
        if (column.isEmpty()) return
        groupFocus = index.coerceIn(0, column.size - 1)
        want = FocusWant(Area.GROUPS)
    }

    /** Focus to the channel at `index`, or to what the pane shows instead of the list. */
    fun focusPane(index: Int = channelFocus) {
        if (list.size > 0) channelFocus = index.coerceIn(0, list.size - 1)
        want = FocusWant(Area.PANE)
    }

    // ---- private state ---------------------------------------------------------------------------

    private var started = false
    private var shown by mutableStateOf(false)
    private var allGroups: List<Group> = emptyList()
    private var shownGroups: List<Group> = emptyList()
    private var groupName = ""
    private var groupIndex = -1
    private var wantGroup = ""
    private var focusId = ""
    private var focusChannels = false
    private var wantGroupsFocus = false
    private var playOnBuild = ""
    private var savedPlace = LivePlace()
    private var loadedRefs: List<String> = emptyList()
    private var storeDirty = false
    private var sourcesDirty = false
    private var syncing = false

    private var groupsJob: Job? = null
    private var listJob: Job? = null
    private var guideTimer: Job? = null
    private var groupTimer: Job? = null
    private var previewJob: Job? = null
    private var previewRetries = StreamRetries()

    private val listener = object : Player.Listener {
        override fun onPlaybackStateChanged(playbackState: Int) = onPlayerState(playbackState)
        override fun onPlayerError(error: PlaybackException) = onPreviewError(error)
    }

    // ---- shown and hidden ------------------------------------------------------------------------

    /** The screen is on top with no dialog over it: the first time it starts, later it catches up. */
    fun show(params: Route.Live) {
        shown = true
        nowSec = nowSec()
        use24h = store.str("timeFormat") == "24h"
        previewOn = store.bool("preview")
        returning = true
        if (!started) {
            start(params)
            return
        }
        if (sourcesDirty) {
            sourcesDirty = false
            storeDirty = false
            reloadKeepingPlace()
        } else if (storeDirty) {
            storeDirty = false
            applyStoreChange()
        }
        guide.rest()
        askGuide()
    }

    /** Covered by a dialog, a screen or the player, or gone: the preview stops, the place is saved. */
    fun hide() {
        shown = false
        stopPreview()
        savePlace()
        dropGuide()
        groupTimer?.cancel()
    }

    private fun start(params: Route.Live) {
        started = true
        sources = store.sources()
        val last = Live.lastPlace(if (store.bool("rememberLastChannel")) store.setting("liveLast") else null)
        savedPlace = last
        var requested = params.sourceId ?: ""
        var channelId = ""
        var group = params.groupId ?: ""
        parseRef(params.channelRef)?.let {
            requested = it.sourceId
            channelId = it.id
        }
        // Start screen "Last channel": open Recently watched on the newest entry and play it.
        if (params.playLast) {
            parseRef(store.history().firstOrNull()?.r)?.let {
                requested = it.sourceId
                channelId = it.id
                group = Live.RECENT_ID
                playOnBuild = it.id
            }
        }
        val id = Live.pickSource(sources, requested, last.s)
        if (id.isEmpty()) {
            showNoSources()
            return
        }
        if (requested.isNotEmpty() && id == requested) {
            wantGroup = group
            focusId = channelId
        } else if (id == last.s) {
            wantGroup = last.g
            focusId = last.c
        }
        focusChannels = focusId.isNotEmpty()
        wantGroupsFocus = true
        loadSource(id)
    }

    /** The player closed on `id` (zapping may have moved on from the channel it started with). */
    fun onReturn(id: String) {
        if (id.isEmpty()) return
        focusId = id
        val index = list.indexById[id]
        if (listState == ListState.LIST && index != null && listJob?.isActive != true) {
            focusId = ""
            channelsList.requestScrollToItem(index)
            focusPane(index)
        }
    }

    /** Remembers the source, group and focused channel for the next visit. */
    private fun savePlace() {
        if (sourceId.isEmpty()) return
        val place = LivePlace(sourceId, groupId, focusedChannelId())
        if (place == savedPlace) return
        savedPlace = place
        store.setSetting("liveLast", place.toJson())
    }

    private fun focusedChannelId(): String = list.items.getOrNull(channelFocus)?.id ?: ""

    // ---- sources ---------------------------------------------------------------------------------

    private fun showNoSources() {
        sourceId = ""
        column = emptyList()
        groupsLoading = false
        list = LiveList.empty
        showState(ListState.NO_SOURCES)
        focusPane()
    }

    private fun loadSource(id: String) {
        groupsJob?.cancel()
        listJob?.cancel()
        dropGuide()
        val pane = at() == Area.PANE
        if (sourceId != id) {
            stopPreview()
            // The old source's groups must not stay selectable: their indexes mean nothing here.
            column = emptyList()
            groupId = ""
        }
        sourceId = id
        nowCache.clear()
        sources = store.sources()
        groupsLoading = true
        finding = false
        showState(ListState.LOADING)
        if (pane) focusPane()
        groupsJob = scope.launch {
            val out = app.catalog.groups(id, Kind.LIVE)
            groupsLoading = false
            when (out) {
                is Outcome.Err -> {
                    if (out.code == ErrorCode.CANCELLED) return@launch
                    allGroups = emptyList()
                    buildColumn(emptyList())
                    showError(errorText(app, out))
                }
                is Outcome.Ok -> {
                    allGroups = out.data
                    buildColumn(parental.filterGroups(out.data, id, Kind.LIVE))
                    var col = Live.columnIndex(column, wantGroup)
                    if (col < 0) col = firstRealGroup()
                    wantGroup = ""
                    // A reload leaves the column where it is when the group is on screen.
                    if (groupsList.layoutInfo.visibleItemsInfo.none { it.index == col }) {
                        groupsList.requestScrollToItem((col - 1).coerceAtLeast(0))
                    }
                    groupFocus = col
                    if (wantGroupsFocus || at() == Area.GROUPS || unplaced()) focusGroups(col)
                    wantGroupsFocus = false
                    openGroup(col)
                }
            }
        }
    }

    val sourceName: String get() = store.source(sourceId)?.name ?: ""

    fun sourceMenu() {
        val items = sources.map { MenuItem(it.id, it.name, checked = it.id == sourceId) }
        nav.menu(app.getString(R.string.live_source_pick), items) { chosen ->
            if (chosen != sourceId) {
                wantGroup = ""
                focusId = ""
                groupId = ""
                wantGroupsFocus = true
                loadSource(chosen)
            }
        }
    }

    /** The catalog changed (a sync finished) or a source was added or deleted. */
    fun sourcesChanged() {
        if (!shown) sourcesDirty = true else if (started) reloadKeepingPlace()
    }

    private fun reloadKeepingPlace() {
        sources = store.sources()
        if (sources.isEmpty()) {
            stopPreview()
            showNoSources()
            return
        }
        if (groupId.isNotEmpty()) wantGroup = groupId
        if (focusId.isEmpty()) focusId = focusedChannelId()
        val id = Live.pickSource(sources, sourceId, "")
        if (id != sourceId) {
            wantGroup = ""
            focusId = ""
        }
        loadSource(id)
    }

    // ---- groups ----------------------------------------------------------------------------------

    /** The first real group's column index, or Favorites when the source has none. */
    private fun firstRealGroup(): Int = if (column.size > 2) 2 else 0

    private fun favEntries() = Live.sourceEntries(store.list(Store.FAVORITES), sourceId, Kind.LIVE)

    private fun recentEntries() = Live.sourceEntries(store.history(), sourceId, Kind.LIVE)

    private fun buildColumn(groups: List<Group>) {
        shownGroups = groups
        column = Live.groupColumn(groups, favEntries().size, recentEntries().size)
        refreshMarks()
    }

    /** A column entry's name; Favorites and Recently watched get theirs here. */
    fun nameOf(entry: LiveGroupEntry): String = when (entry.id) {
        Live.FAV_ID -> app.getString(R.string.live_favorites)
        Live.RECENT_ID -> app.getString(R.string.live_recent)
        else -> entry.name
    }

    fun onGroupFocused(index: Int) {
        onFocused(Area.GROUPS)
        groupFocus = index
        groupTimer?.cancel()
        // Rows of a group focus may be passing over ask the provider nothing.
        guide.rest()
        groupTimer = scope.launch {
            var opened = false
            Live.restOnGroup(Vod.REST_SLOW_MS, held = { column.getOrNull(index)?.let { groupHeld(it) } == true }) {
                val entry = column.getOrNull(groupFocus)
                if (at() == Area.GROUPS && entry != null && entry.id != groupId) {
                    openGroup(groupFocus)
                    opened = true
                }
            }
            // The provider's rest for the rows counts from here, also for a group opened early.
            if (opened) guide.rest()
        }
    }

    /** Opening this group reads the cache only. */
    private suspend fun groupHeld(entry: LiveGroupEntry): Boolean {
        val refs = when (entry.id) {
            Live.FAV_ID -> Live.entryRefs(favEntries())
            Live.RECENT_ID -> Live.entryRefs(recentEntries())
            else -> emptyList()
        }
        return Live.groupHeld(app.cache, sourceId, entry.index, refs)
    }

    /** Select on a group: open it (now, not after the pause) and move to its channels. */
    fun onGroupSelected(index: Int) {
        groupFocus = index
        enterChannels()
    }

    /** Down from the groups: into the focused group's channels, or what stands in for them. */
    fun enterChannels() {
        groupTimer?.cancel()
        val entry = column.getOrNull(groupFocus) ?: return
        if (entry.id != groupId) openGroup(groupFocus)
        when {
            listState == ListState.LIST && list.size > 0 -> focusPane()
            ListState.hasAction(listState) -> focusPane()
            listState == ListState.LOADING -> {
                focusChannels = true
                focusPane()
            }
        }
    }

    private fun openGroup(col: Int) {
        val entry = column.getOrNull(col) ?: return
        listJob?.cancel()
        dropGuide()
        val pane = at() == Area.PANE
        groupId = entry.id
        groupName = entry.name
        groupIndex = entry.index
        list = LiveList.empty
        finding = false
        if (!entry.special && parental.groupNeedsPin(sourceId, Kind.LIVE, entry.name)) {
            // Nothing to move into until it is unlocked: a pending "focus the channels" goes.
            focusChannels = false
            showState(ListState.LOCKED)
            if (pane) focusPane()
            return
        }
        showState(ListState.LOADING)
        if (pane) {
            focusChannels = true
            focusPane()
        }
        requestList(entry)
    }

    /** Opens the current group again (after a lock, a hide, or a favorites change), keeping focus. */
    private fun reopenGroup() {
        if (focusId.isEmpty()) focusId = focusedChannelId()
        var col = Live.columnIndex(column, groupId)
        if (col < 0) col = firstRealGroup()
        groupId = ""
        openGroup(col)
    }

    private fun requestList(entry: LiveGroupEntry) {
        val id = sourceId
        val quality = store.str("qualityFilter")
        val entries = when (entry.id) {
            Live.FAV_ID -> favEntries()
            Live.RECENT_ID -> recentEntries()
            else -> null
        }
        loadedRefs = entries?.map { it.r } ?: emptyList()
        if (entries != null && entries.isEmpty()) {
            setItems(LiveList.empty)
            return
        }
        finding = entries != null
        listJob = scope.launch {
            val out = if (entries != null) {
                Live.loadRefs(app.catalog, app.cache, parental, id, entries, quality)
            } else {
                Live.loadGroup(app.catalog, parental, id, entry.index, entry.name, quality)
            }
            when (out) {
                is Outcome.Ok -> setItems(out.data)
                is Outcome.Err -> if (out.code != ErrorCode.CANCELLED) showError(errorText(app, out))
            }
            if (entries != null || out !is Outcome.Ok) return@launch
            // The group came from the cache: an old one is asked for again behind the list, and
            // only one that changed takes its place. Not while focus may only be passing by.
            while (groupTimer?.isActive == true) groupTimer?.join()
            app.behindTheScreen { app.catalog.itemsAgain(id, Kind.LIVE, entry.index) } ?: return@launch
            Live.loadGroup(app.catalog, parental, id, entry.index, entry.name, quality).getOrNull()?.let { swapItems(it) }
        }
    }

    /**
     * Puts the group's new channels in the place of the ones on screen. The rows are keyed by
     * channel, so the list and focus stay where they are; only the index of the focused channel
     * moves, and one that is gone hands focus to its place.
     */
    private fun swapItems(loaded: LiveList) {
        if (listState != ListState.LIST || loaded.size == 0) return setItems(loaded)
        val index = loaded.indexById[focusedChannelId()]
        val pane = at() == Area.PANE
        list = loaded
        channelFocus = index ?: channelFocus.coerceAtMost(loaded.size - 1)
        if (index == null && pane) focusPane(channelFocus)
        guide.rest()
        askGuide()
    }

    // ---- the channel list ------------------------------------------------------------------------

    fun groupNameOf(item: Channel): String = if (Live.isSpecial(groupId)) list.groupNameOf(item.id) ?: "" else groupName

    /** The group file index of an item, for history hints; null when unknown. */
    private fun groupIndexOf(item: Channel): Int? = if (Live.isSpecial(groupId)) list.groupIndexOf(item.id) else groupIndex.takeIf { it >= 0 }

    private fun refOf(item: Channel): String = ref(sourceId, Kind.LIVE, item.id)

    /** Shows a freshly loaded list: the empty state, the channel to land on, the pending focus. */
    private fun setItems(loaded: LiveList) {
        val pane = at() == Area.PANE
        list = loaded
        if (loaded.size == 0) {
            // Nothing to move into: focus left on the pane goes to the button now shown, else back
            // to the groups.
            focusChannels = false
            playOnBuild = ""
            focusId = ""
            showState(emptyStateFor(groupId))
            if (pane) {
                if (ListState.hasAction(listState)) focusPane() else focusGroups()
            }
            return
        }
        showState(ListState.LIST)
        // The channel to land on (coming back, last place); a fresh list starts at its top.
        val index = loaded.indexById[focusId] ?: 0
        focusId = ""
        channelFocus = index
        channelsList.requestScrollToItem(index)
        if (focusChannels || pane) {
            val go = pane || at() == Area.GROUPS || unplaced()
            focusChannels = false
            if (go) focusPane(index)
        }
        if (playOnBuild.isNotEmpty()) {
            val target = loaded.indexById[playOnBuild]
            playOnBuild = ""
            if (target != null) {
                channelAction("play", target)
                return
            }
        }
        // What the guide holds shows with the list, not a pause after it.
        guide.rest()
        askGuide()
    }

    fun onChannelFocused(index: Int) {
        onFocused(Area.PANE)
        channelFocus = index
        guide.rest()
        askGuideSoon()
    }

    fun pageChannels(pages: Int) {
        if (list.size > 0) focusPane(pageIndex(channelFocus, pages, CHANNEL_PAGE, list.size))
    }

    fun pageGroups(pages: Int) {
        if (column.isNotEmpty()) focusGroups(pageIndex(groupFocus, pages, GROUP_PAGE, column.size))
    }

    /** Favorite and lock marks and the counts of the two special groups, read from the Store once. */
    private fun refreshMarks() {
        val favorites = favEntries()
        favs = favorites.mapTo(HashSet()) { it.r }
        locks = parental.snapshot()
        lockedGroups = column.filter { !it.special && parental.isGroupLocked(sourceId, Kind.LIVE, it.name) }.mapTo(HashSet()) { it.id }
        if (column.size >= 2) {
            val recent = recentEntries().size
            if (column[0].count != favorites.size || column[1].count != recent) {
                column = listOf(column[0].copy(count = favorites.size), column[1].copy(count = recent)) + column.drop(2)
            }
        }
    }

    /** Something was written to the Store (here, in the player, in a dialog). */
    fun storeChanged() {
        if (!shown) storeDirty = true else if (started) applyStoreChange()
    }

    private fun applyStoreChange() {
        use24h = store.str("timeFormat") == "24h"
        if (sourceId.isEmpty()) return
        refreshMarks()
        // Favorites / Recently watched changed while it is open: rebuild that group.
        val open = when (groupId) {
            Live.FAV_ID -> favEntries().map { it.r }
            Live.RECENT_ID -> recentEntries().map { it.r }
            else -> return
        }
        if (open == loadedRefs) return
        val ids = open.mapNotNull { parseRef(it)?.id }
        // Focus stays on its channel, or goes to the next one left when that was removed.
        if (focusId !in ids) focusId = list.landing(channelFocus, ids.toHashSet())
        // An entry moved (a channel was watched again, as on every return from the player) or
        // left: the channels are all here, so the list on screen is put in the new order. Nothing
        // is read and no loading state shows. A new entry needs its channel: the group is read.
        if (listState == ListState.LIST && listJob?.isActive != true && loadedRefs.toHashSet().containsAll(open)) {
            loadedRefs = open
            setItems(list.reordered(ids))
            return
        }
        reopenGroup()
    }

    // ---- list states (loading, empty, error, locked) ----------------------------------------------

    private fun showState(kind: String) {
        listState = kind
    }

    private fun emptyStateFor(id: String): String = when {
        id == Live.FAV_ID -> ListState.NO_FAVORITES
        id == Live.RECENT_ID -> ListState.NO_RECENT
        column.size <= 2 -> ListState.NO_GROUPS
        else -> ListState.EMPTY_GROUP
    }

    private fun showError(text: String) {
        val pane = at() == Area.PANE || unplaced()
        errorText = text
        focusChannels = false
        list = LiveList.empty
        showState(ListState.ERROR)
        if (pane) focusPane()
    }

    /** The button of the empty state: Try again, Unlock, Add a source, Refresh. */
    fun emptyAction() {
        when (listState) {
            ListState.NO_SOURCES -> nav.go("sources")
            ListState.LOCKED -> {
                val id = groupId
                askPin(groupName) {
                    val col = Live.columnIndex(column, id)
                    if (col >= 0) {
                        groupId = ""
                        openGroup(col)
                        focusChannels = true
                    }
                }
            }
            ListState.NO_GROUPS -> refreshSource()
            ListState.ERROR -> {
                focusChannels = true
                if (column.size <= 2 && allGroups.isEmpty()) reloadKeepingPlace() else reopenGroup()
            }
        }
    }

    // ---- guide data ------------------------------------------------------------------------------

    /**
     * Now/next of the rows around the focused one. The provider is asked for one channel at a time
     * (`fetchMax` 1), so each line shows with its own answer.
     */
    private val guide = LiveGuide(scope, nowCache, { list.items }, { channelFocus }, SystemClock::elapsedRealtime) { channels, fetch ->
        app.epg.nowNext(sourceId, channels, fetch, fetchMax = 1).getOrNull()
    }

    private fun askGuideSoon() {
        guideTimer?.cancel()
        guideTimer = scope.launch {
            delay(GUIDE_SETTLE_MS)
            askGuide()
        }
    }

    /** Asks the guide for now/next of the rows around the focused one that need it. */
    private fun askGuide() {
        if (!shown || listState != ListState.LIST || sourceId.isEmpty()) return
        guide.ask()
    }

    /**
     * Stops asking the guide (the screen is covered, another list opens, a stream address is
     * asked); the rows still waiting are asked again by the next ask.
     */
    private fun dropGuide() {
        guideTimer?.cancel()
        guide.drop()
    }

    /** A guide download (XMLTV) ended: the rows show the new guide, not what the old one answered. */
    fun onEpgProgress(p: EpgProgress) {
        if (p.stage != "done" || p.sourceId != sourceId) return
        guide.renew()
        // While a stream address is asked the rows wait: they are asked once it is answered.
        if (previewJob?.isActive != true) askGuide()
    }

    /** Every 30 s: progress bars move, finished programmes roll over, ended rows are asked again. */
    fun tick() {
        nowSec = nowSec()
        askGuide()
    }

    // ---- Select, preview and full screen ---------------------------------------------------------

    /** What Select does on a channel now: "preview" or "full". */
    fun okAction(item: Channel): String = Live.okAction(previewOn, preview.ref, preview.state, refOf(item))

    /** What Select does on this channel, as the string of the details line. */
    fun okHint(item: Channel): Int = when {
        !unlocked && parental.needsPin(refOf(item), groupNameOf(item)) -> R.string.live_preview_locked
        okAction(item) == "full" -> if (previewOn) R.string.live_preview_again else R.string.live_preview_off
        else -> R.string.live_preview_idle
    }

    /** Select (action "ok") or Play (action "play") on a channel, behind the parental PIN in Ask mode. */
    fun channelAction(action: String, index: Int) {
        val item = list.items.getOrNull(index) ?: return
        if (parental.needsPin(refOf(item), groupNameOf(item))) {
            askPin(item.name) { list.indexById[item.id]?.let { runChannelAction(action, it) } }
            return
        }
        runChannelAction(action, index)
    }

    private fun runChannelAction(action: String, index: Int) {
        val item = list.items.getOrNull(index) ?: return
        if (action == "play" || okAction(item) == "full") playFull(index) else startPreview(item)
    }

    private fun startPreview(item: Channel) {
        stopPreview()
        preview = Preview(ref = refOf(item), item = item, state = "loading")
        previewRetries = StreamRetries()
        app.player.player.addListener(listener)
        requestPreviewAddress(item)
    }

    /** Asks for the preview's address and plays it, `waitMs` from now; stopping the preview ends the wait. */
    private fun requestPreviewAddress(item: Channel, waitMs: Long = 0) {
        val id = sourceId
        val r = refOf(item)
        // The stream never waits behind guide pages on the provider queue: the listing in flight
        // and the rows that wait are dropped (unmarked) and asked again once the address is answered.
        dropGuide()
        previewJob = scope.launch {
            if (waitMs > 0) {
                delay(waitMs)
                // Rows may have been asked for meanwhile.
                dropGuide()
            }
            when (val out = app.catalog.streamUrl(id, Kind.LIVE, item)) {
                // Only for the preview still waiting on this address: a late answer after a stop
                // (the app left, the screen covered, another channel) never starts a stream: every
                // stop resets the preview. Not gated on the screen being shown, because a preview
                // started by the PIN dialog's action can get its address before show() has run.
                is Outcome.Ok -> if (preview.ref == r && preview.state == "loading") app.player.play(out.data, ref = r)
                is Outcome.Err -> if (out.code != ErrorCode.CANCELLED) previewFailed(errorText(app, out))
            }
            guide.rest()
            askGuide()
        }
    }

    private fun onPlayerState(playbackState: Int) {
        if (preview.ref.isEmpty() || preview.state == "error") return
        when (playbackState) {
            Player.STATE_READY -> preview = preview.copy(state = "playing")
            Player.STATE_BUFFERING -> preview = preview.copy(state = "buffering")
            Player.STATE_ENDED -> stopPreview()
            else -> {}
        }
    }

    private fun onPreviewError(error: PlaybackException) {
        val item = preview.item ?: return
        val code = previewErrorCode(error)
        Log.w("Tsrust", "live preview error ${error.errorCode} ($code)")
        val wait = previewRetries.next(StreamError.entries.first { it.id == code })
        if (wait != null) {
            // Again with a fresh stream address (they can expire), after a pause when that may help.
            preview = preview.copy(state = "loading")
            app.player.stop(again = true)
            requestPreviewAddress(item, wait)
            return
        }
        previewFailed(streamErrorText(code))
    }

    private fun previewFailed(text: String) {
        app.player.stop()
        preview = preview.copy(state = "error", message = text)
    }

    /** Stops the preview and gives its connection back (before full screen, on hide, on a source switch). */
    fun stopPreview() {
        previewJob?.cancel()
        if (preview.ref.isNotEmpty()) {
            app.player.player.removeListener(listener)
            app.player.stop()
        }
        preview = Preview()
    }

    /**
     * Lets go of the preview without stopping its stream: the player that opens for the same
     * channel takes it over (PlayerSession.takeOver), so the picture goes on and the provider is
     * not asked for the channel a second time.
     */
    private fun handOverPreview() {
        previewJob?.cancel()
        app.player.player.removeListener(listener)
        preview = Preview()
    }

    /**
     * Full screen: the player gets the group's channels for zapping (at most Live.PLAY_CAP around
     * this one). A preview that plays this channel is handed over to it; any other stops first.
     */
    private fun playFull(index: Int) {
        val item = list.items.getOrNull(index) ?: return
        if (preview.ref == refOf(item) && app.player.holds(preview.ref)) handOverPreview() else stopPreview()
        channelFocus = index
        savePlace()
        val w = Live.playWindow(list.size, index)
        val channels = if (w.first == 0 && w.last == list.size - 1) list.items else list.items.subList(w.first, w.last + 1)
        val group = groupNameOf(item)
        // Favorites / Recently watched mix groups: the player checks each zapped channel's own group.
        val names = if (Live.isSpecial(groupId)) channels.associate { it.id to (list.groupNameOf(it.id) ?: "") } else emptyMap()
        nav.play(
            PlayRequest(
                mode = "live", sourceId = sourceId, item = item, list = channels, index = index - w.first,
                title = item.name, subtitle = group, kind = Kind.LIVE, groupName = group, groupIndex = groupIndexOf(item),
                groupNames = names,
            ),
        )
    }

    private fun streamErrorText(code: String): String = app.getString(
        when (code) {
            "auth" -> R.string.live_stream_auth
            "refused" -> R.string.live_stream_refused
            "notFound" -> R.string.live_stream_not_found
            "limit" -> R.string.live_stream_limit
            "unsupported" -> R.string.live_stream_unsupported
            "network" -> R.string.live_stream_network
            "drm" -> R.string.live_stream_drm
            else -> R.string.live_stream_unknown
        },
    )

    // ---- options menus ---------------------------------------------------------------------------

    fun channelMenu(index: Int) {
        val item = list.items.getOrNull(index) ?: return
        val r = refOf(item)
        val items = ArrayList<MenuItem>()
        items.add(MenuItem("watch", app.getString(R.string.live_menu_watch)))
        items.add(MenuItem("fav", app.getString(if (store.isFavorite(r)) R.string.live_menu_remove_favorite else R.string.live_menu_add_favorite)))
        items.add(MenuItem("hide", app.getString(R.string.live_menu_hide_channel)))
        if (parental.isEnabled()) {
            if (store.isLocked(r)) {
                items.add(MenuItem("unlock", app.getString(R.string.live_menu_unlock_channel)))
            } else {
                items.add(MenuItem("lock", app.getString(R.string.live_menu_lock_channel)))
            }
        }
        if (groupId == Live.RECENT_ID) items.add(MenuItem("clearRecent", app.getString(R.string.live_menu_clear_recent)))
        items.add(MenuItem("refresh", app.getString(R.string.live_menu_refresh)))
        nav.menu(item.name, items) { chosen ->
            // The channel is found again by id: the list may have changed under the menu.
            val at = list.indexById[item.id]
            when (chosen) {
                "refresh" -> refreshSource()
                "clearRecent" -> store.listClear(Store.HISTORY)
                "watch" -> if (at != null) channelAction("play", at)
                "fav" -> toggleFavorite(item, r)
                "hide" -> if (at != null) hideChannel(at, item, r)
                "lock" -> lock(r, item.name)
                "unlock" -> unlock(r, item.name) {}
            }
        }
    }

    fun groupMenu(col: Int) {
        val entry = column.getOrNull(col) ?: return
        val name = nameOf(entry)
        val key = Parental.groupKey(sourceId, Kind.LIVE, entry.name)
        val items = ArrayList<MenuItem>()
        if (!entry.special) {
            items.add(MenuItem("hideGroup", app.getString(R.string.live_menu_hide_group)))
            if (parental.isEnabled()) {
                if (store.isLocked(key)) {
                    items.add(MenuItem("unlockGroup", app.getString(R.string.live_menu_unlock_group)))
                } else {
                    items.add(MenuItem("lockGroup", app.getString(R.string.live_menu_lock_group)))
                }
            }
        } else if (entry.id == Live.RECENT_ID && entry.count > 0) {
            items.add(MenuItem("clearRecent", app.getString(R.string.live_menu_clear_recent)))
        }
        items.add(MenuItem("refresh", app.getString(R.string.live_menu_refresh)))
        nav.menu(name, items) { chosen ->
            when (chosen) {
                "refresh" -> refreshSource()
                "clearRecent" -> store.listClear(Store.HISTORY)
                "hideGroup" -> hideGroup(entry, key)
                "lockGroup" -> if (lock(key, entry.name)) reloadKeepingPlace()
                "unlockGroup" -> unlock(key, entry.name) { reloadKeepingPlace() }
            }
        }
    }

    private fun toggleFavorite(item: Channel, r: String) {
        // Saved with the group it came from (g), so Favorites finds the channel in one read.
        val added = store.toggleFavorite(r, item.name, g = groupIndexOf(item))
        if (added) {
            nav.toast(app.getString(R.string.live_toast_fav_added, item.name), ToastKind.Success)
        } else {
            nav.toast(app.getString(R.string.live_toast_fav_removed, item.name), ToastKind.Info)
        }
    }

    private fun hideChannel(index: Int, item: Channel, r: String) {
        if (preview.ref == r) stopPreview()
        store.setHidden(r, item.name, true)
        nav.toast(app.getString(R.string.live_toast_hidden, item.name), ToastKind.Info)
        // Gone at once; the next open leaves it out through Parental.filterItems.
        val before = list
        scope.launch {
            val after = withContext(Dispatchers.Default) { before.without(item.id) }
            if (list !== before) return@launch
            if (after.size == 0) {
                setItems(after)
            } else {
                list = after
                val next = index.coerceAtMost(after.size - 1)
                // Focus follows only when it is still in the list (it may have moved on meanwhile).
                if (at() == Area.PANE) focusPane(next) else channelFocus = next
            }
        }
    }

    private fun hideGroup(entry: LiveGroupEntry, key: String) {
        store.setHidden(key, entry.name, true)
        nav.toast(app.getString(R.string.live_toast_hidden, entry.name), ToastKind.Info)
        // Gone at once: the column drops it and the next group opens.
        val col = Live.columnIndex(column, entry.id)
        if (entry.id == groupId) groupId = ""
        buildColumn(shownGroups.filter { it.id != entry.id })
        val target = col.coerceIn(0, column.size - 1)
        focusGroups(target)
        if (groupId.isEmpty()) openGroup(target)
    }

    /** Locks a channel or group; false when the Store has no room for another lock. */
    private fun lock(key: String, name: String): Boolean {
        val ok = store.setLocked(key, name, true)
        if (ok) {
            nav.toast(app.getString(R.string.live_toast_locked, name), ToastKind.Success)
        } else {
            nav.toast(app.getString(R.string.live_toast_lock_full), ToastKind.Error)
        }
        return ok
    }

    /** Unlocking needs the PIN unless this session is unlocked. */
    private fun unlock(key: String, name: String, then: () -> Unit) {
        val run = {
            store.setLocked(key, name, false)
            nav.toast(app.getString(R.string.live_toast_unlocked, name), ToastKind.Success)
            then()
        }
        if (parental.isUnlocked()) run() else askPin(name, run)
    }

    fun refreshSource() {
        val source = store.source(sourceId) ?: return
        if (syncing) return
        syncing = true
        nav.toast(app.getString(R.string.live_toast_refreshing, source.name), ToastKind.Info)
        // The catalog is rewritten: sourcesChanged reloads the lists; this only reports the outcome.
        app.scope.launch {
            val out = app.catalog.refresh(source.id)
            syncing = false
            when (out) {
                is Outcome.Ok -> nav.toast(syncDoneText(app, source, refresh = true), ToastKind.Success)
                // Stopped by Clear cache or Reset, or the source deleted meanwhile: not a failure.
                is Outcome.Err -> if (out.code != ErrorCode.CANCELLED && store.source(source.id) != null) {
                    nav.toast(app.getString(R.string.sync_failed, source.name) + " " + errorText(app, out), ToastKind.Error)
                }
            }
        }
    }

    // ---- PIN -------------------------------------------------------------------------------------

    /** Runs `action` once the PIN is right (straight away with parental controls off). */
    private fun askPin(name: String, action: () -> Unit) {
        if (!parental.isEnabled()) {
            action()
            return
        }
        nav.pin(app.getString(R.string.par_unlock_title), unlockPromptText(app, name)) { pin ->
            if (parental.checkPin(pin)) {
                // After the dialog has closed, so an action that moves focus keeps it.
                scope.launch { action() }
                null
            } else {
                pinErrorText(app, parental.pinError())
            }
        }
    }
}

/** A failed preview as one of the codes `Live.streamError` knows. */
@OptIn(UnstableApi::class)
private fun previewErrorCode(error: PlaybackException): String {
    var status = 0
    var cause: Throwable? = error
    while (cause != null) {
        if (cause is HttpDataSource.InvalidResponseCodeException) {
            status = cause.responseCode
            break
        }
        cause = cause.cause
    }
    val kind = when (error.errorCode) {
        PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED,
        PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_TIMEOUT,
        PlaybackException.ERROR_CODE_TIMEOUT,
        -> "network"
        in 6000..6999 -> "drm"
        in 3000..4999 -> "unsupported"
        else -> ""
    }
    return Live.streamError(status, kind)
}
