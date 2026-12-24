// Add from phone (sources area; a port of the Roku PhoneAddScreen): runs PhoneServer while the
// screen is open and active, shows its address as text and as a QR code, and turns each
// submission into a saved, synced source, with the progress on the TV and on the phone's page.
//
// States: starting (no address yet), waiting (ready for the phone), syncing (a source from the
// phone is loading), done, failed (the sync failed; the source was taken out again), and fatal
// (the server couldn't run: no network, port busy, too many wrong codes). Submissions that arrive
// while one is loading wait their turn.
//
// Closes with `SourceSaved(sourceId)` for the last source it added, else with nothing.
package com.philly.tsrustiptv.tv.ui.sources

import android.content.Context
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.focusable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.tv.material3.Text
import com.google.zxing.common.BitMatrix
import com.philly.tsrustiptv.core.ErrorCode
import com.philly.tsrustiptv.core.PhoneStatus
import com.philly.tsrustiptv.core.PhoneSubmission
import com.philly.tsrustiptv.core.SaveResult
import com.philly.tsrustiptv.core.Source
import com.philly.tsrustiptv.core.Sources
import com.philly.tsrustiptv.core.newSource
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
import com.philly.tsrustiptv.tv.ui.isBackKey
import com.philly.tsrustiptv.tv.ui.isDownKey
import com.philly.tsrustiptv.tv.ui.isRepeat
import com.philly.tsrustiptv.tv.ui.isUpKey
import com.philly.tsrustiptv.tv.ui.onKeys
import com.philly.tsrustiptv.tv.ui.widgets.ActionButton
import com.philly.tsrustiptv.tv.ui.widgets.Spinner
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * The screen's state and what it does with the server's events. A sync runs on the app's scope,
 * so it finishes (and says how it went) after the screen is left.
 */
private class PhoneAddModel(private val app: App, private val nav: Navigator, private val context: Context) {
    var state by mutableStateOf("starting")
        private set
    var address by mutableStateOf("")
        private set
    var qr by mutableStateOf<BitMatrix?>(null)
        private set

    /** The source being loaded, or the one just loaded or refused. */
    var current by mutableStateOf<Source?>(null)
        private set
    var resultText by mutableStateOf("")
        private set
    var queued by mutableIntStateOf(0)
        private set

    /** Set when the screen went away while a source was loading. */
    var leaving = false

    private var server: PhoneServer? = null
    private val queue = ArrayDeque<PhoneSubmission>()
    private var currentSid = 0
    private var savedId = ""

    // ---- server ----

    fun startServer() {
        if (server != null) return
        address = ""
        qr = null
        if (state == "fatal") state = "starting"
        lateinit var started: PhoneServer
        started = PhoneServer(
            text = { key -> sourcesText(context, key) },
            onListening = { url, code ->
                if (server === started) {
                    address = url
                    qr = code
                    if (state == "starting") state = "waiting"
                }
            },
            onSubmitted = { if (server === started) onSubmitted(it) },
            onError = { code -> if (server === started) onServerError(code) },
        )
        server = started
        started.start()
    }

    fun stopServer() {
        server?.stop()
        server = null
        address = ""
        qr = null
        // Back to "starting" until the server runs again; a loading source keeps its own state.
        if (state == "waiting") state = "starting"
    }

    private fun onServerError(code: String) {
        server = null
        address = ""
        qr = null
        resultText = context.getString(
            when (code) {
                "noNetwork" -> R.string.sources_phone_no_network
                "locked" -> R.string.sources_phone_locked
                else -> R.string.sources_phone_port_busy
            },
        )
        // A source that is loading finishes first; "Add another" then starts the server again.
        if (state != "syncing") state = "fatal"
    }

    /** Tells the phone's "Sent" page what happened to its submission. */
    private fun report(sid: Int, state: String, text: String) {
        server?.report(PhoneStatus(sid, state, text))
    }

    // ---- submissions ----

    private fun onSubmitted(submission: PhoneSubmission) {
        queue.addLast(submission)
        if (state == "syncing") {
            queued = queue.size
            report(submission.sid, "received", context.getString(R.string.sources_phone_queued, queue.size))
        } else {
            next()
        }
    }

