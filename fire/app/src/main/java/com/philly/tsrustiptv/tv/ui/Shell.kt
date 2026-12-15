// The shell (docs/design.md, Navigation and screens; a port of the Roku MainScene): it draws the
// screen stack, the nav rail, the key hint footer, the toast, the dialog layer and the player
// layer, routes each Route to its screen, handles the keys no screen used (Back, Guide), and keeps
// focus inside the layer on top, giving it back to where it was when that layer goes.
//
// Layers, bottom to top: screens (all stay composed; only the top one is drawn, active and
// focusable), the rail (top-level screens only), the footer, the player, dialogs, the toast.
package com.philly.tsrustiptv.tv.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.focusable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusDirection
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.philly.tsrustiptv.tv.App
import com.philly.tsrustiptv.tv.R
import com.philly.tsrustiptv.tv.player.PlayerScreen
import com.philly.tsrustiptv.tv.ui.guide.GuideScreen
import com.philly.tsrustiptv.tv.ui.home.HomeScreen
import com.philly.tsrustiptv.tv.ui.home.LibraryScreen
import com.philly.tsrustiptv.tv.ui.home.SearchScreen
import com.philly.tsrustiptv.tv.ui.live.LiveScreen
import com.philly.tsrustiptv.tv.ui.settings.SettingsScreen
import com.philly.tsrustiptv.tv.ui.sources.PhoneAddScreen
import com.philly.tsrustiptv.tv.ui.sources.SourceEditorScreen
import com.philly.tsrustiptv.tv.ui.sources.SourcesScreen
import com.philly.tsrustiptv.tv.ui.sources.WelcomeScreen
import com.philly.tsrustiptv.tv.ui.vod.MovieDetailScreen
import com.philly.tsrustiptv.tv.ui.vod.SeriesDetailScreen
import com.philly.tsrustiptv.tv.ui.vod.VodBrowseScreen
import com.philly.tsrustiptv.tv.ui.widgets.KeyHints
import com.philly.tsrustiptv.tv.ui.widgets.LocalFocusLayer
import com.philly.tsrustiptv.tv.ui.widgets.NavRail
import com.philly.tsrustiptv.tv.ui.widgets.Toast
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.first

/** The route's screen. An area replaces the body of its own screen file, never this. */
@Composable
private fun ScreenContent(route: Route) {
    when (route) {
        Route.Home -> HomeScreen()
        is Route.Live -> LiveScreen(route)
        Route.Guide -> GuideScreen()
        is Route.VodBrowse -> VodBrowseScreen(route.kind)
        is Route.Search -> SearchScreen(route.query)
        Route.Library -> LibraryScreen()
        Route.Sources -> SourcesScreen()
        Route.Settings -> SettingsScreen()
        is Route.MovieDetail -> MovieDetailScreen(route)
        is Route.SeriesDetail -> SeriesDetailScreen(route)
        is Route.SourceEditor -> SourceEditorScreen(route.sourceId)
        Route.PhoneAdd -> PhoneAddScreen()
        Route.Welcome -> WelcomeScreen()
    }
}

/** The first screen: Welcome without sources, else the `startScreen` setting. */
fun startRoute(app: App): Route {
    val store = app.store
    val start = store.str("startScreen")
    return when {
        store.sources().isEmpty() -> Route.Welcome
        // Live TV on Recently watched, playing the newest entry.
        start == "lastChannel" && store.history().isNotEmpty() -> Route.Live(playLast = true)
        else -> Rail.item(Rail.startId(start))!!.route
    }
}

