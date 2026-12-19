// The debug-only Streaming demo source (contract B section 9): a catalog shaped like a real
// provider's, with categories that name the twelve services, so the emulator can show every
// Streaming look without anyone's account. Debug builds only; the release twin of DebugSources
// names nothing here.
//
// Everything is computed in code and the same on every run: no file, no network request. Titles
// are invented (DemoTitles, the same names DemoPosterFetcher letters on the posters), art is the
// tsrdemo:// scheme DemoPosterFetcher draws, and every movie and episode plays one of the three
// public test streams the built-in Demo already uses, so the app gains no outside connection.
//
// Category names are taken from the relay fixture (roku/tests/fixtures/xtream/netflix) and from
// the desktop's exported detection cases, decorations included, so the real matcher, the title
// rules and the merge step all see the shapes a provider sends: superscript quality marks, a
// language-tagged category the English setting hides, kids, docu and anime categories, Disney+
// brand categories, and look-alikes that must match no service. One category is invented instead
// (see the end of the list): a service category whose name the parental rules lock, so the locked
// card and the PIN dialog can be seen on the real index.
package com.philly.tsrustiptv.tv.debug

import com.philly.tsrustiptv.core.Account
import com.philly.tsrustiptv.core.CatalogItem
import com.philly.tsrustiptv.core.Channel
import com.philly.tsrustiptv.core.Counts
import com.philly.tsrustiptv.core.DemoProvider
import com.philly.tsrustiptv.core.Episode
import com.philly.tsrustiptv.core.ErrorCode
import com.philly.tsrustiptv.core.Group
import com.philly.tsrustiptv.core.Kind
import com.philly.tsrustiptv.core.Movie
import com.philly.tsrustiptv.core.MovieInfo
import com.philly.tsrustiptv.core.Outcome
import com.philly.tsrustiptv.core.Programme
import com.philly.tsrustiptv.core.Provider
import com.philly.tsrustiptv.core.ProviderEnv
import com.philly.tsrustiptv.core.Season
import com.philly.tsrustiptv.core.Series
import com.philly.tsrustiptv.core.SeriesInfo
import com.philly.tsrustiptv.core.Source
import com.philly.tsrustiptv.core.StreamAddress
import com.philly.tsrustiptv.core.StreamRequest
import com.philly.tsrustiptv.core.SyncReporter
import com.philly.tsrustiptv.core.err
import com.philly.tsrustiptv.core.streamFormat

object StreamingDemoProvider : Provider {
    /** The source type this provider answers for (DebugSources.providers). */
    const val TYPE = "streaming-demo"

    /** The id of the one source of this type. */
    const val SOURCE_ID = "sdemo"

    /** The source DebugSources.onLaunch saves. */
    val source: Source = Source(id = SOURCE_ID, type = TYPE, name = "Streaming demo")

    override val streamUrlIsLocal: Boolean get() = true

    // ---- the catalog's shape ---------------------------------------------------------------------

    /** What a category holds besides its own titles. */
    private enum class Flavor { PLAIN, KIDS, DOCU, ANIME, REALITY, BRAND }

    /**
     * One category. [fresh] titles are new to the service; [repeats] carries that many titles over
     * from the service's first category of the same kind, under new ids, the way a provider lists
     * one film in its plain and its 4K category: the index merges them into one title with two
     * copies. [service] is the wire id whose titles and art the category holds; a look-alike
     * borrows a service's art but must match nothing.
     */
    private class Cat(
        val kind: String,
        val name: String,
        val service: String,
        val fresh: Int,
        val repeats: Int = 0,
        val flavor: Flavor = Flavor.PLAIN,
        /** How the provider spells its titles here: see [listedName]. */
        val tagged: Boolean = false,
    )

    private fun movie(name: String, service: String, fresh: Int, repeats: Int = 0, flavor: Flavor = Flavor.PLAIN, tagged: Boolean = false) =
        Cat(Kind.MOVIE, name, service, fresh, repeats, flavor, tagged)

