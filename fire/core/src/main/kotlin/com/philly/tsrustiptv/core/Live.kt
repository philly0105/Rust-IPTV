// Live TV logic (live area): the list parts of roku/app/components/lib/Live.brs. The groups column,
// Favorites and Recently watched built from Store entries, the quality filter, what a channel row
// shows of the guide, which rows need guide data and in what order they get it (`LiveGuide`), the
// Select rule of the preview, the remembered place, and the open group's channel list, which the
// screen holds itself (the Roku `liveList` paging op has no counterpart: `loadGroup` reads,
// filters and indexes a whole group off the main thread, `loadRefs` the saved channels, each read
// by its id). The rules sit in the `Live` object; the player's own are in PlayerLogic.kt.
package com.philly.tsrustiptv.core

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlin.math.abs

/** One row of the groups column. `index` is the group's file index, -1 for the special two. */
data class LiveGroupEntry(val id: String, val name: String, val count: Int, val index: Int, val special: Boolean)

/** A saved channel to find again: its id and the group index it was saved from, when known. */
data class LiveRef(val id: String, val g: Int? = null)

/**
 * The guide data kept for one channel: when it was asked (Unix seconds), and what came back.
 * `asked` while a new answer is on its way ([LiveGuide]); the programmes are the ones known before.
 */
data class NowEntry(val at: Long, val now: Programme? = null, val next: Programme? = null, val asked: Boolean = false)

/** The remembered Live TV place (the `liveLast` setting): source, group id, channel id. */
data class LivePlace(val s: String = "", val g: String = "", val c: String = "") {
    fun toJson(): JsonObject = JsonObject(mapOf("s" to JsonPrimitive(s), "g" to JsonPrimitive(g), "c" to JsonPrimitive(c)))
}

/**
 * The channels of the open group, in order, with the position of each id. Favorites and Recently
 * watched mix groups, so their channels carry the index and name of the group each came from.
 */
class LiveList(
    val items: List<Channel>,
    private val groupIndexes: Map<String, Int> = emptyMap(),
    private val groupNames: Map<String, String> = emptyMap(),
) {
    val indexById: Map<String, Int> = HashMap<String, Int>(items.size * 2).also { map ->
        items.forEachIndexed { i, channel -> map[channel.id] = i }
    }

    val size: Int get() = items.size

    /** The group file index a channel of a mixed list came from, or null when unknown. */
    fun groupIndexOf(id: String): Int? = groupIndexes[id]

    /** The group name a channel of a mixed list came from, or null for a plain group's list. */
    fun groupNameOf(id: String): String? = groupNames[id]

    /** The list without one channel (it was hidden). */
    fun without(id: String): LiveList = LiveList(items.filter { it.id != id }, groupIndexes, groupNames)

    /**
     * The channels `ids` name, in that order, each once: Favorites or Recently watched after an
     * entry moved or left, made from the channels already here instead of reading them again.
     */
    fun reordered(ids: List<String>): LiveList =
        LiveList(ids.distinct().mapNotNull { id -> indexById[id]?.let { items[it] } }, groupIndexes, groupNames)

    /**
     * The channel focus lands on when only the channels `kept` stay: the one at `index` when it
     * does, else the next one that stays, else the last. "" when none does.
     */
    fun landing(index: Int, kept: Set<String>): String {
        for (i in index.coerceAtLeast(0) until items.size) if (items[i].id in kept) return items[i].id
        return items.lastOrNull { it.id in kept }?.id ?: ""
    }

    companion object {
        val empty = LiveList(emptyList())
    }
}

/**
 * Now/next for the rows of a channel list (Live TV's, the player's) around the focused one. What
 * the guide holds (XMLTV, a cached listing) is read at once and shown part by part, the rows
 * nearest the focused one first. A row the guide holds nothing for gets its listing from the
 * provider: one request at a time in the order of [Live.fetchOrder], each line shown as its own
 * answer arrives, and only once the rows have stood still for [REST_MS], so a held key asks the
 * provider nothing for the rows it passes.
 *
 * `lines` is the screen's map of channel id to what its row shows; a row asked and not answered
 * yet holds a mark there (`NowEntry.asked`, with the programmes known before), so it isn't asked
 * twice and shows what it can meanwhile. `list` and `focus` are read each time a row is chosen;
 * `after` is how many rows below the focused one get a line.
 * `guide` answers now/next by channel id: with `fetch` off from what is held, leaving a channel it
 * holds nothing for out; with `fetch` on for one channel, asking the provider. Null says the guide
 * failed. Everything runs on `scope`'s thread.
 */
