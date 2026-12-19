package com.philly.tsrustiptv.core

import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/** A title as a fixture writes it into a group: a Movie in a movie list, a Series in a series list. */
internal data class FixtureTitle(
    val id: String,
    val name: String,
    val year: String = "",
    val rating: String = "",
    val added: Long = 0,
    val poster: String = "",
)

/**
 * A category as a provider sends it: `name` is the provider's own, which putGroups cleans and keeps
 * in `raw` when cleaning changed it. `items == null` writes no items file (an on-demand category
 * never opened); `wholeEmpty` marks such a category as one the whole-list pass found empty.
 */
internal data class FixtureGroup(
    val name: String,
    val items: List<FixtureTitle>?,
    val id: String? = null,
    val wholeEmpty: Boolean = false,
)

/**
 * Catalogs for the Streaming index tests (contract B 10): written straight into the cache the way a
 * sync writes them (beginSync, putGroups, putItems one group at a time, commit), so building them
 * makes no request. Category names come from the account's category lists in
 * `roku/tests/fixtures/xtream/netflix` or from the exported desktop cases; every title is invented.
 *
 * - [small]: two sources, eight services, merged copies, a non-English title, a Dolby Vision-only
 *   category, a 4K category, origin tags and provider years. Its refs are named for tests that lock
 *   or hide one.
 * - [large]: a synthetic catalog of any size (the heap test's 200,000 titles, or a few thousand).
 * - [lazyXtream]: an on-demand Xtream source synced through FakeHttp, half its service categories
 *   fetched, some of the rest marked empty, the call list cleared.
 */
internal object StreamingFixtures {
    /** Category names of one kind from the account's lists, in provider order. */
    fun categoryNames(kind: String): List<String> {
        val file = if (kind == Kind.SERIES) "xtream/netflix/series-categories.json" else "xtream/netflix/movie-categories.json"
        return Fixtures.json(file).jsonArray.map { it.jsonObject.getValue("category_name").jsonPrimitive.content }
    }

    /** `name` after checking that the fixture lists it under `kind`, so a test cannot invent a category. */
    fun category(kind: String, name: String): String {
        check(name in categoryNames(kind)) { "not a fixture $kind category" }
        return name
    }

    /** A builder over the app's store and cache, as StreamingIndex makes it. */
    fun builder(app: TestApp, gate: suspend () -> Unit = {}): StreamingBuilder =
        StreamingBuilder(app.store, app.cache, app.catalog.cleared, gate)

    /**
     * Saves a source and writes its catalog through the cache's sync writer, one group at a time.
     * `lazy` marks it on-demand like an Xtream catalog (meta.lazy), which is when items-less groups
     * and wholeEmpty marks make sense. Returns the groups as written (with index and cleaned name).
     */
    fun writeSource(
        app: TestApp,
        sourceId: String,
        movies: List<FixtureGroup>,
        series: List<FixtureGroup> = emptyList(),
        type: String = "m3u",
        lazy: Boolean = false,
    ): Map<String, List<Group>> {
        app.store.saveSource(Source(id = sourceId, type = type, name = "Invented $sourceId"))
        val w = app.cache.beginSync(sourceId)
        val written = HashMap<String, List<Group>>()
        var counts = Counts()
        for ((kind, groups) in listOf(Kind.MOVIE to movies, Kind.SERIES to series)) {
            val list = groups.mapIndexed { i, g -> Group(g.id ?: "$kind-$i", g.name, g.items?.size ?: -1, kind, lazy = if (lazy) true else null) }
            written[kind] = w.putGroups(kind, list)
            groups.forEachIndexed { i, g ->
                val items = g.items ?: return@forEachIndexed
                w.putItems(kind, i, items.map { item(kind, it, list[i].id) })
                counts = counts.with(kind, counts[kind] + items.size)
            }
        }
        check(w.commit(counts) { if (lazy) it.copy(lazy = true) else it }) { "the fixture catalog could not be written" }
        for ((kind, groups) in listOf(Kind.MOVIE to movies, Kind.SERIES to series)) {
            val empty = groups.indices.filter { groups[it].items == null && groups[it].wholeEmpty }
            if (empty.isNotEmpty()) check(app.cache.markWholeEmpty(sourceId, kind, empty))
        }
        return written
    }

