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
}