@Composable
fun Shell(nav: Navigator) {
    val app = App.get()
    val context = LocalContext.current
    val colors = Tsr.colors
    val sink = remember { FocusRequester() }
    val rail = remember { FocusLayer() }
    val playerLayer = remember { FocusLayer() }
    var announcedRailFocus by remember { mutableStateOf(false) }

    LaunchedEffect(Unit) {
        if (nav.stack.isEmpty()) nav.go(startRoute(app))
    }

    // Sources whose catalog is older than 12 hours refresh at start and every hour while the app
    // is in front. No new round starts while it is away; one already running finishes.
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(Unit) {
        while (true) {
            lifecycle.currentStateFlow.first { it.isAtLeast(Lifecycle.State.STARTED) }
            app.refreshStale { text, kind -> nav.toast(text, kind) }
            delay(3_600_000)
        }
    }

    val top = nav.top
    val playing = nav.playing
    // The background index counts the open player as busy, a stream still being set up included.
    SideEffect { app.playerOpen = playing != null }
    val topDialog = nav.dialogs.lastOrNull()
    val activeLayer: FocusLayer? = topDialog ?: if (playing != null) playerLayer else top

    fun confirmExit() {
        nav.confirm(
            title = context.getString(R.string.common_exit_title),
            confirmLabel = context.getString(R.string.common_exit),
            cancelLabel = context.getString(R.string.common_stay),
            danger = true,
        ) { if (it) nav.onExit() }
    }

    /** Focus back to where it was on the screen; to the sink while the screen has nothing focusable. */
    fun closeRail() {
        if (!requestFocus(nav.top)) requestFocus(sink)
    }

    /** Back that nothing above used. */
    fun back() {
        when {
            nav.dialogs.isNotEmpty() -> nav.dismiss(nav.dialogs.last())
            nav.playing != null -> nav.closePlayer()
            rail.hasFocus -> closeRail()
            else -> nav.back(::confirmExit)
        }
    }

    // Focus follows the layer on top. When it changes (a screen opened or closed, a dialog or the
    // player came or went), the new top layer gets focus unless it has it already, on the
    // element that had it last. A layer with nothing focusable yet (a screen still loading) leaves
    // focus on the sink, so keys keep reaching the shell, and is offered focus again until it
    // takes it. The same happens when the layer loses focus later (its focused element went away).
    // A screen chosen in the rail that is still loading leaves focus in the rail instead, so
    // another item can be picked straight away.
    LaunchedEffect(activeLayer) {
        val layer = activeLayer ?: return@LaunchedEffect
        withFrameNanos { }
        if (!layer.hasFocus && !requestFocus(layer) && !(layer is ScreenEntry && rail.hasFocus)) requestFocus(sink)
        snapshotFlow { layer.hasFocus || (layer is ScreenEntry && rail.hasFocus) }.collectLatest { has ->
            if (!has) {
                delay(60)
                while (!requestFocus(layer)) {
                    requestFocus(sink)
                    delay(300)
                }
            }
        }
    }

    BackHandler { back() }

    CompositionLocalProvider(LocalNav provides nav) {
        Box(
            Modifier
                .fillMaxSize()
                .background(colors.bg)
                .onKeys { key ->
                    when {
                        key.isBackKey -> {
                            if (!key.isRepeat) back()
                            true
                        }
                        key.isGuideKey && nav.playing == null && nav.dialogs.isEmpty() -> {
                            if (nav.rootRailId != "guide" || nav.stack.size > 1) nav.go("guide")
                            true
                        }
                        else -> false
                    }
                },
        ) {
            // Holds focus while the top layer has nothing focusable. The D-pad can't walk from here
            // into a full-screen layer, so any key but Back offers the layer focus again; Left on a
            // top-level screen that can't take it opens the rail.
            Box(
                Modifier
                    .size(1.dp)
                    .onKeys { key ->
                        if (key.isBackKey || key.isGuideKey) {
                            false
                        } else {
                            val taken = requestFocus(nav.dialogs.lastOrNull() ?: if (nav.playing != null) playerLayer else nav.top)
                            if (!taken && key.isLeftKey && nav.railAllowed && nav.playing == null && nav.dialogs.isEmpty()) {
                                // Left, as the D-pad would, so the rail lands on the open screen's item.
                                try {
                                    rail.focus.requestFocus(FocusDirection.Left)
                                } catch (e: IllegalStateException) {
                                    // The rail isn't placed yet.
                                }
                            }
                            true
                        }
                    }
                    .focusRequester(sink)
                    .focusable(),
            )

            // ---- screens ----
            Box(Modifier.fillMaxSize().graphicsLayer { alpha = if (nav.playing != null) 0f else 1f }) {
                nav.stack.forEach { entry ->
                    key(entry.key) { ScreenHost(nav, entry) }
                }

                if (nav.railAllowed) {
                    Box(
                        Modifier
                            // Right closes the rail: focus goes back to where it was on the screen.
                            .onKeys { key ->
                                if (key.isRightKey) {
                                    closeRail()
                                    true
                                } else {
                                    false
                                }
                            }
                            .onFocusChanged {
                                // Marks the screen the rail was opened from (see ScreenEntry.railOpen).
                                if (it.hasFocus != rail.hasFocus) nav.top?.railOpen = it.hasFocus
                                rail.hasFocus = it.hasFocus
                            }
                            .focusProperties {
                                // In from a screen with Left only; the D-pad never leaves it.
                                onEnter = {
                                    val ok = requestedFocusDirection == FocusDirection.Left || requestedFocusDirection == FocusDirection.Enter
                                    if (!ok || nav.playing != null || nav.dialogs.isNotEmpty()) cancelFocusChange()
                                }
                                onExit = { if (requestedFocusDirection != FocusDirection.Enter) cancelFocusChange() }
                            }
                            .focusRequester(rail.focus)
                            .focusGroup(),
                    ) {
                        NavRail(
                            items = Rail.items,
                            selectedId = nav.rootRailId,
                            onChosen = { id ->
                                if (id == nav.rootRailId && nav.stack.size == 1) closeRail() else nav.go(id)
                            },
                            onFocusChanged = { announcedRailFocus = it },
                        )
                    }
                }

                val hints = if (announcedRailFocus && nav.railAllowed) {
                    listOf(
                        Hint(stringResource(R.string.hint_ok), stringResource(R.string.hint_open)),
                        Hint(stringResource(R.string.hint_right), stringResource(R.string.hint_close)),
                    )
                } else {
                    top?.hints ?: emptyList()
                }
                KeyHints(
                    hints,
                    Modifier.offset(x = if (nav.railAllowed) Tsr.layout.contentX else Tsr.layout.safeX, y = Tsr.layout.hintsY),
                )
            }

            // ---- player ----
            if (playing != null) {
                LayerHost(playerLayer, isTop = { nav.dialogs.isEmpty() }, Modifier.background(Color.Black)) {
                    CompositionLocalProvider(LocalScreenActive provides nav.dialogs.isEmpty()) {
                        PlayerScreen(playing)
                    }
                }
            }

            // ---- dialogs ----
            nav.dialogs.forEach { entry ->
                key(entry.key) {
                    LayerHost(entry, isTop = { nav.dialogs.lastOrNull() === entry }) {
                        entry.content { nav.dismiss(entry) }
                    }
                }
            }

            Toast(nav.toast, Modifier.align(Alignment.TopEnd).padding(end = Tsr.layout.safeX, top = Tsr.layout.safeY))
        }
    }
}

