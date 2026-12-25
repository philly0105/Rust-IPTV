package com.philly.tsrustiptv.core

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * Port of roku/tests/settings.test.brs: the rows the Settings screen draws for each section,
 * choices, values and the text helpers. The words are the app's own string resources, so a key
 * without text fails here.
 */
class SettingsModelTest {
    private val storeDir = Fixtures.tempDir("store")
    private val store = Store(storeDir, async = false)
    private val par = Parental(store)
    private val accents = listOf("Amber", "Teal", "Violet", "Rose", "Lime", "Sky", "Coral").map { AccentName(it.lowercase(), it) }
    private val themes = listOf(ThemeName("dark", "Dark"), ThemeName("light", "Light"), ThemeName("oled", "OLED Black"))
    private val set = SettingsModel(store, par, AppWords, accents, themes)

    /** The app's string resources, by the name [settingsResourceName] gives a key. */
    private object AppWords : Words {
        private val table = HashMap<String, String>()

        init {
            val values = File(Fixtures.root, "../app/src/main/res/values")
            val entry = Regex("<string name=\"([a-z0-9_]+)\">(.*?)</string>", RegexOption.DOT_MATCHES_ALL)
            for (name in listOf("strings.xml", "strings_settings.xml")) {
                for (m in entry.findAll(File(values, name).readText())) {
                    table[m.groupValues[1]] = m.groupValues[2].replace("\\'", "'").replace("&lt;", "<").replace("&amp;", "&")
                }
            }
        }

        override fun t(key: String): String = table[settingsResourceName(key)] ?: key
    }

    private fun List<SettingsRow>.ids(): String = joinToString(",") { it.id }

    private fun List<SettingsRow>.row(id: String): SettingsRow = first { it.id == id }

    private fun homeTv() {
        store.saveSource(Source(id = "s1", type = "m3u", name = "Home TV"))
    }

    @Test fun resourceNames() {
        assertEquals("settings_up_next", settingsResourceName("set.upNext"))
        assertEquals("settings_kind_group_live", settingsResourceName("set.kindGroup.live"))
        assertEquals("settings_clock_12", settingsResourceName("set.clock12"))
        assertEquals("nav_home", settingsResourceName("nav.home"))
        assertEquals("sync_stage_live", settingsResourceName("sync.stage.live"))
    }

    @Test fun sections() {
        val list = set.sections()
        assertEquals("appearance,sources,playback,streaming,filters,parental,data,about", list.joinToString(",") { it.id })
        assertEquals("Appearance", list[0].label)
        assertEquals("Streaming", list[3].label)
        assertEquals("streaming", list[3].icon)
        assertEquals(6, set.sectionIndex("data"))
        assertEquals(0, set.sectionIndex("nope"))
        assertEquals(0, set.rows("nope").size)
        // Sources shows how many there are, and nothing while there are none.
        assertEquals("", list[1].badge)
        homeTv()
        assertEquals("1", set.sections()[1].badge)
    }

    @Test fun choices() {
        assertEquals(5, set.choices("startScreen").size)
        assertEquals("streaming", set.choices("startScreen")[3].id)
        assertEquals("lastChannel", set.choices("startScreen")[4].id)
        assertEquals("Streaming", set.choiceLabel("startScreen", "streaming"))
        assertEquals(7, set.choices("accent").size)
        assertEquals("teal", set.choices("accent")[1].swatch)
        assertEquals("Teal", set.choices("accent")[1].label)
        assertEquals(4, set.choices("qualityFilter").size)
        assertEquals("Full HD (1080p) and up", set.choiceLabel("qualityFilter", "fhd"))
        assertEquals("12-hour (9:30 PM)", set.choiceLabel("timeFormat", "weird"))
        assertEquals("Movies", set.choiceLabel("startScreen", "movies"))
        assertEquals("Home", set.choiceLabel("startScreen", "nowhere"))
        assertEquals(0, set.choices("nope").size)
        assertEquals("", set.choiceLabel("nope", "x"))
        assertEquals("Clock", set.choiceTitle("timeFormat"))

        val themeChoices = set.choices("theme")
        assertEquals(3, themeChoices.size)
        assertEquals("OLED Black", themeChoices[2].label)
        assertEquals("True black for OLED screens and dark rooms.", themeChoices[2].desc)
        assertEquals("", themeChoices[2].swatch)
        assertEquals("Light", set.choiceLabel("theme", "light"))
    }

