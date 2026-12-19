package com.philly.tsrustiptv.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The row rules of a service page (contract A section 5) with invented counts and titles: each
 * threshold one below and at its value, rail membership, and the section order of every look.
 * Ids are written as literals here because they are a wire format shared with part B's order files.
 */
class ServiceRowsTest {
    private fun counts(
        movies: Int = 0,
        series: Int = 0,
        rated: Int = 0,
        facets: Map<ServiceFacet, Int> = emptyMap(),
    ) = RailCounts(datedMovies = movies, datedSeries = series, rated = rated, facets = facets)

    private fun ids(service: ServiceId, c: RailCounts) = ServiceRows.rails(service, c).map { it.id }

    private fun title(
        kind: String = Kind.MOVIE,
        added: Long = 0,
        rating: Double? = null,
        vararg facets: ServiceFacet,
    ) = RailTitle(kind, added, rating, facets.fold(FacetSet.EMPTY) { s, f -> s + f })

    private fun rail(service: ServiceId, id: String, c: RailCounts): RailSpec =
        ServiceRows.rails(service, c).single { it.id == id }

    /** Counts that open every catalogue rail but the facets. */
    private val full = counts(movies = 40, series = 30, rated = 50)

    // Limits and constants -------------------------------------------------------------------------

    @Test
    fun limitsMatchTheDesktop() {
        assertEquals(30, ServiceRows.ROW_LIMIT)
        assertEquals(10, ServiceRows.NUMBERED_LIMIT)
        assertEquals(10, ServiceRows.TOP_ROW_MIN)
        assertEquals(6, ServiceRows.FACET_ROW_MIN)
        assertEquals(1, ServiceRows.BRAND_ROW_MIN)
    }

    @Test
    fun rowFacetsAreEveryFacetButTheThreeEncodingMarks() {
        assertEquals(
            listOf(
                "kids", "docs", "reality", "anime", "stand-up", "asia", "music", "sports", "podcast",
                "adult-animation", "uhd", "marvel", "star-wars", "pixar", "nat-geo",
            ),
            ServiceRows.ROW_FACETS.map { it.id },
        )
        assertEquals(
            setOf(ServiceFacet.DOLBY_VISION, ServiceFacet.DOLBY_AUDIO, ServiceFacet.HEVC),
            ServiceFacet.entries.toSet() - ServiceRows.ROW_FACETS.toSet(),
        )
    }

    // Thresholds -----------------------------------------------------------------------------------

    @Test
    fun topNeedsTenRatedTitles() {
        assertFalse("top" in ids(ServiceId.NETFLIX, counts(movies = 1, rated = 9)))
        assertTrue("top" in ids(ServiceId.NETFLIX, counts(movies = 1, rated = 10)))
        // Rating alone opens Top rated: a catalog with ratings and no dates still gets it.
        assertEquals(listOf("top"), ids(ServiceId.HULU, counts(rated = 10)))
    }

    @Test
    fun aFacetNeedsSixTitles() {
        for (facet in ServiceRows.ROW_FACETS.filterNot { it.isBrand }) {
            for (service in ServiceId.entries) {
                assertFalse("$service $facet at 5", "facet-${facet.id}" in ids(service, counts(facets = mapOf(facet to 5))))
                assertTrue("$service $facet at 6", "facet-${facet.id}" in ids(service, counts(facets = mapOf(facet to 6))))
            }
        }
    }

    @Test
    fun brandsOnDisneyPlusNeedOneTitle() {
        for (brand in ServiceFacet.BRANDS) {
            assertEquals(emptyList<String>(), ids(ServiceId.DISNEY_PLUS, counts(facets = mapOf(brand to 0))))
            assertEquals(listOf("facet-${brand.id}"), ids(ServiceId.DISNEY_PLUS, counts(facets = mapOf(brand to 1))))
        }
    }

    @Test
    fun brandsElsewhereNeedSixTitlesLikeAnyFacet() {
        for (service in ServiceId.entries - ServiceId.DISNEY_PLUS) {
            for (brand in ServiceFacet.BRANDS) {
                // One Star Wars title gives Netflix no rail.
                assertEquals("$service $brand at 1", emptyList<String>(), ids(service, counts(facets = mapOf(brand to 1))))
                assertEquals("$service $brand at 5", emptyList<String>(), ids(service, counts(facets = mapOf(brand to 5))))
                assertEquals("$service $brand at 6", listOf("facet-${brand.id}"), ids(service, counts(facets = mapOf(brand to 6))))
            }
        }
    }