    private fun item(kind: String, t: FixtureTitle, groupId: String): CatalogItem =
        if (kind == Kind.SERIES) {
            Series(t.id, t.name, t.poster, groupId, t.year, t.rating, t.added)
        } else {
            Movie(t.id, t.name, t.poster, groupId, t.year, t.rating, t.added, ext = "mp4")
        }

    // ---- invented names --------------------------------------------------------------------------

    private val SYLLABLES = listOf("ba", "de", "ki", "lo", "mu", "ra", "se", "ti", "vo", "ne", "pa", "gu", "fe", "zo", "ri", "ca")

    /** A made-up word of four syllables for a number below 65,536. */
    fun word(n: Int): String {
        val s = StringBuilder()
        for (shift in 12 downTo 0 step 4) s.append(SYLLABLES[(n shr shift) and 15])
        s[0] = s[0].uppercaseChar()
        return s.toString()
    }

    /** A made-up two-word title, a different one for every number. */
    fun title(n: Long): String = word(((n shr 16) and 0xffff).toInt()) + " " + word((n and 0xffff).toInt())

    // ---- the small catalog -----------------------------------------------------------------------

    /** The small catalog: its source ids and the refs of the titles tests single out. */
    class Small(val sources: List<String>, val refs: Map<String, String>) {
        fun ref(label: String): String = refs.getValue(label)
    }

    /**
     * Two complete sources, "sa" and "sb", with:
     * - "velmor": one film in three categories of two sources (NETFLIX MOVIES twice and the Dolby
     *   Vision-only NETFLIX DOLBY VISION), merged into one Netflix title;
     * - "quillan": one film with an origin tag in one source only, merged with the untagged one;
     * - "orvane": provider years 2012 and 2013 for the same name, merged as 2012;
     * - "brennhal": a "DE - " title inside NETFLIX MOVIES, non-English;
     * - "kelaros": a title in GR - NETFLIX, a category outside the English scope;
     * - "velmorSeries": a series with the film's name, the same key in the other kind;
     * - Disney+ through DISNEY+ MOVIES and the brand-only MARVEL MOVIES (MULTI), Viaplay movies and
     *   series, Showtime, HBO Max, Prime Video through AMAZON MOVIES, and a 4K Netflix category;
     * - a heading row and an unmatched category, which add nothing.
     */
    fun small(app: TestApp): Small {
        val m = Kind.MOVIE
        val s = Kind.SERIES
        val refs = LinkedHashMap<String, String>()
        fun t(source: String, kind: String, label: String?, id: String, name: String, year: String = "", rating: String = "", added: Long = 0): FixtureTitle {
            if (label != null) refs[label] = ref(source, kind, id)
            return FixtureTitle(id, name, year, rating, added, poster = "https://img.example/$source/$id.jpg")
        }
        writeSource(
            app, "sa",
            movies = listOf(
                FixtureGroup(category(m, "NETFLIX MOVIES"), listOf(
                    t("sa", m, null, "sep", "##### NEW #####"),
                    t("sa", m, "velmor", "101", "Velmor Tide (2019)", rating = "7.5", added = 1_700_000_100),
                    t("sa", m, "quillan", "102", "Quillan Rise", rating = "8", added = 1_700_000_200),
                    t("sa", m, "brennhal", "103", "DE - Brennhal Ufer", added = 1_700_000_300),
                    t("sa", m, "orvane", "104", "Orvane", year = "2012", rating = "6.1"),
                    t("sa", m, "tessaly", "105", "Tessaly Drift"),
                )),
                FixtureGroup("NETFLIX DOLBY VISION", listOf(
                    t("sa", m, "velmorDv", "201", "Velmor Tide (2019)", rating = "7.5", added = 1_700_000_100),
                ), id = "dv"),
                FixtureGroup(category(m, "NETFLIX KIDS"), listOf(
                    t("sa", m, "pimble", "301", "Pimble Lane", added = 1_700_000_400),
                    t("sa", m, null, "302", "Pimble Lane 2", added = 1_700_000_400),
                )),
                FixtureGroup(category(m, "DISNEY+ MOVIES"), listOf(t("sa", m, "corrin", "401", "Corrin Vale", rating = "9.1", added = 1_700_000_500))),
                FixtureGroup(category(m, "MARVEL MOVIES (MULTI)"), listOf(t("sa", m, "ironvault", "501", "Ironvault Saga", added = 1_700_000_600))),
                FixtureGroup(category(m, "VIAPLAY MOVIES"), listOf(t("sa", m, "nordvik", "601", "Nordvik Haze", added = 1_700_000_700))),
                FixtureGroup(category(m, "GR - NETFLIX"), listOf(t("sa", m, "kelaros", "701", "Kelaros Night", added = 1_700_000_800))),
                FixtureGroup(category(m, "IR - PERSIAN SUB/DUB"), listOf(t("sa", m, null, "801", "Ammoran Vell"))),
            ),
            series = listOf(
                FixtureGroup(category(s, "NETFLIX  SERIES"), listOf(
                    t("sa", s, "velmorSeries", "1001", "Velmor Tide", added = 1_700_001_000, rating = "8.8"),
                    t("sa", s, "harrow", "1002", "Harrow Fen", added = 1_700_001_100),
                )),
                FixtureGroup(category(s, "SHOWTIME"), listOf(t("sa", s, "gallow", "1101", "Gallow Reach", added = 1_700_001_200))),
                FixtureGroup(category(s, "VIAPLAY SERIES"), listOf(t("sa", s, "fjellbru", "1201", "Fjellbru Kant", added = 1_700_001_300))),
            ),
        )
        writeSource(
            app, "sb",
            movies = listOf(
                FixtureGroup(category(m, "NETFLIX MOVIES"), listOf(
                    t("sb", m, "velmorB", "9", "Velmor Tide (2019)", rating = "7.4", added = 1_700_000_050),
                    t("sb", m, "quillanUs", "10", "Quillan Rise (US)", rating = "7.9", added = 1_700_000_250),
                    t("sb", m, "orvaneB", "11", "Orvane", year = "2013"),
                )),
                FixtureGroup(category(m, "NETFLIX MOVIES ⁴ᴷ ³⁸⁴⁰ᴾ ᴰᵒˡᵇʸ ⱽᶦˢᶦᵒⁿ"), listOf(t("sb", m, "saltmere", "12", "Saltmere", added = 1_700_000_900))),
                FixtureGroup(category(m, "AMAZON MOVIES"), listOf(t("sb", m, "dunmore", "13", "Dunmore Pike", rating = "5.5", added = 1_700_000_950))),
            ),
            series = listOf(
                FixtureGroup(category(s, "HBO MAX SERIES"), listOf(t("sb", s, "cobble", "20", "Cobble Wynd", added = 1_700_002_000))),
            ),
        )
        return Small(listOf("sa", "sb"), refs)
    }

