// Movies (`kind` movie) and Series (`kind` series), the Roku channel's VodBrowseScreen: a category
// column (All, Continue watching, My List, Recently added, then the provider's categories; a
// source switcher above it when several sources have titles) and a poster grid. Menu: My List and
// watched for the focused poster, sort, years, Hide watched, source, refresh. Rewind and Fast
// forward jump a page. Select opens the detail page; Play on a movie plays it. The rules are in
// VodBrowseModel.kt.
package com.philly.tsrustiptv.tv.ui.vod

import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.tv.material3.Text
import com.philly.tsrustiptv.core.Kind
import com.philly.tsrustiptv.core.Vod
import com.philly.tsrustiptv.core.VodCategory
import com.philly.tsrustiptv.core.ref
import com.philly.tsrustiptv.tv.App
import com.philly.tsrustiptv.tv.R
import com.philly.tsrustiptv.tv.ui.Hint
import com.philly.tsrustiptv.tv.ui.LocalNav
import com.philly.tsrustiptv.tv.ui.OnResult
import com.philly.tsrustiptv.tv.ui.ScreenHints
import com.philly.tsrustiptv.tv.ui.Tsr
import com.philly.tsrustiptv.tv.ui.isBackKey
import com.philly.tsrustiptv.tv.ui.isChannelDownKey
import com.philly.tsrustiptv.tv.ui.isChannelUpKey
import com.philly.tsrustiptv.tv.ui.isDownKey
import com.philly.tsrustiptv.tv.ui.isFwdKey
import com.philly.tsrustiptv.tv.ui.isLeftKey
import com.philly.tsrustiptv.tv.ui.isMenuKey
import com.philly.tsrustiptv.tv.ui.isPlayKey
import com.philly.tsrustiptv.tv.ui.isRepeat
import com.philly.tsrustiptv.tv.ui.isRewKey
import com.philly.tsrustiptv.tv.ui.isRightKey
import com.philly.tsrustiptv.tv.ui.isUpKey
import com.philly.tsrustiptv.tv.ui.onKeys
import com.philly.tsrustiptv.tv.ui.onPreviewKeys
import com.philly.tsrustiptv.tv.ui.widgets.ActionButton
import com.philly.tsrustiptv.tv.ui.widgets.EmptyState
import com.philly.tsrustiptv.tv.ui.widgets.Spinner
import com.philly.tsrustiptv.tv.ui.widgets.defaultFocus
import kotlinx.coroutines.flow.drop

private val ColumnX = 104.dp
private val ColumnW = 196.dp
private val ListY = 70.dp
private val GridX = 312.dp
private val GridPad = 8.dp

@Composable
fun VodBrowseScreen(kind: String) {
    val app = App.get()
    val nav = LocalNav.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val model = remember(kind) { VodBrowseModel(app, kind, scope, nav, context.applicationContext) }

    LaunchedEffect(model) {
        model.start()
        app.store.sourcesChanged.drop(1).collect { model.onSourcesChanged() }
    }
    // Back from a detail page or the player: ticks, bars and counts follow the Store.
    OnResult { model.refreshMarks() }
    BrowseHints(model)

    Box(
        Modifier
            .fillMaxSize()
            .onPreviewKeys {
                model.onKey()
                false
            }
            .onKeys { key ->
                if (key.isMenuKey) {
                    if (!key.isRepeat) model.showOptions()
                    true
                } else {
                    false
                }
            },
    ) {
        Text(
            stringResource(if (kind == Kind.SERIES) R.string.nav_series else R.string.nav_movies),
            Modifier.offset(ColumnX, Tsr.layout.safeY), style = Tsr.type.headline, color = Tsr.colors.fg,
        )
        Summary(model, Modifier.offset(GridX, Tsr.layout.safeY + 6.dp).width(Tsr.layout.contentRight - GridX))

        val several = model.sources.size > 1
        if (model.source != null) {
            Column(Modifier.offset(ColumnX, ListY).width(ColumnW)) {
                if (several) {
                    ActionButton(
                        model.sourceName, model::showSourceMenu,
                        Modifier
                            .width(ColumnW)
                            .onFocusChanged { if (it.hasFocus) model.area = VodArea.Source }
                            .onKeys { key ->
                                if (key.isRightKey) {
                                    model.enterGrid()
                                    true
                                } else {
                                    false
                                }
                            },
                        icon = R.drawable.ic_sources, onMenu = model::showOptions,
                    )
                    Spacer(Modifier.height(6.dp))
                }
                // Whole rows: 12, or 11 under the source button.
                Categories(model, rows = if (several) 11 else 12)
            }
        }

        // The grid's place: posters, or the wait, or what stands in for them.
        val wide = model.source == null || model.categories.isEmpty()
        Box(
            Modifier
                .offset(if (wide) ColumnX else GridX - GridPad, ListY - GridPad)
                .size(if (wide) Tsr.layout.contentRight - ColumnX else Tsr.layout.contentRight - GridX + GridPad * 2, 432.dp),
        ) {
            val empty = model.empty
            when {
                model.spinner.isNotEmpty() && model.titles.isEmpty() -> Spinner(Modifier.align(Alignment.Center), text = model.spinner)
                empty != null -> Box(
                    Modifier
                        .align(Alignment.Center)
                        .onFocusChanged { if (it.hasFocus) model.area = VodArea.Empty }
                        .onKeys { key ->
                            if ((key.isLeftKey || key.isBackKey) && model.categories.isNotEmpty()) {
                                if (!key.isRepeat) model.enterCategories()
                                true
                            } else {
                                false
                            }
                        }
                        .focusWhen(model.focusEmpty) { model.focusEmpty = false }
                        .focusGroup(),
                ) {
                    EmptyState(empty.title, message = empty.message, icon = empty.icon, actionLabel = empty.actionLabel, onAction = model::onEmptyAction)
                }
                model.titles.isNotEmpty() -> Grid(model)
            }
        }
    }
}

