package com.philly.tsrustiptv.tv

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class TvLogicTest {
    @Test
    fun readsWhatTheUserTypesAsAServer() {
        assertEquals("http://192.168.1.20:7180", ServerOrigin.fromUserInput(" 192.168.1.20:7180 ").toString())
        assertEquals("http://nas.local:7180", ServerOrigin.fromUserInput("http://nas.local:7180/").toString())
        assertEquals("https://tv.example.ts.net", ServerOrigin.fromUserInput("HTTPS://TV.Example.ts.net/tv").toString())
        assertEquals("https://tv.example:8443", ServerOrigin.fromUserInput("https://tv.example:8443").toString())
        assertEquals("http://tv.example", ServerOrigin.fromUserInput("http://tv.example:80").toString())
        assertEquals("https://tv.example/tv", ServerOrigin.fromUserInput("https://tv.example")!!.tvUrl())
    }

    @Test
    fun refusesWhatIsNotAWebServer() {
        assertNull(ServerOrigin.fromUserInput(""))
        assertNull(ServerOrigin.fromUserInput("ftp://nas.local"))
        assertNull(ServerOrigin.fromUserInput("file:///sdcard/x.html"))
        assertNull(ServerOrigin.fromUserInput("javascript:alert(1)"))
        assertNull(ServerOrigin.fromUserInput("http://user:pw@nas.local"))
        assertNull(ServerOrigin.fromUserInput("nas local"))
        assertNull(ServerOrigin.fromUserInput("http://"))
    }

    @Test
    fun ownsOnlyItsOwnOrigin() {
        val server = ServerOrigin.fromUserInput("https://tv.example")!!
        assertTrue(server.owns("https://tv.example/api/proxy?url=x"))
        assertTrue(server.owns("https://tv.example:443/tv"))
        assertFalse(server.owns("http://tv.example/tv"))
        assertFalse(server.owns("https://tv.example:8443/tv"))
        assertFalse(server.owns("https://tv.example.evil.test/tv"))
        assertFalse(server.owns("https://evil.test/?u=https://tv.example"))
        assertFalse(server.owns("https://tv.example@evil.test/"))
        assertFalse(server.owns(null))
    }

    @Test
    fun playsOnlyTheServersStreams() {
        val server = ServerOrigin.fromUserInput("192.168.1.20:7180")!!
        val req = PlayRequest("http://192.168.1.20:7180/api/proxy?url=a", "hls", "BBC One", null, 1)
        assertNull(req.refusal(server))
        assertEquals("application/x-mpegURL", req.mimeType())
        assertEquals("1  BBC One", req.bannerTitle())
        assertTrue(req.copy(url = "http://provider.example/live.m3u8").refusal(server) != null)
        assertTrue(req.copy(title = " ").refusal(server) != null)
        assertEquals("application/dash+xml", req.copy(kind = "dash").mimeType())
        assertNull(req.copy(kind = "direct").mimeType())
        assertEquals("BBC One", req.copy(channelNumber = null).bannerTitle())
    }

    @Test
    fun upAndDownZapLikeChannelKeys() {
        assertEquals(1, PlayerKeys.zapStep(PlayerKeys.actionFor(PlayerKeys.DPAD_UP)))
        assertEquals(1, PlayerKeys.zapStep(PlayerKeys.actionFor(PlayerKeys.CHANNEL_UP)))
        assertEquals(-1, PlayerKeys.zapStep(PlayerKeys.actionFor(PlayerKeys.DPAD_DOWN)))
        assertEquals(-1, PlayerKeys.zapStep(PlayerKeys.actionFor(PlayerKeys.CHANNEL_DOWN)))
        assertEquals(PlayerAction.CLOSE, PlayerKeys.actionFor(PlayerKeys.BACK))
        assertEquals(PlayerAction.SHOW_INFO, PlayerKeys.actionFor(PlayerKeys.DPAD_CENTER))
        assertEquals(PlayerAction.PLAY_PAUSE, PlayerKeys.actionFor(PlayerKeys.MEDIA_PLAY_PAUSE))
        assertEquals(PlayerAction.IGNORE, PlayerKeys.actionFor(3 /* HOME */))
        assertNull(PlayerKeys.zapStep(PlayerAction.CLOSE))
    }

    @Test
    fun buildsTheBasicAuthHeader() {
        assertEquals("Basic dHY6c2VjcmV0", basicAuthHeader("tv", "secret"))
        assertNull(basicAuthHeader("", ""))
    }

    @Test
    fun quotesStringsForScripts() {
        assertEquals("\"a\\\"b\\\\c\\n\\u003c/script\\u003e\"", jsString("a\"b\\c\n</script>"))
        assertEquals("\"\\u2028\\u0001\"", jsString(" \u0001"))
        assertEquals(
            "window.tsrustTv&&window.tsrustTv.onPlayer({state:\"error\",message:\"It's \\\"bad\\\"\"})",
            onPlayerScript("error", "It's \"bad\""),
        )
        assertEquals("window.tsrustTv&&window.tsrustTv.onPlayer({state:\"closed\"})", onPlayerScript("closed"))
        assertEquals("window.tsrustTv&&window.tsrustTv.zap(-1)", zapScript(-1))
    }
}
