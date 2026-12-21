// Library (home area, a port of the Roku LibraryScreen): a screen pushed over Home (Home's Your
// library tiles open it on one section) with sections Favorites, My List, Continue watching and
// Recently watched, each shown as rails by kind (Channels, Movies, Series).
//
// Focus areas: the section tabs beside the title (moving along them switches sections) and the
// rails under them (Up from the first rail returns to the tabs). It opens on the first rail when
// the section has any. Back pops to Home from anywhere. The section it opens on is resolved and
// shown first, then all four lists together, so switching sections is instant from then on (a
// section chosen before that shows the wait). Store writes while the screen is on top reload it in
// place; coming back on top with nothing changed (a menu closed, a title page left) reloads
// nothing. Menu on a card offers its actions and Clear for the whole list, Menu on a tab offers
// Clear; both ask first.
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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Brush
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
import com.philly.tsrustiptv.core.HomeStamp
import com.philly.tsrustiptv.tv.App
import com.philly.tsrustiptv.tv.R
import com.philly.tsrustiptv.tv.ui.Hint
import com.philly.tsrustiptv.tv.ui.LocalNav
import com.philly.tsrustiptv.tv.ui.LocalScreen
import com.philly.tsrustiptv.tv.ui.LocalScreenActive
import com.philly.tsrustiptv.tv.ui.Navigator
import com.philly.tsrustiptv.tv.ui.Route
import com.philly.tsrustiptv.tv.ui.ScreenHints
import com.philly.tsrustiptv.tv.ui.ToastKind
import com.philly.tsrustiptv.tv.ui.Tsr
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
private const val RAILS_TOP = 84
private const val FIRST_RAIL_Y = 8

/** The fade over rails running under the key hint footer: its height, in dp. */
private const val FADE_H = 36

/**
 * The section the next Library opens on. Route.Library has no parameters, so Home's tiles set it
 * through [openLibrary] and the screen takes it once, when it opens.
 */
private var startTab = Home.libraryTabs[0]

