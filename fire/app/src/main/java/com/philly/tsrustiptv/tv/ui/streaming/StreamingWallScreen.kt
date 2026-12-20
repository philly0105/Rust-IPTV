// The Streaming tab: a wall of service tiles, one per service the sources carry, most titles first
// (the order and the choice of tiles come from the index's wall(); this screen neither sorts nor
// filters). Select opens the service's own page; Menu offers Open and "Hide this service".
//
// Three states: tiles (with a quiet line under them while the index can still add titles), a
// loading state while there are no tiles yet and more can come, and an empty state when nothing
// can. The wall draws in the app's theme; only the tiles carry brand colours.
package com.philly.tsrustiptv.tv.ui.streaming

import android.content.Context
import android.util.Log
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.core.content.res.ResourcesCompat
import com.philly.tsrustiptv.core.ServiceId
import com.philly.tsrustiptv.core.SettingsModel
import com.philly.tsrustiptv.core.Wall
import com.philly.tsrustiptv.core.WallTile
import com.philly.tsrustiptv.tv.App
import com.philly.tsrustiptv.tv.R
import com.philly.tsrustiptv.tv.ui.Hint
import com.philly.tsrustiptv.tv.ui.LocalNav
import com.philly.tsrustiptv.tv.ui.LocalScreenActive
import com.philly.tsrustiptv.tv.ui.Navigator
import com.philly.tsrustiptv.tv.ui.Route
import com.philly.tsrustiptv.tv.ui.ScreenHints
import com.philly.tsrustiptv.tv.ui.ToastKind
import com.philly.tsrustiptv.tv.ui.Tsr
import com.philly.tsrustiptv.tv.ui.TsrLook
import com.philly.tsrustiptv.tv.ui.TsrScope
import com.philly.tsrustiptv.tv.ui.streaming.look.LookLevel
import com.philly.tsrustiptv.tv.ui.streaming.look.LookSpec
import com.philly.tsrustiptv.tv.ui.streaming.look.Looks
import com.philly.tsrustiptv.tv.ui.widgets.EmptyState
import com.philly.tsrustiptv.tv.ui.widgets.MenuItem
import com.philly.tsrustiptv.tv.ui.widgets.Spinner
import com.philly.tsrustiptv.tv.ui.widgets.defaultFocus
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext

/** Tiles on a line of the wall, and the gap between tiles and lines. */
private const val PER_LINE = 4
private val TILE_GAP = 16.dp

/** How long the wall stays blank before it shows its loading state: a fast answer never flashes it. */
private const val SPINNER_DELAY_MS = 300L

/** After the first load, a reload waits this long: store writes come in bursts. */
private const val RELOAD_SETTLE_MS = 300L

/** How long focus rests on a tile before its page is read ahead: a tile passed over costs nothing. */
private const val AHEAD_REST_MS = 250L