    // ---- the large catalog -----------------------------------------------------------------------

    /**
     * What [large] wrote and the counts a build of it must give. Titles are laid out the same way in
     * every source; sources 0 and 1, and 2 and 3, share the names of their even-numbered titles,
     * so half of each source's titles meet a copy in another source.
     */
    class Large(
        val sources: List<String>,
        val perSource: Int,
        val matched: Int,           // titles per source in service categories
        val netflix: Int,           // of those, titles per source in Netflix categories
        val groups: Int,
    ) {
        private val pairs = sources.size / 2

        /** Even positions below `n`: the titles a source shares with its partner. */
        private fun shared(n: Int) = (n + 1) / 2

        /** Merged titles of every service together. */
        val expectedTitles: Int get() = sources.size * matched - pairs * shared(matched)

        /** Merged Netflix titles. */
        val expectedNetflix: Int get() = sources.size * netflix - pairs * shared(netflix)
    }

    /**
     * Writes `sources` complete m3u-type sources of `perSource` titles each in `groups` categories:
     * 70 % of the titles in service categories, 40 % of those in Netflix ones, the first Netflix
     * category holding `bigGroup` titles. One group is in memory at a time, so it can write the
     * heap test's catalog inside its 48 MB.
     */
    fun large(app: TestApp, sources: Int = 4, perSource: Int = 50_000, groups: Int = 100, bigGroup: Int = 5_000): Large {
        val matched = perSource * 7 / 10
        val netflix = matched * 4 / 10
        val netflixGroups = maxOf(1, groups * 19 / 100)
        val otherGroups = maxOf(1, groups * 51 / 100)
        val plainGroups = maxOf(1, groups - netflixGroups - otherGroups)
        val first = minOf(bigGroup, netflix)
        val sizes = (listOf(first) + split(netflix - first, netflixGroups - 1)) +
            split(matched - netflix, otherGroups) + split(perSource - matched, plainGroups)
        val pools = Pools()
        val layout = sizes.mapIndexed { j, size ->
            val kind = if (j % 3 == 2) Kind.SERIES else Kind.MOVIE
            val pool = when {
                j < netflixGroups -> pools.netflix.getValue(kind)
                j < netflixGroups + otherGroups -> pools.other.getValue(kind)
                else -> pools.plain.getValue(kind)
            }
            Triple(kind, pool[j % pool.size], size)
        }
        val ids = (0 until sources).map { "big$it" }
        for ((s, sourceId) in ids.withIndex()) {
            app.store.saveSource(Source(id = sourceId, type = "m3u", name = "Invented $sourceId"))
            val w = app.cache.beginSync(sourceId)
            val groupLists = HashMap<String, MutableList<Group>>()
            val positions = ArrayList<Pair<String, Int>>()
            for ((j, entry) in layout.withIndex()) {
                val list = groupLists.getOrPut(entry.first) { ArrayList() }
                positions += entry.first to list.size
                list += Group("c$j", entry.second, entry.third, entry.first)
            }
            for ((kind, list) in groupLists) w.putGroups(kind, list)
            var t = 0
            var counts = Counts()
            for ((j, entry) in layout.withIndex()) {
                val (kind, at) = positions[j]
                val items = ArrayList<CatalogItem>(entry.third)
                repeat(entry.third) {
                    items += largeItem(kind, s, t, "c$j")
                    t++
                }
                w.putItems(kind, at, items)
                counts = counts.with(kind, counts[kind] + items.size)
            }
            check(w.commit(counts)) { "the large catalog could not be written" }
        }
        return Large(ids, perSource, matched, netflix, groups)
    }

