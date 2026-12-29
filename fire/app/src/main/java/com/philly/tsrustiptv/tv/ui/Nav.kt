// Navigation (docs/design.md, Navigation and screens): the routes, the Navigator that holds the
// screen stack, dialogs, toast and player request as state, and what a screen reads from its
// composition (LocalNav, LocalScreen, LocalScreenActive). Shell.kt draws all of it.
//
//     val nav = LocalNav.current
//     nav.push(Route.MovieDetail(sourceId, movie, groupName))    // open a screen over this one
//     nav.go("live")                                             // switch top-level screen
//     nav.close("saved")                                         // pop, handing a result down
//     nav.play(PlayRequest(mode = "live", sourceId = id, item = channel, list = channels, index = 3))
//     nav.toast(text, ToastKind.Success)
//     nav.menu(title, listOf(MenuItem("fav", label))) { id -> ... }
package com.philly.tsrustiptv.tv.ui

import androidx.annotation.DrawableRes
import androidx.annotation.StringRes
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.focus.FocusRequester
import com.philly.tsrustiptv.core.Kind
import com.philly.tsrustiptv.core.Movie
import com.philly.tsrustiptv.core.Playable
import com.philly.tsrustiptv.core.Programme
import com.philly.tsrustiptv.core.Series
import com.philly.tsrustiptv.tv.R
import com.philly.tsrustiptv.tv.ui.widgets.ConfirmDialog
import com.philly.tsrustiptv.tv.ui.widgets.ContextMenu
import com.philly.tsrustiptv.tv.ui.widgets.KeyboardDialog
import com.philly.tsrustiptv.tv.ui.widgets.MenuItem
import com.philly.tsrustiptv.tv.ui.widgets.PinDialog

// ---- routes --------------------------------------------------------------------------------------

/**
 * A screen and its params. Home, Live, Guide, VodBrowse, Streaming, Search and Settings are the
 * top-level (tab bar) screens, Library with them; Sources opens over Settings (see [Navigator.go]).
 */
sealed interface Route {
    data object Home : Route

    /**
     * Live TV. `channelRef` opens on that channel; `playLast` opens Recently watched and plays its
     * newest channel (the "last channel" start screen).
     */
    data class Live(
        val sourceId: String? = null,
        val groupId: String? = null,
        val channelRef: String? = null,
        val playLast: Boolean = false,
    ) : Route

    data object Guide : Route

    /** Movies (`kind` movie) and Series (`kind` series). */
    data class VodBrowse(val kind: String) : Route

    data class Search(val query: String = "") : Route
    data object Library : Route
    data object Sources : Route
    data object Settings : Route

    /** The Streaming tab: the wall of service tiles. */
    data object Streaming : Route

    /** One service's screen, pushed over the wall. `serviceId` is a `ServiceId.id`. */
    data class Service(val serviceId: String) : Route

    /** See all: one row of a service as a grid, pushed over the service screen. */
    data class ServiceGrid(val serviceId: String, val rowId: String) : Route

    /**
     * `unlocked`: the PIN was already asked for this title. `lookId`: the service whose look the
     * page keeps, null for the app's theme. `shownName`: the cleaned name the card showed, null
     * for `item.name`.
     */
    data class MovieDetail(
        val sourceId: String,
        val item: Movie,
        val groupName: String? = null,
        val unlocked: Boolean = false,
        val lookId: String? = null,
        val shownName: String? = null,
    ) : Route

    data class SeriesDetail(
        val sourceId: String,
        val item: Series,
        val groupName: String? = null,
        val unlocked: Boolean = false,
        val lookId: String? = null,
        val shownName: String? = null,
    ) : Route

    /** `sourceId` to edit a source, null to start at the type picker. */
    data class SourceEditor(val sourceId: String? = null) : Route

    data object PhoneAdd : Route

    /** The first screen when there are no sources. A root without the rail. */
    data object Welcome : Route
}

