// Stub by FND, filled by TITLE: the final signatures with bodies that do nothing, so a stray Select or Play on a service screen is harmless until TITLE lands.
package com.philly.tsrustiptv.tv.ui.streaming

import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.platform.LocalContext
import com.philly.tsrustiptv.core.SavedTitle
import com.philly.tsrustiptv.core.ServiceId
import com.philly.tsrustiptv.core.StreamingTitle
import com.philly.tsrustiptv.tv.App
import com.philly.tsrustiptv.tv.ui.LocalNav
import com.philly.tsrustiptv.tv.ui.Navigator

/** Opening, playing and the menu of a title on a service screen (contract C section 5). */
@Suppress("unused", "UNUSED_PARAMETER")
class StreamingActions(
    private val app: App,
    private val nav: Navigator,
    private val context: Context,
    private val service: ServiceId,
    /** Called when a title no longer resolves, so the screen reloads. */
    private val onGone: () -> Unit,
) {
    /** PIN first when locked, then resolve and push the title page in the service's look. */
    fun open(title: StreamingTitle) = Unit

    /** A movie plays from its resume point; a series opens. */
    fun play(title: StreamingTitle) = Unit

    /** Continue watching: PIN first when locked, then play from the saved position. */
    fun resume(saved: SavedTitle) = Unit

    /** Details, Play, My List, watched, and "See all in <row>" when `onSeeAll` is set. */
    fun menu(title: StreamingTitle, rowTitle: String?, onSeeAll: (() -> Unit)?) = Unit

    /** PIN first when locked, then My List add or remove and a toast. */
    fun toggleMyList(title: StreamingTitle) = Unit
}

@Composable
fun rememberStreamingActions(service: ServiceId, onGone: () -> Unit): StreamingActions {
    val nav = LocalNav.current
    val context = LocalContext.current
    val gone = rememberUpdatedState(onGone)
    return remember(service, nav) { StreamingActions(App.get(), nav, context, service) { gone.value() } }
}
