package com.philly.tsrustiptv.core

import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The read-time rules (contract B 6, criterion 5) in every list a screen reads: the wall's counts,
 * rails and their counts, every page, Continue watching, My List and the featured titles. Each
 * scenario checks the whole service with assertCountsMatchPages, so a count that disagrees with
 * what its list shows fails here, and ends with no request on the fake HTTP layer.
 */
class StreamingFilterTest {
    private val netflix = ServiceId.NETFLIX

    private class Setup(val app: TestApp, val small: StreamingFixtures.Small, val index: StreamingIndex)

    private fun setup(): Setup = runBlocking {
        val app = TestApp()
        val small = StreamingFixtures.small(app)
        val index = streamingIndexOf(app)
        index.refresh()
        Setup(app, small, index)
    }

    /** Every service with a digest checked whole; returns Netflix's titles by name. */
    private suspend fun Setup.checkAll(): Map<String, List<StreamingTitle>> {
        for (service in ServiceId.entries) index.assertCountsMatchPages(service)
        return index.pageAll(netflix, StreamingFiles.ORDER_ALL).groupBy { it.name }
    }

    private fun Setup.groupName(sourceId: String, kind: String, provider: String): String =
        app.cache.groups(sourceId, kind)!!.first { it.raw == provider || it.name == provider }.name

    private fun Setup.pin(mode: String) {
        app.parental.setPin("4826")
        app.store.setSetting("parentalMode", mode)
    }

    // ---- hiding ---------------------------------------------------------------------------------------

    @Test fun aHiddenGroupHidesOnlyTheTitlesNoOtherCategoryOffers() = runBlocking {
        val s = setup()
        val before = s.checkAll()
        assertTrue("Tessaly Drift" in before)
        val name = s.groupName("sa", Kind.MOVIE, "NETFLIX MOVIES")
        s.app.store.setHidden(Parental.groupKey("sa", Kind.MOVIE, name), name, true)

        val after = s.checkAll()
        assertFalse("its only copy sat there", "Tessaly Drift" in after)
        val velmor = after.getValue("Velmor Tide").single { it.kind == Kind.MOVIE }
        assertEquals("the Dolby Vision copy and the other source's remain", 2, velmor.copies)
        assertTrue(velmor.copy.ref in setOf(s.small.ref("velmorDv"), s.small.ref("velmorB")))
        assertEquals("the other source's copy", s.small.ref("quillanUs"), after.getValue("Quillan Rise").single().copy.ref)
        assertEquals(6, s.index.rails(netflix).movies)
        assertTrue(s.app.http.calls.isEmpty())
    }

    @Test fun aHiddenItemLeavesEveryListAndCount() = runBlocking {
        val s = setup()
        s.app.store.setHidden(s.small.ref("tessaly"), "Tessaly Drift", true)
        val after = s.checkAll()
        assertFalse("Tessaly Drift" in after)
        assertEquals(6, s.index.wall().tiles.first { it.service == netflix }.movies)
        assertTrue(s.app.http.calls.isEmpty())
    }

    @Test fun aMergedTitleWhosePreferredCopyIsHiddenShowsAnotherCopy() = runBlocking {
        val s = setup()
        val shown = s.checkAll().getValue("Velmor Tide").single { it.kind == Kind.MOVIE }
        s.app.store.setHidden(shown.copy.ref, "Velmor Tide", true)

        val after = s.checkAll().getValue("Velmor Tide").single { it.kind == Kind.MOVIE }
        assertTrue("another copy", after.copy.ref != shown.copy.ref)
        assertEquals(2, after.copies)
        assertEquals("the name and the place stay", shown.key, after.key)
        assertTrue("the poster is the copy's own", after.poster.endsWith("/${after.copy.id}.jpg"))
        assertEquals(7, s.index.rails(netflix).movies)

        // All three hidden: gone.
        for (label in listOf("velmor", "velmorDv", "velmorB")) s.app.store.setHidden(s.small.ref(label), "Velmor Tide", true)
        assertTrue(s.checkAll()["Velmor Tide"].orEmpty().none { it.kind == Kind.MOVIE })
        assertEquals(6, s.index.rails(netflix).movies)
        assertTrue(s.app.http.calls.isEmpty())
    }

    @Test fun aHiddenFacetGroupTakesItsTitlesOutOfThatRailOnly() = runBlocking {
        val s = setup()
        val dv = s.groupName("sa", Kind.MOVIE, "NETFLIX DOLBY VISION")
        s.app.store.setHidden(Parental.groupKey("sa", Kind.MOVIE, dv), dv, true)
        val velmor = s.checkAll().getValue("Velmor Tide").single { it.kind == Kind.MOVIE }
        assertEquals(2, velmor.copies)
        val uhd = s.index.pageAll(netflix, "facet-uhd").map { it.name }
        assertFalse("its 4K copy is hidden", "Velmor Tide" in uhd)
        assertTrue("Saltmere" in uhd)
        assertTrue(s.app.http.calls.isEmpty())
    }

    // ---- Hide mode --------------------------------------------------------------------------------------

    @Test fun hideModeTakesLockedGroupsAndTitlesOutUntilThePin() = runBlocking {
        val s = setup()
        s.pin("hide")
        val series = s.groupName("sa", Kind.SERIES, "NETFLIX  SERIES")
        s.app.store.setLocked(Parental.groupKey("sa", Kind.SERIES, series), series, true)
        s.app.store.setLocked(s.small.ref("tessaly"), "Tessaly Drift", true)
        s.app.store.setPosition(ref("sa", Kind.EPISODE, "e1"), "Harrow Fen S1 E1", 10, 100, s = s.small.ref("harrow"), e = "S1 E1")

        val hidden = s.checkAll()
        assertEquals(0, s.index.rails(netflix).series)
        assertFalse("Tessaly Drift" in hidden)
        assertEquals(6, s.index.wall().tiles.first { it.service == netflix }.movies)
        assertTrue(s.index.continueWatching(netflix).isEmpty())
        assertTrue(s.index.featured(netflix).none { it.kind == Kind.SERIES })

        assertTrue(s.app.parental.checkPin("4826"))
        val open = s.checkAll()
        assertTrue("Tessaly Drift" in open)
        assertEquals(2, s.index.rails(netflix).series)
        assertEquals(listOf("Harrow Fen"), s.index.continueWatching(netflix).map { it.title.name })
        assertTrue(open.values.flatten().none { it.locked })

        s.app.parental.lock()
        assertEquals(0, s.index.rails(netflix).series)
        assertTrue(s.app.http.calls.isEmpty())
    }

