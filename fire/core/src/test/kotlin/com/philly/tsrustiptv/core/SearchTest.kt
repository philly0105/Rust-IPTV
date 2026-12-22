package com.philly.tsrustiptv.core

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.decodeFromJsonElement
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.concurrent.atomic.AtomicInteger
import kotlin.random.Random

/**
 * A port of roku/tests/search.test.brs: normalisation, the index file, matching tiers, ranking,
 * the substring fallback and per-kind limits, against tests/fixtures/search-catalog.json; plus
 * the speed of a search over 300,000 lines, and the search held to the answers of the one before
 * it (SearchBefore.kt) on a generated library.
 */
class SearchTest {
    private val fixture = Fixtures.json("search-catalog.json")
    private val fx = Source(id = "fx", type = "m3u", name = "Fixture")
    private val fx2 = Source(id = "fx2", type = "m3u", name = "Fixture 2")
    private val sources = listOf(fx, fx2)

    /** A cache holding both fixture catalogs. */
    private fun fixtureCache(): Cache {
        val cache = Cache(Fixtures.tempDir("search"))
        writeCatalog(cache, "fx", fixture.obj()["fx"]!!)
        writeCatalog(cache, "fx2", fixture.obj()["fx2"]!!)
        return cache
    }

    /** Writes a fixture catalog ({ live, movie, series: [{ group, items }] }) through the cache. */
    private fun writeCatalog(cache: Cache, sourceId: String, data: JsonElement, extraMovie: Movie? = null) {
        val w = cache.beginSync(sourceId)
        var counts = Counts()
        for (kind in Kind.catalog) {
            val parts = data.obj()[kind].arr()
            w.putGroups(kind, parts.map { Group(it.obj()["group"].obj()["id"].text(), it.obj()["group"].obj()["name"].text(), it.obj()["items"].arr().size, kind) })
            for ((i, part) in parts.withIndex()) {
                var items: List<CatalogItem> = part.obj()["items"].arr().map { item ->
                    when (kind) {
                        Kind.LIVE -> Model.json.decodeFromJsonElement<Channel>(item)
                        Kind.MOVIE -> Model.json.decodeFromJsonElement<Movie>(item)
                        else -> Model.json.decodeFromJsonElement<Series>(item)
                    }
                }
                if (kind == Kind.MOVIE && i == 1 && extraMovie != null) items = items + extraMovie
                w.putItems(kind, i, items)
                counts = counts.with(kind, counts[kind] + items.size)
            }
        }
        assertTrue(w.commit(counts))
    }

    private fun search(cache: Cache, query: String, sources: List<Source>, limit: Int, keep: (String, String) -> Boolean = { _, _ -> true }) =
        CatalogSearch.search(query, sources, limit, cache, keep)

    private fun names(hits: List<ItemHit>) = hits.map { it.name }

    @Test fun normalisation() {
        assertEquals("leon the professional", CatalogSearch.normalize("  Léon: The  Professional! "))
        assertEquals("tf1 series", CatalogSearch.normalize("TF1 SÉRIES"))
        assertEquals("canal sport", CatalogSearch.normalize("Canal+ Sport"))
        assertEquals("aeon flux strasse", CatalogSearch.normalize("ÆON Flux Straße"))
        assertEquals("uk bbc news", CatalogSearch.normalize("UK | BBC News"))
        assertEquals("doctor who specials", CatalogSearch.normalize("Doctor Who – Specials"))
        assertEquals("первый канал", CatalogSearch.normalize("Первый канал"))
        assertEquals("", CatalogSearch.normalize(" !! "))
        assertEquals("a\tb \nc", CatalogSearch.fold("A\tB!\nc"))
    }

    @Test fun indexLines() {
        assertTrue(isSeparatorName("##### UK NEWS #####"))
        assertTrue(isSeparatorName("SPORTS ====="))
        assertFalse(isSeparatorName("C# Weekly"))
        assertEquals("live\t7\t1\tESPN HD", indexLine(Kind.LIVE, Channel(id = "7", name = "ESPN HD"), 1))
        assertEquals("movie\ta\t0\tA B", indexLine(Kind.MOVIE, Movie(id = "a", name = "A\tB"), 0))
        assertEquals("", indexLine(Kind.MOVIE, Movie(id = "", name = "A"), 0))
        assertEquals("", indexLine(Kind.MOVIE, Movie(id = "a\t", name = "A"), 0))
        assertEquals("", indexLine(Kind.LIVE, Channel(id = "x", name = "#### X ####"), 0))
        assertEquals(IndexLine("series", "s|1", 3, "A: B"), parseIndexLine("series\ts|1\t3\tA: B"))
        assertNull(parseIndexLine("live\tx"))
    }