    @Test
    fun newRailsNeedDatedTitles() {
        assertEquals(emptyList<String>(), ids(ServiceId.NETFLIX, counts()))
        assertEquals(listOf("new"), ids(ServiceId.NETFLIX, counts(movies = 1)))
        assertEquals(listOf("new"), ids(ServiceId.NETFLIX, counts(series = 1)))
        // New series and New movies come as a pair, only when both kinds have a date.
        assertEquals(listOf("new", "new-series", "new-movies"), ids(ServiceId.NETFLIX, counts(movies = 1, series = 1)))
    }

    @Test
    fun railsComeInCoreOrderWithTheirKindsAndSorts() {
        val c = counts(movies = 3, series = 4, rated = 12, facets = mapOf(ServiceFacet.KIDS to 7))
        assertEquals(
            listOf(
                RailSpec("new", null, null, RowSort.ADDED),
                RailSpec("top", null, null, RowSort.RATING),
                RailSpec("new-series", Kind.SERIES, null, RowSort.ADDED),
                RailSpec("new-movies", Kind.MOVIE, null, RowSort.ADDED),
                RailSpec("facet-kids", null, ServiceFacet.KIDS, RowSort.ADDED),
            ),
            ServiceRows.rails(ServiceId.PEACOCK, c),
        )
    }

    @Test
    fun facetRailsSortByCountWithTiesInRowFacetOrder() {
        val c = counts(
            facets = mapOf(
                ServiceFacet.UHD to 20,
                ServiceFacet.KIDS to 8,
                ServiceFacet.SPORTS to 40,
                ServiceFacet.ANIME to 8,
                ServiceFacet.DOCS to 8,
                ServiceFacet.MUSIC to 5,
            ),
        )
        // kids, docs and anime tie at 8 and keep ROW_FACETS order; music is under the threshold.
        assertEquals(
            listOf("facet-sports", "facet-uhd", "facet-kids", "facet-docs", "facet-anime"),
            ids(ServiceId.CRUNCHYROLL, c),
        )
    }

    @Test
    fun disneyBrandsSortAmongTheFacetsByCount() {
        val c = counts(facets = mapOf(ServiceFacet.KIDS to 9, ServiceFacet.MARVEL to 12, ServiceFacet.NAT_GEO to 1, ServiceFacet.PIXAR to 9))
        assertEquals(
            listOf("facet-marvel", "facet-kids", "facet-pixar", "facet-nat-geo"),
            ids(ServiceId.DISNEY_PLUS, c),
        )
    }

    @Test
    fun noEncodingRailAndNoOrderOrYearRailEverComesBack() {
        val every = ServiceFacet.entries.associateWith { 1000 }
        for (service in ServiceId.entries) {
            val got = ids(service, counts(movies = 1000, series = 1000, rated = 1000, facets = every))
            assertEquals("$service has every rail", 4 + ServiceRows.ROW_FACETS.size, got.size)
            for (absent in listOf("facet-hevc", "facet-dolby-audio", "facet-dolby-vision", "all", "all-movies", "all-series")) {
                assertFalse("$service $absent", absent in got)
            }
            assertTrue("$service year rail", got.none { it.startsWith("year-") })
            assertEquals("$service duplicate ids", got.size, got.toSet().size)
        }
    }

    @Test
    fun missingAndNegativeCountsOpenNothing() {
        val c = counts(movies = -1, series = -1, rated = -5, facets = mapOf(ServiceFacet.KIDS to -9))
        assertEquals(emptyList<String>(), ids(ServiceId.NETFLIX, c))
    }

    // Membership -----------------------------------------------------------------------------------

