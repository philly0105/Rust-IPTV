package com.philly.tsrustiptv.core

import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.TimeZone

/** Port of roku/tests/sources.test.brs, plus the save-and-sync step against a fake provider. */
class SourcesTest {
    private val utc = TimeZone.getTimeZone("UTC")

    // --- checkUrl ---

    @Test fun addressesAreCheckedAndRepaired() {
        assertEquals(UrlCheck(url = "http://example.com/list.m3u"), Sources.checkUrl("example.com/list.m3u"))
        assertEquals(UrlCheck(url = "https://Example.com:8443/a?b=c"), Sources.checkUrl("  https://Example.com:8443/a?b=c  "))
        assertEquals(UrlCheck(url = "http://host.tv/x"), Sources.checkUrl("http:/host.tv/x"))
        assertEquals("required", Sources.checkUrl("   ").error)
        assertEquals("urlSpaces", Sources.checkUrl("http://my provider.com/x").error)
        assertEquals("urlSpaces", Sources.checkUrl("http://a.com\nhttp://b.com").error)
        assertEquals("urlScheme", Sources.checkUrl("ftp://host/x").error)
        assertEquals("urlInvalid", Sources.checkUrl("http://host:99999/").error)
        assertEquals("urlInvalid", Sources.checkUrl("http://:8080/path").error)
        // Extra slashes after a web scheme are ignored, as browsers do.
        assertEquals(UrlCheck(url = "http://host.tv/x"), Sources.checkUrl("http:///host.tv/x"))
        assertTrue(Sources.checkUrl("http://u:p@host.tv/list.m3u").ok)
        assertTrue(Sources.checkUrl("http://host.tv/my list.m3u").ok)
        assertTrue(Sources.checkUrl("http://[::1]:8080/x").ok)
    }

    // --- Xtream server ---

    @Test fun xtreamServersAreNormalised() {
        assertEquals(UrlCheck(url = "http://host.tv:8080"), Sources.normalizeXtreamServer("http://Host.TV:8080/player_api.php?username=a"))
        assertEquals(UrlCheck(url = "http://host.tv"), Sources.normalizeXtreamServer("host.tv/get.php"))
        assertEquals(UrlCheck(url = "https://host.tv/panel"), Sources.normalizeXtreamServer("https://host.tv:443/panel/"))
        assertEquals(UrlCheck(url = "http://host.tv"), Sources.normalizeXtreamServer("http://host.tv:80/xmltv.php"))
        assertEquals("required", Sources.normalizeXtreamServer("").error)
    }

    @Test fun xtreamLinksAreTakenApart() {
        assertEquals(
            XtreamLink("http://host.tv:8080", "me@x", "p w&d"),
            Sources.parseXtreamLink("http://host.tv:8080/get.php?username=me%40x&password=p+w%26d&type=m3u_plus&output=ts"),
        )
        assertEquals("http://host.tv", Sources.parseXtreamLink("host.tv/player_api.php?password=pw&username=u")?.server)
        assertNull(Sources.parseXtreamLink("http://h/get.php?username=u"))
        assertNull(Sources.parseXtreamLink("http://h/get.php?username=u&password="))
        assertNull(Sources.parseXtreamLink("http://h/list.m3u?username=u&password=p"))
    }

    // --- Stalker ---

    @Test fun portalsAndMacsAreNormalised() {
        assertEquals(UrlCheck(url = "http://portal.tv:8080/c"), Sources.normalizePortal(" http://portal.tv:8080/c/?x=1#f "))
        assertEquals(UrlCheck(url = "http://portal.tv/stalker_portal"), Sources.normalizePortal("portal.tv/stalker_portal/"))
        assertEquals("00:1A:79:12:34:5F", Sources.normalizeMac("00:1a:79:12:34:5f"))
        assertEquals("00:1A:79:12:34:5F", Sources.normalizeMac("001A7912345F"))
        assertEquals("00:1A:79:12:34:5F", Sources.normalizeMac("00-1A-79-12-34-5F"))
        assertEquals("00:1A:79:12:34:5F", Sources.normalizeMac("001a.7912 345f"))
        assertEquals("", Sources.normalizeMac("00:1A:79:12:34"))
        assertEquals("", Sources.normalizeMac("00:1A:79:12:34:5G"))
        assertTrue(Sources.hasInfomirOui("00:1a:79:aa:bb:cc"))
        assertFalse(Sources.hasInfomirOui("AA:1A:79:aa:bb:cc"))
    }