/**
 * One tab of the tab bar. `iconOnly` tabs draw their icon instead of their name: Search closes the
 * bar's pill, and Settings stands apart at the right end, beside the clock.
 */
class RailItem(val id: String, @StringRes val label: Int, @DrawableRes val icon: Int, val route: Route, val iconOnly: Boolean = false)

/** The top-level screens: the tabs of the tab bar ("rail" ids, a name kept from the old side rail). */
object Rail {
    /** The tabs in bar order. */
    val items = listOf(
        RailItem("home", R.string.nav_home, R.drawable.ic_home, Route.Home),
        RailItem("live", R.string.nav_live, R.drawable.ic_live, Route.Live()),
        RailItem("guide", R.string.nav_guide, R.drawable.ic_guide, Route.Guide),
        RailItem("movies", R.string.nav_movies, R.drawable.ic_movies, Route.VodBrowse(Kind.MOVIE)),
        RailItem("series", R.string.nav_series, R.drawable.ic_series, Route.VodBrowse(Kind.SERIES)),
        RailItem("streaming", R.string.nav_streaming, R.drawable.ic_streaming, Route.Streaming),
        RailItem("library", R.string.nav_library, R.drawable.ic_library, Route.Library),
        RailItem("search", R.string.nav_search, R.drawable.ic_search, Route.Search(), iconOnly = true),
        RailItem("settings", R.string.nav_settings, R.drawable.ic_settings, Route.Settings, iconOnly = true),
    )

    fun item(id: String): RailItem? = items.firstOrNull { it.id == id }

    /** The tab id of a route, null for a pushed screen (Sources included) or Welcome. */
    fun idOf(route: Route): String? = when (route) {
        Route.Home -> "home"
        is Route.Live -> "live"
        Route.Guide -> "guide"
        is Route.VodBrowse -> if (route.kind == Kind.SERIES) "series" else "movies"
        Route.Streaming -> "streaming"
        Route.Library -> "library"
        is Route.Search -> "search"
        Route.Settings -> "settings"
        else -> null
    }

    /** The rail id to start on for the `startScreen` setting; "home" when it names no rail item. */
    fun startId(setting: String): String = if (item(setting) != null) setting else "home"
}

/**
 * The look a route draws in: the service id for a service screen, its grid and a title page
 * opened from it; null for the app's theme. The shell wraps the screen (and the footer, dialogs
 * and toast over it) in that look, so a pushed screen is in its look from its first frame.
 */
fun Route.lookId(): String? = when (this) {
    is Route.Service -> serviceId
    is Route.ServiceGrid -> serviceId
    is Route.MovieDetail -> lookId
    is Route.SeriesDetail -> lookId
    else -> null
}

// ---- playback ------------------------------------------------------------------------------------

/**
 * What `nav.play` takes (the Roku PlayerView request). `list` and `index` are what zapping and Up
 * next walk; `startPosition` is in seconds.
 */
data class PlayRequest(
    /** live, vod or catchup. */
    val mode: String,
    val sourceId: String,
    val item: Playable,
    val list: List<Playable> = emptyList(),
    val index: Int = 0,
    val startPosition: Int = 0,
    val title: String = "",
    val subtitle: String = "",
    /** live, movie or episode, as `Catalog.streamUrl` takes it. */
    val kind: String = if (mode == "vod") Kind.MOVIE else Kind.LIVE,
    val groupName: String = "",
    val groupIndex: Int? = null,
    /** Catch-up: the programme's start (Unix seconds) and length (seconds). */
    val start: Long? = null,
    val duration: Int? = null,
    val programme: Programme? = null,
    val seriesRef: String? = null,
    val series: Series? = null,
    val seriesId: String? = null,
    val season: Int? = null,
    /**
     * The user asked for the beginning ("Play from start", "Play from the beginning"): the player
     * uses `startPosition` as given and skips the saved resume position. Without it a
     * `startPosition` of 0 means "not given" and a movie or episode resumes where it was left.
     */
    val fromStart: Boolean = false,
    /**
     * Channel id to group name for a `list` that mixes groups (Favorites, Recently watched, a
     * Home or Search rail). The player checks the parental lock with, and shows, the tuned
     * channel's own group from here, and falls back to `groupName` (the group of the channel
     * first opened) for a channel missing from it. Empty for a single-group list.
     */
    val groupNames: Map<String, String> = emptyMap(),
)

