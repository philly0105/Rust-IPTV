// Settings (a port of the Roku SettingsScreen.brs), under the tab bar: sections on the left
// (Appearance, Sources, Playback, Streaming, Filters, Parental controls, Data, About), that section's options
// on the right. Moving through the sections shows each one's options; Select or Right goes into
// them, Left or Back comes out. Up from the top of either list reaches the tab bar, and Back on the
// section list falls through to the shell, which moves focus to the tabs.
//
// What each section holds comes from core/SettingsModel.kt; this file draws it, takes the keys and
// runs the actions: the theme and accent pickers (AppearancePickers.kt), choices (ChoiceDialog),
// the way into Sources, PIN steps (PinFlows.kt), confirmations, the refresh of every source, cache
// clearing and the reset.
package com.philly.tsrustiptv.tv.ui.settings

import android.content.Context
import androidx.compose.foundation.background
import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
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
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.tv.material3.Text
import com.philly.tsrustiptv.core.AccentName
import com.philly.tsrustiptv.core.ErrorCode
import com.philly.tsrustiptv.core.Outcome
import com.philly.tsrustiptv.core.SettingsChoice
import com.philly.tsrustiptv.core.SettingsContext
import com.philly.tsrustiptv.core.SettingsModel
import com.philly.tsrustiptv.core.SettingsRow
import com.philly.tsrustiptv.core.ThemeName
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
                    val out = if (force) app.catalog.refresh(source.id) else app.catalog.sync(source.id)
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

/**
 * One item of the options list: a row (`line` [ROW]), or for a picker its heading ([HEAD]) or one
 * line of its choices. `rowIndex` is the row's position in the section's rows.
 */
private class OptionItem(val key: String, val rowIndex: Int, val line: Int, val choices: List<SettingsChoice> = emptyList(), val lastLine: Boolean = false)

/** Room on each side of the options list's content (see the list). */
private val LIST_INSET: Dp = 6.dp

private const val ROW = -2
private const val HEAD = -1

/** The items of the options list: pickers spread over a heading and lines of choices. */
private fun optionItems(set: SettingsModel, rows: List<SettingsRow>): List<OptionItem> {
    val out = ArrayList<OptionItem>()
    rows.forEachIndexed { i, row ->
        if (row.kind == SettingsModel.PICKER) {
            out.add(OptionItem("${row.id}:head", i, HEAD))
            val choices = set.choices(row.id)
            val lines = if (row.id == "theme") choices.chunked(THEME_CARDS_PER_LINE) else listOf(choices)
            lines.forEachIndexed { l, line -> out.add(OptionItem("${row.id}:$l", i, l, line, l == lines.lastIndex)) }
        } else {
            out.add(OptionItem(row.id, i, ROW))
        }
    }
    return out
}

/**
 * Fades the list out over `edge` at a side where it scrolls on, so a half-shown item melts into
 * the page instead of being cut through its text. The black is only the mask's opacity.
 */
