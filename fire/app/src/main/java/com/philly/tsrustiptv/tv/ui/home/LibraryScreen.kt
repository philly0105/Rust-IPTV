// Library (home area, a port of the Roku LibraryScreen): tabs Favorites, My List, Continue
// watching and Recently watched, each shown as rails by kind (Channels, Movies, Series).
//
// Focus areas: the tab row (moving along it switches tabs; Left on the first tab opens the nav
// rail) and the rails under it (Up from the first rail and Back return to the tabs). All four
// lists are resolved at once, so switching tabs is instant; Store writes while the screen is on
// top reload it in place. Menu on a card offers its actions and Clear for the whole list, Menu on
// a tab offers Clear; both ask first.
package com.philly.tsrustiptv.tv.ui.home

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
import androidx.compose.foundation.layout.width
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
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.tv.material3.Text
import com.philly.tsrustiptv.core.Home
import com.philly.tsrustiptv.core.HomeLoad
import com.philly.tsrustiptv.core.HomeRail
import com.philly.tsrustiptv.core.HomeResolver
import com.philly.tsrustiptv.tv.App
import com.philly.tsrustiptv.tv.R
import com.philly.tsrustiptv.tv.ui.Hint
import com.philly.tsrustiptv.tv.ui.LocalNav
import com.philly.tsrustiptv.tv.ui.LocalScreen
import com.philly.tsrustiptv.tv.ui.LocalScreenActive
import com.philly.tsrustiptv.tv.ui.ScreenHints
import com.philly.tsrustiptv.tv.ui.ToastKind
import com.philly.tsrustiptv.tv.ui.Tsr
import com.philly.tsrustiptv.tv.ui.isBackKey
import com.philly.tsrustiptv.tv.ui.isDownKey
import com.philly.tsrustiptv.tv.ui.isRepeat
import com.philly.tsrustiptv.tv.ui.isRightKey
import com.philly.tsrustiptv.tv.ui.isUpKey
import com.philly.tsrustiptv.tv.ui.onKeys
import com.philly.tsrustiptv.tv.ui.widgets.ActionButton
import com.philly.tsrustiptv.tv.ui.widgets.EmptyState
import com.philly.tsrustiptv.tv.ui.widgets.MenuItem
import com.philly.tsrustiptv.tv.ui.widgets.Spinner
import com.philly.tsrustiptv.tv.ui.widgets.defaultFocus
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** Where the rails' window starts on the screen, and the first rail's y inside it. */
private const val RAILS_TOP = 116
private const val FIRST_RAIL_Y = 12

private fun tabLabel(tab: String): Int = when (tab) {
    "mylist" -> R.string.home_library_mylist
    "resume" -> R.string.home_library_resume
    "recent" -> R.string.home_library_recent
    else -> R.string.home_library_favorites
}

/** A rail's title inside a tab: the kind it holds. */
private fun sectionTitle(id: String): Int = when (id) {
    "favLive", Home.HISTORY -> R.string.home_search_channels
    "favMovie", "mylistMovie" -> R.string.home_search_movies
    "favSeries", "mylistSeries" -> R.string.home_search_series
    else -> R.string.home_library_resume
}