    @Test fun theIndexTheCacheWrites() {
        val cache = fixtureCache()
        val lines = cache.readText("fx", "search.txt").trim().split("\n")
        // The separator row is left out.
        assertEquals(19, lines.size)
        assertEquals("live\tl1\t0\tBBC One HD", lines[0])
        assertEquals("movie\tm5\t1\tToy Story", lines[14])
        val recent = cache.recent("fx")
        assertEquals(listOf("m5", "m6", "m2", "m3", "m1"), recent.movie.map { it.item.id })
        assertEquals(1, recent.movie[0].groupIndex)
        assertEquals(listOf("s2", "s1"), recent.series.map { it.item.id })
        assertEquals(3, cache.readText("fx2", "search.txt").trim().split("\n").size)
    }

    @Test fun aGroupAddedLaterIsFound() {
        // Lines appended for a group fetched on demand follow the same punctuation and accent rules.
        val cache = fixtureCache()
        assertTrue(cache.writeLazyItems("fx2", Kind.MOVIE, 1, listOf(Movie(id = "extra", name = "Léon: The Professional!"))))
        assertEquals(listOf("fx2|movie|extra"), search(cache, "leon professional", listOf(fx2), 10).map { it.ref })
    }

    @Test fun aTitleWrittenTwiceIsOneResult() {
        // A group fetched twice appends its lines twice; the copy neither shows nor takes a place.
        val cache = fixtureCache()
        val films = listOf(Movie(id = "z1", name = "Zebra Crossing"), Movie(id = "z2", name = "Zebra Crossing Two"))
        assertTrue(cache.writeLazyItems("fx2", Kind.MOVIE, 0, films))
        assertTrue(cache.writeLazyItems("fx2", Kind.MOVIE, 0, films))
        assertEquals(listOf("fx2|movie|z1", "fx2|movie|z2"), search(cache, "zebra", listOf(fx2), 2).map { it.ref })
    }

    @Test fun scores() {
        val q = CatalogSearch.query("BBC One")!!
        assertEquals(2, q.words.size)
        assertEquals("bbc", q.probe)
        assertEquals(100, CatalogSearch.score(" bbc one ", q))
        assertEquals(85, CatalogSearch.score(" bbc one hd ", q))
        assertEquals(65, CatalogSearch.score(" uk bbc one ", q))
        assertEquals(50, CatalogSearch.score(" one bbc ", q))
        assertEquals(75, CatalogSearch.score(" bbc ones ", q))
        assertEquals(40, CatalogSearch.score(" ones bbcx ", q))
        assertEquals(1, CatalogSearch.score(" cbbc one ", q))
        assertEquals(0, CatalogSearch.score(" bbc two ", q))
        assertNull(CatalogSearch.query(" - "))
        assertTrue(CatalogSearch.rankKey(85, 12, 0) < CatalogSearch.rankKey(65, 5, 0))
        assertTrue(CatalogSearch.rankKey(85, 9, 50) < CatalogSearch.rankKey(85, 12, 1))
        assertTrue(CatalogSearch.rankKey(85, 12, 3) < CatalogSearch.rankKey(85, 12, 40))
    }

    @Test fun matchingAndRanking() {
        val cache = fixtureCache()
        fun find(query: String, limit: Int = 10) = names(search(cache, query, sources, limit))
        assertEquals(listOf("BBC One", "BBC One HD", "BBC One London"), find("bbc one"))
        // A word prefix beats a substring.
        assertEquals(listOf("BBC One", "BBC Two", "BBC One HD", "BBC One London", "UK | BBC News"), find("bbc"))
        // A whole word comes before a longer word it starts.
        assertEquals(listOf("ESPN HD", "ESPN2"), find("espn"))
        // Nothing starts with it: names that contain it.
        assertEquals(listOf("The Matrix", "Matrix Reloaded"), find("atrix"))
        assertEquals(listOf("Amélie"), find("amelie"))
        assertEquals(listOf("TF1 Séries Films"), find("Séries"))
        assertEquals(listOf("Léon: The Professional"), find("leon professional"))
        assertEquals(listOf("Sky Sports Main Event"), find("event sky"))
        assertEquals(listOf("The Matrix", "Léon: The Professional", "The Office (US)"), find("the"))
        // Separator rows never match.
        assertEquals(listOf("UK | BBC News"), find("uk news"))
        assertEquals(listOf("Toy Story", "Toy Story 2"), find("toy", 2))
        assertEquals(listOf("Toy Story 4"), find("toy story 4", 5))
        assertEquals(0, find("zzz").size)
        assertEquals(0, find("  ").size)
        assertEquals(0, find("bbc", 0).size)
        // A source that never synced is skipped.
        assertEquals(0, search(cache, "bbc", listOf(Source(id = "nope", type = "m3u")), 10).size)
    }

