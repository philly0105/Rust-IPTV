// The core's speed benchmark: `gradlew :core:bench` (core/build.gradle.kts) runs main() below.
//
// It times what the screens ask of the core, each call made the way the screen makes it (the
// caller is named beside every operation), over the library BenchLibrary.kt writes. An operation
// runs a fixed number of times after a fixed number of warm-up calls, and the whole list of
// operations is gone through three times, so a busy minute of the machine touches a third of an
// operation's runs at most. Its entry holds the median, the fastest and the worst run in
// milliseconds, the first (cold) call, and the bytes allocated by all threads and the garbage
// collector's time during a run. The numbers come from HotSpot on a PC, which is many times faster than a Fire TV
// Stick: read them as before/after ratios, not as what a viewer waits.
//
// System properties:
//   bench.out    the JSON file to write; a run with the same label replaces its earlier entry
//   bench.md     a readable table of every run in that JSON (optional)
//   bench.label  the name of this run in the JSON (default "default")
//   bench.dir    where the library is kept between runs (default build/bench)
//   bench.scale  full (default) or small
//   bench.only   comma-separated name prefixes: run only these operations
//   bench.passes how many times the list of operations is gone through (default 3)
//   bench.quick  true: one pass, one warm-up and two runs at most (to check the benchmark itself)
//   bench.render true: measure nothing, write bench.md again from bench.out
package com.philly.tsrustiptv.core.bench

import com.philly.tsrustiptv.core.Cache
import com.philly.tsrustiptv.core.Catalog
import com.philly.tsrustiptv.core.Channel
import com.philly.tsrustiptv.core.Epg
import com.philly.tsrustiptv.core.EpgGuide
import com.philly.tsrustiptv.core.EpgService
import com.philly.tsrustiptv.core.FeaturedDetails
import com.philly.tsrustiptv.core.Group
import com.philly.tsrustiptv.core.Home
import com.philly.tsrustiptv.core.HomeLoad
import com.philly.tsrustiptv.core.HomeResolver
import com.philly.tsrustiptv.core.HomeStamp
import com.philly.tsrustiptv.core.HomeWords
import com.philly.tsrustiptv.core.Http
import com.philly.tsrustiptv.core.HttpOptions
import com.philly.tsrustiptv.core.HttpResult
import com.philly.tsrustiptv.core.Import
import com.philly.tsrustiptv.core.ItemWant
import com.philly.tsrustiptv.core.Kind
import com.philly.tsrustiptv.core.Live
import com.philly.tsrustiptv.core.LiveGuide
import com.philly.tsrustiptv.core.LiveList
import com.philly.tsrustiptv.core.M3u
import com.philly.tsrustiptv.core.M3uLines
import com.philly.tsrustiptv.core.M3uParser
import com.philly.tsrustiptv.core.Model
import com.philly.tsrustiptv.core.Movie
import com.philly.tsrustiptv.core.NowEntry
import com.philly.tsrustiptv.core.Outcome
import com.philly.tsrustiptv.core.Parental
import com.philly.tsrustiptv.core.ProviderRegistry
import com.philly.tsrustiptv.core.SearchFlow
import com.philly.tsrustiptv.core.SearchUi
import com.philly.tsrustiptv.core.ServiceId
import com.philly.tsrustiptv.core.ServiceRows
import com.philly.tsrustiptv.core.Store
import com.philly.tsrustiptv.core.StreamingFiles
import com.philly.tsrustiptv.core.StreamingGroups
import com.philly.tsrustiptv.core.StreamingIndex
import com.philly.tsrustiptv.core.StreamingQueries
import com.philly.tsrustiptv.core.Vod
import com.philly.tsrustiptv.core.VodCategory
import com.philly.tsrustiptv.core.VodCounts
import com.philly.tsrustiptv.core.VodOpen
import com.philly.tsrustiptv.core.VodViews
import com.philly.tsrustiptv.core.XtreamIndexer
import com.philly.tsrustiptv.core.nowSec
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import java.io.BufferedInputStream
import java.io.File
import java.io.FileInputStream
import java.lang.management.ManagementFactory
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.atomic.AtomicInteger

/** What a run of the benchmark is asked. */
class BenchOptions(
    val dir: File,
    val out: File? = null,
    val md: File? = null,
    val label: String = "default",
    val sizes: BenchSizes = BenchSizes(),
    val only: List<String> = emptyList(),
    val quick: Boolean = false,
    val passes: Int = 3,
    val log: (String) -> Unit = ::println,
)

/** One operation's measurements. */
internal class Op(val name: String, val screen: String, val notes: String) {
    var firstMs = -1.0
    val ms = ArrayList<Double>()
    val alloc = ArrayList<Long>()
    val gcMs = ArrayList<Long>()
    var result = ""
    var failed: String? = null
}

/** Times operations: a cold call, `warm` more unmeasured calls, then `runs` measured ones. */
internal class Harness(private val quick: Boolean, private val only: List<String>, private val log: (String) -> Unit) {
    val ops = ArrayList<Op>()
    private val threads = ManagementFactory.getThreadMXBean() as? com.sun.management.ThreadMXBean

    /** True when the benchmark itself is being checked: as few runs as possible. */
    val quickRuns: Boolean get() = quick

    fun wanted(name: String): Boolean = only.isEmpty() || only.any { name.startsWith(it) }

    /** True when some operation whose name starts with `prefix` is wanted. */
    fun wantedAny(prefix: String): Boolean = only.isEmpty() || only.any { it.startsWith(prefix) || prefix.startsWith(it) }

    /** Bytes allocated so far by the threads alive now. */
    private fun allocated(): Long {
        val t = threads ?: return 0
        return try {
            t.getThreadAllocatedBytes(t.allThreadIds).sumOf { maxOf(it, 0L) }
        } catch (e: UnsupportedOperationException) {
            0
        }
    }

    /** Milliseconds the collectors have spent so far. */
    private fun collected(): Long = ManagementFactory.getGarbageCollectorMXBeans().sumOf { maxOf(it.collectionTime, 0L) }

    private fun entry(name: String, screen: String, notes: String): Op =
        ops.firstOrNull { it.name == name } ?: Op(name, screen, notes).also { ops += it }

    /**
     * One call of `body`, measured unless `count` is off. The first call of an operation is its
     * cold one: kept apart as `firstMs`, with what it answered as the operation's result.
     */
    suspend fun sample(name: String, screen: String, notes: String, count: Boolean, body: suspend () -> String) {
        val op = entry(name, screen, notes)
        val before = allocated()
        val gcBefore = collected()
        val start = System.nanoTime()
        val result = withTimeout(TIMEOUT_MS) { body() }
        val ms = (System.nanoTime() - start) / 1e6
        val bytes = maxOf(allocated() - before, 0L)
        if (op.firstMs < 0) {
            op.firstMs = ms
            op.result = result
        }
        if (count) {
            op.ms += ms
            op.alloc += bytes
            op.gcMs += collected() - gcBefore
        }
    }

    /**
     * An operation on its own: `setup(run)` is not timed, `body(run)` is and answers a short
     * description of what it got (counts only), which is kept from the first call.
     */
    suspend fun op(
        name: String,
        screen: String,
        notes: String = "",
        warm: Int = 5,
        runs: Int = 15,
        setup: suspend (run: Int) -> Unit = {},
        body: suspend (run: Int) -> String,
    ) {
        if (!wanted(name)) return
        val op = entry(name, screen, notes)
        val warmups = if (quick) minOf(warm, 1) else warm
        val measured = if (quick) minOf(runs, 2) else runs
        // Garbage of the operations before is not this one's to clear.
        System.gc()
        try {
            // The cold call counts as a run when there is no warm-up at all.
            for (run in 0 until warmups + measured) {
                setup(run)
                sample(name, screen, notes, count = run >= warmups) { body(run) }
            }
        } catch (e: Throwable) {
            fail(op, e)
        }
        report(op)
    }