@Composable
fun LibraryScreen() {
    val app = App.get()
    val nav = LocalNav.current
    val context = LocalContext.current
    val entry = LocalScreen.current
    val active = LocalScreenActive.current
    val actions = rememberHomeActions()
    val home = actions.home
    val scope = rememberCoroutineScope()
    val resolver = remember { HomeResolver(app.catalog, app.cache) }
    val layout = Tsr.layout
    val colors = Tsr.colors

    val change by app.store.changes.collectAsState()
    val sourcesChanged by app.store.sourcesChanged.collectAsState()
    val unlocked by app.parental.unlocked.collectAsState()

    var tab by remember { mutableStateOf(Home.libraryTabs[0]) }
    var data by remember { mutableStateOf<HomeLoad?>(null) }
    var sections by remember { mutableStateOf<List<HomeRail>>(emptyList()) }
    var states by remember { mutableStateOf(List(3) { RailState() }) }
    val tabButtons = remember { Home.libraryTabs.associateWith { FocusRequester() } }
    var tabsFocused by remember { mutableStateOf(false) }
    var emptyFocused by remember { mutableStateOf(false) }
    var row by remember { mutableIntStateOf(0) }
    var refocus by remember { mutableStateOf(false) }

    fun railRow(): Int = states.indexOfFirst { it.hasFocus }

    fun focusRail(index: Int) {
        if (sections.isEmpty()) return
        val i = index.coerceIn(0, sections.size - 1)
        row = i
        val state = states[i]
        scope.launch { state.focusAt(state.focusIndex, 1) }
    }

    fun focusTabs() {
        tryFocus(tabButtons.getValue(tab))
    }

    /** Shows the current tab's rails. `fresh`: the tab just changed, so rails start at their first card. */
    fun render(fresh: Boolean) {
        val loaded = data ?: return
        val had = entry.hasFocus && railRow() >= 0
        val next = home.librarySections(tab, loaded)
        if (fresh) states = List(3) { RailState() }
        var kept = true
        for ((i, state) in states.withIndex()) {
            val stays = state.setCards(next.getOrNull(i)?.cards ?: emptyList(), fresh)
            if (had && i == row && !stays) kept = false
        }
        sections = next
        if (had && !kept) refocus = true else if (had) focusRail(row)
    }

    fun switchTab(id: String) {
        if (id == tab) return
        tab = id
        row = 0
        render(fresh = true)
    }

    fun askClear() {
        val cleared = tab
        val label = context.getString(tabLabel(cleared))
        nav.confirm(
            title = context.getString(R.string.home_library_clear_title, label),
            message = context.getString(R.string.home_library_clear_body, label),
            confirmLabel = context.getString(R.string.home_library_clear_confirm),
            cancelLabel = context.getString(R.string.common_cancel),
            danger = true,
        ) { yes ->
            if (yes) {
                app.store.listClear(Home.tabSection(cleared))
                nav.toast(context.getString(R.string.home_toast_cleared), ToastKind.Success)
            }
        }
    }

    fun clearItem() = MenuItem("clear", context.getString(R.string.home_library_clear, context.getString(tabLabel(tab))), danger = true)

    LaunchedEffect(active, change.stamp, sourcesChanged, unlocked) {
        if (!active) return@LaunchedEffect
        if (data != null) delay(300)
        data = resolver.load(home.requestLists(listOf(Home.FAVORITES, Home.MYLIST, Home.RESUME, Home.HISTORY)), emptyList(), 0)
        render(fresh = false)
    }

    // Focus that sat on a card or rail that is gone moves to the nearest rail, else to the tabs.
    LaunchedEffect(refocus, active) {
        if (!refocus || !active) return@LaunchedEffect
        withFrameNanos { }
        refocus = false
        if (sections.isEmpty()) focusTabs() else focusRail(row)
    }

    val focusedRow = railRow()
    val focusedCard = states.getOrNull(focusedRow)?.focused
    // The footer keeps its hints while a menu is open over the screen.
    if (active) ScreenHints(
        *when {
            tabsFocused -> listOfNotNull(
                Hint(stringResource(R.string.hint_left) + "/" + stringResource(R.string.hint_right), stringResource(R.string.home_hint_tabs)),
                if (sections.isNotEmpty()) Hint(stringResource(R.string.hint_options), stringResource(R.string.hint_options_label)) else null,
                Hint(stringResource(R.string.hint_back), stringResource(R.string.nav_home)),
            )
            focusedCard != null -> listOf(
                Hint(stringResource(R.string.hint_ok), actions.okLabel(focusedCard)),
                Hint(stringResource(R.string.hint_options), stringResource(R.string.hint_options_label)),
                Hint(stringResource(R.string.hint_revfwd), stringResource(R.string.hint_page)),
                Hint(stringResource(R.string.hint_back), stringResource(R.string.home_hint_tabs)),
            )
            else -> listOf(Hint(stringResource(R.string.hint_back), stringResource(R.string.home_hint_tabs)))
        }.toTypedArray(),
    )

    // Each rail's y inside the rails' window, and the window's scroll for the focused rail.
    val railY = ArrayList<Int>()
    var y = FIRST_RAIL_Y
    for (section in sections) {
        railY.add(y)
        y += Home.railHeight(section.cardType) + RAIL_GAP
    }
    val at = if (focusedRow >= 0) focusedRow else row
    val pageTarget = if (at in sections.indices && !tabsFocused) {
        Home.pageY(railY[at], Home.railHeight(sections[at].cardType), FIRST_RAIL_Y, layout.hintsY.value.toInt() - RAILS_TOP - 5)
    } else {
        0
    }
    val pageY by animateDpAsState(pageTarget.dp, tween(160), label = "page")

    Box(
        Modifier.fillMaxSize().onKeys { key ->
            val focused = railRow()
            when {
                emptyFocused && !tabsFocused && (key.isUpKey || key.isBackKey) -> {
                    if (!key.isRepeat) focusTabs()
                    true
                }
                focused < 0 -> false
                key.isUpKey -> {
                    if (focused > 0) focusRail(focused - 1) else focusTabs()
                    true
                }
                key.isDownKey -> {
                    focusRail(focused + 1)
                    true
                }
                key.isBackKey -> {
                    if (!key.isRepeat) focusTabs()
                    true
                }
                else -> false
            }
        },
    ) {
        // The rails scroll under the title and the tabs.
        Box(Modifier.offset(y = RAILS_TOP.dp).fillMaxWidth().height(layout.hintsY - RAILS_TOP.dp).clipToBounds()) {
            key(tab) {
                Box(Modifier.offset { IntOffset(0, pageY.roundToPx()) }) {
                    sections.forEachIndexed { i, section ->
                        val state = states[i]
                        key(section.id) {
                            HomeRailRow(
                                state = state,
                                title = stringResource(sectionTitle(section.id)),
                                cardType = section.cardType,
                                viewWidth = layout.contentRight - layout.contentX,
                                rowWidth = layout.screenW - layout.contentX,
                                modifier = Modifier.offset(layout.contentX, railY[i].dp).onFocusChanged { if (it.hasFocus) row = i },
                                now = emptyMap(),
                                onSelect = { actions.act(it, Home.defaultAction(it), state.cards) },
                                onPlay = { actions.act(it, Home.playAction(it), state.cards) },
                                onMenu = { card ->
                                    actions.showMenu(card, state.cards, listOf(clearItem())) { id ->
                                        if (id == "clear") askClear()
                                        id == "clear"
                                    }
                                },
                            )
                        }
                    }
                }
            }
        }

        Text(stringResource(R.string.nav_library), Modifier.offset(layout.contentX, layout.safeY), style = Tsr.type.headline, color = colors.fg)
        Row(
            Modifier
                .offset(layout.contentX, 64.dp)
                .onFocusChanged { tabsFocused = it.hasFocus }
                .onKeys { key ->
                    when {
                        key.isRightKey -> tab == Home.libraryTabs.last()
                        key.isUpKey -> true
                        // An empty tab may have a button under it: plain focus movement finds it.
                        key.isDownKey -> {
                            if (sections.isNotEmpty()) focusRail(0)
                            sections.isNotEmpty()
                        }
                        else -> false
                    }
                }
                .focusGroup(),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            for (id in Home.libraryTabs) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    ActionButton(
                        text = stringResource(tabLabel(id)),
                        onClick = {
                            switchTab(id)
                            focusRail(0)
                        },
                        modifier = Modifier
                            .focusRequester(tabButtons.getValue(id))
                            .onFocusChanged { if (it.isFocused) switchTab(id) }
                            .defaultFocus(id == tab),
                        selected = id == tab,
                        onMenu = {
                            if (sections.isNotEmpty()) {
                                nav.menu(context.getString(tabLabel(tab)), listOf(clearItem())) { askClear() }
                            }
                        },
                    )
                    // A bar, not colour alone, marks the current tab while the focus is elsewhere.
                    Spacer(Modifier.height(4.dp))
                    Box(Modifier.width(40.dp).height(2.dp).background(if (id == tab) colors.accent else Color.Transparent))
                }
            }
        }

        if (data == null) {
            Spinner(Modifier.align(Alignment.Center), size = 32.dp, text = stringResource(R.string.home_library_loading))
        } else if (sections.isEmpty()) {
            Box(
                Modifier
                    .offset(layout.contentX, 165.dp)
                    .width(layout.contentRight - layout.contentX)
                    .onFocusChanged { emptyFocused = it.hasFocus },
                contentAlignment = Alignment.TopCenter,
            ) {
                when (tab) {
                    "mylist" -> EmptyState(stringResource(R.string.home_library_empty_mylist), message = stringResource(R.string.home_library_empty_mylist_body), icon = R.drawable.ic_library)
                    "resume" -> EmptyState(stringResource(R.string.home_library_empty_resume), message = stringResource(R.string.home_library_empty_resume_body), icon = R.drawable.ic_library)
                    "recent" -> EmptyState(
                        stringResource(R.string.home_library_empty_recent), message = stringResource(R.string.home_library_empty_recent_body),
                        icon = R.drawable.ic_live, actionLabel = stringResource(R.string.home_browse_live), onAction = { nav.go("live") },
                    )
                    else -> EmptyState(stringResource(R.string.home_library_empty_favorites), message = stringResource(R.string.home_library_empty_favorites_body), icon = R.drawable.ic_library)
                }
            }
        }
    }
}