    @Test fun results() {
        val cache = fixtureCache()
        var hits = search(cache, "matrix reloaded", sources, 10)
        assertEquals("fx|movie|m2", hits[0].ref)
        assertEquals(Kind.MOVIE, hits[0].kind)
        assertEquals("fx", hits[0].sourceId)
        assertEquals(0, hits[0].groupIndex)
        assertEquals("Action", hits[0].group)
        assertEquals("2003", (hits[0].item as Movie).year)
        // Ids are case-sensitive.
        hits = search(cache, "bbc two", sources, 10)
        assertEquals("fx2|live|X1", hits[0].ref)
        hits = search(cache, "breaking", sources, 10)
        assertEquals("fx|series|s1", hits[0].ref)
        assertEquals("http://img/s1.jpg", (hits[0].item as Series).poster)

        // Kinds come in the order live, movie, series.
        val kinds = search(cache, "s", sources, 50).map { Kind.catalog.indexOf(it.kind) }
        assertEquals(kinds.sorted(), kinds)

        assertEquals(1, search(cache, "espn", sources, 1).size)
    }

    @Test fun hiddenResultsAreSkippedBeforeTheLimit() {
        val cache = fixtureCache()
        val seen = ArrayList<String>()
        val hits = search(cache, "toy", sources, 2) { ref, group ->
            seen.add("$ref in $group")
            ref != "fx|movie|m5"
        }
        assertEquals(listOf("Toy Story 2", "Toy Story 4"), names(hits))
        assertEquals("fx|movie|m5 in Kids", seen[0])
    }

    @Test fun aResyncIsSearchedAtOnce() {
        val cache = fixtureCache()
        assertEquals(listOf("Toy Story", "Toy Story 2"), names(search(cache, "toy s", listOf(fx), 10)))
        writeCatalog(cache, "fx", fixture.obj()["fx"]!!, extraMovie = Movie(id = "m7", name = "Toy Soldiers", added = 900))
        assertEquals(listOf("Toy Story", "Toy Story 2", "Toy Soldiers"), names(search(cache, "toy s", listOf(fx), 10)))
        assertEquals("m7", cache.recent("fx").movie[0].item.id)
    }

    // ---- names with punctuation, typed without it ----------------------------------------------------

    /** A cache of one source "p" with one category of films of these names. */
    private fun films(names: List<String>): Pair<Cache, List<Source>> {
        val cache = Cache(Fixtures.tempDir("search-films"))
        val w = cache.beginSync("p")
        w.putGroups(Kind.MOVIE, listOf(Group("g", "Films", names.size, Kind.MOVIE)))
        w.putItems(Kind.MOVIE, 0, names.mapIndexed { i, name -> Movie(id = "$i", name = name) })
        assertTrue(w.commit(Counts(movie = names.size)))
        return cache to listOf(Source(id = "p", type = "m3u"))
    }

    @Test fun namesAreFoundTypedWithoutTheirPunctuation() {
        val (cache, source) = films(
            listOf(
                "Grey's Anatomy", "Schitt’s Creek", "Bob's Burgers", "Spider-Man: Far from Home", "WALL-E", "WALL·E: Été", "S.W.A.T.", "9-1-1: Lone Star",
                "X-Men", "Conan O'Brien", "AC/DC Live", "Face/Off", "M*A*S*H", "Don`t Look Up", "Ocean‘s Eleven", "Spider‑Man 2", "10,000 BC", "Star Wars", "Harbor Lights",
            ),
        )
        fun find(text: String) = names(search(cache, text, source, 30))
        for ((text, want) in listOf(
            "grey" to "Grey's Anatomy", "greys" to "Grey's Anatomy", "greys anatomy" to "Grey's Anatomy", "grey s anatomy" to "Grey's Anatomy", "greys ana" to "Grey's Anatomy",
            "anatomy greys" to "Grey's Anatomy", "schitts" to "Schitt’s Creek", "schitts creek" to "Schitt’s Creek", "bobs burgers" to "Bob's Burgers",
            "swat" to "S.W.A.T.", "s w a t" to "S.W.A.T.", "911" to "9-1-1: Lone Star", "911 lone" to "9-1-1: Lone Star", "xmen" to "X-Men", "x men" to "X-Men",
            "brien" to "Conan O'Brien", "obrien" to "Conan O'Brien", "conan obrien" to "Conan O'Brien", "acdc" to "AC/DC Live", "faceoff" to "Face/Off", "mash" to "M*A*S*H",
            "dont look up" to "Don`t Look Up", "oceans eleven" to "Ocean‘s Eleven", "10000 bc" to "10,000 BC", "starwars" to "Star Wars", "starwar" to "Star Wars",
        )) assertEquals("\"$text\"", listOf(want), find(text))
        assertEquals(listOf("WALL-E", "WALL·E: Été"), find("walle"))
        for (text in listOf("spiderman", "spider man", "spiderm")) assertEquals("\"$text\"", listOf("Spider‑Man 2", "Spider-Man: Far from Home"), find(text))
    }

