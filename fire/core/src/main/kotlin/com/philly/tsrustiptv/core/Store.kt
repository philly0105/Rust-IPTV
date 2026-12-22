// User state (docs/design.md, Store): sources, settings and the lists, a port of
// roku/app/components/lib/Store.brs without the registry's 16 KB budget. Each section is one JSON
// file under `dir`, loaded once by the constructor (so build the Store off the main thread), kept
// in memory, and encoded and written atomically on a writer thread after a change: a setter only
// changes memory and leaves its section's new state for the writer, and changes made while a
// section waits for the writer go out as one write.
//
// Lists hold entries oldest first. A full list drops its oldest entry, except `locks` and
// `sources`, which refuse. A file that does not read back is kept under another name and its section
// starts empty. Every write publishes `changes`; a write to sources also bumps
// `sourcesChanged`. All methods are safe to call from any thread and never touch the disk on the
// caller's thread. `list`, `keys`, `watched` and `watchedSet` hand out one view of a section,
// made by the first read after a write and shared, unchangeable, by every reader until the next.
package com.philly.tsrustiptv.core

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.decodeFromStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.util.Collections
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/**
 * A list entry: `r` the ref (or a lock/hide key), `n` the name (at most 40 characters), `t` when
 * it was put (Unix seconds). Extras: `p` and `d` position and duration in seconds (positions), `g`
 * the group index the item came from (favorites, history), `s` the series ref and `e` the episode
 * label "S1 E2" (episode positions).
 */
@Serializable
data class Entry(
    val r: String,
    val n: String = "",
    val t: Long = 0,
    val p: Int? = null,
    val d: Int? = null,
    val g: Int? = null,
    val s: String? = null,
    val e: String? = null,
)

/** What `Store.changes` carries: the section written and a stamp that grows with every write. */
data class StoreChange(val section: String, val stamp: Long)

/**
 * The store. `dir` is `<filesDir>/store` in the app. With `async` false every write happens before
 * the setter returns (tests).
 */
class Store(private val dir: File, async: Boolean = true) {

    companion object {
        const val SOURCES = "sources"
        const val SETTINGS = "settings"
        const val FAVORITES = "favorites"
        const val HISTORY = "history"
        const val POSITIONS = "positions"
        const val MYLIST = "mylist"
        const val WATCHED = "watched"
        const val LOCKS = "locks"
        const val HIDDEN = "hidden"

        val sections = listOf(SOURCES, SETTINGS, FAVORITES, HISTORY, POSITIONS, MYLIST, WATCHED, LOCKS, HIDDEN)

        /** The end of the name of a file put aside, before its number: `favorites.json.bad1`. */
        private const val ASIDE = ".json.bad"

        /** How many entries each section keeps. */
        val caps = mapOf(
            SOURCES to 20, FAVORITES to 1000, HISTORY to 50, POSITIONS to 300, MYLIST to 500,
            WATCHED to 5000, LOCKS to 500, HIDDEN to 1000,
        )

        /** Written while something plays or with every channel change, so not worth a sync each time. */
        private val unsynced = setOf(HISTORY, POSITIONS)

        private val listSections = listOf(FAVORITES, HISTORY, POSITIONS, MYLIST, LOCKS, HIDDEN)

        /**
         * Defaults for every setting (the Roku channel's `st_defaultSettings`):
         *   startScreen: home | live | guide | movies | series | streaming | library | lastChannel
         *   timeFormat: 12h | 24h              accent: an accent id (ui/Theme.kt)
         *   theme: a theme id (ui/Theme.kt): midnight | oled | graphite | cinema | nord | evergreen | daylight
         *   upNext: Up next card on episodes   qualityFilter: all | hd | fhd | uhd
         *   groupLanguage: english | all       preview: Live TV preview player
         *   xtreamXmltv: fetch Xtream xmltv.php
         *   parentalEnabled, parentalMode (hide | ask), parentalPin (a salted hash), autoLockAdult
         *   rememberLastChannel, liveLast { s, g, c }, guideSource
         *   vodSort: added | az | year, vodHideWatched, vodSource, recentSearches (the last 8)
         *   streamingHidden: the ServiceId.id strings left off the Streaming wall
         *   streamingLook: full | colors | off (how much of a service's look its page takes on)
         *   streamingEntrance: the one-second opening animation of a service page
         */
        val defaultSettings: Map<String, JsonElement> = mapOf(
            "startScreen" to JsonPrimitive("home"),
            "timeFormat" to JsonPrimitive("12h"),
            "accent" to JsonPrimitive("amber"),
            "theme" to JsonPrimitive("midnight"),
            "upNext" to JsonPrimitive(true),
            "qualityFilter" to JsonPrimitive("all"),
            "groupLanguage" to JsonPrimitive("english"),
            "preview" to JsonPrimitive(true),
            "xtreamXmltv" to JsonPrimitive(false),
            "parentalEnabled" to JsonPrimitive(false),
            "parentalMode" to JsonPrimitive("hide"),
            "parentalPin" to JsonPrimitive(""),
            "autoLockAdult" to JsonPrimitive(true),
            "rememberLastChannel" to JsonPrimitive(true),
            "liveLast" to JsonObject(emptyMap()),
            "guideSource" to JsonPrimitive(""),
            "vodSort" to JsonPrimitive("added"),
            "vodHideWatched" to JsonPrimitive(false),
            "vodSource" to JsonPrimitive(""),
            "recentSearches" to JsonArray(emptyList()),
            "streamingHidden" to JsonArray(emptyList()),
            "streamingLook" to JsonPrimitive("full"),
            "streamingEntrance" to JsonPrimitive(true),
        )
    }

