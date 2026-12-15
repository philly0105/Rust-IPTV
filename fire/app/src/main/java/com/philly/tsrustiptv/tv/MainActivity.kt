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

/** The one activity: the shell, once the App graph is built. */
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
                val nav = remember { Navigator().also { it.onExit = ::finish } }
                TsrTheme { Shell(nav) }
            }
        }
    }

    override fun onStop() {
        super.onStop()
        val app = App.get()
        if (!app.ready.isCompleted) return
        // Nothing plays in the background: the provider connection is given back.
        app.player.stop()
    }

    override fun onDestroy() {
        super.onDestroy()
        if (isFinishing) App.get().player.release()
    }
}