class LiveGuide(
    private val scope: CoroutineScope,
    private val lines: MutableMap<String, NowEntry>,
    private val list: () -> List<Channel>,
    private val focus: () -> Int,
    private val uptimeMs: () -> Long,
    private val after: Int = AFTER,
    private val guide: suspend (channels: List<Channel>, fetch: Boolean) -> Map<String, NowNext>?,
) {
    /** Rows marked as asked whose answer is still to come, by channel id, each with its mark. */
    private val asked = HashMap<String, NowEntry>()

    /** Those of them the guide holds nothing for: they wait for the provider ([pump]). */
    private val queue = LinkedHashSet<String>()

    /** The channel whose listing is being fetched now, "" for none. */
    private var fetching = ""

    /** Until when (`uptimeMs`) the provider is left alone. */
    private var restUntil = 0L
    private val reads = ArrayList<Job>()
    private var pumpJob: Job? = null

    private fun window(): IntRange = Live.window(focus(), list().size, BEFORE, after)

    /** The row of each channel in `w`; of one listed twice there, the row nearer the focused one. */
    private fun places(rows: List<Channel>, w: IntRange): Map<String, Int> {
        val at = HashMap<String, Int>()
        for (i in w.sortedByDescending { abs(it - focus()) }) at[rows[i].id] = i
        return at
    }

    /** The rows just moved or came on screen: the provider is asked nothing until they have stood still. */
    fun rest() {
        restUntil = uptimeMs() + REST_MS
    }

    /** Asks for the rows around the focused one whose now/next is missing, old or over. */
    fun ask() {
        val rows = list()
        if (rows.isEmpty()) return
        val now = nowSec()
        val w = window()
        val places = places(rows, w)
        // A fetch for a row focus has left behind is given up: the rows here are fetched first.
        if (fetching.isNotEmpty() && fetching !in places) {
            pumpJob?.cancel()
            pumpJob = null
            unmark(fetching)
            fetching = ""
        }
        // A channel without an id is never answered.
        val stale = Live.staleChannels(rows, w.first, w.last, lines, now, MAX_AGE).filter { it.id.isNotEmpty() }
        if (stale.isNotEmpty()) {
            // Marked as asked, so a guide without data isn't asked again every scroll.
            val marks = stale.associate { it.id to (lines[it.id] ?: NowEntry(0)).copy(asked = true) }
            lines.putAll(marks)
            asked.putAll(marks)
            val byId = stale.associateBy { it.id }
            val parts = Live.outwards(byId.keys, places, focus(), w).map { byId.getValue(it) }.chunked(PART)
            reads.removeAll { !it.isActive }
            reads += scope.launch {
                for (part in parts) {
                    val data = guide(part, false)
                    val at = nowSec()
                    for (channel in part) {
                        // Asked again since, or dropped: this answer is not that row's any more.
                        if (asked[channel.id] !== marks[channel.id]) continue
                        val v = data?.get(channel.id)
                        when {
                            data == null -> failed(channel.id)
                            v != null -> {
                                asked.remove(channel.id)
                                lines[channel.id] = NowEntry(at, v.now, v.next)
                            }
                            else -> queue.add(channel.id)
                        }
                    }
                    pump()
                }
            }
        }
        pump()
    }

    /**
     * Fetches the waiting rows' listings, one request at a time. A focus move doesn't stop it: the
     * request in flight ends, and the next one waits until the rows have stood still and starts
     * where [Live.fetchOrder] says from where focus is then. Rows that left the window are let go:
     * they are asked again when they come back.
     */
    private fun pump() {
        if (pumpJob?.isActive == true || queue.isEmpty()) return
        pumpJob = scope.launch {
            while (queue.isNotEmpty()) {
                val wait = restUntil - uptimeMs()
                if (wait > 0) {
                    delay(wait)
                    continue
                }
                val rows = list()
                val w = window()
                val places = places(rows, w)
                val order = Live.fetchOrder(queue, places, rows, focus(), w)
                if (order.size < queue.size) {
                    val near = order.toHashSet()
                    for (gone in queue.filter { it !in near }) unmark(gone)
                }
                val id = order.firstOrNull() ?: break
                fetching = id
                val data = guide(listOf(rows[places.getValue(id)]), true)
                fetching = ""
                queue.remove(id)
                val v = data?.get(id)
                if (v == null) failed(id) else if (asked.remove(id) != null) lines[id] = NowEntry(nowSec(), v.now, v.next)
            }
        }
    }

    /**
     * The guide failed: the row keeps what it knows that isn't over, and like one that was answered
     * it is not asked again for a while.
     */
    private fun failed(id: String) {
        val mark = asked.remove(id) ?: return
        val now = nowSec()
        lines[id] = NowEntry(now, Live.cachedNow(mark, now), Live.cachedNext(mark, now))
    }

    /** A row that waits for its answer is no longer asked. */
    private fun unmark(id: String) {
        asked.remove(id)?.let { restore(id, it) }
        queue.remove(id)
    }

    /** Takes a mark off its row: what was known stays, as old as it was, so the next [ask] asks again. */
    private fun restore(id: String, mark: NowEntry) {
        if (lines[id] !== mark) return
        if (mark.now == null && mark.next == null) lines.remove(id) else lines[id] = mark.copy(asked = false)
    }

    /**
     * Stops asking (the screen is covered, another list opens, a stream address is asked): nothing
     * is read or fetched any more, and the rows whose answer had not come are unmarked here and
     * now, so the next [ask] takes them up again.
     */
    fun drop() {
        reads.forEach { it.cancel() }
        reads.clear()
        pumpJob?.cancel()
        pumpJob = null
        fetching = ""
        for ((id, mark) in asked) restore(id, mark)
        asked.clear()
        queue.clear()
    }

    /**
     * The guide has new data (a download ended): every row counts as old, so the next [ask] asks
     * for it again. The lines stay until their new answer.
     */
    fun renew() {
        drop()
        for (id in lines.keys.toList()) lines[id] = lines.getValue(id).copy(at = 0)
    }

    companion object {
        /** The rows that show now/next: this many above the focused one and below it. */
        const val BEFORE = 4
        const val AFTER = 12

        /** Rows read from the guide in one call: about what the list shows at once. */
        const val PART = 6

        /** How long the rows must stand still before the provider is asked for a listing. */
        const val REST_MS = 350L

        /** Seconds a row's answer holds before it is asked again (sooner when its programme ends). */
        const val MAX_AGE = 600L
    }
}