/**
 * What the player hands back when it closes: the item and index it ended on, and `search` when
 * the user asked to find other versions of the title.
 */
data class PlayerResult(val item: Playable? = null, val index: Int = 0, val search: String? = null)

// ---- what screens get ----------------------------------------------------------------------------

/** One entry of the key hint footer: the key's name and what it does. */
data class Hint(val key: String, val label: String)

enum class ToastKind { Info, Success, Error }

class ToastMessage(val text: String, val kind: ToastKind)

/**
 * What came back to a screen: `from` is "screen" (the screen above closed; `value` is what it
 * passed to `nav.close`) or "player" (`value` is a [PlayerResult]).
 */
class NavResult(val from: String, val value: Any?)

/**
 * An element focus can be sent back to: what a `focusRing`, `trackFocus` or `defaultFocus`
 * element leaves with its layer.
 */
interface FocusSpot {
    /** Moves focus to the element; false when it is gone or does not take it. */
    fun takeFocus(): Boolean
}

/**
 * A layer that holds focus: a screen, a dialog or the player. The shell fills these in:
 * `hasFocus` while focus is inside the layer, `lastFocused` the element that had it last (every
 * `focusRing` and `trackFocus` element reports itself), which is where focus returns.
 */
open class FocusLayer {
    val focus = FocusRequester()
    var hasFocus by mutableStateOf(false)
    var lastFocused: FocusSpot? = null

    /** The element marked `Modifier.defaultFocus()`, where focus goes when nothing had it yet. */
    var defaultFocus: FocusSpot? = null
}

/** A screen on the stack. */
class ScreenEntry internal constructor(val key: Int, val route: Route) : FocusLayer() {
    /** The key hint footer while this screen is on top (set it with [ScreenHints]). */
    var hints by mutableStateOf<List<Hint>>(emptyList())

    /** Set when a screen above closed or the player stopped (read it with [OnResult]). */
    var result by mutableStateOf<NavResult?>(null)

    /**
     * True while the tab bar holds focus over this screen. Late focus requests of the screen (a
     * list that loaded, a timer) must not take focus then. A screen switched to while the bar has
     * focus starts with true, so it opens without taking focus from the bar.
     */
    var railOpen by mutableStateOf(false)
}

/** An open dialog. */
class DialogEntry internal constructor(val key: Int, val content: @Composable (dismiss: () -> Unit) -> Unit) : FocusLayer()

/** The app's navigator, one per activity. */
val LocalNav = staticCompositionLocalOf<Navigator> { error("no Navigator") }

/** The stack entry of the screen being composed. */
val LocalScreen = staticCompositionLocalOf<ScreenEntry> { error("not inside a screen") }

/**
 * False while the screen is covered (a pushed screen, the player) or a dialog is open over it.
 * Stop previews and timers when it turns false.
 */
val LocalScreenActive = compositionLocalOf { true }

/**
 * Sets the screen's key hint footer:
 *
 *     ScreenHints(Hint(stringResource(R.string.hint_ok), stringResource(R.string.hint_open)))
 */
@Composable
fun ScreenHints(vararg hints: Hint) {
    val entry = LocalScreen.current
    val list = hints.toList()
    SideEffect { if (entry.hints != list) entry.hints = list }
}

/**
 * Runs `handler` once when the screen comes back with a result: a screen above closed
 * (`from == "screen"`) or the player stopped (`from == "player"`, `value` a [PlayerResult]).
 */