    @Test fun anAdultSwimGroupIsNotAutoLocked() = runBlocking {
        // The fixtures hold no adult-named service category; the one rule they can pin is that a
        // brand named Adult Swim is not one.
        val app = TestApp()
        StreamingFixtures.writeSource(
            app, "sc",
            movies = emptyList(),
            series = listOf(FixtureGroup(StreamingFixtures.category(Kind.SERIES, "NETFLIX ADULT-SWIM"), listOf(FixtureTitle("1", "Brindle Cove", added = 1_700_000_000)))),
        )
        val index = streamingIndexOf(app)
        index.refresh()
        app.parental.setPin("4826")
        app.store.setSetting("parentalMode", "hide")
        assertTrue(app.parental.autoLockAdult())
        assertEquals(listOf("Brindle Cove"), index.pageAll(netflix, StreamingFiles.ORDER_ALL).map { it.name })
        assertEquals(1, index.rails(netflix).series)
        assertTrue(app.http.calls.isEmpty())
    }

    // ---- Ask mode ---------------------------------------------------------------------------------------

    @Test fun askModeShowsALockedTitleWithNothingButItsPadlock() = runBlocking {
        val s = setup()
        s.pin("ask")
        s.app.store.setLocked(s.small.ref("velmorSeries"), "Velmor Tide", true)
        s.app.store.setPosition(ref("sa", Kind.EPISODE, "e1"), "Velmor Tide S1 E2", 300, 1200, s = s.small.ref("velmorSeries"), e = "S1 E2")
        s.app.store.toggleMyList(s.small.ref("velmorSeries"), "Velmor Tide")

        val all = s.index.pageAll(netflix, StreamingFiles.ORDER_ALL)
        val locked = all.single { it.locked }
        assertEquals(Kind.SERIES, locked.kind)
        assertEquals("", locked.name)
        assertEquals("", locked.year)
        assertEquals("", locked.poster)
        assertEquals("", locked.rating)
        assertEquals(0L, locked.added)
        assertNull(locked.badge)
        assertEquals("the PIN opens this copy", s.small.ref("velmorSeries"), locked.copy.ref)
        assertEquals("still counted", 2, s.index.rails(netflix).series)
        s.checkAll()
        assertTrue("never featured", s.index.featured(netflix).none { it.locked || it.key == locked.key })

        val cw = s.index.continueWatching(netflix).single()
        assertTrue(cw.title.locked)
        assertEquals(0f, cw.progress)
        assertEquals("", cw.label)
        assertEquals("", cw.title.name)
        assertEquals("the entry stays whole for resume", 300, cw.entry.p)
        assertTrue(s.index.myList(netflix).single().title.locked)

        assertTrue(s.app.parental.checkPin("4826"))
        val open = s.index.continueWatching(netflix).single()
        assertFalse(open.title.locked)
        assertEquals("Velmor Tide", open.title.name)
        assertEquals("S1 E2", open.label)
        assertEquals(0.25f, open.progress, 1e-6f)
        assertTrue(s.index.pageAll(netflix, StreamingFiles.ORDER_ALL).none { it.locked })
        assertTrue(s.app.http.calls.isEmpty())
    }

    @Test fun anUnlockedCopyWinsOverALockedOne() = runBlocking {
        val s = setup()
        s.pin("ask")
        s.app.store.setLocked(s.small.ref("velmor"), "Velmor Tide", true)
        s.app.store.setLocked(s.small.ref("velmorDv"), "Velmor Tide", true)
        val velmor = s.checkAll().getValue("Velmor Tide").single { it.kind == Kind.MOVIE }
        assertFalse(velmor.locked)
        assertEquals(s.small.ref("velmorB"), velmor.copy.ref)
        assertEquals("Velmor Tide", velmor.name)

        // A locked group: its copies count as locked too.
        val name = s.groupName("sb", Kind.MOVIE, "NETFLIX MOVIES")
        s.app.store.setLocked(Parental.groupKey("sb", Kind.MOVIE, name), name, true)
        val all = s.checkAll().values.flatten()
        assertTrue(all.single { it.kind == Kind.MOVIE && it.copy.ref in setOf(s.small.ref("velmor"), s.small.ref("velmorDv"), s.small.ref("velmorB")) }.locked)
        assertTrue(s.app.http.calls.isEmpty())
    }

    // ---- the featured title behind hidden heads ----------------------------------------------------------

    /**
     * Netflix with 70 newer, better-rated titles in `ahead` and 20 older ones in NETFLIX MOVIES
     * (dated and rated, or neither so that only the all order holds them), every one with a poster.
     */
    private fun featuredSetup(ahead: String, olderDated: Boolean = true): Pair<TestApp, StreamingIndex> = runBlocking {
        val app = TestApp()
        fun titles(from: Int, count: Int, added: Long, rating: String) = (0 until count).map { i ->
            val n = (from + i).toLong()
            FixtureTitle("t${from + i}", StreamingFixtures.title(n), rating = rating, added = if (added > 0) added + n else 0, poster = "https://img.example/sc/$n.jpg")
        }
        StreamingFixtures.writeSource(
            app, "sc",
            movies = listOf(
                FixtureGroup(StreamingFixtures.category(Kind.MOVIE, ahead), titles(1000, 70, 1_700_100_000, "9.1")),
                FixtureGroup(
                    StreamingFixtures.category(Kind.MOVIE, "NETFLIX MOVIES"),
                    if (olderDated) titles(2000, 20, 1_600_000_000, "5.2") else titles(2000, 20, 0, ""),
                ),
            ),
        )
        val index = streamingIndexOf(app)
        index.refresh()
        app to index
    }