    // --- names and hosts ---

    @Test fun namesAndHostsComeFromTheAddress() {
        assertEquals("My Sports", Sources.suggestName("http://host.tv/lists/My%20Sports.m3u8"))
        assertEquals("host.tv", Sources.suggestName("http://www.host.tv:8080/get.php?username=a"))
        assertEquals("portal.tv", Sources.suggestName("http://portal.tv/c/"))
        assertEquals("iptv.example.org", Sources.suggestName("iptv.example.org"))
        assertEquals("a+b", Sources.suggestName("http://h.tv/a+b.m3u"))
        assertEquals("host.tv:8080", Sources.displayHost("http://user:pw@Host.TV:8080/x?password=1"))
        assertEquals("h.tv:81", Sources.sourceHost(Source(id = "a", type = "xtream", server = "http://h.tv:81")))
    }

    // --- masking ---

    @Test fun secretsAreMasked() {
        assertEquals("http://h/get.php?username=me&password=•••&type=m3u", Sources.maskUrl("http://h/get.php?username=me&password=secret&type=m3u"))
        assertEquals("http://•••@h.tv/list.m3u", Sources.maskUrl("http://me:pw@h.tv/list.m3u"))
        assertEquals("http://h.tv/list.m3u", Sources.maskUrl("http://h.tv/list.m3u"))
        val pw = Sources.fields("xtream")[2]
        assertEquals("password", pw.id)
        assertTrue(pw.secure)
        assertEquals("••••••", Sources.fieldDisplay(pw, "abc"))
        assertEquals(EmptyValue.REQUIRED, Sources.emptyValue(pw))
        assertEquals(EmptyValue.AUTO, Sources.emptyValue(Sources.fields("m3u").last()))
        assertEquals(EmptyValue.OPTIONAL, Sources.emptyValue(Sources.fields("m3u")[1]))
        assertEquals("http://h/x?token=•••", Sources.fieldDisplay(Sources.fields("m3u")[0], "http://h/x?token=abc"))
    }

    // --- fields ---

    @Test fun eachTypeHasItsFields() {
        assertEquals("url,epgUrl,userAgent,name", Sources.fields("m3u").joinToString(",") { it.id })
        assertEquals("server,username,password,name", Sources.fields("xtream").joinToString(",") { it.id })
        assertEquals("portal,mac,name", Sources.fields("stalker").joinToString(",") { it.id })
        assertEquals(1, Sources.fields("demo").size)
        for (type in Sources.addableTypes) {
            for (f in Sources.fields(type)) assertTrue(f.id, f.id in Sources.fieldIds)
        }
        assertEquals("url", Sources.fields("m3u")[0].kind)
        assertEquals("mac", Sources.fields("stalker")[1].kind)
    }

    // --- validation ---

    @Test fun xtreamFieldsAreValidated() {
        var r = Sources.validate("xtream", mapOf("server" to "http://h.tv:8080/player_api.php", "username" to " me ", "password" to " pw\n", "name" to ""))
        assertTrue(r.ok)
        assertEquals("http://h.tv:8080", r.values["server"])
        assertEquals("me", r.values["username"])
        assertEquals(" pw", r.values["password"])
        assertEquals("h.tv", r.values["name"])
        r = Sources.validate("xtream", mapOf("server" to "", "username" to "", "password" to ""))
        assertFalse(r.ok)
        assertEquals("required,required,required", listOf("server", "username", "password").joinToString(",") { r.errors[it] ?: "" })
    }

