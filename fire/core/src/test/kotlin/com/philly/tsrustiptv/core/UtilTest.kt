package com.philly.tsrustiptv.core

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.TimeZone

/** Port of roku/tests/util.test.brs for the helpers that aren't Roku plumbing. */
class UtilTest {
    @Test fun lenientJson() {
        assertEquals("12", JsonPrimitive(12).text())
        assertEquals("12", JsonPrimitive(12.0).text())
        assertEquals("true", JsonPrimitive(true).text())
        assertEquals("", JsonArray(listOf(JsonPrimitive(1))).text())
        assertEquals("", JsonNull.text())
        assertEquals("", null.text())
        assertEquals(42L, JsonPrimitive(" 42 ").num())
        assertEquals(7L, JsonPrimitive("7.9").num())
        assertEquals(3L, JsonPrimitive(3.7).num())
        assertEquals(0L, JsonPrimitive("abc").num())
        assertEquals(1700000059L, JsonPrimitive("1700000059").num())
        assertEquals(-12L, JsonPrimitive("-12").num())
        assertEquals(12345678901L, JsonPrimitive("12345678901").num())
        assertEquals(0L, null.num())
        assertTrue(JsonPrimitive("1").bool())
        assertTrue(JsonPrimitive("TRUE").bool())
        assertTrue(JsonPrimitive(1).bool())
        assertFalse(JsonPrimitive("0").bool())
        assertFalse(null.bool())
        assertEquals(0, null.arr().size)
        assertEquals(0, JsonPrimitive("x").obj().size)
    }

    @Test fun strings() {
        assertEquals("abc...", truncate("abcdefghij", 6))
        assertEquals("abc", truncate("abc", 6))
        assertEquals("07", pad2(7))
        assertEquals("BO", initials("BBC One"))
        assertEquals("ES", initials("espn"))
        assertEquals("?", initials("  "))
        assertEquals("a~2Fb~20c_1-2", safeName("a/b c_1-2"))
        assertEquals(5, byteLen("é€"))
    }

    @Test fun urls() {
        assertEquals("AZaz09-_.~", urlEncode("AZaz09-_.~"))
        assertEquals("a%20b%2Fc%3Fd%3De%26f%23g%2Bh%25", urlEncode("a b/c?d=e&f#g+h%"))
        assertEquals("%C3%A9%E2%82%AC", urlEncode("é€"))
        assertEquals("a b/é€?", urlDecode(urlEncode("a b/é€?")))
        assertEquals("a b!", urlDecode("a+b%21"))
        assertEquals("100%zz", urlDecode("100%zz"))
        assertEquals("m3u8", urlExtension("http://a.b/c.d/e.M3U8#f"))
        assertEquals("ts", urlExtension("http://x/12.ts?x=1.mp4"))
        assertEquals("", urlExtension("http://cdn.example.ts"))
        assertEquals("hls", streamFormat("http://x/live/1.m3u8?token=a.ts"))
        assertEquals("dash", streamFormat("http://x/a/manifest.mpd"))
        assertEquals("mp4", streamFormat("http://x/movie.MP4"))
        assertEquals("mkv", streamFormat("http://x/movie.mkv"))
        assertEquals("ts", streamFormat("http://x/live/u/p/12.ts"))
        assertEquals("hls", streamFormat("http://x.example/play/12345"))
        assertEquals("", streamFormat("http://x/a.avi"))
        val h = mergeHeaders(StreamHeaders(userAgent = "A", referrer = "R"), StreamHeaders(userAgent = "B", origin = ""))!!
        assertEquals("B", h.userAgent)
        assertEquals("R", h.referrer)
        assertNull(h.origin)
        assertNull(mergeHeaders(null, StreamHeaders()))
        assertEquals("username=a%20b&password=p%26q&action=get_live_streams", httpQuery(mapOf("username" to "a b", "password" to "p&q", "action" to "get_live_streams"), listOf("username", "password", "action")))
        assertEquals("a=1", httpQuery(mapOf("a" to "1"), listOf("a", "b")))
    }

    @Test fun origins() {
        assertEquals("http://192.168.1.20:8080", parseOrigin("192.168.1.20:8080").toString())
        assertEquals("http://nas.local:7180", parseOrigin("http://nas.local:7180/").toString())
        assertEquals("https://tv.example.ts.net", parseOrigin("https://tv.example.ts.net/tv").toString())
        assertEquals("http://box.lan", parseOrigin("http://Box.LAN:80").toString())
        assertEquals("http://[fe80::1]:7180", parseOrigin("http://[FE80::1]:7180/").toString())
        for (bad in listOf("", "192.168.1.20 7180", "ftp://nas.local", "http://a:b@nas.local", "nas.local:0", "nas.local:65536", "nas!local")) {
            assertNull(bad, parseOrigin(bad))
        }
    }

    @Test fun lists() {
        assertEquals(1, zapIndex(0, 1, 5))
        assertEquals(0, zapIndex(4, 1, 5))
        assertEquals(4, zapIndex(0, -1, 5))
        assertEquals(0, zapIndex(3, 1, 0))
        assertEquals(10, pageIndex(2, 1, 8, 30))
        assertEquals(29, pageIndex(25, 1, 8, 30))
        assertEquals(0, pageIndex(3, -1, 8, 30))
    }

    @Test fun time() {
        assertEquals("1h 32m", durationText(5520))
        assertEquals("2h", durationText(7200))
        assertEquals("45m", durationText(2700))
        assertEquals("30s", durationText(30))
        assertEquals("", durationText(0))
        assertEquals("1:02:03", positionText(3723))
        assertEquals("2:03", positionText(123))
        assertEquals(0.25, fraction(30, 120), 0.0)
        assertEquals(0.0, fraction(30, 0), 0.0)
        assertEquals(1.0, fraction(200, 100), 0.0)
        val now = nowSec()
        assertTrue(now > 1700000000)
        assertEquals(DayLabel.Today, dayLabel(now, now))
        assertEquals(DayLabel.Tomorrow, dayLabel(now + 86400, now))
        assertEquals(DayLabel.Yesterday, dayLabel(now - 86400, now))
        val utc = TimeZone.getTimeZone("UTC")
        // 2026-12-14 21:05 UTC is a Monday.
        val t = 1797282300L
        assertEquals(DayLabel.Date("Sat 19 Dec"), dayLabel(t + 5 * 86400, t, utc))
        assertEquals("21:05", clockText(t, true, utc))
        assertEquals("9:05 PM", clockText(t, false, utc))
        assertEquals("12:05 AM", clockText(t + 3 * 3600, false, utc))
        assertEquals("16:05", clockText(t, true, TimeZone.getTimeZone("GMT-5")))
    }

    @Test fun ids() {
        val a = uid("s")
        assertTrue(a.startsWith("s"))
        assertNotEquals(a, uid("s"))
        assertEquals("10", base36(36))
        assertEquals(4, randomChars(4).length)
    }
}
