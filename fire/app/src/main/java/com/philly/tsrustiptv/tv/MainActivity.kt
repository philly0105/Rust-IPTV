package com.philly.tsrustiptv.tv

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import com.philly.tsrustiptv.tv.debug.DebugSources
import com.philly.tsrustiptv.tv.ui.Navigator
import com.philly.tsrustiptv.tv.ui.Shell
import com.philly.tsrustiptv.tv.ui.TsrTheme
import com.philly.tsrustiptv.tv.ui.startRoute
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * The one activity (launch mode singleTask, so every launcher route reuses it): the shell, once
 * the App graph is built. Only the instance that started last touches the player, so a finishing
 * one whose callbacks arrive late leaves a newer one alone.
 */
class MainActivity : ComponentActivity() {
    private var nav: Navigator? = null

    // The parental session was unlocked when the app left: the screens reopen on return.
    private var relocked = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val app = App.get()
        setContent {
            // The window background (the app's navy) shows for the instant the graph takes.
            val ready by produceState(app.ready.isCompleted) {
                app.ready.await()
                // Debug launch extras (the demo source, the Streaming sample) before the shell
                // first composes, so the first screen already sees them. Release does nothing.
                val extras = intent?.extras
                withContext(Dispatchers.IO) { DebugSources.onLaunch(extras, filesDir, app.store) }
                value = true
            }
            if (ready) {
                // Exit ends the parental session unlock, as closing the channel does on Roku.
                val nav = remember {
                    Navigator().also {
                        it.onExit = {
                            app.parental.lock()
                            finish()
                        }
                        // The first screen is part of the shell's first composition, so its load
                        // starts with that frame and not after it.
                        it.go(startRoute(app))
                        this@MainActivity.nav = it
                    }
                }
                TsrTheme { Shell(nav) }
            }
        }
    }

    // singleTask: a launch while the app runs arrives here. A source added now syncs at the next
    // refresh round; a sample switch reaches screens loaded after it.
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        val app = App.get()
        if (app.ready.isCompleted) {
            val extras = intent.extras
            app.scope.launch(Dispatchers.IO) { DebugSources.onLaunch(extras, filesDir, app.store) }
        }
    }

    override fun onStart() {
        super.onStart()
        val app = App.get()
        app.foreground = this
        app.inFront = true
        if (relocked) {
            relocked = false
            nav?.restartRoot()
        }
    }

    override fun onStop() {
        super.onStop()
        val app = App.get()
        if (app.foreground !== this) return
        app.inFront = false
        if (!app.ready.isCompleted) return
        // Nothing plays in the background: the provider connection is given back.
        app.player.stop()
        // Home and standby are how a Fire TV app is left: the parental session ends there too, so
        // whoever opens the app next meets the locks.
        if (!isChangingConfigurations && app.parental.isUnlocked()) {
            app.parental.lock()
            relocked = true
        }
    }

    override fun onDestroy() {
        super.onDestroy()
        val app = App.get()
        if (!isFinishing || app.foreground !== this) return
        app.foreground = null
        // Before the graph is ready there is no player to release and no session to end.
        if (!app.ready.isCompleted) return
        app.player.release()
        app.parental.lock()
    }
}
