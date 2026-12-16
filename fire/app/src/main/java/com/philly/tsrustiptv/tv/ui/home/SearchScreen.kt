// Search (home area, a port of the Roku SearchScreen): an on-screen keyboard on the left with
// recent searches under it, results on the right as rails (Channels, Movies, Series) across every
// source. Results appear as you type, after a short wait. A paired keyboard types straight in;
// Menu on the keys opens the full keyboard dialog. Opening a result saves the query in the recent
// searches. `query` starts the screen with that text.
//
// Focus areas: the keys, the recent searches under them, and the result rails. Right from the
// keys' (or the list's) right edge goes to the results; Left from a rail's first card, or Back,
// comes back to the keys. Left from the keys' left edge opens the nav rail.
package com.philly.tsrustiptv.tv.ui.home

import android.os.SystemClock
import android.view.InputDevice
import android.view.KeyCharacterMap
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.focus.FocusDirection
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEvent
import androidx.compose.ui.input.key.key
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.tv.material3.Icon
import androidx.tv.material3.Text
import com.philly.tsrustiptv.core.ErrorCode
import com.philly.tsrustiptv.core.Home
import com.philly.tsrustiptv.core.HomeCard
import com.philly.tsrustiptv.core.SearchFlow
import com.philly.tsrustiptv.core.SearchUi
import com.philly.tsrustiptv.tv.App
import com.philly.tsrustiptv.tv.R
import com.philly.tsrustiptv.tv.ui.Hint
import com.philly.tsrustiptv.tv.ui.LocalNav
import com.philly.tsrustiptv.tv.ui.LocalScreenActive
import com.philly.tsrustiptv.tv.ui.ScreenHints
import com.philly.tsrustiptv.tv.ui.Tsr
import com.philly.tsrustiptv.tv.ui.errorText
import com.philly.tsrustiptv.tv.ui.isBackKey
import com.philly.tsrustiptv.tv.ui.isDownKey
import com.philly.tsrustiptv.tv.ui.isPlayKey
import com.philly.tsrustiptv.tv.ui.isRepeat
import com.philly.tsrustiptv.tv.ui.isRewKey
import com.philly.tsrustiptv.tv.ui.isRightKey
import com.philly.tsrustiptv.tv.ui.isUpKey
import com.philly.tsrustiptv.tv.ui.onKeys
import com.philly.tsrustiptv.tv.ui.onPreviewKeys
import com.philly.tsrustiptv.tv.ui.widgets.EmptyState
import com.philly.tsrustiptv.tv.ui.widgets.FocusBox
import com.philly.tsrustiptv.tv.ui.widgets.MenuItem
import com.philly.tsrustiptv.tv.ui.widgets.Spinner
import com.philly.tsrustiptv.tv.ui.widgets.defaultFocus
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

private const val MAX_QUERY = 60
private const val KEYS_W = 260
private const val RESULTS_X = 104 + KEYS_W + 32
private val keyRows = listOf("abcdef", "ghijkl", "mnopqr", "stuvwx", "yz1234", "567890")
private val searchRails = listOf("searchLive" to HomeCard.CHANNEL, "searchMovie" to HomeCard.POSTER, "searchSeries" to HomeCard.POSTER)

/** True for Enter from a real or emulated keyboard (on a remote, Enter is Select). */
private fun KeyEvent.isKeyboardEnter(): Boolean {
    if (key != Key.Enter && key != Key.NumPadEnter) return false
    val native = nativeKeyEvent
    return native.deviceId == KeyCharacterMap.VIRTUAL_KEYBOARD || native.device?.keyboardType == InputDevice.KEYBOARD_TYPE_ALPHABETIC
}

/** The character a hardware key types, or null (D-pad, media and control keys type nothing). */
private fun KeyEvent.typedChar(): Char? {
    val code = nativeKeyEvent.unicodeChar
    if (code < 32 || code == 127 || code and KeyCharacterMap.COMBINING_ACCENT != 0) return null
    if (key == Key.DirectionCenter || key == Key.Enter || key == Key.NumPadEnter) return null
    return code.toChar()
}