    @Test fun playback() {
        var rows = set.rows("playback")
        assertEquals("upNext,preview,rememberLastChannel,startScreen", rows.ids())
        val up = rows.row("upNext")
        assertEquals("toggle", up.kind)
        assertTrue(up.on)
        assertEquals("On", up.value)
        assertTrue(rows.row("rememberLastChannel").on)
        assertEquals("Home", rows.row("startScreen").value)

        store.setSetting("upNext", false)
        store.setSetting("startScreen", "lastChannel")
        rows = set.rows("playback")
        assertFalse(rows.row("upNext").on)
        assertEquals("Off", rows.row("upNext").value)
        assertEquals("Last channel", rows.row("startScreen").value)
        assertTrue(store.bool("rememberLastChannel"))
        store.setSetting("rememberLastChannel", false)
        assertFalse(set.rows("playback").row("rememberLastChannel").on)
    }

    @Test fun streaming() {
        var rows = set.rows("streaming")
        val services = ServiceId.entries.map { "streamingService:${it.id}" }
        assertEquals((listOf("streamingLook", "streamingEntrance", "streamingServices") + services).joinToString(","), rows.ids())
        assertEquals("choice", rows.row("streamingLook").kind)
        assertEquals("Full", rows.row("streamingLook").value)
        assertEquals("toggle", rows.row("streamingEntrance").kind)
        assertTrue(rows.row("streamingEntrance").on)
        assertEquals("On", rows.row("streamingEntrance").value)
        assertEquals("info", rows.row("streamingServices").kind)
        // Twelve service rows, titled with the service's own name, every one shown by default.
        for ((i, service) in ServiceId.entries.withIndex()) {
            val row = rows[3 + i]
            assertEquals("toggle", row.kind)
            assertEquals(service.brand, row.title)
            assertEquals("", row.desc)
            assertTrue(row.on)
            assertEquals("Shown", row.value)
        }
        assertEquals(emptySet<String>(), SettingsModel.hiddenServices(store))

        assertEquals(listOf("full", "colors", "off"), set.choices("streamingLook").map { it.id })
        assertEquals(listOf("Full", "Colors only", "Off: the app's theme"), set.choices("streamingLook").map { it.label })
        assertEquals("Service looks", set.choiceTitle("streamingLook"))
        store.setSetting("streamingLook", "colors")
        assertEquals("Colors only", set.rows("streaming").row("streamingLook").value)
        // A value this build does not know shows as the first choice, which is what the screens draw.
        store.setSetting("streamingLook", "sepia")
        assertEquals("Full", set.rows("streaming").row("streamingLook").value)
        store.setSetting("streamingEntrance", false)
        assertFalse(set.rows("streaming").row("streamingEntrance").on)

        // Hiding flips the row and the saved list; the list keeps ServiceId order.
        SettingsModel.setServiceHidden(store, "peacock", true)
        SettingsModel.setServiceHidden(store, "netflix", true)
        SettingsModel.setServiceHidden(store, "netflix", true)
        assertEquals(setOf("netflix", "peacock"), SettingsModel.hiddenServices(store))
        assertEquals("[\"netflix\",\"peacock\"]", store.setting(SettingsModel.HIDDEN_SERVICES).toString())
        rows = set.rows("streaming")
        assertFalse(rows.row("streamingService:netflix").on)
        assertEquals("Hidden", rows.row("streamingService:netflix").value)
        assertTrue(rows.row("streamingService:hulu").on)
        // The index reads the same setting the same way.
        assertEquals(ReadRules.readHiddenServices(store), SettingsModel.hiddenServices(store))

        SettingsModel.setServiceHidden(store, "netflix", false)
        assertEquals(setOf("peacock"), SettingsModel.hiddenServices(store))
        assertTrue(set.rows("streaming").row("streamingService:netflix").on)

        // An id from a newer build is kept; a broken value reads as nothing hidden and is repaired by the next write.
        store.setSetting(SettingsModel.HIDDEN_SERVICES, kotlinx.serialization.json.JsonArray(listOf(JsonPrimitive("someday"), JsonPrimitive(3), JsonPrimitive("hulu"))))
        assertEquals(setOf("someday", "hulu"), SettingsModel.hiddenServices(store))
        SettingsModel.setServiceHidden(store, "crunchyroll", true)
        assertEquals("[\"hulu\",\"crunchyroll\",\"someday\"]", store.setting(SettingsModel.HIDDEN_SERVICES).toString())
        store.setSetting(SettingsModel.HIDDEN_SERVICES, "netflix")
        assertEquals(emptySet<String>(), SettingsModel.hiddenServices(store))
        assertTrue(set.rows("streaming").row("streamingService:netflix").on)
        SettingsModel.setServiceHidden(store, "viaplay", true)
        assertEquals(setOf("viaplay"), SettingsModel.hiddenServices(store))

        // Streaming as the start screen.
        store.setSetting("startScreen", "streaming")
        assertEquals("Streaming", set.rows("playback").row("startScreen").value)
    }

