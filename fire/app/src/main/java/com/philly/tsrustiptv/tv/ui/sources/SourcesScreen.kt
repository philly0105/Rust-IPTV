// Sources (sources area; a port of the Roku SourcesScreen): the saved sources with status, account
// details and actions.
//
// Focus is in one of two places: a row of the list at the left (the last row is "Add source"), or
// the panel at the right (the Refresh / Edit / Delete buttons of a source, or the Add cards).
// Select or Right moves into the panel, Left or Back comes back, Menu opens the same actions as a
// menu, Play refreshes. The row whose panel has focus is drawn as current. Sources opens over
// Settings, so Back from the list goes back there.
//
// Per source, while this screen lives: what a refresh asked here is doing, what the last failed
// one said, and the account call's answer (fetched for the focused source after a short pause, so
// scrolling doesn't send a request per row).
package com.philly.tsrustiptv.tv.ui.sources

import android.content.Context
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.tv.material3.Icon
import androidx.tv.material3.Text
import com.philly.tsrustiptv.core.Account
import com.philly.tsrustiptv.core.Counts
import com.philly.tsrustiptv.core.ErrorCode
import com.philly.tsrustiptv.core.Outcome
import com.philly.tsrustiptv.core.Source
import com.philly.tsrustiptv.core.Sources
import com.philly.tsrustiptv.core.SyncProgress
import com.philly.tsrustiptv.core.demoSource
import com.philly.tsrustiptv.core.nowSec
import com.philly.tsrustiptv.core.pageIndex
import com.philly.tsrustiptv.tv.App
import com.philly.tsrustiptv.tv.R
import com.philly.tsrustiptv.tv.ui.Hint
import com.philly.tsrustiptv.tv.ui.LocalNav
import com.philly.tsrustiptv.tv.ui.LocalScreenActive
import com.philly.tsrustiptv.tv.ui.Navigator
import com.philly.tsrustiptv.tv.ui.OnResult
import com.philly.tsrustiptv.tv.ui.Route
import com.philly.tsrustiptv.tv.ui.ScreenHints
import com.philly.tsrustiptv.tv.ui.ToastKind
import com.philly.tsrustiptv.tv.ui.Tsr
import com.philly.tsrustiptv.tv.ui.isBackKey
import com.philly.tsrustiptv.tv.ui.isDownKey
import com.philly.tsrustiptv.tv.ui.isFwdKey
import com.philly.tsrustiptv.tv.ui.isLeftKey
import com.philly.tsrustiptv.tv.ui.isMenuKey
import com.philly.tsrustiptv.tv.ui.isPlayKey
import com.philly.tsrustiptv.tv.ui.isRepeat
import com.philly.tsrustiptv.tv.ui.isRewKey
import com.philly.tsrustiptv.tv.ui.isRightKey
import com.philly.tsrustiptv.tv.ui.isUpKey
import com.philly.tsrustiptv.tv.ui.onKeys
import com.philly.tsrustiptv.tv.ui.syncDoneText
import com.philly.tsrustiptv.tv.ui.widgets.ActionButton
import com.philly.tsrustiptv.tv.ui.widgets.MenuItem
import com.philly.tsrustiptv.tv.ui.widgets.ProgressBar
import com.philly.tsrustiptv.tv.ui.widgets.Spinner
import com.philly.tsrustiptv.tv.ui.widgets.defaultFocus
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** The list key of the "Add source" row (source ids never start with a plus). */
private const val ADD = "+add"

/** Asks for focus on whichever row is current. */
private const val CURRENT = "+current"

/** Rows a page of Rewind / Fast forward moves. */
private const val PAGE = 6

/** What the account call said about a source. */
private sealed interface AccountState {
    data object Loading : AccountState
    data object Failed : AccountState
    data class Loaded(val account: Account?) : AccountState
}

/** The list as it was last drawn, to keep the focused row when it changes. */
private class Shown {
    var keys = emptyList<String>()
    var index = 0
}

/** What a source's row and panel say about its catalog. `progress` below 0 means no bar. */
private class CatalogStatus(val text: String, val tone: String, val progress: Float)

/**
 * What this screen knows about its sources while it lives. Refreshes run on the app's scope, so
 * one started here finishes (and says so) after the screen is left.
 */
