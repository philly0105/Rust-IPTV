// Movies (`kind` movie) and Series (`kind` series): the category list and poster grid (vod area).
// Placeholder: one row of posters per category of the first source; a poster opens its detail
// page. The area replaces this body and keeps the function's name and parameter.
package com.philly.tsrustiptv.tv.ui.vod

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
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
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.tv.material3.Text
import com.philly.tsrustiptv.core.CatalogItem
import com.philly.tsrustiptv.core.Group
import com.philly.tsrustiptv.core.Kind
import com.philly.tsrustiptv.core.Movie
import com.philly.tsrustiptv.core.Series
import com.philly.tsrustiptv.core.ref
import com.philly.tsrustiptv.tv.App
import com.philly.tsrustiptv.tv.R
import com.philly.tsrustiptv.tv.ui.Hint
import com.philly.tsrustiptv.tv.ui.LocalNav
import com.philly.tsrustiptv.tv.ui.Route
import com.philly.tsrustiptv.tv.ui.ScreenHints
import com.philly.tsrustiptv.tv.ui.Tsr
import com.philly.tsrustiptv.tv.ui.widgets.PosterCard
import com.philly.tsrustiptv.tv.ui.widgets.Spinner
import com.philly.tsrustiptv.tv.ui.widgets.defaultFocus

@Composable
fun VodBrowseScreen(kind: String) {
    val app = App.get()
    val nav = LocalNav.current
    val sourcesChanged by app.store.sourcesChanged.collectAsState()
    val storeChange by app.store.changes.collectAsState()
    val sourceId = app.store.sources().firstOrNull()?.id
    var rows by remember { mutableStateOf<List<Pair<Group, List<CatalogItem>>>?>(null) }

    ScreenHints(
        Hint(stringResource(R.string.hint_ok), stringResource(R.string.hint_open)),
        Hint(stringResource(R.string.hint_left), stringResource(R.string.hint_menu)),
        Hint(stringResource(R.string.hint_back), stringResource(R.string.nav_home)),
    )

    LaunchedEffect(sourceId, kind, sourcesChanged) {
        if (sourceId == null) return@LaunchedEffect
        val groups = app.catalog.groups(sourceId, kind).getOrNull() ?: emptyList()
        rows = app.parental.filterGroups(groups, sourceId, kind).map { group ->
            val items = app.catalog.items(sourceId, kind, group.index).getOrNull() ?: emptyList()
            group to app.parental.filterItems(items, sourceId, kind, group.name)
        }
    }

    Column(Modifier.fillMaxSize().padding(start = Tsr.layout.contentX, top = Tsr.layout.safeY, bottom = 48.dp)) {
        Text(stringResource(if (kind == Kind.SERIES) R.string.nav_series else R.string.nav_movies), style = Tsr.type.display, color = Tsr.colors.fg)
        Text(stringResource(R.string.placeholder_note), style = Tsr.type.body, color = Tsr.colors.fgMuted)
        val list = rows
        if (list == null) {
            Spinner(Modifier.padding(top = 24.dp).align(Alignment.Start), text = stringResource(R.string.common_loading))
        } else {
            LazyColumn(Modifier.padding(top = 12.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                itemsIndexed(list, key = { _, row -> row.first.id }) { rowIndex, (group, items) ->
                    Column {
                        Text(group.name, style = Tsr.type.title, color = Tsr.colors.fgMuted)
                        LazyRow(
                            Modifier.padding(top = 6.dp),
                            horizontalArrangement = Arrangement.spacedBy(Tsr.layout.gap),
                            contentPadding = PaddingValues(end = Tsr.layout.safeX),
                        ) {
                            itemsIndexed(items, key = { _, item -> item.id }) { index, item ->
                                val itemRef = ref(sourceId ?: "", kind, item.id)
                                val watched = remember(storeChange, itemRef) { app.store.isWatched(itemRef) }
                                PosterCard(
                                    title = item.name,
                                    posterUrl = when (item) {
                                        is Movie -> item.poster
                                        is Series -> item.poster
                                        else -> ""
                                    },
                                    watched = watched,
                                    modifier = Modifier.defaultFocus(rowIndex == 0 && index == 0),
                                    onClick = {
                                        when (item) {
                                            is Movie -> nav.push(Route.MovieDetail(sourceId ?: "", item, group.name))
                                            is Series -> nav.push(Route.SeriesDetail(sourceId ?: "", item, group.name))
                                            else -> {}
                                        }
                                    },
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}