    @Test fun appearance() {
        var rows = set.rows("appearance")
        assertEquals("theme,accent,timeFormat", rows.ids())
        assertEquals("picker", rows.row("theme").kind)
        assertEquals("Dark", rows.row("theme").value)
        assertEquals("dark", set.themeId())
        assertEquals("picker", rows.row("accent").kind)
        assertEquals("Amber", rows.row("accent").value)
        assertEquals("amber", rows.row("accent").swatch)
        assertEquals("choice", rows.row("timeFormat").kind)
        store.setSetting("theme", "light")
        store.setSetting("accent", "sky")
        store.setSetting("timeFormat", "24h")
        rows = set.rows("appearance")
        assertEquals("Light", rows.row("theme").value)
        assertEquals("light", set.themeId())
        assertEquals("Sky", rows.row("accent").value)
        assertEquals("sky", rows.row("accent").swatch)
        assertEquals("24-hour (21:30)", rows.row("timeFormat").value)
        // A theme or accent the app doesn't know shows as the first, which is what the app draws.
        store.setSetting("theme", "sepia")
        store.setSetting("accent", "mauve")
        assertEquals("Dark", set.rows("appearance").row("theme").value)
        assertEquals("dark", set.themeId())
        assertEquals("Amber", set.rows("appearance").row("accent").value)
        assertEquals("amber", set.rows("appearance").row("accent").swatch)
        // One an earlier version saved shows as the theme it is drawn in.
        for ((old, now) in listOf("daylight" to "light", "midnight" to "dark", "nord" to "dark", "oled" to "oled")) {
            store.setSetting("theme", old)
            assertEquals(old, now, set.themeId())
        }
    }

    @Test fun filters() {
        val rows = set.rows("filters")
        assertEquals("groupLanguage,qualityFilter", rows.ids())
        assertEquals("Any quality", rows.row("qualityFilter").value)
        assertEquals("English only", rows.row("groupLanguage").value)
    }

    @Test fun sources() {
        var rows = set.rows("sources")
        assertEquals("manageSources", rows.ids())
        assertEquals("link", rows.row("manageSources").kind)
        assertEquals("None yet", rows.row("manageSources").value)

        homeTv()
        assertEquals("1 source", set.rows("sources").row("manageSources").value)
        store.saveSource(Source(id = "s2", type = "xtream", name = "", lastSync = 100, counts = Counts(live = 1204, movie = 1, series = 0)))
        store.saveSource(Source(id = "s3", type = "stalker", name = "Portal", lastSync = 100))
        rows = set.rows("sources")
        assertEquals("manageSources,source:s1,source:s2,source:s3", rows.ids())
        assertEquals("3 sources", rows.row("manageSources").value)
        assertEquals("Home TV", rows.row("source:s1").title)
        assertEquals("link", rows.row("source:s1").kind)
        assertEquals("M3U playlist · Not loaded yet", rows.row("source:s1").desc)
        assertEquals("Unnamed source", rows.row("source:s2").title)
        assertEquals("Xtream Codes · 1,204 channels · 1 movie", rows.row("source:s2").desc)
        assertEquals("Stalker portal · Nothing in it", rows.row("source:s3").desc)
        assertEquals("Demo · 3 series", set.sourceSummary(Source(id = "demo", type = "demo", lastSync = 1, counts = Counts(series = 3))))
    }