/** Focus to a layer: the element that had it last, else whatever the layer offers first. */
private fun requestFocus(layer: FocusLayer?): Boolean {
    if (layer == null) return false
    val last = layer.lastFocused
    if (last != null && requestFocus(last)) return true
    return requestFocus(layer.focus)
}

private fun requestFocus(requester: FocusRequester): Boolean = try {
    requester.requestFocus(FocusDirection.Enter)
} catch (e: IllegalStateException) {
    // The layer isn't placed yet (or already gone).
    false
}

/**
 * One screen of the stack. Covered screens stay composed but aren't drawn and can't take focus.
 * The top screen keeps D-pad focus inside itself, except Left into the rail on a top-level screen.
 */
@Composable
private fun ScreenHost(nav: Navigator, entry: ScreenEntry) {
    val isTop = nav.top === entry
    val active = isTop && nav.playing == null && nav.dialogs.isEmpty()
    Box(
        Modifier
            .fillMaxSize()
            .graphicsLayer { alpha = if (isTop) 1f else 0f }
            .background(Tsr.colors.bg)
            .onFocusChanged { entry.hasFocus = it.hasFocus }
            .focusProperties {
                onEnter = {
                    val onTop = nav.top === entry && nav.playing == null && nav.dialogs.isEmpty()
                    if (!onTop) cancelFocusChange()
                }
                onExit = {
                    val onTop = nav.top === entry && nav.playing == null && nav.dialogs.isEmpty()
                    val toRail = requestedFocusDirection == FocusDirection.Left && nav.railAllowed
                    if (onTop && !toRail && requestedFocusDirection != FocusDirection.Enter) cancelFocusChange()
                }
            }
            .focusRequester(entry.focus)
            .focusGroup(),
    ) {
        CompositionLocalProvider(
            LocalScreen provides entry,
            LocalScreenActive provides active,
            LocalFocusLayer provides entry,
        ) {
            ScreenContent(entry.route)
        }
    }
}

/**
 * A dialog or the player: a full-screen layer that keeps D-pad focus inside itself.
 */
@Composable
private fun LayerHost(layer: FocusLayer, isTop: () -> Boolean, modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    Box(
        modifier
            .fillMaxSize()
            .onFocusChanged { layer.hasFocus = it.hasFocus }
            .focusProperties {
                onEnter = { if (!isTop()) cancelFocusChange() }
                onExit = { if (isTop() && requestedFocusDirection != FocusDirection.Enter) cancelFocusChange() }
            }
            .focusRequester(layer.focus)
            .focusGroup(),
    ) {
        CompositionLocalProvider(LocalFocusLayer provides layer, content = content)
    }
}