@Composable
fun StreamingWallScreen() {
    val app = App.get()
    val nav = LocalNav.current
    val context = LocalContext.current
    val active = LocalScreenActive.current
    val status by app.streaming.status.collectAsState()
    val unlocked by app.parental.unlocked.collectAsState()
    val change by app.store.changes.collectAsState()
    // Everything the wall's read depends on besides the index's answers; its last read is shown at
    // once under the same, and the load below still reads it again.
    val stamp = listOf(status.generation, unlocked, change.stamp)
    var wall by remember { mutableStateOf(StreamingMemory.wall(stamp)) }
    var waited by remember { mutableStateOf(false) }

    // Where focus is on the wall, so a reload that takes the focused tile away (hidden from its
    // menu, or hidden by a PIN relock) leaves focus at the same place instead of nowhere.
    var focusedId by remember { mutableStateOf<String?>(null) }
    var focusedIndex by remember { mutableIntStateOf(0) }
    var refocus by remember { mutableStateOf(false) }
    // The tile that took the place of one that left: the wall's default focus from then on, so the
    // shell's own focus repair after the menu closes lands there too.
    var preferId by remember { mutableStateOf<String?>(null) }
    val requesters = remember { HashMap<String, FocusRequester>() }

    LaunchedEffect(Unit) {
        delay(SPINNER_DELAY_MS)
        waited = true
    }

    LaunchedEffect(active, status.generation, unlocked, change.stamp) {
        if (!active) return@LaunchedEffect
        if (wall != null) delay(RELOAD_SETTLE_MS)
        val next = try {
            withContext(Dispatchers.IO) { app.streaming.wall() }.also { StreamingMemory.keepWall(stamp, it) }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            // Never the message: it could name a path. A failed read keeps the tiles on screen.
            Log.w("StreamingWall", "wall failed: ${e.javaClass.simpleName}")
            wall ?: Wall(emptyList(), pending = false)
        }
        val gone = focusedId != null && next.tiles.none { it.service.id == focusedId }
        wall = next
        if (gone) refocus = true
    }

    val current = wall
    val tiles = current?.tiles.orEmpty()

    // The page of the tile focus rests on (before any has focus, the one it will land on) is read
    // ahead and kept under the stamp the page will ask with, so its first frame shows its rows
    // instead of a wordmark waiting for them; the look's font files are loaded with it, off the
    // main thread. From the index and the app's resources only: no provider or image request.
    // Leaving the wall or moving on ends it.
    val aheadId = (focusedId ?: StreamingMemory.lastService?.id ?: tiles.firstOrNull()?.service?.id)
        ?.takeIf { id -> tiles.any { it.service.id == id } }
    LaunchedEffect(active, aheadId, stamp) {
        val service = ServiceId.parse(aheadId ?: return@LaunchedEffect) ?: return@LaunchedEffect
        if (!active) return@LaunchedEffect
        delay(AHEAD_REST_MS)
        try {
            val full = LookLevel.of(app.store.str("streamingLook")) == LookLevel.FULL
            ServiceScreenState.warm(app.streaming, service, serviceStamp(status.generation, unlocked, change.stamp, full), numbers = full)
            if (full) Looks.get(service.id)?.let { loadFaces(context, it) }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            Log.w("StreamingWall", "read ahead failed: ${e.javaClass.simpleName}")
        }
    }

    // The focused tile left the wall: focus moves to the tile now in its place (or the last one).
    LaunchedEffect(refocus, tiles) {
        if (!refocus) return@LaunchedEffect
        refocus = false
        focusedId = null
        if (tiles.isEmpty()) return@LaunchedEffect
        val target = tiles[focusedIndex.coerceIn(0, tiles.lastIndex)].service.id
        preferId = target
        withFrameNanos { }
        try {
            requesters[target]?.requestFocus()
        } catch (e: IllegalStateException) {
            // Not placed (a dialog covers the wall): the shell gives the screen focus back later.
        }
    }

    if (tiles.isNotEmpty()) {
        ScreenHints(
            Hint(stringResource(R.string.hint_ok), stringResource(R.string.hint_open)),
            Hint(stringResource(R.string.hint_options), stringResource(R.string.hint_options_label)),
        )
    } else {
        ScreenHints()
    }

    val body = Modifier
        .fillMaxSize()
        .padding(start = Tsr.layout.contentX, top = Tsr.layout.contentTop, end = Tsr.layout.screenW - Tsr.layout.contentRight)
        .height(Tsr.layout.contentBottom - Tsr.layout.contentTop)
    when {
        current == null || (tiles.isEmpty() && current.pending) ->
            // Blank for the first moment, then the loading state: no spinner flashes past.
            if (waited) {
                Box(body, contentAlignment = Alignment.Center) { Spinner(size = 32.dp, text = stringResource(R.string.streaming_wall_loading)) }
            }
        tiles.isEmpty() -> {
            // With services hidden, "add a source" is the wrong advice: the titles are there, the
            // user hid their tiles. Read with the wall, so it follows the store's last write.
            val anyHidden = remember(current, change.stamp) { SettingsModel.hiddenServices(app.store).isNotEmpty() }
            Box(body, contentAlignment = Alignment.Center) {
                EmptyState(
                    stringResource(if (anyHidden) R.string.streaming_wall_hidden_title else R.string.streaming_wall_empty_title),
                    message = stringResource(if (anyHidden) R.string.streaming_wall_hidden_text else R.string.streaming_wall_empty_text),
                    icon = R.drawable.ic_streaming,
                    // Sources and the hidden services both live in Settings.
                    actionLabel = stringResource(R.string.nav_settings),
                    onAction = { nav.go("settings") },
                )
            }
        }
        else -> {
            val focusId = listOf(preferId, StreamingMemory.lastService?.id)
                .firstOrNull { id -> id != null && tiles.any { it.service.id == id } }
                ?: tiles.first().service.id
            val colors = Tsr.colors
            // A ring in the app accent can vanish on a brand colour (amber on Hulu green), so the
            // tiles ring in the text colour over a band in the page colour.
            TsrScope(colors.copy(accent = colors.fg), TsrLook(ringBand = colors.bg)) {
                Column(body.padding(top = 12.dp), verticalArrangement = Arrangement.spacedBy(TILE_GAP)) {
                    tiles.chunked(PER_LINE).forEachIndexed { line, lineTiles ->
                        Row(horizontalArrangement = Arrangement.spacedBy(TILE_GAP)) {
                            lineTiles.forEachIndexed { col, tile ->
                                val index = line * PER_LINE + col
                                key(tile.service.id) {
                                    WallTileItem(
                                        tile,
                                        isDefault = tile.service.id == focusId,
                                        requesters = requesters,
                                        onFocus = {
                                            focusedId = tile.service.id
                                            focusedIndex = index
                                        },
                                        onOpen = { open(nav, tile.service) },
                                        onMenu = {
                                            focusedIndex = index
                                            tileMenu(nav, context, tile.service)
                                        },
                                    )
                                }
                            }
                        }
                    }
                    if (current.pending) {
                        // Tiles are here, and a sync or a pass can still add titles: say so quietly.
                        Spacer(Modifier.height(2.dp))
                        MoreComingSpinner(size = 14.dp, text = stringResource(R.string.streaming_more_coming))
                    }
                }
            }
        }
    }
}