    @Test fun parental() {
        var rows = set.rows("parental")
        assertEquals("status,setPin,parentalMode,autoLockAdult,locksHeader", rows.ids())
        assertEquals("Parental controls are off", rows.row("status").title)
        assertEquals("Locked content (0)", rows.row("locksHeader").title)
        assertTrue(rows.row("locksHeader").desc.startsWith("Nothing is locked yet"))

        homeTv()
        store.setLocked("s1|live|7", "Late Show", true)
        store.setLocked(Parental.groupKey("s1", "movie", "Horror"), "Horror", true)
        store.setLocked(Parental.groupKey("gone", "series", "Drama"), "Drama", true)
        rows = set.rows("parental")
        assertTrue(rows.row("locksHeader").desc.startsWith("These locks are kept"))

        par.setPin("4821")
        rows = set.rows("parental")
        assertEquals(
            "status,unlock,changePin,parentalMode,autoLockAdult,turnOff,locksHeader,lock:g:gone:series:Drama,lock:g:s1:movie:Horror,lock:s1|live|7",
            rows.ids(),
        )
        assertEquals("Locked", rows.row("status").title)
        assertTrue(rows.row("status").desc.startsWith("Locked content is hidden"))
        assertTrue(rows.row("turnOff").danger)
        assertEquals("Locked content (3)", rows.row("locksHeader").title)
        assertTrue(rows.row("locksHeader").desc.startsWith("Lock more from any group"))
        val item = rows.row("lock:s1|live|7")
        assertEquals("lock", item.kind)
        assertEquals("Late Show", item.title)
        assertEquals("Channel in Home TV", item.desc)
        assertEquals("s1|live|7", item.key)
        assertEquals("Remove lock", item.value)
        assertEquals("Movie group in Home TV", rows.row("lock:g:s1:movie:Horror").desc)
        assertEquals("Series group in a removed source", rows.row("lock:g:gone:series:Drama").desc)

        store.setSetting("parentalMode", "ask")
        rows = set.rows("parental")
        assertTrue(rows.row("status").desc.startsWith("Locked content stays visible"))
        assertEquals("Ask for the PIN", rows.row("parentalMode").value)
        assertTrue(rows.row("parentalMode").desc.startsWith("Locked groups and titles stay"))

        par.checkPin("4821")
        rows = set.rows("parental")
        assertEquals("Unlocked", rows.row("status").title)
        assertNotNull(rows.firstOrNull { it.id == "lockNow" })
        assertNull(rows.firstOrNull { it.id == "unlock" })
        par.lock()
        assertNull(set.rows("parental").firstOrNull { it.id == "lockNow" })

        store.setSetting("parentalTries", JsonObject(mapOf("f" to JsonPrimitive(5), "u" to JsonPrimitive(nowSec() + 30))))
        assertTrue(set.rows("parental").row("status").desc.startsWith("Too many wrong PINs. The PIN can be tried again in 0:"))
        store.setSetting("parentalTries", JsonObject(mapOf("f" to JsonPrimitive(0), "u" to JsonPrimitive(0))))
    }

    @Test fun lockNames() {
        // A lock saved without a name shows the group's name, or the item's id.
        store.setLocked(Parental.groupKey("s1", "live", "Kids: Films"), "", true)
        store.setLocked("s1|episode|42", "", true)
        store.setLocked("s1|movie|9", "", true)
        store.listPut(Store.LOCKS, Entry(r = "junk"))
        val rows = set.lockRows()
        assertEquals(listOf("9", "42", "Kids: Films"), rows.map { it.title })
        assertEquals(listOf("Movie in a removed source", "Episode in a removed source", "TV group in a removed source"), rows.map { it.desc })
        store.saveSource(Source(id = "s1", type = "m3u"))
        assertEquals("Movie in an unnamed source", set.lockRows()[0].desc)
    }