@Composable
fun OnResult(handler: (NavResult) -> Unit) {
    val entry = LocalScreen.current
    val current by rememberUpdatedState(handler)
    LaunchedEffect(entry.result) {
        val r = entry.result ?: return@LaunchedEffect
        entry.result = null
        current(r)
    }
}

// ---- the navigator -------------------------------------------------------------------------------

class Navigator {
    private var nextKey = 1

    /** The session locked while the player was open: the root restarts when it closes. */
    private var restartPending = false

    /** The screen stack, root first. Only the top screen is active. */
    val stack = mutableStateListOf<ScreenEntry>()

    /** Open dialogs, the newest last. */
    val dialogs = mutableStateListOf<DialogEntry>()

    /** What the player plays, null while it is closed. */
    var playing by mutableStateOf<PlayRequest?>(null)
        private set

    /** The toast to show. */
    var toast by mutableStateOf<ToastMessage?>(null)
        private set

    /** Set by the activity: leaves the app. */
    var onExit: () -> Unit = {}

    /**
     * True while the tab bar has focus (the shell sets it). A top-level screen opened then starts
     * with `railOpen`, so it does not take focus from the bar.
     */
    var tabsFocused by mutableStateOf(false)

    val top: ScreenEntry? get() = stack.lastOrNull()

    /** The tab id of the root screen, null for Welcome. */
    val rootRailId: String? get() = stack.firstOrNull()?.let { Rail.idOf(it.route) }

    /** True when the tab bar shows: a top-level screen with nothing pushed over it. */
    val railAllowed: Boolean get() = stack.size == 1 && rootRailId != null

    /** Opens a screen over the current one. Back pops it and restores the focus below. */
    fun push(route: Route) {
        stack.add(ScreenEntry(nextKey++, route))
    }

    /** Swaps the current screen for another. */
    fun replace(route: Route) {
        if (stack.isNotEmpty()) stack.removeAt(stack.size - 1)
        stack.add(ScreenEntry(nextKey++, route))
    }

    /** Clears the stack and opens a root: a top-level screen (with its params) or Welcome. */
    fun go(route: Route) {
        closeDialogs()
        stack.clear()
        stack.add(ScreenEntry(nextKey++, route).also { it.railOpen = tabsFocused && Rail.idOf(route) != null })
    }

    /**
     * [go] by tab id: home live guide movies series streaming library search settings. "sources" opens
     * Sources over Settings; an unknown id goes Home.
     */
    fun go(railId: String) {
        when (railId) {
            "sources" -> {
                go(Route.Settings)
                push(Route.Sources)
            }
            else -> go((Rail.item(railId) ?: Rail.items[0]).route)
        }
    }

    /**
     * Opens the root screen afresh, plain (no params), dropping what was pushed over it: after the
     * parental session locked, nothing loaded or revealed while it was unlocked stays on screen.
     * Under an open player it waits for the player to close: a root rebuilt behind it would start
     * loading (a Guide asks the provider for listings) while the stream plays.
     */
    fun restartRoot() {
        if (playing != null) {
            restartPending = true
            return
        }
        val root = stack.firstOrNull()?.route ?: return
        closeDialogs()
        stack.clear()
        stack.add(ScreenEntry(nextKey++, Rail.idOf(root)?.let { Rail.item(it)?.route } ?: root))
    }

    /** Pops the current screen; the one below gets `result` (see [OnResult]). */
    fun close(result: Any? = null) {
        if (stack.size <= 1) return
        stack.removeAt(stack.size - 1)
        stack.last().result = NavResult("screen", result)
    }

    /**
     * What an unhandled Back does once the tab bar has focus (the shell moves focus to the bar
     * first on a top-level screen): pops a pushed screen, goes Home from another top-level screen,
     * and asks "Exit Tsrust IPTV?" on Home and Welcome. `confirmExit` shows that question.
     */
    fun back(confirmExit: () -> Unit) {
        when {
            stack.size > 1 -> close()
            rootRailId != null && rootRailId != "home" -> go("home")
            else -> confirmExit()
        }
    }

