// A made-up catalog that answers the Streaming screens before the real index exists (debug builds
// only, contract B 9.1). Plain Kotlin over :core names: no file, no cache, no provider, no network.
//
// It calls nothing in ServiceRows, TitleRules, TitleMerge, ServiceDetect or ServiceLanguage: those
// throw until their slices land, and the screens must render before then. The few row rules it
// needs (rail thresholds, the facet rails, their order) are restated here for the sample's own
// data, from the constants in ServiceRows.
//
// Every title is invented (DemoTitles), with tsrdemo:// art drawn by DemoPosterFetcher. Refs are
// ref("sample", kind, id); resolve() answers items with no stream address, so nothing can play.
package com.philly.tsrustiptv.tv.debug

import com.philly.tsrustiptv.core.CatalogItem
import com.philly.tsrustiptv.core.Entry
import com.philly.tsrustiptv.core.FacetSet
import com.philly.tsrustiptv.core.FeaturedInfo
import com.philly.tsrustiptv.core.FeaturedQueries
import com.philly.tsrustiptv.core.IndexStatus
import com.philly.tsrustiptv.core.Kind
import com.philly.tsrustiptv.core.Movie
import com.philly.tsrustiptv.core.Parental
import com.philly.tsrustiptv.core.RailInfo
import com.philly.tsrustiptv.core.RailSpec
import com.philly.tsrustiptv.core.RowSort
import com.philly.tsrustiptv.core.STREAMING_PAGE
import com.philly.tsrustiptv.core.STREAMING_PAGE_MAX
import com.philly.tsrustiptv.core.SavedTitle
import com.philly.tsrustiptv.core.Series
import com.philly.tsrustiptv.core.ServiceFacet
import com.philly.tsrustiptv.core.ServiceId
import com.philly.tsrustiptv.core.ServiceRails
import com.philly.tsrustiptv.core.ServiceRows
import com.philly.tsrustiptv.core.Store
import com.philly.tsrustiptv.core.StreamingQueries
import com.philly.tsrustiptv.core.StreamingTitle
import com.philly.tsrustiptv.core.TitleCopy
import com.philly.tsrustiptv.core.TitlePage
import com.philly.tsrustiptv.core.Wall
import com.philly.tsrustiptv.core.WallTile
import com.philly.tsrustiptv.core.arr
import com.philly.tsrustiptv.core.ref
import com.philly.tsrustiptv.core.text
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

/**
 * While true, DebugSources.queries/featured answer from the sample. Off by default: a debug build
 * shows the real index, and the launch extra `--ez streamingSample true` brings the sample back.
 */
const val SAMPLE_DEFAULT = false

/**
 * Invented titles covering every Streaming screen state. Debug only. `store` and `parental` are
 * read only: the hidden-service setting and the session unlock. The debug DebugSources builds it
 * with App.get().store and App.get().parental (both set before App calls queries()).
 */
class StreamingSample(private val store: Store? = null, private val parental: Parental? = null) : StreamingQueries, FeaturedQueries {
    /**
     * Read from the launch extra "streamingSampleState" by DebugSources.onLaunch; "" = every service
     * full. Each state is one the real index can be in:
     *
     * - `loading:<id>`  the service has no title yet and a pass may still bring some
     * - `empty:<id>`    the service has no visible title; its tile stays so the page can be opened
     * - `pending:<id>`  the service shows its rails while a pass may still bring more
     * - `syncing`       a sync runs: every service shows its rails and the wall is pending
     * - `wall-loading`  no generation has loaded yet (status not ready)
     * - `wall-empty`    a loaded index with no service at all
     */
    @Volatile var state: String = ""
        set(value) {
            field = value
            // Before the first generation loads the real index is not ready, and the wall says so.
            statusFlow.value = IndexStatus(generation = 1, ready = value != "wall-loading")
        }

    private val statusFlow = MutableStateFlow(IndexStatus(generation = 1, ready = true))
    override val status: StateFlow<IndexStatus> = statusFlow

    // ---- the made-up catalog ---------------------------------------------------------------------

    /** One invented title. `n` names it (DemoTitles) and draws its art. */
    private class Item(
        val service: ServiceId,
        val n: Int,
        val kind: String,
        val name: String,
        val year: Int,
        val rating: String,
        val added: Long,
        val facets: FacetSet,
        val copies: Int,
    ) {
        val id = "${service.id}-$n"
        val ref = ref(SOURCE, kind, id)
        val ratingValue: Double? = rating.toDoubleOrNull()
        val key = "$kind|${name.lowercase()}|$year"
    }