object Live {
    const val FAV_ID = "@fav"
    const val RECENT_ID = "@recent"

    /** The most channels the player gets for zapping (around the one that plays). */
    const val PLAY_CAP = 2000

    fun isSpecial(groupId: String): Boolean = groupId == FAV_ID || groupId == RECENT_ID

    // ---- groups column ---------------------------------------------------------------------------

    /** Store list entries whose ref points into one source's items of a kind, in the order given. */
    fun sourceEntries(entries: List<Entry>, sourceId: String, kind: String): List<Entry> {
        val prefix = "$sourceId|$kind|"
        return entries.filter { it.r.startsWith(prefix) }
    }

    /**
     * The groups column: Favorites and Recently watched first (the screen names them), then the
     * source's groups in order.
     */
    fun groupColumn(groups: List<Group>, favCount: Int, recentCount: Int): List<LiveGroupEntry> {
        val out = ArrayList<LiveGroupEntry>(groups.size + 2)
        out.add(LiveGroupEntry(FAV_ID, "", favCount, -1, true))
        out.add(LiveGroupEntry(RECENT_ID, "", recentCount, -1, true))
        groups.mapTo(out) { LiveGroupEntry(it.id, it.name, it.count, it.index, false) }
        return out
    }

    /**
     * Focus came to rest on a group of the column (Live TV, the Guide): opens it after the short
     * rest Movies gives a cached category ([Vod.REST_CACHED_MS], two repeats of a held key) when
     * `held` says it costs a read of the cache, else after `slowMs`. A focus move cancels this, so
     * a held key opens no group it passes and a walk asks the provider for none. It ends with the
     * long rest in both cases: what a group opened early asks of the provider waits for that.
     */
    suspend fun restOnGroup(slowMs: Long, held: suspend () -> Boolean, open: () -> Unit) {
        delay(Vod.REST_CACHED_MS)
        val early = held()
        if (early) open()
        delay(slowMs - Vod.REST_CACHED_MS)
        if (!early) open()
    }

