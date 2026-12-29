package com.philly.tsrustiptv.core

import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * A port of roku/tests/home.test.brs (resolving Store refs against the cached demo catalog,
 * Recently added, card models, rails, hero, menus, play requests, scrolling maths, recent
 * searches) and of roku/tests/search-screen.test.brs (the search screen's flow).
 */
class HomeTest {
    private object English : HomeWords {
        override fun left(time: String) = "$time left"
        override fun resumeAt(time: String) = "Resume at $time"
        override fun seasons(count: Int) = if (count == 1) "1 season" else "$count seasons"
        override fun rated(rating: String) = "Rated $rating"
    }

    private class World {
        val app = TestApp()
        val home = Home(app.store, app.parental, English)
        val resolver = HomeResolver(app.catalog, app.cache)

        init {
            runBlocking {
                assertTrue(app.catalog.sync("demo").isOk)
                assertTrue(app.catalog.seriesInfo("demo", "d-s-1").isOk)
            }
        }

        /** The Store lists of the Roku test. */
        fun fill() {
            val s = app.store
            s.toggleFavorite("demo|live|d-l-1", "Demo News FHD")
            s.toggleFavorite("demo|movie|d-m-2", "Elephants Dream")
            s.toggleFavorite("demo|live|d-l-6", "Demo Kids")
            s.addHistory("demo|live|d-l-5", "Demo Sports 2 4K")
            s.addHistory("demo|live|gone", "Gone channel")
            s.setPosition("demo|movie|d-m-3", "Sintel", 300, 600)
            s.setPosition("demo|episode|d-e-5", "Meltdowns", 5, 15, s = "demo|series|d-s-1", e = "S2 E2")
            s.toggleMyList("demo|series|d-s-2", "Open Movie Classics")
        }

        fun load(names: List<String>, sourceIds: List<String>, recentLimit: Int): HomeLoad =
            runBlocking { resolver.load(home.requestLists(names), sourceIds, recentLimit) }

        fun homeRails(): List<HomeRail> =
            home.homeRails(load(listOf(Home.RESUME, Home.FAV_LIVE, Home.HISTORY, Home.MYLIST), listOf("demo", "ghost"), 5))
    }

    private fun ids(actions: List<HomeAction>) = actions.map { it.id }

    @Test fun resolving() = runBlocking {
        val w = World()
        var r = w.resolver.resolveRef("demo|live|d-l-4")!!
        assertEquals(1, r.groupIndex)
        assertEquals("Sports", r.group)
        assertEquals("UK | Demo Sports 1 HD", r.item!!.name)
        r = w.resolver.resolveRef("demo|movie|d-m-6")!!
        assertEquals("For Bigger Escapes", r.item!!.name)
        assertEquals("Shorts", r.group)
        assertEquals("Open Movie Classics", w.resolver.resolveRef("demo|series|d-s-2")!!.item!!.name)
        assertNull(w.resolver.resolveRef("demo|movie|nope"))
        // The start of an id is not a match.
        assertNull(w.resolver.resolveRef("demo|movie|d-m"))
        assertNull(w.resolver.resolveRef("junk"))
        assertNull(w.resolver.resolveRef("demo|episode|d-e-1"))
        assertNull(w.resolver.resolveRef("ghost|live|1"))

        // The group an entry remembers is read first; a wrong one falls back to the index.
        assertEquals(2, w.resolver.resolveRef("demo|live|d-l-7", g = 2)!!.groupIndex)
        r = w.resolver.resolveRef("demo|live|d-l-7", g = 0)!!
        assertEquals(2, r.groupIndex)
        assertEquals("Kids", r.group)
        assertEquals("Kids", w.resolver.resolveRef("demo|live|d-l-7", g = 99)!!.group)

        // Episodes resolve through the series' cached info.
        var e = w.resolver.resolveEpisode(HomeEntry(Entry(r = "demo|episode|d-e-5", n = "Meltdowns", p = 5, d = 15, s = "demo|series|d-s-1", e = "S2 E2")))!!
        assertEquals("For Bigger Meltdowns", e.episode!!.title)
        assertEquals(2, e.season)
        assertEquals(1, e.index)
        assertEquals(2, e.list.size)
        assertEquals("Chromecast Shorts", e.series!!.name)
        assertEquals("Demo series", e.group)
        // A series id instead of a series ref.
        e = w.resolver.resolveEpisode(HomeEntry(Entry(r = "demo|episode|d-e-2", s = "d-s-1")))!!
        assertEquals("For Bigger Escapes", e.episode!!.title)
        // Without cached info the series is still known.
        e = w.resolver.resolveEpisode(HomeEntry(Entry(r = "demo|episode|d-e-6", s = "d-s-2")))!!
        assertNull(e.episode)
        assertEquals("Open Movie Classics", e.series!!.name)
        assertEquals("", w.resolver.resolveEpisode(HomeEntry(Entry(r = "demo|episode|d-e-1")))!!.seriesId)
        assertNull(w.resolver.resolveEpisode(HomeEntry(Entry(r = "demo|movie|d-m-1"))))
    }

    @Test fun recentlyAdded() = runBlocking {
        val w = World()
        var recent = w.resolver.recent(listOf("demo", "ghost"), Kind.MOVIE, 3)
        assertEquals(listOf("d-m-7", "d-m-6", "d-m-5"), recent.map { it.item.id })
        assertEquals("demo", recent[0].sourceId)
        assertEquals("Shorts", recent[0].group)
        recent = w.resolver.recent(listOf("demo"), Kind.SERIES, 10)
        assertEquals(listOf("d-s-2", "d-s-1"), recent.map { it.item.id })
    }

    @Test fun requestsAndLoad() {
        val w = World()
        w.fill()
        val lists = w.home.requestLists(listOf(Home.RESUME, Home.FAV_LIVE, Home.HISTORY, Home.MYLIST, Home.FAVORITES))
        assertEquals(2, lists.getValue(Home.RESUME).size)
        assertEquals("demo|episode|d-e-5", lists.getValue(Home.RESUME)[0].entry.r)
        // Live only, newest first.
        assertEquals(listOf("demo|live|d-l-6", "demo|live|d-l-1"), lists.getValue(Home.FAV_LIVE).map { it.entry.r })
        assertEquals(3, lists.getValue(Home.FAVORITES).size)
        assertEquals(2, lists.getValue(Home.HISTORY).size)
        assertEquals(1, lists.getValue(Home.MYLIST).size)

        val data = runBlocking { w.resolver.load(lists, listOf("demo", "ghost"), 5) }
        assertEquals(listOf("ghost"), data.missing)
        val history = data.lists.getValue(Home.HISTORY)
        assertEquals(2, history.size)
        assertNull(history[0].res)
        assertEquals("Demo Sports 2 4K", history[1].res!!.item!!.name)
        assertEquals(5, data.recentMovies.size)
        assertEquals(2, data.recentSeries.size)
    }

    @Test fun cardsRailsAndHero() {
        val w = World()
        w.fill()
        val rails = w.homeRails()
        assertEquals(listOf("resume", "favLive", "history", "mylist", "recentMovie", "recentSeries"), rails.map { it.id })
        val resume = rails[0].cards
        assertEquals(2, resume.size)
        // An episode card carries its series' title.
        assertEquals("Chromecast Shorts", resume[0].title)
        assertEquals("S2 E2 · 10s left", resume[0].subtitle)
        assertEquals(Kind.EPISODE, resume[0].kind)
        assertEquals("5m left", resume[1].subtitle)
        assertEquals(0.5, resume[1].progress, 0.0)
        assertEquals(300, resume[1].position)
        assertEquals(HomeCard.POSTER, resume[1].cardType)
        assertEquals(HomeCard.CHANNEL, rails[1].cards[0].cardType)
        assertEquals("Kids", rails[1].cards[0].subtitle)
        // Gone items drop out.
        assertEquals(1, rails[2].cards.size)
        assertEquals("Open Movie Classics", rails[3].cards[0].title)
        assertEquals("d-m-7", rails[4].cards[0].id)
        assertEquals("2013", rails[4].cards[0].subtitle)
        assertEquals("recentMovie", rails[4].cards[0].listId)

        val sintelItem = DemoProvider.movies()[0].second[2]
        var sintel = w.home.itemCard("x", Kind.MOVIE, "demo", sintelItem, "Open movies")
        assertEquals(0.5, sintel.progress, 0.0)
        w.app.store.setWatched("demo|movie|d-m-3", true)
        sintel = w.home.itemCard("x", Kind.MOVIE, "demo", sintelItem, "Open movies")
        assertTrue(sintel.watched)
        assertEquals(0.0, sintel.progress, 0.0)
        w.app.store.setWatched("demo|movie|d-m-3", false)

        // --- hero ---
        var hero = Home.pickHero(rails)!!
        assertEquals("demo|episode|d-e-5", hero.card.key)
        assertTrue(hero.resume)
        hero = Home.pickHero(rails.map { if (it.id == Home.RESUME) it.copy(cards = emptyList()) else it })!!
        assertEquals("demo|series|d-s-2", hero.card.key)
        assertFalse(hero.resume)
        assertNull(Home.pickHero(listOf(HomeRail(Home.RESUME, HomeCard.POSTER, emptyList()))))
        assertEquals(listOf("resume", "series"), ids(w.home.heroActions(resume[0])))
        assertEquals(listOf("resume", "details"), ids(w.home.heroActions(resume[1])))
        val seriesCard = rails[3].cards[0]
        assertEquals(HomeLabel.REMOVE_MYLIST, w.home.heroActions(seriesCard)[1].label)
        assertEquals(listOf("play", "details"), ids(w.home.heroActions(rails[4].cards[0])))

        val noEpisode = resume[0].copy(episode = null)
        assertEquals("S2 E2  ·  For Bigger Meltdowns  ·  10s left", w.home.heroMeta(resume[0], null))
        assertEquals("S2 E2 · 10s left", w.home.heroMeta(noEpisode, null))
        assertEquals("Resume at 0:30", w.home.remainText(30, 0))
        assertEquals("", w.home.remainText(0, 100))
        assertEquals("2010  ·  Animation  ·  5m left  ·  Rated 7.4", w.home.heroMeta(resume[1], HeroInfo(genre = "Animation", duration = 600)))
        assertEquals("2013  ·  10m", w.home.heroMeta(rails[4].cards[0], HeroInfo(duration = 600)))
        assertEquals("2006  ·  Animation  ·  2 seasons  ·  Rated 6.8", w.home.heroMeta(seriesCard, HeroInfo(genre = "Animation", seasons = 2)))
        assertEquals("2006  ·  Rated 6.8", w.home.heroMeta(seriesCard, null))

        // --- actions and menus ---
        assertEquals("play", Home.defaultAction(rails[1].cards[0]))
        assertEquals("resume", Home.defaultAction(resume[1]))
        assertEquals("resume", Home.defaultAction(resume[0]))
        assertEquals("details", Home.defaultAction(rails[4].cards[0]))
        assertEquals("details", Home.defaultAction(seriesCard))
        assertEquals("series", Home.defaultAction(noEpisode))
        val hist = rails[2].cards[0]
        assertEquals(listOf("play", "fav", "removeHistory", "openLive"), ids(w.home.menuItems(hist)))
        assertEquals(HomeLabel.ADD_FAV, w.home.menuItems(hist)[1].label)
        assertEquals(HomeLabel.REMOVE_FAV, w.home.menuItems(rails[1].cards[0])[1].label)
        assertEquals(listOf("resume", "start", "details", "removeResume", "watched"), ids(w.home.menuItems(resume[1])))
        assertEquals(listOf("resume", "start", "series", "removeResume", "watched"), ids(w.home.menuItems(resume[0])))
        assertEquals(listOf("series", "removeResume", "watched"), ids(w.home.menuItems(noEpisode)))
        assertEquals(listOf("play", "details", "mylist", "fav"), ids(w.home.menuItems(rails[4].cards[0])))
        assertEquals(listOf("details", "mylist", "fav"), ids(w.home.menuItems(seriesCard)))
        assertEquals(HomeLabel.WATCH, Home.okLabel(hist))
        assertEquals(HomeLabel.EPISODES, Home.okLabel(seriesCard))
        assertEquals("details", Home.playAction(seriesCard))
        assertEquals("resume", Home.playAction(resume[0]))
        assertTrue(Home.needsGate("openLive"))
        assertFalse(Home.needsGate("fav"))

        // --- play requests ---
        val other = HomeCard(key = "other|live|1", kind = Kind.LIVE, sourceId = "other", id = "1", listId = "favLive", item = Channel(id = "1"))
        val zap = listOf(rails[1].cards[0], rails[1].cards[1], other)
        var req = w.home.playRequest(rails[1].cards[1], "play", zap)!!
        assertEquals("live", req.mode)
        // The zapping list keeps to the card's source.
        assertEquals(2, req.list.size)
        assertEquals(1, req.index)
        assertEquals("d-l-1", req.item.id)
        assertEquals(1, w.home.playRequest(hist, "play", emptyList())!!.list.size)
        // A rail mixes groups: each channel carries its own, for the player's parental checks.
        val news = HomeCard(key = "demo|live|n", kind = Kind.LIVE, sourceId = "demo", id = "n", listId = "favLive", item = Channel(id = "n"), group = "News")
        val adult = HomeCard(key = "demo|live|a", kind = Kind.LIVE, sourceId = "demo", id = "a", listId = "favLive", item = Channel(id = "a"), group = "Adult")
        val mixed = w.home.playRequest(news, "play", listOf(news, adult, other))!!
        assertEquals("News", mixed.groupName)
        assertEquals(mapOf("n" to "News", "a" to "Adult"), mixed.groupNames)
        req = w.home.playRequest(resume[1], "resume", emptyList())!!
        assertEquals(300, req.startPosition)
        assertEquals(Kind.MOVIE, req.kind)
        assertFalse(req.fromStart)
        assertEquals(0, w.home.playRequest(resume[1], "start", emptyList())!!.startPosition)
        assertTrue("start asks for the beginning", w.home.playRequest(resume[1], "start", emptyList())!!.fromStart)
        assertTrue(w.home.playRequest(resume[0], "start", emptyList())!!.fromStart)
        assertFalse(w.home.playRequest(resume[0], "resume", emptyList())!!.fromStart)
        // Play on a movie resumes a saved position.
        assertEquals(300, w.home.playRequest(sintel, "play", emptyList())!!.startPosition)
        assertFalse(w.home.playRequest(sintel, "play", emptyList())!!.fromStart)
        req = w.home.playRequest(resume[0], "resume", emptyList())!!
        assertEquals(Kind.EPISODE, req.kind)
        assertEquals("S2 E2 · For Bigger Meltdowns", req.subtitle)
        assertEquals(2, req.list.size)
        assertEquals(1, req.index)
        assertEquals(5, req.startPosition)
        assertEquals("d-s-1", req.seriesId)
        assertEquals("demo|series|d-s-1", req.seriesRef)
        assertNull(w.home.playRequest(seriesCard, "play", emptyList()))
        assertNull(w.home.playRequest(noEpisode, "resume", emptyList()))

        // --- now playing ---
        val bySource = Home.channelsBySource(zap)
        assertEquals(2, bySource.size)
        assertEquals(2, bySource[0].second.size)
        val patch = Home.nowPatch(rails[1].cards[1], mapOf("d-l-1" to NowNext(now = Programme(1000, 2000, "Evening News"))), 1500)!!
        assertEquals("Evening News", patch.subtitle)
        assertEquals(0.5, patch.progress, 0.0)
        assertNull(Home.nowPatch(rails[1].cards[1], mapOf("d-l-1" to NowNext()), 1500))
        assertNull(Home.nowPatch(rails[1].cards[1], emptyMap(), 1500))
    }

    @Test fun library() {
        val w = World()
        w.fill()
        val data = w.load(listOf(Home.FAVORITES, Home.MYLIST, Home.RESUME, Home.HISTORY), listOf("demo"), 0)
        assertEquals(0, data.recentMovies.size)
        val sections = w.home.librarySections("favorites", data)
        assertEquals(listOf("favLive", "favMovie"), sections.map { it.id })
        assertEquals(2, sections[0].cards.size)
        assertEquals("favMovie", sections[1].cards[0].listId)
        assertEquals(listOf("mylistSeries"), w.home.librarySections("mylist", data).map { it.id })
        assertEquals(listOf("resume"), w.home.librarySections("resume", data).map { it.id })
        assertEquals(listOf("history"), w.home.librarySections("recent", data).map { it.id })
        assertEquals(Store.FAVORITES, Home.listSection("favLive"))
        assertEquals(Store.MYLIST, Home.listSection("mylistMovie"))
        assertEquals(Store.POSITIONS, Home.listSection("resume"))
        assertEquals(Store.HISTORY, Home.listSection("history"))
        assertEquals("", Home.listSection("searchLive"))
        assertEquals(4, Home.libraryTabs.size)
        // A tab is made from one list: resolved alone, that list gives the tab's rails.
        for (tab in Home.libraryTabs) {
            val alone = w.load(listOf(Home.tabList(tab)), emptyList(), 0)
            assertEquals(tab, w.home.librarySections(tab, data).map { it.cards }, w.home.librarySections(tab, alone).map { it.cards })
            assertTrue(tab, w.home.librarySections(tab, alone).isNotEmpty())
        }
        assertEquals(Store.POSITIONS, Home.tabSection("resume"))
        assertEquals(Store.HISTORY, Home.tabSection("recent"))
    }

    @Test fun searchRails() = runBlocking {
        val w = World()
        var rails = w.home.searchRails(w.app.catalog.search("demo", 10).getOrNull()!!)
        assertEquals(listOf("searchLive", "searchMovie", "searchSeries"), rails.map { it.id })
        assertEquals(6, rails[0].cards.size)
        assertEquals(HomeCard.CHANNEL, rails[0].cards[0].cardType)
        assertEquals(0, rails[2].cards.size)
        rails = w.home.searchRails(w.app.catalog.search("open", 10).getOrNull()!!)
        assertEquals("Open Movie Classics", rails[2].cards[0].title)
        assertEquals("searchSeries", rails[2].cards[0].listId)
    }

    @Test fun parentalControlsHideCards() {
        val w = World()
        w.fill()
        w.app.store.setHidden("demo|live|d-l-6", "Demo Kids", true)
        w.app.store.setHidden(Parental.groupKey("demo", Kind.SERIES, "Demo series"), "Demo series", true)
        val rails = w.homeRails()
        assertEquals(listOf("demo|live|d-l-1"), rails[1].cards.map { it.key })
        // The episode goes with its series' category, and so do My List and Recently added.
        assertEquals(listOf("demo|movie|d-m-3"), rails[0].cards.map { it.key })
        assertEquals(0, rails[3].cards.size)
        assertEquals(0, rails[5].cards.size)

        // Ask mode: a locked card asks for the PIN, a toggle doesn't need one.
        w.app.parental.setPin("2468")
        w.app.store.setSetting("parentalEnabled", true)
        w.app.store.setSetting("parentalMode", "ask")
        w.app.store.setLocked("demo|movie|d-m-3", "Sintel", true)
        val card = w.homeRails()[0].cards[0]
        assertTrue(w.home.isLocked(card))
        assertTrue(w.app.parental.checkPin("2468"))
        assertFalse(w.home.isLocked(card))
    }

    @Test fun layout() {
        assertEquals(7, Home.visibleCount(1616, 200, 224))
        assertEquals(1, Home.visibleCount(100, 200, 224))
        assertEquals(0, Home.railOffset(3, 0, 7, 5))
        assertEquals(0, Home.railOffset(6, 0, 7, 20))
        assertEquals(1, Home.railOffset(7, 0, 7, 20))
        assertEquals(2, Home.railOffset(2, 5, 7, 20))
        assertEquals(13, Home.railOffset(19, 18, 7, 20))
        assertEquals(0, Home.pageY(540, 436, 80, 990))
        assertEquals(-936, Home.pageY(1016, 240, 80, 990))
        assertEquals(32 + 190, Home.railHeight(HomeCard.POSTER))
        // The rail composed ahead is the one under the last in view, and none while focus is in the tab bar.
        val rails = listOf(Home.RESUME, Home.MYLIST, "recentMovie", "recentSeries")
        assertEquals("recentMovie", Home.railAhead(rails, listOf(Home.RESUME, Home.MYLIST), false))
        assertEquals(Home.RESUME, Home.railAhead(rails, emptyList(), false))
        assertNull(Home.railAhead(rails, rails, false))
        assertNull(Home.railAhead(rails, listOf(Home.RESUME, Home.MYLIST), true))
        assertNull(Home.railAhead(emptyList(), emptyList(), false))
        // The content width (864 dp) holds seven posters, five channels and four wide cards.
        val poster = Home.cardMetrics(HomeCard.POSTER)
        val tile = Home.cardMetrics(HomeCard.CHANNEL)
        assertEquals(7, Home.visibleCount(864, poster.w, poster.stride))
        assertEquals(5, Home.visibleCount(864, tile.w, tile.stride))
        val wide = Home.cardMetrics(HomeCard.WIDE)
        assertEquals(4, Home.visibleCount(864, wide.w, wide.stride))
    }

    private fun card(id: String, listId: String, kind: String = Kind.MOVIE, added: Long = 0, watched: Boolean = false) = HomeCard(
        key = "s|$kind|$id", kind = kind, sourceId = "s", id = id, listId = listId, watched = watched,
        item = if (kind == Kind.MOVIE) Movie(id, id, added = added) else null,
    )

    private fun channels(listId: String, vararg ids: Int) = HomeRail(listId, HomeCard.CHANNEL, ids.map { card("c$it", listId, Kind.LIVE) })

    @Test fun rowsMixTheListsAndShowNoChannelTwice() {
        val rails = listOf(
            HomeRail(Home.RESUME, HomeCard.POSTER, (1..9).map { card("r$it", Home.RESUME) }),
            channels(Home.FAV_LIVE, *(1..10).toList().toIntArray()),
            channels(Home.HISTORY, 2, 20, 10, 21),
            HomeRail(Home.MYLIST, HomeCard.POSTER, listOf(card("m1", Home.MYLIST))),
            HomeRail("recentMovie", HomeCard.POSTER, listOf(card("n1", "recentMovie"))),
        )
        val rows = Home.homeRows(rails)
        assertEquals(listOf(Home.UP_NEXT, Home.ON_NOW, "recentMovie", "recentSeries", Home.MYLIST), rows.map { it.id })
        assertEquals("a title first, then in turn, six titles and eight channels at most",
            listOf("r1", "c1", "r2", "c2", "r3", "c3", "r4", "c4", "r5", "c5", "r6", "c6", "c7", "c8"), rows[0].cards.map { it.id })
        assertEquals("the other favourites, then the ones watched last", listOf("c9", "c10", "c20", "c21"), rows[1].cards.map { it.id })
        assertEquals("a card keeps its list", listOf(Home.FAV_LIVE, Home.FAV_LIVE, Home.HISTORY, Home.HISTORY), rows[1].cards.map { it.listId })
        assertEquals(listOf("n1"), rows[2].cards.map { it.id })
        assertTrue(rows[3].cards.isEmpty())
        assertEquals(listOf("m1"), rows[4].cards.map { it.id })
        assertTrue(Home.homeRows(emptyList()).all { it.cards.isEmpty() })
    }

    @Test fun picksComeFromEveryList() {
        val rails = listOf(
            HomeRail(Home.RESUME, HomeCard.POSTER, listOf(card("r1", Home.RESUME), card("r2", Home.RESUME), card("r3", Home.RESUME))),
            channels(Home.FAV_LIVE, 1),
            channels(Home.HISTORY, 1, 2),
            HomeRail(Home.MYLIST, HomeCard.POSTER, listOf(card("seen", Home.MYLIST, watched = true), card("n1", Home.MYLIST), card("m1", Home.MYLIST))),
            HomeRail("recentMovie", HomeCard.POSTER, listOf(card("n1", "recentMovie", added = 9), card("n2", "recentMovie", added = 8))),
        )
        val picks = Home.pickHeroes(rails)
        assertEquals("one of each in turn, nothing twice", listOf("r1", "n1", "c1", "r2", "n2", "m1"), picks.map { it.card.id })
        assertEquals(listOf(HeroWhy.RESUME, HeroWhy.NEW, HeroWhy.LIVE, HeroWhy.RESUME, HeroWhy.NEW, HeroWhy.SAVED), picks.map { it.why })
        assertEquals("r1", Home.pickHero(rails)!!.card.id)
        assertEquals("a Home of channels only still has a top", listOf("c1", "c2"), Home.pickHeroes(listOf(channels(Home.FAV_LIVE, 1, 2))).map { it.card.id })
        assertTrue(Home.pickHeroes(emptyList()).isEmpty())
    }

    @Test fun savedPositionsOutliveTheCatalog() {
        // A resume point of an Xtream title the catalog no longer lists comes back from its entry.
        val w = World()
        w.fill()
        val s = w.app.store
        s.saveSource(Source(id = "panel", type = "xtream"))
        s.setPosition("panel|movie|91", "Old film", 40, 600)
        s.setPosition("panel|episode|92", "Show S1 E3", 50, 600, s = "panel|series|93", e = "S1 E3")
        w.app.cache.writeMovieInfo("panel", "91", MovieInfo(ext = "mkv", poster = "art"))
        var recovered = w.home.homeRails(w.load(listOf(Home.RESUME), listOf("panel"), 0))[0].cards
        assertEquals(4, recovered.size)
        // The old episode opens its series.
        assertEquals("series", Home.defaultAction(recovered[0]))
        assertEquals("93", recovered[0].series!!.id)
        assertEquals("mkv", (recovered[1].item as Movie).ext)
        assertEquals("art", recovered[1].image)
        assertEquals(40, recovered[1].position)
        // Episodes of one series share one details request.
        val pending = Home.missingDetails(listOf(recovered[0], recovered[0], recovered[1]), emptySet())
        assertEquals(1, pending.size)
        assertEquals("93", pending[0].id)
        assertEquals(Kind.SERIES, pending[0].kind)
        assertEquals(0, Home.missingDetails(recovered, setOf("panel|series|93")).size)
        assertEquals(listOf("series"), ids(w.home.heroActions(recovered[0])))

        // A hidden category of the source stops the restore: the title might belong to it.
        s.setHidden(Parental.groupKey("panel", Kind.MOVIE, "Private"), "Private", true)
        assertFalse(w.app.parental.canRestore("panel", Kind.MOVIE))
        recovered = w.home.homeRails(w.load(listOf(Home.RESUME), listOf("panel"), 0))[0].cards
        assertEquals(3, recovered.size)
        s.setHidden(Parental.groupKey("panel", Kind.MOVIE, "Private"), "Private", false)

        // More than twenty show.
        for (i in 1..25) s.setPosition("panel|movie|m$i", "Film", 30, 60)
        assertEquals(29, w.home.homeRails(w.load(listOf(Home.RESUME), listOf("panel"), 0))[0].cards.size)
    }

    @Test fun anEpisodeOfASeriesTheCatalogLostNeedsARestore() {
        // Its category is unknown, so a locked or hidden category couldn't be checked.
        val w = World()
        w.app.store.setPosition("demo|episode|x1", "Lost Show S1 E1", 50, 600, s = "demo|series|zz", e = "S1 E1")
        w.app.cache.writeSeriesInfo("demo", "zz", SeriesInfo(seasons = listOf(Season(1, episodes = listOf(Episode("x1", 1))))))
        val cards = w.home.homeRails(w.load(listOf(Home.RESUME), listOf("demo"), 0))[0].cards
        assertTrue(cards.none { it.key == "demo|episode|x1" })
    }

    @Test fun restoredSeriesTakesItsNameAndPosterFromTheDetails() {
        val w = World()
        val s = w.app.store
        s.saveSource(Source(id = "panel", type = "xtream"))
        s.setPosition("panel|episode|92", "Show S1 E3", 50, 600, s = "panel|series|93", e = "S1 E3")
        fun card() = w.home.homeRails(w.load(listOf(Home.RESUME), listOf("panel"), 0))[0].cards.single { it.key == "panel|episode|92" }
        // Without details: the saved name without the episode label.
        assertEquals("Show", card().title)
        assertEquals("Show", card().series!!.name)
        w.app.cache.writeSeriesInfo("panel", "93", SeriesInfo(name = "The Show", poster = "http://img/show.jpg"))
        val c = card()
        assertEquals("The Show", c.title)
        assertEquals("http://img/show.jpg", c.image)
        assertEquals("http://img/show.jpg", c.series!!.poster)
    }

    @Test fun aRailIsResolvedAsFarAsItShows() {
        val w = World()
        val s = w.app.store
        val titles = DemoProvider.movies().flatMap { it.second }.map { it.id }
        // Oldest first: the catalog's movies, then far more saved titles the catalog no longer
        // lists than one round asks for, then two more of the catalog's on top.
        for (id in titles.drop(2)) s.toggleMyList("demo|movie|$id", id)
        for (i in 1..40) s.toggleMyList("demo|movie|gone-$i", "Gone $i")
        for (id in titles.take(2)) s.toggleMyList("demo|movie|$id", id)
        s.setHidden("demo|movie|${titles[0]}", "Hidden", true)
        val lists = w.home.requestLists(listOf(Home.MYLIST))
        val whole = runBlocking { w.resolver.load(lists, emptyList(), 0) }
        assertEquals(titles.size + 40, whole.lists.getValue(Home.MYLIST).size)

        for (limit in listOf(1, 2, 3, titles.size - 1, titles.size + 5)) {
            val part = runBlocking { w.resolver.load(lists, emptyList(), 0, mapOf(Home.MYLIST to limit), w.home::shows) }
            val entries = part.lists.getValue(Home.MYLIST)
            // The same cards as from the whole list, in the same order.
            assertEquals(
                "limit $limit",
                w.home.cards(Home.MYLIST, whole.lists[Home.MYLIST], limit).map { it.key },
                w.home.cards(Home.MYLIST, entries, limit).map { it.key },
            )
            // And nothing past the entry that fills the rail: the hidden title and the gone ones count for none.
            if (limit < titles.size - 1) {
                assertTrue("limit $limit", w.home.shows(Home.MYLIST, entries.last()))
                assertEquals("limit $limit", limit, entries.count { w.home.shows(Home.MYLIST, it) })
            } else {
                assertEquals("limit $limit", whole.lists.getValue(Home.MYLIST).size, entries.size)
            }
        }

        // A list without a limit beside one with: resolved whole.
        s.toggleFavorite("demo|live|d-l-1", "Demo News FHD")
        val both = runBlocking {
            w.resolver.load(w.home.requestLists(listOf(Home.MYLIST, Home.FAV_LIVE)), emptyList(), 0, mapOf(Home.MYLIST to 1), w.home::shows)
        }
        assertEquals(1, both.lists.getValue(Home.FAV_LIVE).size)
        assertEquals("demo|movie|${titles[1]}", both.lists.getValue(Home.MYLIST).last().entry.r)
    }

    @Test fun episodesOfSeveralSeriesAndAGroupHint() {
        val w = World()
        val s = w.app.store
        runBlocking { assertTrue(w.app.catalog.seriesInfo("demo", "d-s-2").isOk) }
        s.setPosition("demo|episode|d-e-5", "Meltdowns", 5, 15, s = "demo|series|d-s-1", e = "S2 E2")
        s.setPosition("demo|episode|d-e-2", "Escapes", 5, 15, s = "d-s-1", e = "S1 E2")
        s.setPosition("demo|episode|d-e-6", "Classic", 5, 15, s = "demo|series|d-s-2", e = "S1 E1")
        s.setPosition("demo|episode|lost", "Lost", 5, 15, s = "demo|series|nope", e = "S1 E1")
        val cards = w.home.homeRails(w.load(listOf(Home.RESUME), listOf("demo"), 0))[0].cards
        assertEquals(listOf("demo|episode|d-e-6", "demo|episode|d-e-2", "demo|episode|d-e-5"), cards.map { it.key })
        assertEquals(listOf("Open Movie Classics", "Chromecast Shorts", "Chromecast Shorts"), cards.map { it.title })
        assertEquals(listOf("For Bigger Escapes", "For Bigger Meltdowns"), cards.drop(1).map { it.episode!!.title })
        assertTrue(cards.all { it.group == "Demo series" })

        // A favourite resolves with the group its entry remembers, right or wrong.
        s.toggleFavorite("demo|live|d-l-7", "Kids", 2)
        s.toggleFavorite("demo|live|d-l-4", "Sports", 99)
        val favs = w.home.homeRails(w.load(listOf(Home.FAV_LIVE), listOf("demo"), 0))[1].cards
        assertEquals(listOf("Sports", "Kids"), favs.map { it.group })
        assertEquals(listOf(1, 2), favs.map { it.groupIndex })
    }

    @Test fun aRestoredTitleGoesOnceACategoryCouldHideIt() {
        // The cards may be built long after the load (Home shows its last load again at once).
        val w = World()
        val s = w.app.store
        s.saveSource(Source(id = "panel", type = "xtream"))
        s.setPosition("panel|movie|91", "Old film", 40, 600)
        s.setPosition("panel|episode|92", "Show S1 E3", 50, 600, s = "panel|series|93", e = "S1 E3")
        s.setPosition("demo|movie|d-m-3", "Sintel", 300, 600)
        val data = w.load(listOf(Home.RESUME), listOf("panel"), 0)
        assertEquals(3, w.home.homeRails(data)[0].cards.size)
        s.setHidden(Parental.groupKey("panel", Kind.MOVIE, "Private"), "Private", true)
        assertEquals(listOf("demo|movie|d-m-3", "panel|episode|92"), w.home.homeRails(data)[0].cards.map { it.key })
        s.setHidden(Parental.groupKey("panel", Kind.SERIES, "Private"), "Private", true)
        assertEquals(listOf("demo|movie|d-m-3"), w.home.homeRails(data)[0].cards.map { it.key })
    }

    @Test fun aStampStandsWhileNothingALoadReadsChanges() = runBlocking {
        val w = World()
        w.fill()
        val s = w.app.store
        fun stamp(tick: Int = 0, unlocked: Boolean = false) =
            w.resolver.stamp(s.changes.value.stamp, s.sourcesChanged.value, unlocked, tick, s.sources().map { it.id })
        val first = stamp()
        assertEquals(first, stamp())
        assertNotEquals(first, stamp(tick = 1))
        assertNotEquals(first, stamp(unlocked = true))

        // A Store write, whatever the section.
        s.setWatched("demo|movie|d-m-1", true)
        val afterWrite = stamp()
        assertNotEquals(first, afterWrite)
        assertTrue(first.showsUnder(afterWrite))

        // A catalog write: an on-demand category arriving, a sync.
        assertTrue(w.app.cache.updateMeta("demo") { it })
        val afterCatalog = stamp()
        assertNotEquals(afterWrite, afterCatalog)
        assertTrue(afterWrite.showsUnder(afterCatalog))
        assertTrue(w.app.catalog.sync("demo", force = true).isOk)
        val afterSync = stamp()
        assertNotEquals(afterCatalog, afterSync)

        // Another source, and Clear cache: the last load is not shown meanwhile.
        s.saveSource(Source(id = "panel", type = "xtream"))
        assertFalse(afterSync.showsUnder(stamp()))
        val before = stamp()
        w.app.catalog.clearAll()
        assertFalse(before.showsUnder(stamp()))
    }

    @Test fun detailsThatArriveLaterAskForALoad() = runBlocking {
        val w = World()
        val s = w.app.store
        s.saveSource(Source(id = "panel", type = "xtream"))
        s.setPosition("demo|movie|d-m-3", "Sintel", 300, 600)
        s.setPosition("demo|episode|d-e-5", "Meltdowns", 5, 15, s = "demo|series|d-s-1", e = "S2 E2")
        fun load() = w.load(listOf(Home.RESUME), listOf("demo"), 0)
        // Everything resolved: nothing to wait for.
        assertFalse(w.resolver.detailsArrived(load()))

        // An episode whose series info isn't cached: its card opens the series until the info is there.
        s.setPosition("demo|episode|d-e-6", "Classic", 5, 15, s = "demo|series|d-s-2", e = "S1 E1")
        s.setPosition("demo|episode|stray", "Stray", 5, 15, s = "demo|series|d-s-2", e = "S9 E9")
        var data = load()
        assertNull(data.lists.getValue(Home.RESUME).first { it.entry.r.endsWith("d-e-6") }.res!!.episode)
        assertFalse(w.resolver.detailsArrived(data))
        assertTrue(w.app.catalog.seriesInfo("demo", "d-s-2").isOk)
        assertTrue(w.resolver.detailsArrived(data))
        // Loaded again, only the episode the info doesn't list is without one: nothing more to come.
        data = load()
        assertFalse(w.resolver.detailsArrived(data))

        // Titles rebuilt from their saved entries.
        s.setPosition("panel|movie|91", "Old film", 40, 600)
        data = load()
        assertFalse(w.resolver.detailsArrived(data))
        w.app.cache.writeMovieInfo("panel", "91", MovieInfo(ext = "mkv"))
        assertTrue(w.resolver.detailsArrived(data))
        s.setPosition("panel|episode|92", "Show S1 E3", 50, 600, s = "panel|series|93", e = "S1 E3")
        data = load()
        assertFalse(w.resolver.detailsArrived(data))
        w.app.cache.writeSeriesInfo("panel", "93", SeriesInfo(name = "The Show", v = 1))
        assertTrue(w.resolver.detailsArrived(data))
        assertFalse(w.resolver.detailsArrived(load()))

        // An episode whose series the catalog dropped and that may not be rebuilt (not an Xtream
        // source) has no card with or without the info: cached info is no reason to load again.
        s.setPosition("demo|episode|d-x-1", "Dropped S1 E1", 5, 15, s = "demo|series|dropped", e = "S1 E1")
        w.app.cache.writeSeriesInfo("demo", "dropped", SeriesInfo(seasons = listOf(Season(1, episodes = listOf(Episode("d-x-1"))))))
        data = load()
        val dropped = data.lists.getValue(Home.RESUME).first { it.entry.r.endsWith("d-x-1") }
        assertNull(dropped.res!!.series)
        assertFalse(w.home.shows(Home.RESUME, dropped))
        assertFalse(w.resolver.detailsArrived(data))
    }

    /** Home's load as the app makes it, written to disk, and what a new process reads of it. */
    private fun World.restart(hero: Pair<String, HeroInfo>? = null): SavedHome? {
        val stamp = app.cache.homeStamp()
        val sources = app.store.sources().map { it.id }
        val data = runBlocking { resolver.load(home.requestLists(Home.homeLists), sources, 30, Home.railLimits, home::shows) }
        assertTrue(app.cache.writeHome(home.saved(data, sources, hero), stamp))
        return nextStart()
    }

    private fun World.nextStart(): SavedHome? = Cache(app.cache.root).also { it.readHome() }.home

    private fun World.firstRails(saved: SavedHome): Map<String, List<String>> =
        home.homeRails(home.fromSaved(saved)!!).associate { rail -> rail.id to rail.cards.map { it.key } }

    @Test fun theNextStartDrawsTheLastHome() {
        val w = World()
        w.fill()
        val before = w.homeRails()
        val hero = before[0].cards[0].key to HeroInfo(genre = "Short", plot = "A plot", backdrop = "http://img/b.jpg")
        val saved = w.restart(hero)!!
        val after = w.home.homeRails(w.home.fromSaved(saved)!!)
        for ((a, b) in before.zip(after)) {
            assertEquals(a.id, a.cards.map { listOf(it.key, it.title, it.subtitle, it.image, it.progress, it.group, it.quality) },
                b.cards.take(a.cards.size).map { listOf(it.key, it.title, it.subtitle, it.image, it.progress, it.group, it.quality) })
        }
        val card = Home.pickHero(after)!!.card
        assertEquals(hero, saved.heroKey to saved.hero)
        assertEquals(saved.heroKey, card.key)
        assertEquals(ids(w.home.heroActions(before[0].cards[0])), ids(w.home.heroActions(card)))
        assertEquals(w.home.heroMeta(before[0].cards[0], hero.second), w.home.heroMeta(card, saved.hero))

        // The Store's lists are those of now: a title watched since goes first, one removed is gone.
        w.app.store.setPosition("demo|movie|d-m-3", "Sintel", 400, 600)
        w.app.store.toggleMyList("demo|series|d-s-2", "Open Movie Classics")
        val rails = w.firstRails(saved)
        assertEquals(listOf("demo|movie|d-m-3", "demo|episode|d-e-5"), rails[Home.RESUME])
        assertEquals(emptyList<String>(), rails[Home.MYLIST])
    }

    @Test fun aSavedHomeShowsNothingLockedOrHiddenSince() {
        val w = World()
        w.fill()
        val saved = w.restart()!!
        val s = w.app.store
        assertTrue("demo|live|d-l-1" in w.firstRails(saved).getValue(Home.FAV_LIVE))
        s.setHidden("demo|live|d-l-1", "Demo News FHD", true)
        s.setHidden(Parental.groupKey("demo", Kind.SERIES, "Demo series"), "Demo series", true)
        w.app.parental.setPin("2468")
        s.setLocked(Parental.groupKey("demo", Kind.LIVE, "Sports"), "Sports", true)
        s.setLocked("demo|movie|d-m-3", "Sintel", true)
        val rails = w.firstRails(saved)
        assertEquals(listOf("demo|live|d-l-6"), rails[Home.FAV_LIVE])
        assertEquals("a locked category", emptyList<String>(), rails[Home.HISTORY])
        assertEquals("a locked film and an episode of a hidden category", emptyList<String>(), rails[Home.RESUME])
        assertEquals(emptyList<String>(), rails["recentSeries"])
        assertFalse("demo|movie|d-m-3" in rails.getValue("recentMovie"))

        // Saved with the PIN entered, read by a run in which it is not.
        assertTrue(w.app.parental.checkPin("2468"))
        val open = w.restart()!!
        assertTrue("demo|movie|d-m-3" in w.firstRails(open).getValue(Home.RESUME))
        w.app.parental.lock()
        assertFalse("demo|movie|d-m-3" in w.firstRails(open).values.flatten())

        // A title rebuilt without its category goes once one could hide it.
        s.saveSource(Source(id = "panel", type = "xtream"))
        w.app.parental.checkPin("2468")
        s.setPosition("panel|movie|91", "Old film", 40, 600)
        val rebuilt = w.restart()!!
        assertTrue("panel|movie|91" in w.firstRails(rebuilt).getValue(Home.RESUME))
        w.app.parental.lock()
        assertFalse("panel|movie|91" in w.firstRails(rebuilt).getValue(Home.RESUME))
    }

    @Test fun aSavedHomeGoesWithWhatItWasMadeFrom() = runBlocking {
        val w = World()
        w.fill()
        val saved = w.restart()!!
        // Another set of sources.
        w.app.store.saveSource(Source(id = "panel", type = "xtream"))
        assertNull(w.home.fromSaved(saved))
        w.app.store.deleteSource("panel")
        assertTrue(w.home.fromSaved(saved) != null)
        w.app.store.deleteSource("demo")
        assertNull(w.home.fromSaved(saved))
        assertTrue(w.app.catalog.forget("demo").isOk)
        assertNull("the removed source's titles leave the disk", w.nextStart())

        // Clear cache, and a load from before it that would be written after it.
        w.app.store.saveSource(demoSource())
        assertTrue(w.app.catalog.sync("demo", force = true).isOk)
        val again = w.restart()!!
        val stamp = w.app.cache.homeStamp()
        w.app.catalog.clearAll()
        assertNull(w.app.cache.home)
        assertNull(w.nextStart())
        assertFalse(w.app.cache.writeHome(again, stamp))
        assertNull(w.nextStart())
    }

    @Test fun aRenamedCategoryDropsTheSavedHome() {
        // Rules go by the category's name: a title saved under the old one would escape them.
        val w = World()
        fun commit(vararg names: String) {
            val sync = w.app.cache.beginSync("demo")
            sync.putGroups(Kind.MOVIE, names.map { Group(it, it) })
            assertTrue(sync.commit(Counts()))
        }
        commit("One", "Two")
        w.restart()
        commit("One", "Two", "Three")
        assertTrue("a category added takes nothing away", w.nextStart() != null)
        commit("One", "Private", "Three")
        assertNull(w.nextStart())
    }

    @Test fun aSavedHomeThatDoesNotReadIsNone() {
        val w = World()
        w.fill()
        assertNull("none yet", w.nextStart())
        val saved = w.restart()!!
        val file = java.io.File(w.app.cache.root, "home.json")
        val text = file.readText()
        for (bad in listOf("", text.take(text.length / 2), "\u0000".repeat(100), "[]")) {
            file.writeText(bad)
            assertNull(w.nextStart())
        }
        file.writeText(text.replaceFirst("\"v\":${SavedHome.FORMAT}", "\"v\":${SavedHome.FORMAT + 1}"))
        assertNull("another version's", w.nextStart())
        // The same content is not written again.
        file.writeText("kept")
        assertTrue(w.app.cache.writeHome(saved, w.app.cache.homeStamp()))
        assertEquals("kept", file.readText())
    }

    @Test fun aSavedHomeHoldsNoLoginAndNoStreamAddress() {
        val w = World()
        val s = w.app.store
        s.saveSource(Source(id = "p", type = "xtream", username = "usr1", password = "pwd1"))
        val head = StreamHeaders(userAgent = "secret-agent")
        val channel = Channel(
            "1", "News", logo = "http://host/logo.png?token=secret", url = "http://host/secret", headers = head, cmd = "secret",
            catchup = Catchup("append", "http://host/secret"), quality = "hd",
        )
        val film = Movie("2", "Film", poster = "http://host/pwd1/2.jpg", url = "http://host/secret", headers = head, cmd = "secret")
        val episode = Episode("4", 1, "Pilot", still = "http://secret@host/4.jpg", url = "http://host/secret", headers = head, cmd = "secret", mediaId = "secret")
        val show = Series("3", "Show", poster = "http://img/3.jpg")
        fun entry(kind: String, id: String) = Entry(r = "p|$kind|$id", n = "", p = 10, d = 100)
        val data = HomeLoad(
            lists = mapOf(
                Home.FAV_LIVE to listOf(Resolved(entry("live", "1"), HomeRes("p|live|1", Kind.LIVE, "p", "1", item = channel))),
                Home.RESUME to listOf(
                    Resolved(entry("movie", "2"), HomeRes("p|movie|2", Kind.MOVIE, "p", "2", item = film)),
                    Resolved(
                        entry("episode", "4"),
                        HomeRes("p|episode|4", Kind.EPISODE, "p", "4", episode = episode, seriesId = "3", series = show, season = 1, list = listOf(episode), index = 0),
                    ),
                ),
            ),
            recentMovies = listOf(RecentEntry("p", 0, "Films", film)),
        )
        val hero = "p|movie|2" to HeroInfo(plot = "A plot", backdrop = "http://host/usr1/b.jpg")
        assertTrue(w.app.cache.writeHome(w.home.saved(data, listOf("p"), hero), w.app.cache.homeStamp()))
        val text = java.io.File(w.app.cache.root, "home.json").readText()
        for (word in listOf("secret", "usr1", "pwd1")) assertFalse(word, word in text)
        for (word in listOf("News", "Film", "Pilot", "http://img/3.jpg", "A plot")) assertTrue(word, word in text)
    }

    @Test fun whatsOnShowsTheHeldGuideFirstThenAsksOneChannelAtATime() = runBlocking {
        fun card(source: String, id: String, list: String) =
            HomeCard("$source|live|$id", Kind.LIVE, source, id, list, HomeCard.CHANNEL, item = Channel(id, id))
        // 20 favourites, two of them in the history as well, and a channel of a source whose guide fails.
        val cards = (1..20).map { card("a", "c$it", Home.FAV_LIVE) } + card("a", "c3", Home.HISTORY) + card("a", "c20", Home.HISTORY) +
            card("a", "", Home.HISTORY) + card("b", "x", Home.HISTORY) + card("b", "y", Home.HISTORY)
        val lines = HashMap<String, MutableMap<String, NowEntry>>()
        val held = setOf("c2", "c19")
        val asked = ArrayList<List<String>>()
        val shown = ArrayList<Set<String>>()
        suspend fun round() = Home.whatsOn(
            cards, lines,
            guide = { source, channels, fetch ->
                if (fetch) asked.add(channels.map { it.id })
                when {
                    source == "b" -> null
                    fetch -> channels.associate { it.id to NowNext() }
                    else -> channels.filter { it.id in held }.associate { it.id to NowNext(Programme(0, Long.MAX_VALUE, "On")) }
                }
            },
            show = { _, ids -> shown.add(ids.toSet()) },
        )
        round()
        assertEquals("what the guide holds shows before anything is asked", listOf(setOf("c2"), setOf("c19")), shown.take(2))
        val rest = (1..20).map { "c$it" } - held
        assertEquals("each other channel once, in order, past the twelfth too", rest.map { listOf(it) }, asked)
        assertEquals(rest.map { setOf(it) }, shown.drop(2))
        // A channel without a guide counts as answered: a minute later nothing is asked.
        asked.clear()
        round()
        assertEquals(emptyList<List<String>>(), asked)
    }

    @Test fun recentSearches() {
        assertEquals(listOf("news", "bbc", "sky"), Home.pushRecent(listOf("bbc", "News", "sky"), "news ", 3))
        assertEquals(listOf("d", "a", "b"), Home.pushRecent(listOf("a", "b", "c"), "d", 3))
        assertEquals(listOf("a"), Home.pushRecent(listOf("a"), "  ", 3))
        val w = World()
        assertEquals(0, w.home.recentSearches().size)
        w.home.saveRecentSearch("Sintel")
        w.home.saveRecentSearch("bbc")
        w.home.saveRecentSearch("sintel")
        assertEquals(listOf("sintel", "bbc"), w.home.recentSearches())
        w.home.removeRecentSearch("bbc")
        assertEquals(listOf("sintel"), w.home.recentSearches())
        w.home.clearRecentSearches()
        assertEquals(0, w.home.recentSearches().size)
    }

    /** The search screen's flow, driven by hand as the screen drives it. */
    @Test fun searchFlow() {
        val w = World()
        val none: Outcome<List<ItemHit>> = Outcome.Ok(emptyList())
        var s = SearchFlow.onText(SearchUi(), "n")
        assertEquals("short", s.phase)
        s = SearchFlow.onText(s, "news")
        assertEquals(1, s.debounce)
        s = SearchFlow.start(s)
        val first = s.request
        assertEquals("searching", s.phase)
        // Covered and back: the interrupted search is asked again.
        s = SearchFlow.start(SearchFlow.hide(s))
        assertEquals(2, s.requests)
        assertTrue(s.request != 0 && s.request != first)
        // The old answer is ignored.
        s = SearchFlow.onResults(s, first, none, w.home)
        assertEquals("searching", s.phase)

        // An edit drops the search in flight at once, and its answer never gets the new text's label.
        val second = s.request
        s = SearchFlow.onText(s, "news hd")
        assertEquals(0, s.request)
        s = SearchFlow.onResults(s, second, none, w.home)
        assertEquals("", s.shownQuery)
        // Covered during the wait: coming back sends the latest text.
        s = SearchFlow.start(SearchFlow.hide(s))
        assertEquals("news hd", s.pending)
        s = SearchFlow.onResults(s, s.request, none, w.home)
        assertEquals("none", s.phase)
        assertEquals("news hd", s.shownQuery)
        // A finished search stays put.
        s = SearchFlow.start(SearchFlow.hide(s))
        assertEquals(3, s.requests)
        assertEquals(0, s.request)

        // A lost answer ends the wait; Play asks again.
        s = SearchFlow.start(SearchFlow.onText(s, "sports"))
        val lost = s.request
        s = SearchFlow.timeout(s)
        assertEquals("timeout", s.phase)
        assertEquals(0, s.request)
        s = SearchFlow.start(s)
        assertNotEquals(0, s.request)
        assertNotEquals(lost, s.request)

        // Series among the results: the line under the title counts each kind.
        val hits = listOf(
            ItemHit("s|live|a", Kind.LIVE, "Sports TV", "s", 0, "", Channel(id = "a", name = "Sports TV")),
            ItemHit("s|series|b", Kind.SERIES, "Sports Night", "s", 0, "", Series(id = "b", name = "Sports Night")),
        )
        s = SearchFlow.onResults(s, s.request, Outcome.Ok(hits), w.home)
        assertEquals("results", s.phase)
        assertEquals(2, s.count)
        assertEquals(listOf("searchLive" to 1, "searchSeries" to 1), s.breakdown)
        assertEquals("sports", s.shownQuery)

        // The index grew: the shown query runs again, its results stay meanwhile.
        val shown = s.rails
        s = SearchFlow.refresh(s)
        assertNotEquals(0, s.request)
        assertTrue(s.quiet)
        assertEquals("results", s.phase)
        assertEquals(shown, s.rails)
        assertEquals("one rerun at a time", s, SearchFlow.refresh(s))
        // A failed or lost rerun keeps what is shown.
        assertEquals(shown, SearchFlow.onResults(s, s.request, err(ErrorCode.NETWORK), w.home).rails)
        assertEquals("results", SearchFlow.timeout(s).phase)
        val more = hits + ItemHit("s|movie|c", Kind.MOVIE, "Sports Movie", "s", 0, "", Movie(id = "c", name = "Sports Movie"))
        s = SearchFlow.onResults(s, s.request, Outcome.Ok(more), w.home)
        assertEquals(3, s.count)
        assertTrue("the screen keeps focus on a result still listed", s.quiet)
        assertFalse(SearchFlow.onText(s, "sportsx").quiet)
        // Not while the text differs from the shown query, or nothing is shown.
        assertEquals(0, SearchFlow.refresh(SearchFlow.onText(s, "sportsx")).request)
        assertEquals(0, SearchFlow.refresh(SearchUi()).request)

        // An error clears the results.
        s = SearchFlow.start(SearchFlow.onText(s, "sport"))
        s = SearchFlow.onResults(s, s.request, err(ErrorCode.STORAGE), w.home)
        assertEquals("error", s.phase)
        assertEquals(ErrorCode.STORAGE, s.error)
        assertEquals(0, s.rails.size)
        assertEquals("prompt", SearchFlow.onText(s, " ").phase)
    }
}
