package com.philly.tsrustiptv.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Port of roku/tests/model.test.brs. */
class ModelTest {
    @Test fun cleanLabels() {
        assertEquals("NETFLIX KIDS X", cleanLabel("NETFLIX KIDS ⁴ᴷ ³X"))
        assertEquals("UK | SPORTS", cleanLabel("UK | SPORTS"))
        assertEquals("TOP MOVIES", cleanLabel("TOP MOVIES ᴬ |"))
        assertEquals("ᴬ", cleanLabel("ᴬ"))
    }

    @Test fun englishGroups() {
        for (yes in listOf("UK | SPORTS", "US: NEWS", "EN - ACTION", "SOMALIA ENGLISH SERIES", "NETFLIX MOVIES", "DISNEY+ SERIES ⁴ᴷ", "4K-TOP", "Drama", "Films")) {
            assertTrue(yes, isEnglishGroup(yes))
        }
        for (no in listOf("GERMANY PRIME", "DE - FILME", "ESPAÑA SERIES", "PT/BR SERIE", "مس", "PERSIAN ا", "HEBREW EN KIDS SERIES א", "QUÉBEC ANIMATION", "TURKISH TV SHOW", "AR| MBC")) {
            assertFalse(no, isEnglishGroup(no))
        }
    }

    @Test fun refs() {
        assertEquals("s1|live|42", ref("s1", "live", "42"))
        val r = parseRef("s1|episode|a|b")!!
        assertEquals("s1", r.sourceId)
        assertEquals("episode", r.kind)
        assertEquals("a|b", r.id)
        for (bad in listOf("s1|live|", "s1||1", "|live|1", "nope", null)) assertNull(bad, parseRef(bad))
    }

    @Test fun sources() {
        val s = newSource("xtream")
        assertEquals("xtream", s.type)
        assertTrue(s.id.length > 4)
        assertEquals(0, s.counts.live)
        assertEquals("demo", demoSource().id)
        assertEquals("demo", demoSource().type)
        assertTrue(isStale(s, 1000000, 3600))
        assertFalse(isStale(s.copy(lastSync = 1000000 - 100), 1000000, 3600))
        assertTrue(isStale(s.copy(lastSync = 1000000 - 7200), 1000000, 3600))
    }

    @Test fun items() {
        val c = Channel(id = "12", name = "ESPN HD", num = 7, archive = true, archiveDays = 3, url = "http://x/1.m3u8").withQuality()
        assertEquals("hd", c.quality)
        assertEquals("", c.logo)
        assertNull(c.headers)
        assertEquals(3 * 86400L, c.archiveSecs)
        assertEquals(5 * 3600L, c.copy(archiveHours = 5).archiveSecs)
        assertEquals("fhd", Channel(id = "1", name = "BBC One", quality = "fhd").withQuality().quality)
        assertEquals("S1 E2", episodeLabel(1, 2))
        assertEquals("E4", episodeLabel(0, 4))
        assertTrue(isWatchedAt(93, 100))
        assertFalse(isWatchedAt(50, 100))
    }

    @Test fun itemsRoundTripThroughJsonWithoutDefaults() {
        val c = Channel(id = "1", name = "One", cmd = "ffrt http://x", catchup = Catchup("shift", "u"))
        val text = Model.json.encodeToString(Channel.serializer(), c)
        assertFalse("defaults are not written", text.contains("logo"))
        assertEquals(c, Model.json.decodeFromString(Channel.serializer(), text))
        val loose = Model.json.decodeFromString(Movie.serializer(), """{"id":"5","name":"Sintel","surprise":1}""")
        assertEquals("Sintel", loose.name)
    }

    @Test fun quality() {
        val cases = listOf(
            "UK: Sky Sports 1 FHD" to "fhd", "4K | Sky Cinema" to "uhd", "4K-DE - Das Erste" to "uhd",
            "[DE-4K] Das Erste" to "uhd", "UK HD | Sky" to "hd", "FULL HD | Sky" to "fhd", "BBC One HD 4K" to "uhd",
            "Channel 5 SD" to "sd", "Das Erste 1080p" to "fhd", "ZDF HD +" to "hd", "BBC One Full HD" to "fhd",
            "Sky Sports FULL HD+" to "fhd", "Sky Cinema Ultra HD" to "uhd", "Full Moon HD" to "hd", "Full HD" to "fhd",
            "ITV 720" to "hd", "Télé ꜰʜᴅ" to "fhd", "Sky Sports 1 H.265" to "", "Film4 +1" to "", "BBC One" to "",
            "" to "", "NBA: BOSTON CELTICS ᴴᴰ" to "hd", "4K: ESPN ᵁᴴᴰ ³⁸⁴⁰ᴾ" to "uhd",
            "NF: NETFLIX 01 (FHD@30FPS) EVENTS ONLY" to "fhd", "NBA: BOSTON CELTICS SD" to "sd",
            "US: NBC 4 (WNBC) NEW YORK (A) ᴿᴬᵂ" to "", "UK: SKY SPORT MAIN EVENT ⁸ᴷ ⁶⁰ᶠᵖˢ" to "",
            "NEXT | BOS - CELTICS VS BKN - NETS | Tue 27 Oct 18:30 EDT (US) | 8K EXCLUSIVE | US: NBA PASS PPV 1" to "",
            "NO EVENT STREAMING NOW - | 8K EXCLUSIVE | US: DAZN PPV 1" to "", "Sky 8K EXCLUSIVE HD" to "hd",
            "Sky 8K" to "uhd", "Sky 8K Demo" to "uhd", "8K | Sky" to "uhd",
        )
        for ((name, want) in cases) assertEquals("quality of $name", want, quality(name))
        assertEquals("4K", qualityLabel("uhd"))
        assertEquals(3, qualityOrder("fhd"))
    }

    @Test fun tags() {
        assertEquals(TaggedName("ESPN HD", "US"), splitTag("US| ESPN HD"))
        assertEquals("FR", splitTag("[FR] TF1").tag)
        assertEquals("", splitTag("NCIS: LA").tag)
        assertEquals("", splitTag("Sky - Sports F1").tag)
        assertEquals("UK", splitTag("UK - BBC One").tag)
        assertEquals("DE", splitTag("|DE| ARD").tag)
        assertEquals("", splitTag("1917 - Film").tag)
        assertEquals(listOf("zdf", "hd+", "offentlich"), words("ZDF HD + Öffentlich"))
    }
}