private fun Modifier.fadeEdges(state: LazyListState, edge: Dp = 20.dp): Modifier = this
    .graphicsLayer { compositingStrategy = CompositingStrategy.Offscreen }
    .drawWithContent {
        drawContent()
        val e = edge.toPx()
        if (state.canScrollBackward) {
            drawRect(Brush.verticalGradient(listOf(Color.Transparent, Color.Black), endY = e), size = Size(size.width, e), blendMode = BlendMode.DstIn)
        }
        if (state.canScrollForward) {
            val top = size.height - e
            drawRect(
                Brush.verticalGradient(listOf(Color.Black, Color.Transparent), startY = top, endY = size.height),
                topLeft = Offset(0f, top), size = Size(size.width, e), blendMode = BlendMode.DstIn,
            )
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

    val set = remember {
        SettingsModel(
            app.store, app.parental, settingsWords(context),
            Tsr.accents.map { AccentName(it.id, it.name) }, Tsr.themes.map { ThemeName(it.id, it.name) },
        )
    }
    val flows = remember { SettingsPinFlows(nav, context, set) }
    val version = remember { appVersion(context) }

    var sectionIndex by remember { mutableIntStateOf(0) }
    var pane by remember { mutableStateOf("sections") }
    var focusedRow by remember { mutableIntStateOf(0) }
    var focusedRowId by remember { mutableStateOf("") }
    // Where focus is in a picker's line: its column, and whether it is at the line's end and on
    // the picker's last line (Left, Right and Down stop or move on by these).
    var focusedCol by remember { mutableIntStateOf(0) }
    var focusedColLast by remember { mutableStateOf(true) }
    var focusedLineLast by remember { mutableStateOf(true) }
    var busy by remember { mutableStateOf("") }
    var usage by remember { mutableStateOf(emptyMap<String, Long>()) }
    var cacheBytes by remember { mutableLongStateOf(-1L) }
    var tick by remember { mutableIntStateOf(0) }

    val change by app.store.changes.collectAsState()
    val unlocked by app.parental.unlocked.collectAsState()
    val progress by app.catalog.syncProgress.collectAsState()
    val sourcesStamp by app.store.sourcesChanged.collectAsState()
    val refreshing = RefreshAll.running

    val sections = remember(sourcesStamp) { set.sections() }
    val sectionId = sections[sectionIndex].id
    val rows = remember(sectionId, change, sourcesStamp, unlocked, tick, busy, usage, cacheBytes, refreshing, progress) {
        val syncText = if (refreshing) set.syncText(progress, app.store.sources()).ifEmpty { set.t("set.refreshStarted") } else ""
        set.rows(sectionId, SettingsContext(syncText, busy, version, usage, cacheBytes))
    }
    val currentRows by rememberUpdatedState(rows)
    val items = remember(rows) { optionItems(set, rows) }
    val currentItems by rememberUpdatedState(items)
    // Read here, not inside the list's items, so the cards and swatches redraw when they change.
    val themeId = remember(change) { set.themeId() }
    val accentId = remember(change) { set.accentId() }

    val sectionFocus = remember { List(sections.size) { FocusRequester() } }
    val rowFocus = remember { HashMap<String, FocusRequester>() }
    val listState = remember(sectionId) { LazyListState() }

    /**
     * Focus to the row at `index` (the nearest one when the list got shorter); in a picker, to the
     * choice in use, with the picker's heading scrolled into view.
     */
    fun focusRow(index: Int) {
        scope.launch {
            val list = currentRows
            if (list.isEmpty()) return@launch
            val i = index.coerceIn(0, list.lastIndex)
            val all = currentItems
            val first = all.indexOfFirst { it.rowIndex == i }
            val selected = if (list[i].id == "theme") set.themeId() else set.accentId()
            val target = all.indexOfFirst { it.rowIndex == i && it.choices.any { c -> c.id == selected } }.takeIf { it >= 0 } ?: first
            if (listState.layoutInfo.visibleItemsInfo.none { it.index == target }) listState.scrollToItem(first)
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
        focusedCol = 0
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
        val before = app.store.str(key)
        nav.dialog { dismiss ->
            ChoiceDialog(
                title = set.choiceTitle(key),
                choices = set.choices(key),
                selectedId = before,
                onChosen = { id ->
                    dismiss()
                    when {
                        id == before -> Unit
                        key == "parentalMode" -> flows.authorize(set.t("set.pinAuthTitle"), set.t("set.pinAuth")) {
                            saveSetting(key, id)
                            nav.toast(set.t("set.saved"), ToastKind.Success)
                        }
                        else -> saveSetting(key, id)
                    }
                },
                onClose = dismiss,
            )
        }
    }

    fun flip(row: SettingsRow) {
        if (row.id.startsWith(SettingsModel.SERVICE_ROW)) {
            // A service row is on while the service is shown: flipping it hides or shows it.
            SettingsModel.setServiceHidden(app.store, row.id.substringAfter(':'), hidden = row.on)
        } else if (row.id == "autoLockAdult") {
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
            "fonts" -> nav.dialog { dismiss -> FontLicenceDialog(dismiss) }
            "clearCache" -> if (busy.isEmpty()) confirm("clearCache") { clearCache() }
            "reset" -> if (busy.isEmpty()) confirm("reset") {
                flows.authorize(set.t("set.pinResetTitle"), set.t("set.pinReset")) { reset() }
            }
        }
    }

    /** A theme card or accent swatch chosen: saved, and the app re-themes at once. */
    fun pick(key: String, id: String) {
        if (app.store.str(key) != id) saveSetting(key, id)
    }

    fun select(row: SettingsRow) {
        when (row.kind) {
            // "Manage sources" and each source row: the Sources screen, over Settings.
            SettingsModel.LINK -> nav.push(Route.Sources)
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

    /** Notes where focus is in the options list (pane, row, and place in a picker's line). */
    fun focusedAt(rowIndex: Int, rowId: String, col: Int = 0, colLast: Boolean = true, lineLast: Boolean = true) {
        pane = "options"
        focusedRow = rowIndex
        focusedRowId = rowId
        focusedCol = col
        focusedColLast = colLast
        focusedLineLast = lineLast
    }

    Box(Modifier.fillMaxSize().onPreviewKeys { busy == "reset" }) {
        // No page title: the gear tab above says where this is.
        Row(
            Modifier
                .padding(start = Tsr.layout.contentX, top = Tsr.layout.contentTop, end = Tsr.layout.screenW - Tsr.layout.contentRight)
                .height(Tsr.layout.contentBottom - Tsr.layout.contentTop),
        ) {
            Column(
                Modifier
                    .width(200.dp)
                    .onKeys { key ->
                        when {
                            key.isRightKey -> {
                                if (!key.isRepeat) toOptions()
                                true
                            }
                            // Up from the first section is plain focus movement, into the tab bar.
                            key.isUpKey -> {
                                if (sectionIndex == 0) {
                                    false
                                } else {
                                    selectSection(sectionIndex - 1)
                                    true
                                }
                            }
                            key.isDownKey -> {
                                selectSection(sectionIndex + 1)
                                true
                            }
                            else -> false
                        }
                    }
                    // One focus target for the whole list: Up from the options list then finds
                    // nothing above it here and goes on to the tab bar, not to a section.
                    .focusGroup(),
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
            Box(Modifier.width(1.dp).fillMaxHeight().background(colors.edge))
            // The list reaches LIST_INSET past its content on each side: the faded edges are drawn
            // in a layer of the list's size, and a focused card at either end grows into this room.
            Spacer(Modifier.width(11.dp - LIST_INSET))
            Column(Modifier.weight(1f)) {
                val head = Modifier.padding(horizontal = LIST_INSET)
                Text(sections[sectionIndex].label, head, style = Tsr.type.title, color = colors.fg, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(sections[sectionIndex].lead, head, style = Tsr.type.caption, color = colors.fgMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Spacer(Modifier.height(6.dp))
                key(sectionId) {
                    LazyColumn(
                        Modifier
                            .weight(1f)
                            .fadeEdges(listState)
                            .onKeys { key ->
                                val inPicker = currentRows.getOrNull(focusedRow)?.kind == SettingsModel.PICKER
                                when {
                                    key.isBackKey -> {
                                        if (!key.isRepeat) toSections()
                                        true
                                    }
                                    // Left walks back along a picker's line, and from its start
                                    // (or from a row) goes to the sections.
                                    key.isLeftKey -> {
                                        if (inPicker && focusedCol > 0) {
                                            false
                                        } else {
                                            if (!key.isRepeat) toSections()
                                            true
                                        }
                                    }
                                    // Right walks along a picker's line and stops at its end.
                                    key.isRightKey -> !inPicker || focusedColLast
                                    // Up is plain focus movement: from the top it reaches the tab
                                    // bar. Down stops at the end rather than leave the list.
                                    key.isDownKey -> focusedRow >= rows.lastIndex && (!inPicker || focusedLineLast)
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
                        // Room for a focused card to grow without being clipped.
                        contentPadding = PaddingValues(start = LIST_INSET, top = 6.dp, end = LIST_INSET, bottom = 8.dp),
                        verticalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        items(items, key = { it.key }, contentType = { if (it.line == ROW) rows[it.rowIndex].kind else "picker${it.line.coerceAtMost(0)}" }) { item ->
                            val row = rows[item.rowIndex]
                            when (item.line) {
                                ROW -> {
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
                                        onFocus = { has -> if (has) focusedAt(item.rowIndex, row.id) },
                                    )
                                }
                                HEAD -> PickerHeader(row.title, row.desc, Modifier.padding(top = if (item.rowIndex > 0) 12.dp else 0.dp, bottom = 8.dp))
                                else -> {
                                    val selected = if (row.id == "theme") themeId else accentId
                                    Row(
                                        Modifier.padding(bottom = if (item.lastLine) 4.dp else 8.dp),
                                        horizontalArrangement = Arrangement.spacedBy(if (row.id == "theme") ThemeCardGap else 14.dp),
                                    ) {
                                        item.choices.forEachIndexed { col, choice ->
                                            key(choice.id) {
                                                // The choice in use is where focus lands when the
                                                // picker is entered from the sections.
                                                val requester = remember { FocusRequester() }
                                                if (choice.id == selected) {
                                                    DisposableEffect(row.id, requester) {
                                                        rowFocus[row.id] = requester
                                                        onDispose { rowFocus.remove(row.id, requester) }
                                                    }
                                                }
                                                val onFocus = { has: Boolean ->
                                                    if (has) focusedAt(item.rowIndex, row.id, col, col == item.choices.lastIndex, item.lastLine)
                                                }
                                                if (row.id == "theme") {
                                                    ThemeCard(
                                                        choice, Tsr.palette(choice.id, accentId), current = choice.id == selected,
                                                        modifier = Modifier.focusRequester(requester),
                                                        onClick = { pick("theme", choice.id) }, onFocus = onFocus,
                                                    )
                                                } else {
                                                    val accent = Tsr.accent(choice.id)
                                                    AccentSwatch(
                                                        choice, accent.color, accent.fg, current = choice.id == selected,
                                                        modifier = Modifier.focusRequester(requester),
                                                        onClick = { pick("accent", choice.id) }, onFocus = onFocus,
                                                    )
                                                }
                                            }
                                        }
                                    }
                                }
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