    /**
     * True when opening a group reads the cache only: the group at `groupIndex` has its file, or,
     * for Favorites and Recently watched (-1), so has every group its channels (`refs`) were saved
     * from. [loadRefs] fetches an on-demand group that has none.
     */
    suspend fun groupHeld(cache: Cache, sourceId: String, groupIndex: Int, refs: List<LiveRef> = emptyList()): Boolean = withContext(Dispatchers.IO) {
        if (groupIndex >= 0) {
            cache.hasItems(sourceId, Kind.LIVE, groupIndex)
        } else {
            cache.meta(sourceId)?.lazy != true || refs.mapNotNull { it.g }.distinct().all { cache.hasItems(sourceId, Kind.LIVE, it) }
        }
    }

    /** The position of a group id in the column, or -1. */
    fun columnIndex(column: List<LiveGroupEntry>, groupId: String): Int = column.indexOfFirst { it.id == groupId }

    // ---- Favorites / Recently watched: entries to channels ---------------------------------------

    /** What to find for each entry: its id and its group hint, in entry order. */
    fun entryRefs(entries: List<Entry>): List<LiveRef> = entries.mapNotNull { e -> parseRef(e.r)?.let { LiveRef(it.id, e.g) } }

    /**
     * Adds the items of one group whose id is wanted to `found` (id to the channel and the index of
     * its group). Returns how many were new.
     */
    fun collect(items: List<Channel>, wanted: Set<String>, found: MutableMap<String, Pair<Channel, Int>>, groupIndex: Int): Int {
        var added = 0
        for (item in items) {
            if (item.id in wanted && item.id !in found) {
                found[item.id] = item to groupIndex
                added++
            }
        }
        return added
    }

    /** The found channels in entry order; entries the catalog no longer has are left out. */
    fun orderByEntries(ids: List<String>, found: Map<String, Pair<Channel, Int>>): List<Pair<Channel, Int>> =
        ids.mapNotNull { found[it] }

    // ---- the channel list ------------------------------------------------------------------------

    /**
     * The part of a list of `count` channels the player gets: all of it up to `cap`, else `cap`
     * channels around `index`.
     */
    fun playWindow(count: Int, index: Int, cap: Int = PLAY_CAP): IntRange {
        if (count <= cap) return 0 until count
        val first = (index - cap / 2).coerceIn(0, count - cap)
        return first until first + cap
    }

    /**
     * The quality filter (the `qualityFilter` setting): a tagged channel below the minimum is left
     * out; a channel whose name carries no quality tag stays.
     */
    fun filterQuality(items: List<Channel>, setting: String?): List<Channel> {
        val min = qualityOrder(setting ?: "")
        if (min == 0) return items
        return items.filter { qualityOrder(it.quality).let { q -> q == 0 || q >= min } }
    }

    /**
     * A group's channels as the screen shows them: without what parental controls or the user
     * hid, without what the quality filter leaves out. Reads and filters off the caller's thread.
     */
    suspend fun loadGroup(
        catalog: Catalog,
        parental: Parental,
        sourceId: String,
        groupIndex: Int,
        groupName: String,
        quality: String,
    ): Outcome<LiveList> = when (val out = catalog.channels(sourceId, groupIndex)) {
        is Outcome.Err -> out
        is Outcome.Ok -> withContext(Dispatchers.Default) {
            val shown = filterQuality(parental.filterItems(out.data, sourceId, Kind.LIVE, groupName), quality)
            Outcome.Ok(LiveList(shown.distinctBy { it.id }))
        }
    }