    /** Saves the next submission and syncs it. What was typed is never logged. */
    private fun next() {
        val item = queue.removeFirstOrNull() ?: return
        queued = queue.size
        val source = Sources.applyValues(newSource(item.type), item.values)
        val sid = item.sid
        current = source
        currentSid = sid
        state = "syncing"
        report(sid, "syncing", context.getString(R.string.sources_phone_loading, source.name))
        app.scope.launch {
            val watcher = launch {
                app.catalog.syncProgress.collect { p ->
                    if (Sources.isSyncing(p, source.id)) report(sid, "syncing", progressText(context, p))
                }
            }
            val out = Sources.saveAndSync(app.store, app.catalog, source) { leaving }
            watcher.cancel()
            when (out) {
                SaveResult.Full -> fail(sid, fullText(context))
                is SaveResult.Ok -> {
                    savedId = source.id
                    val counts = countsText(context, out.counts)
                    val ready = context.getString(R.string.sources_phone_done, source.name)
                    if (leaving) nav.toast(ready, ToastKind.Success)
                    report(sid, "done", "$ready: $counts")
                    resultText = counts
                    state = "done"
                }
                is SaveResult.Failed -> {
                    val text = fixText(context, source, out.code)
                    if (out.kept) {
                        // Gone from this screen: the source stays (Sources shows the failed update).
                        savedId = source.id
                        // Stopped by Clear cache or Reset: the source is refreshed again or gone.
                        if (out.code != ErrorCode.CANCELLED && app.store.source(source.id) != null) {
                            nav.toast(context.getString(R.string.sources_phone_failed, source.name) + ". " + text, ToastKind.Error)
                        }
                    }
                    fail(sid, text)
                }
            }
            if (queue.isNotEmpty() && !leaving) next()
        }
    }

    private fun fail(sid: Int, text: String) {
        resultText = text
        report(sid, "error", text)
        state = "failed"
    }

    // ---- buttons ----

    fun another(running: Boolean) {
        current = null
        if (server == null) {
            state = "starting"
            if (running) startServer()
        } else {
            state = if (address.isEmpty()) "starting" else "waiting"
        }
    }

    fun leave() {
        val loading = current
        if (state == "syncing" && loading != null) {
            leaving = true
            nav.toast(context.getString(R.string.sources_editor_keep_running, loading.name))
            nav.close(SourceSaved(loading.id))
        } else {
            nav.close(if (savedId.isNotEmpty()) SourceSaved(savedId) else null)
        }
    }
}