    /** How a service's sample is made: title counts and how many titles carry each facet. */
    private class Profile(val movies: Int, val series: Int, val facets: List<Pair<ServiceFacet, Int>>)

    private fun profile(s: ServiceId): Profile = when (s) {
        ServiceId.NETFLIX -> Profile(110, 50, listOf(ServiceFacet.KIDS to 18, ServiceFacet.UHD to 24, ServiceFacet.DOCS to 12, ServiceFacet.ANIME to 9, ServiceFacet.STAND_UP to 7))
        ServiceId.DISNEY_PLUS -> Profile(40, 24, listOf(ServiceFacet.KIDS to 14, ServiceFacet.UHD to 10, ServiceFacet.MARVEL to 8, ServiceFacet.STAR_WARS to 7, ServiceFacet.PIXAR to 6, ServiceFacet.NAT_GEO to 5))
        ServiceId.APPLE_TV_PLUS -> Profile(30, 22, listOf(ServiceFacet.UHD to 14, ServiceFacet.DOCS to 7, ServiceFacet.KIDS to 6))
        ServiceId.PRIME_VIDEO -> Profile(50, 30, listOf(ServiceFacet.UHD to 16, ServiceFacet.KIDS to 10, ServiceFacet.SPORTS to 8))
        ServiceId.HBO_MAX -> Profile(40, 30, listOf(ServiceFacet.DOCS to 9, ServiceFacet.UHD to 12, ServiceFacet.ADULT_ANIMATION to 7))
        ServiceId.HULU -> Profile(30, 30, listOf(ServiceFacet.REALITY to 10, ServiceFacet.UHD to 8, ServiceFacet.ANIME to 6))
        ServiceId.PARAMOUNT_PLUS -> Profile(28, 20, listOf(ServiceFacet.KIDS to 9, ServiceFacet.UHD to 7, ServiceFacet.REALITY to 6))
        ServiceId.PEACOCK -> Profile(26, 20, listOf(ServiceFacet.SPORTS to 8, ServiceFacet.UHD to 6, ServiceFacet.REALITY to 7))
        // The few-titles service: 14 series and no movies, as on the owner's library.
        ServiceId.SHOWTIME -> Profile(0, 14, listOf(ServiceFacet.UHD to 6, ServiceFacet.DOCS to 6))
        ServiceId.DISCOVERY_PLUS -> Profile(24, 30, listOf(ServiceFacet.DOCS to 16, ServiceFacet.REALITY to 12, ServiceFacet.UHD to 6))
        ServiceId.CRUNCHYROLL -> Profile(10, 40, listOf(ServiceFacet.ANIME to 30, ServiceFacet.KIDS to 8, ServiceFacet.UHD to 6))
        ServiceId.VIAPLAY -> Profile(30, 24, listOf(ServiceFacet.SPORTS to 9, ServiceFacet.KIDS to 7, ServiceFacet.UHD to 6))
    }

    /** A small deterministic generator, so every run shows the same catalog. */
    private class Dice(seed: Long) {
        private var s = seed xor 0x2545F4914F6CDD1DL
        fun next(): Double {
            s = s xor (s shl 13); s = s xor (s ushr 7); s = s xor (s shl 17)
            return (s ushr 11).toDouble() / (1L shl 53).toDouble()
        }
        fun int(from: Int, until: Int) = from + (next() * (until - from)).toInt().coerceIn(0, until - from - 1)
    }

    private class Catalog(val items: List<Item>, val orders: Map<String, List<Item>>)

    private val catalogs: Map<ServiceId, Catalog> by lazy { ServiceId.entries.associateWith { build(it) } }
    private val byRef: Map<String, Item> by lazy { catalogs.values.flatMap { it.items }.associateBy { it.ref } }
    private val byId: Map<String, Item> by lazy { catalogs.values.flatMap { it.items }.associateBy { it.id } }

    /** The Netflix title shown locked: the third card of its New rail. */
    private val lockedRef: String by lazy { catalogs.getValue(ServiceId.NETFLIX).orders.getValue("new")[2].ref }