/** The line right of the title: source, title count (or position while browsing posters), sort, filters. */
@Composable
private fun Summary(model: VodBrowseModel, modifier: Modifier) {
    if (model.source == null) return
    val context = LocalContext.current
    val parts = ArrayList<String>()
    if (model.sources.size > 1) parts.add(model.sourceName)
    if (model.viewReady) {
        val total = model.titles.size
        if (total > 0 && model.area == VodArea.Grid) {
            parts.add(stringResource(R.string.vod_position, Vod.thousands(model.gridIndex + 1), Vod.thousands(total)))
        } else {
            parts.add(titlesText(context, total))
        }
    }
    parts.add(sortName(context, model.sort))
    if (model.decade > 0) parts.add(decadeLabel(context, model.decade))
    if (model.hideWatched) parts.add(stringResource(R.string.vod_hiding_watched))
    Text(
        parts.joinToString("  ·  "), modifier, style = Tsr.type.body, color = Tsr.colors.fgMuted,
        textAlign = TextAlign.End, maxLines = 1, overflow = TextOverflow.Ellipsis,
    )
}

@Composable
private fun BrowseHints(model: VodBrowseModel) {
    val ok = stringResource(R.string.hint_ok)
    val options = Hint(stringResource(R.string.hint_options), stringResource(R.string.vod_options))
    val home = Hint(stringResource(R.string.hint_back), stringResource(R.string.nav_home))
    val empty = model.empty
    when {
        model.area == VodArea.Grid && model.titles.isNotEmpty() -> ScreenHints(
            *listOfNotNull(
                Hint(ok, stringResource(R.string.hint_open)),
                if (model.kind == Kind.MOVIE) Hint(stringResource(R.string.hint_play), stringResource(R.string.vod_play)) else null,
                options,
                Hint(stringResource(R.string.hint_revfwd), stringResource(R.string.vod_hint_page)),
                Hint(stringResource(R.string.hint_back), stringResource(R.string.vod_hint_categories)),
            ).toTypedArray(),
        )
        model.area == VodArea.Empty && empty != null && empty.action.isNotEmpty() -> ScreenHints(
            Hint(ok, empty.actionLabel),
            Hint(stringResource(R.string.hint_left), stringResource(if (model.categories.isNotEmpty()) R.string.vod_hint_categories else R.string.hint_menu)),
            home,
        )
        else -> ScreenHints(
            *listOfNotNull(
                Hint(ok, stringResource(R.string.hint_select)),
                if (model.source != null) options else null,
                Hint(stringResource(R.string.hint_left), stringResource(R.string.hint_menu)),
                home,
            ).toTypedArray(),
        )
    }
}

@Composable
private fun categoryName(cat: VodCategory): String = when (cat.id) {
    "all" -> stringResource(R.string.vod_cat_all)
    "continue" -> stringResource(R.string.vod_cat_continue)
    "mylist" -> stringResource(R.string.vod_cat_mylist)
    "recent" -> stringResource(R.string.vod_cat_recent)
    else -> cat.name
}