    @Test fun data() {
        homeTv()
        var rows = set.rows("data", SettingsContext(usage = storeUsage(storeDir), cacheBytes = 0))
        assertEquals("refresh,xtreamXmltv,clearCache,storage,reset", rows.ids())
        assertEquals("Downloads your source's channels, movies and series again.", rows.row("refresh").desc)
        assertEquals("info", rows.row("storage").kind)
        assertTrue(rows.row("storage").value.endsWith(" bytes"))
        assertTrue(rows.row("storage").desc.startsWith("Sources "))
        assertEquals("0 bytes", rows.row("clearCache").value)
        assertFalse(rows.row("xtreamXmltv").on)
        assertTrue(rows.row("reset").danger)

        rows = set.rows("data", SettingsContext(syncText = "Updating Home TV...", busy = "clearCache", cacheBytes = 5000))
        assertEquals("Updating Home TV...", rows.row("refresh").value)
        assertEquals("Clearing...", rows.row("clearCache").value)
        assertEquals("Nothing saved yet. Sources, settings, favorites and history are kept here.", rows.row("storage").desc)
        assertEquals("", rows.row("storage").value)
        assertEquals("", set.rows("data").row("clearCache").value)
        assertEquals("4.9 KB", set.rows("data", SettingsContext(cacheBytes = 5000)).row("clearCache").value)

        store.saveSource(Source(id = "s2", type = "m3u", name = "Two"))
        assertEquals("Downloads the channels, movies and series of all 2 sources again.", set.rows("data").row("refresh").desc)
        store.deleteSource("s2")
        store.deleteSource("s1")
        assertEquals("Add a source first in Sources.", set.rows("data").row("refresh").desc)
    }

    @Test fun usage() {
        homeTv()
        store.toggleFavorite("s1|live|1", "One")
        val usage = storeUsage(storeDir)
        assertEquals(File(storeDir, "sources.json").length(), usage["sources"])
        assertEquals(File(storeDir, "favorites.json").length(), usage["favorites"])
        assertEquals(0L, usage["history"])
        assertEquals(usage.filterKeys { it != "total" }.values.sum(), usage["total"])
        assertTrue(usage.getValue("total") > 0)
        // An emptied list leaves "[]" behind, which is nothing saved.
        store.toggleFavorite("s1|live|1", "One")
        assertEquals(2L, File(storeDir, "favorites.json").length())
        assertEquals(0L, storeUsage(storeDir)["favorites"])
        store.clearAll()
        assertEquals(0L, storeUsage(storeDir)["total"])

        val cache = Fixtures.tempDir("cache")
        assertEquals(0L, dirBytes(cache))
        File(cache, "s1/epg").mkdirs()
        File(cache, "s1/meta.json").writeText("12345")
        File(cache, "s1/epg/a.bin").writeBytes(ByteArray(100))
        assertEquals(105L, dirBytes(cache))
        assertEquals(0L, dirBytes(File(cache, "missing")))
    }

    @Test fun about() {
        val rows = set.rows("about", SettingsContext(version = "1.0.0"))
        assertEquals("app,privacy,remote,fonts", rows.ids())
        assertEquals("action", rows.row("fonts").kind)
        assertEquals("Fonts", rows.row("fonts").title)
        assertEquals("info", rows.row("fonts").icon)
        assertTrue(rows.row("fonts").desc.contains("open-licensed"))
        assertEquals("Tsrust IPTV", rows.row("app").title)
        assertEquals("Version 1.0.0", rows.row("app").value)
        assertTrue(rows.row("privacy").desc.contains("No telemetry"))
        assertEquals("", set.rows("about").row("app").value)
    }