    @Test fun joinedWordsRankBelowTheRestAndDoNotFloodShortTexts() {
        val (cache, source) = films(
            listOf(
                "Spider-Man", "Spider Man", "Spiderman and His Amazing Friends", "My Spiderman", "EN-The Ring", "EN-Tangled", "The Artist", "The A Team",
                "In A Violent Nature", "Entourage", "Theatre", "Inara", "Talent", "Wallet", "WALL-E",
            ),
        )
        fun find(text: String) = names(search(cache, text, source, 30))
        assertEquals(listOf("Spiderman and His Amazing Friends", "My Spiderman", "Spider-Man", "Spider Man"), find("spiderman"))
        assertEquals(listOf("Wallet", "WALL-E"), find("walle"))
        assertEquals(listOf("Entourage"), find("ent"))
        assertEquals(listOf("Inara"), find("ina"))
        // Four letters that are two whole words of the name come last; the start of the next word does not count.
        assertEquals(listOf("Theatre", "The A Team"), find("thea"))
        assertEquals(listOf("Theatre"), find("theat"))
        // What is only inside a word still shows when nothing starts with the text, after a joined word.
        assertEquals(listOf("The Artist"), find("thear"))
        // The middle of a joined word does not find it, and what it finds does not answer for the whole word.
        assertEquals(listOf("My Spiderman", "Spiderman and His Amazing Friends"), find("derma"))
        assertEquals(4, find("spiderman").size)
        val (few, one) = films(listOf("Outswat", "S.W.A.T."))
        assertEquals(listOf("S.W.A.T.", "Outswat"), names(search(few, "swat", one, 30)))
    }

    /** Names of short pieces and every kind of break between them, so that pieces run into each other often. */
    private fun brokenName(r: Random): String {
        val pieces = listOf("a", "s", "The", "at", "E", "Man", "Ma", "Star", "Wars", "War", "Tar", "É", "Straße", "9", "1", "Tea", "Team", "n", "Ant")
        val breaks = listOf("'", "-", ".", "/", "’", "·", " ", " ", " ", " ", ": ", " - ", ". ", "|", "", "–")
        val sb = StringBuilder(if (r.nextInt(6) == 0) "'" else "")
        repeat(1 + r.nextInt(6)) { sb.append(pieces[r.nextInt(pieces.size)]).append(breaks[r.nextInt(breaks.size)]) }
        return sb.toString()
    }

    /**
     * A text typed letter by letter, which asks only the lines kept from the text before, finds
     * what a search that reads the files finds; and what the search before found is still found,
     * in the same order and ahead of the joined words when it starts with the text.
     */
    @Test fun aLongerTextFindsWhatAFreshSearchFinds() {
        val r = Random(20261221)
        val names = List(3000) { brokenName(r) }.filter { it.any(Char::isLetterOrDigit) }
        val (cache, source) = films(names)
        val all = Int.MAX_VALUE
        val texts = ArrayList<String>()
        repeat(120) {
            val name = CatalogSearch.normalize(names[r.nextInt(names.size)])
            val typed = name.filter { it != ' ' || r.nextInt(3) == 0 }
            texts += typed.take(8)
        }
        texts += listOf("starwars", "theteam", "9119", "manat", "a s", "st ar", "tea m")
        var kept = 0
        for (text in texts) {
            for (n in 1..text.length) {
                val q = text.take(n)
                val reads = CatalogSearch.indexReads.get()
                val narrowed = search(cache, q, source, all)
                if (CatalogSearch.indexReads.get() == reads) {
                    kept++
                    // Another text in between, so that this one is read from the files; its lines are kept again.
                    search(cache, "zz", source, 1)
                    assertEquals("\"$q\"", search(cache, q, source, all).map { it.ref }, narrowed.map { it.ref })
                }
                if (n == text.length) {
                    val before = SearchBefore.search(q, source, all, cache) { _, _ -> true }
                    val query = CatalogSearch.query(q)
                    if (query != null && before.isNotEmpty() && CatalogSearch.score(" ${CatalogSearch.normalize(before[0].name)} ", query) >= 40) {
                        assertEquals("\"$q\": the new ones come last", before, narrowed.take(before.size))
                    } else {
                        assertTrue("\"$q\" lost a name", narrowed.containsAll(before))
                    }
                }
            }
        }
        assertTrue("only $kept texts were asked of kept lines", kept > 300)
    }

    // ---- the search before, and the next letter -----------------------------------------------------

    private val firstWords = listOf(
        "The", "The", "The", "Star", "Stark", "Start", "Stars", "Station", "Harbor", "Harbour", "Hard", "Hart", "Last", "Lost", "Léon",
        "Élan", "Über", "BBC", "Sky", "Night", "Knight", "Silent", "Silence", "Dragon", "Dragons", "Winter", "Return", "A",
    )
    private val moreWords = listOf(
        "the", "of", "Last", "Star", "Wars", "Warsaw", "Ward", "News", "Newsroom", "Sports", "Sport", "Harbor", "Straße", "Café", "One",
        "Two", "Story", "Storm", "Night", "Winter", "Wind", "King", "Kingdom", "Is", "II", "2", "24", "HD", "4K", "(2019)",
    )
    private val frontTags = listOf("", "", "", "", "UK | ", "US: ", "[FR] ", "4K - ")