@Composable
private fun Categories(model: VodBrowseModel, rows: Int) {
    val state = rememberLazyListState()
    val categories = model.categories
    var focused by remember { mutableIntStateOf(0) }

    fun visible(index: Int): Boolean = state.layoutInfo.visibleItemsInfo.any { it.index == index }

    // A new column opens on its active category; a focus request scrolls to its row first.
    LaunchedEffect(model.source?.id, categories.isEmpty()) {
        val active = model.catIndex
        if (active > 0 && !visible(active)) state.scrollToItem((active - 3).coerceAtLeast(0))
    }
    LaunchedEffect(model.focusCategory) {
        val wanted = model.focusCategory
        if (wanted >= 0 && !visible(wanted)) state.scrollToItem((wanted - 3).coerceAtLeast(0))
    }

    LazyColumn(
        Modifier
            .fillMaxWidth()
            .height((rows * 33 - 3).dp)
            .onFocusChanged { if (it.hasFocus) model.area = VodArea.Categories }
            .onKeys { key ->
                when {
                    key.isRightKey -> {
                        model.enterGrid()
                        true
                    }
                    key.isRewKey || key.isFwdKey || key.isChannelUpKey || key.isChannelDownKey -> {
                        val step = if (key.isRewKey || key.isChannelUpKey) -rows else rows
                        if (categories.isNotEmpty()) model.focusCategory = (focused + step).coerceIn(0, categories.size - 1)
                        true
                    }
                    else -> false
                }
            },
        state = state,
        verticalArrangement = Arrangement.spacedBy(3.dp),
    ) {
        itemsIndexed(categories, key = { _, cat -> cat.id }) { index, cat ->
            VodCategoryRow(
                name = categoryName(cat),
                count = if (cat.count < 0) "" else Vod.thousands(cat.count),
                active = index == model.catIndex,
                onClick = { model.onCategorySelected(index) },
                onMenu = model::showOptions,
                onFocus = {
                    if (it) {
                        focused = index
                        model.onCategoryFocused(index)
                    }
                },
                modifier = Modifier
                    .defaultFocus(index == model.catIndex)
                    .focusWhen(model.focusCategory == index) { model.focusCategory = -1 },
            )
        }
    }
}

@Composable
private fun Grid(model: VodBrowseModel) {
    val state = rememberLazyGridState()
    val titles = model.titles
    val sourceId = model.source?.id ?: ""
    val marks = model.marks

    LaunchedEffect(model.focusGrid) {
        val wanted = model.focusGrid
        if (wanted >= 0 && state.layoutInfo.visibleItemsInfo.none { it.index == wanted }) state.scrollToItem(wanted)
    }

    fun page(pages: Int) {
        model.focusGrid = Vod.pageJump(model.gridIndex, pages, VodBrowseModel.COLUMNS, VodBrowseModel.ROWS, titles.size)
    }

    LazyVerticalGrid(
        columns = GridCells.Fixed(VodBrowseModel.COLUMNS),
        modifier = Modifier
            .fillMaxSize()
            .onFocusChanged { if (it.hasFocus) model.area = VodArea.Grid }
            .onKeys { key ->
                val index = model.gridIndex
                when {
                    key.isLeftKey && index % VodBrowseModel.COLUMNS == 0 -> {
                        model.enterCategories()
                        true
                    }
                    key.isBackKey -> {
                        if (!key.isRepeat) model.enterCategories()
                        true
                    }
                    // Nothing above the first row.
                    key.isUpKey && index < VodBrowseModel.COLUMNS -> true
                    // Nothing below the last row (focus search would land in the category column).
                    key.isDownKey && index / VodBrowseModel.COLUMNS == (titles.size - 1) / VodBrowseModel.COLUMNS -> true
                    key.isRewKey || key.isChannelUpKey -> {
                        page(-1)
                        true
                    }
                    key.isFwdKey || key.isChannelDownKey -> {
                        page(1)
                        true
                    }
                    key.isPlayKey -> {
                        if (!key.isRepeat) model.openTitle(index, "play")
                        true
                    }
                    else -> false
                }
            },
        state = state,
        contentPadding = PaddingValues(GridPad),
        verticalArrangement = Arrangement.spacedBy(14.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        items(titles.size, key = { titles[it].item.id }, contentType = { "poster" }) { index ->
            val title = titles[index]
            val itemRef = remember(title, sourceId) { ref(sourceId, model.kind, title.item.id) }
            val meta = remember(title) { Vod.metaLine(title.item) }
            VodPosterCell(
                title = title.item.name,
                posterUrl = Vod.posterOf(title.item),
                meta = meta,
                progress = (marks.progress[itemRef] ?: 0.0).toFloat(),
                watched = itemRef in marks.watched,
                onClick = { model.openTitle(index, "open") },
                onMenu = {
                    model.gridIndex = index
                    model.showOptions()
                },
                onFocus = { if (it) model.gridIndex = index },
                modifier = Modifier.focusWhen(model.focusGrid == index) { model.focusGrid = -1 },
            )
        }
    }
}