    fun fail(op: Op, e: Throwable) {
        op.failed = when (e) {
            is TimeoutCancellationException -> "timed out after ${TIMEOUT_MS / 60_000} minutes"
            is OutOfMemoryError -> "OutOfMemoryError"
            else -> e.javaClass.simpleName + (e.message?.let { ": $it" } ?: "")
        }
        System.gc()
    }

    fun report(op: Op) {
        val text = if (op.ms.isEmpty()) {
            "FAILED ${op.failed}"
        } else {
            "median ${fmt(median(op.ms))} ms, min ${fmt(op.ms.min())} ms, max ${fmt(op.ms.max())} ms, first ${fmt(op.firstMs)} ms, ${op.ms.size} runs" +
                (op.failed?.let { "; then FAILED $it" } ?: "") + "; ${op.result}"
        }
        log("  ${op.name.padEnd(34)} $text")
    }

    companion object {
        const val TIMEOUT_MS = 20 * 60_000L

        fun median(values: List<Double>): Double {
            val s = values.sorted()
            return if (s.isEmpty()) 0.0 else if (s.size % 2 == 1) s[s.size / 2] else (s[s.size / 2 - 1] + s[s.size / 2]) / 2
        }

        fun fmt(v: Double): String = String.format(Locale.ROOT, if (v < 10) "%.2f" else "%.1f", v)
    }
}

/** The app's object graph, built as App.onCreate builds it (the player and OkHttp aside). */
internal class Graph(storeDir: File, cacheDir: File, http: Http, idle: () -> Long) {
    val store = Store(storeDir)
    val cache = Cache(cacheDir)
    val parental = Parental(store)
    val catalog = Catalog(store, cache, http, parental, registry = ProviderRegistry.default(), relay = { Import.relay(store) })
    val indexer = XtreamIndexer(catalog, store, cache, idleFor = idle)
    val streamingIndex = StreamingIndex(store, cache, parental, catalog.syncProgress, catalog.cleared, indexer.revision, indexer::willFill, idleFor = idle, indexerActive = { indexer.active })
    val featured = FeaturedDetails(catalog, cache, parental, store)
    val epg = EpgService(catalog, cache, store, http)
}

private object Words : HomeWords {
    override fun left(time: String): String = "$time left"
    override fun resumeAt(time: String): String = "Resume at $time"
    override fun seasons(count: Int): String = if (count == 1) "1 season" else "$count seasons"
    override fun rated(rating: String): String = "Rated $rating"
}

private fun <T> Outcome<T>.must(what: String): T = when (this) {
    is Outcome.Ok -> data
    is Outcome.Err -> error("$what: ${code.id} $message")
}

object BenchRunner {
    private const val XT = BenchLibrary.XT
    private const val M3U = BenchLibrary.M3U

    /** The gate of the background work is open: the app has been idle for a long time. */
    private val IDLE: () -> Long = { 3_600_000L }

    @JvmStatic
    fun main(args: Array<String>) {
        val p = { key: String -> System.getProperty(key)?.takeIf { it.isNotBlank() } }
        val options = BenchOptions(
            dir = File(p("bench.dir") ?: "build/bench"),
            out = p("bench.out")?.let { File(it) },
            md = p("bench.md")?.let { File(it) },
            label = p("bench.label") ?: "default",
            sizes = if (p("bench.scale") == "small") BenchSizes.small() else BenchSizes(),
            only = (p("bench.only") ?: "").split(',').map { it.trim() }.filter { it.isNotEmpty() },
            quick = p("bench.quick") == "true",
            passes = p("bench.passes")?.toIntOrNull()?.coerceIn(1, 20) ?: 3,
        )
        if (p("bench.render") == "true") render(options) else run(options)
        // Store writer threads and the guide's scope are daemons or idle: nothing keeps the JVM.
        System.exit(0)
    }

    /** Writes the table again from the JSON a run wrote. */
    fun render(o: BenchOptions) {
        val out = o.out ?: error("bench.out names no file")
        val md = o.md ?: error("bench.md names no file")
        md.writeText(BenchReport.markdown(Json.parseToJsonElement(out.readText()).jsonObject, out, md))
        o.log("bench: wrote $md")
    }

    /** Runs the benchmark and answers this run's entry of the JSON. */
    fun run(o: BenchOptions): JsonObject = runBlocking {
        val runtime = Runtime.getRuntime()
        o.log("bench: library in ${o.dir}, heap ${runtime.maxMemory() shr 20} MB")
        val started = System.currentTimeMillis()
        val lib = BenchLibrary.ensure(o.dir, o.sizes)
        val http = lib.http()
        val g = Graph(lib.storeDir, lib.cacheDir, http, IDLE)
        val now = nowSec()
        val programmes = lib.writeGuide(g.cache, now)
        val facts = lib.facts(g.store, g.cache)
        o.log("bench: library ready after ${(System.currentTimeMillis() - started) / 1000} s")

        val h = Harness(o.quick, o.only, o.log)
        var prepError: String? = null
        val passes = if (o.quick) 1 else o.passes
        try {
            for (pass in 1..passes) {
                if (passes > 1) o.log("bench: pass $pass of $passes (the numbers shown are of every pass so far)")
                operations(h, lib, g, http, now)
            }
        } catch (e: Throwable) {
            // What was measured so far is still written.
            prepError = e.javaClass.simpleName + (e.message?.let { ": $it" } ?: "")
            o.log("bench: stopped early, $prepError")
        }
        g.store.flush()

        val entry = buildJsonObject {
            put("label", o.label)
            put("date", SimpleDateFormat("yyyy-MM-dd HH:mm", Locale.ROOT).format(Date()))
            put("jvm", System.getProperty("java.vm.name") + " " + System.getProperty("java.version"))
            put("maxHeapMb", runtime.maxMemory() shr 20)
            put("jvmArgs", JsonArray(ManagementFactory.getRuntimeMXBean().inputArguments.filter { it.startsWith("-X") }.map { JsonPrimitive(it) }))
            put("os", System.getProperty("os.name") + " " + System.getProperty("os.arch"))
            put("cpus", runtime.availableProcessors())
            put("scale", if (o.sizes == BenchSizes()) "full" else "other")
            put("passes", passes)
            if (o.quick) put("quick", true)
            if (prepError != null) put("stoppedEarly", prepError)
            put("library", libraryJson(lib, facts, programmes))
            put("operations", buildJsonArray { for (op in h.ops) add(opJson(op)) })
        }
        if (o.out != null) {
            val root = merge(o.out, entry)
            o.out.absoluteFile.parentFile?.mkdirs()
            o.out.writeText(PRETTY.encodeToString(JsonObject.serializer(), root) + "\n")
            o.log("bench: wrote ${o.out}")
            if (o.md != null) {
                o.md.absoluteFile.parentFile?.mkdirs()
                o.md.writeText(BenchReport.markdown(root, o.out, o.md))
                o.log("bench: wrote ${o.md}")
            }
        }
        entry
    }

    // ---- the operations --------------------------------------------------------------------------