@Composable
fun PhoneAddScreen() {
    val app = App.get()
    val nav = LocalNav.current
    val context = LocalContext.current.applicationContext
    val colors = Tsr.colors
    val model = remember { PhoneAddModel(app, nav, context) }

    // The server runs only while this screen is on top and the app is in front.
    val lifecycle by LocalLifecycleOwner.current.lifecycle.currentStateFlow.collectAsState()
    val running = LocalScreenActive.current && lifecycle.isAtLeast(Lifecycle.State.STARTED)
    DisposableEffect(running) {
        if (running) model.startServer()
        onDispose { model.stopServer() }
    }
    DisposableEffect(Unit) {
        onDispose { if (model.state == "syncing") model.leaving = true }
    }

    val state = model.state

    // Nobody touches the remote while the phone is used: the screensaver would cover the code
    // and stop the app, and with it the server. A result on screen may let the TV sleep.
    val view = LocalView.current
    val awake = running && (state == "starting" || state == "waiting" || state == "syncing")
    DisposableEffect(awake) {
        view.keepScreenOn = awake
        onDispose { view.keepScreenOn = false }
    }
    val showDone = state == "done"
    val showAnother = state == "done" || state == "failed"
    val showRemote = state == "starting" || state == "waiting" || state == "failed" || state == "fatal"
    val doneFocus = remember { FocusRequester() }
    val remoteFocus = remember { FocusRequester() }
    val holder = remember { FocusRequester() }

    // The first button of the new state gets focus; with none (a source is loading) the panel
    // holds it, so Back still gets here.
    LaunchedEffect(state) {
        delay(50)
        try {
            (if (showDone) doneFocus else if (showRemote) remoteFocus else holder).requestFocus()
        } catch (e: IllegalStateException) {
            // Covered or gone: the shell puts focus back when the screen returns.
        }
    }

    val back = stringResource(R.string.hint_back)
    if (state == "syncing") {
        ScreenHints(Hint(back, stringResource(R.string.sources_hint_leave)))
    } else {
        ScreenHints(Hint(stringResource(R.string.hint_ok), stringResource(R.string.sources_hint_choose)), Hint(back, stringResource(R.string.common_close)))
    }

    Row(
        Modifier
            .fillMaxSize()
            .onKeys { key ->
                when {
                    key.isBackKey -> {
                        if (!key.isRepeat) model.leave()
                        true
                    }
                    // Nothing above or below the buttons.
                    key.isUpKey || key.isDownKey -> true
                    else -> false
                }
            }
            .padding(start = Tsr.layout.safeX, top = Tsr.layout.safeY, end = Tsr.layout.safeX),
    ) {
        Column(Modifier.width(540.dp)) {
            Text(stringResource(R.string.sources_phone_title), style = Tsr.type.headline, color = colors.fg)
            Spacer(Modifier.height(16.dp))
            val steps = listOf(R.string.sources_phone_step1, R.string.sources_phone_step2, R.string.sources_phone_step3)
            steps.forEachIndexed { i, step ->
                Row(Modifier.height(30.dp), verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.size(22.dp).clip(CircleShape).background(colors.lift), contentAlignment = Alignment.Center) {
                        Text((i + 1).toString(), style = Tsr.type.caption, fontWeight = FontWeight.SemiBold, color = colors.fg)
                    }
                    Spacer(Modifier.width(10.dp))
                    Text(stringResource(step), style = Tsr.type.body, color = colors.fgMuted, maxLines = 1)
                }
            }
            Spacer(Modifier.height(6.dp))
            Text(model.address, Modifier.height(30.dp), style = Tsr.type.headline, color = colors.accentText, maxLines = 1)
            Spacer(Modifier.height(12.dp))

            val name = model.current?.name ?: ""
            val progress by app.catalog.syncProgress.collectAsState()
            val mine = progress?.takeIf { Sources.isSyncing(it, model.current?.id ?: "") }
            val busy = state == "starting" || state == "waiting" || state == "syncing"
            StatusPanel(
                busy = busy,
                icon = if (state == "done") R.drawable.ic_check else R.drawable.ic_alert,
                iconColor = if (state == "done") colors.success else colors.danger,
                title = when (state) {
                    "starting" -> stringResource(R.string.sources_phone_starting)
                    "waiting" -> stringResource(R.string.sources_phone_waiting)
                    "syncing" -> stringResource(R.string.sources_phone_loading, name)
                    "done" -> stringResource(R.string.sources_phone_done, name)
                    "failed" -> stringResource(R.string.sources_phone_failed, name)
                    else -> stringResource(R.string.sources_phone_title)
                },
                text = when (state) {
                    "starting" -> ""
                    "waiting" -> stringResource(R.string.sources_phone_step3)
                    "syncing" -> progressText(context, mine)
                    else -> model.resultText
                },
                progress = if (state == "syncing") Sources.progressFraction(mine).toFloat() else -1f,
                note = if (model.queued > 0) stringResource(R.string.sources_phone_queued, model.queued) else "",
                modifier = Modifier.size(540.dp, 190.dp).then(if (showDone || showRemote) Modifier else Modifier.focusRequester(holder).focusable()),
            ) {
                if (showDone) {
                    ActionButton(stringResource(R.string.sources_editor_done), model::leave, Modifier.focusRequester(doneFocus), icon = R.drawable.ic_check, primary = true)
                }
                if (showAnother) {
                    ActionButton(stringResource(R.string.sources_phone_another), { model.another(running) }, icon = R.drawable.ic_sources_phone)
                }
                if (showRemote) {
                    // The keyboard instead: the editor takes this screen's place, so Back from it
                    // returns to where Add from phone was opened.
                    ActionButton(
                        stringResource(R.string.sources_phone_use_remote), { nav.replace(Route.SourceEditor()) },
                        Modifier.focusRequester(remoteFocus), icon = R.drawable.ic_sources_keyboard, primary = true,
                    )
                }
            }
            Spacer(Modifier.height(10.dp))
            Text(stringResource(R.string.sources_phone_privacy), style = Tsr.type.caption, color = colors.fgSubtle, maxLines = 2)
        }
        Spacer(Modifier.weight(1f))

        // The code: dark modules on a white plate; a spinner until the address is known.
        if (state != "fatal" && (model.address.isNotEmpty() || state == "starting")) {
            Box(
                Modifier.padding(top = 44.dp).size(280.dp).clip(RoundedCornerShape(14.dp)).background(Color.White),
                contentAlignment = Alignment.Center,
            ) {
                val code = model.qr
                if (code == null) Spinner(size = 32.dp) else QrCode(code, Modifier.fillMaxSize())
            }
        }
    }
}

/** Draws the code as one rectangle per run of dark modules, in whole pixels so it stays sharp. */
@Composable
private fun QrCode(code: BitMatrix, modifier: Modifier = Modifier) {
    Canvas(modifier) {
        val px = (size.minDimension / code.width).toInt().coerceAtLeast(1).toFloat()
        val left = ((size.width - px * code.width) / 2).toInt().toFloat()
        val top = ((size.height - px * code.height) / 2).toInt().toFloat()
        for (y in 0 until code.height) {
            var x = 0
            while (x < code.width) {
                if (!code[x, y]) {
                    x++
                    continue
                }
                val start = x
                while (x < code.width && code[x, y]) x++
                drawRect(Color.Black, Offset(left + start * px, top + y * px), Size((x - start) * px, px))
            }
        }
    }
}