    private fun series(name: String, service: String, fresh: Int, repeats: Int = 0, flavor: Flavor = Flavor.PLAIN, tagged: Boolean = false) =
        Cat(Kind.SERIES, name, service, fresh, repeats, flavor, tagged)

    // Superscript marks exactly as the provider in the fixture writes them.
    private const val UHD_DV = " ⁴ᴷ ³⁸⁴⁰ᴾ ᴰᵒˡᵇʸ ⱽᶦˢᶦᵒⁿ"
    private const val UHD = " ⁴ᴷ ³⁸⁴⁰ᴾ"

    /**
     * Every category, in the order a provider lists them. Sizes clear the row rules: a facet rail
     * needs six titles, a numbered top rail ten rated ones, and under 24 titles a service shows its
     * few-titles layout (Showtime, on purpose).
     */
    private val cats: List<Cat> = listOf(
        // Netflix: the fixture's own names. The main list spells some titles with the "EN - " and
        // "(year)" decorations the title rules strip, a Dolby Vision category copies part of it,
        // and the "[GE]" category is one the English language setting keeps out.
        movie("NETFLIX MOVIES", "netflix", 36, tagged = true),
        movie("NETFLIX MOVIES$UHD_DV", "netflix", 3, repeats = 7),
        movie("NETFLIX KIDS", "netflix", 8, flavor = Flavor.KIDS),
        movie("NETFLIX DOCU-MOVIES", "netflix", 7, flavor = Flavor.DOCU),
        movie("[GE] NETFLIX", "netflix", 6),
        series("NETFLIX  SERIES", "netflix", 26),
        series("NETFLIX SERIES$UHD_DV", "netflix", 2, repeats = 6),
        series("NETFLIX ANIME", "netflix", 8, flavor = Flavor.ANIME),
        series("NETFLIX DOCU-SERIES", "netflix", 6, flavor = Flavor.DOCU),
        // Disney+: plain, kids, and the four brands that make its brand tiles.
        movie("DISNEY+ MOVIES", "disney-plus", 20, tagged = true),
        movie("DISNEY+ MOVIES$UHD_DV", "disney-plus", 2, repeats = 6),
        movie("DISNEY+ KIDS MOVIES", "disney-plus", 8, flavor = Flavor.KIDS),
        movie("MARVEL MOVIES 3840P (MULTI)", "disney-plus", 8, flavor = Flavor.BRAND),
        // The fixtures' only Star Wars brand category is "PT/BR STAR WARS", which the English
        // setting hides; this spelling follows the fixture's "DISNEY+ MARVEL" so the rail shows.
        movie("DISNEY+ STAR WARS", "disney-plus", 7, flavor = Flavor.BRAND),
        movie("PIXAR", "disney-plus", 7, flavor = Flavor.KIDS),
        movie("NATIONAL GEOGRAPHIC", "disney-plus", 6, flavor = Flavor.DOCU),
        series("DISNEY+ SERIES", "disney-plus", 16),
        series("DISNEY+ DOCU-SERIES$UHD_DV", "disney-plus", 6, flavor = Flavor.DOCU),
        // Apple TV+.
        movie("APPLE+ MOVIES", "apple-tv-plus", 16),
        movie("APPLE+ MOVIES$UHD_DV", "apple-tv-plus", 1, repeats = 6),
        movie("APPLE+ KIDS", "apple-tv-plus", 6, flavor = Flavor.KIDS),
        series("APPLE+ SERIES", "apple-tv-plus", 16),
        series("APPLE+ DOCU-SERIES", "apple-tv-plus", 6, flavor = Flavor.DOCU),
        // Prime Video, under the provider's AMAZON names.
        movie("AMAZON MOVIES", "prime-video", 18, tagged = true),
        movie("AMAZON MOVIES$UHD", "prime-video", 1, repeats = 6),
        movie("AMAZON KIDS", "prime-video", 6, flavor = Flavor.KIDS),
        movie("AMAZON DOCU-MOVIES", "prime-video", 6, flavor = Flavor.DOCU),
        series("AMAZON SERIES", "prime-video", 16),
        series("AMAZON REALITY", "prime-video", 6, flavor = Flavor.REALITY),
        // HBO Max: series only, as the fixture provider has it.
        series("HBO MAX SERIES", "hbo-max", 22),
        series("HBO MAX SERIES$UHD", "hbo-max", 1, repeats = 6),
        series("HBO MAX DOCU-SERIES", "hbo-max", 6, flavor = Flavor.DOCU),
        series("HBO MAX (ADULT SWIM)", "hbo-max", 6, flavor = Flavor.ANIME),
        // Hulu has no category in the Fire fixtures: the desktop cases' English-tagged shapes.
        movie("[EN] HULU", "hulu", 16),
        series("SRS - HULU [EN]", "hulu", 14),
        // Paramount+, beside a studio category that only looks like it.
        movie("PARAMOUNT PLUS", "paramount-plus", 10),
        series("PARAMOUNT+", "paramount-plus", 22),
        movie("PARAMOUNT PICTURES", "paramount-plus", 6),
        // Peacock: the fixture's bare name, for movies and series alike.
        movie("PEACOCK", "peacock", 12),
        series("PEACOCK", "peacock", 18),
        // Showtime: 14 series and no movies, the few-titles layout. Beside it a look-alike.
        series("SHOWTIME", "showtime", 14),
        series("NORDIC SKY SHOWTIME", "showtime", 6),
        // Discovery+, with the MENA category the desktop shows in English too.
        movie("DISCOVERY+ MOVIES", "discovery-plus", 10, flavor = Flavor.DOCU),
        series("DISCOVERY+ SERIES", "discovery-plus", 16, flavor = Flavor.DOCU),
        series("DISCOVERY+ SERIES MENA", "discovery-plus", 6, flavor = Flavor.DOCU),
        // Crunchyroll: one multi-subtitle category, all anime.
        series("CRUNCHYROLL SERIES (MULTI-SUBS)", "crunchyroll", 28, flavor = Flavor.ANIME),
        // Viaplay: kept in by its own categories, plus an Icelandic one the English setting hides.
        movie("VIAPLAY MOVIES", "viaplay", 14),
        movie("VIAPLAY KIDS", "viaplay", 6, flavor = Flavor.KIDS),
        movie("VIAPLAY ÍSLANDS KVIKMYNDIR", "viaplay", 6),
        series("VIAPLAY SERIES", "viaplay", 14),
        // Peacock, once more: a movie category the parental rules lock by its name ("18+" is one of
        // the adult tokens), so with a PIN set its cards are locked or gone. No fixture holds such a
        // name, so this one is invented (ruling 23); its titles are as ordinary as the rest. It comes
        // last so every other category keeps its index, ids and title numbers.
        movie("PEACOCK MOVIES (18+)", "peacock", 6),
    )