    /**
     * Opens the player over everything. The screen below turns inactive first, so a preview it
     * still holds stops before playback starts. Live TV's preview of the channel being opened is
     * not held any more by then: it was handed over, and the player goes on with its stream
     * (LiveState.playFull). The screen gets a "player" result when the player closes.
     */
    fun play(request: PlayRequest) {
        closeDialogs()
        playing = request
    }

    /** Called by the player when it is done (it has stopped playback already). */
    fun closePlayer(result: PlayerResult = PlayerResult()) {
        if (playing == null) return
        closeDialogs()
        playing = null
        if (restartPending) {
            restartPending = false
            restartRoot()
        }
        top?.result = NavResult("player", result)
        // "Find other versions" from the player: Search with the title.
        if (!result.search.isNullOrEmpty()) go(Route.Search(result.search))
    }

    fun toast(text: String, kind: ToastKind = ToastKind.Info) {
        toast = ToastMessage(text, kind)
    }

    /** Sets the key hint footer of the top screen (a screen normally uses [ScreenHints]). */
    fun hints(list: List<Hint>) {
        top?.hints = list
    }

    // ---- dialogs ---------------------------------------------------------------------------------

    /**
     * Shows a dialog over everything. `content` gets `dismiss`; call it before acting on a choice,
     * so the choice may push a screen, start the player or open another dialog. When the last
     * dialog closes, focus goes back to where it was unless something else took it.
     */
    fun dialog(content: @Composable (dismiss: () -> Unit) -> Unit): DialogEntry {
        val entry = DialogEntry(nextKey++, content)
        dialogs.add(entry)
        return entry
    }

    fun dismiss(entry: DialogEntry) {
        dialogs.remove(entry)
    }

    /** Closes every open dialog without a choice. */
    fun closeDialogs() {
        dialogs.clear()
    }

    /** A context menu for the focused thing. `onChosen` gets the chosen item's id. */
    fun menu(title: String, items: List<MenuItem>, onChosen: (id: String) -> Unit) {
        dialog { dismiss ->
            ContextMenu(title, items, onChosen = { dismiss(); onChosen(it) }, onClose = dismiss)
        }
    }

    /** A yes/no question. With `danger` the cancel button has focus first. */
    fun confirm(
        title: String,
        message: String = "",
        confirmLabel: String? = null,
        cancelLabel: String? = null,
        danger: Boolean = false,
        onResult: (confirmed: Boolean) -> Unit,
    ) {
        dialog { dismiss ->
            ConfirmDialog(title, message, confirmLabel, cancelLabel, danger, onResult = { dismiss(); onResult(it) })
        }
    }

    /** The on-screen keyboard. `secure` hides what is typed. */
    fun keyboard(
        title: String,
        message: String = "",
        text: String = "",
        secure: Boolean = false,
        onCancel: () -> Unit = {},
        onSubmit: (text: String) -> Unit,
    ) {
        dialog { dismiss ->
            KeyboardDialog(title, message, text, secure, onSubmit = { dismiss(); onSubmit(it) }, onCancel = { dismiss(); onCancel() })
        }
    }

    /**
     * The PIN pad. `onSubmit` gets the digits once `length` are entered and answers null to close
     * the dialog, or the error to show for another try (`pinErrorText`).
     */
    fun pin(
        title: String,
        message: String = "",
        length: Int = 4,
        onCancel: () -> Unit = {},
        onSubmit: (pin: String) -> String?,
    ) {
        dialog { dismiss ->
            PinDialog(title, message, length, onSubmit = { pin -> onSubmit(pin).also { if (it == null) dismiss() } }, onCancel = { dismiss(); onCancel() })
        }
    }
}
