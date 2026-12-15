// What the Settings screen shows, as plain data: a port of roku/app/components/lib/Settings.brs.
// Sections, the rows of each section, choices, values and the text helpers of this area.
//
// The text comes through `Words`, the area's string table looked up by the Roku key ("set.upNext",
// "nav.home"); the app answers from its string resources, a test from the same files. A key with
// no text shows itself. Placeholders are named, as on Roku: "{count} of {total}".
//
// A row has a kind:
//   toggle (Select flips `on`) | choice (Select opens a list) | action | lock (Select removes the
//   lock `key`) | info (nothing to do)
// `swatch` is an accent id drawn as a colour before the value (the accent row and its choices).
//
// What differs from Roku: there is no 16 KB budget, so the storage row is plain info with the real
// size of the saved files, and the cache row shows the size of the cache.
package com.philly.tsrustiptv.core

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

data class SettingsSection(val id: String, val label: String, val lead: String, val icon: String)

/** One choice of a choice setting. `swatch` is an accent id (the accent picker), else "". */
data class SettingsChoice(val id: String, val label: String, val swatch: String = "")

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
) {
    companion object {
        const val TOGGLE = "toggle"
        const val CHOICE = "choice"
        const val ACTION = "action"
        const val LOCK = "lock"
        const val INFO = "info"

        /** Rows a page of the options list holds (Rewind and Fast forward jump this far). */
        const val PAGE = 6

        private val railIds = listOf("home", "live", "guide", "movies", "series", "search", "library", "sources", "settings")
    }

    fun t(key: String): String = words.t(key)

    /** The text of a key with its "{name}" placeholders filled. */
    fun f(key: String, vararg values: Pair<String, Any>): String {
        var out = t(key)
        for ((k, v) in values) out = out.replace("{$k}", v.toString())
        return out
    }

    // ---- sections --------------------------------------------------------------------------------

    fun sections(): List<SettingsSection> = listOf(
        SettingsSection("playback", t("set.playback"), t("set.playbackLead"), "play"),
        SettingsSection("display", t("set.display"), t("set.displayLead"), "star"),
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
            SettingsChoice("lastChannel", t("set.lastChannel")),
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

    /** The id of the accent in use (amber for an unknown one, as the theme does). */
    fun accentId(): String {
        val id = store.str("accent")
        return if (accents.any { it.id == id }) id else accents.firstOrNull()?.id ?: ""
    }

    // ---- rows ------------------------------------------------------------------------------------

    /** The rows of one section. */
    fun rows(sectionId: String, ctx: SettingsContext = SettingsContext()): List<SettingsRow> = when (sectionId) {
        "playback" -> playbackRows()
        "display" -> displayRows()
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

    private fun displayRows(): List<SettingsRow> = listOf(
        choice("timeFormat", t("set.clock"), t("set.clockDesc")),
        choice("accent", t("set.accent"), t("set.accentDesc")).copy(swatch = accentId()),
        choice("qualityFilter", t("set.quality"), t("set.qualityDesc")),
        choice("groupLanguage", t("set.groupLanguage"), t("set.groupLanguageDesc")),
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

    /** The footer for the focused row (pane "options") or the section list (pane "sections"). */
    fun hints(pane: String, row: SettingsRow?, rowCount: Int): List<KeyHint> {
        if (pane != "options") {
            return listOf(KeyHint(t("hint.ok"), t("hint.open")), KeyHint(t("hint.left"), t("hint.menu")), KeyHint(t("hint.back"), t("nav.home")))
        }
        val out = ArrayList<KeyHint>()
        when (row?.kind) {
            TOGGLE -> out.add(KeyHint(t("hint.ok"), t(if (row.on) "set.hintTurnOff" else "set.hintTurnOn")))
            CHOICE -> out.add(KeyHint(t("hint.ok"), t("set.hintChange")))
            ACTION -> out.add(KeyHint(t("hint.ok"), t("hint.select")))
            LOCK -> out.add(KeyHint(t("hint.ok"), t("set.removeLock")))
        }
        out.add(KeyHint(t("hint.left"), t("set.hintSections")))
        if (rowCount > PAGE) out.add(KeyHint(t("hint.revfwd"), t("hint.page")))
        out.add(KeyHint(t("hint.back"), t("set.hintSections")))
        return out
    }
}