    /** The provider names of every category, movies then series, for tests. */
    val categoryNames: Map<String, List<String>>
        get() = listOf(Kind.MOVIE, Kind.SERIES).associateWith { k -> cats.filter { it.kind == k }.map { it.name } }

    /** One listed copy of a title: which title ([n] within [service]) under which item id. */
    private class Copy(val service: String, val n: Int, val id: String, val cat: Cat)

    /**
     * The copies each category lists, built once. Numbers run per service and kind-free, so poster
     * n of a service is one title wherever it appears; repeats reuse the numbers of the service's
     * first category of that kind.
     */
    private val layout: List<Pair<Cat, List<Copy>>> by lazy {
        val next = HashMap<String, Int>()
        val firstOf = HashMap<Pair<String, String>, List<Int>>()
        cats.mapIndexed { gi, cat ->
            val key = cat.service to cat.kind
            val start = next.getOrDefault(cat.service, 0)
            val fresh = (start until start + cat.fresh).toList()
            next[cat.service] = start + cat.fresh
            // Spread the repeats over the first category, not just its head.
            val base = firstOf[key]
            val repeated = if (base == null || cat.repeats == 0) emptyList() else {
                val step = maxOf(1, base.size / cat.repeats)
                (0 until cat.repeats).map { base[(it * step + 1) % base.size] }.distinct()
            }
            if (base == null) firstOf[key] = fresh
            val numbers = repeated + fresh
            cat to numbers.map { n -> Copy(cat.service, n, itemId(cat.kind, cat.service, n, gi), cat) }
        }
    }

