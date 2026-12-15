package com.philly.tsrustiptv.tv

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import com.philly.tsrustiptv.tv.ui.Navigator
import com.philly.tsrustiptv.tv.ui.Shell
import com.philly.tsrustiptv.tv.ui.TsrTheme

/**
 * The one activity (launch mode singleTask, so every launcher route reuses it): the shell, once
 * the App graph is built. Only the instance that started last touches the player, so a finishing
 * one whose callbacks arrive late leaves a newer one alone.
 */
class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val app = App.get()
        setContent {
            // The window background (the app's navy) shows for the instant the graph takes.
            val ready by produceState(app.ready.isCompleted) {
                app.ready.await()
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
                    }
                }
                TsrTheme { Shell(nav) }
            }
        }
    }

    override fun onStart() {
        super.onStart()
        val app = App.get()
        app.foreground = this
        app.inFront = true
    }

    override fun onStop() {
        super.onStop()
        val app = App.get()
        if (app.foreground !== this) return
        app.inFront = false
        if (!app.ready.isCompleted) return
        // Nothing plays in the background: the provider connection is given back.
        app.player.stop()
    }

    override fun onDestroy() {
        super.onDestroy()
        val app = App.get()
        if (!isFinishing || app.foreground !== this) return
        app.foreground = null
        app.player.release()
        if (app.ready.isCompleted) app.parental.lock()
    }
}
