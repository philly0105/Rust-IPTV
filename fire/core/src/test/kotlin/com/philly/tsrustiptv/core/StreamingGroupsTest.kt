package com.philly.tsrustiptv.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * StreamingGroups over the account's real category lists, stored the way a sync stores them
 * (putGroups cleans the name and keeps the provider's in `raw`): which categories feed a service,
 * with which facets, and which of them Streaming shows under each Categories setting (contract B 4.3,
 * A 2.4).
 */
class StreamingGroupsTest {
    /** Both fixture lists written through a sync, so every group carries the raw name it would on a TV. */
    private fun stored(): Map<String, List<Group>> {
        val app = TestApp()
        val w = app.cache.beginSync("fx")
        val out = HashMap<String, List<Group>>()
        for (kind in listOf(Kind.MOVIE, Kind.SERIES)) {
            val names = StreamingFixtures.categoryNames(kind)
            out[kind] = w.putGroups(kind, names.mapIndexed { i, n -> Group("$i", n, 0, kind) })
        }
        assertTrue(w.commit(Counts()))
        return out
    }

    private fun matchOf(groups: List<Group>, kind: String, rawName: String): ServiceMatch? {
        val g = groups.first { (it.raw ?: it.name) == rawName }
        return StreamingGroups.matched(listOf(g), kind).singleOrNull()?.match
    }

    @Test fun everyMatchedGroupIsWhatDetectionSaysOfItsRawName() {
        for ((kind, groups) in stored()) {
            val matched = StreamingGroups.matched(groups, kind)
            assertTrue("$kind lists feed some service", matched.isNotEmpty())
            val expected = groups.mapNotNull { g -> ServiceDetect.category(g.raw, g.name, g.is4k, kind)?.let { g.index to it } }
            assertEquals(expected, matched.map { it.group.index to it.match })
            // Groups come back in list order, as the build and the relay pass both expect.
            assertEquals(matched.map { it.group.index }.sorted(), matched.map { it.group.index })
        }
    }

    @Test fun facetsComeFromTheProviderName() {
        val groups = stored()
        val movies = groups.getValue(Kind.MOVIE)
        val dv = matchOf(movies, Kind.MOVIE, "NETFLIX MOVIES ⁴ᴷ ³⁸⁴⁰ᴾ ᴰᵒˡᵇʸ ⱽᶦˢᶦᵒⁿ")!!
        assertEquals(ServiceId.NETFLIX, dv.service)
        assertTrue("4K from the raw name", ServiceFacet.UHD in dv.facets)
        assertTrue("Dolby Vision survives only in the raw name", ServiceFacet.DOLBY_VISION in dv.facets)

        // A groups file written before `raw` existed: the cleaned name and is4k only.
        val old = movies.first { it.raw == "NETFLIX MOVIES ⁴ᴷ ³⁸⁴⁰ᴾ ᴰᵒˡᵇʸ ⱽᶦˢᶦᵒⁿ" }.copy(raw = null)
        val oldMatch = StreamingGroups.matched(listOf(old), Kind.MOVIE).single().match
        assertEquals(ServiceId.NETFLIX, oldMatch.service)
        assertTrue(ServiceFacet.UHD in oldMatch.facets)
        assertFalse(ServiceFacet.DOLBY_VISION in oldMatch.facets)

        val audio = matchOf(groups.getValue(Kind.SERIES), Kind.SERIES, "NETFLIX SERIES ᴰᴼᴸᴮʸ ᴬᵁᴰᴵᴼ")!!
        assertTrue(ServiceFacet.DOLBY_AUDIO in audio.facets)

        val kids = matchOf(movies, Kind.MOVIE, "NETFLIX KIDS")!!
        assertEquals(listOf(ServiceFacet.KIDS), kids.facets.toList())
    }

    @Test fun brandsFeedDisneyAndLookAlikesFeedNothing() {
        val groups = stored()
        val movies = groups.getValue(Kind.MOVIE)
        val marvel = matchOf(movies, Kind.MOVIE, "MARVEL MOVIES (MULTI)")!!
        assertEquals(ServiceId.DISNEY_PLUS, marvel.service)
        assertTrue(marvel.brandOnly)
        assertTrue(ServiceFacet.MARVEL in marvel.facets)
        assertNull(matchOf(movies, Kind.MOVIE, "DE - MARVEL VS DC"))
        assertNull(matchOf(movies, Kind.MOVIE, "PARAMOUNT PICTURES"))
        assertNull(matchOf(groups.getValue(Kind.SERIES), Kind.SERIES, "NETHERLANDS SKY SHOWTIME"))
        assertNull(matchOf(movies, Kind.MOVIE, "IR - PERSIAN SUB/DUB"))
        assertEquals(ServiceId.SHOWTIME, matchOf(groups.getValue(Kind.SERIES), Kind.SERIES, "SHOWTIME")!!.service)
    }

    @Test fun languageRuleUnderEnglishAndAll() {
        val groups = stored()
        val viaplayMovies = matchOf(groups.getValue(Kind.MOVIE), Kind.MOVIE, "VIAPLAY MOVIES")!!
        val viaplaySeries = matchOf(groups.getValue(Kind.SERIES), Kind.SERIES, "VIAPLAY SERIES")!!
        val netflix = matchOf(groups.getValue(Kind.MOVIE), Kind.MOVIE, "NETFLIX MOVIES")!!
        // Not in the account's lists; one of the exported desktop cases.
        val georgian = ServiceDetect.match("[GE] NETFLIX")
        assertNotNull(georgian)
        georgian!!
        val turkish = matchOf(groups.getValue(Kind.SERIES), Kind.SERIES, "TURKISH NETFLIX")!!

        // Viaplay's own categories count as shown, so its tile survives English only.
        assertTrue(StreamingGroups.shown(viaplayMovies.lang, "english"))
        assertTrue(StreamingGroups.shown(viaplaySeries.lang, "english"))
        assertTrue(StreamingGroups.shown(netflix.lang, "english"))
        assertFalse(StreamingGroups.shown(georgian.lang, "english"))
        assertFalse(StreamingGroups.shown(turkish.lang, "english"))
        for (m in listOf(viaplayMovies, viaplaySeries, netflix, georgian, turkish)) {
            assertTrue("every category is in under all", StreamingGroups.shown(m.lang, "all"))
        }
        val mena = matchOf(groups.getValue(Kind.SERIES), Kind.SERIES, "DISCOVERY+ SERIES MENA")!!
        assertTrue("ruling 3", StreamingGroups.shown(mena.lang, "english"))
    }
}
