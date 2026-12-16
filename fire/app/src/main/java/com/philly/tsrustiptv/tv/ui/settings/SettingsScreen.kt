// Settings (a port of the Roku SettingsScreen.brs): sections on the left (Playback, Display,
// Parental controls, Data, About), that section's options on the right. Moving through the
// sections shows each one's options; Select or Right goes into them, Left or Back comes out.
//
// What each section holds comes from core/SettingsModel.kt; this file draws it, takes the keys and
// runs the actions: choices (ChoiceDialog), PIN steps (PinFlows.kt), confirmations, the refresh of
// every source, cache clearing and the reset.
package com.philly.tsrustiptv.tv.ui.settings

import android.content.Context
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.tv.material3.Text
import com.philly.tsrustiptv.core.AccentName
import com.philly.tsrustiptv.core.ErrorCode
import com.philly.tsrustiptv.core.Outcome
import com.philly.tsrustiptv.core.SettingsContext
import com.philly.tsrustiptv.core.SettingsModel
import com.philly.tsrustiptv.core.SettingsRow
import com.philly.tsrustiptv.core.dirBytes
import com.philly.tsrustiptv.core.pageIndex
import com.philly.tsrustiptv.core.storeUsage
import com.philly.tsrustiptv.tv.App
import com.philly.tsrustiptv.tv.ui.Hint
import com.philly.tsrustiptv.tv.ui.LocalNav
import com.philly.tsrustiptv.tv.ui.LocalScreenActive
import com.philly.tsrustiptv.tv.ui.Navigator
import com.philly.tsrustiptv.tv.ui.Route
import com.philly.tsrustiptv.tv.ui.ScreenHints
import com.philly.tsrustiptv.tv.ui.ToastKind
import com.philly.tsrustiptv.tv.ui.Tsr
import com.philly.tsrustiptv.tv.ui.errorText
import com.philly.tsrustiptv.tv.ui.isBackKey
import com.philly.tsrustiptv.tv.ui.isChannelDownKey
import com.philly.tsrustiptv.tv.ui.isChannelUpKey
import com.philly.tsrustiptv.tv.ui.isDownKey
import com.philly.tsrustiptv.tv.ui.isFwdKey
import com.philly.tsrustiptv.tv.ui.isLeftKey
import com.philly.tsrustiptv.tv.ui.isRepeat
import com.philly.tsrustiptv.tv.ui.isRewKey
import com.philly.tsrustiptv.tv.ui.isRightKey
import com.philly.tsrustiptv.tv.ui.isUpKey
import com.philly.tsrustiptv.tv.ui.onKeys
import com.philly.tsrustiptv.tv.ui.onPreviewKeys
import com.philly.tsrustiptv.tv.ui.widgets.MenuItem
import com.philly.tsrustiptv.tv.ui.widgets.Spinner
import com.philly.tsrustiptv.tv.ui.widgets.defaultFocus
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File

/**
 * "Refresh all sources": every source synced again, one after the other. It runs on the app's
 * scope, so it goes on when Settings closes, and there is one for the app.
 */
private object RefreshAll {
    var job: Job? = null
    var running by mutableStateOf(false)

    /**
     * `force`: sync a source even when its catalog is fresh. After Clear cache it is false: a screen
     * that already synced a source again (Home, Live TV) isn't followed by a second sync of it.
     */
    fun start(nav: Navigator, context: Context, set: SettingsModel, quiet: Boolean, force: Boolean = true) {
        val app = App.get()
        val sources = app.store.sources()
        if (sources.isEmpty()) {
            nav.toast(set.t("set.refreshNone"))
            return
        }
        if (running) {
            if (!quiet) nav.toast(set.t("set.refreshRunning"))
            return
        }
        running = true
        if (!quiet) nav.toast(set.t("set.refreshStarted"))
        job = app.scope.launch {
            try {
                val failed = ArrayList<Outcome.Err>()
                var stopped = false
                for (source in sources) {
                    val out = app.catalog.sync(source.id, force = force)
                    if (out !is Outcome.Err) continue
                    // Stopped by Clear cache or Reset, or the source was deleted meanwhile: not a failure.
                    if (out.code == ErrorCode.CANCELLED || app.store.source(source.id) == null) stopped = true else failed.add(out)
                }
                // Cancelled (Clear cache, Reset): whoever cancelled says what happened.
                ensureActive()
                if (failed.isEmpty()) {
                    if (!stopped) nav.toast(set.t("set.refreshDone"), ToastKind.Success)
                } else {
                    nav.toast(
                        set.f("set.refreshFailed", "count" to failed.size, "total" to sources.size, "error" to errorText(context, failed[0])),
                        ToastKind.Error,
                    )
                }
            } finally {
                running = false
            }
        }
    }
}

