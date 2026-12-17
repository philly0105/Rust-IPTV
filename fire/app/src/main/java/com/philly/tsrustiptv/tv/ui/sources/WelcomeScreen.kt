// Welcome (sources area; a port of the Roku WelcomeScreen): the first screen while there are no
// sources and the app's first impression. Three ways to add a source side by side: Add from your
// phone (recommended), Use the remote and Try the demo. A source saved by the phone or the editor
// takes the person Home; the demo is added, loaded with its progress shown on its card, and then
// goes Home too.
package com.philly.tsrustiptv.tv.ui.sources

import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.tv.material3.Text
import com.philly.tsrustiptv.core.ErrorCode
import com.philly.tsrustiptv.core.Outcome
import com.philly.tsrustiptv.core.demoSource
import com.philly.tsrustiptv.tv.App
import com.philly.tsrustiptv.tv.R
import com.philly.tsrustiptv.tv.ui.Hint
import com.philly.tsrustiptv.tv.ui.LocalNav
import com.philly.tsrustiptv.tv.ui.OnResult
import com.philly.tsrustiptv.tv.ui.Route
import com.philly.tsrustiptv.tv.ui.ScreenHints
import com.philly.tsrustiptv.tv.ui.ToastKind
import com.philly.tsrustiptv.tv.ui.Tsr
import com.philly.tsrustiptv.tv.ui.errorText
import com.philly.tsrustiptv.tv.ui.widgets.defaultFocus
import kotlinx.coroutines.launch

@Composable
fun WelcomeScreen() {
    val app = App.get()
    val nav = LocalNav.current
    val context = LocalContext.current.applicationContext
    val colors = Tsr.colors
    var loadingDemo by remember { mutableStateOf(false) }
    val progress by app.catalog.syncProgress.collectAsState()

    ScreenHints(
        Hint(stringResource(R.string.hint_ok), stringResource(R.string.sources_hint_choose)),
        Hint(stringResource(R.string.hint_back), stringResource(R.string.common_exit)),
    )

    // Back from the phone screen or the editor with a source saved: on to Home.
    OnResult { result ->
        if (result.value is SourceSaved || app.store.sources().isNotEmpty()) nav.go("home")
    }

    /** Adds the demo source and loads it, so the app can be tried before adding a provider. */
    fun tryDemo() {
        if (loadingDemo) return
        loadingDemo = true
        app.scope.launch {
            val demo = demoSource().copy(name = context.getString(R.string.demo_name))
            app.store.saveSource(demo)
            when (val out = app.catalog.sync(demo.id, force = true)) {
                is Outcome.Ok -> {
                    nav.toast(context.getString(R.string.sync_done, demo.name), ToastKind.Success)
                    // Still here: Home is the place to start. From a screen opened meanwhile, the
                    // way back through Welcome goes Home.
                    if (nav.top?.route == Route.Welcome) nav.go("home")
                }
                is Outcome.Err -> {
                    app.store.deleteSource(demo.id)
                    app.catalog.forget(demo.id)
                    loadingDemo = false
                    // Stopped by Reset or Clear cache: not a failure to report.
                    if (out.code != ErrorCode.CANCELLED) nav.toast(context.getString(R.string.sync_failed, demo.name) + " " + errorText(context, out), ToastKind.Error)
                }
            }
        }
    }

    val loadingText = stringResource(R.string.sources_welcome_demo_loading)
    Box(
        Modifier
            .fillMaxSize()
            // A soft glow of the accent behind the title, in every theme's own colours.
            .drawBehind {
                val glow = colors.accent.copy(alpha = if (colors.isLight) 0.18f else 0.12f)
                drawRect(Brush.radialGradient(listOf(glow, Color.Transparent), center = Offset(size.width / 2, size.height * 0.22f), radius = size.width * 0.45f))
            }
            .padding(horizontal = Tsr.layout.safeX, vertical = Tsr.layout.safeY),
    ) {
        Column(Modifier.fillMaxSize(), horizontalAlignment = Alignment.CenterHorizontally) {
            Spacer(Modifier.height(22.dp))
            Image(painterResource(R.drawable.ic_launcher), contentDescription = null, modifier = Modifier.size(72.dp))
            Spacer(Modifier.height(16.dp))
            Text(stringResource(R.string.sources_welcome_title), style = Tsr.type.display, color = colors.fg, textAlign = TextAlign.Center)
            Spacer(Modifier.height(8.dp))
            Text(
                stringResource(R.string.sources_welcome_body), Modifier.widthIn(max = 600.dp), style = Tsr.type.title, fontWeight = FontWeight.Normal,
                color = colors.fgMuted, textAlign = TextAlign.Center,
            )
            Spacer(Modifier.height(30.dp))
            // The three ways in, side by side: the phone (recommended), the remote, the demo.
            Row(horizontalArrangement = Arrangement.spacedBy(24.dp)) {
                val card = Modifier.size(262.dp, 176.dp)
                ChoiceCard(
                    title = stringResource(R.string.sources_welcome_phone),
                    text = stringResource(R.string.sources_welcome_phone_hint),
                    icon = R.drawable.ic_sources_phone,
                    onClick = { nav.push(Route.PhoneAdd) },
                    modifier = card.defaultFocus(),
                    badge = stringResource(R.string.sources_welcome_recommended),
                )
                ChoiceCard(
                    title = stringResource(R.string.sources_welcome_remote),
                    text = stringResource(R.string.sources_welcome_remote_hint),
                    icon = R.drawable.ic_sources_keyboard,
                    onClick = { nav.push(Route.SourceEditor()) },
                    modifier = card,
                )
                // While the demo loads its progress takes the card's text; the other cards stay usable.
                val demoProgress = progress?.takeIf { it.sourceId == demoSource().id }
                ChoiceCard(
                    title = if (loadingDemo) loadingText else stringResource(R.string.sources_welcome_demo),
                    text = if (loadingDemo) progressText(context, demoProgress) else stringResource(R.string.sources_welcome_demo_hint),
                    icon = R.drawable.ic_play,
                    onClick = ::tryDemo,
                    modifier = card,
                    busy = loadingDemo,
                )
            }
            Spacer(Modifier.weight(1f))
            Text(stringResource(R.string.sources_welcome_later), style = Tsr.type.body, color = colors.fgSubtle, textAlign = TextAlign.Center)
            Spacer(Modifier.height(36.dp))
        }
    }
}