    @Test
    fun dolbyVisionCountsAsFourK() {
        val dv = FacetSet.EMPTY + ServiceFacet.DOLBY_VISION
        assertTrue(ServiceRows.hasFacet(dv, ServiceFacet.UHD))
        assertTrue(ServiceRows.hasFacet(dv, ServiceFacet.DOLBY_VISION))
        assertFalse(ServiceRows.hasFacet(FacetSet.EMPTY + ServiceFacet.UHD, ServiceFacet.DOLBY_VISION))
        assertFalse(ServiceRows.hasFacet(FacetSet.EMPTY + ServiceFacet.HEVC, ServiceFacet.UHD))
        assertFalse(ServiceRows.hasFacet(FacetSet.EMPTY, ServiceFacet.KIDS))
        val uhd = rail(ServiceId.NETFLIX, "facet-uhd", counts(facets = mapOf(ServiceFacet.UHD to 6)))
        assertTrue(ServiceRows.inRail(uhd, title(Kind.MOVIE, 0, null, ServiceFacet.DOLBY_VISION)))
        assertFalse(ServiceRows.inRail(uhd, title(Kind.MOVIE, 5, 8.0, ServiceFacet.HEVC)))
    }

    @Test
    fun newRailsNeedADateAndTopNeedsARating() {
        val r = ServiceRows.rails(ServiceId.NETFLIX, full).associateBy { it.id }
        val datedMovie = title(Kind.MOVIE, added = 1_700_000_000)
        val datedSeries = title(Kind.SERIES, added = 1_700_000_000)
        val undatedMovie = title(Kind.MOVIE, added = 0, rating = 7.1)
        assertTrue(ServiceRows.inRail(r.getValue("new"), datedMovie))
        assertTrue(ServiceRows.inRail(r.getValue("new"), datedSeries))
        assertFalse(ServiceRows.inRail(r.getValue("new"), undatedMovie))

        assertTrue(ServiceRows.inRail(r.getValue("new-movies"), datedMovie))
        assertFalse(ServiceRows.inRail(r.getValue("new-movies"), datedSeries))
        assertFalse(ServiceRows.inRail(r.getValue("new-movies"), undatedMovie))
        assertTrue(ServiceRows.inRail(r.getValue("new-series"), datedSeries))
        assertFalse(ServiceRows.inRail(r.getValue("new-series"), datedMovie))

        assertTrue(ServiceRows.inRail(r.getValue("top"), undatedMovie))
        assertTrue(ServiceRows.inRail(r.getValue("top"), title(Kind.SERIES, rating = 0.1)))
        assertFalse(ServiceRows.inRail(r.getValue("top"), datedMovie))
    }

    @Test
    fun anM3uTitleShowsInFacetRailsOnly() {
        // M3U carries no added date and no rating.
        val m3u = title(Kind.MOVIE, added = 0, rating = null, ServiceFacet.KIDS, ServiceFacet.UHD)
        val c = full.copy(facets = mapOf(ServiceFacet.KIDS to 6, ServiceFacet.UHD to 6))
        val got = ServiceRows.rails(ServiceId.NETFLIX, c).filter { ServiceRows.inRail(it, m3u) }.map { it.id }
        assertEquals(setOf("facet-kids", "facet-uhd"), got.toSet())
    }

    @Test
    fun aFacetRailTakesBothKindsAndOnlyItsFacet() {
        val kids = rail(ServiceId.HULU, "facet-kids", counts(facets = mapOf(ServiceFacet.KIDS to 6)))
        assertNull(kids.kind)
        assertTrue(ServiceRows.inRail(kids, title(Kind.MOVIE, 1, null, ServiceFacet.KIDS)))
        assertTrue(ServiceRows.inRail(kids, title(Kind.SERIES, 0, null, ServiceFacet.KIDS, ServiceFacet.ASIA)))
        assertFalse(ServiceRows.inRail(kids, title(Kind.SERIES, 1, 9.0, ServiceFacet.DOCS)))
    }

    // Sections -------------------------------------------------------------------------------------

    /** Every catalogue rail: New, Top, both kinds and two facet rails, kids ahead of uhd by count. */
    private fun everyRail(service: ServiceId): List<RailSpec> =
        ServiceRows.rails(service, full.copy(facets = mapOf(ServiceFacet.KIDS to 9, ServiceFacet.UHD to 7)))

    private fun sectionIds(service: ServiceId) = ServiceRows.sections(service, everyRail(service)).map { it.id }