    // Ids hold the service and the title number, so details can be answered from the id alone.
    // Dots, because service ids hold hyphens and refs use "|".
    private fun itemId(kind: String, service: String, n: Int, group: Int): String =
        (if (kind == Kind.MOVIE) "sdm" else "sds") + ".$service.$n.$group"

    private class Parsed(val service: String, val n: Int, val group: Int)

    private fun parse(id: String, prefix: String): Parsed? {
        val p = id.split('.')
        if (p.size != 4 || p[0] != prefix) return null
        val n = p[2].toIntOrNull() ?: return null
        val g = p[3].toIntOrNull() ?: return null
        if (g !in cats.indices || cats[g].service != p[1]) return null
        return Parsed(p[1], n, g)
    }

    // ---- one title, from (service, n) --------------------------------------------------------------

    /** A stable mix of the service and n, so neighbouring titles differ in year, rating and age. */
    private fun mix(service: String, n: Int, salt: Int): Int {
        var h = service.hashCode() * 31 + n * 7919 + salt * 104729
        h = h xor (h ushr 15)
        h *= 0x2C1B3C6D
        h = h xor (h ushr 12)
        return h and 0x7FFFFFFF
    }

    /** 1990 to 2026, most of them recent, as a streaming library leans. */
    private fun year(service: String, n: Int): Int {
        val r = mix(service, n, 1) % 100
        return when {
            r < 55 -> 2019 + mix(service, n, 2) % 8
            r < 85 -> 2005 + mix(service, n, 2) % 14
            else -> 1990 + mix(service, n, 2) % 15
        }
    }

    /** "5.0" to "9.3", or empty for about one title in eight, as providers leave some unrated. */
    private fun rating(service: String, n: Int): String {
        if (mix(service, n, 3) % 8 == 0) return ""
        val tenths = 50 + mix(service, n, 4) % 44
        return "${tenths / 10}.${tenths % 10}"
    }

    // 2025-01-01 00:00 UTC; titles were added over the two years before it and after.
    private const val ADDED_FROM = 1735689600L - 365L * 86400L
    private const val ADDED_SPAN_DAYS = 730

    private fun added(service: String, n: Int): Long =
        ADDED_FROM + (mix(service, n, 5) % ADDED_SPAN_DAYS) * 86400L + (mix(service, n, 6) % 86400)

    private val streams: List<String> get() = DemoProvider.onDemandStreams

    // Rough lengths of the three test streams, in seconds; the player reads the real ones.
    private val streamSeconds = listOf(596, 734, 1800)

    private fun streamIndex(service: String, n: Int): Int = mix(service, n, 7) % streams.size

    /**
     * The name as the provider lists it in [cat]. A tagged category spells some titles the way real
     * lists do ("EN - Name", "Name (2021)"); the title rules strip both, so the card still reads
     * DemoTitles.name and agrees with its poster.
     */
    private fun listedName(cat: Cat, service: String, n: Int): String {
        val name = DemoTitles.name(service, n)
        if (!cat.tagged) return name
        return when (mix(service, n, 8) % 4) {
            0 -> "EN - $name"
            1 -> "$name (${year(service, n)})"
            else -> name
        }
    }

    private fun poster(service: String, n: Int) = "tsrdemo://poster/$service/$n"

    private fun backdrop(service: String, n: Int) = "tsrdemo://backdrop/$service/$n"