    private val json = Model.json
    private val lock = Any()
    private val writer: ExecutorService? = if (async) {
        Executors.newSingleThreadExecutor { r -> Thread(r, "store-writer").apply { isDaemon = true } }
    } else {
        null
    }

    private var sourceList: List<Source> = emptyList()
    private var settingMap: Map<String, JsonElement> = emptyMap()
    private val lists: Map<String, LinkedHashMap<String, Entry>> = listSections.associateWith { LinkedHashMap() }
    private val watched = LinkedHashSet<String>()
    private var stamp = 0L

    // What readers get: a section's entries, its keys and the watched refs as the last write left
    // them. Each is copied once, by the first read after a write, not once per read.
    private val listViews = HashMap<String, List<Entry>>()
    private val keyViews = HashMap<String, Set<String>>()
    private var watchedList: List<String>? = null
    private var watchedRefs: Set<String>? = null

    /**
     * Per section changed since the writer last took it, what encodes it as its latest change left
     * it: each has one write waiting. Not under the lock, so the writer never makes a setter wait.
     */
    private val unwritten = ConcurrentHashMap<String, () -> String>()

    /** Sections whose latest write failed. */
    private val failed: MutableSet<String> = Collections.synchronizedSet(HashSet())

    private val changeFlow = MutableStateFlow(StoreChange("", 0))
    private val sourcesFlow = MutableStateFlow(0)

    /** The last write: collect it to redraw marks (a favorite star, a watched tick). */
    val changes: StateFlow<StoreChange> = changeFlow

    /** Bumped when a source is added, edited, deleted or synced: reload lists. */
    val sourcesChanged: StateFlow<Int> = sourcesFlow

    init {
        dir.mkdirs()
        sourceList = read(SOURCES, ListSerializer(Source.serializer())) ?: emptyList()
        settingMap = read(SETTINGS, JsonObject.serializer()) ?: emptyMap()
        for (section in listSections) {
            read(section, ListSerializer(Entry.serializer()))?.forEach { lists.getValue(section)[it.r] = it }
        }
        read(WATCHED, ListSerializer(String.serializer()))?.let { watched.addAll(it) }
    }

    // ---- sources ---------------------------------------------------------------------------------

    /** Every saved source, in the order they were added. */
    fun sources(): List<Source> = synchronized(lock) { sourceList }

    fun source(id: String): Source? = sources().firstOrNull { it.id == id }

    /** Adds a source or replaces the one with the same id. False when it is new and 20 exist. */
    fun saveSource(source: Source): Boolean = synchronized(lock) {
        val at = sourceList.indexOfFirst { it.id == source.id }
        if (at < 0 && sourceList.size >= caps.getValue(SOURCES)) return false
        sourceList = if (at < 0) sourceList + source else sourceList.toMutableList().also { it[at] = source }
        saved(SOURCES)
        true
    }

