// What the Guide screen holds and does (a port of roku/app/components/screens/GuideScreen.brs):
// the source, its groups (Favorites and Recently watched first), the group's channels, where the
// grid looks (a GuideView from :core), the programmes loaded for the rows on screen, and the
// guide download's status. GuideScreen.kt draws it and sends it the keys.
//
// Loading: a range request with fetch off gets what is cached for the visible rows at once;
// channels left out of its answer queue up and are fetched one request at a time (Live.fetchOrder),
// skipping rows that scrolled away, so a provider never sees more than one guide request from this screen.
package com.philly.tsrustiptv.tv.ui.guide

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.input.key.KeyEvent
import com.philly.tsrustiptv.core.CellMove
import com.philly.tsrustiptv.core.Channel
import com.philly.tsrustiptv.core.Entry
import com.philly.tsrustiptv.core.Epg
import com.philly.tsrustiptv.core.EpgGuide
import com.philly.tsrustiptv.core.EpgProgress
import com.philly.tsrustiptv.core.ErrorCode
import com.philly.tsrustiptv.core.Group
import com.philly.tsrustiptv.core.GuideAction
import com.philly.tsrustiptv.core.GuideCell
import com.philly.tsrustiptv.core.GuideView
import com.philly.tsrustiptv.core.ItemWant
import com.philly.tsrustiptv.core.Kind
import com.philly.tsrustiptv.core.Live
import com.philly.tsrustiptv.core.LiveRef
import com.philly.tsrustiptv.core.Outcome
import com.philly.tsrustiptv.core.Programme
import com.philly.tsrustiptv.core.ProgrammeWhen
import com.philly.tsrustiptv.core.Source
import com.philly.tsrustiptv.core.Store
import com.philly.tsrustiptv.core.cleanLabel
import com.philly.tsrustiptv.core.clockText
import com.philly.tsrustiptv.core.durationText
import com.philly.tsrustiptv.core.localDay
import com.philly.tsrustiptv.core.nowSec
import com.philly.tsrustiptv.core.ref
import com.philly.tsrustiptv.tv.App
import com.philly.tsrustiptv.tv.R
import com.philly.tsrustiptv.tv.ui.Hint
import com.philly.tsrustiptv.tv.ui.Navigator
import com.philly.tsrustiptv.tv.ui.PlayRequest
import com.philly.tsrustiptv.tv.ui.ToastKind
import com.philly.tsrustiptv.tv.ui.dayText
import com.philly.tsrustiptv.tv.ui.errorText
import com.philly.tsrustiptv.tv.ui.isBackKey
import com.philly.tsrustiptv.tv.ui.isChannelDownKey
import com.philly.tsrustiptv.tv.ui.isChannelUpKey
import com.philly.tsrustiptv.tv.ui.isDownKey
import com.philly.tsrustiptv.tv.ui.isFwdKey
import com.philly.tsrustiptv.tv.ui.isLastChannelKey
import com.philly.tsrustiptv.tv.ui.isLeftKey
import com.philly.tsrustiptv.tv.ui.isPlayKey
import com.philly.tsrustiptv.tv.ui.isRepeat
import com.philly.tsrustiptv.tv.ui.isRewKey
import com.philly.tsrustiptv.tv.ui.isRightKey
import com.philly.tsrustiptv.tv.ui.isUpKey
import com.philly.tsrustiptv.tv.ui.settings.unlockWithPin
import com.philly.tsrustiptv.tv.ui.widgets.MenuItem
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** A row of the groups column: a provider group, or the source's favorites or recent channels. */
internal class GuideGroup(
    val kind: String,
    val name: String,
    val index: Int = -1,
    val count: Int = 0,
    /** Favorites and Recently watched: the saved channels' ids, each with the group it was saved from. */
    val refs: List<LiveRef> = emptyList(),
    /** The provider group's id: a sync may move another group to `index`. */
    val id: String = "",
) {
    val isGroup: Boolean get() = kind == "group"
    val key: String get() = if (isGroup) "g$index" else kind
}

/** The channels of Favorites or Recently watched, with each one's real group by channel id. */
internal class VirtualList(val channels: List<Channel>, val groups: Map<String, Group>)

/** What shows instead of the grid. `action` is what its button does ("" = no button). */
internal class GuideEmpty(val action: String, val title: String, val message: String, val actionLabel: String) {
    val isError: Boolean get() = action == "retryGroups" || action == "retryGroup"
}

/** The guide download's status line: `fraction` 0..1 draws a bar. */
internal class GuideStatus(val text: String = "", val fraction: Float = -1f, val isError: Boolean = false)

/**
 * The details panel above the grid: the focused cell of the open group. `time` is the day, time
 * range and length; `status` is how far the programme is from now, or what a gap holds; `progress` is set while it airs; `catchUp` when it can be played from the
 * start.
 */
internal class GuideDetail(
    val title: String,
    val channel: Channel,
    val time: String = "",
    val status: String = "",
    val at: ProgrammeWhen? = null,
    val progress: Float? = null,
    val catchUp: Boolean = false,
    val desc: String = "",
)

/** The rest on a group before it opens when its channels must be fetched, and before its rows ask the provider. */
private const val GROUP_REST_MS = 400L

internal enum class GuideArea { NONE, GROUPS, GRID, EMPTY }

/** A wish to move focus; a new object each time, so the screen acts on every one. */
internal class GuideFocus(val area: GuideArea)