    private suspend fun StreamingIndex.assertFeaturedFromTheOlder(app: TestApp, why: String) {
        val featured = featured(netflix)
        assertEquals(why, 8, featured.size)
        assertTrue(why, featured.all { !it.locked && it.poster.isNotEmpty() && it.copy.id.startsWith("t2") })
        assertEquals(why, featured.map { it.key }.distinct(), featured.map { it.key })
        assertCountsMatchPages(netflix)
        assertTrue(app.http.calls.isEmpty())
    }

    @Test fun aServiceWhoseNewestAndBestRatedTitlesAreOutStillHasAFeaturedTitle() = runBlocking {
        // Under the default English setting, GR - NETFLIX is out.
        val (english, index) = featuredSetup("GR - NETFLIX")
        assertEquals(20, index.rails(netflix).movies)
        index.assertFeaturedFromTheOlder(english, "the language rule")
        english.store.setSetting("groupLanguage", "all")
        assertTrue("every title is in under all", index.featured(netflix).all { it.copy.id.startsWith("t1") })

        // A locked category in Ask mode (listed behind the padlock) and in Hide mode (not listed).
        for (mode in listOf("ask", "hide")) {
            val (app, locked) = featuredSetup("NETFLIX KIDS")
            app.parental.setPin("4826")
            app.store.setSetting("parentalMode", mode)
            app.store.setLocked(Parental.groupKey("sc", Kind.MOVIE, "NETFLIX KIDS"), "NETFLIX KIDS", true)
            assertEquals(mode, if (mode == "ask") 90 else 20, locked.rails(netflix).movies)
            locked.assertFeaturedFromTheOlder(app, mode)
        }

        // The older titles have no date and no rating: only the all order holds them.
        val (app, undated) = featuredSetup("GR - NETFLIX", olderDated = false)
        undated.assertFeaturedFromTheOlder(app, "found in all")
    }

    @Test fun featuredStopsReadingAfterItsBudget() = runBlocking {
        // 700 hidden titles ahead of the visible ones: past the 600 entries featured examines.
        val app = TestApp()
        val hidden = (0 until 700).map { FixtureTitle("h$it", StreamingFixtures.title(it.toLong()), rating = "9", added = 1_700_100_000L + it) }
        StreamingFixtures.writeSource(
            app, "sc",
            movies = listOf(
                FixtureGroup(StreamingFixtures.category(Kind.MOVIE, "GR - NETFLIX"), hidden),
                FixtureGroup(StreamingFixtures.category(Kind.MOVIE, "NETFLIX MOVIES"), listOf(FixtureTitle("v1", "Wendrel Moor", rating = "2", added = 1_600_000_000))),
            ),
        )
        val index = streamingIndexOf(app)
        index.refresh()
        assertEquals(1, index.rails(netflix).movies)
        assertTrue("the budget holds, and an empty featured spot is the designed fallback", index.featured(netflix).isEmpty())
        assertTrue(app.http.calls.isEmpty())
    }

    // ---- a saved entry's own copy ------------------------------------------------------------------------

    /**
     * The small catalog plus a third source "sc" whose copies merge with titles of "sa" and "sb":
     * Harrow Fen in NETFLIX  SERIES and Velmor Tide in NETFLIX MOVIES. Saved entries point at sc's
     * copies, so the title always has another, unlocked copy that a list shows.
     */
    private class OwnSetup(val s: Setup, val series: String, val film: String, val episode: String, val seriesGroup: String)

    private fun ownSetup(): OwnSetup = runBlocking {
        val app = TestApp()
        val small = StreamingFixtures.small(app)
        StreamingFixtures.writeSource(
            app, "sc",
            movies = listOf(FixtureGroup(StreamingFixtures.category(Kind.MOVIE, "NETFLIX MOVIES"), listOf(FixtureTitle("v9", "Velmor Tide (2019)", rating = "7.0", added = 1_700_000_060, poster = "https://img.example/sc/v9.jpg")))),
            series = listOf(FixtureGroup(StreamingFixtures.category(Kind.SERIES, "NETFLIX  SERIES"), listOf(FixtureTitle("h9", "Harrow Fen", added = 1_700_001_150, poster = "https://img.example/sc/h9.jpg")))),
        )
        val index = streamingIndexOf(app)
        index.refresh()
        val s = Setup(app, small, index)
        val o = OwnSetup(s, ref("sc", Kind.SERIES, "h9"), ref("sc", Kind.MOVIE, "v9"), ref("sc", Kind.EPISODE, "e9"), s.groupName("sc", Kind.SERIES, "NETFLIX  SERIES"))
        // Both titles hold sc's copy beside the others.
        assertEquals(2, s.checkAll().getValue("Harrow Fen").single().copies)
        app.store.setPosition(o.episode, "Harrow Fen S2 E5", 500, 1000, s = o.series, e = "S2 E5")
        app.store.toggleMyList(o.film, "Velmor Tide")
        o
    }

    private fun OwnSetup.assertOpen(cw: SavedTitle) {
        assertFalse(cw.title.locked)
        assertEquals("Harrow Fen", cw.title.name)
        assertEquals("S2 E5", cw.label)
        assertEquals(0.5f, cw.progress, 1e-6f)
        assertEquals("the copy the position belongs to", series, cw.title.copy.ref)
    }