    /**
     * Favorites / Recently watched: the channels of saved entries, in their order, each read by
     * its id (`Cache.find`) from the group its entry was saved in, else from where the index lists
     * it, so no group file is decoded for the few channels saved from it. Each keeps its group's
     * index and name; hidden channels (or channels of a hidden group) are left out.
     */
    suspend fun loadRefs(
        catalog: Catalog,
        cache: Cache,
        parental: Parental,
        sourceId: String,
        entries: List<Entry>,
        quality: String,
    ): Outcome<LiveList> {
        val refs = entryRefs(entries).distinctBy { it.id }
        if (refs.isEmpty()) return Outcome.Ok(LiveList.empty)
        // Every group of the source, the ones the Categories setting leaves out included: a saved
        // channel keeps showing, under its group's name.
        var groups = withContext(Dispatchers.IO) { cache.groups(sourceId, Kind.LIVE) }
        if (groups == null) {
            val synced = catalog.groups(sourceId, Kind.LIVE)
            if (synced is Outcome.Err) return synced
            groups = withContext(Dispatchers.IO) { cache.groups(sourceId, Kind.LIVE) } ?: emptyList()
        }
        val ids = refs.map { it.id }
        val found = HashMap<String, Pair<Channel, Int>>()
        for (hit in catalog.itemsByRefs(sourceId, refs.map { ItemWant(Kind.LIVE, it.id, it.g) }).getOrNull() ?: emptyList()) {
            (hit.item as? Channel)?.let { found[it.id] = it to hit.groupIndex }
        }
        if (found.size < ids.size && withContext(Dispatchers.IO) { cache.meta(sourceId)?.lazy } == true) {
            // An on-demand group is fetched here when a saved channel's group isn't yet: only a
            // group with no file, so a channel that is gone from its group asks the provider nothing.
            val wanted = ids.toHashSet()
            for (gi in refs.filter { it.id !in found }.mapNotNull { it.g }.distinct()) {
                if (gi !in groups.indices || withContext(Dispatchers.IO) { cache.hasItems(sourceId, Kind.LIVE, gi) }) continue
                catalog.channels(sourceId, gi).getOrNull()?.let { collect(it, wanted, found, gi) }
            }
        }
        val names = groups
        return withContext(Dispatchers.Default) {
            val items = ArrayList<Channel>()
            val groupIndexes = HashMap<String, Int>()
            val groupNames = HashMap<String, String>()
            for ((channel, gi) in orderByEntries(ids, found)) {
                val name = names.getOrNull(gi)?.name ?: ""
                if (parental.isHidden(ref(sourceId, Kind.LIVE, channel.id), name)) continue
                items.add(channel)
                groupIndexes[channel.id] = gi
                groupNames[channel.id] = name
            }
            Outcome.Ok(LiveList(filterQuality(items, quality), groupIndexes, groupNames))
        }
    }

    // ---- rows ------------------------------------------------------------------------------------

    /** How far through a programme `nowSec` is, 0..1 (0 before it starts or without times). */
    fun progressOf(programme: Programme?, nowSec: Long): Float {
        if (programme == null || programme.stop <= programme.start) return 0f
        return fraction(nowSec - programme.start, programme.stop - programme.start).toFloat()
    }

    /** "9:00 PM - 9:30 PM" ("21:00 - 21:30" with `use24h`); "" without times. */
    fun timeRange(programme: Programme?, use24h: Boolean): String {
        if (programme == null || programme.start <= 0 || programme.stop <= 0) return ""
        return clockText(programme.start, use24h) + " - " + clockText(programme.stop, use24h)
    }

    /** Minutes left of a programme that is on, rounded up; 0 when it isn't on. */
    fun minutesLeft(programme: Programme?, nowSec: Long): Int {
        if (programme == null) return 0
        val remain = programme.stop - nowSec
        if (remain <= 0 || nowSec < programme.start) return 0
        return ((remain + 59) / 60).toInt()
    }

    // ---- guide data for visible rows -------------------------------------------------------------

    /** The rows to ask the guide about around the focused one, clamped; empty for an empty list. */
    fun window(focus: Int, total: Int, before: Int, after: Int): IntRange {
        if (total <= 0) return IntRange.EMPTY
        return (focus - before).coerceIn(0, total - 1)..(focus + after).coerceIn(0, total - 1)
    }

    /**
     * Channels of `items[first..last]` whose now/next is missing, older than `maxAge` seconds, or
     * whose programme on now has ended, without those already asked.
     */
    fun staleChannels(items: List<Channel>, first: Int, last: Int, cache: Map<String, NowEntry>, nowSec: Long, maxAge: Long): List<Channel> {
        val out = ArrayList<Channel>()
        for (i in first.coerceAtLeast(0)..last.coerceAtMost(items.size - 1)) {
            val item = items[i]
            val entry = cache[item.id]
            if (entry?.asked == true) continue
            val stale = entry == null || nowSec - entry.at > maxAge || (entry.now != null && entry.now.stop <= nowSec)
            if (stale) out.add(item)
        }
        return out
    }

