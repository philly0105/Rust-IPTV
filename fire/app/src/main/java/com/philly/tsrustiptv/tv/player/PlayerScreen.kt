// The full-screen player (player area). Placeholder: it asks the catalog for the address, plays it
// through the shared PlayerEngine, shows the title, a spinner while it buffers and an error line,
// and closes on Back. The player area replaces this body; the shell calls PlayerScreen(request)
// and expects `nav.closePlayer(result)` once playback has been stopped.
package com.philly.tsrustiptv.tv.player

import androidx.compose.foundation.background
import androidx.compose.foundation.focusable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.tv.material3.Text
import com.philly.tsrustiptv.core.Outcome
import com.philly.tsrustiptv.tv.App
import com.philly.tsrustiptv.tv.R
import com.philly.tsrustiptv.tv.ui.LocalNav
import com.philly.tsrustiptv.tv.ui.PlayRequest
import com.philly.tsrustiptv.tv.ui.PlayerResult
import com.philly.tsrustiptv.tv.ui.Tsr
import com.philly.tsrustiptv.tv.ui.errorText
import com.philly.tsrustiptv.tv.ui.isBackKey
import com.philly.tsrustiptv.tv.ui.isRepeat
import com.philly.tsrustiptv.tv.ui.onKeys
import com.philly.tsrustiptv.tv.ui.widgets.Spinner
import com.philly.tsrustiptv.tv.ui.widgets.defaultFocus

@Composable
fun PlayerScreen(request: PlayRequest) {
    val app = App.get()
    val nav = LocalNav.current
    val context = LocalContext.current
    val engine = app.player
    var buffering by remember { mutableStateOf(true) }
    var error by remember { mutableStateOf("") }

    LaunchedEffect(request) {
        buffering = true
        error = ""
        when (val out = app.catalog.streamUrl(request.sourceId, request.kind, request.item, request.start, request.duration)) {
            is Outcome.Ok -> engine.play(out.data, request.startPosition * 1000L)
            is Outcome.Err -> {
                buffering = false
                error = errorText(context, out)
            }
        }
    }

    DisposableEffect(Unit) {
        val listener = object : Player.Listener {
            override fun onPlaybackStateChanged(state: Int) {
                buffering = state == Player.STATE_BUFFERING
            }

            override fun onPlayerError(e: PlaybackException) {
                buffering = false
                error = context.getString(R.string.placeholder_player_error)
            }
        }
        engine.player.addListener(listener)
        onDispose {
            engine.player.removeListener(listener)
            engine.stop()
        }
    }

    Box(
        Modifier
            .fillMaxSize()
            .background(Color.Black)
            .onKeys { key ->
                if (key.isBackKey) {
                    if (!key.isRepeat) {
                        engine.stop()
                        nav.closePlayer(PlayerResult(request.item, request.index))
                    }
                    true
                } else {
                    false
                }
            }
            .defaultFocus()
            .focusable(),
    ) {
        VideoSurface(engine, Modifier.fillMaxSize())
        Column(Modifier.align(Alignment.TopStart).padding(start = Tsr.layout.safeX, top = Tsr.layout.safeY)) {
            Text(request.title, style = Tsr.type.headline, color = Tsr.colors.fg)
            if (request.subtitle.isNotEmpty()) Text(request.subtitle, style = Tsr.type.body, color = Tsr.colors.fgMuted)
            Text(stringResource(R.string.placeholder_player_back), style = Tsr.type.caption, color = Tsr.colors.fgSubtle)
        }
        if (buffering) Spinner(Modifier.align(Alignment.Center))
        if (error.isNotEmpty()) Text(error, Modifier.align(Alignment.Center), style = Tsr.type.title, color = Tsr.colors.danger)
    }
}