    /**
     * Changes a saved source, e.g. `{ it.copy(lastSync = now, counts = counts) }`. False when unknown.
     * `quiet` saves the change without moving `changes` or `sourcesChanged`: for the time of a sync
     * that found nothing new, which gives no list a reason to load again.
     */
    fun updateSource(id: String, quiet: Boolean = false, change: (Source) -> Source): Boolean = synchronized(lock) {
        val at = sourceList.indexOfFirst { it.id == id }
        if (at < 0) return false
        sourceList = sourceList.toMutableList().also { it[at] = change(it[at]).copy(id = id) }
        saved(SOURCES, quiet)
        true
    }

    /** Deletes a source and every list entry that points into it. False when unknown. */
    fun deleteSource(id: String): Boolean = synchronized(lock) {
        if (sourceList.none { it.id == id }) return false
        sourceList = sourceList.filter { it.id != id }
        saved(SOURCES)
        val prefix = "$id|"
        for (section in listSections) {
            if (lists.getValue(section).keys.removeAll { it.startsWith(prefix) }) saved(section)
        }
        if (watched.removeAll { it.startsWith(prefix) }) saved(WATCHED)
        true
    }

    // ---- settings --------------------------------------------------------------------------------

    /** Every setting, defaults filled in. */
    fun settings(): Map<String, JsonElement> = synchronized(lock) { defaultSettings + settingMap }

    /** A setting, its default when never set, null for an unknown key. */
    fun setting(key: String): JsonElement? = synchronized(lock) { settingMap[key] ?: defaultSettings[key] }

    /** A setting as text ("" when missing). */
    fun str(key: String): String = setting(key).text()

    /** A setting as a boolean (false when missing). */
    fun bool(key: String): Boolean = setting(key).bool()

    /** A setting as a whole number (0 when missing). */
    fun int(key: String): Int = setting(key).int()

    fun setSetting(key: String, value: JsonElement) = synchronized(lock) {
        settingMap = settingMap + (key to value)
        saved(SETTINGS)
    }

    fun setSetting(key: String, value: String) = setSetting(key, JsonPrimitive(value))

    fun setSetting(key: String, value: Boolean) = setSetting(key, JsonPrimitive(value))

    fun setSetting(key: String, value: Int) = setSetting(key, JsonPrimitive(value))

    // ---- lists -----------------------------------------------------------------------------------

    /** A list section's entries, oldest first. The same list until the section is written again; it refuses changes. */
    fun list(section: String): List<Entry> = synchronized(lock) {
        val entries = lists[section] ?: return emptyList()
        listViews.getOrPut(section) { Collections.unmodifiableList(ArrayList(entries.values)) }
    }

    /** The same entries newest first. */
    fun newestFirst(section: String): List<Entry> = list(section).asReversed()

    /**
     * The keys (refs) of a list section, for deciding many rows at once. The same set until the
     * section is written again; it refuses changes.
     */
    fun keys(section: String): Set<String> = synchronized(lock) {
        val entries = lists[section] ?: return emptySet()
        keyViews.getOrPut(section) { Collections.unmodifiableSet(HashSet(entries.keys)) }
    }

    fun listFind(section: String, ref: String): Entry? = synchronized(lock) { lists[section]?.get(ref) }

    fun listHas(section: String, ref: String): Boolean = synchronized(lock) { lists[section]?.containsKey(ref) == true }

    /**
     * Adds or refreshes an entry: it moves to the newest end, `t` becomes now and `n` is cut to 40
     * characters. A full list drops its oldest entry, except locks, which refuse (false).
     */
    fun listPut(section: String, entry: Entry): Boolean = synchronized(lock) {
        val list = lists[section] ?: return false
        list.remove(entry.r)
        val cap = caps.getValue(section)
        if (section == LOCKS && list.size >= cap) return false
        while (list.size >= cap) list.remove(list.keys.first())
        list[entry.r] = entry.copy(t = nowSec(), n = truncate(entry.n, 40))
        saved(section)
        true
    }