    /** An invented name of words that share beginnings, so a text typed letter by letter keeps matching. */
    private fun inventedName(r: Random): String {
        val words = ArrayList<String>()
        words += firstWords[r.nextInt(firstWords.size)]
        repeat(r.nextInt(4)) { words += moreWords[r.nextInt(moreWords.size)] }
        return frontTags[r.nextInt(frontTags.size)] + words.joinToString(" ")
    }

    private fun inventedItem(kind: String, id: String, name: String, n: Int): CatalogItem = when (kind) {
        Kind.LIVE -> Channel(id = id, name = name)
        Kind.MOVIE -> Movie(id = id, name = name, year = (1980 + n % 45).toString(), added = n.toLong())
        else -> Series(id = id, name = name, added = n.toLong())
    }

    /**
     * Two sources of about 18,000 and 12,000 invented titles in groups of very different sizes.
     * Some titles sit in two groups of their kind, some ids hold spaces, bars and accents, the
     * largest group of films was written again without half its titles (the index still lists
     * them) and one group was written twice (the index lists its titles twice).
     */
    private fun generatedLibrary(): Pair<Cache, List<Source>> {
        val cache = Cache(Fixtures.tempDir("search-generated"))
        val r = Random(20261220)
        var n = 0
        for ((sid, sizes) in listOf("ga" to listOf(4000, 10000, 4000), "gb" to listOf(3000, 6000, 3000))) {
            val w = cache.beginSync(sid)
            var counts = Counts()
            for ((k, kind) in Kind.catalog.withIndex()) {
                val groups = ArrayList<MutableList<CatalogItem>>()
                var left = sizes[k]
                while (left > 0) {
                    val size = minOf(left, listOf(30, 150, 400, 1200, 2500)[r.nextInt(5)])
                    left -= size
                    groups += MutableList(size) {
                        n++
                        val id = when (n % 97) {
                            0 -> "id $n"
                            1 -> "x|$n"
                            2 -> "é$n"
                            else -> "$n"
                        }
                        inventedItem(kind, id, inventedName(r), n)
                    }
                }
                // A title of two categories is listed in both groups under one id, each copy with its group's id.
                for (g in 1 until groups.size) {
                    groups[g] += groups[g - 1].filterIndexed { i, _ -> i % 40 == 7 }.map { item ->
                        when (item) {
                            is Channel -> item.copy(groupId = "$kind-$g")
                            is Movie -> item.copy(groupId = "$kind-$g")
                            is Series -> item.copy(groupId = "$kind-$g")
                        }
                    }
                }
                w.putGroups(kind, groups.mapIndexed { g, items -> Group("$kind-$g", "$kind group $g", items.size, kind) })
                for ((g, items) in groups.withIndex()) w.putItems(kind, g, items)
                counts = counts.with(kind, sizes[k])
            }
            assertTrue(w.commit(counts))
        }
        val largest = cache.groups("ga", Kind.MOVIE)!!.maxByOrNull { it.count }!!.index
        val films = cache.items("ga", Kind.MOVIE, largest)!!
        assertTrue(cache.writeLazyItems("ga", Kind.MOVIE, largest, films.filterIndexed { i, _ -> i % 2 == 0 } + Movie(id = "late", name = "The Last Harbor Story")))
        val shows = cache.items("gb", Kind.SERIES, 1)!!
        assertTrue(cache.writeLazyItems("gb", Kind.SERIES, 1, shows))
        assertTrue(cache.writeLazyItems("gb", Kind.SERIES, 1, shows))
        return cache to listOf(Source(id = "none", type = "m3u"), Source(id = "ga", type = "xtream"), Source(id = "", type = "m3u"), Source(id = "gb", type = "m3u"))
    }

    /** Each text of a person typing `text`: a letter more each time, then a few letters taken back. */
    private fun typed(text: String): List<String> =
        (1..text.length).map { text.take(it) } + (1..minOf(3, text.length - 1)).map { text.dropLast(it) }

