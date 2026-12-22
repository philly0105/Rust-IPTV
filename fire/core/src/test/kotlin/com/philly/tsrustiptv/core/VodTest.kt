package com.philly.tsrustiptv.core

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Port of roku/tests/vod-logic.test.brs and vod-task.test.brs. Wording (category names, "Season
 * 2", "Episode 3") lives in the app's strings and is not tested here; paging has no counterpart,
 * since the grid is lazy over the whole view.
 */
class VodTest {
    private fun names(items: List<CatalogItem>) = items.joinToString(",") { it.name }

    private fun viewNames(v: VodView) = v.items.joinToString(",") { it.item.name }

    private fun demoMovies(): List<VodTitle> = DemoProvider.movies().flatMap { it.second }.map { VodTitle(it) }

    private fun demoOrder(): List<SeasonEpisode> {
        val info = DemoProvider.seriesInfo(demoSource(), "d-s-1", TestApp().env).getOrNull()!!
        return Vod.episodeOrder(Vod.sortedSeasons(info.seasons))
    }

    private fun entry(r: String, p: Int, d: Int, s: String? = null) = Entry(r = r, p = p, d = d, s = s)

    // ---- vod-logic ---------------------------------------------------------------------------------

    @Test fun text() {
        assertEquals("1,234,567", Vod.thousands(1234567))
        assertEquals("999", Vod.thousands(999))
        assertEquals("-1,000", Vod.thousands(-1000))
        assertEquals("7.5", Vod.ratingText("7.45"))
        assertEquals("8.0", Vod.ratingText("8"))
        assertEquals("", Vod.ratingText(""))
        assertEquals("", Vod.ratingText("0"))
        assertEquals("10.0", Vod.ratingText("11"))
        assertEquals("2010 · 1h 32m · 7.4/10", Vod.metaLine("2010", "7.4", 5520))
        assertEquals("2010", Vod.metaLine("2010-05-01", "", 0))
        assertEquals("", Vod.metaLine("", "", 0))
    }

    @Test fun categories() {
        val groups = listOf(Group("a", "Movies | Action", 12, index = 0), Group("b", "EN | Drama", 3, index = 1))
        var cats = Vod.categories(Kind.MOVIE, groups, VodCounts(all = 15, continueWatching = 2))
        assertEquals(6, cats.size)
        assertEquals("all", cats[0].id)
        assertEquals(15, cats[0].count)
        assertEquals(2, cats[1].count)
        assertEquals("my list unknown", -1, cats[2].count)
        assertEquals("recent", cats[3].id)
        assertEquals("g0", cats[4].id)
        assertEquals("section prefix dropped", "Action", cats[4].name)
        assertEquals("group name kept", "Movies | Action", cats[4].groupName)
        assertEquals("country tag kept", "EN | Drama", cats[5].name)
        assertEquals(1, cats[5].groupIndex)
        assertEquals(5, Vod.categoryIndex(cats, "g1"))
        assertEquals(-1, Vod.categoryIndex(cats, "g9"))
        assertEquals(15, Vod.totalCount(groups))

        val w = TestApp().cache.beginSync("quality")
        val tagged = w.putGroups(Kind.MOVIE, listOf(Group("x", "TOP MOVIES ⁴ᴷ", 49), Group("y", "TOP MOVIES", 1)))
        cats = Vod.categories(Kind.MOVIE, tagged)
        assertEquals("readable 4K tag", "4K TOP MOVIES", cats[4].name)
        assertEquals("parental group key stays stable", "TOP MOVIES", cats[4].groupName)
        assertEquals("regular category stays distinct", "TOP MOVIES", cats[5].name)
        w.abort()

        assertTrue(Vod.isSpecialCategory("mylist"))
        assertFalse(Vod.isSpecialCategory("g0"))
        assertEquals("Comedy", Vod.sectionlessName("TV Series: Comedy", Kind.SERIES))
        assertEquals("Series |", Vod.sectionlessName("Series |", Kind.SERIES))
        assertEquals("Movies | Comedy", Vod.sectionlessName("Movies | Comedy", Kind.SERIES))
        assertEquals("Moviestar Classics", Vod.sectionlessName("Moviestar Classics", Kind.MOVIE))
        assertEquals("Kids", Vod.sectionlessName("VOD - Kids", Kind.MOVIE))
        assertEquals("year", Vod.sortKey("year"))
        assertEquals("rating", Vod.sortKey("rating"))
        assertEquals("added", Vod.sortKey("bogus"))
        assertEquals("added", Vod.sortKey(null))
    }

    @Test fun onDemandGroupsHaveNoAllOrRecent() {
        val groups = listOf(Group("a", "Action", -1, index = 0, lazy = true), Group("b", "Drama", 40, index = 1, lazy = true))
        assertTrue(Vod.isLazy(groups))
        val cats = Vod.categories(Kind.MOVIE, groups, VodCounts(continueWatching = 0, myList = 0))
        assertEquals(listOf("continue", "mylist", "g0", "g1"), cats.map { it.id })
        assertTrue(cats[2].lazy)
        assertEquals("not opened yet", -1, cats[2].count)
        assertEquals("unknown counts don't add up", 40, Vod.totalCount(groups))
    }

    @Test fun aCategoryTheCacheHoldsOpensAfterAShortRest() {
        val lazy = listOf(Group("a", "Fetched", 12, index = 0, lazy = true), Group("b", "Not yet", -1, index = 1, lazy = true))
        val cats = Vod.categories(Kind.MOVIE, lazy, VodCounts(continueWatching = 2, myList = 0))
        fun rest(id: String, fetched: Set<Int> = emptySet(), wholeHeld: Boolean = false) =
            Vod.categoryRest(cats.first { it.id == id }, fetched, wholeHeld)
        assertEquals("saved lists are read by id", Vod.REST_CACHED_MS, rest("continue"))
        assertEquals(Vod.REST_CACHED_MS, rest("mylist"))
        assertEquals("a fetched category is a file", Vod.REST_CACHED_MS, rest("g0"))
        assertEquals("one nobody fetched is a request to the provider", Vod.REST_SLOW_MS, rest("g1"))
        assertEquals("fetched since the groups were read", Vod.REST_CACHED_MS, rest("g1", fetched = setOf(1)))

        val whole = Vod.categories(Kind.MOVIE, listOf(Group("a", "Films", 0, index = 0), Group("b", "More", 40, index = 1)))
        assertEquals("a playlist's category is a file whatever its count", Vod.REST_CACHED_MS, Vod.categoryRest(whole.first { it.id == "g0" }, emptySet(), false))
        for (id in listOf("all", "recent")) {
            assertEquals("every group file is read", Vod.REST_SLOW_MS, Vod.categoryRest(whole.first { it.id == id }, emptySet(), false))
            assertEquals("the catalog is held", Vod.REST_CACHED_MS, Vod.categoryRest(whole.first { it.id == id }, emptySet(), true))
        }
    }

    @Test fun sort() {
        val items = listOf(
            Movie(id = "1", name = "beta", year = "2001", added = 100, rating = "6.1"),
            Movie(id = "2", name = "Alpha", year = "", added = 300),
            Movie(id = "3", name = "gamma", year = "2010", added = 200, rating = "8"),
            Movie(id = "4", name = "Delta", year = "2001", added = 300, rating = "6.1"),
        )
        assertEquals("a-z case-insensitive", "Alpha,beta,Delta,gamma", names(Vod.sortItems(items, "name")))
        assertEquals("added newest first, ties a-z", "Alpha,Delta,gamma,beta", names(Vod.sortItems(items, "added")))
        assertEquals("year newest first, no year last", "gamma,beta,Delta,Alpha", names(Vod.sortItems(items, "year")))
        assertEquals("rating highest first, unrated last", "gamma,beta,Delta,Alpha", names(Vod.sortItems(items, "rating")))
        assertEquals("input untouched", "beta", items[0].name)
        assertEquals(13, Vod.pageJump(3, 1, 5, 2, 40))
        assertEquals(39, Vod.pageJump(35, 1, 5, 2, 40))
        assertEquals(0, Vod.pageJump(3, -1, 5, 2, 40))
        assertEquals(0, Vod.pageJump(0, 1, 5, 2, 0))
    }

    @Test fun gridPlaceFollowsTheTitle() {
        fun grid(vararg ids: String) = ids.map { VodTitle(Movie(id = it, name = it)) }
        val old = grid("a", "b", "c", "d")
        assertEquals("nothing changed", 2, Vod.gridPlace(old, grid("a", "b", "c", "d"), 2))
        assertEquals("newer titles came in above", 4, Vod.gridPlace(old, grid("x", "y", "a", "b", "c", "d"), 2))
        assertEquals("the title just watched went first", 0, Vod.gridPlace(old, grid("c", "a", "b", "d"), 2))
        assertEquals("the title is gone: the same place", 2, Vod.gridPlace(old, grid("a", "b", "d"), 2))
        assertEquals("the last one is gone", 2, Vod.gridPlace(old, grid("a", "b", "c"), 3))
        assertEquals("a view that starts anew", 0, Vod.gridPlace(emptyList(), old, 0))
        assertEquals(0, Vod.gridPlace(old, emptyList(), 2))
    }

    @Test fun gridSlotsGiveTheNextViewTheCellsOfTheLast() {
        fun grid(vararg ids: String) = ids.map { VodTitle(Movie(id = it, name = it)) }
        fun keys(titles: List<VodTitle>, slots: Map<String, Int>) = titles.map { slots[it.item.id] ?: it.item.id }
        val first = grid("a", "b", "c", "d")
        val next = grid("x", "a", "y", "b", "c")
        assertEquals(listOf(0, 1, 2, "d"), keys(first, Vod.gridSlots(first, 3)))
        val slots = Vod.gridSlots(next, 3)
        assertEquals("the same first keys, and none twice for a title both views hold", listOf(0, 1, 2, "b", "c"), keys(next, slots))
        assertEquals("a reload: each title keeps its key", listOf("n", 0, 1, 2, "b", "c"), keys(grid("n", "x", "a", "y", "b", "c"), slots))
        assertEquals("fewer titles than cells", listOf(0), keys(grid("a"), Vod.gridSlots(grid("a"), 3)))
        assertEquals(emptyMap<String, Int>(), Vod.gridSlots(emptyList(), 3))
    }

    @Test fun years() {
        assertEquals(2010, Vod.yearOf("2010"))
        assertEquals(1999, Vod.yearOf("1999-12-31"))
        assertEquals(0, Vod.yearOf("n/a"))
        assertEquals(0, Vod.yearOf("1700"))
        assertEquals(0, Vod.yearOf(""))
        assertEquals(1990, Vod.decadeOf(1999))
        assertEquals(0, Vod.decadeOf(0))
        val d = Vod.decades(listOf("2012", "1995", "2019", "").mapIndexed { i, y -> Movie(id = "$i", year = y) })
        assertEquals(listOf(DecadeCount(2010, 2), DecadeCount(1990, 1)), d)
    }

    @Test fun view() {
        val items = demoMovies()
        val base = VodViewOptions(sourceId = "demo", kind = Kind.MOVIE, category = "all")

        var v = Vod.buildView(items, base)
        assertEquals(7, v.items.size)
        assertEquals("all newest first", "For Bigger Fun", v.items[0].item.name)
        assertEquals(listOf(DecadeCount(2010, 5), DecadeCount(2000, 2)), v.decades)

        v = Vod.buildView(items, base.copy(sort = "name"))
        assertEquals("Big Buck Bunny", v.items[0].item.name)
        assertEquals("Tears of Steel", v.items[6].item.name)

        v = Vod.buildView(items, base.copy(decade = 2000))
        assertEquals("Elephants Dream,Big Buck Bunny", viewNames(v))
        v = Vod.buildView(items, base.copy(decade = 2000, sort = "year"))
        assertEquals("Big Buck Bunny,Elephants Dream", viewNames(v))
        assertEquals("decades before the decade filter", 2, v.decades.size)

        val watched = setOf("demo|movie|d-m-1", "demo|movie|d-m-7")
        v = Vod.buildView(items, base.copy(hideWatched = true, watched = watched))
        assertEquals(5, v.items.size)
        assertFalse(viewNames(v).contains("Big Buck Bunny"))

        val order = listOf("demo|movie|d-m-3", "other|movie|d-m-1", "demo|movie|gone", "demo|movie|d-m-2", "demo|movie|d-m-3")
        v = Vod.buildView(items, base.copy(category = "mylist", order = order))
        assertEquals("my list keeps its order, skips other sources, gone and repeated", "Sintel,Elephants Dream", viewNames(v))
        v = Vod.buildView(items, base.copy(category = "mylist", order = order, sort = "name"))
        assertEquals("Elephants Dream,Sintel", viewNames(v))
        v = Vod.buildView(items, base.copy(category = "continue"))
        assertEquals(0, v.items.size)

        val noDate = listOf(Movie(id = "x", name = "Old", added = 0), Movie(id = "y", name = "New", added = 5)).map { VodTitle(it) }
        assertEquals("recent skips undated", "New", viewNames(Vod.buildView(noDate, base.copy(category = "recent"))))
        val many = (1..130).map { VodTitle(Movie(id = "$it", name = "T$it", added = it.toLong())) }
        v = Vod.buildView(many, base.copy(category = "recent"))
        assertEquals("recent capped", 100, v.items.size)
        assertEquals("T130", v.items[0].item.name)

        assertEquals("group view uses its items", 7, Vod.buildView(items, base.copy(category = "g0")).items.size)
    }

    @Test fun marks() {
        val watched = setOf("s|movie|1", "s|episode|e9")
        assertTrue(Vod.isResumable(entry("x", 60, 600)))
        assertFalse("too early", Vod.isResumable(entry("x", 5, 600)))
        assertFalse("near end", Vod.isResumable(entry("x", 580, 600)))
        assertTrue("no duration", Vod.isResumable(entry("x", 60, 0)))
        assertFalse(Vod.isResumable(null))

        val positions = listOf(
            entry("s|episode|e2", 100, 1000, "s|series|A"),
            entry("s|movie|2", 300, 600),
            entry("s|episode|e1", 500, 1000, "s|series|A"),
            entry("s|movie|1", 120, 600),
            entry("s|episode|e9", 200, 1000, "s|series|B"),
            entry("t|movie|5", 120, 600),
            entry("s|movie|3", 2, 600),
        )
        assertEquals(listOf("s|movie|2"), Vod.continueRefs(positions, watched, Kind.MOVIE, "s"))
        assertEquals(listOf("s|series|A"), Vod.continueRefs(positions, watched, Kind.SERIES, "s"))
        var p = Vod.progressMap(positions, watched, Kind.MOVIE, "s")
        assertEquals(0.5, p["s|movie|2"]!!, 0.0001)
        assertFalse("watched movie has no bar", "s|movie|1" in p)
        p = Vod.progressMap(positions, watched, Kind.SERIES, "s")
        assertEquals("the series' newest episode", 0.1, p["s|series|A"]!!, 0.0001)
        assertFalse("series with a watched newest episode", "s|series|B" in p)
        assertEquals(300, Vod.resumeOf(positions, watched, "s|movie|2"))
        assertEquals("watched", 0, Vod.resumeOf(positions, watched, "s|movie|1"))
        assertEquals("too early", 0, Vod.resumeOf(positions, watched, "s|movie|3"))
        assertEquals(0, Vod.resumeOf(positions, watched, "s|movie|9"))
        assertEquals(300, Vod.positionEntry(positions, "s|movie|2")!!.p)

        val mylist = listOf(Entry("s|movie|1"), Entry("s|series|A"), Entry("s|movie|2"), Entry("t|movie|1"))
        assertEquals("newest first", listOf("s|movie|2", "s|movie|1"), Vod.myListRefs(mylist, Kind.MOVIE, "s"))
        assertEquals(listOf("s|series|A"), Vod.myListRefs(mylist, Kind.SERIES, "s"))
    }

    @Test fun marksFromTheStore() {
        val app = TestApp()
        app.store.setPosition("demo|movie|d-m-2", "Elephants Dream", 150, 600)
        app.store.setPosition("demo|episode|d-e-2", "Chromecast Shorts S1 E2", 7, 15, s = "demo|series|d-s-1", e = "S1 E2")
        app.store.setWatched("demo|movie|d-m-3", true)
        app.store.toggleMyList("demo|movie|d-m-1", "Big Buck Bunny")
        app.store.toggleMyList("demo|series|d-s-2", "Open Movie Classics")
        val movies = Vod.marks(app.store, Kind.MOVIE, "demo")
        assertTrue("demo|movie|d-m-3" in movies.watched)
        assertEquals(listOf("demo|movie|d-m-2"), movies.continueRefs)
        assertEquals(0.25, movies.progress["demo|movie|d-m-2"]!!, 0.0001)
        assertEquals(listOf("demo|movie|d-m-1"), movies.myListRefs)
        val series = Vod.marks(app.store, Kind.SERIES, "demo")
        assertEquals(listOf("demo|series|d-s-1"), series.continueRefs)
        assertEquals(listOf("demo|series|d-s-2"), series.myListRefs)
        assertEquals("newest first", "demo|episode|d-e-2", series.positions[0].r)
    }

    @Test fun episodes() {
        val seasons = listOf(
            Season(0, "Specials", listOf(Episode("sp1", 1))),
            Season(2, "", listOf(Episode("b2", 2), Episode("b1", 1))),
            Season(1, "", listOf(Episode("a10", 10), Episode("a2", 2), Episode("a1", 1))),
        )
        val sorted = Vod.sortedSeasons(seasons)
        assertEquals("seasons ascending, specials last", listOf(1, 2, 0), sorted.map { it.num })
        val order = Vod.episodeOrder(sorted)
        assertEquals("a1,a2,a10,b1,b2,sp1", order.joinToString(",") { it.episode.id })
        assertEquals(2, order[3].season)
        assertEquals("input untouched", "b2", seasons[1].episodes[0].id)
        assertEquals(1, Vod.nextEpisode(order, 0))
        assertEquals("across seasons", 3, Vod.nextEpisode(order, 2))
        assertEquals("never into specials", -1, Vod.nextEpisode(order, 4))
        assertEquals("past the end", -1, Vod.nextEpisode(order, 5))
        assertEquals(-1, Vod.nextEpisode(order, -1))
        var walk = Vod.playList(order, 3)
        assertEquals(5, walk.list.size)
        assertEquals(3, walk.index)
        walk = Vod.playList(order, 5)
        assertEquals(1, walk.list.size)
        assertEquals(0, walk.index)
        assertEquals(0, Vod.playList(order, 9).list.size)
        walk = Vod.seasonRun(order, 4)
        assertEquals("b1,b2", walk.list.joinToString(",") { it.episode.id })
        assertEquals(1, walk.index)
        assertEquals(0, Vod.seasonRun(order, -1).list.size)
        assertEquals(0, Vod.sortedSeasons(null).size)
        val demo = demoOrder()
        assertEquals(5, demo.size)
        assertEquals(2, demo[3].season)
        assertFalse(Vod.allWatched(emptyList(), emptySet(), "s"))
        assertTrue(Vod.allWatched(listOf(Episode("1"), Episode("2")), setOf("s|episode|1", "s|episode|2"), "s"))
        assertFalse(Vod.allWatched(listOf(Episode("1"), Episode("2")), setOf("s|episode|1"), "s"))
    }

    @Test fun resumeTarget() {
        val order = demoOrder() // d-e-1..3 season 1, d-e-4..5 season 2
        assertNull(Vod.resumeTarget(emptyList(), emptyList(), emptySet(), "demo"))
        var r = Vod.resumeTarget(order, emptyList(), emptySet(), "demo")!!
        assertEquals("fresh starts at the first", 0, r.index)
        assertFalse(r.resume)

        r = Vod.resumeTarget(order, listOf(entry("demo|episode|d-e-2", 7, 15, "demo|series|d-s-1")), emptySet(), "demo")!!
        assertEquals("resume newest unfinished", 1, r.index)
        assertTrue(r.resume)
        assertEquals(7, r.position)

        r = Vod.resumeTarget(
            order, listOf(entry("demo|episode|d-e-2", 14, 15), entry("demo|episode|d-e-1", 6, 15)),
            setOf("demo|episode|d-e-1", "demo|episode|d-e-2"), "demo",
        )!!
        assertEquals("after the newest finished", 2, r.index)
        assertFalse(r.resume)

        r = Vod.resumeTarget(order, listOf(entry("demo|episode|d-e-3", 15, 15)), setOf("demo|episode|d-e-3"), "demo")!!
        assertEquals("finished season moves to the next season", 3, r.index)

        r = Vod.resumeTarget(order, listOf(entry("demo|episode|d-e-4", 2, 15)), emptySet(), "demo")!!
        assertEquals("barely started replays it", 3, r.index)

        r = Vod.resumeTarget(order, listOf(entry("demo|episode|d-e-5", 15, 15)), setOf("demo|episode|d-e-1", "demo|episode|d-e-5"), "demo")!!
        assertEquals("last finished falls back to the first unwatched", 1, r.index)

        val all = order.map { Vod.episodeRef("demo", it.episode) }.toSet()
        assertEquals("all watched starts over", 0, Vod.resumeTarget(order, emptyList(), all, "demo")!!.index)

        r = Vod.resumeTarget(order, listOf(entry("other|episode|x", 100, 1000)), emptySet(), "demo")!!
        assertEquals("other series ignored", 0, r.index)
    }

    @Test fun seriesWatched() {
        val all = listOf("s|episode|1", "s|episode|2", "s|episode|3")
        val watched = setOf("s|episode|1")
        var w = Vod.seriesWatchedWrite(all, watched, false, null, true)
        assertEquals(listOf("s|episode|2", "s|episode|3"), w.refs)
        assertTrue("whole series sets the series mark", w.series)
        w = Vod.seriesWatchedWrite(all, watched, true, null, false)
        assertEquals(listOf("s|episode|1"), w.refs)
        assertTrue("whole series clears the series mark", w.series && !w.watched)
        assertFalse("some left unwatched", Vod.seriesWatchedWrite(all, watched, false, listOf("s|episode|2"), true).series)
        assertTrue("none left", Vod.seriesWatchedWrite(all, watched, false, listOf("s|episode|2", "s|episode|3"), true).series)
        assertTrue("unmarking clears a set series mark", Vod.seriesWatchedWrite(all, watched, true, listOf("s|episode|1"), false).series)
        assertFalse(Vod.seriesWatchedWrite(all, watched, false, listOf("s|episode|1"), false).series)
        assertFalse("no episodes, no series mark", Vod.seriesWatchedWrite(emptyList(), emptySet(), false, emptyList(), true).series)
    }

    @Test fun titles() {
        assertEquals("Last Call", Vod.cleanEpisodeTitle("Captain Kindling - S01E02 - Last Call", "Captain Kindling", 1, 2))
        assertEquals("Last Call", Vod.cleanEpisodeTitle("Last Call S01E02", "Other", 1, 2))
        assertEquals("Last Call", Vod.cleanEpisodeTitle("1x02 Last Call", "", 1, 2))
        assertEquals("another episode's code stays", "S01E03 - Pilot", Vod.cleanEpisodeTitle("S01E03 - Pilot", "", 1, 2))
        assertEquals("", Vod.cleanEpisodeTitle("Captain Kindling S01E02", "Captain Kindling", 1, 2))
        assertEquals("", Vod.cleanEpisodeTitle("captain kindling", "Captain Kindling", 1, 2))
        assertEquals("Lost Souls", Vod.cleanEpisodeTitle("Lost Souls", "Lost", 1, 2))
        assertEquals("Pilot", Vod.cleanEpisodeTitle("Pilot", "Lost", 1, 1))
        assertEquals("nothing of its own", "", Vod.episodeTitle(SeasonEpisode(1, Episode("e", 4, "S01E04")), "Show"))
        assertEquals("S2 E5 · Finale", Vod.episodeSubtitle(SeasonEpisode(2, Episode("e", 5, "Show - S02E05 - Finale")), "Show"))
        assertEquals("S2 E5", Vod.episodeSubtitle(SeasonEpisode(2, Episode("e", 5, "")), "Show"))
    }

    @Test fun requests() {
        val movie = DemoProvider.movies()[0].second[2]
        var r = Vod.movieRequest("demo", movie, MovieInfo(duration = 888), 120)
        assertEquals(Kind.MOVIE, r.kind)
        assertEquals("demo|movie|d-m-3", r.ref)
        assertSame("the item goes back to streamUrl unchanged", movie, r.item)
        assertEquals(1, r.list.size)
        assertEquals(120, r.startPosition)
        assertEquals("Sintel", r.title)
        assertEquals("2010 · 14m · 7.4/10", r.subtitle)
        assertNull(r.seriesRef)

        val bare = Movie(id = "9", name = "No container")
        assertEquals("the details name the container", "mkv", (Vod.movieRequest("x", bare, MovieInfo(ext = "mkv"), 0).item as Movie).ext)
        assertEquals("", (Vod.movieRequest("x", bare, null, 0).item as Movie).ext)
        assertEquals("its own container wins", "m3u8", (Vod.movieRequest("demo", movie, MovieInfo(ext = "mkv"), 0).item as Movie).ext)

        val order = demoOrder()
        val series = DemoProvider.seriesList()[0].second[0]
        r = Vod.episodeRequest("demo", series, order, 3, 0)!!
        assertEquals(Kind.EPISODE, r.kind)
        assertEquals("the episodes of its season", listOf("d-e-4", "d-e-5"), r.list.map { it.id })
        assertEquals(0, r.index)
        assertEquals("d-e-4", r.item.id)
        assertEquals("demo|episode|d-e-4", r.ref)
        assertEquals("demo|series|d-s-1", r.seriesRef)
        assertEquals(series, r.series)
        assertEquals(2, r.season)
        assertEquals("Chromecast Shorts", r.title)
        assertEquals("S2 E1 · For Bigger Joyrides", r.subtitle)
        r = Vod.episodeRequest("demo", series, order, 1, 7)!!
        assertEquals(listOf("d-e-1", "d-e-2", "d-e-3"), r.list.map { it.id })
        assertEquals(1, r.index)
        assertEquals(7, r.startPosition)
        assertEquals(1, r.season)
        assertNull(Vod.episodeRequest("demo", series, emptyList(), 0, 0))

        val posterSeries = series.copy(poster = "http://img/poster.jpg")
        val still = Vod.episodeRequest("demo", posterSeries, listOf(SeasonEpisode(1, Episode("e1", 1))), 0, 0)!!
        assertEquals("an episode without a still shows the series poster", "http://img/poster.jpg", (still.item as Episode).still)
    }

    // ---- vod-task ----------------------------------------------------------------------------------

    private fun synced(): TestApp = TestApp().also { app -> runBlocking { assertTrue(app.catalog.sync("demo").isOk) } }

    private val groups = listOf(Group("d-g-open", "Open movies", 4, index = 0), Group("d-g-shorts", "Shorts", 3, index = 1))

    private val base = VodOpen(sourceId = "demo", kind = Kind.MOVIE, category = "all", groups = groups, sort = "name")

    @Test fun views() = runBlocking {
        val app = synced()
        val views = VodViews(app.cache, app.store, app.parental)

        var v = views.open(base).getOrNull()!!
        assertEquals(7, v.items.size)
        val first = v.items[0]
        assertEquals("Big Buck Bunny", first.item.name)
        assertEquals("d-m-1", first.item.id)
        assertEquals("Open movies", first.groupName)
        assertEquals("2008 · 6.5/10", Vod.metaLine(first.item))
        assertEquals("Tears of Steel", v.items[6].item.name)
        assertEquals(2, v.decades.size)
        assertTrue(views.holdsCatalog)
        val kept = views.titles(base).getOrNull()

        v = views.open(base.copy(sort = "added", watched = setOf("demo|movie|d-m-3"))).getOrNull()!!
        assertSame("catalog kept between opens", kept, views.titles(base).getOrNull())
        assertEquals("For Bigger Fun", v.items[0].item.name)
        v = views.open(base.copy(hideWatched = true, watched = setOf("demo|movie|d-m-3"))).getOrNull()!!
        assertEquals("hide watched", 6, v.items.size)

        v = views.open(base.copy(category = "g1", groupIndex = 1, groupName = "Shorts")).getOrNull()!!
        assertEquals(3, v.items.size)
        assertEquals("Shorts", v.items[0].groupName)
        assertEquals("missing group", ErrorCode.NOT_FOUND, views.open(base.copy(category = "g7", groupIndex = 7, groupName = "Gone")).errOrNull()?.code)

        v = views.open(base.copy(category = "mylist", order = listOf("demo|movie|d-m-6", "demo|movie|d-m-1"))).getOrNull()!!
        assertEquals(2, v.items.size)
        assertEquals("my list a-z", "Big Buck Bunny", v.items[0].item.name)

        v = views.open(base.copy(groups = groups.drop(1))).getOrNull()!!
        assertEquals("visible groups only", 3, v.items.size)

        assertEquals("no catalog", ErrorCode.NOT_FOUND, views.open(base.copy(sourceId = "nope")).errOrNull()?.code)

        views.reset()
        assertFalse("reset forgets", views.holdsCatalog)
    }

    @Test fun savedListsReadOnlyWhatTheyNeed() {
        val app = synced()
        val views = VodViews(app.cache, app.store, app.parental)
        // A saved list can open before All, including on a source fetched a group at a time.
        var saved = base.copy(category = "continue", order = listOf("demo|movie|d-m-6", "demo|movie|d-m-1"))
        assertEquals("only saved titles retained", 2, views.titles(saved).getOrNull()!!.size)
        assertFalse("continue skips the full catalog", views.holdsCatalog)
        saved = saved.copy(groups = groups.drop(1))
        assertEquals("hidden groups excluded from saved titles", 1, views.titles(saved).getOrNull()!!.size)
        assertEquals("an empty list loads no titles", 0, views.titles(saved.copy(order = emptyList())).getOrNull()!!.size)
    }

    @Test fun hiddenTitlesAndGroupsStayOut() = runBlocking {
        val app = synced()
        val views = VodViews(app.cache, app.store, app.parental)
        app.store.setHidden("demo|movie|d-m-2", "Elephants Dream", true)
        assertEquals(6, views.open(base).getOrNull()!!.items.size)
        views.reset()
        app.store.setHidden(Parental.groupKey("demo", Kind.MOVIE, "Shorts"), "Shorts", true)
        val shown = app.parental.filterGroups(groups, "demo", Kind.MOVIE)
        assertEquals(1, shown.size)
        assertEquals(3, views.open(base.copy(groups = shown)).getOrNull()!!.items.size)
    }

    @Test fun resumeGridSurvivesEviction() = runBlocking {
        val app = TestApp()
        val views = VodViews(app.cache, app.store, app.parental)
        app.store.saveSource(Source(id = "panel", type = "xtream"))
        app.store.setPosition("panel|movie|42", "Saved film", 30, 180)
        app.store.setPosition("panel|episode|7", "Saved show S1 E2", 30, 180, s = "panel|series|5", e = "S1 E2")
        app.cache.writeText("panel", "meta.json", "{\"lazy\":true}")
        var args = VodOpen(sourceId = "panel", kind = Kind.MOVIE, category = "continue", order = listOf("panel|movie|42"))
        var v = views.open(args).getOrNull()!!
        assertEquals(1, v.items.size)
        val movie = v.items[0].item as Movie
        assertEquals("Saved film", movie.name)
        assertEquals("its container comes from the details before it plays", true, movie.needsInfo)

        app.cache.writeMovieInfo("panel", "42", MovieInfo(name = "Saved film (2020)", ext = "mkv", year = "2020"))
        val known = views.open(args).getOrNull()!!.items[0].item as Movie
        assertEquals("Saved film (2020)", known.name)
        assertEquals("mkv", known.ext)
        assertNull(known.needsInfo)

        args = args.copy(kind = Kind.SERIES, order = listOf("panel|series|5"))
        v = views.open(args).getOrNull()!!
        assertEquals("the series, not its episode", "Saved show", v.items[0].item.name)
        assertEquals("5", v.items[0].item.id)
        app.cache.writeSeriesInfo("panel", "5", SeriesInfo(name = "Saved Show", poster = "http://img/show.jpg"))
        val restored = views.open(args).getOrNull()!!.items[0].item as Series
        assertEquals("the details' name wins", "Saved Show", restored.name)
        assertEquals("http://img/show.jpg", restored.poster)

        // Hidden groups could hold it: nothing is rebuilt without a group to check.
        app.store.setHidden(Parental.groupKey("panel", Kind.MOVIE, "Adult"), "Adult", true)
        assertEquals(0, views.open(args.copy(kind = Kind.MOVIE, order = listOf("panel|movie|42"))).getOrNull()!!.items.size)
    }

    @Test fun onDemandGroupOpensWithTheItemsJustFetched() = runBlocking {
        val app = TestApp()
        val views = VodViews(app.cache, app.store, app.parental)
        val fetched = listOf(Movie(id = "1", name = "B"), Movie(id = "2", name = "A"), Movie(id = "1", name = "B again"))
        val v = views.open(VodOpen(sourceId = "panel", kind = Kind.MOVIE, category = "g3", groupIndex = 3, groupName = "Action", sort = "name", items = fetched)).getOrNull()!!
        assertEquals("no id comes twice", "A,B", viewNames(v))
        assertEquals("Action", v.items[0].groupName)
    }

    // ---- reads by id and in parallel against the walk they replace -----------------------------------

    /**
     * What `VodViews.titles` answered for a special category before reads by id: a walk through
     * every group file in the order of the screen's list, one after the other.
     */
    private fun walked(app: TestApp, args: VodOpen): List<VodTitle> {
        val savedOnly = args.category == "continue" || args.category == "mylist"
        val wanted = HashSet<String>()
        if (savedOnly) {
            for (r in args.order) parseRef(r)?.let { if (it.sourceId == args.sourceId && it.kind == args.kind) wanted.add(it.id) }
            if (wanted.isEmpty()) return emptyList()
        }
        val out = ArrayList<VodTitle>()
        val seen = HashSet<String>()
        for (g in args.groups) {
            val list = app.cache.items(args.sourceId, args.kind, g.index) ?: continue
            for (item in app.parental.filterItems(list, args.sourceId, args.kind, g.name)) {
                if ((savedOnly && item.id !in wanted) || !seen.add(item.id)) continue
                out.add(VodTitle(item, g.name))
            }
        }
        return out
    }

    /** "id@group name" of each title a view shows, in its order. */
    private fun shown(titles: List<VodTitle>, args: VodOpen): List<String> =
        Vod.buildView(titles, VodViewOptions(args.sourceId, args.kind, args.category, args.order, args.sort)).items.map { "${it.item.id}@${it.groupName}" }

    /**
     * Twelve groups of thirty movies. Every third title is listed in a second group too and every
     * ninth in a third; one group was fetched again since and lost titles search.txt still lists
     * there.
     */
    private fun overlapping(): TestApp {
        val app = TestApp()
        val w = app.cache.beginSync("demo")
        w.putGroups(Kind.MOVIE, (0 until 12).map { Group("g$it", "Group $it", 30) })
        val lists = List(12) { ArrayList<CatalogItem>() }
        for (n in 0 until 360) {
            val movie = Movie(id = "m$n", name = "Title \"$n\" {\"id\":\"m${n + 1}\"}", year = (1960 + n % 60).toString(), added = 1_700_000_000L + n * 7919L % 1000)
            lists[n / 30].add(movie)
            if (n % 3 == 0) lists[(n / 30 + 5) % 12].add(movie)
            if (n % 9 == 0) lists[(n / 30 + 2) % 12].add(movie)
        }
        for (g in 0 until 12) w.putItems(Kind.MOVIE, g, lists[g])
        assertTrue(w.commit(Counts(movie = 360)))
        assertTrue(app.cache.writeLazyItems("demo", Kind.MOVIE, 5, lists[5].filter { it.id.removePrefix("m").toInt() % 4 != 0 }))
        return app
    }

    private fun compareWithTheWalk(app: TestApp, what: String) {
        val all = app.cache.groups("demo", Kind.MOVIE)!!
        val random = java.util.Random(what.hashCode().toLong())
        repeat(30) { round ->
            // The screen's list: some groups left out, and not always in the cache's order.
            var groups = all.filter { random.nextInt(4) != 0 }
            if (round % 3 == 2) groups = groups.shuffled(random)
            if (round % 2 == 0) groups = app.parental.filterGroups(groups, "demo", Kind.MOVIE)
            val order = (0 until 1 + random.nextInt(25)).map { "demo|movie|m${random.nextInt(380)}" }.distinct() + "demo|series|m1" + "other|movie|m1"
            for (category in listOf("continue", "mylist")) {
                val args = VodOpen("demo", Kind.MOVIE, category, groups = groups, order = order)
                val views = VodViews(app.cache, app.store, app.parental)
                assertEquals("$what, $category, round $round", shown(walked(app, args), args), shown(views.titles(args).getOrNull()!!, args))
                assertFalse(views.holdsCatalog)
            }
            val args = VodOpen("demo", Kind.MOVIE, if (round % 2 == 0) "all" else "recent", groups = groups, sort = "name")
            val titles = VodViews(app.cache, app.store, app.parental).titles(args).getOrNull()!!
            assertEquals("$what, ${args.category}, round $round", walked(app, args).map { "${it.item.id}@${it.groupName}" }, titles.map { "${it.item.id}@${it.groupName}" })
        }
    }

    @Test fun savedTitlesAndTheWholeCatalogReadAsAWalkThroughTheGroups() {
        compareWithTheWalk(overlapping(), "nothing hidden")

        val hidden = overlapping()
        hidden.store.setHidden(Parental.groupKey("demo", Kind.MOVIE, "Group 3"), "Group 3", true)
        hidden.store.setHidden(Parental.groupKey("demo", Kind.MOVIE, "Group 8"), "Group 8", true)
        for (n in listOf(0, 9, 45, 100, 207)) hidden.store.setHidden("demo|movie|m$n", "m$n", true)
        compareWithTheWalk(hidden, "hidden groups and titles")

        val locked = overlapping()
        locked.parental.setPin("2468")
        locked.store.setLocked(Parental.groupKey("demo", Kind.MOVIE, "Group 1"), "Group 1", true)
        for (n in listOf(3, 18, 90, 333)) locked.store.setLocked("demo|movie|m$n", "m$n", true)
        locked.store.setHidden("demo|movie|m27", "m27", true)
        compareWithTheWalk(locked, "locks in Hide mode")
    }

    @Test fun aSavedTitleComesFromTheFirstGroupOfTheScreensList() {
        val app = overlapping()
        val all = app.cache.groups("demo", Kind.MOVIE)!!
        val views = VodViews(app.cache, app.store, app.parental)
        // m9 is listed in groups 0, 5 and 2; m0 in 0, 5 and 2, but group 5 was fetched again without it.
        fun from(groups: List<Group>, id: String): String? =
            views.titles(VodOpen("demo", Kind.MOVIE, "mylist", groups = groups, order = listOf("demo|movie|$id"))).getOrNull()!!.firstOrNull()?.groupName
        assertEquals("Group 0", from(all, "m9"))
        assertEquals("Group 2", from(all.drop(1), "m9"))
        assertEquals("the screen's order, not the cache's", "Group 5", from(listOf(all[5], all[2], all[0]), "m9"))
        assertEquals("a group that lists it but no longer holds it is passed", "Group 2", from(listOf(all[5], all[2], all[0]), "m0"))
        assertNull("no group of the screen's list holds it", from(listOf(all[7], all[8]), "m9"))
        app.store.setHidden(Parental.groupKey("demo", Kind.MOVIE, "Group 5"), "Group 5", true)
        assertEquals("a hidden group is passed", "Group 2", from(listOf(all[5], all[2], all[0]), "m9"))
        app.store.setHidden("demo|movie|m9", "m9", true)
        assertNull("a hidden title stays out", from(all, "m9"))
    }

    @Test fun aProviderCategoryIsKeptUntilTheCatalogChanges() = runBlocking {
        val app = synced()
        val views = VodViews(app.cache, app.store, app.parental)
        val shorts = base.copy(category = "g1", groupIndex = 1, groupName = "Shorts")
        assertFalse(views.holds("demo", Kind.MOVIE, 1))
        assertEquals(3, views.open(shorts).getOrNull()!!.items.size)
        assertTrue("the category on screen is kept", views.holds("demo", Kind.MOVIE, 1))
        assertFalse(views.holds("demo", Kind.MOVIE, 0))
        assertFalse(views.holds("demo", Kind.SERIES, 1))
        assertEquals("a sort change reads nothing", "For Bigger Fun", views.open(shorts.copy(sort = "added")).getOrNull()!!.items[0].item.name)

        // The category was written again: the kept list is not the catalog's any more.
        assertTrue(app.cache.writeLazyItems("demo", Kind.MOVIE, 1, listOf(Movie(id = "new", name = "New short"))))
        assertFalse(views.holds("demo", Kind.MOVIE, 1))
        assertEquals("New short", viewNames(views.open(shorts).getOrNull()!!))
        assertTrue(views.holds("demo", Kind.MOVIE, 1))

        // Another category takes its place, and a special category or a reset leaves none.
        views.open(base.copy(category = "g0", groupIndex = 0, groupName = "Open movies")).getOrNull()!!
        assertFalse(views.holds("demo", Kind.MOVIE, 1))
        assertTrue(views.holds("demo", Kind.MOVIE, 0))
        views.open(base.copy(category = "mylist", order = listOf("demo|movie|d-m-1"))).getOrNull()!!
        assertFalse("only the category on screen is kept", views.holds("demo", Kind.MOVIE, 0))
        views.open(shorts).getOrNull()!!
        views.reset()
        assertFalse(views.holds("demo", Kind.MOVIE, 1))
    }

    @Test fun itemsTheCallerFetchedAreKeptWithTheGenerationItReadThemAt() = runBlocking {
        val app = TestApp()
        val views = VodViews(app.cache, app.store, app.parental)
        val fetched = listOf(Movie(id = "1", name = "B"), Movie(id = "2", name = "A"))
        val args = VodOpen(sourceId = "panel", kind = Kind.MOVIE, category = "g3", groupIndex = 3, groupName = "Action", sort = "name")
        views.open(args.copy(items = fetched)).getOrNull()!!
        assertFalse("without the generation they were read at, nothing is kept", views.holds("panel", Kind.MOVIE, 3))

        val at = app.cache.generation("panel")
        views.open(args.copy(items = fetched, itemsAt = at)).getOrNull()!!
        assertTrue(views.holds("panel", Kind.MOVIE, 3))
        assertEquals("the next open needs no items", "A,B", viewNames(views.open(args).getOrNull()!!))

        // A write between the caller's read and the open: the items may be the older ones.
        app.cache.writeText("panel", "meta.json", "{\"lazy\":true}")
        views.open(args.copy(items = fetched, itemsAt = at)).getOrNull()!!
        assertFalse(views.holds("panel", Kind.MOVIE, 3))
    }

    @Test fun aCategoryPastTwentyThousandTitlesIsReadAgainInsteadOfKept() {
        val app = TestApp()
        val w = app.cache.beginSync("demo")
        w.putGroups(Kind.MOVIE, listOf(Group("a", "Huge", 20_001), Group("b", "Large", 20_000)))
        w.putItems(Kind.MOVIE, 0, (0..20_000).map { Movie(id = "h$it", name = "H $it", year = "1994") })
        w.putItems(Kind.MOVIE, 1, (1..20_000).map { Movie(id = "l$it", name = "L $it") })
        assertTrue(w.commit(Counts(movie = 40_001)))
        val views = VodViews(app.cache, app.store, app.parental)
        assertEquals(20_000, views.titles(VodOpen("demo", Kind.MOVIE, "g1", groupIndex = 1, groupName = "Large")).getOrNull()!!.size)
        assertTrue(views.holds("demo", Kind.MOVIE, 1))
        // A decade or Hide watched can leave the grid a few of these: the worker must not hold the rest.
        assertEquals(20_001, views.titles(VodOpen("demo", Kind.MOVIE, "g0", groupIndex = 0, groupName = "Huge")).getOrNull()!!.size)
        assertFalse(views.holds("demo", Kind.MOVIE, 0))
        assertFalse(views.holds("demo", Kind.MOVIE, 1))
        assertEquals(20_001, views.titles(VodOpen("demo", Kind.MOVIE, "g0", groupIndex = 0, groupName = "Huge", sort = "name")).getOrNull()!!.size)
    }

    @Test fun aResetWhileTheCatalogIsReadLeavesNothingKept() {
        val app = overlapping()
        val views = VodViews(app.cache, app.store, app.parental)
        val args = VodOpen("demo", Kind.MOVIE, "all", groups = app.cache.groups("demo", Kind.MOVIE)!!)
        var resets = 0
        // The screen's thread hears of a sync while the worker reads: it does not wait for the open.
        views.titles(args) { _, _ ->
            val screen = Thread { views.reset() }.also { it.start() }
            screen.join(5000)
            assertFalse("the reset waits for the open", screen.isAlive)
            resets++
        }.getOrNull()!!
        assertTrue(resets > 0)
        assertFalse("what the open read may be the catalog from before the sync", views.holdsCatalog)
        views.titles(args).getOrNull()!!
        assertTrue(views.holdsCatalog)

        // The same for the category on screen.
        val g0 = VodOpen("demo", Kind.MOVIE, "g0", groupIndex = 0, groupName = "Group 0")
        views.titles(g0).getOrNull()!!
        assertTrue(views.holds("demo", Kind.MOVIE, 0))
        views.reset()
        assertFalse(views.holds("demo", Kind.MOVIE, 0))
        assertFalse(views.holdsCatalog)
    }

    @Test fun anOpenCancelledWhileItWaitsForTheWorkerReadsNothing() = runBlocking {
        val app = synced()
        val views = VodViews(app.cache, app.store, app.parental)
        val shorts = base.copy(category = "g1", groupIndex = 1, groupName = "Shorts")
        // The worker is busy with another open (its lock is held here) when this one is superseded.
        val waiting = synchronized(views) {
            launch(Dispatchers.Default) { views.open(shorts) }.also {
                Thread.sleep(300)
                it.cancel()
            }
        }
        waiting.join()
        assertTrue(waiting.isCancelled)
        assertFalse("a category nobody waits for was decoded", views.holds("demo", Kind.MOVIE, 1))
        assertEquals(3, views.open(shorts).getOrNull()!!.items.size)
    }

    @Test fun marksShareTheStoresWatchedSet() {
        val app = TestApp()
        app.store.setWatched("demo|movie|d-m-3", true)
        assertSame("no copy per read", app.store.watchedSet(), Vod.marks(app.store, Kind.MOVIE, "demo").watched)
    }

    @Test fun bigCatalog() = runBlocking {
        val app = TestApp()
        val w = app.cache.beginSync("demo")
        val perGroup = 2500
        val big = (0 until 20).map { Group("g$it", "Group $it", perGroup) }
        w.putGroups(Kind.MOVIE, big)
        for (g in 0 until 20) {
            w.putItems(Kind.MOVIE, g, (0 until perGroup).map { i ->
                val n = g * perGroup + i
                Movie(id = "m$n", name = "Title ${n % 977} $n", year = (1950 + n % 75).toString(), rating = ((n % 100) / 10.0).toString(), added = 1_700_000_000L + n)
            })
        }
        assertTrue(w.commit(Counts(movie = 50_000)))
        val shown = app.cache.groups("demo", Kind.MOVIE)!!
        val views = VodViews(app.cache, app.store, app.parental)
        var steps = 0
        val v = views.open(base.copy(groups = shown, sort = "added")) { _, total ->
            steps++
            assertEquals(20, total)
        }.getOrNull()!!
        assertEquals(50_000, v.items.size)
        assertEquals("m49999", v.items[0].item.id)
        assertEquals(4, steps)
        assertEquals(50_000, v.items.map { it.item.id }.toSet().size)

        // Every other open reuses the loaded catalog: sorting and filtering 50,000 titles is quick.
        val start = System.nanoTime()
        for (sort in Vod.sortKeys) assertEquals(50_000, views.open(base.copy(groups = shown, sort = sort)).getOrNull()!!.items.size)
        val decade = views.open(base.copy(groups = shown, decade = 1990, hideWatched = true, watched = setOf("demo|movie|m40"))).getOrNull()!!
        assertTrue(decade.items.all { Vod.decadeOf(Vod.yearOf(it.item)) == 1990 })
        assertFalse(decade.items.any { it.item.id == "m40" })
        assertEquals(8, decade.decades.size)
        assertTrue("four sorts and a filter in ${(System.nanoTime() - start) / 1_000_000} ms", System.nanoTime() - start < 5_000_000_000L)
    }
}