    private fun build(s: ServiceId): Catalog {
        val p = profile(s)
        val total = p.movies + p.series
        val dice = Dice(s.ordinal * 104729L + 17)
        // A stride prime to the total spreads each facet over movies and series alike and gives it
        // exactly the number of titles the profile asks for; a different stride per facet keeps
        // two facet rails from opening on the same titles.
        val strides = listOf(7, 11, 13, 17, 19, 23, 29, 31, 37, 41, 43, 47).filter { gcd(it, total) == 1 }
        val items = (0 until total).map { n ->
            val kind = if (n < p.movies) Kind.MOVIE else Kind.SERIES
            var bits = 0
            p.facets.forEachIndexed { fi, (facet, count) ->
                val slot = ((n.toLong() * strides[fi % strides.size] + fi * 29L) % total).toInt()
                if (slot < count) {
                    bits = bits or facet.bit
                    // A third of the 4K titles are also Dolby Vision, so both badges show.
                    if (facet == ServiceFacet.UHD && slot < count / 3) bits = bits or ServiceFacet.DOLBY_VISION.bit
                }
            }
            val year = if (dice.next() < 0.55) dice.int(2018, 2027) else dice.int(1990, 2018)
            // One title in eight has no rating and one in ten no date, so the undated-last rule
            // and a top rail smaller than the catalog both show.
            val rating = if (dice.next() < 0.125) "" else "%.1f".format(java.util.Locale.ROOT, 5.0 + dice.next() * 4.4)
            val added = if (dice.next() < 0.1) 0L else ADDED_BASE - (dice.next() * TWO_YEARS).toLong()
            Item(s, n, kind, DemoTitles.name(s.id, n), year, rating, added, FacetSet(bits), copies = if (n % 9 == 4) 2 else 1)
        }
        val byDate = compareByDescending<Item> { it.added }.thenBy { it.key }
        val dated = items.filter { it.added > 0 }.sortedWith(byDate)
        val undated = items.filter { it.added == 0L }.sortedBy { it.key }
        val all = dated + undated
        val orders = LinkedHashMap<String, List<Item>>()
        orders["new"] = dated
        orders["top"] = items.filter { it.ratingValue != null }.sortedWith(compareByDescending<Item> { it.ratingValue }.thenBy { it.key })
        orders["new-series"] = dated.filter { it.kind == Kind.SERIES }
        orders["new-movies"] = dated.filter { it.kind == Kind.MOVIE }
        orders["all"] = all
        orders["all-movies"] = all.filter { it.kind == Kind.MOVIE }
        orders["all-series"] = all.filter { it.kind == Kind.SERIES }
        for (f in ROW_FACETS) {
            val members = all.filter { hasFacet(it.facets, f) }
            if (members.isNotEmpty()) orders["facet-${f.id}"] = members
        }
        return Catalog(items, orders)
    }

    /** The rails of A section 5, restated for the sample's data (ServiceRows.rails throws until A4). */
    private fun rails(s: ServiceId, orders: Map<String, List<Item>>): List<RailInfo> {
        val out = ArrayList<RailInfo>()
        val datedMovies = orders.getValue("new-movies").size
        val datedSeries = orders.getValue("new-series").size
        if (datedMovies + datedSeries > 0) out += RailInfo(RailSpec("new", null, null, RowSort.ADDED), datedMovies + datedSeries)
        val rated = orders.getValue("top").size
        if (rated >= ServiceRows.TOP_ROW_MIN) out += RailInfo(RailSpec("top", null, null, RowSort.RATING), rated)
        if (datedSeries > 0 && datedMovies > 0) {
            out += RailInfo(RailSpec("new-series", Kind.SERIES, null, RowSort.ADDED), datedSeries)
            out += RailInfo(RailSpec("new-movies", Kind.MOVIE, null, RowSort.ADDED), datedMovies)
        }
        out += ROW_FACETS
            .mapNotNull { f ->
                val count = orders["facet-${f.id}"]?.size ?: 0
                val min = if (f.isBrand && s == ServiceId.DISNEY_PLUS) ServiceRows.BRAND_ROW_MIN else ServiceRows.FACET_ROW_MIN
                if (count >= min) RailInfo(RailSpec("facet-${f.id}", null, f, RowSort.ADDED), count) else null
            }
            .sortedByDescending { it.count } // stable: equal counts keep ROW_FACETS order
        return out
    }

    // ---- what the screens see --------------------------------------------------------------------

