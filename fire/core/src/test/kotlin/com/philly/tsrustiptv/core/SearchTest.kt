package com.philly.tsrustiptv.core

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.decodeFromJsonElement
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * A port of roku/tests/search.test.brs: normalisation, the index file, matching tiers, ranking,
 * the substring fallback and per-kind limits, against tests/fixtures/search-catalog.json; plus
 * the speed of a search over 300,000 lines.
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

    @Test fun openGroupsAreBounded() {
        // By items as well as by groups; the newest group always stays.
        fun group(size: Int) = CatalogSearch.OpenGroup("", 0, emptyMap(), size)
        val groups = mutableListOf(group(15000), group(4000), group(3000), group(10))
        CatalogSearch.trimGroups(groups, 24, 20000)
        assertEquals(2, groups.size)
        val one = mutableListOf(group(50000))
        CatalogSearch.trimGroups(one, 24, 20000)
        assertEquals(1, one.size)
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
            }
            println("search \"$query\" over 300,000 lines: $found results, first run ${times[0]} ms, then ${times.drop(1)} ms")
            assertTrue("\"$query\" took ${times.min()} ms", times.min() < 1000)
            if (query != "zzzz") assertTrue("\"$query\" found nothing", found > 0)
        }
    }
}
