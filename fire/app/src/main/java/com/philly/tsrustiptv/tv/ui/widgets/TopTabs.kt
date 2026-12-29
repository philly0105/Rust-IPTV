// The tab bar of top-level screens: the app's mark and name on the left, every place (Home, Live,
// Guide, Movies, Shows, Streaming, Library, Search) in one dark pill in the middle, Settings and the
// clock on the right. It floats over the picture at the top of the page. Up from a screen's top row or Back moves
// focus into it; Left and Right walk the tabs, and resting on one switches to its screen; Select
// or Down goes into the screen (the shell handles Down).
package com.philly.tsrustiptv.tv.ui.widgets

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusDirection
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.tv.material3.Icon
import androidx.tv.material3.Text
import com.philly.tsrustiptv.core.clockText
import com.philly.tsrustiptv.tv.App
import com.philly.tsrustiptv.tv.R
import com.philly.tsrustiptv.tv.ui.RailItem
import com.philly.tsrustiptv.tv.ui.Tsr
import com.philly.tsrustiptv.tv.ui.isLeftKey
import com.philly.tsrustiptv.tv.ui.isRightKey
import com.philly.tsrustiptv.tv.ui.onPreviewKeys
import kotlinx.coroutines.delay

/**
 * How long focus rests on a tab before its screen opens, in milliseconds, by the Left and Right
 * presses so far. A lone press opens its tab at once. A press shortly after another is a walk along
 * the bar, whose presses come some 300 ms apart (every 50 ms from a held key): it rests longer, so
 * the tabs on the way stay shut. The first tab of a walk does open, as nothing tells its press
 * from a lone one. Goes by when the keys were pressed, not by when a busy main thread got to them.
 */
internal class TabRest {
    private var last = -WALK_MS

    var ms = LONE_REST_MS
        private set

    /** Left or Right pressed (or repeated) at `at`, in the key event's time. */
    fun onStep(at: Long) {
        ms = if (at - last < WALK_MS) WALK_REST_MS else LONE_REST_MS
        last = at
    }

    private companion object {
        const val LONE_REST_MS = 0L
        const val WALK_REST_MS = 450L

        /** Presses closer together than this are a walk. */
        const val WALK_MS = 500L
    }
}

/**
 * `selectedId` is the tab id of the screen that is open. `requesters` holds one requester per tab
 * id (the shell uses them to put focus on a tab). `onSwitch` gets the id of a tab focus rested on;
 * `onOpen` the id of the tab Select was pressed on; `onFocusChanged` tells when the bar gains and
 * loses focus.
 */