/** Opens Library over the current screen on section `tab` (an id of `Home.libraryTabs`). */
fun openLibrary(nav: Navigator, tab: String) {
    startTab = tab
    nav.push(Route.Library)
}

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

    var tab by remember {
        val first = startTab
        // A Library opened another way starts on the first section.
        startTab = Home.libraryTabs[0]
        mutableStateOf(first)
    }
    var data by remember { mutableStateOf<HomeLoad?>(null) }
    // The stamp the four lists on screen were loaded under (null until all four are).
    val loadedUnder = remember { arrayOfNulls<HomeStamp>(1) }
    var sections by remember { mutableStateOf<List<HomeRail>>(emptyList()) }
    var states by remember { mutableStateOf(List(3) { RailState() }) }
    val tabButtons = remember { Home.libraryTabs.associateWith { FocusRequester() } }
    var tabsFocused by remember { mutableStateOf(false) }
    var emptyFocused by remember { mutableStateOf(false) }
    var opened by remember { mutableStateOf(false) }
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

    /** Shows a load. On opening, focus goes to the section's first card: what the person came for. */
    fun show(loaded: HomeLoad) {
        data = loaded
        render(fresh = false)
        if (!opened && Home.tabList(tab) in loaded.lists) {
            opened = true
            if (sections.isNotEmpty()) focusRail(0)
        }
    }

    LaunchedEffect(active, change.stamp, sourcesChanged, unlocked) {
        if (!active) return@LaunchedEffect
        // Taken before the load: a catalog write that lands during it counts against the stamp.
        val stamp = resolver.stamp(change.stamp, sourcesChanged, unlocked, 0, app.store.sources().map { it.id })
        val shown = data
        // Nothing a load reads has changed (a menu closed, a title page was left): the rails stand.
        if (shown != null && loadedUnder[0] == stamp && !resolver.detailsArrived(shown)) return@LaunchedEffect
        val names = listOf(Home.FAVORITES, Home.MYLIST, Home.RESUME, Home.HISTORY)
        if (shown == null) {
            // The section the person came for first: its rails don't wait for the other three
            // lists, which are resolved after it and put beside it.
            val first = resolver.load(home.requestLists(listOf(Home.tabList(tab))), emptyList(), 0)
            show(first)
            show(HomeLoad(first.lists + resolver.load(home.requestLists(names - first.lists.keys), emptyList(), 0).lists))
        } else {
            // Writes come in bursts: wait for the last one (not when only the first section is in yet).
            if (loadedUnder[0] != null) delay(300)
            show(resolver.load(home.requestLists(names), emptyList(), 0))
        }
        loadedUnder[0] = stamp
    }

    // Focus that sat on a card or rail that is gone moves to the nearest rail, else to the tabs.
    LaunchedEffect(refocus, active) {
        if (!refocus || !active) return@LaunchedEffect
        withFrameNanos { }
        refocus = false
        if (sections.isEmpty()) focusTabs() else focusRail(row)
    }

    val focusedRow = railRow()
    // What Select does on the focused card, for the footer. Read through a derived state: moving
    // along a rail composes the screen again only when the label changes, not for every card.
    val okLabel by remember(actions) { derivedStateOf { states.firstOrNull { it.hasFocus }?.focused?.let(actions::okLabel) } }
    val cardLabel = okLabel
    val backHint = Hint(stringResource(R.string.hint_back), stringResource(R.string.nav_home))
    // The footer keeps its hints while a menu is open over the screen.
    if (active) ScreenHints(
        *when {
            tabsFocused -> listOfNotNull(
                Hint(stringResource(R.string.hint_leftright), stringResource(R.string.hint_switch)),
                if (sections.isNotEmpty()) Hint(stringResource(R.string.hint_options), stringResource(R.string.hint_options_label)) else null,
                backHint,
            )
            cardLabel != null -> listOf(
                Hint(stringResource(R.string.hint_ok), cardLabel),
                Hint(stringResource(R.string.hint_options), stringResource(R.string.hint_options_label)),
                Hint(stringResource(R.string.hint_revfwd), stringResource(R.string.hint_page)),
                backHint,
            )
            else -> listOf(backHint)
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
        Home.pageY(railY[at], Home.railHeight(sections[at].cardType), FIRST_RAIL_Y, layout.hintsY.value.toInt() - RAILS_TOP - FADE_H)
    } else {
        0
    }
    val pageY by animateDpAsState(pageTarget.dp, tween(layout.focusMs + 40), label = "page")

    Box(
        Modifier.fillMaxSize().onKeys { key ->
            val focused = railRow()
            // Back is the shell's: it pops to Home.
            when {
                emptyFocused && !tabsFocused && key.isUpKey -> {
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
                else -> false
            }
        },
    ) {
        // The rails scroll under the title and the section tabs.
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
            // Rails running on under the footer fade out instead of ending in a hard cut.
            Box(
                Modifier
                    .align(Alignment.BottomStart)
                    .fillMaxWidth()
                    .height(FADE_H.dp)
                    .background(Brush.verticalGradient(listOf(Color.Transparent, colors.bg))),
            )
        }

        // The title, then the section tabs on the same line.
        Row(Modifier.offset(layout.safeX, layout.safeY), verticalAlignment = Alignment.Top) {
            Text(
                stringResource(R.string.nav_library), Modifier.padding(top = 3.dp),
                style = Tsr.type.headline, color = colors.fg,
            )
            Spacer(Modifier.width(32.dp))
            Row(
                Modifier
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
                        Box(Modifier.width(40.dp).height(3.dp).clip(RoundedCornerShape(50)).background(if (id == tab) colors.accent else Color.Transparent))
                    }
                }
            }
        }

        // Until the section's own list is resolved (the screen opens with one list, see the load).
        if (data?.lists?.containsKey(Home.tabList(tab)) != true) {
            Spinner(Modifier.align(Alignment.Center), size = 32.dp, text = stringResource(R.string.home_library_loading))
        } else if (sections.isEmpty()) {
            Box(
                Modifier
                    .offset(layout.contentX, 150.dp)
                    .width(layout.contentRight - layout.contentX)
                    .onFocusChanged { emptyFocused = it.hasFocus },
                contentAlignment = Alignment.TopCenter,
            ) {
                when (tab) {
                    "mylist" -> EmptyState(stringResource(R.string.home_library_empty_mylist), message = stringResource(R.string.home_library_empty_mylist_body), icon = R.drawable.ic_library)
                    "resume" -> EmptyState(stringResource(R.string.home_library_empty_resume), message = stringResource(R.string.home_library_empty_resume_body), icon = R.drawable.ic_play)
                    "recent" -> EmptyState(
                        stringResource(R.string.home_library_empty_recent), message = stringResource(R.string.home_library_empty_recent_body),
                        icon = R.drawable.ic_live, actionLabel = stringResource(R.string.home_browse_live), onAction = { nav.go("live") },
                    )
                    else -> EmptyState(stringResource(R.string.home_library_empty_favorites), message = stringResource(R.string.home_library_empty_favorites_body), icon = R.drawable.ic_star)
                }
            }
        }
    }
}