@Composable
private fun WallTileItem(
    tile: WallTile,
    isDefault: Boolean,
    requesters: HashMap<String, FocusRequester>,
    onFocus: () -> Unit,
    onOpen: () -> Unit,
    onMenu: () -> Unit,
) {
    val id = tile.service.id
    val requester = remember { FocusRequester() }
    DisposableEffect(id) {
        requesters[id] = requester
        onDispose { requesters.remove(id, requester) }
    }
    // Every service has a look (the registry holds all twelve); a missing one would be a build
    // error caught by LooksTest, so the tile is simply left out rather than drawn without colours.
    val look = Looks.get(id) ?: return
    ServiceTile(
        look,
        titles = tile.movies + tile.series,
        loading = tile.pending,
        onClick = onOpen,
        onMenu = onMenu,
        modifier = Modifier
            .defaultFocus(isDefault)
            .focusRequester(requester)
            .onFocusChanged { if (it.isFocused) onFocus() },
    )
}

/**
 * Loads a look's font files with the call Compose makes for a bundled font, so the typefaces are
 * in that call's cache when the page lays out its first title: the first load of each file
 * otherwise runs on the main thread in the page's first frames.
 */
private suspend fun loadFaces(context: Context, look: LookSpec) = withContext(Dispatchers.IO) {
    for (face in listOfNotNull(look.type.face, look.type.numerals)) {
        for (file in face.files) ResourcesCompat.getFont(context, file.res)
    }
}

private fun open(nav: Navigator, service: ServiceId) {
    StreamingMemory.lastService = service
    nav.push(Route.Service(service.id))
}

/** Menu on a tile: Open, or hide the service (Settings > Streaming brings it back). */
private fun tileMenu(nav: Navigator, context: Context, service: ServiceId) {
    val items = listOf(
        MenuItem("open", context.getString(R.string.streaming_menu_open)),
        MenuItem("hide", context.getString(R.string.streaming_menu_hide)),
    )
    nav.menu(service.brand, items) { id ->
        when (id) {
            "open" -> open(nav, service)
            "hide" -> {
                if (StreamingMemory.lastService == service) StreamingMemory.lastService = null
                SettingsModel.setServiceHidden(App.get().store, service.id, true)
                nav.toast(context.getString(R.string.streaming_hidden_toast, service.brand), ToastKind.Success)
            }
        }
    }
}