    private fun items(cat: Cat, copies: List<Copy>): List<CatalogItem> = copies.map { c ->
        val name = listedName(cat, c.service, c.n)
        if (cat.kind == Kind.MOVIE) {
            Movie(
                id = c.id, name = name, poster = poster(c.service, c.n), groupId = groupId(cat),
                year = year(c.service, c.n).toString(), rating = rating(c.service, c.n),
                added = added(c.service, c.n), ext = "m3u8", url = streams[streamIndex(c.service, c.n)],
            )
        } else {
            Series(
                id = c.id, name = name, poster = poster(c.service, c.n), groupId = groupId(cat),
                year = year(c.service, c.n).toString(), rating = rating(c.service, c.n),
                added = added(c.service, c.n),
            )
        }
    }

    private fun groupId(cat: Cat): String = "sdg.${cats.indexOf(cat)}"

    // ---- invented words for details ----------------------------------------------------------------

    private val genres = mapOf(
        Flavor.PLAIN to listOf("Drama", "Thriller", "Comedy", "Mystery", "Science fiction", "Adventure", "Romance", "Crime"),
        Flavor.KIDS to listOf("Family", "Animation", "Adventure"),
        Flavor.DOCU to listOf("Documentary", "Nature", "History"),
        Flavor.ANIME to listOf("Animation", "Fantasy", "Action"),
        Flavor.REALITY to listOf("Reality", "Competition"),
        Flavor.BRAND to listOf("Action", "Adventure", "Science fiction"),
    )

    private val openings = listOf(
        "When the last ferry out of %1\$s is cancelled, %2\$s has one night to decide who to trust.",
        "A cartographer from %1\$s finds a coastline on her map that no survey ever recorded.",
        "Three friends reopen a closed radio station in %1\$s and start hearing calls from next week.",
        "%2\$s inherits a failing orchard in %1\$s, and with it a feud older than the trees.",
        "In a city where every door is numbered, a courier from %1\$s delivers to one that is not.",
        "A retired referee is pulled back for one final match in %1\$s, with %2\$s on the other side.",
        "The crew of a salvage boat out of %1\$s hauls up something that is still switched on.",
        "%2\$s keeps the lighthouse at %1\$s running long after the ships have stopped coming.",
    )

    private val closings = listOf(
        "Invented for the demo catalog; nothing here describes a real production.",
        "A made-up title from the debug demo source.",
        "Demo data: the plot, cast and title are all invented.",
    )

    private val people = listOf("Ilsa Morrow", "Teo Vance", "Rhea Calder", "Bram Okafor", "Nadia Quill", "Joss Arden", "Pia Lund", "Emeric Shaw")

    private fun plot(service: String, n: Int): String {
        val place = DemoTitles.word(service, n + 101)
        val who = people[mix(service, n, 9) % people.size].substringBefore(' ')
        val first = openings[mix(service, n, 10) % openings.size].format(place, who)
        return "$first ${closings[mix(service, n, 11) % closings.size]}"
    }

    private fun cast(service: String, n: Int): String {
        val a = mix(service, n, 12) % people.size
        val b = (a + 1 + mix(service, n, 13) % (people.size - 1)) % people.size
        return "${people[a]}, ${people[b]}"
    }

    private fun genre(flavor: Flavor, service: String, n: Int): String {
        val list = genres.getValue(flavor)
        return list[mix(service, n, 14) % list.size]
    }

    // ---- Provider --------------------------------------------------------------------------------

    override fun sync(source: Source, env: ProviderEnv, progress: SyncReporter): Outcome<Counts> {
        val w = env.cache.beginSync(source.id)
        var counts = Counts()
        progress.report("connect", 0, 1)
        w.putGroups(Kind.LIVE, emptyList())
        val kinds = listOf(Kind.MOVIE, Kind.SERIES)
        for (kind in kinds) {
            val entries = layout.filter { it.first.kind == kind }
            val groups = entries.map { (cat, copies) -> Group(id = groupId(cat), name = cat.name, count = copies.size, kind = kind) }
            w.putGroups(kind, groups)
            var done = 0
            for ((i, entry) in entries.withIndex()) {
                val list = items(entry.first, entry.second)
                w.putItems(kind, i, list)
                done += list.size
                progress.report(kind, done, entries.sumOf { it.second.size })
            }
            counts = counts.with(kind, done)
        }
        if (!w.commit(counts)) return err(ErrorCode.STORAGE, "cache write failed")
        progress.report("done", 1, 1)
        return Outcome.Ok(counts)
    }