    /** Title `t` of source `s`: even titles carry the name the source's partner gives them. */
    private fun largeItem(kind: String, s: Int, t: Int, groupId: String): CatalogItem {
        val n: Long = if (t % 2 == 0) (s / 2) * 10_000_000L + t else 1_000_000_000L + s * 10_000_000L + t
        val year = if (n % 5 == 0L) " (${1950 + (n % 70)})" else ""
        val name = title(n) + year
        val added = if (t % 7 == 0) 0L else 1_600_000_000L + (n % 50_000_000L)
        val rating = if (t % 3 == 0) "" else ((n % 90) / 10.0 + 1).toString()
        return if (kind == Kind.SERIES) {
            Series("t$t", name, "", groupId, "", rating, added)
        } else {
            Movie("t$t", name, "", groupId, "", rating, added, ext = "mp4")
        }
    }

    /** n split into `parts` sizes that differ by one at most. */
    private fun split(n: Int, parts: Int): List<Int> =
        if (parts <= 0) emptyList() else List(parts) { i -> n / parts + if (i < n % parts) 1 else 0 }

    /** Fixture category names by what they feed, plain ASCII only so the cleaned name is the provider's. */
    private class Pools {
        val netflix = HashMap<String, List<String>>()
        val other = HashMap<String, List<String>>()
        val plain = HashMap<String, List<String>>()

        init {
            for (kind in listOf(Kind.MOVIE, Kind.SERIES)) {
                val names = categoryNames(kind).filter { n -> n.all { it.code in 0x20..0x7e } }.distinct()
                val matches = names.associateWith { ServiceDetect.category(null, it, null, kind) }
                netflix[kind] = names.filter { matches[it]?.service == ServiceId.NETFLIX }
                other[kind] = names.filter { matches[it].let { m -> m != null && m.service != ServiceId.NETFLIX } }
                plain[kind] = names.filter { matches[it] == null }
                check(netflix.getValue(kind).isNotEmpty() && other.getValue(kind).isNotEmpty() && plain.getValue(kind).isNotEmpty())
            }
        }
    }

    // ---- hostile catalogs ------------------------------------------------------------------------
    //
    // What no real provider sends but a broken one could: each pushes one titles.jsonl line toward
    // the reader's 64 KB limit (TitleBounds). Each sits beside a few ordinary Netflix films so the
    // service has rails to page through. Names are invented; category names are the account's.

    /** A hostile catalog: its source ids and the refs a test singles out. */
    class Hostile(val sources: List<String>, val refs: Map<String, String> = emptyMap()) {
        fun ref(label: String): String = refs.getValue(label)
    }

    /** Six ordinary films for one source, dated and rated, with posters. */
    private fun ordinary(source: String): List<FixtureTitle> = (0 until 6).map { k ->
        FixtureTitle("o$k", title(9_000_000L + k), rating = "${6 + k % 3}.$k", added = 1_700_000_000L + k * 1000, poster = "https://img.example/$source/o$k.jpg")
    }

