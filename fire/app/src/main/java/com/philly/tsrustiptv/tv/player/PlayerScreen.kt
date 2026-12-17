// The full-screen player for live TV, movies, episodes and catch-up (docs/design.md, Playback; a
// port of the Roku PlayerView). The shell calls PlayerScreen(request); PlayerSession does the
// work and calls `nav.closePlayer(result)` once playback has stopped. This file wires the session
// to the composition (keys, focus, the app going to the background) and stacks the layers; the
// layers themselves are in PlayerOverlays.kt.
//
// Live keys: Up/Down and Channel Up/Down zap (wrapping in the list), Select banner, Left channel
// list, Right mini guide (Select on a past programme with catch-up plays it), Play pause, Menu
// options. Movies, episodes and catch-up: Select or Play pauses, Left/Right seek 10 s and
// Rewind/Fast forward 30 s (presses add up, a held key speeds up, then one seek), Down shows the
// bar's buttons, Menu options, Back hides the bar or leaves and saves the position. The options
// panel (PlayerOverlays, playerMenu) opens as a dialog over the player: Back from one of its
// choice lists goes back to the options, Menu closes it.
package com.philly.tsrustiptv.tv.player

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.media3.ui.SubtitleView
import com.philly.tsrustiptv.tv.App
import com.philly.tsrustiptv.tv.ui.LocalNav
import com.philly.tsrustiptv.tv.ui.LocalScreenActive
import com.philly.tsrustiptv.tv.ui.PlayRequest
import com.philly.tsrustiptv.tv.ui.onKeys
import com.philly.tsrustiptv.tv.ui.widgets.defaultFocus
import com.philly.tsrustiptv.tv.ui.widgets.focusRing

@Composable
fun PlayerScreen(request: PlayRequest) {
    val app = App.get()
    val nav = LocalNav.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val session = remember { PlayerSession(app, nav, context, scope) }
    val active = LocalScreenActive.current
    val root = remember { FocusRequester() }
    SideEffect { session.screenActive = active }

    DisposableEffect(Unit) {
        session.attach()
        onDispose { session.dispose() }
    }
    LaunchedEffect(request) {
        // A debug check may swap the request for local test media (PlayerDebug).
        val test = PlayerDebug.load(context)
        if (test != null) {
            session.backend = PlayerDebug.Backend(test, app.http)
            session.open(PlayerDebug.request(test))
        } else {
            session.open(request)
        }
    }

    // Nothing plays in the background: the stream and the relay session are given back when the
    // app leaves the screen, and playback resumes where it was when it returns.
    LifecycleEventEffect(Lifecycle.Event.ON_STOP) { session.onStop() }
    LifecycleEventEffect(Lifecycle.Event.ON_START) { session.onStart() }

    // The TV doesn't dim or start its screensaver while a picture plays.
    val view = LocalView.current
    val awake = session.keepAwake
    DisposableEffect(awake) {
        view.keepScreenOn = awake
        onDispose { view.keepScreenOn = false }
    }

    // Focus sits on the picture unless a list, the bar's buttons or the Up next card has it. When
    // one of those goes, it comes back here.
    val onPicture = session.onPicture
    LaunchedEffect(onPicture, active) {
        if (onPicture && active) {
            withFrameNanos { }
            try {
                root.requestFocus()
            } catch (e: IllegalStateException) {
                // Not placed yet: the shell gives the player focus.
            }
        }
    }

    Box(Modifier.fillMaxSize().background(Color.Black).onKeys { session.onKey(it) }) {
        VideoSurface(app.player, Modifier.fillMaxSize(), session.scale)
        // The surface keeps the last frame of a stream that stopped: cover it until the next one draws.
        if (!session.pictureOn) Box(Modifier.fillMaxSize().background(Color.Black))
        AndroidView(factory = { SubtitleView(it) }, modifier = Modifier.fillMaxSize(), update = { it.setCues(session.cues) })
        // The picture itself holds focus: Select and Menu (or a long press of Select) act on it.
        Box(
            Modifier
                .fillMaxSize()
                // Out of the D-pad's way while a list or a row of buttons has focus.
                .focusProperties { canFocus = session.onPicture }
                .focusRequester(root)
                .defaultFocus()
                .focusRing(onClick = { session.onSelect() }, onMenu = { session.openMenu() }, ring = false),
        )
        LoadArt(session)
        VodTitle(session, Modifier.align(Alignment.TopStart))
        LiveBanner(session, Modifier.align(Alignment.BottomStart))
        VodBar(session, Modifier.align(Alignment.BottomStart))
        LoadingSpinner(session, Modifier.align(Alignment.Center))
        // In the upper half, clear of the live banner that shows with it.
        ErrorPanel(session, Modifier.align(Alignment.TopCenter).padding(top = 36.dp))
        if (session.panel == PlayerPanel.CHANNELS) ChannelOverlay(session, Modifier.align(Alignment.TopStart))
        if (session.panel == PlayerPanel.GUIDE) MiniGuide(session, Modifier.align(Alignment.TopEnd))
        InfoPanel(session, Modifier.align(Alignment.TopEnd))
        UpNextCard(session, Modifier.align(Alignment.BottomEnd))
        if (session.fade > 0f) Box(Modifier.fillMaxSize().background(Color.Black.copy(alpha = session.fade)))
    }
}