    /**
     * The search as it was (SearchBefore.kt) and the search as it is answer the same hits in the
     * same order, item for item: for texts typed letter by letter (where the next letter is asked
     * of the lines the last one kept), taken back, and unrelated to the one before; under each
     * limit and with groups and titles hidden; with the files read in one share, in three and in
     * many short ones; and again after a group was written between two letters.
     */
    @Test fun theSameHitsAsTheSearchBefore() {
        val (cache, sources) = generatedLibrary()
        val keeps = listOf<(String, String) -> Boolean>(
            { _, _ -> true },
            { _, group -> group.last() !in "147" },
            { ref, group -> ref.hashCode() % 3 != 0 && !group.endsWith("group 0") },
        )
        val limits = listOf(30, 5, 1, 200)
        val texts = ArrayList<String>()
        for (text in listOf("the last", "star wars", "harbor", "strasse", "léon", "bbc news", "sky sports 2", "knight", "tation", "arbor st", "zzzz", "uk the", "4k", "a is")) {
            texts += typed(text)
        }
        // Texts unrelated to the one before: pieces cut out of invented names.
        val r = Random(7)
        repeat(60) {
            val name = inventedName(r)
            val from = r.nextInt(name.length)
            texts += name.substring(from, minOf(name.length, from + 2 + r.nextInt(7)))
        }
        val threads = CatalogSearch.scanThreads
        val share = CatalogSearch.shareMin
        val reads = CatalogSearch.indexReads.get()
        var searches = 0
        var overflowed = false
        // The search before answers each text once per state of the catalog: it remembers nothing
        // between two searches that could change its answer, and it is the slow one.
        val before = HashMap<String, List<ItemHit>>()
        var written = false
        try {
            for ((round, shape) in listOf(threads to share, 1 to share, 7 to 4096).withIndex()) {
                CatalogSearch.scanThreads = shape.first
                CatalogSearch.shareMin = shape.second
                for ((i, text) in texts.withIndex()) {
                    val k = i % keeps.size
                    val limit = limits[(i / 2) % limits.size]
                    val want = before.getOrPut("$written|$i") { SearchBefore.search(text, sources, limit, cache, keeps[k]) }
                    assertEquals("\"$text\", limit $limit, round $round", want, search(cache, text, sources, limit, keeps[k]))
                    searches++
                    if (CatalogSearch.keptBytes() == 0L) overflowed = true
                    // A group arrives between two letters: the letter after it reads the files again.
                    if (text == "the la" && !written) {
                        written = true
                        assertTrue(cache.writeLazyItems("gb", Kind.MOVIE, 0, cache.items("gb", Kind.MOVIE, 0)!! + Movie(id = "new", name = "The Last Word")))
                    }
                }
            }
        } finally {
            CatalogSearch.scanThreads = threads
            CatalogSearch.shareMin = share
        }
        // The test means nothing unless both ways were taken: lines kept and asked again, and too many to keep.
        assertTrue("every search read the files", CatalogSearch.indexReads.get() - reads < searches * 2 / 3)
        assertTrue("no search matched more lines than are kept", overflowed)
    }

    @Test fun sharesCutAnywhereFindTheSameLines() {
        // Two index files of invented names read in two to forty-eight shares: the cuts fall on
        // line breaks, on first bytes and inside lines, and no line may be lost or change place.
        val cache = Cache(Fixtures.tempDir("search-shares"))
        val r = Random(11)
        val sources = listOf(Source(id = "sa", type = "m3u"), Source(id = "sb", type = "m3u"))
        for ((s, source) in sources.withIndex()) {
            val w = cache.beginSync(source.id)
            w.putGroups(Kind.MOVIE, listOf(Group("g", "Films", 1500, Kind.MOVIE)))
            w.putItems(Kind.MOVIE, 0, List(1500) { Movie(id = "$s-$it", name = inventedName(r)) })
            assertTrue(w.commit(Counts(movie = 1500)))
        }
        val threads = CatalogSearch.scanThreads
        val share = CatalogSearch.shareMin
        try {
            CatalogSearch.shareMin = 64
            for (text in listOf("s", "the")) {
                val want = SearchBefore.search(text, sources, 100_000, cache) { _, _ -> true }
                assertTrue(want.size > 300)
                for (shares in 1..48) {
                    CatalogSearch.scanThreads = shares
                    // Another text in between, so that each count of shares reads the files.
                    search(cache, "zz", sources, 1)
                    assertEquals("\"$text\" in $shares shares", want, search(cache, text, sources, 100_000))
                }
            }
        } finally {
            CatalogSearch.scanThreads = threads
            CatalogSearch.shareMin = share
        }
    }

    @Test fun aTitleItsGroupDroppedComesFromTheGroupThatHoldsIt() {
        val cache = Cache(Fixtures.tempDir("search-twins"))
        val source = listOf(Source(id = "tw", type = "xtream"))
        val w = cache.beginSync("tw")
        w.putGroups(Kind.MOVIE, listOf(Group("1", "First", 1, Kind.MOVIE), Group("2", "Second", 2, Kind.MOVIE)))
        w.putItems(Kind.MOVIE, 0, listOf(Movie(id = "a", name = "Twin Harbor", year = "2001")))
        w.putItems(Kind.MOVIE, 1, listOf(Movie(id = "a", name = "Twin Harbor", year = "2002"), Movie(id = "b", name = "Other Harbor")))
        assertTrue(w.commit(Counts(movie = 3)))
        // The first group is fetched again without the title; the index still lists it there.
        assertTrue(cache.writeLazyItems("tw", Kind.MOVIE, 0, listOf(Movie(id = "c", name = "Third Thing"))))
        for (engine in listOf(SearchBefore, CatalogSearch)) {
            val hits = engine.search("twin", source, 10, cache) { _, _ -> true }
            assertEquals(listOf("tw|movie|a"), hits.map { it.ref })
            assertEquals(1, hits[0].groupIndex)
            assertEquals("Second", hits[0].group)
            assertEquals("2002", (hits[0].item as Movie).year)
            // With the group that holds it hidden, the line of the group that dropped it shows nothing.
            assertEquals(0, engine.search("twin", source, 10, cache) { _, group -> group != "Second" }.size)
        }
    }