    /** Invented words, space-separated, to exactly `length` characters; `seed` makes the start differ. */
    fun longName(length: Int, seed: Long): String {
        val s = StringBuilder(length + 32)
        var n = seed
        while (s.length < length) s.append(title(n++)).append(' ')
        return s.substring(0, length).trimEnd().padEnd(length, 'x')
    }

    /**
     * One film whose name is 100,000 characters (it ends in a year, which still counts), one series
     * with another such name, and, in a category that feeds no service, a second copy of the film
     * under another id: My List finds it by name through keys.bin.
     */
    fun giantName(app: TestApp): Hostile {
        val m = Kind.MOVIE
        val film = longName(100_000 - 7, 1) + " (2019)"
        val show = longName(100_000, 50_000)
        writeSource(
            app, "gn",
            movies = listOf(
                FixtureGroup(category(m, "NETFLIX MOVIES"), ordinary("gn") + FixtureTitle("g1", film, rating = "7.1", added = 1_700_100_000, poster = "https://img.example/gn/g1.jpg")),
                FixtureGroup(category(m, "IR - PERSIAN SUB/DUB"), listOf(FixtureTitle("g2", film))),
            ),
            series = listOf(
                FixtureGroup(category(Kind.SERIES, "NETFLIX  SERIES"), listOf(FixtureTitle("g3", show, added = 1_700_200_000))),
            ),
        )
        return Hostile(listOf("gn"), mapOf("film" to ref("gn", m, "g1"), "unmatched" to ref("gn", m, "g2"), "show" to ref("gn", Kind.SERIES, "g3")))
    }

    /** The one name [sameName] gives all its copies. */
    const val SAME_NAME = "Marrowind Coast"

    /**
     * 600 films of one and the same name, 100 in each of three Netflix categories of two sources,
     * six categories in all (one HEVC, one Dolby Audio, one for kids), with provider-length posters.
     */
    fun sameName(app: TestApp): Hostile {
        val m = Kind.MOVIE
        val layout = mapOf(
            "sn1" to listOf("NETFLIX MOVIES", "NETFLIX KIDS", "NETFLIX HEVC"),
            "sn2" to listOf("NETFLIX MOVIES DOLBY AUDIO", "NETFLIX MOVIES", "NETFLIX DOCU-MOVIES"),
        )
        for ((source, names) in layout) {
            val groups = names.mapIndexed { c, name ->
                val copies = (0 until 100).map { k ->
                    val id = "${c + 1}${k.toString().padStart(4, '0')}"
                    FixtureTitle(
                        id, SAME_NAME, rating = "${5 + k % 5}.${k % 10}", added = 1_700_000_000L + k * 60,
                        poster = "https://img.example/posters/w600_and_h900_bestv2/$source/movie/$id-marrowind-coast-poster.jpg",
                    )
                }
                FixtureGroup(category(m, name), if (c == 0) ordinary(source) + copies else copies)
            }
            writeSource(app, source, movies = groups)
        }
        return Hostile(layout.keys.toList())
    }

    /** One film whose poster address is 10,000 characters, beside films with ordinary posters. */
    fun giantPoster(app: TestApp): Hostile {
        val poster = "https://img.example/" + "p".repeat(10_000 - 24) + ".jpg"
        check(poster.length == 10_000)
        writeSource(
            app, "gp",
            movies = listOf(FixtureGroup(category(Kind.MOVIE, "NETFLIX MOVIES"), ordinary("gp") + FixtureTitle("g1", "Sollund Ferry", rating = "6.6", added = 1_700_100_000, poster = poster))),
        )
        return Hostile(listOf("gp"), mapOf("film" to ref("gp", Kind.MOVIE, "g1")))
    }

    /** A Netflix category whose name is 5,000 characters: the account's name, said over and over. */
    fun giantCategory(app: TestApp): Hostile {
        val name = (category(Kind.MOVIE, "NETFLIX MOVIES") + " | ").repeat(400).substring(0, 5_000).trimEnd(' ', '|').padEnd(5_000, 'S')
        check(name.length == 5_000)
        writeSource(app, "gc", movies = listOf(FixtureGroup(name, ordinary("gc") + FixtureTitle("g1", "Tarrow Bight", rating = "7.7", added = 1_700_100_000))))
        return Hostile(listOf("gc"))
    }