    @Test fun stalkerFieldsAreValidated() {
        var r = Sources.validate("stalker", mapOf("portal" to "portal.tv/c/", "mac" to "001a79123456", "name" to "Living room"))
        assertTrue(r.ok)
        assertEquals("00:1A:79:12:34:56", r.values["mac"])
        assertEquals("http://portal.tv/c", r.values["portal"])
        assertEquals("Living room", r.values["name"])
        assertEquals(0, r.warnings.size)
        r = Sources.validate("stalker", mapOf("portal" to "portal.tv", "mac" to "AA:BB:CC:DD:EE:FF"))
        assertTrue(r.ok)
        assertEquals("macOui", r.warnings["mac"])
        r = Sources.validate("stalker", mapOf("portal" to "portal.tv", "mac" to "12:34"))
        assertEquals("mac", r.errors["mac"])
    }

    @Test fun playlistFieldsAreValidated() {
        var r = Sources.validate("m3u", mapOf("url" to "host.tv/tv.m3u", "epgUrl" to "", "userAgent" to ""))
        assertTrue(r.ok)
        assertEquals("http://host.tv/tv.m3u", r.values["url"])
        assertEquals("tv", r.values["name"])
        r = Sources.validate("m3u", mapOf("url" to "http://h/x.m3u", "epgUrl" to "not a url at all"))
        assertEquals("urlSpaces", r.errors["epgUrl"])
        r = Sources.validate("m3u", mapOf("url" to "http://h/x.m3u", "userAgent" to "a\tb"))
        assertEquals("headerValue", r.errors["userAgent"])
        r = Sources.validate("m3u", mapOf("url" to "http://h/x.m3u", "name" to "a".repeat(121)))
        assertEquals("nameLong", r.errors["name"])
    }

    @Test fun longValuesAreRefused() {
        var r = Sources.validate("m3u", mapOf("url" to "http://example.com/" + "p".repeat(1100)))
        assertEquals("tooLong", r.errors["url"])
        r = Sources.validate("m3u", mapOf("url" to "http://example.com/a.m3u", "userAgent" to "u".repeat(201)))
        assertEquals("tooLong", r.errors["userAgent"])
        r = Sources.validate("xtream", mapOf("server" to "http://example.com", "username" to "u", "password" to "p".repeat(300)))
        assertEquals("tooLong", r.errors["password"])
        assertEquals(20, Sources.maxSources)
    }

    @Test fun theDemoOnlyHasAName() {
        val r = Sources.validate("demo", mapOf("name" to ""))
        assertTrue(r.ok)
        assertEquals("Demo", r.values["name"])
    }

    @Test fun validatedValuesGoOntoTheSource() {
        val base = Source(id = "s1", type = "xtream", name = "Old", server = "http://old", username = "u", password = "p", lastSync = 5, counts = Counts(live = 3))
        val r = Sources.validate("xtream", mapOf("server" to "new.tv", "username" to "u2", "password" to "p2", "name" to "New"))
        val s = Sources.applyValues(base, r.values)
        assertEquals(base.copy(name = "New", server = "http://new.tv", username = "u2", password = "p2"), s)
        assertEquals("p2", Sources.fieldValue(s, "password"))
    }

    // --- needs sync ---

    @Test fun onlyAChangedAddressOrLoginNeedsASync() {
        val before = Source(id = "a", type = "xtream", server = "http://h", username = "u", password = "p", name = "A")
        assertFalse(Sources.needsSync(before, before.copy(name = "B")))
        assertTrue(Sources.needsSync(before, before.copy(password = "q")))
        assertTrue(Sources.needsSync(null, before))
        val m3u = Source(id = "b", type = "m3u", url = "http://h/a.m3u")
        assertFalse(Sources.needsSync(m3u, m3u.copy(epgUrl = "http://h/g.xml")))
        assertTrue(Sources.needsSync(m3u, m3u.copy(userAgent = "VLC")))
        assertTrue(Sources.needsSync(m3u, before.copy(id = "b")))
    }

    // --- smart input ---

