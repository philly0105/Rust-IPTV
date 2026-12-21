// Search (home area, a port of the Roku SearchScreen): the search field and an on-screen keyboard
// on the left, and on the right the results as rows by type (Channels, Movies, Series) across every
// source. Results appear as you type, after a short wait. A paired keyboard types straight in;
// Select on the field, or Menu on the keys, opens the full keyboard dialog. Before anything is
// typed the right side lists the recent searches; opening a result saves the query there. `query`
// starts the screen with that text.
//
// Focus areas: the field and the keys (one column), and the right side (the recent searches or the
// result rows). Right from the column's right edge goes to the right side; Left from its left edge,
// or Back, comes back to the keys. Up from the field, from the first recent search or from the first
// row of results goes up into the tab bar, and Back on the keys goes there too.
package com.philly.tsrustiptv.tv.ui.home

import android.os.SystemClock
import android.view.InputDevice
import android.view.KeyCharacterMap
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.tween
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
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.derivedStateOf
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
import androidx.compose.ui.text.font.FontWeight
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
import com.philly.tsrustiptv.tv.ui.isLeftKey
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

/**
 * The wait after the last letter before its search starts. On the remote a letter takes 300 to
 * 600 ms (move, then Select), and a search answers in a few milliseconds once a letter before it
 * was searched, so at half the quickest step the results of each letter are up before the next
 * is chosen. Letters that come faster (a paired keyboard, a held Delete) still start one search
 * for the text they end on, not one each; a search that does start is dropped at once by the
 * next letter.
 */
private const val TYPING_WAIT_MS = 150L

/** The left column (field and keys) and the gap to the right side, in dp. */
private const val KEYS_W = 264
private const val SIDE_GAP = 40
private const val FIELD_H = 44
private const val KEY_H = 38
private const val KEY_GAP = 5

/** Room left of the results for the first card to grow into on focus. */
private const val GROW_ROOM = 12