    @Test fun aTitleShownBeforeIsReadAgainOnceItsCatalogChanged() {
        val cache = Cache(Fixtures.tempDir("search-shown"))
        val source = listOf(Source(id = "sh", type = "xtream"))
        val w = cache.beginSync("sh")
        w.putGroups(Kind.MOVIE, listOf(Group("1", "Films", 2, Kind.MOVIE)))
        w.putItems(Kind.MOVIE, 0, listOf(Movie(id = "a", name = "Amber Road", year = "2001"), Movie(id = "b", name = "Amber Sky")))
        assertTrue(w.commit(Counts(movie = 2)))
        assertEquals(listOf("Amber Sky" to "", "Amber Road" to "2001"), search(cache, "amber", source, 10).map { it.name to (it.item as Movie).year })
        // The group is fetched again: one title with another year, the other gone.
        assertTrue(cache.writeLazyItems("sh", Kind.MOVIE, 0, listOf(Movie(id = "a", name = "Amber Road", year = "2002"))))
        val hits = search(cache, "amber", source, 10)
        assertEquals(listOf("sh|movie|a"), hits.map { it.ref })
        assertEquals("2002", (hits[0].item as Movie).year)
    }

    @Test fun aLetterMoreReadsNoFile() {
        val cache = fixtureCache()
        fun reads(block: () -> Unit): Int {
            val before = CatalogSearch.indexReads.get()
            block()
            return CatalogSearch.indexReads.get() - before
        }
        assertEquals(1, reads { assertEquals(listOf("Toy Story", "Toy Story 2", "Toy Story 4"), names(search(cache, "to", sources, 10))) })
        assertEquals(0, reads { assertEquals(listOf("Toy Story", "Toy Story 2", "Toy Story 4"), names(search(cache, "toy", sources, 10))) })
        assertEquals(0, reads { assertEquals(listOf("Toy Story 4"), names(search(cache, "toy story 4", sources, 10))) })
        // A word more in front, with the words in another order.
        assertEquals(0, reads { assertEquals(listOf("Toy Story 4"), names(search(cache, "4 toy story", sources, 10))) })
        // A letter less matches lines that were not kept.
        assertEquals(1, reads { assertEquals(listOf("Toy Story", "Toy Story 2", "Toy Story 4"), names(search(cache, "toy stor", sources, 10))) })
        // Other sources, or the same in another order: the kept lines name sources by their place.
        assertEquals(1, reads { assertEquals(listOf("Toy Story", "Toy Story 4", "Toy Story 2"), names(search(cache, "toy story", listOf(fx2, fx), 10))) })
        // A write to any source that was read: the files are read again.
        assertEquals(0, reads { search(cache, "toy story 2", listOf(fx2, fx), 10) })
        assertTrue(cache.writeLazyItems("fx2", Kind.MOVIE, 0, listOf(Movie(id = "t9", name = "Toy Story 2 Again"))))
        assertEquals(1, reads { assertEquals(listOf("Toy Story 2", "Toy Story 2 Again"), names(search(cache, "toy story 2", listOf(fx2, fx), 10))) })
    }

    @Test fun onlyAsManyLinesAsAreMissingAreLookedAt() {
        // Hidden titles are refused before any item is read, and the look stops at the limit.
        val cache = fixtureCache()
        val asked = ArrayList<String>()
        val hits = search(cache, "toy", sources, 2) { ref, _ ->
            asked.add(ref)
            ref != "fx|movie|m5"
        }
        assertEquals(listOf("Toy Story 2", "Toy Story 4"), names(hits))
        assertEquals(3, asked.size)
        assertEquals("fx|movie|m5", asked[0])
    }

    @Test fun aSearchThatWasReplacedStops() {
        val cache = fixtureCache()
        Thread.currentThread().interrupt()
        try {
            search(cache, "bbc", sources, 10)
            org.junit.Assert.fail("the search went on")
        } catch (e: InterruptedException) {
            // Stopped, as Catalog.search expects of a cancelled caller.
        } finally {
            Thread.interrupted()
        }
        assertEquals(listOf("BBC One", "BBC Two", "BBC One HD", "BBC One London", "UK | BBC News"), names(search(cache, "bbc", sources, 10)))
    }