    @Test fun typedValuesAreReadSmartly() {
        assertEquals(
            SmartInput.Xtream(XtreamLink("http://h.tv:8080", "u", "p")),
            Sources.smartInput("xtream", "server", "http://h.tv:8080/get.php?username=u&password=p&type=m3u"),
        )
        assertTrue(Sources.smartInput("m3u", "url", "http://h.tv/get.php?username=u&password=p") is SmartInput.Xtream)
        assertEquals(SmartInput.Value("http://h.tv/a.m3u"), Sources.smartInput("m3u", "url", " http://h.tv/a.m3u "))
        assertEquals(SmartInput.Value("00:1A:79:AB:CD:EF"), Sources.smartInput("stalker", "mac", "001a79abcdef"))
        assertEquals(SmartInput.Value("00:1A:79:AB"), Sources.smartInput("stalker", "mac", "00:1a:79:ab"))
        assertEquals(SmartInput.Value(" p w "), Sources.smartInput("xtream", "password", " p w "))
        assertEquals("00:1A:79:", Sources.keyboardStart("mac", ""))
        assertEquals("AA", Sources.keyboardStart("mac", "AA"))
        assertEquals("", Sources.keyboardStart("url", ""))
    }

    // --- what screens show ---

    @Test fun countsAndAges() {
        assertEquals("1,234,567", Sources.formatCount(1234567))
        assertEquals("999", Sources.formatCount(999))
        assertEquals("12,000", Sources.formatCount(12000L))
        assertEquals("-1,500", Sources.formatCount(-1500))
        assertEquals(listOf(Phrase("count.live", "1,204"), Phrase("count.movie1")), Sources.countsText(Counts(live = 1204, movie = 1, series = 0)))
        assertEquals(listOf(Phrase("count.none")), Sources.countsText(Counts()))
        assertEquals(listOf(Phrase("count.series", "210")), Sources.countsText(Counts(series = 210)))
        val now = 1_800_000_000L
        assertEquals(Phrase("age.never"), Sources.ageText(0, now))
        assertEquals(Phrase("age.now"), Sources.ageText(now - 10, now))
        assertEquals(Phrase("age.min", "10"), Sources.ageText(now - 600, now))
        assertEquals(Phrase("age.hours", "2"), Sources.ageText(now - 7300, now))
        assertEquals(Phrase("age.yesterday"), Sources.ageText(now - 90000, now))
        assertEquals(Phrase("age.days", "5"), Sources.ageText(now - 86400 * 5, now))

        // An Xtream sync says nothing about the titles.
        val panel = Source(id = "x", type = "xtream", lastSync = now - 10)
        assertEquals(Phrase("age.categories"), Sources.updatedText(panel, now))
        assertEquals(Phrase("age.hours", "2"), Sources.updatedText(panel.copy(titlesAt = now - 7300), now))
        assertEquals(Phrase("age.never"), Sources.updatedText(panel.copy(lastSync = 0), now))
        assertEquals(Phrase("age.now"), Sources.updatedText(panel.copy(type = "m3u"), now))
    }

    @Test fun accountsAreDescribed() {
        val now = 1_800_000_000L
        assertEquals(AccountInfo(listOf(Phrase("acct.none")), "muted"), Sources.accountInfo(null, now, utc))
        var a = Sources.accountInfo(Account(status = "Active", expires = 0, maxConnections = 2, activeConnections = 1), now, utc)
        assertEquals(listOf(Phrase("acct.status", "Active"), Phrase("acct.never"), Phrase("acct.connections", "1", "2")), a.lines)
        assertEquals("ok", a.tone)
        a = Sources.accountInfo(Account(status = "Expired", expires = now - 86400), now, utc)
        assertEquals("bad", a.tone)
        assertEquals(Phrase("acct.expired", "14 Jan 2027"), a.lines[1])
        a = Sources.accountInfo(Account(status = "Active", expires = now + 3 * 86400 + 60), now, utc)
        assertEquals("warn", a.tone)
        assertEquals(Phrase("acct.expiresSoon", "18 Jan 2027", "3"), a.lines[1])
        a = Sources.accountInfo(Account(status = "Active", expires = now + 600), now, utc)
        assertEquals("warn", a.tone)
        assertEquals(Phrase("acct.expiresToday"), a.lines[1])
        a = Sources.accountInfo(Account(status = "active", expires = now + 100 * 86400), now, utc)
        assertEquals("ok", a.tone)
        assertEquals(Phrase("acct.status", "Active"), a.lines[0])
        assertEquals(Phrase("acct.expires", "25 Apr 2027"), a.lines[1])
        assertEquals("15 Jan 2027", Sources.dateText(now, utc))
        assertTrue(Sources.hasAccount("xtream"))
        assertFalse(Sources.hasAccount("m3u"))
    }