/** The status line over the results, and where the first row of results starts under it. */
private const val STATUS_H = 24
private const val RAILS_TOP = 32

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
    var lastRecent by remember { mutableStateOf<String?>(null) }
    var fieldFocused by remember { mutableStateOf(false) }
    var recentFocused by remember { mutableStateOf(false) }

    /**
     * The result rows on screen, top to bottom (empty rails are hidden). The functions below call
     * this when a key arrives instead of holding the list of one composition: what they capture
     * then never changes, so the handlers given to the keys stay the same objects and the keys are
     * skipped when the screen recomposes.
     */
    fun shownRails(): List<String> = searchRails.map { it.first }.filter { states.getValue(it).cards.isNotEmpty() }

    /** Before anything is typed, the right side lists the recent searches. */
    fun recentsShown(): Boolean = ui.phase == "prompt" && recents.isNotEmpty()

    val visible = shownRails()
    val showRecents = recentsShown()

    fun resultRow(): Int = shownRails().indexOfFirst { states.getValue(it).hasFocus }

    fun focusKeys() {
        keyFocus[lastKey]?.let { tryFocus(it) }
    }

    fun focusResult(index: Int) {
        val shown = shownRails()
        if (shown.isEmpty()) return
        val i = index.coerceIn(0, shown.size - 1)
        row = i
        val state = states.getValue(shown[i])
        scope.launch { state.focusAt(state.focusIndex, 1) }
    }

    /** Right from the keys: to the results, else to the recent search focus was on last. */
    fun focusRight() {
        when {
            shownRails().isNotEmpty() -> focusResult(row)
            recentsShown() -> (recentFocus[lastRecent] ?: recentFocus[recents.first()])?.let { tryFocus(it) }
        }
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
        delay(TYPING_WAIT_MS)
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
    // What Select does on the focused result, null with focus elsewhere. Derived, so moving along
    // a row of results composes the screen again only when the label changes.
    val okLabel by remember(actions) {
        derivedStateOf { shownRails().firstOrNull { states.getValue(it).hasFocus }?.let { states.getValue(it).focused }?.let(actions::okLabel) }
    }
    val back = stringResource(R.string.hint_back)
    val backToKeys = Hint(back, stringResource(R.string.home_search_keyboard_hint))
    val toRight = when {
        visible.isNotEmpty() -> Hint(stringResource(R.string.hint_right), stringResource(R.string.home_search_results_hint))
        showRecents -> Hint(stringResource(R.string.hint_right), stringResource(R.string.search_recent_hint))
        else -> null
    }
    val retry = if (ui.phase == "timeout") Hint(stringResource(R.string.hint_play), stringResource(R.string.common_retry)) else null
    val fullKeyboard = stringResource(R.string.home_search_full_keyboard)
    // The footer keeps its hints while a menu is open over the screen.
    if (active) ScreenHints(
        *when {
            okLabel != null -> listOf(
                Hint(stringResource(R.string.hint_ok), okLabel ?: ""),
                Hint(stringResource(R.string.hint_options), stringResource(R.string.hint_options_label)),
                backToKeys,
            )
            recentFocused -> listOf(
                Hint(stringResource(R.string.hint_ok), stringResource(R.string.nav_search)),
                Hint(stringResource(R.string.hint_options), stringResource(R.string.hint_options_label)),
                backToKeys,
            )
            else -> listOfNotNull(
                if (fieldFocused) Hint(stringResource(R.string.hint_ok), fullKeyboard) else Hint(stringResource(R.string.hint_options), fullKeyboard),
                toRight,
                retry,
                Hint(back, stringResource(R.string.hint_tabs)),
            )
        }.toTypedArray(),
    )

    // ---- layout ----

    val resultsX = layout.contentX + (KEYS_W + SIDE_GAP).dp
    val resultsW = layout.contentRight - resultsX
    // The right side: from under the tab bar to the footer. Results that scroll up are cut off at
    // its top, so they never run under the tab bar.
    val sideH = layout.hintsY - layout.contentTop - 6.dp
    val railY = HashMap<String, Int>()
    var y = RAILS_TOP
    for ((id, cardType) in searchRails) {
        if (id !in visible) continue
        railY[id] = y
        y += Home.railHeight(cardType) + RAIL_GAP
    }
    val at = if (focusedRow >= 0) visible[focusedRow] else null
    val pageTarget = if (at == null) 0 else Home.pageY(railY.getValue(at), Home.railHeight(searchRails.first { it.first == at }.second), 4, sideH.value.toInt())
    val pageY by animateDpAsState(pageTarget.dp, tween(160), label = "page")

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
                // Up from the first row goes on into the tab bar.
                key.isUpKey -> {
                    if (focused > 0) focusResult(focused - 1)
                    focused > 0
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
        // ---- the field and the keys ----
        val toRightKey = Modifier.onKeys { key ->
            if (key.isRightKey) focusRight()
            key.isRightKey
        }
        Column(
            Modifier
                .offset(layout.contentX, layout.contentTop)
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
                // The D-pad leaves this column only upwards (into the tab bar); Right goes to the
                // right side by hand.
                .focusProperties {
                    onExit = { if (requestedFocusDirection != FocusDirection.Up && requestedFocusDirection != FocusDirection.Enter) cancelFocusChange() }
                }
                .focusGroup(),
        ) {
            SearchField(
                text = ui.query,
                onClick = ::openKeyboard,
                modifier = toRightKey,
                onFocus = { fieldFocused = it },
            )
            Spacer(Modifier.height(10.dp))
            SearchKeys(
                keyFocus = keyFocus,
                toRightKey = toRightKey,
                onType = { setText(ui.query + it) },
                onSpace = { if (ui.query.isNotEmpty() && !ui.query.endsWith(" ")) setText(ui.query + " ") },
                onDelete = { setText(ui.query.dropLast(1)) },
                onClear = { setText("") },
                onMenu = { openKeyboard() },
                onFocus = { lastKey = it },
            )
        }

        // ---- the right side ----
        Box(
            Modifier
                .offset(x = resultsX - GROW_ROOM.dp, y = layout.contentTop)
                .width(layout.screenW - resultsX + GROW_ROOM.dp)
                .height(sideH)
                .clipToBounds()
                .padding(start = GROW_ROOM.dp),
        ) {
            Box(Modifier.offset { IntOffset(0, pageY.roundToPx()) }) {
                for ((id, cardType) in searchRails) {
                    val top = railY[id] ?: continue
                    val state = states.getValue(id)
                    key(id) {
                        HomeRailRow(
                            state = state,
                            title = stringResource(R.string.search_rail_title, railTitle(context, id), state.cards.size),
                            cardType = cardType,
                            viewWidth = resultsW,
                            rowWidth = layout.screenW - resultsX,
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

            // The line over the results while the page is at its top: what was found, or that a
            // new search runs while the last results still show.
            if (visible.isNotEmpty() && pageTarget == 0) {
                Row(Modifier.width(resultsW).height(STATUS_H.dp), verticalAlignment = Alignment.CenterVertically) {
                    val line = when {
                        ui.phase == "searching" -> stringResource(R.string.home_search_searching)
                        ui.count == 1 -> stringResource(R.string.home_search_one_result, ui.shownQuery)
                        else -> stringResource(R.string.home_search_results, ui.count, ui.shownQuery)
                    }
                    if (ui.phase == "searching") {
                        Spinner(size = 16.dp)
                        Spacer(Modifier.width(8.dp))
                    }
                    Text(line, style = Tsr.type.body, color = colors.fgMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }

            if (showRecents) {
                RecentSearches(
                    recents = recents,
                    requester = { text -> recentFocus.getOrPut(text) { FocusRequester() } },
                    onSearch = ::searchNow,
                    onMenu = ::recentMenu,
                    onFocus = { text -> lastRecent = text },
                    onLeave = ::focusKeys,
                    modifier = Modifier.width(resultsW).onFocusChanged { recentFocused = it.hasFocus },
                )
            } else if (visible.isEmpty()) {
                // Every other state in the middle of the right side.
                Box(Modifier.width(resultsW).height(layout.contentBottom - layout.contentTop).padding(bottom = 40.dp), contentAlignment = Alignment.Center) {
                    when (ui.phase) {
                        "prompt" -> EmptyState(
                            stringResource(R.string.home_search_prompt), message = stringResource(R.string.home_search_prompt_body), icon = R.drawable.ic_search,
                        )
                        "short" -> EmptyState(
                            stringResource(R.string.home_search_too_short), message = stringResource(R.string.search_short_body), icon = R.drawable.ic_search,
                        )
                        "searching" -> Spinner(size = 32.dp, text = stringResource(R.string.home_search_searching))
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
}

/**
 * The search field: what is typed with a caret after it, or the "Search" placeholder. Select opens
 * the full keyboard.
 */
@Composable
private fun SearchField(text: String, onClick: () -> Unit, modifier: Modifier, onFocus: (Boolean) -> Unit) {
    val colors = Tsr.colors
    FocusBox(
        onClick = onClick,
        modifier = modifier.fillMaxWidth().height(FIELD_H.dp),
        onMenu = onClick,
        background = colors.surface2,
        onFocus = onFocus,
    ) { focused ->
        Row(Modifier.padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(
                painterResource(R.drawable.ic_search), contentDescription = null, modifier = Modifier.size(20.dp),
                tint = if (focused || text.isNotEmpty()) colors.accentText else colors.fgSubtle,
            )
            Spacer(Modifier.width(10.dp))
            if (text.isEmpty()) {
                Text(stringResource(R.string.search_field), style = Tsr.type.title, fontWeight = FontWeight.Normal, color = colors.fgSubtle, maxLines = 1)
            } else {
                // The end of the text stays in view, with a caret after it.
                Text(text.takeLast(20) + "▏", style = Tsr.type.title, color = colors.fg, maxLines = 1, softWrap = false)
            }
        }
    }
}

/**
 * The keys under the field: letters and digits, then Space, Delete and Clear. Nothing it is given
 * changes with what is typed or found, so a letter or a new set of results composes the field and
 * the results and leaves the 39 keys as they are. `keyFocus` gets a requester per key id (the
 * letter or digit, "space", "delete", "clear"); `toRightKey` goes on the keys of the right edge;
 * `onFocus` gets the id of the key focus came to.
 */
@Composable
private fun SearchKeys(
    keyFocus: MutableMap<String, FocusRequester>,
    toRightKey: Modifier,
    onType: (String) -> Unit,
    onSpace: () -> Unit,
    onDelete: () -> Unit,
    onClear: () -> Unit,
    onMenu: () -> Unit,
    onFocus: (String) -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(KEY_GAP.dp)) {
        for (letters in keyRows) {
            Row(horizontalArrangement = Arrangement.spacedBy(KEY_GAP.dp)) {
                letters.forEachIndexed { column, ch ->
                    val id = ch.toString()
                    SearchKey(
                        modifier = Modifier
                            .weight(1f)
                            .then(if (column == letters.length - 1) toRightKey else Modifier)
                            .focusRequester(keyFocus.getOrPut(id) { FocusRequester() })
                            .defaultFocus(id == "a"),
                        onClick = { onType(id) },
                        onMenu = onMenu,
                        onFocus = { onFocus(id) },
                    ) { ink -> Text(id, style = Tsr.type.title, color = ink, textAlign = TextAlign.Center) }
                }
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(KEY_GAP.dp)) {
            SearchKey(
                Modifier.weight(1f).focusRequester(keyFocus.getOrPut("space") { FocusRequester() }),
                onClick = onSpace, onMenu = onMenu, onFocus = { onFocus("space") },
            ) { ink -> Text(stringResource(R.string.home_search_space), style = Tsr.type.body, color = ink, maxLines = 1) }
            SearchKey(
                Modifier.weight(1f).focusRequester(keyFocus.getOrPut("delete") { FocusRequester() }),
                onClick = onDelete, onMenu = onMenu, onFocus = { onFocus("delete") },
            ) { ink -> Icon(painterResource(R.drawable.ic_backspace), contentDescription = stringResource(R.string.home_search_delete), modifier = Modifier.size(20.dp), tint = ink) }
            SearchKey(
                Modifier.weight(1f).then(toRightKey).focusRequester(keyFocus.getOrPut("clear") { FocusRequester() }),
                onClick = onClear, onMenu = onMenu, onFocus = { onFocus("clear") },
            ) { ink -> Text(stringResource(R.string.home_search_clear), style = Tsr.type.body, color = ink, maxLines = 1) }
        }
    }
}

/**
 * The recent searches, newest first, under a heading. Left or Back goes back to the keys (`onLeave`);
 * Up from the first one is left to go on into the tab bar.
 */
@Composable
private fun RecentSearches(
    recents: List<String>,
    requester: (String) -> FocusRequester,
    onSearch: (String) -> Unit,
    onMenu: (String) -> Unit,
    onFocus: (String) -> Unit,
    onLeave: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = Tsr.colors
    Column(
        modifier.onKeys { key ->
            val leave = key.isLeftKey || key.isBackKey
            if (leave && !key.isRepeat) onLeave()
            leave
        },
    ) {
        Text(stringResource(R.string.home_search_recent), Modifier.height(28.dp), style = Tsr.type.title, color = colors.fg)
        Spacer(Modifier.height(6.dp))
        Column(Modifier.focusGroup(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            for (text in recents) {
                key(text) {
                    FocusBox(
                        onClick = { onSearch(text) },
                        modifier = Modifier.width(400.dp).height(40.dp).focusRequester(requester(text)),
                        onMenu = { onMenu(text) },
                        fill = true,
                        background = colors.surface2,
                        onFocus = { if (it) onFocus(text) },
                    ) { focused ->
                        val ink = if (focused) colors.accentFg else colors.fg
                        Row(Modifier.padding(horizontal = 14.dp), verticalAlignment = Alignment.CenterVertically) {
                            Icon(painterResource(R.drawable.ic_search), contentDescription = null, modifier = Modifier.size(18.dp), tint = if (focused) ink else colors.fgSubtle)
                            Spacer(Modifier.width(12.dp))
                            Text(text, style = Tsr.type.body, color = ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                    }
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
        modifier = modifier.height(KEY_H.dp),
        onMenu = onMenu,
        fill = true,
        background = colors.surface3,
        contentAlignment = Alignment.Center,
        onFocus = { if (it) onFocus() },
    ) { focused -> content(if (focused) colors.accentFg else colors.fg) }
}
