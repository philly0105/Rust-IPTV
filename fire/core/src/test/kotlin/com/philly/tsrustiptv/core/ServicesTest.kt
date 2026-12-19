package com.philly.tsrustiptv.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

/** The service table, the facets and their stored bits (contract A section 1). */
class ServicesTest {
    private val ids = listOf(
        "netflix", "disney-plus", "apple-tv-plus", "prime-video", "hbo-max", "hulu",
        "paramount-plus", "peacock", "showtime", "discovery-plus", "crunchyroll", "viaplay",
    )

    @Test fun idsInTheBriefsOrder() {
        assertEquals(ids, ServiceId.entries.map { it.id })
        assertEquals(ids, ServiceId.IDS)
    }

    @Test fun parseRoundTrips() {
        for (s in ServiceId.entries) assertSame(s, ServiceId.parse(s.id))
        // The desktop once called HBO Max "max"; that id is not a service here.
        assertNull(ServiceId.parse("max"))
        assertNull(ServiceId.parse(null))
        assertNull(ServiceId.parse(""))
        assertNull(ServiceId.parse("Netflix"))
    }

    @Test fun brands() {
        assertEquals(
            listOf(
                "Netflix", "Disney+", "Apple TV+", "Prime Video", "HBO Max", "Hulu", "Paramount+",
                "Peacock", "Showtime", "Discovery+", "Crunchyroll", "Viaplay",
            ),
            ServiceId.entries.map { it.brand },
        )
    }

    @Test fun wallOrder() {
        assertEquals(emptyList<ServiceId>(), ServiceId.wallOrder(emptyMap()))
        // Zero counts drop out, larger counts go first.
        assertEquals(
            listOf(ServiceId.HULU, ServiceId.NETFLIX, ServiceId.SHOWTIME),
            ServiceId.wallOrder(
                mapOf(ServiceId.NETFLIX to 40, ServiceId.HULU to 900, ServiceId.SHOWTIME to 14, ServiceId.PEACOCK to 0),
            ),
        )
        // Equal counts follow declaration order, whatever order the map holds them in.
        assertEquals(
            listOf(ServiceId.NETFLIX, ServiceId.VIAPLAY),
            ServiceId.wallOrder(linkedMapOf(ServiceId.VIAPLAY to 7, ServiceId.NETFLIX to 7)),
        )
        assertEquals(
            listOf(ServiceId.DISNEY_PLUS, ServiceId.PEACOCK, ServiceId.CRUNCHYROLL, ServiceId.APPLE_TV_PLUS),
            ServiceId.wallOrder(
                linkedMapOf(
                    ServiceId.CRUNCHYROLL to 3, ServiceId.APPLE_TV_PLUS to 1, ServiceId.PEACOCK to 3,
                    ServiceId.DISNEY_PLUS to 5,
                ),
            ),
        )
    }

    /** The bits are a stored format (part B's index files), so they are listed literally. */
    @Test fun facetIdsAndBits() {
        val expected = listOf(
            "kids" to 1, "docs" to 2, "reality" to 4, "anime" to 8, "stand-up" to 16, "asia" to 32,
            "music" to 64, "sports" to 128, "podcast" to 256, "adult-animation" to 512, "uhd" to 1024,
            "dolby-vision" to 2048, "dolby-audio" to 4096, "hevc" to 8192, "marvel" to 16384,
            "star-wars" to 32768, "pixar" to 65536, "nat-geo" to 131072,
        )
        assertEquals(expected, ServiceFacet.entries.map { it.id to it.bit })
        for (f in ServiceFacet.entries) assertSame(f, ServiceFacet.parse(f.id))
        assertNull(ServiceFacet.parse("4k"))
        assertNull(ServiceFacet.parse(null))
    }

    @Test fun brandFacets() {
        assertEquals(
            listOf(ServiceFacet.MARVEL, ServiceFacet.STAR_WARS, ServiceFacet.PIXAR, ServiceFacet.NAT_GEO),
            ServiceFacet.BRANDS,
        )
        assertEquals(
            listOf("Marvel", "Star Wars", "Pixar", "National Geographic"),
            ServiceFacet.BRANDS.map { it.brandName },
        )
        for (f in ServiceFacet.entries) {
            assertEquals(f.name, f in ServiceFacet.BRANDS, f.isBrand)
            if (!f.isBrand) assertNull(f.name, f.brandName)
        }
    }

    @Test fun facetSet() {
        val empty = FacetSet.EMPTY
        assertTrue(empty.isEmpty)
        assertEquals(emptyList<ServiceFacet>(), empty.toList())
        assertNull(empty.badge())

        // Added out of order, listed in declaration order.
        val set = empty + ServiceFacet.NAT_GEO + ServiceFacet.KIDS + ServiceFacet.UHD
        assertFalse(set.isEmpty)
        assertTrue(ServiceFacet.KIDS in set)
        assertFalse(ServiceFacet.DOCS in set)
        assertEquals(listOf(ServiceFacet.KIDS, ServiceFacet.UHD, ServiceFacet.NAT_GEO), set.toList())
        assertEquals(listOf("kids", "uhd", "nat-geo"), set.ids())
        assertEquals(1 or 1024 or 131072, set.bits)

        // Adding twice changes nothing; a union keeps both sides.
        assertEquals(set, set + ServiceFacet.KIDS)
        val union = set + (FacetSet.EMPTY + ServiceFacet.HEVC + ServiceFacet.KIDS)
        assertEquals(listOf("kids", "uhd", "hevc", "nat-geo"), union.ids())

        // Every facet survives a round trip through its stored bits.
        val all = ServiceFacet.entries.fold(FacetSet.EMPTY) { acc, f -> acc + f }
        assertEquals((1 shl 18) - 1, all.bits)
        assertEquals(ServiceFacet.entries, FacetSet(all.bits).toList())
    }

    @Test fun badge() {
        assertEquals(QualityBadge.DOLBY_VISION, (FacetSet.EMPTY + ServiceFacet.UHD + ServiceFacet.DOLBY_VISION).badge())
        assertEquals(QualityBadge.DOLBY_VISION, (FacetSet.EMPTY + ServiceFacet.DOLBY_VISION).badge())
        assertEquals(QualityBadge.UHD, (FacetSet.EMPTY + ServiceFacet.UHD).badge())
        assertEquals(QualityBadge.UHD, (FacetSet.EMPTY + ServiceFacet.UHD + ServiceFacet.KIDS).badge())
        assertNull((FacetSet.EMPTY + ServiceFacet.HEVC).badge())
        assertNull((FacetSet.EMPTY + ServiceFacet.DOLBY_AUDIO).badge())
    }
}