    /** Removes an entry; false when it wasn't there. */
    fun listRemove(section: String, ref: String): Boolean = synchronized(lock) {
        val found = lists[section]?.remove(ref) != null
        if (found) saved(section)
        found
    }

    fun listClear(section: String) = synchronized(lock) {
        if (section == WATCHED) watched.clear() else lists[section]?.clear()
        saved(section)
    }

    /** Favorites: refs of channels, movies and series. */
    fun isFavorite(ref: String): Boolean = listHas(FAVORITES, ref)

    /** Turns a favorite on or off and returns whether it is one now. `g` is the item's group index. */
    fun toggleFavorite(ref: String, name: String, g: Int? = null): Boolean {
        if (listRemove(FAVORITES, ref)) return false
        listPut(FAVORITES, Entry(r = ref, n = name, g = g))
        return true
    }

    /** Recently watched live channels, newest first. */
    fun history(): List<Entry> = newestFirst(HISTORY)

    fun addHistory(ref: String, name: String, g: Int? = null) {
        listPut(HISTORY, Entry(r = ref, n = name, g = g))
    }

    /**
     * Saves a resume point in seconds. For an episode, `s` is the series ref and `e` its label
     * ("S1 E2"), which Continue watching and the series Resume button read.
     */
    fun setPosition(ref: String, name: String, position: Int, duration: Int, s: String? = null, e: String? = null) {
        listPut(POSITIONS, Entry(r = ref, n = name, p = position, d = duration, s = s, e = e))
    }

    fun position(ref: String): Entry? = listFind(POSITIONS, ref)

    fun clearPosition(ref: String) {
        listRemove(POSITIONS, ref)
    }

    /** Resume points with a position that aren't watched, newest first. */
    fun continueWatching(): List<Entry> = newestFirst(POSITIONS).filter { (it.p ?: 0) > 0 && !isWatched(it.r) }

    /** My List: movies and series. */
    fun inMyList(ref: String): Boolean = listHas(MYLIST, ref)

    fun toggleMyList(ref: String, name: String): Boolean {
        if (listRemove(MYLIST, ref)) return false
        listPut(MYLIST, Entry(r = ref, n = name))
        return true
    }

    /** Watched movies and episodes (refs only). */
    fun isWatched(ref: String): Boolean = synchronized(lock) { ref in watched }

    fun setWatched(ref: String, on: Boolean) = setWatchedMany(listOf(ref), on)

    /** Marks many refs at once (a season, a series) with one write. */
    fun setWatchedMany(refs: List<String>, on: Boolean) = synchronized(lock) {
        watched.removeAll(refs.toSet())
        if (on) {
            watched.addAll(refs)
            val cap = caps.getValue(WATCHED)
            while (watched.size > cap) watched.remove(watched.first())
        }
        saved(WATCHED)
    }

    /** Every watched ref, oldest first. The same list until a watched mark changes; it refuses changes. */
    fun watched(): List<String> = synchronized(lock) {
        watchedList ?: Collections.unmodifiableList(ArrayList(watched)).also { watchedList = it }
    }

    /** Every watched ref as a set, for marking many rows at once. Shared like [watched]. */
    fun watchedSet(): Set<String> = synchronized(lock) {
        watchedRefs ?: Collections.unmodifiableSet(HashSet(watched)).also { watchedRefs = it }
    }

    /**
     * Parental locks. Keys are refs or the group keys of `Parental.groupKey`. Ask `Parental`
     * whether something is locked right now; this is the raw list.
     */
    fun isLocked(key: String): Boolean = listHas(LOCKS, key)

    /** False when the lock list is full (500): a lock never drops silently. */
    fun setLocked(key: String, name: String, on: Boolean): Boolean {
        if (!on) {
            listRemove(LOCKS, key)
            return true
        }
        if (listHas(LOCKS, key)) return true
        return listPut(LOCKS, Entry(r = key, n = name))
    }

    /** Items and groups the user hid, same keys as locks. */
    fun isHidden(key: String): Boolean = listHas(HIDDEN, key)

    fun setHidden(key: String, name: String, on: Boolean) {
        if (on) listPut(HIDDEN, Entry(r = key, n = name)) else listRemove(HIDDEN, key)
    }