@Composable
fun TopTabs(
    items: List<RailItem>,
    selectedId: String?,
    requesters: Map<String, FocusRequester>,
    onSwitch: (String) -> Unit,
    onOpen: (String) -> Unit,
    modifier: Modifier = Modifier,
    onFocusChanged: (Boolean) -> Unit = {},
) {
    val colors = Tsr.colors
    var barFocused by remember { mutableStateOf(false) }
    var focusedId by remember { mutableStateOf<String?>(null) }
    val switch by rememberUpdatedState(onSwitch)
    val selected = requesters[selectedId] ?: requesters.values.first()
    val rest = remember { TabRest() }

    // Resting on another tab opens its screen; focus stays in the bar.
    LaunchedEffect(focusedId) {
        val id = focusedId ?: return@LaunchedEffect
        if (id == selectedId) return@LaunchedEffect
        delay(rest.ms)
        switch(id)
    }

    Box(
        modifier
            .fillMaxWidth()
            .height(Tsr.layout.tabsH)
            .padding(horizontal = Tsr.layout.safeX)
            .onPreviewKeys { key ->
                if (key.isLeftKey || key.isRightKey) rest.onStep(key.nativeKeyEvent.eventTime)
                false
            }
            .onFocusChanged {
                if (barFocused != it.hasFocus) {
                    barFocused = it.hasFocus
                    if (!it.hasFocus) focusedId = null
                    onFocusChanged(it.hasFocus)
                }
            }
            .focusProperties {
                // Coming in from the screen lands on the open screen's tab, not the nearest one.
                onEnter = {
                    if (requestedFocusDirection != FocusDirection.Enter && !barFocused) {
                        try {
                            if (selected.requestFocus(FocusDirection.Enter)) cancelFocusChange()
                        } catch (e: IllegalStateException) {
                            // Not placed yet: the nearest tab takes focus.
                        }
                    }
                }
            }
            .focusGroup(),
    ) {
        Row(Modifier.align(Alignment.CenterStart), verticalAlignment = Alignment.CenterVertically) {
            Icon(painterResource(R.drawable.ic_mark), contentDescription = null, modifier = Modifier.size(24.dp), tint = colors.fg)
            Text(
                stringResource(R.string.app_name), Modifier.padding(start = 8.dp), style = Tsr.type.body, color = colors.fg,
                fontWeight = FontWeight.SemiBold, maxLines = 1, softWrap = false,
            )
        }
        val shape = RoundedCornerShape(50)
        // Every place in one dark pill, in the middle.
        Row(
            Modifier
                .align(Alignment.Center)
                .fillMaxHeight()
                .background(colors.deep.copy(alpha = 0.82f), shape)
                .border(1.dp, colors.edge, shape)
                .padding(4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            for (item in items.filter { it.id != SETTINGS }) {
                Tab(item, item.id == selectedId, requesters.getValue(item.id), onOpen) { focusedId = it }
            }
        }
        // Settings and the time in a pill of their own: a picture runs behind the bar, and the time
        // must read over a bright one too.
        Row(
            Modifier
                .align(Alignment.CenterEnd)
                .fillMaxHeight()
                .background(colors.deep.copy(alpha = 0.82f), shape)
                .border(1.dp, colors.edge, shape)
                .padding(4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            for (item in items.filter { it.id == SETTINGS }) {
                Tab(item, item.id == selectedId, requesters.getValue(item.id), onOpen) { focusedId = it }
            }
            Clock(Modifier.padding(start = 8.dp, end = 12.dp))
        }
    }
}

/** The tab that stands apart from the pill, beside the clock. */
private const val SETTINGS = "settings"

/** One place: its name, or its icon. The open one keeps a lighter pill, the focused one is pale. */
@Composable
private fun Tab(
    item: RailItem,
    selected: Boolean,
    requester: FocusRequester,
    onOpen: (String) -> Unit,
    onFocused: (String) -> Unit,
) {
    val colors = Tsr.colors
    val label = stringResource(item.label)
    val size = if (item.iconOnly) Modifier.size(width = 38.dp, height = 34.dp) else Modifier.height(34.dp)
    FocusBox(
        onClick = { onOpen(item.id) },
        modifier = size.focusRequester(requester),
        shape = RoundedCornerShape(50),
        fill = true,
        background = if (selected) Color.White.copy(alpha = 0.18f) else Color.Transparent,
        contentAlignment = Alignment.Center,
        onFocus = { if (it) onFocused(item.id) },
    ) { focused ->
        val ink = when {
            focused -> colors.accentFg
            selected -> colors.fg
            else -> colors.fgMuted
        }
        if (item.iconOnly) {
            Icon(painterResource(item.icon), contentDescription = label, modifier = Modifier.size(20.dp), tint = ink)
        } else {
            Text(
                label, Modifier.padding(horizontal = 13.dp), style = Tsr.type.body, color = ink, maxLines = 1, softWrap = false,
                fontWeight = if (selected || focused) FontWeight.SemiBold else FontWeight.Medium,
            )
        }
    }
}

/** The time, in the `timeFormat` setting, updated each minute. */
@Composable
private fun Clock(modifier: Modifier) {
    val store = App.get().store
    val change by store.changes.collectAsState()
    var now by remember { mutableLongStateOf(System.currentTimeMillis() / 1000) }
    LaunchedEffect(Unit) {
        while (true) {
            now = System.currentTimeMillis() / 1000
            delay(60_000 - System.currentTimeMillis() % 60_000)
        }
    }
    val use24h = remember(change) { store.str("timeFormat") == "24h" }
    Text(clockText(now, use24h), modifier, style = Tsr.type.body.copy(fontFeatureSettings = "tnum"), color = Tsr.colors.fg, fontWeight = FontWeight.Medium, maxLines = 1, softWrap = false)
}
