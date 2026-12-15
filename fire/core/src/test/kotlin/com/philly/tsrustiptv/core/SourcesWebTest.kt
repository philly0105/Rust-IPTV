package com.philly.tsrustiptv.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Port of roku/tests/sources-web.test.brs (request parsing, routing, form decoding and checking,
 * pages) and roku/tests/phone-task.test.brs (how a connection's bytes become an answer).
 */
class SourcesWebTest {
    private val crlf = "\r\n"

    /** The app words pages from its resources; here every key is its own text, in angle marks. */
    private val text: (String) -> String = { "<$it>" }

    private fun ascii(s: String) = s.toByteArray(Charsets.US_ASCII)

    private fun bodyOf(response: String) = response.substringAfter(crlf + crlf)

    private fun json(response: String) = Model.json.parseToJsonElement(bodyOf(response)).obj()

    // --- head end ---

    @Test fun theHeadEndsAtTheEmptyLine() {
        assertEquals(27, SourcesWeb.headEnd(ascii("GET / HTTP/1.1${crlf}Host: x$crlf${crlf}body")))
        assertEquals(-1, SourcesWeb.headEnd(ascii("GET / HTTP/1.1${crlf}Host: x$crlf")))
    }

    // --- head ---

    @Test fun headsAreParsed() {
        val head = SourcesWeb.parseHead(
            "POST /123456?a=1 HTTP/1.1${crlf}Host: 192.168.1.60:8888${crlf}Content-Type: application/x-www-form-urlencoded${crlf}content-length: 42$crlf$crlf",
        )!!
        assertEquals("POST", head.method)
        assertEquals("/123456", head.path)
        assertEquals("a=1", head.query)
        assertEquals(42, head.contentLength)
        assertEquals("application/x-www-form-urlencoded", head.headers["content-type"])
        assertEquals(0, SourcesWeb.parseHead("GET / HTTP/1.1$crlf$crlf")!!.contentLength)
        assertNull(SourcesWeb.parseHead("HELLO$crlf$crlf"))
        assertNull(SourcesWeb.parseHead("POST / HTTP/1.1${crlf}Content-Length: -1$crlf$crlf"))
        assertNull(SourcesWeb.parseHead("POST / HTTP/1.1${crlf}Content-Length: 99999999999$crlf$crlf"))
        assertNull(SourcesWeb.parseHead("GET http://x/ HTTP/1.1$crlf$crlf"))
    }

    // --- routes ---

    @Test fun requestsAreRouted() {
        assertEquals("form", SourcesWeb.route("GET", "/123456", "123456"))
        assertEquals("form", SourcesWeb.route("GET", "/123456/", "123456"))
        assertEquals("form", SourcesWeb.route("HEAD", "/123456", "123456"))
        assertEquals("submit", SourcesWeb.route("POST", "/123456", "123456"))
        assertEquals("sent", SourcesWeb.route("GET", "/123456/sent", "123456"))
        assertEquals("status", SourcesWeb.route("GET", "/123456/status", "123456"))
        assertEquals("badMethod", SourcesWeb.route("POST", "/123456/status", "123456"))
        assertEquals("badMethod", SourcesWeb.route("PUT", "/123456", "123456"))
        assertEquals("notFound", SourcesWeb.route("GET", "/654321", "123456"))
        assertEquals("notFound", SourcesWeb.route("GET", "/", "123456"))
        assertEquals("notFound", SourcesWeb.route("GET", "/1234567", "123456"))
        assertEquals("favicon", SourcesWeb.route("GET", "/favicon.ico", "123456"))
    }

    // --- form decoding ---

    @Test fun formsAreDecoded() {
        var f = SourcesWeb.parseForm("type=xtream&server=http%3A%2F%2Fh.tv%3A8080&username=me&password=p%2Bw+d&evil=1&server=second")
        assertEquals("xtream", f["type"])
        assertEquals("http://h.tv:8080", f["server"])
        assertEquals("p+w d", f["password"])
        assertFalse("evil" in f)
        assertEquals(4, f.size)
        f = SourcesWeb.parseForm("epgurl=x&MAC=1")
        assertEquals("x", f["epgUrl"])
        assertEquals("1", f["mac"])
        assertEquals(0, SourcesWeb.parseForm("").size)
        assertEquals("Café", SourcesWeb.parseForm("name=Caf%C3%A9")["name"])
    }

    // --- submissions ---

    @Test fun submissionsAreChecked() {
        var r = SourcesWeb.checkSubmission(mapOf("type" to "m3u", "url" to "http://h.tv:8080/get.php?username=u&password=p&type=m3u_plus", "name" to ""))
        assertTrue(r.ok)
        assertEquals("xtream", r.type)
        assertTrue(r.converted)
        assertEquals("http://h.tv:8080", r.values["server"])
        assertEquals("u", r.values["username"])
        r = SourcesWeb.checkSubmission(mapOf("type" to "xtream", "server" to "http://h.tv/get.php?username=u&password=p", "username" to "", "password" to ""))
        assertTrue(r.ok)
        assertEquals("http://h.tv", r.values["server"])
        r = SourcesWeb.checkSubmission(mapOf("type" to "stalker", "portal" to "", "mac" to "zz"))
        assertFalse(r.ok)
        assertEquals("required,mac", r.errors["portal"] + "," + r.errors["mac"])
        r = SourcesWeb.checkSubmission(mapOf("type" to "bogus", "url" to "h.tv/a.m3u"))
        assertEquals("m3u", r.type)
        assertTrue(r.ok && !r.converted)
    }

    // --- responses ---

    @Test fun responsesAreWholeAndClosed() {
        val res = SourcesWeb.response(200, "text/plain", "héllo")
        assertTrue(res.startsWith("HTTP/1.1 200 OK$crlf"))
        assertTrue("Content-Length: 6$crlf" in res)
        assertTrue("Connection: close$crlf${crlf}héllo" in res)
        assertTrue("Cache-Control: no-store" in res)
        val red = SourcesWeb.redirect("/123456/sent")
        assertTrue(red.startsWith("HTTP/1.1 303 See Other"))
        assertTrue("Location: /123456/sent$crlf" in red)
        val st = json(SourcesWeb.statusJson("syncing", "Live channels: 10"))
        assertEquals("syncing", st["state"].text())
        assertEquals("Live channels: 10", st["text"].text())
    }

    // --- pages ---

    @Test fun theFormPage() {
        assertEquals("&lt;a href=&quot;x&quot;&gt;&amp;&#39;", SourcesWeb.esc("<a href=\"x\">&'"))
        val page = SourcesWeb.pageForm(mapOf("type" to "stalker", "portal" to "http://p.tv/c", "mac" to "<script>"), mapOf("mac" to "mac"), emptyMap(), text)
        assertTrue(page.startsWith("<!doctype html>"))
        assertTrue("method=\"post\"" in page)
        assertTrue("value=\"stalker\" checked" in page)
        assertTrue("&lt;script&gt;" in page && "<script>" !in page)
        assertTrue(SourcesWeb.esc(text("err.mac")) in page)
        assertTrue("role=\"alert\"" in page)
        assertTrue("name=\"server\"" in page && "name=\"epgUrl\"" in page && "name=\"name\"" in page)
        assertTrue("type=\"password\" name=\"password\"" in page)
        assertTrue("</style>" in page)
        assertTrue("value=\"http://p.tv/c\"" in page)
        // Every label, hint and the app's name come from the text table, escaped.
        for (key in listOf("app.name", "web.title", "web.send", "web.privacy", "type.m3u", "typeHint.xtream", "field.portal", "field.name", "editor.checkFields")) {
            assertTrue(key, SourcesWeb.esc(text(key)) in page)
        }
        val blank = SourcesWeb.pageForm(emptyMap(), emptyMap(), emptyMap(), text)
        assertTrue("value=\"m3u\" checked" in blank)
        assertFalse("role=\"alert\"" in blank)
        val warnPage = SourcesWeb.pageForm(mapOf("type" to "stalker", "mac" to "AA:BB:CC:DD:EE:FF"), emptyMap(), mapOf("mac" to "macOui"), text)
        assertTrue(SourcesWeb.esc(text("warn.macOui")) in warnPage)
    }

    @Test fun theSentAndGonePages() {
        val sent = SourcesWeb.pageSent(text)
        assertTrue("fetch('status'" in sent)
        assertTrue("replace(/\\/sent$/,'')" in sent)
        // The text set from the script can't close it.
        assertTrue("s.textContent=\"\\u003cweb.lost>\"" in sent)
        assertTrue(SourcesWeb.esc(text("web.goneTitle")) in SourcesWeb.pageGone(text))
    }

    // --- a connection (phone-task.test.brs) ---

    private val submitted = ArrayList<PhoneSubmission>()
    private val session = PhoneSession("482913", text) { submitted.add(it) }

    /** The response a whole request gets. */
    private fun answer(request: String): String? = session.request().feed(ascii(request))

    @Test fun theFormIsServed() {
        val out = answer("GET /482913 HTTP/1.1${crlf}Host: tv$crlf$crlf")!!
        assertTrue(out.startsWith("HTTP/1.1 200 OK"))
        assertTrue("<form method=\"post\"" in out)
        assertTrue("Connection: close" in out)
    }

    @Test fun aPostInTwoPiecesIsSubmitted() {
        val body = "type=xtream&server=http%3A%2F%2Fh.tv%3A8080%2Fget.php&username=me&password=s3cret&name="
        val request = session.request()
        val first = "POST /482913 HTTP/1.1${crlf}Content-Type: application/x-www-form-urlencoded${crlf}Content-Length: ${body.length}$crlf$crlf" + body.take(20)
        assertNull(request.feed(ascii(first)))
        assertTrue(submitted.isEmpty())
        val out = request.feed(ascii(body.drop(20)))!!
        assertTrue(out.startsWith("HTTP/1.1 303 See Other"))
        assertTrue("Location: /482913/sent$crlf" in out)
        val s = submitted.single()
        assertEquals("xtream", s.type)
        assertEquals("http://h.tv:8080", s.values["server"])
        assertEquals("me", s.values["username"])
        assertEquals("s3cret", s.values["password"])
        assertEquals("h.tv", s.values["name"])
        assertEquals(1, s.sid)
        assertFalse(s.converted)

        // The status follows the screen.
        val status = "GET /482913/status HTTP/1.1$crlf$crlf"
        assertEquals("received", json(answer(status)!!)["state"].text())
        session.status = PhoneStatus(1, "syncing", "Live channels: 10")
        var st = json(answer(status)!!)
        assertEquals("syncing", st["state"].text())
        assertEquals("Live channels: 10", st["text"].text())
        // An older answer doesn't count.
        session.status = PhoneStatus(0, "done", "old")
        st = json(answer(status)!!)
        assertEquals("received", st["state"].text())
        assertEquals(text("web.waiting"), st["text"].text())
    }

    @Test fun theStatusWaitsBeforeAnythingWasSent() {
        assertEquals("waiting", json(answer("GET /482913/status HTTP/1.1$crlf$crlf")!!)["state"].text())
        assertTrue("fetch('status'" in answer("GET /482913/sent HTTP/1.1$crlf$crlf")!!)
    }

    @Test fun aPostWithMistakesGetsTheFormBack() {
        val bad = "type=stalker&portal=&mac=12"
        val out = answer("POST /482913 HTTP/1.1${crlf}Content-Length: ${bad.length}$crlf$crlf$bad")!!
        assertTrue(out.startsWith("HTTP/1.1 200 OK"))
        assertTrue(SourcesWeb.esc(text("err.mac")) in out)
        assertTrue("value=\"stalker\" checked" in out)
        assertTrue(submitted.isEmpty())
    }

    @Test fun wrongCodesAndBadRequests() {
        var out = answer("GET /111111 HTTP/1.1$crlf$crlf")!!
        assertTrue(out.startsWith("HTTP/1.1 404 Not Found"))
        assertEquals(1, session.wrong)
        out = answer("GET /favicon.ico HTTP/1.1$crlf$crlf")!!
        assertTrue(out.startsWith("HTTP/1.1 404"))
        assertEquals(1, session.wrong)
        out = answer("DELETE /482913 HTTP/1.1$crlf$crlf")!!
        assertTrue(out.startsWith("HTTP/1.1 405"))
        assertTrue("Allow: GET, POST$crlf" in out)
        out = answer("POST /482913 HTTP/1.1${crlf}Content-Length: 999999$crlf$crlf")!!
        assertTrue(out.startsWith("HTTP/1.1 413"))
        out = answer("garbage$crlf$crlf")!!
        assertTrue(out.startsWith("HTTP/1.1 400"))
        out = answer("GET /482913 HTTP/1.1${crlf}X: " + "a".repeat(9000))!!
        assertTrue(out.startsWith("HTTP/1.1 431"))
        // Nothing arrived yet: nothing to answer.
        assertNull(answer(""))
        assertNull(answer("GET /482913 HTTP/1.1$crlf"))
        assertEquals(1, session.wrong)
    }

    @Test fun itLocksAfterTenWrongCodes() {
        repeat(SourcesWeb.MAX_WRONG_CODES - 1) { answer("GET /${100000 + it} HTTP/1.1$crlf$crlf") }
        assertFalse(session.locked)
        answer("POST /000000 HTTP/1.1${crlf}Content-Length: 0$crlf$crlf")
        assertTrue(session.locked)
        assertTrue(submitted.isEmpty())
    }

    @Test fun addressesAreIpv4() {
        assertTrue(SourcesWeb.isIpv4("192.168.1.60"))
        assertFalse(SourcesWeb.isIpv4("fe80::1"))
        assertFalse(SourcesWeb.isIpv4("0.0.0.0"))
    }
}