    @Test fun aSavedEntryWhoseOwnCopyIsLockedIsLockedWhateverOtherCopiesTheTitleHas() = runBlocking {
        val o = ownSetup()
        val s = o.s
        s.pin("ask")
        assertEquals("no lock yet", 1, s.index.continueWatching(netflix).size)
        o.assertOpen(s.index.continueWatching(netflix).single())

        // sc's series category is locked; sa's copy of the title is not.
        s.app.store.setLocked(Parental.groupKey("sc", Kind.SERIES, o.seriesGroup), o.seriesGroup, true)
        s.app.store.setLocked(o.film, "Velmor Tide", true)
        val lists = s.checkAll()
        assertFalse("the lists show the other copy, unlocked", lists.getValue("Harrow Fen").single().locked)
        assertFalse(lists.getValue("Velmor Tide").single { it.kind == Kind.MOVIE }.locked)

        val cw = s.index.continueWatching(netflix).single()
        assertTrue("the entry's own copy is locked", cw.title.locked)
        assertEquals(0f, cw.progress)
        assertEquals("", cw.label)
        assertEquals("", cw.title.name)
        assertEquals("", cw.title.poster)
        assertEquals("the PIN opens the entry's own copy", o.series, cw.title.copy.ref)
        assertEquals("and checks its group", o.seriesGroup, cw.title.copy.groupName)
        assertTrue("the PIN is asked for that copy", s.app.parental.needsPin(cw.title.copy.ref, cw.title.copy.groupName))
        assertEquals("the entry stays whole for resume", 500, cw.entry.p)

        val mine = s.index.myList(netflix).single()
        assertTrue(mine.title.locked)
        assertEquals(o.film, mine.title.copy.ref)
        assertEquals("", mine.title.name)

        assertTrue(s.app.parental.checkPin("4826"))
        o.assertOpen(s.index.continueWatching(netflix).single())
        assertEquals("Velmor Tide", s.index.myList(netflix).single().title.name)

        // A lock on the episode itself locks the entry too, as Home's resume row does.
        s.app.parental.lock()
        s.app.store.setLocked(Parental.groupKey("sc", Kind.SERIES, o.seriesGroup), o.seriesGroup, false)
        assertFalse(s.index.continueWatching(netflix).single().title.locked)
        s.app.store.setLocked(o.episode, "Harrow Fen S2 E5", true)
        val byEpisode = s.index.continueWatching(netflix).single()
        assertTrue(byEpisode.title.locked)
        assertEquals("", byEpisode.label)
        assertTrue(s.app.http.calls.isEmpty())
    }

    @Test fun aSavedEntryWhoseOwnCopyIsHideLockedOrHiddenIsLeftOut() = runBlocking {
        val o = ownSetup()
        val s = o.s
        s.pin("hide")
        s.app.store.setLocked(Parental.groupKey("sc", Kind.SERIES, o.seriesGroup), o.seriesGroup, true)
        s.app.store.setLocked(o.film, "Velmor Tide", true)
        val lists = s.checkAll()
        assertTrue("the title stays listed through sa's copy", "Harrow Fen" in lists)
        assertTrue(s.app.parental.isHidden(o.episode, o.seriesGroup))
        assertTrue("Home leaves the entry out, and so does the service", s.index.continueWatching(netflix).isEmpty())
        assertTrue(s.index.myList(netflix).isEmpty())
        assertTrue(s.app.parental.checkPin("4826"))
        o.assertOpen(s.index.continueWatching(netflix).single())
        assertEquals(1, s.index.myList(netflix).size)

        // Hidden by hand, with no PIN: the episode, the series, or the series' category.
        s.app.parental.clearPin()
        s.app.store.setLocked(Parental.groupKey("sc", Kind.SERIES, o.seriesGroup), o.seriesGroup, false)
        s.app.store.setLocked(o.film, "Velmor Tide", false)
        for ((key, name) in listOf(o.episode to "Harrow Fen S2 E5", o.series to "Harrow Fen", Parental.groupKey("sc", Kind.SERIES, o.seriesGroup) to o.seriesGroup)) {
            s.app.store.setHidden(key, name, true)
            assertTrue("hidden: the entry leaves", s.index.continueWatching(netflix).isEmpty())
            assertEquals("the title does not", 1, s.index.pageAll(netflix, StreamingFiles.ORDER_ALL_SERIES).count { it.name == "Harrow Fen" })
            s.app.store.setHidden(key, name, false)
            o.assertOpen(s.index.continueWatching(netflix).single())
        }
        s.app.store.setHidden(o.film, "Velmor Tide", true)
        assertTrue(s.index.myList(netflix).isEmpty())

        // A hidden entry is not a card, so an older entry of the same title still shows.
        s.app.store.setPosition(s.small.ref("velmorB"), "Velmor Tide (2019)", 600, 6000)
        s.app.store.setPosition(o.film, "Velmor Tide (2019)", 100, 6000)
        val film = s.index.continueWatching(netflix).single { it.title.kind == Kind.MOVIE }
        assertEquals(s.small.ref("velmorB"), film.entry.r)
        assertEquals(0.1f, film.progress, 1e-6f)
        assertTrue(s.app.http.calls.isEmpty())
    }