    @Test
    fun sectionsFollowEachLook() {
        val base = listOf("continue", "my-list", "new", "top", "new-series", "new-movies", "facet-kids", "facet-uhd")
        val want = mapOf(
            ServiceId.NETFLIX to listOf("continue", "new", "top", "my-list", "new-series", "new-movies", "facet-kids", "facet-uhd"),
            ServiceId.DISNEY_PLUS to base,
            ServiceId.APPLE_TV_PLUS to base,
            ServiceId.PRIME_VIDEO to listOf("continue", "my-list", "new-movies", "top", "new-series", "new", "facet-kids", "facet-uhd"),
            ServiceId.HBO_MAX to listOf("continue", "my-list", "new", "top", "new-series", "new-movies", "facet-kids", "facet-uhd"),
            ServiceId.HULU to listOf("continue", "my-list", "new", "new-series", "new-movies", "top", "facet-kids", "facet-uhd"),
            ServiceId.PARAMOUNT_PLUS to listOf("continue", "my-list", "new", "new-series", "top", "new-movies", "facet-kids", "facet-uhd"),
            ServiceId.PEACOCK to base,
            ServiceId.SHOWTIME to listOf("continue", "my-list", "new-series", "top", "new-movies", "new", "facet-kids", "facet-uhd"),
            ServiceId.DISCOVERY_PLUS to listOf("continue", "my-list", "new-series", "new", "facet-kids", "facet-uhd", "top", "new-movies"),
            ServiceId.CRUNCHYROLL to base,
            ServiceId.VIAPLAY to base,
        )
        assertEquals(ServiceId.entries.toSet(), want.keys)
        for ((service, ids) in want) assertEquals(service.id, ids, sectionIds(service))
    }

    @Test
    fun disneyBrandRailsBecomeOneBrandsSectionFirst() {
        val c = full.copy(
            facets = mapOf(
                ServiceFacet.KIDS to 9, ServiceFacet.PIXAR to 3, ServiceFacet.MARVEL to 30,
                ServiceFacet.STAR_WARS to 3, ServiceFacet.NAT_GEO to 1,
            ),
        )
        val rails = ServiceRows.rails(ServiceId.DISNEY_PLUS, c)
        val sections = ServiceRows.sections(ServiceId.DISNEY_PLUS, rails)
        assertEquals(
            listOf("brands", "continue", "my-list", "new", "top", "new-series", "new-movies", "facet-kids"),
            sections.map { it.id },
        )
        val brands = sections.first()
        assertNull(brands.rail)
        assertFalse(brands.numbered)
        // One tile per brand, in rail order (count first, then ROW_FACETS order on ties).
        assertEquals(
            listOf("facet-marvel", "facet-star-wars", "facet-pixar", "facet-nat-geo"),
            brands.brands.map { it.id },
        )
        assertEquals(listOf("Marvel", "Star Wars", "Pixar", "National Geographic"), brands.brands.map { it.facet!!.brandName })
        assertTrue(sections.drop(1).all { it.brands.isEmpty() })
    }

    @Test
    fun disneyWithoutBrandsHasNoBrandsSection() {
        assertFalse("brands" in sectionIds(ServiceId.DISNEY_PLUS))
        assertEquals(listOf("continue", "my-list"), ServiceRows.sections(ServiceId.DISNEY_PLUS, emptyList()).map { it.id })
    }

    @Test
    fun brandRailsElsewhereStayOrdinaryRails() {
        val c = counts(movies = 1, facets = mapOf(ServiceFacet.STAR_WARS to 6))
        val sections = ServiceRows.sections(ServiceId.NETFLIX, ServiceRows.rails(ServiceId.NETFLIX, c))
        assertEquals(listOf("continue", "new", "my-list", "facet-star-wars"), sections.map { it.id })
        assertTrue(sections.none { it.id == "brands" })
        assertEquals(ServiceFacet.STAR_WARS, sections.last().rail!!.facet)
    }

    @Test
    fun continueAndMyListAreAlwaysThere() {
        for (service in ServiceId.entries) {
            val got = ServiceRows.sections(service, emptyList())
            assertEquals(service.id, setOf("continue", "my-list"), got.map { it.id }.toSet())
            assertTrue(got.all { it.rail == null && !it.numbered && it.brands.isEmpty() })
        }
    }