    /** What the read rules of contract B 6 make of one title: shown, shown locked, or left out. */
    private enum class Seen { SHOWN, LOCKED, OUT }

    /**
     * The real index asks the parental rules about each copy, so the sample does too: a title the
     * user hid, or one locked under Hide mode, is out of every list, count, featured set and
     * servicesOf. The Netflix title stays locked without a PIN, so its card can be seen at any
     * time, and acts as an Ask-mode lock; under Hide mode with a PIN set it is left out, as the
     * index would leave it.
     */
    private fun seen(item: Item): Seen {
        val p = parental
        val group = groupName(item)
        if (p != null && p.isHidden(item.ref, group)) return Seen.OUT
        if (item.ref == lockedRef) {
            if (p?.isUnlocked() == true) return Seen.SHOWN
            return if (p != null && p.isEnabled() && p.mode() == "hide") Seen.OUT else Seen.LOCKED
        }
        if (p != null && p.needsPin(item.ref, group)) return Seen.LOCKED
        return Seen.SHOWN
    }

    private fun locked(item: Item): Boolean = seen(item) == Seen.LOCKED

    private fun visible(order: List<Item>): List<Item> = order.filter { seen(it) != Seen.OUT }

    /** A service's orders without the titles the read rules leave out. */
    private fun visibleOrders(c: Catalog): Map<String, List<Item>> = c.orders.mapValues { visible(it.value) }

    private fun title(item: Item): StreamingTitle {
        val copy = TitleCopy(
            sourceId = SOURCE,
            kind = item.kind,
            id = item.id,
            groupId = "sample-${item.service.id}-${item.kind}",
            groupIndex = if (item.kind == Kind.MOVIE) 0 else 1,
            groupName = groupName(item),
        )
        // A locked title carries its kind, key and copy and nothing else (contract B section 6).
        if (locked(item)) {
            return StreamingTitle(item.service, item.kind, item.key, "", "", "", "", 0, null, true, copy, item.copies)
        }
        return StreamingTitle(
            service = item.service,
            kind = item.kind,
            key = item.key,
            name = item.name,
            year = item.year.toString(),
            poster = "tsrdemo://poster/${item.service.id}/${item.n}",
            rating = item.rating,
            added = item.added,
            badge = item.facets.badge(),
            locked = false,
            copy = copy,
            copies = item.copies,
        )
    }

    private fun groupName(item: Item): String =
        item.service.brand.uppercase() + if (item.kind == Kind.MOVIE) " MOVIES" else " SERIES"

    /** The Store setting by its literal key; absent or not an array reads as none hidden. */
    private fun hidden(): Set<String> = store?.setting(HIDDEN_KEY).arr().map { it.text() }.toSet()

    /** What the state string makes of one service: "loading", "empty", "pending" or null. */
    private fun stateFor(s: ServiceId): String? {
        val st = state
        return when {
            st == "loading:${s.id}" -> "loading"
            st == "empty:${s.id}" -> "empty"
            st == "pending:${s.id}" || st == "syncing" -> "pending"
            else -> null
        }
    }

    /** No title to show: the service is loading or empty. */
    private fun quiet(s: ServiceId) = stateFor(s).let { it == "loading" || it == "empty" }

    override suspend fun wall(): Wall {
        when (state) {
            "wall-loading" -> return Wall(emptyList(), pending = true)
            "wall-empty" -> return Wall(emptyList(), pending = false)
        }
        val hidden = hidden()
        val tiles = HashMap<ServiceId, WallTile>()
        for (s in ServiceId.entries) {
            if (s.id in hidden) continue
            val c = catalogs.getValue(s)
            val movies = visible(c.orders.getValue("all-movies")).size
            val series = visible(c.orders.getValue("all-series")).size
            val st = stateFor(s)
            // Only a service with a visible title has a tile, as on the real wall; the loading and
            // empty states keep theirs so their pages can be opened.
            if (movies + series == 0 && st == null) continue
            tiles[s] = WallTile(s, movies, series, pending = st == "loading" || st == "pending")
        }
        val ordered = ServiceId.wallOrder(tiles.mapValues { it.value.movies + it.value.series }).map { tiles.getValue(it) }
        // The real index is pending while any sync runs, whether or not a tile waits on it.
        return Wall(ordered, pending = state == "syncing" || ordered.any { it.pending })
    }

