// What the Settings screen shows, as plain data: a port of roku/app/components/lib/Settings.brs.
// Sections, the rows of each section, choices, values and the text helpers of this area.
//
// The text comes through `Words`, the area's string table looked up by the Roku key ("set.upNext",
// "nav.home"); the app answers from its string resources, a test from the same files. A key with
// no text shows itself. Placeholders are named, as on Roku: "{count} of {total}".
//
// A row has a kind:
//   toggle (Select flips `on`) | choice (Select opens a list) | picker (the choices drawn in the
//   row itself, Select on one saves it: the theme cards and accent swatches) | action | link
//   (Select opens another screen) | lock (Select removes the lock `key`) | info (nothing to do)
// `swatch` is an accent id drawn as a colour (the accent row and its choices).
//
// What differs from Roku: there is no 16 KB budget, so the storage row is plain info with the real
// size of the saved files, and the cache row shows the size of the cache.
package com.philly.tsrustiptv.core

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonPrimitive
import java.io.File

/** The string table of the settings area: the text of a key, or the key itself when missing. */
fun interface Words {
    fun t(key: String): String
}

/**
 * The Android string resource name of a text key: "set.kindGroup.live" is
 * "settings_kind_group_live", "nav.home" is "nav_home".
 */
fun settingsResourceName(key: String): String {
    val full = if (key.startsWith("set.")) "settings." + key.substring(4) else key
    val out = StringBuilder()
    for (c in full) {
        when {
            c == '.' -> out.append('_')
            c in 'A'..'Z' -> out.append('_').append(c.lowercaseChar())
            // "clock12" is "clock_12": a digit after a letter starts a word.
            c in '0'..'9' && out.isNotEmpty() && out.last() in 'a'..'z' -> out.append('_').append(c)
            else -> out.append(c)
        }
    }
    return out.toString()
}

/** One section of the left list. `badge` is a count shown beside the label ("" for none). */
data class SettingsSection(val id: String, val label: String, val lead: String, val icon: String, val badge: String = "")

/**
 * One choice of a choice setting. `swatch` is an accent id (the accent picker), else "". `desc`
 * is a line about the choice (what each theme is for), else "".
 */
data class SettingsChoice(val id: String, val label: String, val swatch: String = "", val desc: String = "")

data class SettingsRow(
    val id: String,
    val kind: String,
    val title: String,
    val desc: String,
    val value: String = "",
    val on: Boolean = false,
    val danger: Boolean = false,
    val icon: String = "",
    val swatch: String = "",
    /** The lock key of a lock row. */
    val key: String = "",
)

/**
 * What the rows need from the screen: `syncText` ("" when no refresh runs), `busy` ("" or
 * "clearCache" / "reset"), `version` ("1.0.0"), `usage` ([storeUsage], Data only) and `cacheBytes`
 * (the size of the catalog cache, -1 while it is not known).
 */
data class SettingsContext(
    val syncText: String = "",
    val busy: String = "",
    val version: String = "",
    val usage: Map<String, Long> = emptyMap(),
    val cacheBytes: Long = -1,
)

/** One entry of the key hint footer: the key's name and what it does. */
data class KeyHint(val key: String, val label: String)

/** An accent of the theme: its id and its name, shown as it is. */
data class AccentName(val id: String, val name: String)

/** A theme of the app: its id and its name, shown as it is. */
data class ThemeName(val id: String, val name: String)

/**
 * The size of each Store section's file in `storeDir`, and their sum under "total". A section with
 * nothing in it counts as 0: its file is missing or holds an empty list ("[]", two bytes).
 */
fun storeUsage(storeDir: File): Map<String, Long> {
    val out = LinkedHashMap<String, Long>()
    var total = 0L
    for (section in Store.sections) {
        val bytes = File(storeDir, "$section.json").length().let { if (it <= 2) 0 else it }
        out[section] = bytes
        total += bytes
    }
    out["total"] = total
    return out
}