    // ---- flush, reset ----------------------------------------------------------------------------

    /** Waits until every pending write is on disk (call when playback ends or the app stops). */
    fun flush() {
        try {
            writer?.submit {}?.get()
        } catch (e: Exception) {
            // A write that failed has already been dropped.
        }
    }

    /** Waits like [flush]; true when the latest write of each of `sections` reached the disk. */
    fun persisted(vararg sections: String): Boolean {
        flush()
        return sections.none { it in failed }
    }

    /** Forgets everything (Settings, Data, Reset). */
    fun clearAll() = synchronized(lock) {
        sourceList = emptyList()
        settingMap = emptyMap()
        lists.values.forEach { it.clear() }
        watched.clear()
        sections.forEach { saved(it) }
        // What was put aside holds the same things, a source's login among them.
        val dropAside = { dir.listFiles()?.forEach { if (ASIDE in it.name) it.delete() } }
        writer?.execute { dropAside() } ?: dropAside()
        Unit
    }

    // ---- internals -------------------------------------------------------------------------------

    /**
     * A section changed: readers get new views, its write is queued unless one already waits, and
     * `changes` says so, unless the change is `quiet`. Call with the lock held.
     */
    private fun saved(section: String, quiet: Boolean = false) {
        listViews.remove(section)
        keyViews.remove(section)
        if (section == WATCHED) {
            watchedList = null
            watchedRefs = null
        }
        val w = writer
        if (w == null) {
            write(section, encoder(section)())
        } else if (unwritten.put(section, encoder(section)) == null) {
            // On the writer thread: the section as its latest change left it, encoded there.
            w.execute { unwritten.remove(section)?.let { encode -> write(section, encode()) } }
        }
        if (quiet) return
        stamp++
        changeFlow.value = StoreChange(section, stamp)
        if (section == SOURCES) sourcesFlow.value = sourcesFlow.value + 1
    }

    /**
     * The section's JSON, to be worked out later: it holds the section as it is now in a form
     * nothing changes any more (the readers' views), so the encoding needs no lock. Call with the
     * lock held.
     */
    private fun encoder(section: String): () -> String = when (section) {
        SOURCES -> sourceList.let { v -> { json.encodeToString(ListSerializer(Source.serializer()), v) } }
        SETTINGS -> settingMap.let { v -> { json.encodeToString(JsonObject.serializer(), JsonObject(v)) } }
        WATCHED -> watched().let { v -> { json.encodeToString(ListSerializer(String.serializer()), v) } }
        else -> list(section).let { v -> { json.encodeToString(ListSerializer(Entry.serializer()), v) } }
    }

    /**
     * Temp file, then rename, so a crash never leaves half a section. All but the `unsynced`
     * sections, which change rarely, are synced to the device before the rename, so a power cut
     * does not either. A failure is remembered in `failed`.
     */
    private fun write(section: String, text: String) {
        var ok = true
        try {
            val target = File(dir, "$section.json")
            val temp = File(dir, "$section.json.tmp")
            FileOutputStream(temp).use { out ->
                out.write(text.toByteArray(Charsets.UTF_8))
                if (section !in unsynced) out.fd.sync()
            }
            if (!temp.renameTo(target)) {
                target.delete()
                if (!temp.renameTo(target)) {
                    temp.delete()
                    ok = false
                }
            }
        } catch (e: Exception) {
            // Storage is full or gone: the value stays in memory for this run.
            ok = false
        }
        if (ok) failed.remove(section) else failed.add(section)
    }

    /** A section's file, null when there is none. One that does not read back is put aside: the section's next write would replace it. */
    @OptIn(ExperimentalSerializationApi::class)
    private fun <T> read(section: String, serializer: kotlinx.serialization.KSerializer<T>): T? {
        val file = File(dir, "$section.json")
        if (!file.isFile) return null
        return try {
            FileInputStream(file).use { json.decodeFromStream(serializer, it) }
        } catch (e: Exception) {
            var n = 1
            while (File(dir, "$section$ASIDE$n").exists()) n++
            file.renameTo(File(dir, "$section$ASIDE$n"))
            null
        }
    }
}