internal class GuideState(
    private val app: App,
    private val nav: Navigator,
    private val context: Context,
    private val scope: CoroutineScope,
) {
    var source by mutableStateOf<Source?>(null)
        private set
    var groups by mutableStateOf<List<GuideGroup>?>(null)
        private set
    var groupIdx by mutableIntStateOf(-1)
        private set
    var channels by mutableStateOf<List<Channel>>(emptyList())
        private set

    /** The row of focus and the first row on screen, as positions in [channels]. */
    var focusRow by mutableIntStateOf(0)
        private set
    var rowTop by mutableIntStateOf(0)
        private set
    var view by mutableStateOf(nowSec().let { EpgGuide.atNow(it, Epg.tzOffset(it)) })
        private set

    /** Programmes by channel id for the span the view holds; a channel missing here isn't loaded yet. */
    val progs = mutableStateMapOf<String, List<Programme>>()
    var busy by mutableStateOf("")
        private set
    var empty by mutableStateOf<GuideEmpty?>(null)
        private set
    var ingesting by mutableStateOf(false)
        private set
    var status by mutableStateOf(GuideStatus())
        private set
    var use24h by mutableStateOf(app.store.str("timeFormat") == "24h")
        private set

    /** The area focus was in last (it stays while focus is in the rail or a dialog). */
    var area by mutableStateOf(GuideArea.NONE)
        private set
    var focusedGroup by mutableIntStateOf(-1)
        private set
    var focusRequest by mutableStateOf<GuideFocus?>(null)
        private set

    private var started = false
    private var chanIndex: Map<String, Int> = emptyMap()
    private var realGroups: List<Group> = emptyList()
    private val virtualCache = HashMap<String, VirtualList>()

    /** For Favorites and Recently watched: each channel's real group, by channel id. */
    private var channelGroups: Map<String, Group> = emptyMap()
    private var ingestOnChannels = false
    private val asked = HashSet<String>()
    private val fetchQueue = ArrayDeque<String>()
    private val rangeJobs = ArrayList<Job>()
    private var groupsJob: Job? = null
    private var channelsJob: Job? = null
    private var fetchJob: Job? = null
    private var ingestJob: Job? = null
    private var loadTimer: Job? = null
    private var groupTimer: Job? = null
    private var wantGrid = false
    private var statusClear = 0L

    /** The channel to put focus on when the group loading now arrives (a reload keeps its place). */
    private var keepChannel: String? = null

    /** The row a reload of the groups opens again, until the new list is there. */
    private var reloadKeep: Keep? = null

    /** The screen is covered (the player may be on). */
    private var covered = false

    /** When the screen was covered with focus on what was on now; 0 when focus was elsewhere. */
    private var leftOnNow = 0L

    /** The catalog was written again while the screen was covered: groups reload when it shows. */
    private var catalogDirty = false

    /** Play's check that the open list is still the catalog's, then the player. */
    private var playJob: Job? = null

    /** The last ingest answer was "skipped" (nothing to match yet). */
    private var ingestSkipped = false

    private val now: Long get() = view.now
    private val sep = "  ·  "

    private fun t(id: Int, vararg args: Any): String = context.getString(id, *args)

    val loadingChannels: Boolean get() = busy.isNotEmpty()

    // ---- start, source, groups -------------------------------------------------------------------

    /** Shows `sourceId`'s guide, else the source picked last time, else the first with live channels. */
    fun start(sourceId: String? = null) {
        started = true
        cancelAll()
        groups = null
        setChannelList(emptyList())
        groupIdx = -1
        focusedGroup = -1
        virtualCache.clear()
        realGroups = emptyList()
        keepChannel = null
        reloadKeep = null
        catalogDirty = false
        empty = null
        busy = ""
        status = GuideStatus()
        ingesting = false
        resetLoads()
        view = nowSec().let { EpgGuide.atNow(it, Epg.tzOffset(it)) }
        val picked = pickSource(sourceId)
        source = picked
        if (picked == null) {
            showEmpty("sources", t(R.string.guide_no_sources_title), t(R.string.guide_no_sources_body), t(R.string.guide_no_sources_action))
            return
        }
        ingestOnChannels = true
        loadGroups()
    }

    private fun pickSource(sourceId: String?): Source? {
        val sources = app.store.sources()
        val want = sourceId ?: app.store.str("guideSource")
        return sources.firstOrNull { it.id == want } ?: sources.firstOrNull { it.counts.live != 0 } ?: sources.firstOrNull()
    }

    /** Sources worth offering in "Change source". */
    private fun liveSources(): List<Source> = app.store.sources().filter { it.counts.live != 0 || it.lastSync == 0L }

    private fun hasXmltv(): Boolean = source?.let { app.epg.hasXmltv(it) } == true

    private fun loadGroups() {
        val s = source ?: return
        empty = null
        busy = t(R.string.guide_loading_channels)
        groupsJob?.cancel()
        groupsJob = scope.launch {
            val out = app.catalog.groups(s.id, Kind.LIVE)
            busy = ""
            when (out) {
                is Outcome.Err -> showEmpty("retryGroups", t(R.string.guide_error_title), errorText(context, out), t(R.string.common_retry))
                is Outcome.Ok -> {
                    // Parental Hide mode and hidden groups apply here as in Live TV.
                    val real = app.parental.filterGroups(out.data, s.id, Kind.LIVE)
                    realGroups = real
                    if (real.isEmpty()) {
                        reloadKeep = null
                        keepChannel = null
                        groups = emptyList()
                        showEmpty("source", t(R.string.guide_no_channels_title), t(R.string.guide_no_channels_body, s.name), t(R.string.guide_menu_source))
                        return@launch
                    }
                    val list = ArrayList<GuideGroup>()
                    val favorites = refsFor(app.store.newestFirst(Store.FAVORITES), s.id)
                    if (favorites.isNotEmpty()) list.add(GuideGroup("fav", t(R.string.guide_favorites), refs = favorites))
                    val recent = refsFor(app.store.history(), s.id)
                    if (recent.isNotEmpty()) list.add(GuideGroup("recent", t(R.string.guide_recent), refs = recent))
                    real.mapTo(list) { GuideGroup("group", it.name, it.index, it.count, id = it.id) }
                    groups = list
                    // The guide matches the cached channels: asked once the groups are there, and
                    // again when the first group's channels are (an on-demand catalog has none before).
                    startIngest(false)
                    val k = reloadKeep
                    reloadKeep = null
                    if (k == null) {
                        selectGroup(0, true)
                    } else {
                        // A reload after a sync: the same row by kind and name, focus where it was
                        // (the column left the composition meanwhile, so focus is asked for again).
                        val i = list.indexOfFirst { it.kind == k.kind && it.name == k.name }
                        if (i < 0) keepChannel = null
                        selectGroup(i.coerceAtLeast(0), k.grid)
                        if (!k.grid) focus(GuideArea.GROUPS)
                    }
                }
            }
        }
    }

    /** Where the guide was before a reload: the open row's kind and name, and grid focus. */
    private class Keep(val kind: String, val name: String, val grid: Boolean)

    /**
     * The catalog was written again (a sync): group indexes may now point at other groups. The old
     * list closes at once, so no row, channel or Play of it can be used, and the groups are read
     * again, keeping the open row and channel where they still exist. While the screen is covered
     * the reading waits for [onActive]: nothing asks a provider while the player may be on.
     */
    private fun reloadGroups() {
        val open = groups?.getOrNull(groupIdx)
        // A second reload before the first one's list arrived keeps the first one's place.
        if (open != null) {
            reloadKeep = Keep(open.kind, open.name, area == GuideArea.GRID)
            keepChannel = focusChannel?.id
        }
        cancelLoads()
        groupsJob?.cancel()
        channelsJob?.cancel()
        groupTimer?.cancel()
        playJob?.cancel()
        virtualCache.clear()
        realGroups = emptyList()
        channelGroups = emptyMap()
        groups = null
        groupIdx = -1
        focusedGroup = -1
        setChannelList(emptyList())
        empty = null
        busy = ""
        if (covered) {
            catalogDirty = true
            return
        }
        catalogDirty = false
        loadGroups()
    }

    /** The provider groups whose names the open list's locks are checked with. */
    private fun groupsInUse(g: GuideGroup, byChannel: Map<String, Group>): Collection<Group> =
        if (g.isGroup) listOf(Group(g.id, g.name, index = g.index)) else byChannel.values.distinctBy { it.index }

    /**
     * Each group is still the one the catalog has at its index, with the same id and name (a
     * commit may move another group there while this screen shows the old list). A local read.
     */
    private suspend fun groupsStill(sourceId: String, used: Collection<Group>): Boolean {
        if (used.isEmpty()) return true
        val now = withContext(Dispatchers.IO) { app.cache.groups(sourceId, Kind.LIVE) } ?: return false
        // Names as Catalog.groups shows them.
        return used.all { g -> now.firstOrNull { it.index == g.index }?.let { it.id == g.id && cleanLabel(it.name) == g.name } == true }
    }

    /** The live entries of this source among `entries`, in order: each one's id and group hint. */
    private fun refsFor(entries: List<Entry>, sourceId: String): List<LiveRef> =
        Live.entryRefs(Live.sourceEntries(entries, sourceId, Kind.LIVE))

    fun onGroupFocused(i: Int) {
        area = GuideArea.GROUPS
        focusedGroup = i
        groupTimer?.cancel()
        if (i == groupIdx) return
        // Resting on a group shows its guide; passing over it doesn't load it. Favorites and
        // Recently watched only ever read the cache here.
        groupTimer = scope.launch {
            Live.restOnGroup(GROUP_REST_MS, held = { groupHeld(i) }) {
                if (area == GuideArea.GROUPS && focusedGroup == i && i != groupIdx) selectGroup(i, false)
            }
        }
    }

    private suspend fun groupHeld(i: Int): Boolean {
        val s = source ?: return false
        val g = groups?.getOrNull(i) ?: return false
        return !g.isGroup || Live.groupHeld(app.cache, s.id, g.index)
    }

    fun onGroupSelected(i: Int) {
        val list = groups ?: return
        if (i !in list.indices) return
        groupTimer?.cancel()
        when {
            i != groupIdx -> selectGroup(i, true)
            channels.isNotEmpty() -> focus(GuideArea.GRID)
            // This group failed to load: Select on it tries again.
            empty?.action == "retryGroup" -> selectGroup(i, true)
        }
    }

    /**
     * The keys of the groups column besides Select and Menu. Right opens the grid; Down on the
     * last group stays put. Up on the first goes on to the tab bar (the grid beside the column
     * starts level with it, so the focus search can't land there), and Back is left to the shell,
     * which also moves focus to the tab bar.
     */
    fun groupsKey(key: KeyEvent): Boolean = when {
        key.isRightKey -> {
            if (!key.isRepeat) onGroupRight()
            true
        }
        key.isDownKey -> focusedGroup >= (groups?.size ?: 0) - 1
        else -> false
    }

    private fun onGroupRight() {
        when {
            channels.isNotEmpty() ->
                if (focusedGroup >= 0 && focusedGroup != groupIdx) selectGroup(focusedGroup, true) else focus(GuideArea.GRID)
            channelsJob?.isActive == true -> wantGrid = true
            // The group failed or is empty with an action (Retry): its button.
            empty?.actionLabel?.isNotEmpty() == true -> focus(GuideArea.EMPTY)
        }
    }

    /** Loads a group's channels. `focusGrid` moves focus into the grid once they are there. */
    private fun selectGroup(i: Int, focusGrid: Boolean) {
        val list = groups ?: return
        val s = source ?: return
        if (i !in list.indices) return
        cancelLoads()
        channelsJob?.cancel()
        val keepId = keepChannel
        keepChannel = null
        groupIdx = i
        wantGrid = focusGrid
        setChannelList(emptyList())
        channelGroups = emptyMap()
        focusRow = 0
        rowTop = 0
        empty = null
        val g = list[i]
        virtualCache[g.kind]?.takeIf { !g.isGroup }?.let {
            busy = ""
            channelGroups = it.groups
            setChannels(it.channels, 0)
            return
        }
        busy = t(if (g.isGroup) R.string.guide_loading_channels else R.string.guide_finding)
        channelsJob = scope.launch {
            val found: Outcome<VirtualList> = if (g.isGroup) {
                app.catalog.channels(s.id, g.index).map { VirtualList(app.parental.filterItems(it, s.id, Kind.LIVE, g.name), emptyMap()) }
            } else {
                // Favorites and Recently watched read each channel by its id, from the group it was
                // saved in, as Live TV does (Live.loadRefs). Channels of groups this guide doesn't
                // list (hidden by parental controls) are left out.
                val listed = realGroups.associateBy { it.index }
                app.catalog.itemsByRefs(s.id, g.refs.map { ItemWant(Kind.LIVE, it.id, it.g) }).map { hits ->
                    val byId = HashMap<String, Channel>()
                    val groupOf = HashMap<String, Group>()
                    for (hit in hits) {
                        val channel = hit.item as? Channel ?: continue
                        val group = listed[hit.groupIndex] ?: continue
                        if (!app.parental.isHidden(ref(s.id, Kind.LIVE, channel.id), group.name)) {
                            byId[channel.id] = channel
                            groupOf[channel.id] = group
                        }
                    }
                    VirtualList(g.refs.mapNotNull { byId[it.id] }, groupOf)
                }
            }
            // Another group now sits at an index used (a commit under this screen, Stalker's first
            // one included, which no sourcesChanged announces): the channels read may belong to it
            // or be paired with the wrong name, so they are dropped and the groups read again.
            val used = if (g.isGroup) groupsInUse(g, emptyMap()) else found.getOrNull()?.groups?.let { groupsInUse(g, it) } ?: emptyList()
            if (!groupsStill(s.id, used)) {
                reloadGroups()
                return@launch
            }
            busy = ""
            when (found) {
                // A catalog error is not "your channels are gone": say what failed and offer Retry.
                is Outcome.Err -> {
                    showEmpty("retryGroup", t(R.string.guide_error_title), errorText(context, found), t(R.string.common_retry))
                    if (area == GuideArea.GRID) focus(GuideArea.GROUPS)
                }
                is Outcome.Ok -> {
                    if (!g.isGroup) virtualCache[g.kind] = found.data
                    channelGroups = found.data.groups
                    // The channel the player ended on, when it came back while this list loaded.
                    val want = keepChannel ?: keepId
                    keepChannel = null
                    val at = want?.let { id -> found.data.channels.indexOfFirst { it.id == id } } ?: -1
                    setChannels(found.data.channels, at.coerceAtLeast(0))
                }
            }
        }
    }

    private fun setChannelList(list: List<Channel>) {
        channels = list
        chanIndex = list.withIndex().associate { (i, c) -> c.id to i }
    }

    /** The group's channels are here: reset the rows and view, then load the visible rows' guide. */
    private fun setChannels(list: List<Channel>, focusIndex: Int) {
        setChannelList(list)
        resetLoads()
        focusRow = focusIndex.coerceIn(0, (list.size - 1).coerceAtLeast(0))
        rowTop = Epg.scrollTop(focusRow, 0, EpgGuide.ROWS, list.size)
        goNow(false)
        if (list.isEmpty()) {
            val g = groups?.getOrNull(groupIdx)
            val body = if (g == null || g.isGroup) t(R.string.guide_empty_group_body) else t(R.string.guide_gone_body, source?.name ?: "")
            showEmpty("", t(R.string.guide_empty_group_title), body, "")
            if (area != GuideArea.GROUPS) focus(GuideArea.GROUPS)
            return
        }
        empty = null
        if (ingestOnChannels) {
            ingestOnChannels = false
            // After the ask that may still be reading an empty catalog.
            val prior = ingestJob
            if (prior?.isActive == true) {
                scope.launch {
                    prior.join()
                    // Only when that ask had no channels to match; a download it did stands.
                    if (ingestSkipped) startIngest(false)
                }
            } else {
                startIngest(false)
            }
        }
        loadVisible()
        if (wantGrid || area == GuideArea.NONE || area == GuideArea.EMPTY) focus(GuideArea.GRID)
        wantGrid = false
    }

    // ---- guide data ------------------------------------------------------------------------------

    private fun resetLoads() {
        cancelLoads()
        progs.clear()
        asked.clear()
    }

    private fun cancelLoads() {
        rangeJobs.forEach { it.cancel() }
        rangeJobs.clear()
        fetchJob?.cancel()
        fetchJob = null
        fetchQueue.clear()
        loadTimer?.cancel()
        // Channels asked for but not answered are asked again later.
        asked.retainAll(progs.keys)
    }

    private fun cancelAll() {
        cancelLoads()
        groupsJob?.cancel()
        channelsJob?.cancel()
        groupTimer?.cancel()
        ingestJob?.cancel()
    }

    private fun scheduleLoad() {
        loadTimer?.cancel()
        loadTimer = scope.launch {
            delay(150)
            loadVisible()
        }
    }

    /** Asks for the guide of the visible rows (and a couple either side) that isn't held yet. */
    private fun loadVisible() {
        val s = source ?: return
        val list = channels
        if (list.isEmpty()) return
        val ask = ArrayList<Channel>()
        for (i in EpgGuide.loadRows(rowTop, list.size)) {
            val ch = list[i]
            if (ch.id.isNotEmpty() && !progs.containsKey(ch.id) && asked.add(ch.id)) ask.add(ch)
        }
        if (ask.isNotEmpty()) {
            val v = view
            rangeJobs.removeAll { !it.isActive }
            rangeJobs += scope.launch {
                val out = app.epg.range(s.id, ask, v.loadFrom, v.loadTo, fetch = false)
                val data = out.getOrNull()
                for (ch in ask) {
                    val got = data?.get(ch.id)
                    when {
                        data == null -> progs[ch.id] = emptyList()
                        got != null -> progs[ch.id] = got
                        else -> fetchQueue.addLast(ch.id)
                    }
                }
                pumpFetch()
            }
        }
        pumpFetch()
    }

    /**
     * One provider fetch at a time, for rows still on screen, the focused one first. Nothing is
     * fetched while focus moves through the groups: a group it passes is not worth a request.
     */
    private fun pumpFetch() {
        if (fetchJob?.isActive == true) return
        val s = source ?: return
        fetchJob = scope.launch {
            while (true) {
                while (groupTimer?.isActive == true) groupTimer?.join()
                val gone = fetchQueue.filter { id -> chanIndex[id]?.let { EpgGuide.worthFetching(it, rowTop) } != true }.toSet()
                asked.removeAll(gone)
                fetchQueue.removeAll(gone)
                val id = Live.fetchOrder(fetchQueue, chanIndex, channels, focusRow, channels.indices).firstOrNull() ?: break
                fetchQueue.remove(id)
                if (progs.containsKey(id)) continue
                val index = chanIndex.getValue(id)
                val v = view
                val out = app.epg.range(s.id, listOf(channels[index]), v.loadFrom, v.loadTo, fetch = true)
                progs[id] = out.getOrNull()?.get(id) ?: emptyList()
            }
        }
    }

    // ---- XMLTV ingest ----------------------------------------------------------------------------

    private fun startIngest(force: Boolean) {
        val s = source ?: return
        if (!hasXmltv()) {
            status = GuideStatus()
            return
        }
        if (ingestJob?.isActive == true && !force) return
        ingestJob?.cancel()
        if (force) {
            ingesting = true
            status = GuideStatus(t(R.string.guide_status_prepare))
        }
        ingestJob = scope.launch {
            // A guide that was downloaded announces itself through the worker's progress ("done"),
            // which reloads the rows; here only "still fresh" and failures matter.
            when (val out = app.epg.ingestNow(s.id, force)) {
                is Outcome.Ok -> {
                    ingesting = false
                    ingestSkipped = out.data.skipped
                    // A line with its own timer ("Guide updated") stays until it runs out.
                    if ((out.data.fresh || out.data.skipped) && statusClear == 0L) status = GuideStatus()
                }
                is Outcome.Err -> {
                    ingesting = false
                    // CANCELLED: Settings cleared the cache meanwhile; nothing failed.
                    if (out.code == ErrorCode.CANCELLED) status = GuideStatus() else ingestFailed(out.code, toast = false)
                }
            }
        }
    }

    fun onEpgProgress(p: EpgProgress) {
        if (p.sourceId != source?.id) return
        when (p.stage) {
            "done" -> {
                if (ingesting || status.text.isNotEmpty()) {
                    ingesting = false
                    status = GuideStatus(t(R.string.guide_status_updated))
                    statusClear = now + 60
                }
                resetLoads()
                loadVisible()
            }
            "error" -> {
                ingesting = false
                ingestFailed(p.code ?: ErrorCode.UNKNOWN, toast = true)
            }
            else -> {
                ingesting = true
                statusClear = 0
                status = when (p.stage) {
                    "parse" ->
                        if (p.total > 0) {
                            GuideStatus(t(R.string.guide_status_parse, (p.done * 100 / p.total).toInt()), p.done.toFloat() / p.total)
                        } else {
                            GuideStatus(t(R.string.guide_status_parse_bytes, (p.done / 1048576).toInt()))
                        }
                    "download" -> GuideStatus(t(R.string.guide_status_download))
                    "save" -> GuideStatus(t(R.string.guide_status_save))
                    else -> GuideStatus(t(R.string.guide_status_prepare))
                }
            }
        }
    }

    /** A failed guide download: the status line keeps what went wrong and what to do. */
    private fun ingestFailed(code: ErrorCode, toast: Boolean) {
        val text = t(R.string.guide_status_failed) + ". " + errorText(context, code)
        status = GuideStatus(text, isError = true)
        statusClear = 0
        if (toast) nav.toast(text, ToastKind.Error)
    }

    // ---- clock, store, sources -------------------------------------------------------------------

    /** Every half minute while the screen shows. */
    fun onClock() {
        val t = nowSec()
        use24h = app.store.str("timeFormat") == "24h"
        view = EpgGuide.tick(view, t, Epg.tzOffset(t))
        if (statusClear in 1..t) {
            statusClear = 0
            status = GuideStatus()
        }
    }

    /** The screen was covered (a dialog, the player) or shows again. */
    fun onActive(active: Boolean) {
        covered = !active
        if (!started) return
        if (!active) {
            leftOnNow = if (EpgGuide.onNow(view, focusProgs)) now else 0
            // Nothing asks a provider for listings while the player may be on.
            cancelLoads()
            groupTimer?.cancel()
            return
        }
        onClock()
        if (source == null) return
        startIngest(false)
        if (leftOnNow > 0 && EpgGuide.leftBehind(view, focusProgs, leftOnNow)) goNow(false)
        // A sync landed while the screen was covered: the groups are read now, the rows with them.
        if (catalogDirty) reloadGroups() else loadVisible()
    }

    fun onStoreChanged(section: String) {
        when (section) {
            Store.FAVORITES, Store.HISTORY -> virtualCache.clear()
            Store.SETTINGS -> use24h = app.store.str("timeFormat") == "24h"
        }
    }

    fun onSourcesChanged() {
        if (!started) return
        val current = source
        if (current == null) {
            if (app.store.sources().isNotEmpty()) start()
            return
        }
        val fresh = app.store.source(current.id)
        if (fresh == null) {
            area = GuideArea.NONE
            start()
            return
        }
        source = fresh
        // A sync wrote the catalog again (lastSync is set once, at its end): group indexes may now
        // name other groups, so the list closes and is read again. A finished sync may also have
        // filled a source that had nothing to show, or brought the channels a guide download had
        // nothing to match against.
        val action = empty?.action
        val filled = groupsJob?.isActive != true && (action == "retryGroups" || action == "source")
        if (fresh.lastSync != current.lastSync || filled) reloadGroups()
        startIngest(false)
    }

    /**
     * Focus follows the channel the player ended on (it may have zapped): to what is on there now
     * when the grid was on now, else at the time it was left at.
     */
    fun focusPlayed(channelId: String) {
        val index = chanIndex[channelId] ?: run {
            // The list is being read again (a sync landed while the player was on): it opens there.
            if (channels.isEmpty() && (groups == null || channelsJob?.isActive == true)) keepChannel = channelId
            return
        }
        if (index == focusRow) return
        focusRow = index
        rowTop = Epg.scrollTop(index, rowTop, EpgGuide.ROWS, channels.size)
        if (leftOnNow > 0) goNow(false)
        loadVisible()
    }

    // ---- focus -----------------------------------------------------------------------------------

    private fun focus(target: GuideArea) {
        focusRequest = GuideFocus(target)
    }

    /** The screen acted on a focus wish. */
    fun focusHandled(wish: GuideFocus) {
        if (focusRequest === wish) focusRequest = null
    }

    fun toGroups() = focus(GuideArea.GROUPS)

    fun onGridFocused() {
        area = GuideArea.GRID
        groupTimer?.cancel()
        // Nothing to stand on: an empty or failed group keeps focus on the groups.
        if (channels.isEmpty() && channelsJob?.isActive != true && groupsJob?.isActive != true) focus(GuideArea.GROUPS)
    }

    fun onEmptyFocused() {
        area = GuideArea.EMPTY
    }

    val focusChannel: Channel? get() = channels.getOrNull(focusRow)

    /** The focused row's programmes, null while they aren't loaded. */
    private val focusProgs: List<Programme>? get() = focusChannel?.let { progs[it.id] }

    /** The focused cell, null when there is no row. */
    val focusCell: GuideCell?
        get() = focusChannel?.let { EpgGuide.focusCell(view, progs[it.id]) }

    fun titleOf(p: Programme): String = p.title.ifEmpty { t(R.string.guide_untitled) }

    /** "9:00 PM – 9:30 PM": the clock texts of start and stop. */
    fun rangeText(p: Programme): String = clockText(p.start, use24h) + " – " + clockText(p.stop, use24h)

    /** "48 channels", or "" while a group fetched on demand hasn't been opened (its size is unknown). */
    fun countText(count: Int): String =
        if (count < 0) "" else context.resources.getQuantityString(R.plurals.guide_channels, count, count)

    /**
     * What the details panel says about the grid's focused cell, null for nothing to show. It stays
     * while focus is in the groups (the context block names the group).
     */
    fun detail(): GuideDetail? {
        val ch = focusChannel ?: return null
        val cell = focusCell
        if (cell == null || area == GuideArea.EMPTY) return null
        val p = cell.p
        if (p == null) {
            val loaded = progs.containsKey(ch.id) && !ingesting
            return GuideDetail(ch.name, ch, status = t(if (loaded) R.string.guide_no_data else R.string.guide_loading_data))
        }
        var time = rangeText(p) + sep + durationText(p.stop - p.start)
        if (localDay(p.start) != localDay(now)) time = dayText(context, p.start, now) + "  " + time
        val at = Epg.whenOf(p, now)
        val status = when (at) {
            ProgrammeWhen.NOW -> t(R.string.guide_left, durationText(p.stop - now))
            ProgrammeWhen.FUTURE -> t(R.string.guide_starts_in, durationText(p.start - now))
            ProgrammeWhen.PAST -> t(R.string.guide_ended)
        }
        return GuideDetail(
            title = titleOf(p),
            channel = ch,
            time = time,
            status = status,
            at = at,
            progress = if (at == ProgrammeWhen.NOW) Epg.progress(p, now).toFloat() else null,
            catchUp = at != ProgrammeWhen.FUTURE && Epg.canCatchUp(ch, p, now),
            desc = p.desc,
        )
    }

    /**
     * The key hint footer for the area in use, four keys at most; Select's label follows the
     * focused programme. Play (watch live) stays a key without a hint: Menu offers it too.
     */
    fun hints(): List<Hint> {
        val list = ArrayList<Hint>()
        val hasGroups = !groups.isNullOrEmpty()
        when {
            area == GuideArea.GRID && channels.isNotEmpty() -> {
                val ch = focusChannel
                val label = when (if (ch == null) GuideAction.LIVE else EpgGuide.action(ch, focusCell?.p, now, live = false)) {
                    GuideAction.LIVE -> R.string.guide_hint_watch
                    GuideAction.CATCH_UP -> R.string.guide_hint_catchup
                    GuideAction.DETAILS -> R.string.guide_hint_details
                }
                list.add(Hint(t(R.string.hint_ok), t(label)))
                list.add(Hint(t(R.string.hint_options), t(R.string.guide_hint_options)))
                list.add(Hint(t(R.string.hint_revfwd), t(R.string.guide_hint_day)))
                list.add(Hint(t(R.string.hint_back), t(R.string.guide_hint_groups)))
            }
            area == GuideArea.GROUPS && hasGroups -> {
                list.add(Hint(t(R.string.hint_ok), t(R.string.hint_open)))
                list.add(Hint(t(R.string.hint_options), t(R.string.guide_hint_options)))
                list.add(Hint(t(R.string.hint_back), t(R.string.guide_hint_tabs)))
            }
            else -> {
                empty?.actionLabel?.takeIf { it.isNotEmpty() }?.let { list.add(Hint(t(R.string.hint_ok), it)) }
                list.add(Hint(t(R.string.hint_back), t(if (hasGroups) R.string.guide_hint_groups else R.string.guide_hint_tabs)))
            }
        }
        return list
    }

    // ---- keys ------------------------------------------------------------------------------------

    /**
     * The keys of the grid besides Select and Menu. True when the key was used. Up on the top row
     * is left to the shell's focus search, which takes it to the tab bar.
     */
    fun gridKey(key: KeyEvent): Boolean {
        if (channels.isEmpty()) {
            // Still loading, or nothing to show: only the ways back to the groups and the tabs work.
            if (key.isBackKey || key.isLeftKey) {
                if (!key.isRepeat) focus(GuideArea.GROUPS)
                return true
            }
            return key.isDownKey || key.isRightKey
        }
        when {
            key.isUpKey -> if (focusRow == 0) return false else moveRow(-1)
            key.isDownKey -> moveRow(1)
            key.isChannelUpKey -> moveRow(-EpgGuide.ROWS)
            key.isChannelDownKey -> moveRow(EpgGuide.ROWS)
            key.isLeftKey -> moveCell(-1)
            key.isRightKey -> moveCell(1)
            key.isPlayKey -> if (!key.isRepeat) activate(true)
            key.isRewKey -> jumpDay(-1)
            key.isFwdKey -> jumpDay(1)
            key.isLastChannelKey -> goNow(true)
            key.isBackKey -> if (!key.isRepeat) focus(GuideArea.GROUPS)
            else -> return false
        }
        return true
    }

    private fun moveRow(delta: Int) {
        val count = channels.size
        if (count == 0) return
        val target = (focusRow + delta).coerceIn(0, count - 1)
        if (target == focusRow) return
        val oldTop = rowTop
        focusRow = target
        rowTop = Epg.scrollTop(target, rowTop, EpgGuide.ROWS, count)
        if (rowTop != oldTop) scheduleLoad()
    }

    private fun moveCell(delta: Int) {
        val ch = focusChannel ?: return
        when (val move = EpgGuide.moveCell(view, progs[ch.id], delta)) {
            // The start of the guide: Left goes on to the groups.
            CellMove.Groups -> focus(GuideArea.GROUPS)
            CellMove.End -> nav.toast(t(R.string.guide_end_of_guide), ToastKind.Info)
            is CellMove.To -> moveTo(move.view)
        }
    }

    /** Rewind and Fast forward: the same time a day earlier or later, inside the guide's days. */
    private fun jumpDay(direction: Int) {
        val next = EpgGuide.jumpDay(view, direction)
        if (next == null) nav.toast(t(R.string.guide_day_limit), ToastKind.Info) else moveTo(next)
    }

    /** The view moved in time; when it holds another span of data the rows load again. */
    private fun moveTo(next: GuideView) {
        val old = view
        view = next
        if (!EpgGuide.sameSpan(old, next)) {
            resetLoads()
            scheduleLoad()
        }
    }

    /** Back to the current half hour, focus on what is on now. */
    private fun goNow(reload: Boolean) {
        val old = view
        val t = nowSec()
        view = EpgGuide.atNow(t, Epg.tzOffset(t))
        if (!EpgGuide.sameSpan(old, view)) resetLoads()
        if (reload) loadVisible()
    }

    /** Select (`live` false) or Play (`live` true) on the focused cell. */
    fun activate(live: Boolean) {
        val ch = focusChannel ?: return
        val p = focusCell?.p
        when (EpgGuide.action(ch, p, now, live)) {
            GuideAction.LIVE -> playLive(ch)
            GuideAction.CATCH_UP -> playCatchUp(ch, p!!)
            GuideAction.DETAILS -> showDetails(ch, p!!)
        }
    }

    /**
     * The provider group a channel belongs to: the open group, or for Favorites and Recently
     * watched the channel's own (never the list's title): name and index, null when not known.
     */
    private fun groupOf(ch: Channel): Pair<String, Int>? {
        val g = groups?.getOrNull(groupIdx) ?: return null
        if (g.isGroup) return g.name to g.index
        return channelGroups[ch.id]?.let { it.name to it.index }
    }

    private fun request(mode: String, ch: Channel, title: String, subtitle: String): PlayRequest {
        val g = groupOf(ch)
        val open = groups?.getOrNull(groupIdx)
        // A list that mixes groups names each channel's group, so the player checks the parental
        // lock of the channel it zaps to rather than the first one's.
        val names = if (open != null && !open.isGroup) channelGroups.mapValues { it.value.name } else emptyMap()
        return PlayRequest(
            mode = mode, sourceId = source?.id ?: "", item = ch, list = channels, index = chanIndex[ch.id] ?: 0,
            title = title, subtitle = subtitle, kind = Kind.LIVE, groupName = g?.first ?: "", groupIndex = g?.second,
            groupNames = names,
        )
    }

    /** Opens the player, after the parental PIN when the channel or its group is locked (Ask mode). */
    private fun play(ch: Channel, req: PlayRequest) {
        val s = source ?: return
        val open = groups?.getOrNull(groupIdx) ?: return
        // Only a channel of the list on screen: a dialog's answer may come after a sync closed it.
        if (req.list !== channels || !chanIndex.containsKey(ch.id) || playJob?.isActive == true) return
        val used = groupsInUse(open, channelGroups)
        playJob = scope.launch {
            // The list and the group names its locks are checked with must still be the catalog's
            // (a commit no sourcesChanged announced may have moved them): else read them again.
            if (!groupsStill(s.id, used)) {
                reloadGroups()
                return@launch
            }
            if (req.list !== channels) return@launch
            if (!app.parental.needsPin(ref(s.id, Kind.LIVE, ch.id), req.groupName)) {
                nav.play(req)
                return@launch
            }
            // After the dialog has closed, so the player takes focus from the screen, not the dialog.
            unlockWithPin(nav, context, ch.name) { scope.launch { if (source?.id == s.id && req.list === channels) nav.play(req) } }
        }
    }

    private fun playLive(ch: Channel) {
        val on = progs[ch.id]?.let { Epg.nowNextOf(it, now).now }
        play(ch, request("live", ch, ch.name, if (on == null) "" else titleOf(on)))
    }

    /** Catch-up: the programme from its start. */
    private fun playCatchUp(ch: Channel, p: Programme) {
        val subtitle = ch.name + sep + dayText(context, p.start, now) + " " + rangeText(p)
        play(ch, request("catchup", ch, titleOf(p), subtitle).copy(start = p.start, duration = (p.stop - p.start).toInt(), programme = p))
    }

    private fun showDetails(ch: Channel, p: Programme) {
        var lines = dayText(context, p.start, now) + "  " + rangeText(p) + sep + durationText(p.stop - p.start) + sep + ch.name
        if (Epg.whenOf(p, now) == ProgrammeWhen.PAST && !Epg.canCatchUp(ch, p, now)) lines += "\n" + t(R.string.guide_no_catchup)
        if (p.desc.isNotEmpty()) lines += "\n" + p.desc
        nav.confirm(titleOf(p), lines, confirmLabel = t(R.string.guide_dialog_watch), cancelLabel = t(R.string.common_close)) { watch ->
            if (watch && chanIndex.containsKey(ch.id)) playLive(ch)
        }
    }

    // ---- options menu ----------------------------------------------------------------------------

    /** The Menu key: for the focused cell (`forCell`), or the screen's own options from the groups. */
    fun showMenu(forCell: Boolean) {
        val s = source ?: return
        val ch = if (forCell) focusChannel else null
        val p = if (ch != null) focusCell?.p else null
        val items = ArrayList<MenuItem>()
        if (ch != null) {
            items.add(MenuItem("live", t(R.string.guide_menu_live, ch.name)))
            if (p != null && Epg.canCatchUp(ch, p, now)) {
                val startOver = Epg.whenOf(p, now) == ProgrammeWhen.NOW
                items.add(MenuItem("catchup", t(if (startOver) R.string.guide_menu_start_over else R.string.guide_menu_catchup)))
            }
            if (p != null) items.add(MenuItem("details", t(R.string.guide_menu_details)))
            val favorite = app.store.isFavorite(ref(s.id, Kind.LIVE, ch.id))
            items.add(MenuItem("fav", t(if (favorite) R.string.guide_menu_fav_remove else R.string.guide_menu_fav_add)))
            items.add(MenuItem("now", t(R.string.guide_menu_now)))
        }
        if (hasXmltv()) items.add(MenuItem("refresh", t(R.string.guide_menu_refresh)))
        if (liveSources().size > 1) items.add(MenuItem("source", t(R.string.guide_menu_source)))
        if (items.isEmpty()) return
        nav.menu(ch?.name ?: t(R.string.nav_guide), items) { chosen ->
            when {
                chosen == "live" && ch != null -> playLive(ch)
                chosen == "catchup" && ch != null && p != null -> playCatchUp(ch, p)
                chosen == "details" && ch != null && p != null -> showDetails(ch, p)
                chosen == "fav" && ch != null -> {
                    val g = groups?.getOrNull(groupIdx)?.takeIf { it.isGroup }
                    val added = app.store.toggleFavorite(ref(s.id, Kind.LIVE, ch.id), ch.name, g = g?.index)
                    if (added) {
                        nav.toast(t(R.string.guide_fav_added, ch.name), ToastKind.Success)
                    } else {
                        nav.toast(t(R.string.guide_fav_removed, ch.name), ToastKind.Info)
                    }
                }
                chosen == "now" -> goNow(true)
                chosen == "refresh" -> startIngest(true)
                chosen == "source" -> showSourceMenu()
            }
        }
    }

    private fun showSourceMenu() {
        val items = liveSources().map { s ->
            MenuItem(s.id, if (s.id == source?.id) s.name + sep + t(R.string.guide_menu_current) else s.name, checked = s.id == source?.id)
        }
        if (items.isEmpty()) return
        nav.menu(t(R.string.guide_menu_source_title), items) { id ->
            if (id == source?.id) return@menu
            app.store.setSetting("guideSource", id)
            area = GuideArea.NONE
            start(id)
        }
    }

    // ---- empty states ----------------------------------------------------------------------------

    private fun showEmpty(action: String, title: String, message: String, actionLabel: String) {
        busy = ""
        empty = GuideEmpty(action, title, message, actionLabel)
        if (actionLabel.isNotEmpty() && (groups.isNullOrEmpty() || area == GuideArea.NONE || area == GuideArea.EMPTY)) focus(GuideArea.EMPTY)
    }

    /** The empty state's button. */
    fun onEmptyAction() {
        when (empty?.action) {
            "sources" -> nav.go("sources")
            "retryGroups" -> {
                area = GuideArea.NONE
                loadGroups()
            }
            "retryGroup" -> selectGroup(groupIdx, true)
            "source" -> showSourceMenu()
        }
    }
}