private class SourcesModel(private val app: App, private val nav: Navigator, private val context: Context) {
    val refreshing = mutableStateMapOf<String, Boolean>()
    val failed = mutableStateMapOf<String, String>()
    val accounts = mutableStateMapOf<String, AccountState>()

    fun status(source: Source, progress: SyncProgress?, now: Long): CatalogStatus = when {
        Sources.isSyncing(progress, source.id) ->
            CatalogStatus(progressText(context, progress), "accent", Sources.progressFraction(progress).toFloat())
        refreshing.containsKey(source.id) -> CatalogStatus(context.getString(R.string.sources_queued), "accent", -1f)
        failed.containsKey(source.id) -> CatalogStatus(context.getString(R.string.sources_last_error), "bad", -1f)
        else -> CatalogStatus(phraseText(context, Sources.updatedText(source, now)), "muted", -1f)
    }

    fun refresh(source: Source) {
        if (refreshing.containsKey(source.id)) return
        refreshing[source.id] = true
        failed.remove(source.id)
        nav.toast(context.getString(R.string.sources_refreshing, source.name))
        app.scope.launch {
            val out = app.catalog.refresh(source.id)
            refreshing.remove(source.id)
            val name = app.store.source(source.id)?.name ?: source.name
            when (out) {
                is Outcome.Ok -> {
                    // The account may have changed with the catalog: ask again.
                    accounts.remove(source.id)
                    nav.toast(syncDoneText(app, source.copy(name = name), refresh = true), ToastKind.Success)
                }
                is Outcome.Err -> {
                    // Stopped by Clear cache or Reset, or deleted meanwhile: nothing failed.
                    if (out.code == ErrorCode.CANCELLED || app.store.source(source.id) == null) return@launch
                    val text = fixText(context, source, out.code)
                    failed[source.id] = text
                    nav.toast(context.getString(R.string.sync_failed, name) + " " + text, ToastKind.Error)
                }
            }
        }
    }

    fun delete(source: Source) {
        app.store.deleteSource(source.id)
        // The cached catalog, guide and info files go too.
        app.scope.launch { app.catalog.forget(source.id) }
        accounts.remove(source.id)
        failed.remove(source.id)
        nav.toast(context.getString(R.string.sources_deleted, source.name))
    }

    /** Asks for a source's account unless it is known. Cancelled when focus moves on. */
    suspend fun loadAccount(source: Source) {
        val known = accounts[source.id]
        if (!Sources.hasAccount(source.type) || known is AccountState.Loaded || known is AccountState.Failed) return
        delay(400)
        accounts[source.id] = AccountState.Loading
        try {
            accounts[source.id] = when (val out = app.catalog.account(source.id)) {
                is Outcome.Ok -> AccountState.Loaded(out.data)
                is Outcome.Err -> if (out.code == ErrorCode.UNSUPPORTED) AccountState.Loaded(null) else AccountState.Failed
            }
        } finally {
            if (accounts[source.id] == AccountState.Loading) accounts.remove(source.id)
        }
    }
}