    @Test fun texts() {
        assertEquals("0 bytes", set.bytesText(0))
        assertEquals("1 byte", set.bytesText(1))
        assertEquals("1023 bytes", set.bytesText(1023))
        assertEquals("1 KB", set.bytesText(1024))
        assertEquals("1.5 KB", set.bytesText(1536))
        assertEquals("16 KB", set.bytesText(16384))
        assertEquals("1 MB", set.bytesText(1024 * 1024))
        assertEquals("3.4 MB", set.bytesText(3_565_158))
        assertEquals("1.1 GB", set.bytesText(1_181_116_006))
        assertEquals(
            "Sources 1.3 KB, Favorites 400 bytes, History 200 bytes, Settings 100 bytes",
            set.usageText(mapOf("total" to 2000L, "sources" to 1300L, "settings" to 100L, "favorites" to 400L, "history" to 200L)),
        )
        assertEquals(
            "Sources 5 bytes, Settings 4 bytes, Favorites 3 bytes, History 2 bytes",
            set.usageText(mapOf("sources" to 5L, "settings" to 4L, "favorites" to 3L, "history" to 2L, "locks" to 1L)),
        )

        val sources = listOf(Source(id = "s1", type = "m3u", name = "Home TV"))
        assertEquals("", set.syncText(null, sources))
        assertEquals("", set.syncText(SyncProgress("s1", "live", 1, 2, active = false), sources))
        assertEquals("Home TV: Live channels 120 of 400", set.syncText(SyncProgress("s1", "live", 120, 400, active = true), sources))
        assertEquals("Home TV: Connecting", set.syncText(SyncProgress("s1", "connect", 0, 0, active = true), sources))
        assertEquals("Updating Home TV...", set.syncText(SyncProgress("s1", "zzz", 0, 0, active = true), sources))

        // The section list: Select opens the section, Back goes up to the tabs.
        var h = set.hints("sections", null, 0)
        assertEquals("Open", h[0].label)
        assertEquals("Back", h[1].key)
        assertEquals("Tabs", h[1].label)
        assertEquals(2, h.size)
        h = set.hints("options", SettingsRow("x", "toggle", "", "", on = true), 4)
        assertEquals("Turn off", h[0].label)
        assertEquals("Sections", h[1].label)
        assertEquals(2, h.size)
        assertEquals("Turn on", set.hints("options", SettingsRow("x", "toggle", "", ""), 4)[0].label)
        assertEquals("Change", set.hints("options", SettingsRow("x", "choice", "", ""), 4)[0].label)
        assertEquals("Choose", set.hints("options", SettingsRow("x", "picker", "", ""), 4)[0].label)
        assertEquals("Select", set.hints("options", SettingsRow("x", "action", "", ""), 4)[0].label)
        assertEquals("Open", set.hints("options", SettingsRow("x", "link", "", ""), 4)[0].label)
        h = set.hints("options", SettingsRow("x", "lock", "", ""), 9)
        assertEquals("Remove lock", h[0].label)
        assertEquals("Page", h[1].label)
        assertEquals(3, h.size)
        h = set.hints("options", SettingsRow("x", "info", "", ""), 3)
        assertEquals("Back", h[0].key)
    }

    /** Every key the rows and choices use resolves to text (a missing key shows itself). */
    @Test fun strings() {
        homeTv()
        store.setLocked("s1|episode|1", "Ep", true)
        store.setLocked(Parental.groupKey("s1", "live", "News"), "News", true)
        val ctx = SettingsContext(version = "1", usage = storeUsage(storeDir), cacheBytes = 3_000_000)
        val states = listOf<() -> Unit>(
            {},
            { par.setPin("1357") },
            { store.setSetting("parentalMode", "ask") },
            { par.checkPin("1357") },
            { store.deleteSource("s1") },
            { SettingsModel.setServiceHidden(store, "hulu", true) },
        )
        for (state in states) {
            state()
            for (s in set.sections()) {
                assertFalse("section label ${s.id}", s.label.startsWith("set."))
                assertFalse("section badge ${s.id}", s.badge.contains("{"))
                assertFalse("section lead ${s.id}", s.lead.startsWith("set."))
                for (r in set.rows(s.id, ctx.copy(busy = "clearCache")) + set.rows(s.id, ctx)) {
                    for (text in listOf(r.title, r.desc, r.value)) {
                        assertFalse("text of ${r.id}: $text", text.contains("set.") || text.contains("{") || text.contains("nav.") || text.contains("app."))
                    }
                }
            }
        }
        for (key in listOf("startScreen", "timeFormat", "qualityFilter", "groupLanguage", "parentalMode", "streamingLook")) {
            assertFalse("choice title $key", set.choiceTitle(key).startsWith("set."))
        }
        for (key in listOf("startScreen", "timeFormat", "qualityFilter", "groupLanguage", "parentalMode", "accent", "theme", "streamingLook")) {
            for (c in set.choices(key)) assertFalse("choice ${c.id}", (c.label + c.desc).contains("set.") || c.label.contains("nav."))
        }
        for (type in listOf("m3u", "xtream", "stalker", "demo")) {
            for (s in listOf(Source(id = "x", type = type), Source(id = "x", type = type, lastSync = 1), Source(id = "x", type = type, counts = Counts(1, 2, 3)))) {
                assertFalse("source $type", set.sourceSummary(s).contains("set.") || set.sourceSummary(s).contains("{"))
            }
        }
        for (pane in listOf("sections", "options")) {
            for (kind in listOf("toggle", "choice", "action", "lock", "info")) {
                for (h in set.hints(pane, SettingsRow("x", kind, "", ""), 9)) {
                    assertFalse("hint ${h.key} ${h.label}", (h.key + h.label).contains("."))
                }
            }
        }
    }
}