    @Test fun aSavedEntryMatchedByNameAsksTheRulesAboutItsOwnCategory() = runBlocking {
        val app = TestApp()
        StreamingFixtures.small(app)
        val long = "Zorvanel Quintessa Marrowind Hallowmere (2004)"
        StreamingFixtures.writeSource(
            app, "sd",
            movies = listOf(
                FixtureGroup(StreamingFixtures.category(Kind.MOVIE, "NETFLIX MOVIES"), listOf(FixtureTitle("n1", long, added = 1_700_005_000))),
                FixtureGroup(StreamingFixtures.category(Kind.MOVIE, "IR - PERSIAN SUB/DUB"), listOf(FixtureTitle("p1", long))),
            ),
        )
        val index = streamingIndexOf(app)
        index.refresh()
        val s = Setup(app, StreamingFixtures.Small(listOf("sa", "sb"), emptyMap()), index)
        val saved = ref("sd", Kind.MOVIE, "p1")
        val persian = s.groupName("sd", Kind.MOVIE, "IR - PERSIAN SUB/DUB")
        app.store.setPosition(saved, long, 700, 7000)
        assertEquals(1, index.continueWatching(netflix).size)

        s.pin("ask")
        app.store.setLocked(Parental.groupKey("sd", Kind.MOVIE, persian), persian, true)
        val cw = index.continueWatching(netflix).single()
        assertTrue("the saved copy's own category is locked", cw.title.locked)
        assertEquals(0f, cw.progress)
        assertEquals(saved, cw.title.copy.ref)
        assertEquals(persian, cw.title.copy.groupName)
        assertEquals("p1", index.resolve(cw.title.copy)?.id)

        app.store.setSetting("parentalMode", "hide")
        assertTrue(index.continueWatching(netflix).isEmpty())
        assertTrue(app.parental.checkPin("4826"))
        assertEquals("Zorvanel Quintessa Marrowind Hallowmere", index.continueWatching(netflix).single().title.name)
        assertTrue(app.http.calls.isEmpty())
    }

    // ---- the language rule -----------------------------------------------------------------------------

    @Test fun englishOnlyHidesForeignCategoriesAndTitlesAndKeepsViaplay() = runBlocking {
        val s = setup()
        val english = s.checkAll()
        assertFalse("GR - NETFLIX is out", "Kelaros Night" in english)
        assertTrue("a DE - title inside NETFLIX MOVIES is out", english.keys.none { it.contains("Brennhal") })
        val wall = s.index.wall()
        val viaplay = wall.tiles.single { it.service == ServiceId.VIAPLAY }
        assertEquals(1, viaplay.movies)
        assertEquals(1, viaplay.series)
        s.index.assertCountsMatchPages(ServiceId.VIAPLAY)

        s.app.store.setSetting("groupLanguage", "all")
        val all = s.checkAll()
        assertTrue("Kelaros Night" in all)
        assertTrue(all.keys.any { it.contains("Brennhal") })
        assertEquals(9, s.index.rails(netflix).movies)
        assertEquals(2 + 9, s.index.wall().tiles.first { it.service == netflix }.let { it.movies + it.series })
        assertTrue(s.app.http.calls.isEmpty())
    }

    // ---- hidden services ---------------------------------------------------------------------------------

    @Test fun aHiddenServiceLeavesTheWallButItsScreenStillAnswers() = runBlocking {
        val s = setup()
        s.app.store.setSetting(ReadRules.HIDDEN_SERVICES, JsonArray(listOf(JsonPrimitive("netflix"), JsonPrimitive("no-such-service"))))
        val wall = s.index.wall()
        assertTrue(wall.tiles.none { it.service == netflix })
        assertTrue(wall.tiles.isNotEmpty())
        assertEquals(7, s.index.rails(netflix).movies)
        assertTrue(s.index.featured(netflix).isNotEmpty())

        // Anything but an array hides nothing.
        s.app.store.setSetting(ReadRules.HIDDEN_SERVICES, JsonObject(emptyMap()))
        assertTrue(s.index.wall().tiles.any { it.service == netflix })
        s.app.store.setSetting(ReadRules.HIDDEN_SERVICES, JsonPrimitive("netflix"))
        assertTrue(s.index.wall().tiles.any { it.service == netflix })
        assertTrue(s.app.http.calls.isEmpty())
    }

    // ---- a large catalog under every rule at once -------------------------------------------------------

    @Test fun countsAndPagesAgreeUnderEveryRuleOnALargeCatalog() = runBlocking {
        val app = TestApp()
        StreamingFixtures.large(app, sources = 2, perSource = 2_000, groups = 20, bigGroup = 400)
        val index = streamingIndexOf(app)
        index.refresh()
        // Hide a group, and a spread of items across every service.
        val movies = app.cache.groups("big0", Kind.MOVIE)!!
        val g = StreamingGroups.matched(movies, Kind.MOVIE).first().group
        app.store.setHidden(Parental.groupKey("big0", Kind.MOVIE, g.name), g.name, true)
        for (kind in listOf(Kind.MOVIE, Kind.SERIES)) {
            for (m in StreamingGroups.matched(app.cache.groups("big1", kind)!!, kind)) {
                app.cache.items("big1", kind, m.group.index)!!.filterIndexed { i, _ -> i % 9 == 0 }.forEach { item ->
                    app.store.setHidden(ref("big1", kind, item.id), item.name, true)
                }
            }
        }
        // Hide mode locks on top, and an Ask-mode pass after it.
        app.parental.setPin("4826")
        app.store.setSetting("parentalMode", "hide")
        for (m in StreamingGroups.matched(app.cache.groups("big0", Kind.SERIES)!!, Kind.SERIES).take(1)) {
            app.store.setLocked(Parental.groupKey("big0", Kind.SERIES, m.group.name), m.group.name, true)
        }
        for (service in ServiceId.entries) index.assertCountsMatchPages(service)
        app.store.setSetting("parentalMode", "ask")
        for (service in ServiceId.entries) index.assertCountsMatchPages(service)
        app.store.setSetting("groupLanguage", "all")
        for (service in ServiceId.entries) index.assertCountsMatchPages(service)
        assertTrue(app.http.calls.isEmpty())
    }

    // ---- service categories with an adult name, locked by the name alone ---------------------------------