    override fun movieInfo(source: Source, id: String, env: ProviderEnv): Outcome<MovieInfo> {
        val p = parse(id, "sdm") ?: return err(ErrorCode.NOT_FOUND, "no such demo movie")
        val cat = cats[p.group]
        return Outcome.Ok(
            MovieInfo(
                plot = plot(p.service, p.n), cast = cast(p.service, p.n),
                director = people[mix(p.service, p.n, 15) % people.size],
                genre = genre(cat.flavor, p.service, p.n), backdrop = backdrop(p.service, p.n),
                duration = streamSeconds[streamIndex(p.service, p.n)], rating = rating(p.service, p.n),
                year = year(p.service, p.n).toString(), ext = "m3u8", poster = poster(p.service, p.n),
                name = listedName(cat, p.service, p.n),
            ),
        )
    }

    private val episodeWords = listOf("Arrival", "The Crossing", "Low Tide", "Static", "The Ledger", "Night Shift", "Undertow", "First Light", "The Signal", "Homecoming")

    override fun seriesInfo(source: Source, id: String, env: ProviderEnv): Outcome<SeriesInfo> {
        val p = parse(id, "sds") ?: return err(ErrorCode.NOT_FOUND, "no such demo series")
        val cat = cats[p.group]
        // Two seasons: the first of four to six episodes, the second of three or four.
        val seasons = (1..2).map { s ->
            val count = if (s == 1) 4 + mix(p.service, p.n, 16) % 3 else 3 + mix(p.service, p.n, 17) % 2
            val episodes = (1..count).map { e ->
                val k = (mix(p.service, p.n, 18) + s * 3 + e) % episodeWords.size
                val stream = (streamIndex(p.service, p.n) + e) % streams.size
                Episode(
                    id = "sde.${p.service}.${p.n}.$s.$e", num = e, title = episodeWords[k],
                    plot = "Episode $e of season $s. ${plot(p.service, p.n * 17 + s * 5 + e).substringBefore(". ")}.",
                    still = backdrop(p.service, p.n), duration = streamSeconds[stream], ext = "m3u8", url = streams[stream],
                )
            }
            Season(num = s, name = "Season $s", episodes = episodes)
        }
        return Outcome.Ok(
            SeriesInfo(
                plot = plot(p.service, p.n), cast = cast(p.service, p.n), genre = genre(cat.flavor, p.service, p.n),
                backdrop = backdrop(p.service, p.n), year = year(p.service, p.n).toString(), rating = rating(p.service, p.n),
                seasons = seasons, name = listedName(cat, p.service, p.n), poster = poster(p.service, p.n), v = 1,
            ),
        )
    }

    /** The address is already on the item: one of the built-in Demo's public test streams. */
    override fun streamUrl(source: Source, request: StreamRequest, env: ProviderEnv): Outcome<StreamAddress> {
        val url = when (val item = request.item) {
            is Channel -> item.url
            is Movie -> item.url
            is Episode -> item.url
        }
        if (url.isNullOrEmpty() || url !in streams) return err(ErrorCode.NOT_FOUND, "no stream")
        return Outcome.Ok(StreamAddress(url, streamFormat(url)))
    }

    /** No account behind it, so no connection limit to show. */
    override fun account(source: Source, env: ProviderEnv): Outcome<Account?> = Outcome.Ok(null)

    override fun shortEpg(source: Source, channel: Channel, env: ProviderEnv): Outcome<List<Programme>> = Outcome.Ok(emptyList())
}