    @Test
    fun railSectionsCarryTheirSpec() {
        for (service in ServiceId.entries) {
            val rails = everyRail(service)
            val bySection = ServiceRows.sections(service, rails).mapNotNull { it.rail }
            assertEquals(service.id, rails.toSet(), bySection.toSet())
            for (s in ServiceRows.sections(service, rails)) if (s.rail != null) assertEquals(s.id, s.rail!!.id)
        }
    }

    @Test
    fun onlyTopIsNumberedAndOnlyInFourLooks() {
        val numbered = setOf(ServiceId.NETFLIX, ServiceId.APPLE_TV_PLUS, ServiceId.PRIME_VIDEO, ServiceId.HBO_MAX)
        for (service in ServiceId.entries) {
            assertEquals(service.id, service in numbered, ServiceRows.layout(service).numberedTop)
            val got = ServiceRows.sections(service, everyRail(service)).filter { it.numbered }.map { it.id }
            assertEquals(service.id, if (service in numbered) listOf("top") else emptyList<String>(), got)
        }
    }

    @Test
    fun layoutsAreTheDesktopTable() {
        val want = mapOf(
            ServiceId.NETFLIX to listOf("continue", "new", "top", "my-list", "new-series", "new-movies", "facet-"),
            ServiceId.DISNEY_PLUS to listOf("brands", "continue", "my-list"),
            ServiceId.APPLE_TV_PLUS to emptyList(),
            ServiceId.PRIME_VIDEO to listOf("new-movies", "top", "new-series", "new", "facet-", "year-"),
            ServiceId.HBO_MAX to listOf("new", "top"),
            ServiceId.HULU to listOf("new", "new-series", "new-movies", "top"),
            ServiceId.PARAMOUNT_PLUS to listOf("new", "new-series", "top", "new-movies"),
            ServiceId.PEACOCK to emptyList(),
            ServiceId.SHOWTIME to listOf("new-series", "top", "new-movies", "new", "facet-", "year-"),
            ServiceId.DISCOVERY_PLUS to listOf("new-series", "new", "facet-", "top", "new-movies"),
            ServiceId.CRUNCHYROLL to emptyList(),
            ServiceId.VIAPLAY to emptyList(),
        )
        for ((service, order) in want) assertEquals(service.id, order, ServiceRows.layout(service).rowOrder)
    }

    @Test
    fun rowOrderEntriesAreKnownIdsOrPrefixes() {
        val known = setOf("continue", "my-list", "brands", "new", "top", "new-series", "new-movies") +
            ServiceRows.ROW_FACETS.map { "facet-${it.id}" }
        for (service in ServiceId.entries) {
            val order = ServiceRows.layout(service).rowOrder
            assertEquals("${service.id} repeats an entry", order.size, order.toSet().size)
            for (entry in order) {
                assertTrue("${service.id}: $entry", entry in known || entry == "facet-" || entry == "year-")
            }
        }
    }

    @Test
    fun aPrefixEntryKeepsTheRailsInTheirOwnOrder() {
        // Showtime ranks facet rails together at "facet-"; inside the block the count order stays.
        val c = full.copy(facets = mapOf(ServiceFacet.UHD to 30, ServiceFacet.DOCS to 8, ServiceFacet.KIDS to 8))
        assertEquals(
            listOf("continue", "my-list", "new-series", "top", "new-movies", "new", "facet-uhd", "facet-kids", "facet-docs"),
            ServiceRows.sections(ServiceId.SHOWTIME, ServiceRows.rails(ServiceId.SHOWTIME, c)).map { it.id },
        )
    }

    @Test
    fun railsMissingFromTheCatalogLeaveNoGap() {
        // Hulu with only Top rated and one facet: the order still holds for what is there.
        val c = counts(rated = 10, facets = mapOf(ServiceFacet.ANIME to 6))
        assertEquals(
            listOf("continue", "my-list", "top", "facet-anime"),
            ServiceRows.sections(ServiceId.HULU, ServiceRows.rails(ServiceId.HULU, c)).map { it.id },
        )
    }
}