/** The size of every file under `dir` (the catalog cache). */
fun dirBytes(dir: File): Long = dir.walkTopDown().filter { it.isFile }.sumOf { it.length() }

class SettingsModel(
    private val store: Store,
    private val parental: Parental,
    private val words: Words,
    private val accents: List<AccentName>,
    private val themes: List<ThemeName>,
) {
    companion object {
        const val TOGGLE = "toggle"
        const val CHOICE = "choice"
        const val PICKER = "picker"
        const val ACTION = "action"
        const val LINK = "link"
        const val LOCK = "lock"
        const val INFO = "info"

        /** Rows a page of the options list holds (Rewind and Fast forward jump this far). */
        const val PAGE = 6

        private val railIds = listOf("home", "live", "guide", "movies", "series", "streaming", "search", "library", "sources", "settings")

        /** The Store setting that lists the services left off the Streaming wall. */
        const val HIDDEN_SERVICES = "streamingHidden"

        /** The prefix of a service's row in Settings > Streaming; the service id follows it. */
        const val SERVICE_ROW = "streamingService:"

        /**
         * The hidden service ids (`streamingHidden`, a JSON array of ServiceId.id strings). Anything
         * but an array, and any entry that is not a string, reads as nothing hidden, the same way the
         * index reads it.
         */
        fun hiddenServices(store: Store): Set<String> {
            val value = store.setting(HIDDEN_SERVICES) as? JsonArray ?: return emptySet()
            return value.mapNotNullTo(LinkedHashSet()) { (it as? JsonPrimitive)?.takeIf { p -> p.isString }?.content }
        }

        /**
         * Hides a service from the wall or brings it back. The list is written in ServiceId order so
         * the saved file does not depend on the order things were hidden in; an id this build does
         * not know is kept, so a newer build's choice survives a trip through an older one.
         */
        fun setServiceHidden(store: Store, serviceId: String, hidden: Boolean) {
            val now = hiddenServices(store)
            if ((serviceId in now) == hidden) return
            val next = if (hidden) now + serviceId else now - serviceId
            val known = ServiceId.IDS.filter { it in next }
            val unknown = next.filter { it !in ServiceId.IDS }.sorted()
            store.setSetting(HIDDEN_SERVICES, JsonArray((known + unknown).map { JsonPrimitive(it) }))
        }
    }

    fun t(key: String): String = words.t(key)

    /** The text of a key with its "{name}" placeholders filled. */
    fun f(key: String, vararg values: Pair<String, Any>): String {
        var out = t(key)
        for ((k, v) in values) out = out.replace("{$k}", v.toString())
        return out
    }

    // ---- sections --------------------------------------------------------------------------------

    /**
     * The sections in screen order. Appearance comes first: the theme picker is what most people
     * come here for. Sources, no longer a tab, comes next with its count as the badge.
     */
    fun sections(): List<SettingsSection> = listOf(
        SettingsSection("appearance", t("set.appearance"), t("set.appearanceLead"), "palette"),
        SettingsSection("sources", t("set.sources"), t("set.sourcesLead"), "sources", badge = store.sources().size.let { if (it > 0) "$it" else "" }),
        SettingsSection("playback", t("set.playback"), t("set.playbackLead"), "play"),
        // After Playback, where the start screen is chosen; Sources keeps its place second.
        SettingsSection("streaming", t("set.streaming"), t("set.streamingLead"), "streaming"),
        SettingsSection("filters", t("set.filters"), t("set.filtersLead"), "filter"),
        SettingsSection("parental", t("set.parental"), t("set.parentalLead"), "lock"),
        SettingsSection("data", t("set.data"), t("set.dataLead"), "refresh"),
        SettingsSection("about", t("set.about"), t("set.aboutLead"), "info"),
    )

    /** The position of a section; 0 for an unknown id. */
    fun sectionIndex(id: String): Int = sections().indexOfFirst { it.id == id }.coerceAtLeast(0)

    // ---- choices ---------------------------------------------------------------------------------

    /** The choices of a choice setting. */
    fun choices(key: String): List<SettingsChoice> = when (key) {
        "startScreen" -> listOf(
            SettingsChoice("home", t("nav.home")),
            SettingsChoice("live", t("nav.live")),
            SettingsChoice("guide", t("nav.guide")),
            SettingsChoice("streaming", t("nav.streaming")),
            SettingsChoice("lastChannel", t("set.lastChannel")),
        )
        "streamingLook" -> listOf(
            SettingsChoice("full", t("set.streamingLookFull")),
            SettingsChoice("colors", t("set.streamingLookColors")),
            SettingsChoice("off", t("set.streamingLookOff")),
        )
        "timeFormat" -> listOf(SettingsChoice("12h", t("set.clock12")), SettingsChoice("24h", t("set.clock24")))
        "groupLanguage" -> listOf(SettingsChoice("english", t("set.langEnglish")), SettingsChoice("all", t("set.langAll")))
        "qualityFilter" -> listOf(
            SettingsChoice("all", t("set.qualityAll")),
            SettingsChoice("hd", t("set.qualityHd")),
            SettingsChoice("fhd", t("set.qualityFhd")),
            SettingsChoice("uhd", t("set.qualityUhd")),
        )
        "parentalMode" -> listOf(SettingsChoice("hide", t("set.modeHide")), SettingsChoice("ask", t("set.modeAsk")))
        "accent" -> accents.map { SettingsChoice(it.id, it.name, swatch = it.id) }
        "theme" -> themes.map { SettingsChoice(it.id, it.name, desc = t("set.themeBlurb.${it.id}")) }
        else -> emptyList()
    }

    /**
     * The label of a choice setting's value; the first choice's label for an unknown value, except
     * a start screen named by another rail item ("movies" shows "Movies").
     */
    fun choiceLabel(key: String, value: String): String {
        val list = choices(key)
        list.firstOrNull { it.id == value }?.let { return it.label }
        if (key == "startScreen" && value in railIds) return t("nav.$value")
        return list.firstOrNull()?.label ?: ""
    }

    fun choiceTitle(key: String): String = t("set.choose.$key")

    /** The id of the accent in use (the first, which follows the picture, for an unknown one). */
    fun accentId(): String {
        val id = store.str("accent")
        return if (accents.any { it.id == id }) id else accents.firstOrNull()?.id ?: ""
    }

    /** The id of the theme in use (one saved by an earlier version, or unknown, is read as the app reads it). */
    fun themeId(): String {
        val id = RoomTheme.of(store.str("theme")).id
        return if (themes.any { it.id == id }) id else themes.firstOrNull()?.id ?: ""
    }

    // ---- rows ------------------------------------------------------------------------------------

    /** The rows of one section. */
    fun rows(sectionId: String, ctx: SettingsContext = SettingsContext()): List<SettingsRow> = when (sectionId) {
        "appearance" -> appearanceRows()
        "sources" -> sourceRows()
        "playback" -> playbackRows()
        "streaming" -> streamingRows()
        "filters" -> filterRows()
        "parental" -> parentalRows()
        "data" -> dataRows(ctx)
        "about" -> aboutRows(ctx)
        else -> emptyList()
    }

    private fun toggle(id: String, title: String, desc: String): SettingsRow {
        val on = store.bool(id)
        return SettingsRow(id, TOGGLE, title, desc, value = t(if (on) "set.on" else "set.off"), on = on)
    }

    private fun choice(id: String, title: String, desc: String): SettingsRow =
        SettingsRow(id, CHOICE, title, desc, value = choiceLabel(id, store.str(id)))

    private fun playbackRows(): List<SettingsRow> = listOf(
        toggle("upNext", t("set.upNext"), t("set.upNextDesc")),
        toggle("preview", t("set.preview"), t("set.previewDesc")),
        toggle("rememberLastChannel", t("set.rememberLast"), t("set.rememberLastDesc")),
        choice("startScreen", t("set.startScreen"), t("set.startScreenDesc")),
    )

    /**
     * The look level, the entrance, then one row per service in ServiceId order, so a hidden
     * service can be found and brought back even though the wall no longer shows it.
     */
    private fun streamingRows(): List<SettingsRow> {
        val hidden = hiddenServices(store)
        val rows = arrayListOf(
            choice("streamingLook", t("set.streamingLook"), t("set.streamingLookDesc")),
            toggle("streamingEntrance", t("set.streamingEntrance"), t("set.streamingEntranceDesc")),
            SettingsRow("streamingServices", INFO, t("set.streamingServices"), t("set.streamingServicesDesc")),
        )
        for (service in ServiceId.entries) {
            val shown = service.id !in hidden
            rows.add(
                SettingsRow(
                    SERVICE_ROW + service.id, TOGGLE, service.brand, "",
                    value = t(if (shown) "set.streamingShown" else "set.streamingHidden"), on = shown,
                ),
            )
        }
        return rows
    }

    private fun appearanceRows(): List<SettingsRow> = listOf(
        SettingsRow("theme", PICKER, t("set.theme"), t("set.themeDesc"), value = choiceLabel("theme", themeId())),
        SettingsRow("accent", PICKER, t("set.accent"), t("set.accentDesc"), value = choiceLabel("accent", accentId()), swatch = accentId()),
        choice("timeFormat", t("set.clock"), t("set.clockDesc")),
    )

    /** "Manage sources" with the count, then one row per source with its type and what it holds. */
    private fun sourceRows(): List<SettingsRow> {
        val list = store.sources()
        val count = when (list.size) {
            0 -> t("set.sourcesNone")
            1 -> t("set.sourcesOne")
            else -> f("set.sourcesMany", "count" to list.size)
        }
        val rows = arrayListOf(SettingsRow("manageSources", LINK, t("set.manageSources"), t("set.manageSourcesDesc"), value = count, icon = "sources"))
        for (s in list) {
            rows.add(SettingsRow("source:${s.id}", LINK, s.name.ifEmpty { t("set.unnamedTitle") }, sourceSummary(s)))
        }
        return rows
    }

    /** "Xtream Codes · 1,204 channels · 310 movies", or "M3U playlist · Not loaded yet". */
    fun sourceSummary(source: Source): String {
        // Named by hand: "m3u" would make the resource name settings_type_m_3u.
        val type = when (source.type) {
            "m3u" -> t("set.typePlaylist")
            "xtream" -> t("set.typeXtream")
            "stalker" -> t("set.typeStalker")
            "demo" -> t("set.typeDemo")
            else -> source.type
        }
        val parts = ArrayList<String>()
        for (kind in listOf(Kind.LIVE, Kind.MOVIE, Kind.SERIES)) {
            val n = source.counts[kind]
            if (n == 1) parts.add(t("set.count.${kind}1")) else if (n > 1) parts.add(f("set.count.$kind", "count" to Sources.formatCount(n)))
        }
        if (parts.isEmpty()) parts.add(t(if (source.lastSync > 0) "set.countNone" else "set.notLoaded"))
        return (listOf(type) + parts).joinToString(" · ")
    }

    private fun filterRows(): List<SettingsRow> = listOf(
        choice("groupLanguage", t("set.groupLanguage"), t("set.groupLanguageDesc")),
        choice("qualityFilter", t("set.quality"), t("set.qualityDesc")),
    )

    private fun parentalRows(): List<SettingsRow> {
        val rows = ArrayList<SettingsRow>()
        val on = parental.isEnabled()
        val unlocked = parental.isUnlocked()
        val ask = parental.mode() == "ask"
        var title: String
        var desc: String
        if (!on) {
            title = t("set.statusOff")
            desc = t("set.statusOffText")
        } else if (unlocked) {
            title = t("set.statusUnlocked")
            desc = t("set.statusUnlockedText")
        } else {
            title = t("set.statusLocked")
            desc = t(if (ask) "set.statusLockedAsk" else "set.statusLockedHide")
        }
        val retry = parental.retryAfter()
        if (retry > 0) desc = f("set.lockoutActive", "time" to positionText(retry))
        rows.add(SettingsRow("status", INFO, title, desc, icon = "lock"))

        if (on) {
            if (unlocked) {
                rows.add(SettingsRow("lockNow", ACTION, t("set.lockNow"), t("set.lockNowDesc")))
            } else {
                rows.add(SettingsRow("unlock", ACTION, t("set.unlock"), t("set.unlockDesc")))
            }
            rows.add(SettingsRow("changePin", ACTION, t("set.changePin"), t("set.changePinDesc")))
        } else {
            rows.add(SettingsRow("setPin", ACTION, t("set.setPin"), t("set.setPinDesc")))
        }
        rows.add(choice("parentalMode", t("set.mode"), t(if (ask) "set.modeAskDesc" else "set.modeHideDesc")))
        rows.add(toggle("autoLockAdult", t("set.autoAdult"), t("set.autoAdultDesc")))
        if (on) rows.add(SettingsRow("turnOff", ACTION, t("set.turnOff"), t("set.turnOffDesc"), danger = true))

        val locks = lockRows()
        val headerDesc = when {
            locks.isEmpty() -> t("set.locksNone")
            on -> t("set.locksText")
            else -> t("set.locksKept")
        }
        rows.add(SettingsRow("locksHeader", INFO, f("set.locksTitle", "count" to locks.size), headerDesc))
        rows.addAll(locks)
        return rows
    }

    /** One row per lock, newest first. */
    fun lockRows(): List<SettingsRow> = store.newestFirst(Store.LOCKS).mapNotNull { e ->
        val d = Parental.describeKey(e.r) ?: return@mapNotNull null
        val name: String
        val where: String
        when (d) {
            is LockTarget.GroupKey -> {
                name = e.n.ifEmpty { d.name }
                where = f("set.lockWhere", "kind" to t("set.kindGroup.${d.kind}"), "source" to sourceName(d.sourceId))
            }
            is LockTarget.ItemKey -> {
                name = e.n.ifEmpty { d.id }
                where = f("set.lockWhere", "kind" to t("set.kind.${d.kind}"), "source" to sourceName(d.sourceId))
            }
        }
        SettingsRow("lock:${e.r}", LOCK, name, where, value = t("set.removeLock"), icon = "lock", key = e.r)
    }

    private fun sourceName(sourceId: String): String {
        val s = store.source(sourceId) ?: return t("set.removedSource")
        return s.name.ifEmpty { t("set.unnamedSource") }
    }

    private fun dataRows(ctx: SettingsContext): List<SettingsRow> {
        val n = store.sources().size
        val refreshDesc = when (n) {
            0 -> t("set.refreshNone")
            1 -> t("set.refreshOne")
            else -> f("set.refreshMany", "count" to n)
        }
        val clearValue = when {
            ctx.busy == "clearCache" -> t("set.clearing")
            ctx.cacheBytes >= 0 -> bytesText(ctx.cacheBytes)
            else -> ""
        }
        val total = ctx.usage["total"] ?: 0
        return listOf(
            SettingsRow("refresh", ACTION, t("set.refreshAll"), refreshDesc, value = ctx.syncText, icon = "refresh"),
            toggle("xtreamXmltv", t("set.xtreamGuide"), t("set.xtreamGuideDesc")),
            SettingsRow("clearCache", ACTION, t("set.clearCache"), t("set.clearCacheDesc"), value = clearValue, icon = "trash"),
            SettingsRow("storage", INFO, t("set.storage"), usageText(ctx.usage), value = if (total > 0) bytesText(total) else ""),
            SettingsRow("reset", ACTION, t("set.reset"), t("set.resetDesc"), danger = true, icon = "alert"),
        )
    }

    private fun aboutRows(ctx: SettingsContext): List<SettingsRow> = listOf(
        SettingsRow("app", INFO, t("app.name"), t("set.aboutApp"), value = if (ctx.version.isNotEmpty()) f("set.version", "version" to ctx.version) else ""),
        SettingsRow("privacy", INFO, t("set.privacy"), t("set.privacyText"), icon = "info"),
        SettingsRow("remote", INFO, t("set.remote"), t("set.remoteText")),
        SettingsRow("fonts", ACTION, t("set.fonts"), t("set.fontsDesc"), icon = "info"),
    )

    // ---- text helpers ----------------------------------------------------------------------------

    /** "512 bytes", "1.2 KB", "16 KB", "3.4 MB", "1.1 GB". */
    fun bytesText(n: Long): String {
        if (n < 1024) return if (n == 1L) t("set.byte") else f("set.bytes", "count" to n)
        var unit = 1024L
        var key = "set.kb"
        if (n >= 1024L * 1024 * 1024) {
            unit = 1024L * 1024 * 1024
            key = "set.gb"
        } else if (n >= 1024L * 1024) {
            unit = 1024L * 1024
            key = "set.mb"
        }
        val tenths = (n * 10 + unit / 2) / unit
        val whole = tenths / 10
        val rest = tenths % 10
        return f(key, "count" to if (rest == 0L) "$whole" else "$whole.$rest")
    }

    /** The biggest parts of the saved data: "Sources 1.2 KB, Favorites 300 bytes, History 96 bytes". */
    fun usageText(usage: Map<String, Long>): String {
        val parts = Store.sections.map { it to (usage[it] ?: 0) }.filter { it.second > 0 }
        if (parts.isEmpty()) return t("set.storageEmpty")
        return parts.sortedByDescending { it.second }.take(4).joinToString(", ") { t("set.section.${it.first}") + " " + bytesText(it.second) }
    }

    /** "Demo: Live channels 120 of 400" while a sync runs, else "". */
    fun syncText(progress: SyncProgress?, sources: List<Source>): String {
        if (progress == null || !progress.active) return ""
        val name = sources.lastOrNull { it.id == progress.sourceId }?.name ?: ""
        val stageKey = "sync.stage.${progress.stage}"
        var label = t(stageKey)
        if (label == stageKey) label = ""
        if (progress.total > 0 && label.isNotEmpty()) label += " " + f("set.ofTotal", "done" to progress.done, "total" to progress.total)
        if (label.isEmpty()) return f("set.updatingName", "name" to name)
        return f("set.updatingStage", "name" to name, "stage" to label)
    }

    /**
     * The footer for the focused row (pane "options") or the section list (pane "sections"), at
     * most three keys. Back on the section list moves focus to the tab bar.
     */
    fun hints(pane: String, row: SettingsRow?, rowCount: Int): List<KeyHint> {
        if (pane != "options") {
            return listOf(KeyHint(t("hint.ok"), t("hint.open")), KeyHint(t("hint.back"), t("hint.tabs")))
        }
        val out = ArrayList<KeyHint>()
        when (row?.kind) {
            TOGGLE -> out.add(KeyHint(t("hint.ok"), t(if (row.on) "set.hintTurnOff" else "set.hintTurnOn")))
            CHOICE -> out.add(KeyHint(t("hint.ok"), t("set.hintChange")))
            PICKER -> out.add(KeyHint(t("hint.ok"), t("set.hintChoose")))
            ACTION -> out.add(KeyHint(t("hint.ok"), t("hint.select")))
            LINK -> out.add(KeyHint(t("hint.ok"), t("hint.open")))
            LOCK -> out.add(KeyHint(t("hint.ok"), t("set.removeLock")))
        }
        if (rowCount > PAGE) out.add(KeyHint(t("hint.revfwd"), t("hint.page")))
        out.add(KeyHint(t("hint.back"), t("set.hintSections")))
        return out
    }
}