private fun appVersion(context: Context): String = try {
    context.packageManager.getPackageInfo(context.packageName, 0).versionName ?: ""
} catch (e: Exception) {
    ""
}

@Composable
fun SettingsScreen() {
    val app = App.get()
    val nav = LocalNav.current
    val context = LocalContext.current
    val active = LocalScreenActive.current
    val scope = rememberCoroutineScope()
    val colors = Tsr.colors

    val set = remember { SettingsModel(app.store, app.parental, settingsWords(context), Tsr.accents.map { AccentName(it.id, it.name) }) }
    val flows = remember { SettingsPinFlows(nav, context, set) }
    val sections = remember { set.sections() }
    val version = remember { appVersion(context) }

    var sectionIndex by remember { mutableIntStateOf(0) }
    var pane by remember { mutableStateOf("sections") }
    var focusedRow by remember { mutableIntStateOf(0) }
    var focusedRowId by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf("") }
    var usage by remember { mutableStateOf(emptyMap<String, Long>()) }
    var cacheBytes by remember { mutableLongStateOf(-1L) }
    var tick by remember { mutableIntStateOf(0) }

    val change by app.store.changes.collectAsState()
    val unlocked by app.parental.unlocked.collectAsState()
    val progress by app.catalog.syncProgress.collectAsState()
    val refreshing = RefreshAll.running

    val sectionId = sections[sectionIndex].id
    val rows = remember(sectionId, change, unlocked, tick, busy, usage, cacheBytes, refreshing, progress) {
        val syncText = if (refreshing) set.syncText(progress, app.store.sources()).ifEmpty { set.t("set.refreshStarted") } else ""
        set.rows(sectionId, SettingsContext(syncText, busy, version, usage, cacheBytes))
    }
    val currentRows by rememberUpdatedState(rows)

    val sectionFocus = remember { List(sections.size) { FocusRequester() } }
    val rowFocus = remember { HashMap<String, FocusRequester>() }
    val listState = remember(sectionId) { LazyListState() }

    /** Focus to the row at `index` (the nearest one when the list got shorter). */
    fun focusRow(index: Int) {
        scope.launch {
            val list = currentRows
            if (list.isEmpty()) return@launch
            val i = index.coerceIn(0, list.lastIndex)
            if (listState.layoutInfo.visibleItemsInfo.none { it.index == i }) listState.scrollToItem(i)
            withFrameNanos { }
            try {
                rowFocus[list[i].id]?.requestFocus()
            } catch (e: IllegalStateException) {
                // The row isn't placed (the screen is covered): the shell restores focus later.
            }
        }
    }

    fun focusSection(index: Int) {
        try {
            sectionFocus[index].requestFocus()
        } catch (e: IllegalStateException) {
            // Not placed yet.
        }
    }

    fun toSections() {
        pane = "sections"
        focusSection(sectionIndex)
    }

    fun toOptions() {
        if (rows.isEmpty()) return
        pane = "options"
        focusRow(focusedRow)
    }

    fun selectSection(index: Int) {
        if (index !in sections.indices || index == sectionIndex) return
        sectionIndex = index
        focusedRow = 0
        focusedRowId = ""
        focusSection(index)
    }

    // The focused row went away (a lock removed, "Set PIN" turned into "Unlock"): focus stays at
    // the same position.
    val rowIds = remember(rows) { rows.map { it.id } }
    LaunchedEffect(rowIds, active) {
        if (active && pane == "options" && focusedRowId.isNotEmpty() && focusedRowId !in rowIds) focusRow(focusedRow)
    }

    // Leaving the app ends this visit's PIN authorization, as it ends the session unlock.
    LifecycleEventEffect(Lifecycle.Event.ON_STOP) { flows.authOk = false }

    // The wrong-PIN wait counts down on the Parental status row.
    LaunchedEffect(sectionId, change) {
        if (sectionId != "parental") return@LaunchedEffect
        while (app.parental.retryAfter() > 0) {
            delay(1000)
            tick++
        }
    }

    // Storage use: real file sizes, read off the main thread once the Store has written.
    LaunchedEffect(sectionId, change, busy) {
        if (sectionId != "data") return@LaunchedEffect
        delay(150)
        val (u, c) = withContext(Dispatchers.IO) {
            app.store.flush()
            storeUsage(File(context.filesDir, "store")) to dirBytes(app.cache.root)
        }
        usage = u
        cacheBytes = c
    }

    // ---- actions ---------------------------------------------------------------------------------

    fun saveSetting(key: String, value: String) {
        app.store.setSetting(key, value)
    }

    fun openChoice(key: String) {
        val accent = key == "accent"
        val before = app.store.str(key)
        val selected = if (accent) set.accentId() else before
        nav.dialog { dismiss ->
            ChoiceDialog(
                title = set.choiceTitle(key),
                message = if (accent) set.t("set.choose.accentText") else "",
                choices = set.choices(key),
                selectedId = selected,
                // Trying each accent as focus moves over it: the theme follows the setting.
                onFocused = { id -> if (accent && app.store.str("accent") != id) saveSetting("accent", id) },
                onChosen = { id ->
                    dismiss()
                    when {
                        accent -> saveSetting("accent", id)
                        id == before -> Unit
                        key == "parentalMode" -> flows.authorize(set.t("set.pinAuthTitle"), set.t("set.pinAuth")) {
                            saveSetting(key, id)
                            nav.toast(set.t("set.saved"), ToastKind.Success)
                        }
                        else -> saveSetting(key, id)
                    }
                },
                onClose = {
                    dismiss()
                    if (accent && app.store.str("accent") != before) saveSetting("accent", before)
                },
            )
        }
    }

    fun flip(row: SettingsRow) {
        if (row.id == "autoLockAdult") {
            flows.authorize(set.t("set.pinAuthTitle"), set.t("set.pinAuth")) {
                app.store.setSetting(row.id, !row.on)
                nav.toast(set.t("set.saved"), ToastKind.Success)
            }
        } else {
            app.store.setSetting(row.id, !row.on)
        }
    }

    fun removeLock(row: SettingsRow) {
        flows.authorize(set.t("set.pinRemoveLockTitle"), set.f("set.pinRemoveLock", "name" to row.title)) {
            app.store.setLocked(row.key, row.title, false)
            nav.toast(set.f("set.lockRemoved", "name" to row.title), ToastKind.Success)
        }
    }

    fun clearCache() {
        if (busy.isNotEmpty()) return
        busy = "clearCache"
        app.scope.launch {
            // A refresh that is writing the cache stops first, and starts over afterwards.
            RefreshAll.job?.cancelAndJoin()
            // Other syncs and guide downloads stop too, so nothing writes into the wiped cache.
            app.epg.reset()
            app.catalog.clearAll()
            busy = ""
            if (app.store.sources().isNotEmpty()) {
                nav.toast(set.t("set.cleared"), ToastKind.Success)
                RefreshAll.start(nav, context, set, quiet = true, force = false)
            } else {
                nav.toast(set.t("set.clearedNoSources"), ToastKind.Success)
            }
        }
    }

    /** Forgets everything, then opens the welcome screen once the cache is gone too. */
    fun reset() {
        if (busy.isNotEmpty()) return
        busy = "reset"
        app.scope.launch {
            RefreshAll.job?.cancelAndJoin()
            app.parental.lock()
            app.store.clearAll()
            // A queued sync then finds its source gone; the one running is stopped.
            app.epg.reset()
            app.catalog.clearAll()
            nav.go(Route.Welcome)
        }
    }

    fun confirm(what: String, onYes: () -> Unit) {
        nav.confirm(set.t("set.${what}Title"), set.t("set.${what}Text"), confirmLabel = set.t("set.${what}Button"), danger = true) { yes ->
            if (yes) onYes()
        }
    }

    fun action(id: String) {
        when (id) {
            "setPin" -> flows.newPin(set.t("set.pinChooseTitle"), changing = false)
            "changePin" -> flows.authorize(set.t("set.pinCurrentTitle"), set.t("set.pinCurrent")) {
                flows.newPin(set.t("set.pinChangeTitle"), changing = true)
            }
            "unlock" -> unlockWithPin(nav, context, message = set.t("set.unlockDesc")) {
                flows.authOk = true
                nav.toast(set.t("set.unlocked"), ToastKind.Success)
            }
            "lockNow" -> {
                app.parental.lock()
                flows.authOk = false
                nav.toast(set.t("set.lockedNow"), ToastKind.Success)
            }
            "turnOff" -> confirm("turnOff") {
                flows.authorize(set.t("set.pinTurnOffTitle"), set.t("set.turnOffText")) {
                    app.parental.clearPin()
                    flows.authOk = false
                    nav.toast(set.t("set.turnedOff"), ToastKind.Success)
                }
            }
            "refresh" -> RefreshAll.start(nav, context, set, quiet = false)
            "clearCache" -> if (busy.isEmpty()) confirm("clearCache") { clearCache() }
            "reset" -> if (busy.isEmpty()) confirm("reset") {
                flows.authorize(set.t("set.pinResetTitle"), set.t("set.pinReset")) { reset() }
            }
        }
    }

    fun select(row: SettingsRow) {
        when (row.kind) {
            SettingsModel.TOGGLE -> flip(row)
            SettingsModel.CHOICE -> openChoice(row.id)
            SettingsModel.LOCK -> removeLock(row)
            SettingsModel.ACTION -> action(row.id)
        }
    }

    /** Menu on a lock row offers to remove it; other rows have nothing more than Select does. */
    fun openRowMenu(row: SettingsRow) {
        nav.menu(row.title, listOf(MenuItem("removeLock", set.t("set.removeLock")))) { removeLock(row) }
    }

    // ---- the screen ------------------------------------------------------------------------------

    if (busy == "reset") {
        ScreenHints()
    } else {
        ScreenHints(*set.hints(pane, rows.getOrNull(focusedRow), rows.size).map { Hint(it.key, it.label) }.toTypedArray())
    }

    Box(Modifier.fillMaxSize().onPreviewKeys { busy == "reset" }) {
        Column(Modifier.fillMaxSize().padding(start = Tsr.layout.contentX, top = Tsr.layout.safeY, end = Tsr.layout.safeX)) {
            Text(set.t("nav.settings"), style = Tsr.type.headline, color = colors.fg)
            Spacer(Modifier.height(20.dp))
            Row {
                Column(
                    Modifier
                        .width(180.dp)
                        .padding(top = 5.dp)
                        .onKeys { key ->
                            when {
                                key.isRightKey -> {
                                    if (!key.isRepeat) toOptions()
                                    true
                                }
                                key.isUpKey -> {
                                    selectSection(sectionIndex - 1)
                                    true
                                }
                                key.isDownKey -> {
                                    selectSection(sectionIndex + 1)
                                    true
                                }
                                else -> false
                            }
                        },
                    verticalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    sections.forEachIndexed { i, section ->
                        SectionItem(
                            section,
                            current = i == sectionIndex,
                            modifier = Modifier.defaultFocus(i == 0).focusRequester(sectionFocus[i]),
                            onClick = { toOptions() },
                            onFocus = { has ->
                                // Focus that arrives without a key (the shell giving the screen
                                // focus back) goes on to where it belongs.
                                if (has) {
                                    if (pane == "options") focusRow(focusedRow) else if (i != sectionIndex) scope.launch { focusSection(sectionIndex) }
                                }
                            },
                        )
                    }
                }
                Spacer(Modifier.width(12.dp))
                Box(Modifier.padding(top = 5.dp).width(1.dp).height(408.dp).background(colors.edge))
                Spacer(Modifier.width(11.dp))
                Column(Modifier.weight(1f)) {
                    Text(sections[sectionIndex].label, style = Tsr.type.title, color = colors.fg)
                    Text(sections[sectionIndex].lead, style = Tsr.type.caption, color = colors.fgMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Spacer(Modifier.height(10.dp))
                    key(sectionId) {
                        LazyColumn(
                            Modifier
                                .height(360.dp)
                                .onKeys { key ->
                                    when {
                                        key.isLeftKey || key.isBackKey -> {
                                            if (!key.isRepeat) toSections()
                                            true
                                        }
                                        key.isRightKey -> true
                                        // Up and Down stop at the ends rather than leave the list.
                                        key.isUpKey -> focusedRow <= 0
                                        key.isDownKey -> focusedRow >= rows.lastIndex
                                        key.isRewKey || key.isChannelUpKey -> {
                                            focusRow(pageIndex(focusedRow, -1, SettingsModel.PAGE, rows.size))
                                            true
                                        }
                                        key.isFwdKey || key.isChannelDownKey -> {
                                            focusRow(pageIndex(focusedRow, 1, SettingsModel.PAGE, rows.size))
                                            true
                                        }
                                        else -> false
                                    }
                                },
                            state = listState,
                            verticalArrangement = Arrangement.spacedBy(4.dp),
                        ) {
                            itemsIndexed(rows, key = { _, row -> row.id }, contentType = { _, row -> row.kind }) { index, row ->
                                val requester = remember { FocusRequester() }
                                DisposableEffect(row.id) {
                                    rowFocus[row.id] = requester
                                    onDispose { rowFocus.remove(row.id, requester) }
                                }
                                OptionRow(
                                    row,
                                    working = (row.id == "refresh" && refreshing) || (row.id == "clearCache" && busy == "clearCache"),
                                    modifier = Modifier.focusRequester(requester),
                                    onClick = if (row.kind == SettingsModel.INFO) null else ({ select(row) }),
                                    onMenu = if (row.kind == SettingsModel.LOCK) ({ openRowMenu(row) }) else null,
                                    onFocus = { has ->
                                        if (has) {
                                            pane = "options"
                                            focusedRow = index
                                            focusedRowId = row.id
                                        }
                                    },
                                )
                            }
                        }
                    }
                }
            }
        }
        if (busy == "reset") {
            Box(Modifier.fillMaxSize().background(colors.scrim), contentAlignment = Alignment.Center) {
                Spinner(Modifier.background(colors.surface2, RoundedCornerShape(10.dp)).padding(horizontal = 28.dp, vertical = 20.dp), size = 40.dp, text = set.t("set.resetting"))
            }
        }
    }
}