    /**
     * A source whose service categories include three that the parental rules lock by their name
     * alone (Parental.isAdultGroup, with autoLockAdult on by default). No fixture holds one, so these
     * three names are invented for this test only (orchestrator's ruling 23), shaped like the
     * account's own category names:
     * - "NETFLIX MOVIES XXX": Netflix, adult token "xxx";
     * - "NETFLIX SERIES ADULTS" followed by the provider's superscript 4K marks: Netflix with the uhd
     *   facet read from the raw name, adult token "adults" in the cleaned name;
     * - "HBO MAX (18+)": HBO Max, adult token "18+"; HBO Max has no other category here, so its tile
     *   lives or dies by this one.
     * Beside them, fixture categories: NETFLIX MOVIES and NETFLIX  SERIES (ordinary), and NETFLIX
     * ADULT-SWIM (the brand the rule lets through). Every title is invented. The adult-only titles
     * are the newest, best rated ones with posters, so a leak puts them first in New, Top and the
     * featured set, where a test cannot miss it.
     */
    private class AdultSetup(val app: TestApp, val index: StreamingIndex, val refs: Map<String, String>) {
        fun ref(label: String): String = refs.getValue(label)

        /** The titles of the adult categories that no ordinary category also offers. */
        val adultOnly: Set<String> get() = setOf(ref("varnish"), ref("kestrel"), ref("morrow"), ref("thessin"))

        /** Their names: none of them may appear anywhere before the PIN. */
        val adultNames = listOf("Varnish Lowe", "Kestrel Mire", "Morrow Vane", "Thessin Gale")
    }

    private val adultMovies = "NETFLIX MOVIES XXX"
    private val adultSeriesRaw = "NETFLIX SERIES ADULTS ⁴ᴷ ³⁸⁴⁰ᴾ"
    private val adultSeries = "NETFLIX SERIES ADULTS"
    private val adultHbo = "HBO MAX (18+)"

    private fun adultSetup(): AdultSetup = runBlocking {
        val app = TestApp()
        val m = Kind.MOVIE
        val s = Kind.SERIES
        val refs = LinkedHashMap<String, String>()
        fun t(kind: String, label: String, id: String, name: String, rating: String, added: Long): FixtureTitle {
            refs[label] = ref("xa", kind, id)
            return FixtureTitle(id, name, rating = rating, added = added, poster = "https://img.example/xa/$id.jpg")
        }
        StreamingFixtures.writeSource(
            app, "xa",
            movies = listOf(
                FixtureGroup(StreamingFixtures.category(m, "NETFLIX MOVIES"), listOf(
                    t(m, "ombrel", "1", "Ombrel Quay", "6.2", 1_700_000_100),
                    t(m, "saffrin", "2", "Saffrin Hollow", "6.4", 1_700_000_200),
                )),
                FixtureGroup(adultMovies, listOf(
                    t(m, "varnish", "11", "Varnish Lowe", "9.6", 1_790_000_000),
                    t(m, "kestrel", "12", "Kestrel Mire (2021)", "9.4", 1_790_000_100),
                    t(m, "saffrinAdult", "13", "Saffrin Hollow", "9.9", 1_790_000_200),
                ), id = "adult-movies"),
                FixtureGroup(adultHbo, listOf(t(m, "thessin", "21", "Thessin Gale", "9.8", 1_790_000_300)), id = "adult-hbo"),
            ),
            series = listOf(
                FixtureGroup(StreamingFixtures.category(s, "NETFLIX  SERIES"), listOf(t(s, "brockwell", "101", "Brockwell Fen", "7.0", 1_700_001_000))),
                FixtureGroup(adultSeriesRaw, listOf(t(s, "morrow", "111", "Morrow Vane", "9.7", 1_790_001_000)), id = "adult-series"),
                FixtureGroup(StreamingFixtures.category(s, "NETFLIX ADULT-SWIM"), listOf(t(s, "pell", "121", "Pell Harrow", "7.1", 1_700_001_100))),
            ),
            type = "xtream",
        )
        // A panel address, so the featured gate has somewhere to ask once a title is no longer locked.
        app.store.updateSource("xa") { it.copy(server = "http://panel.example:8080", username = "demo", password = "secret") }
        app.http.fail("panel.example")
        val index = streamingIndexOf(app)
        index.refresh()
        AdultSetup(app, index, refs)
    }

    /** The invented names say what the test needs: the service they feed, and a lock by name alone. */
    @Test fun theInventedAdultCategoriesAreServiceCategoriesLockedByName() {
        val cases = listOf(
            Triple(adultMovies, Kind.MOVIE, ServiceId.NETFLIX),
            Triple(adultSeriesRaw, Kind.SERIES, ServiceId.NETFLIX),
            Triple(adultHbo, Kind.MOVIE, ServiceId.HBO_MAX),
        )
        for ((raw, kind, service) in cases) {
            val match = ServiceDetect.category(raw, cleanLabel(raw), null, kind)
            assertEquals(raw, service, match?.service)
            assertTrue("in the English scope, so only the parental rule can take it out", ServiceLanguage.inEnglishScope(match!!.lang))
            assertTrue(raw, Parental.isAdultGroup(cleanLabel(raw)))
        }
        assertEquals(adultSeries, cleanLabel(adultSeriesRaw))
        assertTrue("the provider's 4K marks still count", ServiceFacet.UHD in ServiceDetect.category(adultSeriesRaw, adultSeries, null, Kind.SERIES)!!.facets)
        assertFalse("the brand is not an adult name", Parental.isAdultGroup("NETFLIX ADULT-SWIM"))
    }

    /** Every list a screen can read for a service, page by page: orders, rails, saved lists, featured. */
    private suspend fun AdultSetup.everyList(service: ServiceId): List<StreamingTitle> {
        val out = ArrayList<StreamingTitle>()
        val orders = linkedSetOf(StreamingFiles.ORDER_ALL, StreamingFiles.ORDER_ALL_MOVIES, StreamingFiles.ORDER_ALL_SERIES, ServiceRows.NEW, ServiceRows.TOP, "facet-uhd")
        index.rails(service).rails.mapTo(orders) { it.spec.id }
        for (order in orders) out += index.pageAll(service, order, limit = 3)
        // One page as large as a screen may ask, too: a cut at a page boundary must not change a rule.
        out += index.page(service, StreamingFiles.ORDER_ALL, 0, STREAMING_PAGE_MAX).titles
        out += index.continueWatching(service).map { it.title }
        out += index.myList(service).map { it.title }
        out += index.featured(service)
        return out
    }