    private suspend fun operations(h: Harness, lib: BenchLibrary, g: Graph, http: Http, now: Long) {
        val home = Home(g.store, g.parental, Words)
        val resolver = HomeResolver(g.catalog, g.cache)
        val quality = g.store.str("qualityFilter")

        // ---- start ----
        h.op("start.graph", "Cold start: App.onCreate builds Store, Cache, Parental, Catalog, the indexers and the guide worker", "the Store reads its nine files") {
            val fresh = Graph(lib.storeDir, lib.cacheDir, http, IDLE)
            "${fresh.store.sources().size} sources, ${fresh.store.list(Store.FAVORITES).size} favourites, ${fresh.store.watched().size} watched"
        }

        // The Streaming index must exist for start-up and the Streaming screens; the timed build
        // from nothing comes last.
        if (h.wantedAny("start.streaming") || h.wantedAny("streaming")) {
            if (StreamingFiles.loadCurrent(g.cache) == null) {
                val report = g.streamingIndex.refresh()
                check(report.merged && !report.outOfMemory) { "the Streaming index could not be built (out of memory: ${report.outOfMemory})" }
            }
        }
        var adopting: Graph? = null
        h.op(
            "start.streaming-adopt", "Cold start: StreamingIndex.run loads the generation on disk (Streaming tab ready)",
            "the gate is held shut, so no build follows", 
            setup = { adopting = Graph(lib.storeDir, lib.cacheDir, http) { 0L } },
        ) {
            val index = adopting!!.streamingIndex
            coroutineScope {
                val job = launch(Dispatchers.IO) { index.run() }
                index.status.first { it.ready }
                job.cancelAndJoin()
            }
            "generation ${index.status.value.generation}"
        }

        // ---- Home, Library ----
        val homeLists = listOf(Home.RESUME, Home.FAV_LIVE, Home.HISTORY, Home.MYLIST)
        // What Home keeps of its last load while the app runs (the app's HomeMemory).
        var keptStamp: HomeStamp? = null
        var kept: HomeLoad? = null
        h.op("home.load", "Home: HomeResolver.load of Continue watching, favourite channels, history, My List and Recently added, then Home.homeRails and the hero") {
            val ids = g.store.sources().map { it.id }
            val stamp = resolver.stamp(g.store.changes.value.stamp, g.store.sourcesChanged.value, false, 0, ids)
            val data = resolver.load(home.requestLists(homeLists), ids, 30, Home.railLimits, home::shows)
            val rails = home.homeRails(data)
            val hero = Home.pickHeroes(rails).firstOrNull()
            if (hero != null) home.heroActions(hero.card)
            Home.missingDetails(Home.homeRows(rails)[0].cards, emptySet())
            check(rails.sumOf { it.cards.size } > 0) { "Home is empty" }
            keptStamp = stamp
            kept = data
            rails.joinToString(", ") { "${it.id} ${it.cards.size}" }
        }
        h.op(
            "home.again", "Home again with nothing changed (a return from another tab): the first frame's rails from the load kept in memory, then HomeResolver.stamp and detailsArrived find nothing to load",
            "before the load was kept, this was home.load once more",
        ) {
            val ids = g.store.sources().map { it.id }
            val stamp = resolver.stamp(g.store.changes.value.stamp, g.store.sourcesChanged.value, false, 0, ids)
            // Run without home.load: the first call makes the load the others find kept.
            val last = kept ?: resolver.load(home.requestLists(homeLists), ids, 30, Home.railLimits, home::shows).also {
                keptStamp = stamp
                kept = it
            }
            check(keptStamp!!.showsUnder(stamp)) { "the kept load may not be shown" }
            val rails = home.homeRails(last)
            val hero = Home.pickHeroes(rails).firstOrNull()
            if (hero != null) home.heroActions(hero.card)
            Home.missingDetails(Home.homeRows(rails)[0].cards, emptySet())
            check(keptStamp == stamp) { "the stamp moved though nothing changed" }
            check(!resolver.detailsArrived(last)) { "details arrived though nothing changed" }
            rails.joinToString(", ") { "${it.id} ${it.cards.size}" }
        }
        h.op("library.load", "Library: HomeResolver.load of every favourite, My List, resume points and history, then the four tabs' sections") {
            val data = resolver.load(home.requestLists(listOf(Home.FAVORITES, Home.MYLIST, Home.RESUME, Home.HISTORY)), emptyList(), 0)
            Home.libraryTabs.joinToString(", ") { tab -> "$tab ${home.librarySections(tab, data).sumOf { it.cards.size }}" }
        }

        h.op("library.first", "Library opens: HomeResolver.load of the one list its first section shows (Favorites), then that section's rails", "the other three lists follow once these rails are on screen") {
            val data = resolver.load(home.requestLists(listOf(Home.tabList("favorites"))), emptyList(), 0)
            "favorites ${home.librarySections("favorites", data).sumOf { it.cards.size }}"
        }

        // ---- Live TV ----
        val liveGroups = g.parental.filterGroups(g.catalog.groups(XT, Kind.LIVE).must("live groups"), XT, Kind.LIVE)
        val favEntries = Live.sourceEntries(g.store.list(Store.FAVORITES), XT, Kind.LIVE)
        val firstLive = liveGroups.first()
        val largestLive = liveGroups.maxByOrNull { it.count }!!
        h.op("live.groups", "Live TV opens: Catalog.groups, the parental filter and the groups column (LiveState.loadSource)") {
            val groups = g.parental.filterGroups(g.catalog.groups(XT, Kind.LIVE).must("live groups"), XT, Kind.LIVE)
            val column = Live.groupColumn(groups, favEntries.size, Live.sourceEntries(g.store.history(), XT, Kind.LIVE).size)
            "${column.size} rows of ${g.cache.groups(XT, Kind.LIVE)?.size} groups"
        }
        h.op("live.group.first", "Live TV: the first group's channels (Live.loadGroup)") {
            "${Live.loadGroup(g.catalog, g.parental, XT, firstLive.index, firstLive.name, quality).must("group").size} channels"
        }
        h.op("live.group.largest", "Live TV: the largest group's channels (Live.loadGroup)") {
            "${Live.loadGroup(g.catalog, g.parental, XT, largestLive.index, largestLive.name, quality).must("group").size} channels"
        }
        val zapChannels = g.catalog.channels(XT, largestLive.index).must("channels").filter { !it.name.startsWith("#") }
        h.op("live.zap.address", "Channel zap, the core's share: Catalog.streamUrl builds the stream address (LiveState, PlayerSession)", "on the account; the provider reads xt-meta.json each time") { run ->
            val address = g.catalog.streamUrl(XT, Kind.LIVE, zapChannels[run % zapChannels.size]).must("stream address")
            "format ${address.format.ifEmpty { "none" }}"
        }
        h.op("live.favorites", "Live TV: Favorites (Live.loadRefs: each channel read by its id from the group it was saved in)") {
            "${Live.loadRefs(g.catalog, g.cache, g.parental, XT, favEntries, quality).must("favourites").size} of ${favEntries.size} channels"
        }
        // A Cache of its own each run: the screens' one holds what the runs before read.
        var started: Graph? = null
        h.op(
            "live.favorites.first", "Live TV: Favorites the first time after a start (Live.loadRefs by a Cache with nothing in memory)",
            setup = { started = Graph(lib.storeDir, lib.cacheDir, http, IDLE) },
        ) {
            val c = started!!
            "${Live.loadRefs(c.catalog, c.cache, c.parental, XT, favEntries, quality).must("favourites").size} of ${favEntries.size} channels"
        }
        val recentEntries = Live.sourceEntries(g.store.history(), XT, Kind.LIVE)
        h.op("live.recent", "Live TV: Recently watched (Live.loadRefs over the history)") {
            "${Live.loadRefs(g.catalog, g.cache, g.parental, XT, recentEntries, quality).must("recent").size} of ${recentEntries.size} channels"
        }
        val recentList = Live.loadRefs(g.catalog, g.cache, g.parental, XT, recentEntries, quality).must("recent")
        val recentIds = recentList.items.map { it.id }
        h.op(
            "live.recent.return", "Live TV: back from the player to Recently watched, the channel that played now first (LiveState.applyStoreChange: LiveList.reordered)",
            "the list on screen in the new order; nothing is read",
        ) { run ->
            val played = recentIds[run % recentIds.size]
            "${recentList.reordered(listOf(played) + (recentIds - played)).size} channels"
        }
        h.op("guide.favorites", "Guide opens on Favorites: Catalog.itemsByRefs for the favourite channels, each with the group it was saved in, kept when the guide lists that group (GuideState.selectGroup)") {
            val refs = Live.entryRefs(Live.sourceEntries(g.store.newestFirst(Store.FAVORITES), XT, Kind.LIVE))
            val hits = g.catalog.itemsByRefs(XT, refs.map { ItemWant(Kind.LIVE, it.id, it.g) }).must("favourites")
            val byIndex = liveGroups.associateBy { it.index }
            val shown = hits.count { hit -> byIndex[hit.groupIndex]?.let { !g.parental.isHidden(hit.ref, it.name) } == true }
            "$shown of ${refs.size} channels"
        }

        // ---- Movies and Series ----
        for (kind in listOf(Kind.MOVIE, Kind.SERIES)) {
            val tab = if (kind == Kind.MOVIE) "movies" else "series"
            val screen = if (kind == Kind.MOVIE) "Movies" else "Series"
            val sort = Vod.sortKey(g.store.str("vodSort"))
            val groups = vodGroups(g, XT, kind)
            val marks = Vod.marks(g.store, kind, XT)
            val categories = Vod.categories(kind, groups, VodCounts(Vod.totalCount(groups), marks.continueRefs.size, marks.myListRefs.size))
            val firstCat = categories.first { it.groupIndex >= 0 }
            val largestCat = categories.filter { it.groupIndex >= 0 }.maxByOrNull { it.count }!!

            h.op("$tab.groups", "$screen opens: Catalog.groups, the parental filter, Vod.marks and the category column (VodBrowseModel.loadGroups)") {
                val list = vodGroups(g, XT, kind)
                val m = Vod.marks(g.store, kind, XT)
                "${Vod.categories(kind, list, VodCounts(Vod.totalCount(list), m.continueRefs.size, m.myListRefs.size)).size} categories of ${g.cache.groups(XT, kind)?.size} groups"
            }
            h.op(
                "$tab.open.continue", "$screen first grid on the account: Continue watching (VodViews.open reads the saved titles by id)",
                "the default category of an on-demand source that has resume points", warm = 3, runs = 9,
            ) {
                val view = VodViews(g.cache, g.store, g.parental)
                    .open(VodOpen(XT, kind, "continue", groups = groups, sort = sort, watched = marks.watched, order = marks.continueRefs)).must("view")
                "${view.items.size} of ${marks.continueRefs.size} titles"
            }
            h.op("$tab.open.mylist", "$screen: My List on the account (VodViews.open reads the saved titles by id)", warm = 3, runs = 9) {
                val view = VodViews(g.cache, g.store, g.parental)
                    .open(VodOpen(XT, kind, "mylist", groups = groups, sort = sort, watched = marks.watched, order = marks.myListRefs)).must("view")
                "${view.items.size} of ${marks.myListRefs.size} titles"
            }
            h.op("$tab.open.first", "$screen: the first provider category (Catalog.items, then VodViews.open)") {
                "${openCategory(g, VodViews(g.cache, g.store, g.parental), kind, firstCat, groups, sort, marks.watched)} titles"
            }
            h.op("$tab.open.largest", "$screen: the largest category (Catalog.items, then VodViews.open)") {
                "${openCategory(g, VodViews(g.cache, g.store, g.parental), kind, largestCat, groups, sort, marks.watched)} titles"
            }
            val otherSort = if (kind == Kind.MOVIE) "name" else "rating"
            // The screen's own worker, with the category open as it is when the sort changes.
            val screenViews = VodViews(g.cache, g.store, g.parental)
            h.op(
                "$tab.sort", "$screen: a sort change on the largest category, to $otherSort (the view is built again from the category the screen holds)",
                setup = { openCategory(g, screenViews, kind, largestCat, groups, sort, marks.watched) },
            ) {
                "${openCategory(g, screenViews, kind, largestCat, groups, otherSort, marks.watched)} titles"
            }

            val listGroups = vodGroups(g, M3U, kind)
            val listMarks = Vod.marks(g.store, kind, M3U)
            h.op(
                "$tab.playlist.all", "$screen first grid on the playlist: All (VodViews.open reads every group file of the kind)",
                "the default category of a source that is not on-demand; the whole kind is then held in memory", warm = 2, runs = 9,
            ) {
                val view = VodViews(g.cache, g.store, g.parental)
                    .open(VodOpen(M3U, kind, "all", groups = listGroups, sort = sort, watched = listMarks.watched)).must("view")
                "${view.items.size} titles of ${listGroups.size} groups"
            }
            if (kind == Kind.MOVIE) {
                val kept = VodViews(g.cache, g.store, g.parental)
                h.op(
                    "$tab.playlist.all.sort", "$screen: a sort change on All of the playlist (the kept list is sorted again)", warm = 3, runs = 9,
                    setup = { kept.open(VodOpen(M3U, kind, "all", groups = listGroups, sort = sort, watched = listMarks.watched)).must("view") },
                ) {
                    "${kept.open(VodOpen(M3U, kind, "all", groups = listGroups, sort = "name", watched = listMarks.watched)).must("view").items.size} titles"
                }
                kept.reset()
            }
        }

        // ---- Search ----
        suspend fun search(name: String, screen: String, queries: List<String>) {
            h.op(name, screen, "the query changes with each run: ${queries.joinToString(", ") { "\"$it\"" }}", warm = queries.size, runs = queries.size * 3) { run ->
                val q = queries[run % queries.size]
                var ui = SearchFlow.start(SearchFlow.onText(SearchUi(), q))
                val out = g.catalog.search(ui.pending, 30)
                check(out is Outcome.Ok) { "search failed" }
                ui = SearchFlow.onResults(ui, ui.request, out, home)
                "\"$q\": ${ui.rails.joinToString(", ") { "${it.kind} ${it.cards.size}" }}"
            }
        }
        search("search.3", "Search: three letters typed (Catalog.search over every source's search.txt, then SearchFlow.onResults)", listOf("the", "sky", "har", "dra", "sil"))
        search("search.6", "Search: six letters typed", listOf("harbor", "sports", "silent", "dragon", "winter"))
        search("search.words", "Search: two words typed", listOf("the last", "sky sports", "silent harbor", "bbc news", "return of"))

        // Typing as the screen does it: each letter's search follows the one before.
        suspend fun typed(text: String): SearchUi {
            var ui = SearchFlow.start(SearchFlow.onText(SearchUi(), text))
            val out = g.catalog.search(ui.pending, 30)
            check(out is Outcome.Ok) { "search failed" }
            ui = SearchFlow.onResults(ui, ui.request, out, home)
            return ui
        }
        val words = listOf("harbor", "sports", "silent", "dragon", "winter")
        h.op(
            "search.typing", "Search: a word typed letter by letter, a search after each from the second letter (five searches)",
            "the word changes with each run: ${words.joinToString(", ") { "\"$it\"" }}", warm = words.size, runs = words.size * 3,
        ) { run ->
            val word = words[run % words.size]
            var ui = SearchUi()
            for (n in 2..word.length) ui = typed(word.take(n))
            "\"$word\": ${ui.rails.joinToString(", ") { "${it.kind} ${it.cards.size}" }}"
        }
        h.op(
            "search.next", "Search: the fourth letter typed after the results of three letters",
            "the search of the first three letters is not timed; the word changes with each run", warm = words.size, runs = words.size * 3,
            setup = { run -> typed(words[run % words.size].take(3)) },
        ) { run ->
            val word = words[run % words.size].take(4)
            "\"$word\": ${typed(word).rails.joinToString(", ") { "${it.kind} ${it.cards.size}" }}"
        }

        val refIds = lib.pick(g.cache, XT, Kind.MOVIE, 20, 60).map { it.item.id }
        h.op("refs.find20", "Any list of saved refs without a group hint (My List, resume points): Catalog.itemsByRef for 20 movies") {
            val hits = g.catalog.itemsByRef(XT, Kind.MOVIE, refIds).must("refs")
            check(hits.size == refIds.size) { "found ${hits.size} of ${refIds.size}" }
            "${hits.size} of ${refIds.size} found"
        }

        // ---- read again, and read with nothing in memory ----
        val bigGroup = g.cache.groups(XT, Kind.MOVIE)!!.maxByOrNull { it.count }!!.index
        h.op("reopen.groups", "Movies opened again: Catalog.groups of a kind read before") {
            "${g.catalog.groups(XT, Kind.MOVIE).must("groups").size} groups"
        }
        h.op("reopen.category", "A category opened again (a sort change, a return to the tab): Catalog.items of the largest movie category, read before") {
            "${g.catalog.items(XT, Kind.MOVIE, bigGroup).must("items").size} titles"
        }
        // A Cache of its own: the screens' one may hold the category's list, which would answer at once.
        val unread = Cache(lib.cacheDir)
        val dropped = (0 until 40).map { ItemWant(Kind.MOVIE, "dropped-$it", bigGroup) }
        h.op("refs.gone40", "Saved refs of titles the provider dropped, asked with the category they were saved from: Cache.find for 40 movies the largest category no longer holds") {
            "${unread.find(XT, dropped).size} of ${dropped.size} found"
        }
        var cold: Graph? = null
        val fresh: suspend (Int) -> Unit = { cold = Graph(lib.storeDir, lib.cacheDir, http, IDLE) }
        h.op("cold.category", "The first open of the largest movie category after a start: Catalog.items by a Cache with nothing in memory", setup = fresh) {
            "${cold!!.catalog.items(XT, Kind.MOVIE, bigGroup).must("items").size} titles"
        }
        h.op("cold.refs20", "The first list of saved refs after a start: Catalog.itemsByRef for 20 movies by a Cache with nothing in memory", setup = fresh) {
            "${cold!!.catalog.itemsByRef(XT, Kind.MOVIE, refIds).must("refs").size} of ${refIds.size} found"
        }
        h.op(
            "cold.refs20.changed", "The first list of saved refs after the catalog changed: Catalog.itemsByRef for 20 movies",
            "the id index beside search.txt is removed before each run, so it is built again", warm = 2, runs = 9,
            setup = { run ->
                g.cache.file(XT, "ids.idx").delete()
                fresh(run)
            },
        ) {
            "${cold!!.catalog.itemsByRef(XT, Kind.MOVIE, refIds).must("refs").size} of ${refIds.size} found"
        }
        h.op("cold.home", "Cold start, Home's first rails: HomeResolver.load and Home.homeRails by a Cache with nothing in memory", setup = fresh, warm = 3, runs = 9) {
            val c = cold!!
            val coldHome = Home(c.store, c.parental, Words)
            val data = HomeResolver(c.catalog, c.cache).load(
                coldHome.requestLists(listOf(Home.RESUME, Home.FAV_LIVE, Home.HISTORY, Home.MYLIST)), c.store.sources().map { it.id }, 30,
                Home.railLimits, coldHome::shows,
            )
            coldHome.homeRails(data).joinToString(", ") { "${it.id} ${it.cards.size}" }
        }

        // ---- the user's lists ----
        store(h, lib)

        // ---- title pages ----
        val detailedMovies = lib.detailedMovies(g.cache)
        val longSeries = lib.detailedSeries(g.cache).first()
        val listSeries = lib.pick(g.cache, M3U, Kind.SERIES, 5, 70)
        h.op("detail.movie", "Movie page: Catalog.movieInfo of a title opened before (cached details)") { run ->
            val p = detailedMovies[run % detailedMovies.size]
            "plot of ${g.catalog.movieInfo(XT, p.item.id).must("movie info").plot.length} characters"
        }
        h.op("detail.series", "Series page: Catalog.seriesInfo of a long series opened before, the episode order and the Resume target (SeriesDetailScreen)") {
            val info = g.catalog.seriesInfo(XT, longSeries.item.id).must("series info")
            val order = Vod.episodeOrder(Vod.sortedSeasons(info.seasons))
            val marks = Vod.marks(g.store, Kind.SERIES, XT)
            Vod.resumeTarget(order, marks.positions, marks.watched, XT)
            "${info.seasons.size} seasons, ${order.size} episodes"
        }
        if (listSeries.isNotEmpty()) {
            h.op("detail.series.playlist", "Series page on the playlist: Catalog.seriesInfo rebuilt from the group file and an episode file") { run ->
                val p = listSeries[run % listSeries.size]
                val info = g.catalog.seriesInfo(M3U, p.item.id).must("series info")
                "${info.seasons.size} seasons, ${info.seasons.sumOf { it.episodes.size }} episodes"
            }
        }

        // ---- Streaming ----
        streaming(h, lib, g, http)

        // ---- Guide ----
        guide(h, g, now)

        // ---- sync ----
        sync(h, lib)
    }

    /** A kind's groups as the Movies and Series screens show them. */
    private suspend fun vodGroups(g: Graph, sourceId: String, kind: String): List<Group> =
        g.parental.filterGroups(g.catalog.groups(sourceId, kind).must("groups"), sourceId, kind).filter { it.count != 0 }

    /**
     * VodBrowseModel.open of a provider category by the screen's worker `views`: an on-demand one
     * goes through the Catalog first, unless the worker holds it from its last open.
     */
    private suspend fun openCategory(g: Graph, views: VodViews, kind: String, cat: VodCategory, groups: List<Group>, sort: String, watched: Set<String>): Int {
        var args = VodOpen(XT, kind, cat.id, cat.groupIndex, cat.groupName, groups, sort, watched = watched)
        if (cat.lazy && !views.holds(XT, kind, cat.groupIndex)) {
            val at = g.cache.generation(XT)
            args = args.copy(items = g.catalog.items(XT, kind, cat.groupIndex).must("items"), itemsAt = at)
        }
        return views.open(args).must("view").items.size
    }

    /** The Store with every list full, in a folder of its own: the library's lists stay as they are. */
    private suspend fun store(h: Harness, lib: BenchLibrary) {
        if (!h.wantedAny("store")) return
        val dir = File(lib.dir, "store-ops")
        dir.deleteRecursively()
        val s = Store(dir)
        for (i in 0 until 300) s.setPosition("bx1|movie|${400000 + i}", "A film with a name of some length $i", 600 + i, 5400)
        for (i in 0 until 1000) s.setHidden("bx1|live|${20000 + i}", "A hidden channel $i", true)
        for (i in 0 until 500) s.setLocked("g:bx1:movie:Locked category $i", "Locked category $i", true)
        s.setWatchedMany((0 until 5000).map { "bx1|episode|${700000 + it}" }, true)
        s.flush()
        h.op("store.keys", "A list filtered group by group: Store.keys of the hidden and the locked keys, once per group of 600 (Parental.filterItems)", "1,000 hidden and 500 locked keys") {
            var n = 0
            repeat(600) { n += s.keys(Store.HIDDEN).size + s.keys(Store.LOCKS).size }
            "$n keys handed out"
        }
        h.op(
            "store.save", "Playback: a position save and a watched mark, the caller's share (Store.setPosition, Store.setWatched)",
            "300 positions and 5,000 watched refs; the file writes are the writer thread's", setup = { s.flush() },
        ) { run ->
            s.setPosition("bx1|movie|${400000 + run % 300}", "A film with a name of some length", 900 + run, 5400)
            s.setWatched("bx1|episode|${700000 + run}", true)
            "${s.list(Store.POSITIONS).size} positions, ${s.watched().size} watched"
        }
        s.flush()
    }

    private suspend fun streaming(h: Harness, lib: BenchLibrary, g: Graph, http: Http) {
        if (!h.wantedAny("streaming")) return
        // Its own index object: the one of an earlier pass still holds the generation that pass wiped.
        val own = Graph(lib.storeDir, lib.cacheDir, http, IDLE).streamingIndex
        own.refresh()
        val index: StreamingQueries = own
        val wall = index.wall()
        check(wall.tiles.isNotEmpty()) { "the Streaming wall is empty" }
        val service = wall.tiles.maxByOrNull { it.movies + it.series }!!.service

        h.op("streaming.wall", "Streaming tab: the wall of services with their counts (StreamingQueries.wall)") {
            val w = index.wall()
            "${w.tiles.size} services, ${w.tiles.sumOf { it.movies + it.series }} titles"
        }
        h.op(
            "streaming.service", "A service page opens: its rails, a page of each, Continue watching, My List and the featured title (ServiceScreenState.read)",
            "the service with the most titles (${service.id})", 
        ) { servicePage(index, service) }
        var first: Graph? = null
        h.op(
            "streaming.service.first", "The first service page after the app starts: the saved rows find their titles in the cache (Continue watching, My List)",
            "a new index object before each run, the generation on disk loaded and the loop's idle moment over, nothing of the catalog in memory", warm = 2, runs = 9,
            setup = {
                first = Graph(lib.storeDir, lib.cacheDir, http, IDLE)
                first!!.streamingIndex.refresh()
                // What StreamingIndex.run does at its first idle moment, three seconds after the start.
                first!!.streamingIndex.fillSavedAhead()
            },
        ) { servicePage(first!!.streamingIndex, service) }
        h.op("streaming.grid.first", "See all: the first page of a service's grid (StreamingQueries.page, 60 titles)") {
            "${index.page(service, StreamingFiles.ORDER_ALL, 0, GRID_PAGE).titles.size} titles"
        }
        h.op("streaming.grid.scroll", "See all: ten more pages while scrolling down the grid") {
            var from: Int? = GRID_PAGE
            var titles = 0
            var pages = 0
            while (from != null && pages < 10) {
                val page = index.page(service, StreamingFiles.ORDER_ALL, from, GRID_PAGE)
                titles += page.titles.size
                from = page.next
                pages++
            }
            "$titles titles in $pages pages"
        }
        val copies = index.page(service, StreamingFiles.ORDER_ALL, 0, GRID_PAGE).titles.map { it.copy }
        h.op("streaming.resolve", "A title on a service page is opened: StreamingQueries.resolve finds its cached item") { run ->
            checkNotNull(index.resolve(copies[run % copies.size])) { "the copy did not resolve" }
            "found"
        }
        h.op("streaming.build.nochange", "Background: a Streaming index refresh that finds nothing changed (every minute, and after each sync)") {
            val report = own.refresh()
            check(!report.merged && report.partsBuilt == 0) { "a build that should have found nothing changed built ${report.partsBuilt} parts" }
            "nothing built"
        }
        streamingRebuilds(h, g, own)
        var fresh: Graph? = null
        h.op(
            "streaming.build.scratch", "Background: the Streaming index built from nothing (first start after an update, after Clear cache and a sync)",
            "every source's part, then the merge", warm = 1, runs = 5,
            setup = {
                StreamingFiles.root(g.cache).deleteRecursively()
                for (s in g.store.sources()) {
                    StreamingFiles.partDir(g.cache, s.id).deleteRecursively()
                    StreamingFiles.partTmp(g.cache, s.id).deleteRecursively()
                }
                fresh = Graph(lib.storeDir, lib.cacheDir, http, IDLE)
            },
        ) {
            val report = fresh!!.streamingIndex.refresh()
            check(!report.outOfMemory) { "the build ran out of memory" }
            check(report.merged) { "the build merged nothing" }
            "${report.titles} titles from ${report.partsBuilt} sources"
        }
    }

    /**
     * The two refreshes a synced library sees most: after a re-sync that brought nothing new, and
     * after one category changed. Both change files of the library, which are put back at the end.
     */
    private suspend fun streamingRebuilds(h: Harness, g: Graph, own: StreamingIndex) {
        val sources = g.store.sources().map { it.id }
        val metas = sources.associateWith { g.cache.file(it, "meta.json") }.filterValues { it.isFile }.mapValues { it.value.readBytes() }
        val itemFiles = sources.flatMap { id ->
            g.cache.dir(id).listFiles { f -> f.isFile && (f.name.startsWith("movie-g-") || f.name.startsWith("series-g-")) }?.toList() ?: emptyList()
        }
        try {
            h.op(
                "streaming.build.resync", "Background: the Streaming index refresh after a re-sync that brought nothing new (every 12 hours)",
                "every category file written again with the bytes it had, a new sync time", warm = 2, runs = 8,
                setup = { run ->
                    val time = System.currentTimeMillis() / 1000 * 1000 + (run + 1) * 2000L
                    for (f in itemFiles) f.setLastModified(time)
                    for (id in sources) g.cache.updateMeta(id) { it.copy(syncedAt = it.syncedAt + 1) }
                },
            ) {
                val report = own.refresh()
                check(!report.merged) { "a re-sync that changed nothing merged" }
                "nothing merged"
            }
        } finally {
            for ((id, bytes) in metas) g.cache.file(id, "meta.json").writeBytes(bytes)
        }

        // The largest category of the account that names a service, with one rating changed and changed back.
        val group = StreamingGroups.matched(g.cache.groups(XT, Kind.MOVIE).orEmpty(), Kind.MOVIE)
            .filter { g.cache.file(XT, "movie-g-${it.group.index}.json").isFile }
            .maxByOrNull { it.group.count } ?: return
        val file = g.cache.file(XT, "movie-g-${group.group.index}.json")
        val original = file.readBytes()
        val items = g.cache.items(XT, Kind.MOVIE, group.group.index).orEmpty().filterIsInstance<Movie>()
        if (items.isEmpty()) return
        val changed = Model.json.encodeToString(ListSerializer(Movie.serializer()), listOf(items[0].copy(rating = "9.9")) + items.drop(1)).toByteArray()
        try {
            h.op(
                "streaming.build.category", "Background: the Streaming index refresh after one category changed (a category fetched, a sync that brought new titles)",
                "the account's largest service category (${items.size} titles), then the merge", warm = 2, runs = 8,
                setup = { run -> file.writeBytes(if (run % 2 == 0) changed else original) },
            ) {
                val report = own.refresh()
                check(report.merged) { "a changed category merged nothing" }
                "${report.titles} titles merged"
            }
        } finally {
            file.writeBytes(original)
        }
    }

    /** What ServiceScreenState.read reads for a service page (the app's own constants beside it). */
    private suspend fun servicePage(index: StreamingQueries, service: ServiceId): String {
        val info = index.rails(service)
        check(index.status.value.ready && !info.empty) { "the service is empty" }
        val limit = ServiceRows.ROW_LIMIT
        var rows = 0
        var cards = 0
        suspend fun saved(id: String) {
            val list = if (id == ServiceRows.CONTINUE) index.continueWatching(service, limit + 1) else index.myList(service, limit + 1)
            if (list.isNotEmpty()) rows++
            cards += minOf(list.size, limit)
        }
        if (info.movies + info.series < FEW_TITLES) {
            saved(ServiceRows.CONTINUE)
            saved(ServiceRows.MY_LIST)
            for (order in listOf(StreamingFiles.ORDER_ALL_SERIES, StreamingFiles.ORDER_ALL_MOVIES)) {
                val page = index.page(service, order, 0, FEW_TITLES).titles
                if (page.isNotEmpty()) rows++
                cards += page.size
            }
        } else {
            for (section in ServiceRows.sections(service, info.rails.map { it.spec })) {
                when (section.id) {
                    ServiceRows.CONTINUE, ServiceRows.MY_LIST -> saved(section.id)
                    ServiceRows.BRANDS -> rows++
                    else -> {
                        val page = index.page(service, section.id, 0, limit).titles
                        val shown = if (section.numbered) page.take(ServiceRows.NUMBERED_LIMIT) else page
                        if (shown.isNotEmpty()) rows++
                        cards += shown.size
                    }
                }
            }
        }
        val featured = index.featured(service).firstOrNull()
        return "$rows rails, $cards cards, ${info.movies + info.series} titles" + if (featured == null) ", no featured title" else ""
    }

    private suspend fun guide(h: Harness, g: Graph, now: Long) {
        if (!h.wantedAny("guide") && !h.wantedAny("live.nownext")) return
        val source = g.store.source(M3U) ?: error("no playlist source")
        check(g.epg.hasXmltv(source)) { "the playlist source has no guide address" }
        h.op(
            "guide.ingest", "Guide refresh: EpgService.ingestNow reads the XMLTV file and writes one file per channel (every 12 hours, or Refresh guide)",
            "the download is a file copy", warm = 1, runs = 5,
        ) {
            val r = g.epg.ingestNow(M3U, force = true).must("guide ingest")
            check(r.programmes > 0) { "the guide kept no programme" }
            "${r.channels} channels, ${r.programmes} programmes kept"
        }
        if (g.epg.readIndex(M3U) == null) g.epg.ingestNow(M3U, force = true).must("guide ingest")
        val groups = g.parental.filterGroups(g.catalog.groups(M3U, Kind.LIVE).must("live groups"), M3U, Kind.LIVE)
        val group = groups.first()
        val channels = g.parental.filterItems(g.catalog.channels(M3U, group.index).must("channels"), M3U, Kind.LIVE, group.name)
        val tz = Epg.tzOffset(now)
        val view = EpgGuide.atNow(now, tz)

        suspend fun rows(rowTop: Int): String {
            val ask = EpgGuide.loadRows(rowTop, channels.size).map { channels[it] }.filter { it.id.isNotEmpty() }
            val data = g.epg.range(M3U, ask, view.loadFrom, view.loadTo, fetch = false).must("guide range")
            var cells = 0
            for (ch in ask) cells += Epg.cells(data[ch.id], view.viewStart, view.viewEnd, tz).size
            return "${ask.size} rows, ${data.values.sumOf { it.size }} programmes, $cells cells"
        }
        h.op(
            "guide.open", "Guide opens: the groups, the first group's channels, then EpgService.range for the rows on screen and their cells (GuideState)",
            "nothing of the guide is in memory yet", setup = { g.epg.dropMemory() },
        ) {
            val list = g.parental.filterGroups(g.catalog.groups(M3U, Kind.LIVE).must("live groups"), M3U, Kind.LIVE)
            val first = g.parental.filterItems(g.catalog.channels(M3U, list.first().index).must("channels"), M3U, Kind.LIVE, list.first().name)
            "${list.size} groups, ${first.size} channels, " + rows(0)
        }
        h.op(
            "guide.window", "Guide scrolls a page down: EpgService.range for the next rows (GuideState.loadVisible)",
            "rows not read before", setup = { g.epg.dropMemory() },
        ) { run -> rows(((run + 1) * EpgGuide.ROWS).coerceAtMost(maxOf(channels.size - EpgGuide.ROWS, 0))) }
        val list = LiveList(channels.distinctBy { it.id })
        h.op(
            "live.nownext", "Live TV: now and next for the rows around the focused channel, as LiveGuide asks: six rows at a time from the focused one outwards (EpgService.nowNext, 17 channels)",
            "on the playlist source, from the XMLTV guide", setup = { g.epg.dropMemory() },
        ) { run ->
            val focus = (run * 20).coerceAtMost(list.size - 1)
            val lines = HashMap<String, NowEntry>()
            // Returns once every part was read: a playlist source has nothing to fetch.
            coroutineScope {
                LiveGuide(this, lines, { list.items }, { focus }, { 0L }) { asked, fetch -> g.epg.nowNext(M3U, asked, fetch, fetchMax = 1).getOrNull() }.ask()
            }
            "${lines.size} channels, ${lines.values.count { it.now != null }} with a programme on now"
        }
        h.op(
            "live.nownext.first", "Live TV: the lines that show first, the focused row and its five neighbours (the first part LiveGuide reads)",
            "on the playlist source, from the XMLTV guide", setup = { g.epg.dropMemory() },
        ) { run ->
            val focus = (run * 20).coerceAtMost(list.size - 1)
            val w = Live.window(focus, list.size, LiveGuide.BEFORE, LiveGuide.AFTER)
            val first = Live.outwards(w.map { list.items[it].id }, list.indexById, focus, w).take(LiveGuide.PART).map { list.items[list.indexById.getValue(it)] }
            val data = g.epg.nowNext(M3U, first, fetch = false).must("now and next")
            "${first.size} channels, ${data.values.count { it.now != null }} with a programme on now"
        }
    }

    /** The sync benchmarks: their own store and cache, so the library the screens read stays as it is. */
    private suspend fun sync(h: Harness, lib: BenchLibrary) {
        if (!h.wantedAny("m3u") && !h.wantedAny("xtream")) return
        lib.scratch.deleteRecursively()
        val panel = ScratchPanel(lib.http())
        val s = Graph(File(lib.scratch, "store"), File(lib.scratch, "tsr"), panel, IDLE)
        s.store.saveSource(lib.scratchM3u())
        s.store.saveSource(lib.scratchXtream())
        // Every category shown, so the live list fills all of the account's live categories.
        s.store.setSetting("groupLanguage", "all")
        val sx = BenchLibrary.SCRATCH_XT
        val sm = BenchLibrary.SCRATCH_M3U

        h.op("m3u.parse", "Playlist sync, the parse alone: M3uLines and M3uParser over the playlist file, entries dropped", warm = 2, runs = 7) {
            var entries = 0
            val parser = M3uParser { entries++ }
            FileInputStream(lib.playlist).use { input ->
                M3uLines(BufferedInputStream(input, 65536)).forEach { line -> if (line == null) parser.longLine() else parser.line(line) }
            }
            parser.end()
            "$entries entries of ${lib.playlist.length() shr 20} MB"
        }
        // What the last import was made from is forgotten before each run, so the playlist is imported whole each time.
        val forget: suspend (Int) -> Unit = { File(s.cache.dir(sm), M3u.STAMP_FILE).delete() }
        h.op(
            "m3u.sync", "Playlist sync: Catalog.sync of an M3U source (copy, parse, sort into groups, write the catalog and search.txt)",
            "the download is a file copy", warm = 1, runs = 5, setup = forget,
        ) {
            val counts = s.catalog.sync(sm, force = true).must("playlist sync")
            "${counts.live} channels, ${counts.movie} movies, ${counts.series} series"
        }
        if (h.wanted("m3u.resync")) s.catalog.sync(sm, force = true).must("playlist sync")
        h.op(
            "m3u.resync", "Playlist refresh that finds the playlist it imported last: Catalog.sync downloads it and writes nothing (every 12 hours)",
            "the download is a file copy", warm = 1, runs = 7,
        ) {
            val before = s.cache.generation(sm)
            val counts = s.catalog.sync(sm, force = true).must("playlist refresh")
            check(s.cache.generation(sm) == before) { "the catalog was written again" }
            "${counts.live} channels, ${counts.movie} movies, ${counts.series} series left as they are"
        }

        if (!h.wantedAny("xtream")) return
        val liveGroup = lib.layout.xtLive.indices.maxByOrNull { lib.layout.xtLive[it].size }!!
        val steps = listOf(
            Triple("xtream.sync.first", "Xtream sync of a new account: the account check and the three category lists (Catalog.sync)", "answers come from files"),
            Triple("xtream.index.series", "Background index: the whole series list sorted into its categories (Catalog.indexWhole)", "the download is a file copy"),
            Triple("xtream.index.movies", "Background index: the whole movie list sorted into its categories (Catalog.indexWhole)", "the download is a file copy"),
            Triple("xtream.group.live", "An on-demand live category opened for the first time: Catalog.items fetches and writes it", "the largest live category"),
            Triple("xtream.resync", "Xtream refresh of a synced account: Catalog.sync keeps every category already fetched (every 12 hours)", "movies and series fetched, one live category; the panel's categories are as they were"),
            Triple("xtream.index.live", "Background index: the whole live list sorted into its categories (Catalog.indexWhole)", "the download is a file copy; one category was opened before"),
            Triple("xtream.resync.changed", "Xtream refresh after the panel added a movie category in front of the others: Catalog.sync keeps every category already fetched, each at a new index", "everything fetched"),
        )
        if (steps.any { h.wanted(it.first) }) xtreamSteps(h, s, panel, steps, liveGroup)

        // A pass that gave way when its download had just ended, then the pass again: what an
        // interruption costs. The answer says how often the panel was asked for the list in all.
        var asked = 0
        h.op(
            "xtream.index.resumed",
            "Background index: the whole movie list pass again after one that gave way as its download ended (Catalog.indexWhole)",
            "the download is a file copy",
            warm = 1,
            runs = 5,
            setup = {
                s.cache.clearSource(sx)
                panel.newCategory = false
                s.catalog.sync(sx, force = true).must("sync")
                asked = panel.wholeLists.get()
                coroutineScope {
                    val pass = async { s.catalog.indexWhole(sx, Kind.MOVIE) }
                    panel.afterWholeList = {
                        pass.cancel()
                        // The cancel reaches the worker as an interrupt a moment later.
                        val until = System.nanoTime() + 2_000_000_000L
                        while (!Thread.currentThread().isInterrupted && System.nanoTime() < until) Thread.sleep(1)
                    }
                    pass.join()
                    panel.afterWholeList = null
                }
            },
        ) {
            val written = s.catalog.indexWhole(sx, Kind.MOVIE).must("movie index")
            "$written categories written, ${s.cache.groups(sx, Kind.MOVIE)?.sumOf { maxOf(it.count, 0) }} movies; the list was asked for ${panel.wholeLists.get() - asked} times in all"
        }
        s.store.flush()
    }

    /** The Xtream steps, each on the state the one before left: a round starts from an empty cache. */
    private suspend fun xtreamSteps(h: Harness, s: Graph, panel: ScratchPanel, steps: List<Triple<String, String, String>>, liveGroup: Int) {
        val sx = BenchLibrary.SCRATCH_XT
        val warm = if (h.quickRuns) 0 else 1
        val runs = if (h.quickRuns) 1 else 5
        var failedAt: Int? = null
        for (round in 0 until warm + runs) {
            if (failedAt != null) break
            s.cache.clearSource(sx)
            panel.newCategory = false
            for ((i, step) in steps.withIndex()) {
                try {
                    h.sample(step.first, step.second, step.third, count = round >= warm) {
                        when (i) {
                            0 -> s.catalog.sync(sx, force = true).must("sync").let { "${s.cache.groups(sx, Kind.LIVE)?.size} live, ${s.cache.groups(sx, Kind.MOVIE)?.size} movie and ${s.cache.groups(sx, Kind.SERIES)?.size} series categories" }
                            1 -> "${s.catalog.indexWhole(sx, Kind.SERIES).must("series index")} categories written, ${s.cache.groups(sx, Kind.SERIES)?.sumOf { maxOf(it.count, 0) }} series"
                            2 -> "${s.catalog.indexWhole(sx, Kind.MOVIE).must("movie index")} categories written, ${s.cache.groups(sx, Kind.MOVIE)?.sumOf { maxOf(it.count, 0) }} movies"
                            3 -> "${s.catalog.items(sx, Kind.LIVE, liveGroup).must("live category").size} channels"
                            4 -> s.catalog.sync(sx, force = true).must("re-sync").let { "${it.movie} movies and ${it.series} series kept" }
                            5 -> "${s.catalog.indexWhole(sx, Kind.LIVE).must("live index")} categories written, ${s.cache.groups(sx, Kind.LIVE)?.sumOf { maxOf(it.count, 0) }} channels"
                            else -> {
                                panel.newCategory = true
                                s.catalog.sync(sx, force = true).must("re-sync").let {
                                    val groups = s.cache.groups(sx, Kind.MOVIE).orEmpty()
                                    "${groups.size} movie categories, ${groups.sumOf { g -> maxOf(g.count, 0) }} movies and ${s.cache.groups(sx, Kind.SERIES)?.sumOf { g -> maxOf(g.count, 0) }} series kept"
                                }
                            }
                        }
                    }
                } catch (e: Throwable) {
                    h.ops.firstOrNull { it.name == step.first }?.let { h.fail(it, e) }
                    failedAt = i
                    break
                }
            }
        }
        for ((i, step) in steps.withIndex()) {
            val op = h.ops.firstOrNull { it.name == step.first }
                ?: Op(step.first, step.second, step.third).also { it.failed = "not run: an earlier step failed"; h.ops += it }
            if (op.failed == null && failedAt != null && i > failedAt) op.failed = "stopped: an earlier step failed"
            h.report(op)
        }
    }

    /**
     * The sync benchmarks' panel: the library's, which can also list one more movie category than
     * before, in front of the others, and call back once a whole list has come in.
     */
    private class ScratchPanel(private val inner: Http) : Http {
        @Volatile var newCategory = false
        @Volatile var afterWholeList: (() -> Unit)? = null

        /** Whole lists handed out so far. */
        val wholeLists = AtomicInteger()

        override fun request(url: String, opts: HttpOptions): HttpResult {
            val res = inner.request(url, opts)
            if (!newCategory || !res.ok || !url.contains("action=get_vod_categories")) return res
            return res.copy(body = res.body.replaceFirst("[", "[{\"category_id\":\"990001\",\"category_name\":\"NEW ARRIVALS\",\"parent_id\":0},"))
        }

        override fun download(url: String, dest: File, opts: HttpOptions, onProgress: ((read: Long, total: Long) -> Unit)?): HttpResult {
            val res = inner.download(url, dest, opts, onProgress)
            if (res.ok && url.contains("/player_api.php?") && !url.contains("category_id=")) {
                wholeLists.incrementAndGet()
                afterWholeList?.invoke()
            }
            return res
        }

        override fun abort(thread: Thread) = inner.abort(thread)
    }

    private const val FEW_TITLES = 24
    private const val GRID_PAGE = 60

    // ---- output ----------------------------------------------------------------------------------

    private val PRETTY = Json { prettyPrint = true }

    private fun round(v: Double, places: Int = 2): Double {
        var scale = 1.0
        repeat(places) { scale *= 10 }
        return Math.round(v * scale) / scale
    }

    private fun opJson(op: Op): JsonObject = buildJsonObject {
        put("name", op.name)
        put("screen", op.screen)
        if (op.ms.isNotEmpty()) {
            put("medianMs", round(Harness.median(op.ms)))
            put("maxMs", round(op.ms.max()))
            put("minMs", round(op.ms.min()))
            put("allocMb", round(Harness.median(op.alloc.map { it / 1048576.0 }), 1))
            put("gcMs", round(Harness.median(op.gcMs.map { it.toDouble() }), 1))
        }
        if (op.firstMs >= 0) put("firstMs", round(op.firstMs))
        put("runs", op.ms.size)
        put("result", op.result)
        put("notes", op.notes)
        op.failed?.let { put("failed", it) }
    }

    private fun libraryJson(lib: BenchLibrary, facts: LibraryFacts, programmes: Int): JsonObject = buildJsonObject {
        put("version", BenchLibrary.VERSION)
        put("seed", Rng.SEED)
        put(
            "sources",
            buildJsonArray {
                for (s in facts.sources) {
                    add(
                        buildJsonObject {
                            put("id", s.id)
                            put("type", s.type)
                            for ((kind, k) in s.kinds) {
                                put(
                                    kind,
                                    buildJsonObject {
                                        put("items", k.items)
                                        put("groups", k.groups)
                                        put("groupsShownInEnglish", k.shownGroups)
                                        put("serviceGroups", k.serviceGroups)
                                        put("itemsInServiceGroups", k.serviceItems)
                                        put("largestGroup", k.largestGroup)
                                    },
                                )
                            }
                            put("searchLines", s.searchLines)
                            put("searchMb", s.searchMb)
                        },
                    )
                }
            },
        )
        put(
            "totals",
            buildJsonObject {
                for (kind in Kind.catalog) {
                    put(kind, facts.sources.sumOf { it.kinds[kind]?.items ?: 0 })
                    put("${kind}Groups", facts.sources.sumOf { it.kinds[kind]?.groups ?: 0 })
                }
            },
        )
        put("store", buildJsonObject { for ((k, v) in facts.storeLists) put(k, v) })
        put("guide", buildJsonObject {
            put("channels", lib.sizes.guideChannels)
            put("programmes", programmes)
            put("hours", lib.sizes.guideHours)
        })
        put("cacheMb", facts.cacheMb)
        put("answerFilesMb", buildJsonObject { for ((k, v) in facts.answersMb) put(k, v) })
    }

    /** The JSON file with this run's entry in place of an earlier one of the same label. */
    private fun merge(file: File, entry: JsonObject): JsonObject {
        val old: List<JsonElement> = try {
            if (file.isFile) Json.parseToJsonElement(file.readText()).jsonObject["runs"]?.jsonArray ?: emptyList() else emptyList()
        } catch (e: Exception) {
            emptyList()
        }
        val label = entry.getValue("label").jsonPrimitive.content
        val kept = old.filter { (it as? JsonObject)?.get("label")?.jsonPrimitive?.content != label }
        return buildJsonObject {
            put("about", BenchReport.ABOUT)
            put("runs", JsonArray(kept + entry))
        }
    }
}