@Composable
fun SearchScreen(query: String) {
    val app = App.get()
    val nav = LocalNav.current
    val context = LocalContext.current
    val active = LocalScreenActive.current
    val actions = rememberHomeActions()
    val home = actions.home
    val scope = rememberCoroutineScope()
    val layout = Tsr.layout
    val colors = Tsr.colors

    var ui by remember { mutableStateOf(SearchFlow.onText(SearchUi(), query.take(MAX_QUERY))) }
    var recents by remember { mutableStateOf(home.recentSearches()) }
    val states = remember { searchRails.associate { it.first to RailState() } }
    var row by remember { mutableIntStateOf(0) }
    val revision by app.indexer.revision.collectAsState()
    // The index revision the last search ran against, and when a key was last pressed.
    var searchedRevision by remember { mutableIntStateOf(app.indexer.revision.value) }
    val lastKeyAt = remember { longArrayOf(0L) }

    val keyFocus = remember { HashMap<String, FocusRequester>() }
    val recentFocus = remember { HashMap<String, FocusRequester>() }
    var lastKey by remember { mutableStateOf("a") }
    var keysFocused by remember { mutableStateOf(false) }
    var recentFocused by remember { mutableStateOf(false) }

    val visible = searchRails.map { it.first }.filter { states.getValue(it).cards.isNotEmpty() }

    fun resultRow(): Int = visible.indexOfFirst { states.getValue(it).hasFocus }

    fun focusKeys() {
        keyFocus[lastKey]?.let { tryFocus(it) }
    }

    fun focusResult(index: Int) {
        if (visible.isEmpty()) return
        val i = index.coerceIn(0, visible.size - 1)
        row = i
        val state = states.getValue(visible[i])
        scope.launch { state.focusAt(state.focusIndex, 1) }
    }

    fun setText(text: String) {
        ui = SearchFlow.onText(ui, text.take(MAX_QUERY))
    }

    /** Searches now, without the wait after typing. */
    fun searchNow(text: String) {
        ui = SearchFlow.start(SearchFlow.onText(ui, text.take(MAX_QUERY)))
    }

    /** Opening a result remembers the query. */
    fun rememberQuery() {
        if (ui.shownQuery.isEmpty()) return
        home.saveRecentSearch(ui.shownQuery)
        recents = home.recentSearches()
    }

    /**
     * The relay finds titles in categories this TV hasn't fetched. Once one is opened, the indexer
     * fetches its category when idle, so My List and Continue watching can find the title later.
     */
    fun fetchCategory(card: HomeCard) {
        val groupId = card.item?.groupId ?: return
        app.indexer.fetchLater(card.sourceId, card.kind, groupId)
    }

    fun openKeyboard() {
        nav.keyboard(
            title = context.getString(R.string.nav_search),
            message = context.getString(R.string.home_search_keyboard_body),
            text = ui.query,
        ) { typed -> searchNow(typed) }
    }

    fun recentMenu(text: String) {
        val items = listOf(
            MenuItem("remove", context.getString(R.string.home_search_remove_recent)),
            MenuItem("clear", context.getString(R.string.home_search_clear_recent)),
        )
        nav.menu(text, items) { id ->
            val at = recents.indexOf(text)
            if (id == "remove") home.removeRecentSearch(text) else home.clearRecentSearches()
            recents = home.recentSearches()
            // Focus stays in the list, on the search that took the removed one's place.
            val next = recents.getOrNull(at.coerceIn(0, (recents.size - 1).coerceAtLeast(0)))
            scope.launch {
                repeat(2) { withFrameNanos { } }
                if (next == null || recentFocus[next]?.let { tryFocus(it) } != true) focusKeys()
            }
        }
    }

    // ---- searching ----

    // The wait after typing.
    LaunchedEffect(ui.debounce, active) {
        if (ui.debounce == 0 || !active) return@LaunchedEffect
        delay(350)
        ui = SearchFlow.start(ui)
    }

    // Covered: the search in flight is dropped. Back on top: it is asked again.
    LaunchedEffect(active) {
        if (active) {
            recents = home.recentSearches()
            ui = SearchFlow.start(ui)
        } else {
            ui = SearchFlow.hide(ui)
        }
    }

    LaunchedEffect(ui.request) {
        val id = ui.request
        if (id == 0) return@LaunchedEffect
        val rev = app.indexer.revision.value
        val answer = withTimeoutOrNull(15_000) { app.catalog.search(ui.pending, 30) }
        ui = if (answer == null) SearchFlow.timeout(ui) else SearchFlow.onResults(ui, id, answer, home)
        // Only a search that finished counts (also an error or a timeout, so a failing rerun does
        // not repeat); a dropped one leaves the revision to be searched again.
        searchedRevision = rev
    }

    // The background index found more titles: the shown query runs again, once the index has
    // stopped growing for a moment, no search is running and the remote has been left alone for a
    // few seconds, so results don't move while the person browses them.
    val idle = ui.request == 0
    LaunchedEffect(revision, active, idle) {
        if (!active || !idle || revision == searchedRevision) return@LaunchedEffect
        delay(2_000)
        while (SystemClock.uptimeMillis() - lastKeyAt[0] < 3_000) delay(500)
        ui = SearchFlow.refresh(ui)
    }

    // Results on screen (empty rails hidden). Focus that sat in results that are gone returns to
    // the keys; after a rerun it stays on the result it was on while that one is still listed.
    // With focus outside the results, every rail starts again at its first card.
    LaunchedEffect(ui.rails) {
        val focusedRail = searchRails.map { it.first }.firstOrNull { states.getValue(it).hasFocus }?.let { states.getValue(it) }
        val rerun = ui.quiet
        val keep = rerun && focusedRail != null
        for ((id, _) in searchRails) {
            val state = states.getValue(id)
            state.setCards(ui.rails.firstOrNull { it.id == id }?.cards ?: emptyList(), fresh = !keep)
            // Not scrollToItem: it waits for a layout a hidden (empty) rail never gets.
            if (!keep) state.list.requestScrollToItem(0)
        }
        if (focusedRail == null) return@LaunchedEffect
        if (rerun && focusedRail.cards.isNotEmpty()) focusedRail.focusAt(focusedRail.focusIndex, 1) else focusKeys()
    }

    // ---- hints ----

    val focusedRow = resultRow()
    val focusedCard = visible.getOrNull(focusedRow)?.let { states.getValue(it).focused }
    val toResults = if (visible.isNotEmpty()) Hint(stringResource(R.string.hint_right), stringResource(R.string.home_search_results_hint)) else null
    // The footer keeps its hints while a menu is open over the screen.
    if (active) ScreenHints(
        *when {
            focusedCard != null -> listOf(
                Hint(stringResource(R.string.hint_ok), actions.okLabel(focusedCard)),
                Hint(stringResource(R.string.hint_options), stringResource(R.string.hint_options_label)),
                Hint(stringResource(R.string.hint_left), stringResource(R.string.home_search_keyboard_hint)),
            )
            recentFocused -> listOfNotNull(
                Hint(stringResource(R.string.hint_ok), stringResource(R.string.nav_search)),
                Hint(stringResource(R.string.hint_options), stringResource(R.string.hint_options_label)),
                toResults,
            )
            else -> listOfNotNull(
                Hint(stringResource(R.string.hint_options), stringResource(R.string.home_search_full_keyboard)),
                toResults,
                Hint(stringResource(R.string.hint_left), stringResource(R.string.hint_menu)),
            )
        }.toTypedArray(),
    )

    // ---- layout ----

    val railY = HashMap<String, Int>()
    var y = 65
    for ((id, cardType) in searchRails) {
        if (id !in visible) continue
        railY[id] = y
        y += Home.railHeight(cardType) + RAIL_GAP
    }
    val at = if (focusedRow >= 0) visible[focusedRow] else null
    val pageTarget = if (at == null) 0 else Home.pageY(railY.getValue(at), Home.railHeight(searchRails.first { it.first == at }.second), 55, 495)
    val pageY by animateDpAsState(pageTarget.dp, tween(160), label = "page")
    val resultsW = layout.contentRight - RESULTS_X.dp

    Box(
        Modifier.fillMaxSize().onPreviewKeys {
            lastKeyAt[0] = SystemClock.uptimeMillis()
            false
        }.onKeys { key ->
            val focused = resultRow()
            when {
                ui.phase == "timeout" && key.isPlayKey -> {
                    if (!key.isRepeat) ui = SearchFlow.start(ui)
                    true
                }
                focused < 0 -> false
                key.isUpKey -> {
                    if (focused > 0) focusResult(focused - 1)
                    true
                }
                key.isDownKey -> {
                    focusResult(focused + 1)
                    true
                }
                key.isBackKey -> {
                    if (!key.isRepeat) focusKeys()
                    true
                }
                else -> false
            }
        },
    ) {
        Text(stringResource(R.string.nav_search), Modifier.offset(layout.contentX, layout.safeY), style = Tsr.type.headline, color = colors.fg)

        // ---- the keys and the recent searches ----
        Column(
            Modifier
                .offset(layout.contentX, 65.dp)
                .width(KEYS_W.dp)
                .onPreviewKeys { event ->
                    val typed = event.typedChar()
                    when {
                        event.key == Key.Backspace || event.isRewKey -> {
                            setText(ui.query.dropLast(1))
                            true
                        }
                        event.isKeyboardEnter() -> {
                            if (!event.isRepeat) searchNow(ui.query)
                            true
                        }
                        typed != null -> {
                            setText(ui.query + typed)
                            true
                        }
                        else -> false
                    }
                }
                // The D-pad leaves this side only to the left (the nav rail); Right goes to the results by hand.
                .focusProperties {
                    onExit = { if (requestedFocusDirection != FocusDirection.Left && requestedFocusDirection != FocusDirection.Enter) cancelFocusChange() }
                }
                .focusGroup(),
        ) {
            Box(
                Modifier.fillMaxWidth().height(34.dp).clip(RoundedCornerShape(6.dp)).background(colors.surface2).padding(horizontal = 10.dp),
                contentAlignment = Alignment.CenterStart,
            ) {
                if (ui.query.isEmpty()) {
                    Text(stringResource(R.string.home_search_keyboard_body), style = Tsr.type.body, color = colors.fgSubtle, maxLines = 1, overflow = TextOverflow.Ellipsis)
                } else {
                    // The end of the text stays in view, with a caret after it.
                    Text(ui.query.takeLast(26) + "▏", style = Tsr.type.title, color = colors.fg, maxLines = 1, softWrap = false)
                }
            }
            Spacer(Modifier.height(8.dp))
            val toResultsKey = Modifier.onKeys { key ->
                if (key.isRightKey) focusResult(row)
                key.isRightKey
            }
            Column(
                Modifier.onFocusChanged { keysFocused = it.hasFocus }.focusGroup(),
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                for (letters in keyRows) {
                    Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        letters.forEachIndexed { column, ch ->
                            val id = ch.toString()
                            SearchKey(
                                modifier = Modifier
                                    .weight(1f)
                                    .then(if (column == letters.length - 1) toResultsKey else Modifier)
                                    .focusRequester(keyFocus.getOrPut(id) { FocusRequester() })
                                    .defaultFocus(id == "a"),
                                onClick = { setText(ui.query + id) },
                                onMenu = ::openKeyboard,
                                onFocus = { lastKey = id },
                            ) { ink -> Text(id, style = Tsr.type.body, color = ink, textAlign = TextAlign.Center) }
                        }
                    }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    SearchKey(
                        Modifier.weight(1f).focusRequester(keyFocus.getOrPut("space") { FocusRequester() }),
                        onClick = { if (ui.query.isNotEmpty() && !ui.query.endsWith(" ")) setText(ui.query + " ") },
                        onMenu = ::openKeyboard, onFocus = { lastKey = "space" },
                    ) { ink -> Text(stringResource(R.string.home_search_space), style = Tsr.type.caption, color = ink, maxLines = 1) }
                    SearchKey(
                        Modifier.weight(1f).focusRequester(keyFocus.getOrPut("delete") { FocusRequester() }),
                        onClick = { setText(ui.query.dropLast(1)) },
                        onMenu = ::openKeyboard, onFocus = { lastKey = "delete" },
                    ) { ink -> Icon(painterResource(R.drawable.ic_backspace), contentDescription = stringResource(R.string.home_search_delete), modifier = Modifier.size(16.dp), tint = ink) }
                    SearchKey(
                        Modifier.weight(1f).then(toResultsKey).focusRequester(keyFocus.getOrPut("clear") { FocusRequester() }),
                        onClick = { setText("") },
                        onMenu = ::openKeyboard, onFocus = { lastKey = "clear" },
                    ) { ink -> Text(stringResource(R.string.home_search_clear), style = Tsr.type.caption, color = ink, maxLines = 1) }
                }
            }

            if (recents.isNotEmpty()) {
                Spacer(Modifier.height(14.dp))
                Text(stringResource(R.string.home_search_recent).uppercase(), style = Tsr.type.caption, color = colors.fgSubtle)
                Spacer(Modifier.height(4.dp))
                LazyColumn(
                    Modifier.height(118.dp).onFocusChanged { recentFocused = it.hasFocus }.then(toResultsKey).onKeys { key ->
                        if (key.isBackKey && !key.isRepeat) focusKeys()
                        key.isBackKey
                    },
                    verticalArrangement = Arrangement.spacedBy(2.dp),
                ) {
                    itemsIndexed(recents, key = { _, text -> text }) { _, text ->
                        FocusBox(
                            onClick = { searchNow(text) },
                            modifier = Modifier.fillMaxWidth().height(28.dp).focusRequester(recentFocus.getOrPut(text) { FocusRequester() }),
                            onMenu = { recentMenu(text) },
                            fill = true,
                        ) { focused ->
                            Text(
                                text, Modifier.padding(horizontal = 10.dp), style = Tsr.type.body,
                                color = if (focused) colors.accentFg else colors.fgMuted, maxLines = 1, overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                }
            }
        }

        // ---- the results ----
        Box(Modifier.offset(x = RESULTS_X.dp).width(layout.screenW - RESULTS_X.dp).height(layout.hintsY).clipToBounds()) {
            Box(Modifier.offset { IntOffset(0, pageY.roundToPx()) }) {
                for ((id, cardType) in searchRails) {
                    val top = railY[id] ?: continue
                    val state = states.getValue(id)
                    key(id) {
                        HomeRailRow(
                            state = state,
                            title = railTitle(context, id),
                            cardType = cardType,
                            viewWidth = resultsW,
                            rowWidth = layout.screenW - RESULTS_X.dp,
                            modifier = Modifier.offset(y = top.dp),
                            onLeftEdge = {
                                focusKeys()
                                true
                            },
                            onSelect = {
                                rememberQuery()
                                fetchCategory(it)
                                actions.act(it, Home.defaultAction(it), state.cards)
                            },
                            onPlay = {
                                rememberQuery()
                                fetchCategory(it)
                                actions.act(it, Home.playAction(it), state.cards)
                            },
                            onMenu = { card ->
                                actions.showMenu(card, state.cards) { chosen ->
                                    // A choice that opens something remembers the query too.
                                    if (Home.needsGate(chosen)) rememberQuery()
                                    fetchCategory(card)
                                    false
                                }
                            },
                        )
                    }
                }
            }

            // The line above the results, shown while the page is at its top.
            if (pageTarget == 0) {
                val line = when (ui.phase) {
                    "short" -> stringResource(R.string.home_search_too_short)
                    "searching" -> stringResource(R.string.home_search_searching)
                    "results" -> when {
                        ui.breakdown.isNotEmpty() -> ui.breakdown.joinToString("   /   ") { (id, count) ->
                            context.getString(R.string.home_search_section, railTitle(context, id), count)
                        }
                        ui.count == 1 -> stringResource(R.string.home_search_one_result, ui.shownQuery)
                        else -> stringResource(R.string.home_search_results, ui.count, ui.shownQuery)
                    }
                    else -> ""
                }
                Row(Modifier.offset(y = 33.dp).width(resultsW).height(22.dp), verticalAlignment = Alignment.CenterVertically) {
                    if (ui.phase == "searching") {
                        Spinner(size = 16.dp)
                        Spacer(Modifier.width(8.dp))
                    }
                    Text(line, style = Tsr.type.body, color = colors.fgMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }

            Box(Modifier.offset(y = 150.dp).width(resultsW), contentAlignment = Alignment.TopCenter) {
                when (ui.phase) {
                    "prompt" -> EmptyState(
                        stringResource(R.string.home_search_prompt), message = stringResource(R.string.home_search_prompt_body), icon = R.drawable.ic_search,
                    )
                    "none" -> EmptyState(
                        stringResource(R.string.home_search_no_results, ui.shownQuery), message = stringResource(R.string.home_search_no_results_body),
                        icon = R.drawable.ic_search,
                    )
                    "error" -> EmptyState(
                        stringResource(R.string.home_search_failed), message = errorText(context, ui.error ?: ErrorCode.UNKNOWN), icon = R.drawable.ic_alert,
                    )
                    "timeout" -> EmptyState(
                        stringResource(R.string.home_search_failed), message = stringResource(R.string.home_search_timeout), icon = R.drawable.ic_alert,
                    )
                }
            }
        }
    }
}

/** One key of the search keyboard: accent fill while focused. `content` gets the ink colour. */
@Composable
private fun SearchKey(
    modifier: Modifier,
    onClick: () -> Unit,
    onMenu: () -> Unit,
    onFocus: () -> Unit,
    content: @Composable (ink: Color) -> Unit,
) {
    val colors = Tsr.colors
    FocusBox(
        onClick = onClick,
        modifier = modifier.height(30.dp),
        onMenu = onMenu,
        fill = true,
        background = colors.surface3,
        contentAlignment = Alignment.Center,
        onFocus = { if (it) onFocus() },
    ) { focused -> content(if (focused) colors.accentFg else colors.fg) }
}