    /** Nothing of a locked title is in any field a screen could draw: no name, year, poster, rating, date or badge. */
    private fun assertBlank(t: StreamingTitle) {
        assertTrue(t.locked)
        assertEquals("", t.name)
        assertEquals("", t.year)
        assertEquals("", t.poster)
        assertEquals("", t.rating)
        assertEquals(0L, t.added)
        assertNull(t.badge)
    }

    private fun AdultSetup.pin(mode: String) {
        app.parental.setPin("4826")
        app.store.setSetting("parentalMode", mode)
    }

    private fun AdultSetup.saveEntries() {
        app.store.setPosition(ref("kestrel"), "Kestrel Mire", 300, 1200)
        app.store.setPosition(ref("xa", Kind.EPISODE, "e1"), "Morrow Vane S1 E3", 600, 2400, s = ref("morrow"), e = "S1 E3")
        app.store.setPosition(ref("ombrel"), "Ombrel Quay", 100, 1000)
        app.store.toggleMyList(ref("varnish"), "Varnish Lowe")
        app.store.toggleMyList(ref("thessin"), "Thessin Gale")
        // Saved from the adult category, but the title is also in an ordinary one.
        app.store.toggleMyList(ref("saffrinAdult"), "Saffrin Hollow")
    }

    @Test fun askModeLocksAnAdultServiceCategoryByItsNameInEveryList() = runBlocking {
        val s = adultSetup()
        s.saveEntries()
        s.pin("ask")
        assertTrue(s.app.parental.autoLockAdult())
        assertTrue("no lock set by hand: the name alone does it", s.app.store.keys(Store.LOCKS).isEmpty())

        for (service in ServiceId.entries) s.index.assertCountsMatchPages(service)
        val netflixAll = s.everyList(netflix)
        val hboAll = s.everyList(ServiceId.HBO_MAX)
        // The My List entry saved from the adult category is locked by its own copy (amended B 5).
        val lockedCopies = s.adultOnly + s.ref("saffrinAdult")
        for (t in netflixAll + hboAll) {
            assertFalse("no adult name before the PIN: ${t.name}", t.name in s.adultNames)
            if (t.copy.ref in lockedCopies) assertBlank(t) else assertFalse("${t.name} is not locked", t.locked)
        }
        // Every adult-only title is still listed, behind the padlock, with the copy the PIN opens.
        val shown = (netflixAll + hboAll).filter { it.locked }.map { it.copy.ref }.toSet()
        assertEquals(lockedCopies, shown)
        val morrow = netflixAll.first { it.copy.ref == s.ref("morrow") }
        assertEquals(Kind.SERIES, morrow.kind)
        assertEquals(adultSeries, morrow.copy.groupName)
        // Ask mode keeps them counted: the padlocks are titles of the service.
        assertEquals(4, s.index.rails(netflix).movies)
        assertEquals(3, s.index.rails(netflix).series)
        assertEquals(1, s.index.wall().tiles.single { it.service == ServiceId.HBO_MAX }.movies)

        // A title also offered by an ordinary category shows through that copy, with its name.
        val saffrin = netflixAll.filter { it.copy.ref == s.ref("saffrin") }
        assertTrue(saffrin.isNotEmpty())
        assertTrue(saffrin.all { !it.locked && it.name == "Saffrin Hollow" && it.copies == 2 })
        assertTrue("never shown through the adult copy", netflixAll.none { !it.locked && it.copy.ref == s.ref("saffrinAdult") })
        // The Adult Swim exemption still holds beside it.
        assertTrue(netflixAll.any { it.name == "Pell Harrow" && !it.locked })

        // Never featured, though they are the newest and best rated.
        val featured = s.index.featured(netflix) + s.index.featured(ServiceId.HBO_MAX)
        assertTrue(featured.isNotEmpty())
        assertTrue(featured.none { it.locked || it.copy.ref in s.adultOnly })

        // Saved entries: padlocks with no progress and no label; the entry stays whole for resume.
        val cw = s.index.continueWatching(netflix)
        assertEquals(listOf(s.ref("kestrel"), s.ref("morrow"), s.ref("ombrel")).toSet(), cw.map { it.title.copy.ref }.toSet())
        for (entry in cw.filter { it.title.copy.ref in s.adultOnly }) {
            assertBlank(entry.title)
            assertEquals(0f, entry.progress)
            assertEquals("", entry.label)
        }
        assertEquals(300, cw.single { it.title.copy.ref == s.ref("kestrel") }.entry.p)
        val list = s.index.myList(netflix)
        assertBlank(list.single { it.title.copy.ref == s.ref("varnish") }.title)
        // Saved from the adult category: its own copy is locked, so the entry is, though the title
        // is also in an ordinary category that the lists show unlocked.
        val fromAdult = list.single { it.entry.r == s.ref("saffrinAdult") }
        assertBlank(fromAdult.title)
        assertEquals("the PIN opens the copy it was saved from", s.ref("saffrinAdult"), fromAdult.title.copy.ref)
        assertBlank(s.index.myList(ServiceId.HBO_MAX).single().title)

        // A locked title asks the provider for nothing, after a rest or not.
        val gate = FeaturedDetails(s.app.catalog, s.app.cache, s.app.parental, s.app.store, restMs = 0)
        for (t in (netflixAll + hboAll).filter { it.locked }.distinctBy { it.key }) {
            assertNull(gate.cached(t))
            assertNull(gate.afterRest(t))
        }
        assertTrue(s.app.http.calls.isEmpty())
        val heldLocked = netflixAll.first { it.copy.ref == s.ref("varnish") }

        // servicesOf names a service only; a padlocked title keeps its look.
        assertEquals(listOf(netflix), s.index.servicesOf(s.ref("varnish")))
        assertEquals(listOf(ServiceId.HBO_MAX), s.index.servicesOf(s.ref("thessin")))

        // After the PIN they show, with their names.
        assertTrue(s.app.parental.checkPin("4826"))
        for (service in ServiceId.entries) s.index.assertCountsMatchPages(service)
        val open = s.everyList(netflix) + s.everyList(ServiceId.HBO_MAX)
        assertTrue(open.none { it.locked })
        assertTrue(open.map { it.name }.containsAll(s.adultNames))
        val kestrel = s.index.continueWatching(netflix).single { it.title.copy.ref == s.ref("kestrel") }
        assertEquals("Kestrel Mire", kestrel.title.name)
        assertEquals(0.25f, kestrel.progress, 1e-6f)
        assertEquals("S1 E3", s.index.continueWatching(netflix).single { it.title.copy.ref == s.ref("morrow") }.label)
        // A screen still holding the padlocked title from before the PIN asks nothing for it: it
        // reloads on parental.unlocked and asks for the title it gets then.
        assertNull(gate.afterRest(heldLocked))
        assertTrue(s.app.http.calls.isEmpty())

        // The control for the gate above: an unlocked title of this panel source does ask.
        XtreamProvider.retryDelayMs = 0
        val now = open.first { it.copy.ref == s.ref("varnish") }
        gate.afterRest(now)
        assertTrue("the gate asks once the title is open", s.app.http.calls.isNotEmpty())

        // The session ends: locked again.
        s.app.parental.lock()
        assertTrue(s.everyList(netflix).filter { it.copy.ref in s.adultOnly }.all { it.locked && it.name.isEmpty() })
    }

