package com.philly.tsrustiptv.core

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