    /**
     * The programme on now from a cache entry, or null; past its end it is the cached next one when
     * that has started.
     */
    fun cachedNow(entry: NowEntry?, nowSec: Long): Programme? {
        if (entry == null) return null
        entry.now?.let { if (it.start <= nowSec && nowSec < it.stop) return it }
        entry.next?.let { if (it.start <= nowSec && nowSec < it.stop) return it }
        return null
    }

    /** The next programme after the one on now from a cache entry, or null. */
    fun cachedNext(entry: NowEntry?, nowSec: Long): Programme? = entry?.next?.takeIf { it.start > nowSec }

    /** True while a channel's guide data is on its way: nothing known of it is no answer yet. */
    fun guideComing(channel: Channel, entry: NowEntry?): Boolean = channel.id.isNotEmpty() && (entry == null || entry.asked)

    /**
     * The order rows get their guide data in: those of `ids` whose row is inside `window`, the
     * nearest to the focused row first, the row below before the row above it. A row that left
     * the window (or the list) is not in the answer.
     */
    fun outwards(ids: Collection<String>, indexById: Map<String, Int>, focus: Int, window: IntRange): List<String> {
        val rows = ArrayList<Pair<String, Int>>(ids.size)
        for (id in ids) indexById[id]?.let { if (it in window) rows.add(id to it) }
        rows.sortWith(compareBy({ abs(it.second - focus) }, { it.second < focus }))
        return rows.map { it.first }
    }

    /**
     * The order the provider is asked for listings in: the focused row, then [outwards] the rows
     * whose channel has a guide id, then those without one. A channel without a guide id costs two
     * requests at an Xtream panel and mostly has no guide, so it holds up no row that has one.
     */
    fun fetchOrder(ids: Collection<String>, indexById: Map<String, Int>, items: List<Channel>, focus: Int, window: IntRange): List<String> =
        outwards(ids, indexById, focus, window).sortedBy { id ->
            val row = indexById.getValue(id)
            row != focus && items[row].epgId.isEmpty()
        }

    // ---- preview ---------------------------------------------------------------------------------

    /**
     * What Select on a channel does: "full" when the preview is off or already shows this channel
     * and it plays (or is starting), else "preview" (also after a preview error: Select tries
     * again).
     */
    fun okAction(previewEnabled: Boolean, previewRef: String, previewState: String, focusedRef: String): String {
        if (!previewEnabled) return "full"
        if (previewRef.isEmpty() || previewRef != focusedRef) return "preview"
        if (previewState == "error" || previewState == "stopped" || previewState == "none" || previewState == "finished") return "preview"
        return "full"
    }

    /**
     * A stream failure as one of the error codes the screen has a sentence for: auth (401), refused
     * (403), notFound (404, 410), limit (429, 458, 509), then `kind` as the player classed it
     * (unsupported, drm, network), network for a 5xx, else unknown. `status` is the HTTP status
     * the stream answered with, 0 when it had none.
     */
    fun streamError(status: Int, kind: String = ""): String = when {
        status == 401 -> "auth"
        status == 403 -> "refused"
        status == 404 || status == 410 -> "notFound"
        status == 429 || status == 458 || status == 509 -> "limit"
        kind == "unsupported" || kind == "drm" || kind == "network" -> kind
        status >= 500 -> "network"
        else -> "unknown"
    }

    // ---- last place ------------------------------------------------------------------------------

    /** The remembered place from the `liveLast` setting; fields missing from it read "". */
    fun lastPlace(v: JsonElement?): LivePlace {
        val a = v.obj()
        return LivePlace(a["s"].text(), a["g"].text(), a["c"].text())
    }

    /** The source to open: the requested one when it exists, else the remembered one, else the first. */
    fun pickSource(sources: List<Source>, requested: String, remembered: String): String {
        if (sources.isEmpty()) return ""
        for (id in listOf(requested, remembered)) {
            if (id.isNotEmpty() && sources.any { it.id == id }) return id
        }
        return sources[0].id
    }
}
