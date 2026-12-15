package com.philly.tsrustiptv.core

import kotlinx.serialization.json.JsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Port of roku/tests/m3u-catchup.test.brs: the catch-up address builder against the desktop's
 * shared cases (roku/tests/fixtures/m3u/catchup-url-cases.json), plus the template tokens.
 */
class M3uCatchupTest {
    private val s = 1791712800L
    private val e = s + 5400
    private val n = s + 7200

    private fun fill(template: String) = M3uCatchup.fillTemplate(template, s, e, n)

    @Test fun sharedCases() {
        val cases = Fixtures.json("m3u/catchup-url-cases.json").arr()
        assertTrue(cases.size >= 10)
        for (case in cases) {
            val c = case.obj()
            // Override cases describe the channel after the source's override; this app has no
            // overrides, so it builds from that effective channel.
            val from = c["effective"] as? JsonObject ?: c
            val catchup = (from["catchup"] as? JsonObject)?.let { Catchup(it["type"].text(), it["source"].text()) }
            val got = M3uCatchup.url(c["url"].text(), from["archive"].bool(), catchup, c["start"].num() / 1000, c["end"].num() / 1000, c["now"].num() / 1000)
            assertEquals(c["name"].text(), c["expected"].text(), got)
        }
    }

    @Test fun typeAliases() {
        assertEquals("shift", M3uCatchup.kind(" TimeShift "))
        assertEquals("flussonic", M3uCatchup.kind("flussonic-hls"))
        assertEquals("flussonic", M3uCatchup.kind("flussonic-ts"))
        assertEquals("flussonic", M3uCatchup.kind("fs"))
        assertEquals("vod is not usable", "", M3uCatchup.kind("vod"))
        assertEquals("empty is not usable", "", M3uCatchup.kind(""))
    }

    @Test fun templateTokens() {
        assertEquals("1791712800-1791718200-1791720000", fill("{utc}-{utcend}-{lutc}"))
        assertEquals("dollar tokens", "1791712800/1791720000/1791718200/1791720000", fill("\${start}/\${timestamp}/{end}/{now}"))
        assertEquals("date letters", "20261011-100000", fill("{Y}{m}{d}-{H}{M}{S}"))
        assertEquals("formatted time", "2026-10-11:10-00|11:30", fill("{utc:Y-m-d:H-M}|{utcend:H:M}"))
        assertEquals("duration and offset", "5400/90/7200/120", fill("{duration}/{duration:60}/{offset}/{offset:60}"))
        assertEquals("bad unit stays", "{duration:x}", fill("{duration:x}"))
        assertEquals("unknown token stays", "a{foo}b\${bar}c", fill("a{foo}b\${bar}c"))
        assertEquals("unclosed brace", "x{utc", fill("x{utc"))
        assertEquals("nested brace", "{1791712800}", fill("{{utc}}"))
        assertEquals("lower-case y is not a date letter", "{y}", fill("{y}"))
        assertEquals("case-insensitive names", "1791712800", fill("{UTC}"))
        assertEquals("1970-01-01 00:00:00", M3uCatchup.formatUtc(0, "Y-m-d H:M:S"))
        assertEquals(60, M3uCatchup.leadingInt(" 60abc"))
        assertEquals(0, M3uCatchup.leadingInt("abc"))
    }

    @Test fun modes() {
        val flussonic = Catchup("flussonic", "")
        assertEquals(
            "short programme still 60 s", "http://fs.example/ch1/index-1791712800-60.m3u8",
            M3uCatchup.url("http://fs.example/ch1/index.m3u8", true, flussonic, s, s + 10, n),
        )
        assertEquals(
            "flussonic without a list name", "http://fs.example/ch1/index-1791712800-5400.m3u8",
            M3uCatchup.url("http://fs.example/ch1/.m3u8", true, flussonic, s, e, n),
        )
        assertEquals("no archive flag", "", M3uCatchup.mode(Channel(id = "c", url = "http://h/x", catchup = Catchup("shift"))))
        assertEquals("default with an http source", "template", M3uCatchup.mode("rtmp://h/x", true, Catchup("default", "https://arc/{utc}")))
        assertEquals("default with a relative source on rtmp", "", M3uCatchup.mode("rtmp://h/x", true, Catchup("default", "?utc={utc}")))
        val channel = Channel(id = "c", url = "http://l/x.ts?a=1", archive = true)
        assertEquals("an archive without a type shifts", "http://l/x.ts?a=1&utc=$s&lutc=$n", M3uCatchup.url(channel, s, e, n))
    }
}
