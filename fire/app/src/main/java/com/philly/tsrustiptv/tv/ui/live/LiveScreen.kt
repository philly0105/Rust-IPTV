// Live TV: the groups column, the channel list with its preview, zapping (live area).
// Placeholder: it lists every channel of the first source and plays the one chosen, which proves
// catalog, navigation and the player together. The area replaces this body and keeps the
// function's name and parameter.
package com.philly.tsrustiptv.tv.ui.live

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.tv.material3.Text
import com.philly.tsrustiptv.core.Channel
import com.philly.tsrustiptv.core.Kind
import com.philly.tsrustiptv.core.Outcome
import com.philly.tsrustiptv.core.ref
import com.philly.tsrustiptv.tv.App
import com.philly.tsrustiptv.tv.R
import com.philly.tsrustiptv.tv.ui.Hint
import com.philly.tsrustiptv.tv.ui.LocalNav
import com.philly.tsrustiptv.tv.ui.OnResult
import com.philly.tsrustiptv.tv.ui.PlayRequest
import com.philly.tsrustiptv.tv.ui.PlayerResult
import com.philly.tsrustiptv.tv.ui.Route
import com.philly.tsrustiptv.tv.ui.ScreenHints
import com.philly.tsrustiptv.tv.ui.Tsr
import com.philly.tsrustiptv.tv.ui.errorText
import com.philly.tsrustiptv.tv.ui.widgets.ChannelRow
import com.philly.tsrustiptv.tv.ui.widgets.EmptyState
import com.philly.tsrustiptv.tv.ui.widgets.MenuItem
import com.philly.tsrustiptv.tv.ui.widgets.Spinner
import com.philly.tsrustiptv.tv.ui.widgets.defaultFocus

@Composable
fun LiveScreen(params: Route.Live) {
    val app = App.get()
    val nav = LocalNav.current
    val context = LocalContext.current
    val sourcesChanged by app.store.sourcesChanged.collectAsState()
    val storeChange by app.store.changes.collectAsState()
    val sourceId = params.sourceId ?: app.store.sources().firstOrNull()?.id
    var channels by remember { mutableStateOf<List<Pair<Channel, Int>>?>(null) }
    var error by remember { mutableStateOf("") }
    var playingId by remember { mutableStateOf("") }

    ScreenHints(
        Hint(stringResource(R.string.hint_ok), stringResource(R.string.hint_play)),
        Hint(stringResource(R.string.hint_options), stringResource(R.string.hint_options_label)),
        Hint(stringResource(R.string.hint_left), stringResource(R.string.hint_menu)),
        Hint(stringResource(R.string.hint_back), stringResource(R.string.nav_home)),
    )

    // Every channel with the index of its group, groups in order.
    LaunchedEffect(sourceId, sourcesChanged) {
        if (sourceId == null) return@LaunchedEffect
        val groups = when (val out = app.catalog.groups(sourceId, Kind.LIVE)) {
            is Outcome.Ok -> app.parental.filterGroups(out.data, sourceId, Kind.LIVE)
            is Outcome.Err -> {
                error = errorText(context, out)
                return@LaunchedEffect
            }
        }
        val all = ArrayList<Pair<Channel, Int>>()
        for (group in groups) {
            val items = app.catalog.channels(sourceId, group.index).getOrNull() ?: continue
            app.parental.filterItems(items, sourceId, Kind.LIVE, group.name).forEach { all.add(it to group.index) }
        }
        error = ""
        channels = all
    }

    // The list keeps the channel the player ended on marked.
    OnResult { result ->
        (result.value as? PlayerResult)?.item?.let { playingId = it.id }
    }

    Box(Modifier.fillMaxSize().padding(start = Tsr.layout.contentX, top = Tsr.layout.safeY, end = Tsr.layout.safeX, bottom = 48.dp)) {
        val list = channels
        when {
            sourceId == null || error.isNotEmpty() -> EmptyState(stringResource(R.string.nav_live), Modifier.align(Alignment.Center), message = error)
            list == null -> Spinner(Modifier.align(Alignment.Center), text = stringResource(R.string.common_loading))
            else -> Column {
                Text(stringResource(R.string.nav_live), style = Tsr.type.display, color = Tsr.colors.fg)
                Text(stringResource(R.string.placeholder_note), style = Tsr.type.body, color = Tsr.colors.fgMuted)
                LazyColumn(Modifier.padding(top = 12.dp).width(520.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    itemsIndexed(list, key = { _, pair -> pair.first.id }) { index, (channel, groupIndex) ->
                        val channelRef = ref(sourceId, Kind.LIVE, channel.id)
                        // Read so the star follows the store.
                        val favorite = remember(storeChange, channelRef) { app.store.isFavorite(channelRef) }
                        ChannelRow(
                            name = channel.name,
                            logoUrl = channel.logo,
                            num = channel.num,
                            quality = channel.quality,
                            favorite = favorite,
                            playing = channel.id == playingId,
                            modifier = Modifier.defaultFocus(index == 0),
                            onClick = {
                                nav.play(
                                    PlayRequest(
                                        mode = "live", sourceId = sourceId, item = channel, list = list.map { it.first }, index = index,
                                        title = channel.name, kind = Kind.LIVE, groupIndex = groupIndex,
                                    ),
                                )
                            },
                            onMenu = {
                                val label = context.getString(if (favorite) R.string.placeholder_second else R.string.placeholder_first)
                                nav.menu(channel.name, listOf(MenuItem("fav", label, checked = favorite))) {
                                    app.store.toggleFavorite(channelRef, channel.name, g = groupIndex)
                                }
                            },
                        )
                    }
                }
            }
        }
    }
}