    @Test fun hideModeTakesAnAdultServiceCategoryOutOfEveryListByItsName() = runBlocking {
        val s = adultSetup()
        s.saveEntries()
        s.pin("hide")
        assertTrue("no lock set by hand: the name alone does it", s.app.store.keys(Store.LOCKS).isEmpty())

        for (service in ServiceId.entries) s.index.assertCountsMatchPages(service)
        val netflixAll = s.everyList(netflix)
        assertTrue(netflixAll.none { it.locked })
        assertTrue("absent, not padlocked", netflixAll.none { it.copy.ref in s.adultOnly || it.name in s.adultNames })
        assertEquals(setOf("Ombrel Quay", "Saffrin Hollow", "Brockwell Fen", "Pell Harrow"), netflixAll.map { it.name }.toSet())
        assertEquals(2, s.index.rails(netflix).movies)
        assertEquals(2, s.index.rails(netflix).series)
        val tile = s.index.wall().tiles.single { it.service == netflix }
        assertEquals(2, tile.movies)
        assertEquals(2, tile.series)

        // The merged title stays, from its ordinary copy only.
        val saffrin = netflixAll.first { it.name == "Saffrin Hollow" }
        assertEquals(s.ref("saffrin"), saffrin.copy.ref)
        assertEquals(1, saffrin.copies)
        assertTrue("the Adult Swim exemption", "Pell Harrow" in netflixAll.map { it.name })
        assertTrue("no uhd rail fed by the adult series", s.index.pageAll(netflix, "facet-uhd").isEmpty())

        // HBO Max had only the adult category: its tile goes, and its screen is empty.
        assertTrue(s.index.wall().tiles.none { it.service == ServiceId.HBO_MAX })
        val hbo = s.index.rails(ServiceId.HBO_MAX)
        assertTrue(hbo.empty)
        assertTrue(s.everyList(ServiceId.HBO_MAX).isEmpty())

        // Saved entries of adult-only titles are gone; a title also offered elsewhere stays.
        assertEquals(listOf("Ombrel Quay"), s.index.continueWatching(netflix).map { it.title.name })
        // Saved from the adult category: its own copy is out, so the entry is too (amended B 5),
        // although the title stays listed through its ordinary copy.
        assertTrue(s.index.myList(netflix).isEmpty())
        assertTrue(s.index.featured(netflix).none { it.copy.ref in s.adultOnly })

        // servicesOf: a title absent from every list belongs to no service while it is hidden.
        for (r in s.adultOnly) assertTrue(r, s.index.servicesOf(r).isEmpty())
        assertTrue("its adult copy is out", s.index.servicesOf(s.ref("saffrinAdult")).isEmpty())
        assertEquals(listOf(netflix), s.index.servicesOf(s.ref("saffrin")))

        // After the PIN they come back, and the counts follow.
        assertTrue(s.app.parental.checkPin("4826"))
        for (service in ServiceId.entries) s.index.assertCountsMatchPages(service)
        assertEquals(4, s.index.rails(netflix).movies)
        assertEquals(3, s.index.rails(netflix).series)
        assertEquals(1, s.index.wall().tiles.single { it.service == ServiceId.HBO_MAX }.movies)
        assertEquals(listOf(netflix), s.index.servicesOf(s.ref("varnish")))
        assertTrue(s.everyList(netflix).map { it.name }.containsAll(listOf("Varnish Lowe", "Kestrel Mire", "Morrow Vane")))

        // Locked again, and then with auto-lock off: the name was the only thing locking them.
        s.app.parental.lock()
        assertEquals(2, s.index.rails(netflix).movies)
        s.app.store.setSetting("autoLockAdult", false)
        for (service in ServiceId.entries) s.index.assertCountsMatchPages(service)
        assertEquals(4, s.index.rails(netflix).movies)
        assertTrue(s.app.http.calls.isEmpty())
    }
}
