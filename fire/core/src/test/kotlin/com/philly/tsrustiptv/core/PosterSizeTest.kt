package com.philly.tsrustiptv.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class PosterSizeTest {
    private val base = "https://image.tmdb.org/t/p/"

    private fun smaller(size: String, w: Int, h: Int) = PosterSize.smaller("$base$size/abc.jpg", w, h)

    @Test fun theSmallestVersionThatCoversTheCell() {
        // The Movies grid, a Home card and the poster on a wide Streaming card, in pixels.
        assertEquals("${base}w342/abc.jpg", smaller("w600_and_h900_bestv2", 190, 285))
        assertEquals("${base}w342/abc.jpg", smaller("w500", 220, 330))
        assertEquals("${base}w185/abc.jpg", smaller("w500", 147, 220))
        assertEquals("${base}w780/abc.jpg", smaller("original", 600, 900))
        assertEquals("${base}w342/abc.jpg", smaller("w1280", 220, 330))
    }

    @Test fun theGrowthOnFocusIsCoveredToo() {
        assertEquals("${base}w185/abc.jpg", smaller("w780", 171, 256))
        assertEquals("185 px hold a cell of 172 but not that cell grown by 8 %", "${base}w342/abc.jpg", smaller("w780", 172, 258))
        assertEquals("the height decides when it asks for more", "${base}w342/abc.jpg", smaller("w780", 100, 300))
    }

    @Test fun neverLargerThanTheAddressAskedFor() {
        assertNull("the same size", smaller("w342", 220, 330))
        assertNull("less than the cell takes", smaller("w185", 220, 330))
        assertNull(smaller("w300_and_h450_bestv2", 220, 330))
        assertNull("no version covers it", smaller("original", 1280, 720))
    }

    @Test fun anyOtherAddressStays() {
        for (url in listOf(
            "", "http://panel.example/t/p/w500/abc.jpg", "https://image.tmdb.org.example/t/p/w500/abc.jpg",
            "https://example/?u=https://image.tmdb.org/t/p/w500/abc.jpg", "https://image.tmdb.org/other/w500/abc.jpg",
            "https://image.tmdb.org/t/p/w500", "https://image.tmdb.org/t/p/w500/", "https://image.tmdb.org:81/t/p/w500/abc.jpg",
        )) assertNull(url, PosterSize.smaller(url, 190, 285))
        assertNull("a height, not a width", smaller("h632", 190, 285))
        assertNull("cropped to a wide picture", smaller("w1920_and_h800_multi_faces", 190, 285))
        assertNull("a cell without a size", smaller("w500", 0, 0))
    }

    @Test fun theRestOfTheAddressIsKept() {
        assertEquals("http://image.tmdb.org/t/p/w342/a/b.png?x=1", PosterSize.smaller("http://image.tmdb.org/t/p/w500/a/b.png?x=1", 190, 285))
    }
}