    @Test fun syncProgressIsDescribed() {
        assertEquals(Phrase("progress.of", "live", "1,200", "5,000"), Sources.progressText("live", 1200, 5000))
        assertEquals(Phrase("progress.count", "movie", "300"), Sources.progressText("movie", 300, 0))
        assertEquals(Phrase("progress.stage", "connect"), Sources.progressText("connect"))
        assertEquals(Phrase("progress.stage", "connect"), Sources.progressText("mystery"))
        assertEquals(Phrase("progress.stage", "connect"), Sources.progressText(null))
        assertEquals(Phrase("progress.done", "done"), Sources.progressText(SyncProgress("a", "done", 1, 1, false)))
        assertEquals(0.25, Sources.progressFraction("live", 50, 100), 1e-9)
        assertEquals(0.95, Sources.progressFraction("index", 0, 0), 1e-9)
        assertEquals(0.0, Sources.progressFraction("error"), 1e-9)
        assertTrue(Sources.isSyncing(SyncProgress("a", "live", 1, 2, true), "a"))
        assertFalse(Sources.isSyncing(SyncProgress("a", "live", 1, 2, true), "b"))
        assertFalse(Sources.isSyncing(SyncProgress("a", "done", 1, 1, false), "a"))
        assertFalse(Sources.isSyncing(null, "a"))
    }

    @Test fun errorsSayWhatToFix() {
        assertEquals(Phrase("fix.xtream.auth"), Sources.errorFor("xtream", ErrorCode.AUTH, "h"))
        assertEquals(Phrase("fix.stalker.auth"), Sources.errorFor("stalker", ErrorCode.AUTH, "h"))
        assertEquals(Phrase("fix.network", "h.tv:8080"), Sources.errorFor("m3u", ErrorCode.NETWORK, "h.tv:8080"))
        assertEquals(Phrase("fix.m3u.notFound"), Sources.errorFor("m3u", ErrorCode.NOT_FOUND, ""))
        assertEquals(Phrase("fix.stalker.format"), Sources.errorFor("stalker", ErrorCode.PARSE, ""))
        assertNull(Sources.errorFor("m3u", ErrorCode.EXPIRED, ""))
        assertNull(Sources.errorFor("demo", ErrorCode.FORMAT, ""))
        assertNull(Sources.errorFor("xtream", ErrorCode.UNSUPPORTED, "h"))
        assertEquals("username", Sources.fieldForError("xtream", ErrorCode.AUTH))
        assertEquals("mac", Sources.fieldForError("stalker", ErrorCode.AUTH))
        assertEquals("url", Sources.fieldForError("m3u", ErrorCode.NETWORK))
        assertEquals("", Sources.fieldForError("xtream", ErrorCode.EXPIRED))
    }

    // --- list focus and codes ---

    @Test fun listFocusAndCodes() {
        assertEquals(1, Sources.keepIndex(listOf("a", "b", "c"), 1, listOf("x", "b"), 3))
        assertEquals(1, Sources.keepIndex(listOf("a", "b", "c"), 2, listOf("a"), 2))
        assertEquals("000000", Sources.codeFromUuid("00000000-0000-0000-0000-000000000000"))
        assertTrue(Regex("^[0-9]{6}$").matches(Sources.codeFromUuid("4493f7e9-0132-4fd3-919c-bf31945b5e5a")))
        assertTrue(Regex("^[0-9]{6}$").matches(Sources.newCode()))
    }

    // --- save and sync ---

