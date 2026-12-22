// Movies (`kind` movie) and Series (`kind` series), the Roku channel's VodBrowseScreen, under the
// tab bar: a header line (the category, its count, sort and filters), a category column (All,
// Continue watching, My List, Recently added, then the provider's categories; a source switcher
// on top when several sources have titles) and a poster grid. Menu: My List and watched for the
// focused poster, sort, years, Hide watched, source, refresh. Rewind and Fast forward jump a
// page. Select opens the detail page; Play on a movie plays it. Up from the top row reaches the
// tab bar; Back goes from the grid to the column and from the column to the tab bar. A tab opened
// again shows the category and grid it was left on. The rules are in VodBrowseModel.kt.
package com.philly.tsrustiptv.tv.ui.vod

import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.gestures.LocalBringIntoViewSpec
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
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
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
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
import com.philly.tsrustiptv.tv.ui.onKeys
import com.philly.tsrustiptv.tv.ui.onPreviewKeys
import com.philly.tsrustiptv.tv.ui.widgets.ActionButton
import com.philly.tsrustiptv.tv.ui.widgets.EmptyState
import com.philly.tsrustiptv.tv.ui.widgets.Spinner
import com.philly.tsrustiptv.tv.ui.widgets.defaultFocus
import kotlinx.coroutines.flow.drop

// The column and the first row of posters start at the same height, so Up from either finds
// nothing on the screen above it and goes on to the tab bar.
private val ColumnW = 200.dp
private val GridX = 266.dp
private val GridPad = 6.dp
private val GridTop = 100.dp
private val ListTop = GridTop + GridPad
private val CategoryRowH = 34.dp

