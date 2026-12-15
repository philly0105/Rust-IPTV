// Welcome: the first screen when there are no sources (sources area). Placeholder: it can add the
// demo source, sync it and go Home, which proves store, catalog and navigation together. The area
// replaces this body and keeps the function's name.
package com.philly.tsrustiptv.tv.ui.sources

import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import com.philly.tsrustiptv.core.Outcome
import com.philly.tsrustiptv.core.demoSource
import com.philly.tsrustiptv.tv.App
import com.philly.tsrustiptv.tv.R
import com.philly.tsrustiptv.tv.ui.LocalNav
import com.philly.tsrustiptv.tv.ui.PlaceholderScreen
import com.philly.tsrustiptv.tv.ui.ToastKind
import com.philly.tsrustiptv.tv.ui.errorText
import com.philly.tsrustiptv.tv.ui.syncStageText
import com.philly.tsrustiptv.tv.ui.widgets.ActionButton
import com.philly.tsrustiptv.tv.ui.widgets.Spinner
import com.philly.tsrustiptv.tv.ui.widgets.defaultFocus
import kotlinx.coroutines.launch

@Composable
fun WelcomeScreen() {
    val app = App.get()
    val nav = LocalNav.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var syncing by remember { mutableStateOf(false) }
    val progress by app.catalog.syncProgress.collectAsState()

    PlaceholderScreen(stringResource(R.string.screen_welcome), focusFirst = false) {
        ActionButton(
            stringResource(R.string.welcome_try_demo),
            onClick = {
                if (!syncing) {
                    syncing = true
                    scope.launch {
                        val demo = demoSource().copy(name = context.getString(R.string.demo_name))
                        app.store.saveSource(demo)
                        when (val out = app.catalog.sync(demo.id, force = true)) {
                            is Outcome.Ok -> {
                                nav.toast(context.getString(R.string.sync_done, demo.name), ToastKind.Success)
                                nav.go("home")
                            }
                            is Outcome.Err -> {
                                syncing = false
                                nav.toast(context.getString(R.string.sync_failed, demo.name) + " " + errorText(context, out), ToastKind.Error)
                            }
                        }
                    }
                }
            },
            modifier = androidx.compose.ui.Modifier.defaultFocus(),
        )
        if (syncing) Spinner(text = syncStageText(context, progress?.stage ?: "connect"))
    }
}