    /**
     * Every string of every copy as long as TitleBounds lets it through, in the characters that
     * take the most bytes once escaped: 400 copies of one film in two sources, ids of 256 bytes of
     * quotes, posters of 1,024 bytes of control characters, ratings of 32 bytes of backslashes,
     * a name past its cap. Its line is the longest the build can write.
     */
    fun worstCopies(app: TestApp): Hostile {
        val control = (1..170).joinToString("") { Char(1 + it % 30).toString() }
        val rating = "\\".repeat(16)
        for (source in listOf("wc1", "wc2")) {
            val groups = listOf("NETFLIX MOVIES", "NETFLIX KIDS").mapIndexed { c, name ->
                val copies = (0 until 100).map { k ->
                    val digits = "$c$k"
                    FixtureTitle(digits + "\"".repeat((TitleBounds.ID_BYTES - digits.length) / 2), longName(3_000, 7), rating = rating, added = 1_700_000_000L + k, poster = control)
                }
                FixtureGroup(category(Kind.MOVIE, name), if (c == 0) ordinary(source) + copies else copies)
            }
            writeSource(app, source, movies = groups)
        }
        return Hostile(listOf("wc1", "wc2"))
    }

    // ---- an on-demand Xtream source --------------------------------------------------------------

    /** The lazy source and the state of its service categories, as (kind, group index). */
    class LazyXtream(
        val sourceId: String,
        val fetched: List<Pair<String, Int>>,
        val empty: List<Pair<String, Int>>,
        val unknown: List<Pair<String, Int>>,
    )

    /**
     * An on-demand Xtream source with the account's category lists, synced through FakeHttp. Every
     * other service category is fetched (three invented titles each); of the rest, every other one is
     * marked as found empty by the whole-list pass and the others stay unknown. The call list is
     * cleared at the end, so a test can assert the index adds none.
     */
    suspend fun lazyXtream(app: TestApp, sourceId: String = "lx"): LazyXtream {
        val panel = FakePanel(app.http, worker = true)
        panel.bodies["get_vod_categories"] = Fixtures.text("xtream/netflix/movie-categories.json")
        panel.bodies["get_series_categories"] = Fixtures.text("xtream/netflix/series-categories.json")
        app.http.on("category_id=") { call ->
            val action = ProviderFakes.queryParam(call.url, "action")
            val cat = ProviderFakes.queryParam(call.url, "category_id")
            val base = (cat.toLongOrNull() ?: 0L) * 10
            val rows = (0 until 3).joinToString(",") { k ->
                val id = base + k
                val name = title(id + 5_000_000)
                if (action == "get_series") {
                    """{"series_id":$id,"name":"$name","category_id":"$cat","last_modified":"${1_700_000_000 + id}","rating":"7.${k}"}"""
                } else {
                    """{"stream_id":$id,"name":"$name","category_id":"$cat","container_extension":"mp4","added":"${1_700_000_000 + id}","rating":"6.${k}"}"""
                }
            }
            HttpResult(200, "[$rows]", null)
        }
        app.store.saveSource(Source(id = sourceId, type = "xtream", name = "Panel", server = "http://panel.example:8080", username = "demo", password = "secret"))
        check(app.catalog.sync(sourceId, force = true).isOk) { "the lazy source did not sync" }
        val fetched = ArrayList<Pair<String, Int>>()
        val empty = ArrayList<Pair<String, Int>>()
        val unknown = ArrayList<Pair<String, Int>>()
        for (kind in listOf(Kind.MOVIE, Kind.SERIES)) {
            val matched = StreamingGroups.matched(app.cache.groups(sourceId, kind) ?: emptyList(), kind)
            val marks = ArrayList<Int>()
            matched.forEachIndexed { i, m ->
                val at = kind to m.group.index
                when {
                    i % 2 == 0 -> {
                        check(app.catalog.items(sourceId, kind, m.group.index).isOk) { "a category did not load" }
                        fetched += at
                    }
                    i % 4 == 1 -> {
                        marks += m.group.index
                        empty += at
                    }
                    else -> unknown += at
                }
            }
            if (marks.isNotEmpty()) check(app.cache.markWholeEmpty(sourceId, kind, marks))
        }
        app.http.calls.clear()
        return LazyXtream(sourceId, fetched, empty, unknown)
    }
}