    @Test fun searchesDroppedAtAnyMomentLeaveTheNextOnesRight() {
        // A thread that searches without end is interrupted every third of a millisecond: while
        // its shares are read, while it waits for them, between two searches. What the dropped
        // searches left behind (kept lines, shown items) must not change a later answer.
        val (cache, sources) = generatedLibrary()
        val texts = listOf("t", "th", "the", "the l", "the la", "s", "st", "sta", "star")
        val dropped = AtomicInteger()
        val finished = AtomicInteger()
        val worker = Thread {
            repeat(400) { i ->
                try {
                    search(cache, texts[i % texts.size], sources, 30)
                    finished.incrementAndGet()
                } catch (e: InterruptedException) {
                    dropped.incrementAndGet()
                }
                Thread.interrupted()
            }
        }
        worker.start()
        while (worker.isAlive) {
            worker.interrupt()
            Thread.sleep(0, 300_000)
        }
        worker.join()
        assertTrue("no search was dropped", dropped.get() > 0)
        for (text in listOf("the la", "the las", "star", "star w", "s")) {
            assertEquals("\"$text\" after ${dropped.get()} dropped searches", SearchBefore.search(text, sources, 30, cache) { _, _ -> true }, search(cache, text, sources, 30))
        }
    }

    @Test fun aLineLongerThanTheReadBufferIsRead() {
        val cache = Cache(Fixtures.tempDir("search-long"))
        val long = "x".repeat(70_000)
        val w = cache.beginSync("big")
        w.putGroups(Kind.MOVIE, listOf(Group("g", "Films", 3, Kind.MOVIE)))
        w.putItems(Kind.MOVIE, 0, listOf(Movie(id = "a", name = "First film"), Movie(id = "b", name = "$long needle"), Movie(id = "c", name = "Last needle")))
        assertTrue(w.commit(Counts(movie = 3)))
        val hits = search(cache, "needle", listOf(Source(id = "big", type = "m3u")), 10)
        assertEquals(listOf("big|movie|c", "big|movie|b"), hits.map { it.ref })
    }

    /** 300,000 lines must answer in well under a second: the times are printed. */
    @Test fun threeHundredThousandLines() {
        val cache = Cache(Fixtures.tempDir("search-big"))
        val first = listOf("Night", "Blue", "Lost", "Silent", "Golden", "Broken", "Wild", "Last", "Hidden", "Electric", "Crimson", "Distant", "Élan", "Über")
        val second = listOf("Market", "River", "Signal", "Garden", "Harbour", "Empire", "Summer", "Station", "Mirror", "Engine", "Café", "Straße")
        val tags = listOf("", "HD", "FHD", "4K", "UK | ", "US: ", "[FR] ", "(2019)", "Part II", "Live")
        val perGroup = 1000
        val w = cache.beginSync("big")
        var n = 0
        var counts = Counts()
        for ((kind, total) in listOf(Kind.LIVE to 100_000, Kind.MOVIE to 150_000, Kind.SERIES to 50_000)) {
            val groupCount = total / perGroup
            w.putGroups(kind, (0 until groupCount).map { Group("$kind-$it", "$kind group $it", perGroup, kind) })
            for (g in 0 until groupCount) {
                val items = (0 until perGroup).map {
                    n++
                    val tag = tags[n % tags.size]
                    val base = first[(n / 7) % first.size] + " " + second[(n / 3) % second.size] + " " + n
                    val name = if (tag.endsWith(" ")) tag + base else "$base $tag".trim()
                    when (kind) {
                        Kind.LIVE -> Channel(id = "c$n", name = name)
                        Kind.MOVIE -> Movie(id = "m$n", name = name, added = n.toLong())
                        else -> Series(id = "s$n", name = name, added = n.toLong())
                    }
                }
                w.putItems(kind, g, items)
            }
            counts = counts.with(kind, total)
        }
        assertTrue(w.commit(counts))
        var lines = 0
        cache.forEachIndexLine("big") {
            lines++
            true
        }
        assertEquals(300_000, lines)

        val source = listOf(Source(id = "big", type = "xtream"))
        // Few matches, many matches (every line holds one of the words), an accent, nothing.
        for (query in listOf("silent harbour 12", "night", "elan strasse", "s", "zzzz")) {
            val times = ArrayList<Long>()
            var found = 0
            repeat(4) {
                val t0 = System.nanoTime()
                found = search(cache, query, source, 30).size
                times.add((System.nanoTime() - t0) / 1_000_000)
                assertTrue("lines kept for the next letter: ${CatalogSearch.keptBytes()} bytes", CatalogSearch.keptBytes() <= 1 shl 20)
            }
            println("search \"$query\" over 300,000 lines: $found results, first run ${times[0]} ms, then ${times.drop(1)} ms")
            assertTrue("\"$query\" took ${times.min()} ms", times.min() < 1000)
            if (query != "zzzz") assertTrue("\"$query\" found nothing", found > 0)
        }
    }
}