    override suspend fun rails(service: ServiceId): ServiceRails = when (stateFor(service)) {
        "loading" -> ServiceRails(service, emptyList(), 0, 0, pending = true, empty = true)
        "empty" -> ServiceRails(service, emptyList(), 0, 0, pending = false, empty = true)
        else -> {
            val orders = visibleOrders(catalogs.getValue(service))
            val movies = orders.getValue("all-movies").size
            val series = orders.getValue("all-series").size
            val empty = movies + series == 0
            // Pending with rails on screen: the real index answers this while a pass may still
            // bring more titles to a service that already has some.
            val pending = stateFor(service) == "pending"
            ServiceRails(service, if (empty) emptyList() else rails(service, orders), movies, series, pending = pending, empty = empty)
        }
    }

    override suspend fun page(service: ServiceId, rail: String, from: Int, limit: Int): TitlePage {
        if (quiet(service)) return TitlePage(emptyList(), null)
        val order = catalogs.getValue(service).orders[rail]?.let(::visible) ?: return TitlePage(emptyList(), null)
        val start = from.coerceIn(0, order.size)
        val end = (start + limit.coerceIn(1, STREAMING_PAGE_MAX)).coerceAtMost(order.size)
        return TitlePage(order.subList(start, end).map(::title), if (end < order.size) end else null)
    }

    override suspend fun continueWatching(service: ServiceId, limit: Int): List<SavedTitle> {
        if (quiet(service) || service !in SAVED_SERVICES) return emptyList()
        val c = catalogs.getValue(service)
        val movies = c.orders.getValue("all-movies").filter { it.ref != lockedRef }
        val series = c.orders.getValue("all-series")
        // One entry per title, each judged by its own copy: an entry whose title the read rules
        // leave out is not listed, and a locked one shows no progress and no label until the PIN.
        val entries = ArrayList<Pair<Item, Entry>>()
        // A movie at half its length, one at a fifth, and an episode two in.
        entries += movies[1] to entry(movies[1], position = 3000, duration = 6000, at = 3)
        entries += movies[4] to entry(movies[4], position = 1300, duration = 6500, at = 2)
        val show = series[0]
        entries += show to Entry(r = ref(SOURCE, Kind.EPISODE, "${show.id}-s1e2"), n = show.name, t = SAVED_AT - 1, p = 900, d = 2700, s = show.ref, e = "S1 E2")
        // Netflix also lists its locked title.
        if (service == ServiceId.NETFLIX) {
            val item = byRef.getValue(lockedRef)
            entries += item to entry(item, position = 2400, duration = 5400, at = 4)
        }
        return entries
            .filter { (item, _) -> seen(item) != Seen.OUT }
            .map { (item, e) -> saved(item, e) }
            .sortedByDescending { it.entry.t }
            .take(limit.coerceAtLeast(0))
    }

    override suspend fun myList(service: ServiceId, limit: Int): List<SavedTitle> {
        if (quiet(service) || service !in SAVED_SERVICES) return emptyList()
        val all = catalogs.getValue(service).orders.getValue("all").filter { it.ref != lockedRef }
        return listOf(all[6], all[11], all[17], all[23])
            .mapIndexed { i, item -> item to Entry(r = item.ref, n = item.name.take(40), t = SAVED_AT - 3600L * (i + 1)) }
            .filter { (item, _) -> seen(item) != Seen.OUT }
            .map { (item, e) -> SavedTitle(e, title(item), 0f, "") }
            .take(limit.coerceAtLeast(0))
    }

    private fun entry(item: Item, position: Int, duration: Int, at: Int): Entry =
        Entry(r = item.ref, n = item.name.take(40), t = SAVED_AT - at * 600L, p = position, d = duration)

    private fun saved(item: Item, entry: Entry): SavedTitle {
        val t = title(item)
        if (t.locked) return SavedTitle(entry, t, 0f, "")
        val p = entry.p ?: 0
        val d = entry.d ?: 0
        return SavedTitle(entry, t, if (p > 0 && d > 0) p.toFloat() / d else 0f, entry.e ?: "")
    }