@Composable
fun VodBrowseScreen(kind: String) {
    val app = App.get()
    val nav = LocalNav.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    // What the tab showed when it was left is put back here, in the composition, so the first
    // frame draws it; `start` then reads what changed since, if anything.
    val model = remember(kind) { VodBrowseModel(app, kind, scope, nav, context.applicationContext).also { it.restore() } }

    LaunchedEffect(model) {
        model.start()
        app.store.sourcesChanged.drop(1).collect { model.onSourcesChanged() }
    }
    DisposableEffect(model) {
        onDispose { model.leave() }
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
        Header(model, Modifier.offset(GridX, Tsr.layout.contentTop).width(Tsr.layout.contentRight - GridX))

        val several = model.sources.size > 1
        if (model.source != null) {
            Column(Modifier.offset(Tsr.layout.contentX, ListTop).size(ColumnW, Tsr.layout.contentBottom - ListTop)) {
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
                    Spacer(Modifier.height(8.dp))
                }
                // Whole rows: 11, or 10 under the source button.
                Categories(model, rows = if (several) 10 else 11)
            }
        }

        // The grid's place: posters, or the wait, or what stands in for them. Without a column
        // it takes the whole width.
        val wide = model.source == null || model.categories.isEmpty()
        val left = if (wide) Tsr.layout.contentX else GridX - GridPad
        val top = if (wide) Tsr.layout.contentTop else GridTop
        Box(
            Modifier
                .offset(left, top)
                .size(Tsr.layout.contentRight + (if (wide) 0.dp else GridPad) - left, Tsr.layout.contentBottom - top),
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

/**
 * The line over the grid: the category and how many titles it holds (or the focused poster's
 * place while browsing posters) on the left; sort and filters on the right.
 */
@Composable
private fun Header(model: VodBrowseModel, modifier: Modifier) {
    val cat = model.categories.getOrNull(model.catIndex) ?: return
    val context = LocalContext.current
    val colors = Tsr.colors
    val total = model.titles.size
    val count = when {
        // An empty category says so itself.
        !model.viewReady || total == 0 -> ""
        total > 0 && model.area == VodArea.Grid -> stringResource(R.string.vod_position, Vod.thousands(model.gridIndex + 1), Vod.thousands(total))
        else -> titlesText(context, total)
    }
    val filters = ArrayList<String>()
    filters.add(stringResource(R.string.vod_sort_label, sortName(context, model.sort)))
    if (model.decade > 0) filters.add(decadeLabel(context, model.decade))
    if (model.hideWatched) filters.add(stringResource(R.string.vod_hiding_watched))
    Row(modifier.height(24.dp), verticalAlignment = Alignment.CenterVertically) {
        Row(Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically) {
            Text(
                categoryName(cat), Modifier.weight(1f, fill = false).alignByBaseline(), style = Tsr.type.title,
                color = colors.fg, maxLines = 1, overflow = TextOverflow.Ellipsis,
            )
            if (count.isNotEmpty()) {
                Spacer(Modifier.width(12.dp))
                Text(count, Modifier.alignByBaseline(), style = Tsr.type.body, color = colors.fgMuted, maxLines = 1)
            }
        }
        Spacer(Modifier.width(24.dp))
        Text(filters.joinToString("  ·  "), style = Tsr.type.body, color = colors.fgMuted, maxLines = 1)
    }
}

/**
 * The footer: four keys at most. Back says where it goes: from the posters (or what stands in for
 * them) to the column, from the column to the tab bar.
 */
@Composable
private fun BrowseHints(model: VodBrowseModel) {
    val ok = stringResource(R.string.hint_ok)
    val back = stringResource(R.string.hint_back)
    val options = Hint(stringResource(R.string.hint_options), stringResource(R.string.vod_options))
    val page = Hint(stringResource(R.string.hint_revfwd), stringResource(R.string.vod_hint_page))
    val toCategories = Hint(back, stringResource(R.string.vod_hint_categories))
    val toTabs = Hint(back, stringResource(R.string.hint_tabs))
    val empty = model.empty
    when {
        model.area == VodArea.Grid && model.titles.isNotEmpty() -> ScreenHints(
            Hint(ok, stringResource(R.string.hint_open)),
            if (model.kind == Kind.MOVIE) Hint(stringResource(R.string.hint_play), stringResource(R.string.vod_play)) else page,
            options,
            toCategories,
        )
        model.area == VodArea.Empty && empty != null && empty.action.isNotEmpty() -> ScreenHints(
            *listOfNotNull(
                Hint(ok, empty.actionLabel),
                if (model.source != null) options else null,
                if (model.categories.isNotEmpty()) toCategories else toTabs,
            ).toTypedArray(),
        )
        model.source == null -> ScreenHints(toTabs)
        else -> ScreenHints(
            *listOfNotNull(
                if (model.categories.isNotEmpty()) Hint(ok, stringResource(R.string.hint_open)) else null,
                options,
                if (model.categories.isNotEmpty()) page else null,
                toTabs,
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
    // A column that comes with its active category (a tab opened again) starts where the effect
    // below would scroll it to. Read once, unobserved: the column is not composed again for it.
    val state = rememberLazyListState(initialFirstVisibleItemIndex = Snapshot.withoutReadObservation { (model.catIndex - 3).coerceAtLeast(0) })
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
            .height(CategoryRowH * rows - 2.dp)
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
        verticalArrangement = Arrangement.spacedBy(2.dp),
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
    // One grid for every category, so its cells are filled again and not made again. It starts at
    // its top, the grid of a tab opened again where it stood when it was left.
    val state = rememberLazyGridState(initialFirstVisibleItemIndex = model.gridFirst)
    val titles = model.titles
    val slots = model.gridSlots
    val sourceId = model.source?.id ?: ""
    val marks = model.marks

    // Between the composition that brings the new titles and their layout, so no frame shows the
    // grid further down.
    if (model.gridToStart) SideEffect {
        model.gridToStart = false
        state.requestScrollToItem(0)
    }
    LaunchedEffect(state) {
        snapshotFlow { state.firstVisibleItemIndex }.collect { model.gridFirst = it }
    }
    LaunchedEffect(model.focusGrid) {
        val wanted = model.focusGrid
        if (wanted < 0) return@LaunchedEffect
        // A grid that has not been laid out yet, or not with these titles, does not know what is in
        // view: its next frame says whether the wanted poster is (it is, in a grid that opens where
        // it was left, and when newer titles came in above the poster with focus).
        if (state.layoutInfo.totalItemsCount != titles.size) withFrameNanos { }
        if (state.layoutInfo.visibleItemsInfo.none { it.index == wanted }) state.scrollToItem(wanted)
    }

    fun page(pages: Int) {
        model.focusGrid = Vod.pageJump(model.gridIndex, pages, VodBrowseModel.COLUMNS, VodBrowseModel.ROWS, titles.size)
    }

    // Whole rows: the grid scrolls only as far as the focused poster needs.
    CompositionLocalProvider(LocalBringIntoViewSpec provides rememberMinimalScroll(GridPad)) {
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
            // Room for the focused poster to grow inside the grid's clip.
            contentPadding = PaddingValues(GridPad),
            verticalArrangement = Arrangement.spacedBy(14.dp),
            horizontalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            items(titles.size, key = { index -> titles[index].item.id.let { slots[it] ?: it } }, contentType = { "poster" }) { index ->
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
}