    /** A provider that syncs one channel, or fails with `fail`. */
    private class FakeProvider(var fail: ErrorCode? = null) : UnsupportedProvider() {
        override fun sync(source: Source, env: ProviderEnv, progress: SyncReporter): Outcome<Counts> {
            fail?.let { return err(it) }
            progress.report("live", 1, 1)
            val w = env.cache.beginSync(source.id)
            w.putGroups(Kind.LIVE, listOf(Group(id = "g", name = "News")))
            w.putItems(Kind.LIVE, 0, listOf(Channel(id = "c1", name = "One")))
            val counts = Counts(live = 1)
            return if (w.commit(counts)) Outcome.Ok(counts) else err(ErrorCode.STORAGE)
        }
    }

    private fun xtream(id: String = "x1") = Source(id = id, type = "xtream", name = "Panel", server = "http://h.tv", username = "u", password = "p")

    @Test fun aNewSourceIsSavedAndSynced() = runBlocking {
        val app = TestApp(ProviderRegistry(mapOf("xtream" to FakeProvider())))
        val out = Sources.saveAndSync(app.store, app.catalog, xtream())
        assertEquals(SaveResult.Ok(Counts(live = 1)), out)
        val saved = app.store.source("x1")
        assertNotNull(saved)
        assertEquals(1, saved!!.counts.live)
        assertTrue(saved.lastSync > 0)
        assertEquals(1, app.catalog.channels("x1", 0).getOrNull()?.size)
    }

    @Test fun aNewSourceThatFailsIsTakenOutAgain() = runBlocking {
        val app = TestApp(ProviderRegistry(mapOf("xtream" to FakeProvider(ErrorCode.AUTH))))
        assertEquals(SaveResult.Failed(ErrorCode.AUTH, kept = false), Sources.saveAndSync(app.store, app.catalog, xtream()))
        assertNull(app.store.source("x1"))
        // The placeholder providers of an unbuilt type fail the same way.
        val plain = TestApp(ProviderRegistry(emptyMap()))
        assertEquals(SaveResult.Failed(ErrorCode.UNSUPPORTED, kept = false), Sources.saveAndSync(plain.store, plain.catalog, xtream()))
        assertNull(plain.store.source("x1"))
    }

    @Test fun aFailedEditPutsTheSourceBack() = runBlocking {
        val provider = FakeProvider()
        val app = TestApp(ProviderRegistry(mapOf("xtream" to provider)))
        assertTrue(Sources.saveAndSync(app.store, app.catalog, xtream()) is SaveResult.Ok)
        val original = app.store.source("x1")!!
        app.store.toggleFavorite(ref("x1", Kind.LIVE, "c1"), "One")
        provider.fail = ErrorCode.NETWORK
        val edited = original.copy(server = "http://other.tv")
        assertEquals(SaveResult.Failed(ErrorCode.NETWORK, kept = false), Sources.saveAndSync(app.store, app.catalog, edited, original))
        assertEquals(original, app.store.source("x1"))
        // Its catalog and lists are still there.
        assertEquals(1, app.catalog.channels("x1", 0).getOrNull()?.size)
        assertTrue(app.store.isFavorite(ref("x1", Kind.LIVE, "c1")))
    }

    @Test fun aFailedSyncKeepsTheSourceWhenAsked() = runBlocking {
        val app = TestApp(ProviderRegistry(mapOf("xtream" to FakeProvider(ErrorCode.NETWORK))))
        assertEquals(SaveResult.Failed(ErrorCode.NETWORK, kept = true), Sources.saveAndSync(app.store, app.catalog, xtream()) { true })
        assertNotNull(app.store.source("x1"))
    }

    @Test fun theTwentyFirstSourceIsRefused() = runBlocking {
        val app = TestApp(ProviderRegistry(mapOf("xtream" to FakeProvider())))
        // TestApp starts with the demo source saved.
        for (i in 1 until Sources.maxSources) assertTrue(app.store.saveSource(xtream("x$i")))
        assertEquals(SaveResult.Full, Sources.saveAndSync(app.store, app.catalog, xtream("extra")))
        assertEquals(Sources.maxSources, app.store.sources().size)
    }
}
