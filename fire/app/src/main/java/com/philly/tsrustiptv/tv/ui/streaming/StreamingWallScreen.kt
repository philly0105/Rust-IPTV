// Stub by FND, filled by WALL: a plain but usable wall, so the service screens can be reached before WALL lands.
package com.philly.tsrustiptv.tv.ui.streaming

import android.util.Log
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.tv.material3.Text
import com.philly.tsrustiptv.core.Wall
import com.philly.tsrustiptv.core.WallTile
import com.philly.tsrustiptv.tv.App
import com.philly.tsrustiptv.tv.R
import com.philly.tsrustiptv.tv.ui.Hint
import com.philly.tsrustiptv.tv.ui.LocalNav
import com.philly.tsrustiptv.tv.ui.LocalScreenActive
import com.philly.tsrustiptv.tv.ui.Route
import com.philly.tsrustiptv.tv.ui.ScreenHints
import com.philly.tsrustiptv.tv.ui.Tsr
import com.philly.tsrustiptv.tv.ui.TsrLook
import com.philly.tsrustiptv.tv.ui.TsrScope
import com.philly.tsrustiptv.tv.ui.streaming.look.Looks
import com.philly.tsrustiptv.tv.ui.widgets.EmptyState
import com.philly.tsrustiptv.tv.ui.widgets.Spinner
import com.philly.tsrustiptv.tv.ui.widgets.TsrShape
import com.philly.tsrustiptv.tv.ui.widgets.defaultFocus
import com.philly.tsrustiptv.tv.ui.widgets.focusLift
import com.philly.tsrustiptv.tv.ui.widgets.focusRing
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

@Composable
fun StreamingWallScreen() {
    val app = App.get()
    val nav = LocalNav.current
    val active = LocalScreenActive.current
    val status by app.streaming.status.collectAsState()
    val unlocked by app.parental.unlocked.collectAsState()
    val change by app.store.changes.collectAsState()
    var wall by remember { mutableStateOf<Wall?>(null) }

    LaunchedEffect(active, status.generation, unlocked, change.stamp) {
        if (!active) return@LaunchedEffect
        wall = try {
            withContext(Dispatchers.IO) { app.streaming.wall() }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            Log.w("StreamingWall", "wall failed: ${e.javaClass.simpleName}")
            Wall(emptyList(), pending = false)
        }
    }

    ScreenHints(
        Hint(stringResource(R.string.hint_ok), stringResource(R.string.hint_open)),
        Hint(stringResource(R.string.hint_options), stringResource(R.string.hint_options_label)),
    )

    val colors = Tsr.colors
    val body = Modifier.fillMaxSize().padding(start = Tsr.layout.contentX, top = Tsr.layout.contentTop)
    val current = wall
    when {
        current == null || (current.tiles.isEmpty() && current.pending) ->
            Box(body, contentAlignment = Alignment.Center) { Spinner(text = stringResource(R.string.streaming_wall_loading)) }
        current.tiles.isEmpty() ->
            Box(body, contentAlignment = Alignment.Center) {
                EmptyState(stringResource(R.string.streaming_wall_empty_title), message = stringResource(R.string.streaming_wall_empty_text))
            }
        else -> {
            val focusId = StreamingMemory.lastService?.id?.takeIf { id -> current.tiles.any { it.service.id == id } }
                ?: current.tiles.first().service.id
            // A ring in the app accent can vanish on a brand colour, so tiles ring in the text colour over a page-colour band.
            TsrScope(colors.copy(accent = colors.fg), TsrLook(ringBand = colors.bg)) {
                Column(body.padding(top = 12.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                    current.tiles.chunked(4).forEach { line ->
                        Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                            line.forEach { tile ->
                                StubTile(tile, isDefault = tile.service.id == focusId) {
                                    StreamingMemory.lastService = tile.service
                                    nav.push(Route.Service(tile.service.id))
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun StubTile(tile: WallTile, isDefault: Boolean, onClick: () -> Unit) {
    val context = LocalContext.current
    val look = Looks.get(tile.service.id)
    var focused by remember { mutableStateOf(false) }
    val brand = look?.let { Color(it.palette.brand) } ?: Tsr.colors.surface2
    val ink = look?.let { Color(it.palette.brandInk) } ?: Tsr.colors.fg
    Box(
        Modifier
            .size(196.dp, 110.dp)
            .focusLift(focused)
            .defaultFocus(isDefault)
            .focusRing(onClick = onClick, onFocus = { focused = it })
            .background(brand, TsrShape),
    ) {
        if (look != null) {
            // 26 dp tall, or less for a long mark (Paramount+), so it keeps 14 dp clear of each edge.
            val fit = 168.dp * (look.wordmark.viewBoxH / look.wordmark.viewBoxW)
            Wordmark(look.wordmark, height = minOf(26.dp, fit), ink = ink, mark = ink, modifier = Modifier.align(Alignment.Center))
        } else {
            Text(tile.service.brand, style = Tsr.type.title, color = ink, modifier = Modifier.align(Alignment.Center))
        }
        Text(
            if (tile.pending) stringResource(R.string.streaming_tile_loading) else StreamingText.titleCount(context, tile.movies + tile.series),
            style = Tsr.type.caption,
            color = ink,
            modifier = Modifier.align(Alignment.BottomStart).padding(10.dp),
        )
    }
}