    override suspend fun featured(service: ServiceId): List<StreamingTitle> {
        if (quiet(service)) return emptyList()
        val c = catalogs.getValue(service)
        val top = c.orders.getValue("top").take(60)
        val new = c.orders.getValue("new").take(60)
        val taken = HashSet<String>()
        val out = ArrayList<StreamingTitle>()
        for (i in 0 until maxOf(top.size, new.size)) {
            for (item in listOfNotNull(top.getOrNull(i), new.getOrNull(i))) {
                if (out.size == 8) return out
                // Never a locked title, and none the read rules leave out.
                if (seen(item) != Seen.SHOWN || !taken.add(item.ref)) continue
                out += title(item)
            }
        }
        return out
    }

    /** As the real index: no service for a title the read rules leave out of the lists. */
    override suspend fun servicesOf(ref: String): List<ServiceId> =
        listOfNotNull(byRef[ref]?.takeIf { seen(it) != Seen.OUT }?.service)

    override suspend fun resolve(copy: TitleCopy): CatalogItem? {
        if (copy.sourceId != SOURCE) return null
        val item = byId[copy.id] ?: return null
        val poster = "tsrdemo://poster/${item.service.id}/${item.n}"
        // No url: a sample title opens its page and cannot play.
        return if (item.kind == Kind.MOVIE) {
            Movie(id = item.id, name = item.name, poster = poster, groupId = copy.groupId, year = item.year.toString(), rating = item.rating, added = item.added, url = null)
        } else {
            Series(id = item.id, name = item.name, poster = poster, groupId = copy.groupId, year = item.year.toString(), rating = item.rating, added = item.added)
        }
    }

    // ---- featured details --------------------------------------------------------------------

    override suspend fun cached(title: StreamingTitle): FeaturedInfo? = info(title)

    override suspend fun afterRest(title: StreamingTitle): FeaturedInfo? = info(title)

    private fun info(title: StreamingTitle): FeaturedInfo? {
        if (title.locked || title.copy.sourceId != SOURCE) return null
        val item = byId[title.copy.id] ?: return null
        val d = Dice(item.n * 7919L + item.service.ordinal)
        val plot = PLOTS[item.n % PLOTS.size].format(DemoTitles.word(item.service.id, item.n + 97))
        return FeaturedInfo(
            plot = plot,
            backdrop = "tsrdemo://backdrop/${item.service.id}/${item.n}",
            genre = GENRES[(item.n + item.service.ordinal) % GENRES.size],
            year = item.year.toString(),
            rating = item.rating,
            durationSecs = if (item.kind == Kind.MOVIE) d.int(84, 152) * 60 else 0,
            seasons = if (item.kind == Kind.SERIES) d.int(1, 6) else 0,
        )
    }

    private companion object {
        const val SOURCE = "sample"
        const val HIDDEN_KEY = "streamingHidden"

        /** Fixed instants, so the sample's New rail is the same on every run. */
        const val ADDED_BASE = 1_795_000_000L
        const val TWO_YEARS = 2L * 365 * 24 * 3600
        const val SAVED_AT = 1_795_100_000L

        val SAVED_SERVICES = setOf(ServiceId.NETFLIX, ServiceId.HULU)

        /** Every facet but the three quality-only ones, in declaration order (A section 5). */
        val ROW_FACETS: List<ServiceFacet> = ServiceFacet.entries.filter {
            it != ServiceFacet.DOLBY_VISION && it != ServiceFacet.DOLBY_AUDIO && it != ServiceFacet.HEVC
        }

        /** Dolby Vision groups count as 4K (A section 5). */
        fun hasFacet(facets: FacetSet, facet: ServiceFacet): Boolean =
            facet in facets || (facet == ServiceFacet.UHD && ServiceFacet.DOLBY_VISION in facets)

        tailrec fun gcd(a: Int, b: Int): Int = if (b == 0) a else gcd(b, a % b)

        // Invented debug text, never shown in a release build. %s is a made-up place name.
        val PLOTS = listOf(
            "A night ferry pilot finds a message in the %s logbook and has until dawn to learn who wrote it.",
            "Two estranged sisters reopen the family observatory above %s and start seeing lights that should not be there.",
            "A rookie archivist in %s is handed a box of tapes that rewrites the town's oldest story.",
            "When the %s line goes dark, a signal engineer and a retired spy follow the last transmission north.",
            "A kitchen crew in %s has one season to win back the street that made them.",
            "A mapmaker charting the %s coast finds an island that appears only at low tide.",
        )
        val GENRES = listOf("Drama", "Thriller", "Comedy", "Mystery", "Adventure", "Science fiction", "Documentary", "Family")
    }
}