@Composable
fun SourcesScreen() {
    val app = App.get()
    val nav = LocalNav.current
    val context = LocalContext.current.applicationContext
    val active = LocalScreenActive.current
    val colors = Tsr.colors
    val model = remember { SourcesModel(app, nav, context) }

    val stamp by app.store.sourcesChanged.collectAsState()
    val progress by app.catalog.syncProgress.collectAsState()
    val titles by app.indexer.revision.collectAsState()
    // Read again when a sync ends too, and when the background index is through with the title
    // lists: one that found nothing new moves only the source's "Updated" time, which
    // sourcesChanged does not announce.
    val sources = remember(stamp, progress?.active, titles) { app.store.sources() }
    val max = Sources.maxSources
    val full = sources.size >= max
    val hasDemo = sources.any { it.id == demoSource().id }

    // The row the panel shows: kept by id, else by position, when the list changes.
    val keys = sources.map { it.id } + ADD
    var wantedKey by remember { mutableStateOf(keys[0]) }
    val before = remember { Shown() }
    val index = if (wantedKey in keys) keys.indexOf(wantedKey) else Sources.keepIndex(before.keys, before.index, keys, keys.size)
    val currentKey = keys[index]
    val current = sources.getOrNull(index)
    SideEffect {
        before.keys = keys
        before.index = index
        if (wantedKey != currentKey) wantedKey = currentKey
    }

    val rowFocus = remember { HashMap<String, FocusRequester>() }
    val panelFocus = remember { List(3) { FocusRequester() } }
    var panelAt by remember { mutableIntStateOf(0) }
    var inPanel by remember { mutableStateOf(false) }
    // The row that should take focus once the screen is on top again: a source's id, or CURRENT.
    var focusRow by remember { mutableStateOf<String?>(null) }
    val latestKey by rememberUpdatedState(currentKey)

    fun requestFocus(requester: FocusRequester?) {
        try {
            requester?.requestFocus()
        } catch (e: IllegalStateException) {
            // Not on screen (any more): focus stays where it is.
        }
    }

    // Nothing left to show: back to the first-run screen.
    LaunchedEffect(sources.isEmpty()) {
        if (sources.isEmpty()) nav.go(Route.Welcome)
    }

    // Focus to the current row once the shell has put focus back (after a dialog or a pop).
    // Its own state, not the current row: focus the shell hands back meanwhile moves that.
    LaunchedEffect(focusRow, active) {
        val row = focusRow
        if (row != null && active) {
            delay(120)
            requestFocus(rowFocus[if (row == CURRENT) latestKey else row])
            focusRow = null
        }
    }

    // "Updated 5 min ago" moves on while the screen is open.
    var now by remember { mutableLongStateOf(nowSec()) }
    LaunchedEffect(active) {
        while (active) {
            now = nowSec()
            delay(30_000)
        }
    }

    val accountKnown = current?.let { model.accounts[it.id] }
    val accountSettled = accountKnown is AccountState.Loaded || accountKnown is AccountState.Failed
    LaunchedEffect(current?.id, accountSettled, active) {
        if (active && current != null) model.loadAccount(current)
    }

    OnResult { result ->
        val saved = result.value as? SourceSaved ?: return@OnResult
        wantedKey = saved.sourceId
        model.accounts.remove(saved.sourceId)
        model.failed.remove(saved.sourceId)
        focusRow = saved.sourceId
    }

    fun addDemo() {
        val demo = demoSource().copy(name = context.getString(R.string.demo_name))
        if (!app.store.saveSource(demo)) {
            nav.toast(fullText(context), ToastKind.Error)
            return
        }
        nav.toast(context.getString(R.string.sources_demo_added), ToastKind.Success)
        wantedKey = demo.id
        focusRow = demo.id
        model.refresh(demo)
    }

    fun askDelete(source: Source) {
        nav.confirm(
            title = context.getString(R.string.sources_delete_title, source.name),
            message = context.getString(R.string.sources_delete_body),
            confirmLabel = context.getString(R.string.common_delete),
            cancelLabel = context.getString(R.string.common_cancel),
            danger = true,
        ) { yes ->
            if (yes) {
                model.delete(source)
                // The Delete button would get focus back when the dialog closes; the list is safer.
                focusRow = CURRENT
            }
        }
    }

    fun showMenu(source: Source?) {
        if (source != null) {
            val items = listOf(
                MenuItem("refresh", context.getString(R.string.sources_refresh)),
                MenuItem("edit", context.getString(R.string.sources_edit)),
                MenuItem("delete", context.getString(R.string.sources_delete), danger = true),
            )
            nav.menu(source.name, items) { id ->
                when (id) {
                    "refresh" -> model.refresh(source)
                    "edit" -> nav.push(Route.SourceEditor(source.id))
                    "delete" -> askDelete(source)
                }
            }
        } else if (!full) {
            val items = listOfNotNull(
                MenuItem("phone", context.getString(R.string.sources_add_phone)),
                MenuItem("remote", context.getString(R.string.sources_add_remote)),
                if (hasDemo) null else MenuItem("demo", context.getString(R.string.sources_add_demo)),
            )
            nav.menu(context.getString(R.string.sources_add), items) { id ->
                when (id) {
                    "phone" -> nav.push(Route.PhoneAdd)
                    "remote" -> nav.push(Route.SourceEditor())
                    "demo" -> addDemo()
                }
            }
        }
    }

    /** How many things the panel offers for the current row. */
    val panelCount = if (current != null) 3 else if (full) 0 else if (hasDemo) 2 else 3

    fun enterPanel() {
        if (panelCount > 0) requestFocus(panelFocus[0])
    }

    val ok = stringResource(R.string.hint_ok)
    val back = stringResource(R.string.hint_back)
    val toSettings = Hint(back, stringResource(R.string.nav_settings))
    when {
        inPanel -> ScreenHints(
            Hint(ok, stringResource(R.string.sources_hint_choose)),
            Hint(back, stringResource(R.string.sources_hint_list)),
        )
        current != null -> ScreenHints(
            Hint(ok, stringResource(R.string.sources_hint_actions)),
            Hint(stringResource(R.string.hint_play), stringResource(R.string.sources_refresh)),
            Hint(stringResource(R.string.hint_options), stringResource(R.string.hint_more)),
            toSettings,
        )
        full -> ScreenHints(toSettings)
        else -> ScreenHints(Hint(ok, stringResource(R.string.hint_open)), toSettings)
    }

    Column(Modifier.fillMaxSize().padding(start = Tsr.layout.contentX, top = Tsr.layout.safeY, end = Tsr.layout.safeX)) {
        Text(stringResource(R.string.nav_sources), style = Tsr.type.headline, color = colors.fg)
        Text(stringResource(R.string.sources_count_of, sources.size, max), style = Tsr.type.body, color = colors.fgMuted)
        Spacer(Modifier.height(16.dp))
        Row(Modifier.weight(1f).padding(bottom = Tsr.layout.screenH - Tsr.layout.contentBottom)) {
            // ---- the list ----
            Column(
                Modifier
                    .width(380.dp)
                    .onKeys { key ->
                        when {
                            key.isUpKey || key.isDownKey -> {
                                val to = index + if (key.isDownKey) 1 else -1
                                if (to in keys.indices) requestFocus(rowFocus[keys[to]])
                                true
                            }
                            key.isRewKey || key.isFwdKey -> {
                                requestFocus(rowFocus[keys[pageIndex(index, if (key.isFwdKey) 1 else -1, PAGE, keys.size)]])
                                true
                            }
                            key.isRightKey -> {
                                enterPanel()
                                true
                            }
                            key.isPlayKey -> {
                                if (!key.isRepeat && current != null) model.refresh(current)
                                true
                            }
                            else -> false
                        }
                    }
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                for (rowKey in keys) {
                    key(rowKey) {
                        val source = sources.firstOrNull { it.id == rowKey }
                        val requester = remember { FocusRequester() }.also { rowFocus[rowKey] = it }
                        val rowModifier = Modifier.defaultFocus(rowKey == currentKey).focusRequester(requester)
                        val onFocus = { has: Boolean -> if (has) wantedKey = rowKey }
                        if (source != null) {
                            val status = model.status(source, progress, now)
                            SourceListRow(
                                icon = typeIcon(source.type),
                                title = source.name,
                                detail = typeLabel(context, source.type),
                                counts = countChips(source.counts),
                                status = status.text,
                                tone = status.tone,
                                progress = status.progress,
                                current = inPanel && rowKey == currentKey,
                                onClick = { enterPanel() },
                                onMenu = { showMenu(source) },
                                onFocus = onFocus,
                                modifier = rowModifier,
                            )
                        } else {
                            SourceListRow(
                                icon = R.drawable.ic_sources_add,
                                title = stringResource(R.string.sources_add),
                                detail = if (full) stringResource(R.string.sources_full, max) else stringResource(R.string.sources_add_hint),
                                counts = emptyList(),
                                status = "",
                                tone = "muted",
                                progress = -1f,
                                current = inPanel && rowKey == currentKey,
                                onClick = { enterPanel() },
                                onMenu = { showMenu(null) },
                                onFocus = onFocus,
                                modifier = rowModifier,
                            )
                        }
                    }
                }
            }
            Spacer(Modifier.width(20.dp))

            // ---- the panel ----
            Box(
                Modifier
                    .weight(1f)
                    .fillMaxHeight()
                    .clip(RoundedCornerShape(Tsr.layout.sheet))
                    .background(colors.surface)
                    .onFocusChanged { inPanel = it.hasFocus }
                    .onKeys { key ->
                        when {
                            key.isBackKey -> {
                                if (!key.isRepeat) requestFocus(rowFocus[currentKey])
                                true
                            }
                            key.isMenuKey -> {
                                if (!key.isRepeat) showMenu(current)
                                true
                            }
                            // The buttons sit in a row, the Add cards in a column.
                            key.isLeftKey -> {
                                if (current != null && panelAt > 0) requestFocus(panelFocus[panelAt - 1]) else requestFocus(rowFocus[currentKey])
                                true
                            }
                            key.isRightKey -> {
                                if (current != null && panelAt + 1 < panelCount) requestFocus(panelFocus[panelAt + 1])
                                true
                            }
                            key.isUpKey -> {
                                if (current == null && panelAt > 0) requestFocus(panelFocus[panelAt - 1])
                                true
                            }
                            key.isDownKey -> {
                                if (current == null && panelAt + 1 < panelCount) requestFocus(panelFocus[panelAt + 1])
                                true
                            }
                            else -> false
                        }
                    }
                    .padding(22.dp),
            ) {
                fun at(i: Int) = Modifier.focusRequester(panelFocus[i]).onFocusChanged { if (it.isFocused) panelAt = i }
                if (current != null) {
                    SourceDetail(
                        source = current,
                        status = model.status(current, progress, now),
                        error = model.failed[current.id] ?: "",
                        account = model.accounts[current.id],
                        now = now,
                    ) {
                        ActionButton(stringResource(R.string.sources_refresh), { model.refresh(current) }, at(0), icon = R.drawable.ic_sources_refresh, primary = true)
                        ActionButton(stringResource(R.string.sources_edit), { nav.push(Route.SourceEditor(current.id)) }, at(1), icon = R.drawable.ic_sources_keyboard)
                        ActionButton(stringResource(R.string.sources_delete), { askDelete(current) }, at(2), icon = R.drawable.ic_sources_trash, danger = true)
                    }
                } else {
                    Column {
                        Text(stringResource(R.string.sources_add), style = Tsr.type.headline, color = colors.fg)
                        Spacer(Modifier.height(2.dp))
                        Text(
                            if (full) stringResource(R.string.sources_full, max) else stringResource(R.string.sources_add_hint),
                            style = Tsr.type.body, color = colors.fgMuted,
                        )
                        Spacer(Modifier.height(18.dp))
                        if (!full) {
                            val card = Modifier.fillMaxWidth().height(64.dp)
                            ChoiceCard(
                                stringResource(R.string.sources_add_phone), stringResource(R.string.sources_add_phone_hint), R.drawable.ic_sources_phone,
                                onClick = { nav.push(Route.PhoneAdd) }, modifier = card.then(at(0)),
                                badge = stringResource(R.string.sources_welcome_recommended), compact = true,
                            )
                            Spacer(Modifier.height(10.dp))
                            ChoiceCard(
                                stringResource(R.string.sources_add_remote), stringResource(R.string.sources_add_remote_hint), R.drawable.ic_sources_keyboard,
                                onClick = { nav.push(Route.SourceEditor()) }, modifier = card.then(at(1)), compact = true,
                            )
                            if (!hasDemo) {
                                Spacer(Modifier.height(10.dp))
                                ChoiceCard(
                                    stringResource(R.string.sources_add_demo), stringResource(R.string.sources_add_demo_hint), R.drawable.ic_play,
                                    onClick = { addDemo() }, modifier = card.then(at(2)), compact = true,
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

/** A source's counts as (glyph, number) for its row, leaving out kinds it has none of or doesn't know yet. */
private fun countChips(counts: Counts): List<Pair<Int, String>> = listOf(
    counts.live to R.drawable.ic_live,
    counts.movie to R.drawable.ic_movies,
    counts.series to R.drawable.ic_series,
).filter { it.first > 0 }.map { (count, glyph) -> glyph to Sources.formatCount(count) }

/**
 * The panel for a source: its type tile, name and address, its counts, what its catalog is doing
 * and what its account says side by side, and its actions along the bottom.
 */
@Composable
private fun SourceDetail(
    source: Source,
    status: CatalogStatus,
    error: String,
    account: AccountState?,
    now: Long,
    actions: @Composable () -> Unit,
) {
    val context = LocalContext.current
    val colors = Tsr.colors
    Column(Modifier.fillMaxSize()) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            IconTile(typeIcon(source.type), active = true, size = 48.dp)
            Spacer(Modifier.width(16.dp))
            Column {
                Text(source.name, style = Tsr.type.headline, color = colors.fg, maxLines = 1, overflow = TextOverflow.Ellipsis)
                val host = Sources.sourceHost(source)
                val meta = when {
                    source.type == "demo" -> stringResource(R.string.sources_type_hint_demo)
                    host.isNotEmpty() -> typeLabel(context, source.type) + " · " + host
                    else -> typeLabel(context, source.type)
                }
                Text(meta, style = Tsr.type.body, color = colors.fgMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        Spacer(Modifier.height(18.dp))

        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            val tiles = listOf(
                Triple(source.counts.live, R.string.sources_live, R.drawable.ic_live),
                Triple(source.counts.movie, R.string.sources_movies, R.drawable.ic_movies),
                Triple(source.counts.series, R.string.sources_series, R.drawable.ic_series),
            )
            for ((count, label, glyph) in tiles) {
                Row(
                    Modifier.weight(1f).clip(RoundedCornerShape(14.dp)).background(colors.surface2).padding(horizontal = 14.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(painterResource(glyph), contentDescription = null, modifier = Modifier.size(20.dp), tint = colors.fgSubtle)
                    Spacer(Modifier.width(12.dp))
                    Column {
                        // A count below 0 is one the catalog hasn't learned yet (Xtream lists load when opened).
                        val shown = if (count < 0) stringResource(R.string.sources_count_unknown) else Sources.formatCount(count)
                        Text(shown, style = Tsr.type.headline, color = colors.fg, maxLines = 1)
                        Text(stringResource(label), style = Tsr.type.caption, color = colors.fgMuted)
                    }
                }
            }
        }
        Spacer(Modifier.height(18.dp))

        Row {
            Column(Modifier.weight(1f)) {
                Text(stringResource(R.string.sources_updated).uppercase(), style = Tsr.type.caption, fontWeight = FontWeight.Medium, color = colors.fgSubtle)
                Spacer(Modifier.height(4.dp))
                Text(
                    status.text, style = Tsr.type.body,
                    color = when (status.tone) {
                        "accent" -> colors.accentText
                        "bad" -> colors.danger
                        else -> colors.fg
                    },
                    maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
                if (status.progress >= 0f) {
                    Spacer(Modifier.height(6.dp))
                    ProgressBar(status.progress, Modifier.fillMaxWidth().padding(end = 16.dp), height = 4.dp)
                }
                if (error.isNotEmpty()) {
                    Spacer(Modifier.height(4.dp))
                    Text(error, Modifier.padding(end = 16.dp), style = Tsr.type.body, color = colors.danger, maxLines = 3, overflow = TextOverflow.Ellipsis)
                }
            }
            if (Sources.hasAccount(source.type)) {
                Column(Modifier.weight(1f)) {
                    Text(stringResource(R.string.sources_account).uppercase(), style = Tsr.type.caption, fontWeight = FontWeight.Medium, color = colors.fgSubtle)
                    Spacer(Modifier.height(4.dp))
                    when (account) {
                        null, AccountState.Loading -> Spinner(size = 16.dp, text = stringResource(R.string.sources_acct_loading))
                        AccountState.Failed -> Text(stringResource(R.string.sources_acct_failed), style = Tsr.type.body, color = colors.fgMuted)
                        is AccountState.Loaded -> {
                            val info = Sources.accountInfo(account.account, now)
                            val color = when (info.tone) {
                                "bad" -> colors.danger
                                "warn" -> colors.warning
                                "muted" -> colors.fgMuted
                                else -> colors.fg
                            }
                            Text(
                                info.lines.joinToString("\n") { phraseText(context, it) },
                                style = Tsr.type.body, color = color, maxLines = 4, overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                }
            }
        }

        Spacer(Modifier.weight(1f))
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) { actions() }
    }
}
