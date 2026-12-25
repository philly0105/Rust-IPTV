// Movies (`kind` movie) and Shows (`kind` series), the Roku channel's VodBrowseScreen, under the
// tab bar: at the top the poster focus is on, by its title and facts over its own picture; the
// categories as a row of chips (All, Continue watching, My List, Recently added, then the
// provider's; a source switcher first when several sources have titles); and a wall of posters.
// Menu: My List and watched for the focused poster, sort, years, Hide watched, source, refresh.
// Rewind and Fast forward jump a page. Select opens the detail page; Play on a movie plays it. Up
// from the top row, or Back, goes to the chips, and Up or Back from there to the tab bar. A tab
// opened again shows the category and grid it was left on. The rules are in VodBrowseModel.kt.
package com.philly.tsrustiptv.tv.ui.vod

import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.gestures.LocalBringIntoViewSpec
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyRow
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
import androidx.compose.ui.text.font.FontWeight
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
import com.philly.tsrustiptv.tv.ui.fadeInto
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
import com.philly.tsrustiptv.tv.ui.overPicture
import com.philly.tsrustiptv.tv.ui.widgets.Art
import com.philly.tsrustiptv.tv.ui.widgets.ArtKind
import com.philly.tsrustiptv.tv.ui.widgets.ChipGap
import com.philly.tsrustiptv.tv.ui.widgets.EmptyState
import com.philly.tsrustiptv.tv.ui.widgets.GroupChip
import com.philly.tsrustiptv.tv.ui.widgets.HERO_REST_MS
import com.philly.tsrustiptv.tv.ui.widgets.HeroArt
import com.philly.tsrustiptv.tv.ui.widgets.ROOM_REST_MS
import com.philly.tsrustiptv.tv.ui.widgets.Spinner
import com.philly.tsrustiptv.tv.ui.widgets.defaultFocus
import kotlinx.coroutines.flow.drop

// The words end over the chips, which lie on the foot of the picture; the wall runs from under them
// to the footer, where its last row fades out.
private val ArtH = 300.dp
private val WordsBottom = 188.dp
private val ChipsY = 198.dp
private val WallY = 244.dp

/** Room around the wall for a focused poster and its ring, and under it for the fade. */
private val GridPad = 12.dp
private val FadeH = 34.dp

/** What Rewind and Fast forward move by along the chips. */
private const val CHIP_PAGE = 5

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
        BrowseHero(model)
        if (model.source != null) CategoryChips(model, Modifier.offset(y = ChipsY).fillMaxWidth())

        // The wall's place: posters, or the wait, or what stands in for them. Without categories it
        // starts under the tab bar.
        val top = if (model.source == null || model.categories.isEmpty()) Tsr.layout.contentTop else WallY
        Box(Modifier.offset(y = top).fillMaxWidth().height(Tsr.layout.hintsY - top)) {
            val empty = model.empty
            when {
                model.spinner.isNotEmpty() && model.titles.isEmpty() -> Spinner(Modifier.align(Alignment.Center), text = model.spinner)
                empty != null -> Box(
                    Modifier
                        .align(Alignment.TopCenter)
                        .onFocusChanged { if (it.hasFocus) model.area = VodArea.Empty }
                        .onKeys { key ->
                            if ((key.isUpKey || key.isBackKey) && model.categories.isNotEmpty()) {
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
 * The top of the page: the title with focus (or the one focus comes back to) and its facts, over
 * its poster; at the right the place in the category, how it is sorted and what filters it.
 */
@Composable
private fun BrowseHero(model: VodBrowseModel) {
    val cat = model.categories.getOrNull(model.catIndex)
    val context = LocalContext.current
    val colors = Tsr.colors
    val layout = Tsr.layout
    val total = model.titles.size
    val item = if (model.viewReady) model.titles.getOrNull(model.gridIndex)?.item else null
    HeroArt(item?.let { Art(Vod.posterOf(it), it.name, ArtKind.POSTER) }, ArtH, restMs = HERO_REST_MS, roomRestMs = ROOM_REST_MS)
    if (cat == null) return
    Column(
        Modifier.offset(layout.contentX, layout.contentTop).size(600.dp, WordsBottom - layout.contentTop),
        verticalArrangement = Arrangement.Bottom,
    ) {
        val title = item?.name ?: categoryName(cat)
        Text(title, style = Tsr.type.bill(title, 0.66f), color = colors.onImage, maxLines = 2, overflow = TextOverflow.Ellipsis)
        val facts = item?.let { Vod.metaLine(it) } ?: ""
        Text(facts, Modifier.padding(top = 7.dp), style = Tsr.type.body, color = colors.onImageMuted, maxLines = 1)
    }
    val count = when {
        // An empty category says so itself.
        !model.viewReady || total == 0 -> ""
        model.area == VodArea.Grid -> stringResource(R.string.vod_position, Vod.thousands(model.gridIndex + 1), Vod.thousands(total))
        else -> titlesText(context, total)
    }
    val filters = ArrayList<String>()
    filters.add(stringResource(R.string.vod_sort_label, sortName(context, model.sort)))
    if (model.decade > 0) filters.add(decadeLabel(context, model.decade))
    if (model.hideWatched) filters.add(stringResource(R.string.vod_hiding_watched))
    Column(
        Modifier.offset(layout.contentRight - 250.dp, layout.contentTop).size(250.dp, WordsBottom - layout.contentTop),
        horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.Bottom,
    ) {
        if (count.isNotEmpty()) Text(count, style = Tsr.type.caption.overPicture(), fontWeight = FontWeight.SemiBold, color = colors.onImage, maxLines = 1)
        Text(filters.joinToString(" · "), style = Tsr.type.caption.overPicture(), color = colors.onImageMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/**
 * The footer: four keys at most. Back says where it goes: from the posters (or what stands in for
 * them) to the categories, from there to the tab bar.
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

/** The categories, the open one pale, after the source button when several sources have titles. */
@Composable
private fun CategoryChips(model: VodBrowseModel, modifier: Modifier) {
    // A row that comes with its active category (a tab opened again) starts where the effect below
    // would scroll it to. Read once, unobserved: the row is not composed again for it.
    val state = rememberLazyListState(initialFirstVisibleItemIndex = Snapshot.withoutReadObservation { (model.catIndex - 1).coerceAtLeast(0) })
    val categories = model.categories
    val layout = Tsr.layout
    var focused by remember { mutableIntStateOf(0) }

    /** True when the chip is on screen whole. */
    fun visible(index: Int): Boolean {
        val info = state.layoutInfo
        return info.visibleItemsInfo.any { it.index == index && it.offset >= info.viewportStartOffset && it.offset + it.size <= info.viewportEndOffset }
    }

    // A new row opens on its active category; a focus request scrolls to its chip first.
    LaunchedEffect(model.source?.id, categories.isEmpty()) {
        val active = model.catIndex
        if (active > 0 && !visible(active)) state.scrollToItem((active - 1).coerceAtLeast(0))
    }
    LaunchedEffect(model.focusCategory) {
        val wanted = model.focusCategory
        if (wanted >= 0 && !visible(wanted)) state.scrollToItem((wanted - 1).coerceAtLeast(0))
    }

    val several = model.sources.size > 1
    Row(modifier, verticalAlignment = Alignment.CenterVertically) {
        if (several) {
            GroupChip(
                model.sourceName, model::showSourceMenu,
                Modifier
                    .padding(start = layout.contentX)
                    .onKeys { key ->
                        when {
                            key.isDownKey -> {
                                model.enterGrid()
                                true
                            }
                            key.isRightKey -> {
                                if (categories.isNotEmpty()) model.focusCategory = focused.coerceIn(0, categories.size - 1)
                                true
                            }
                            key.isLeftKey -> true
                            else -> false
                        }
                    },
                icon = R.drawable.ic_sources, onMenu = model::showOptions,
                onFocus = { if (it) model.area = VodArea.Source },
            )
        }
        LazyRow(
            // The gap after the source chip is half outside the row, so a chip scrolling away is
            // cut off clear of it, and half inside, for the first chip's focus ring.
            Modifier
                .weight(1f)
                .padding(start = if (several) ChipGap / 2 else 0.dp)
                .onFocusChanged { if (it.hasFocus) model.area = VodArea.Categories }
                .onKeys { key ->
                    when {
                        key.isDownKey -> {
                            model.enterGrid()
                            true
                        }
                        // Left from the first goes to the source button, when there is one.
                        key.isLeftKey -> focused == 0 && !several
                        key.isRightKey -> focused >= categories.size - 1
                        key.isRewKey || key.isFwdKey || key.isChannelUpKey || key.isChannelDownKey -> {
                            val step = if (key.isRewKey || key.isChannelUpKey) -CHIP_PAGE else CHIP_PAGE
                            if (categories.isNotEmpty()) model.focusCategory = (focused + step).coerceIn(0, categories.size - 1)
                            true
                        }
                        else -> false
                    }
                }
                .focusGroup(),
            state = state,
            horizontalArrangement = Arrangement.spacedBy(ChipGap),
            contentPadding = PaddingValues(start = if (several) ChipGap / 2 else layout.contentX, end = layout.safeX),
        ) {
            itemsIndexed(categories, key = { _, cat -> cat.id }) { index, cat ->
                GroupChip(
                    categoryName(cat),
                    onClick = { model.onCategorySelected(index) },
                    modifier = Modifier
                        .defaultFocus(index == model.catIndex)
                        .focusWhen(model.focusCategory == index) { model.focusCategory = -1 },
                    current = index == model.catIndex,
                    count = cat.count,
                    onMenu = model::showOptions,
                    onFocus = {
                        if (it) {
                            focused = index
                            model.onCategoryFocused(index)
                        }
                    },
                )
            }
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

    CompositionLocalProvider(LocalBringIntoViewSpec provides rememberRowAtTop(GridPad)) {
        LazyVerticalGrid(
            columns = GridCells.Fixed(VodBrowseModel.COLUMNS),
            modifier = Modifier
                .fillMaxSize()
                .onFocusChanged { if (it.hasFocus) model.area = VodArea.Grid }
                .onKeys { key ->
                    val index = model.gridIndex
                    when {
                        key.isBackKey || (key.isUpKey && index < VodBrowseModel.COLUMNS) -> {
                            if (!key.isRepeat) model.enterCategories()
                            true
                        }
                        key.isLeftKey -> index % VodBrowseModel.COLUMNS == 0
                        key.isRightKey -> index % VodBrowseModel.COLUMNS == VodBrowseModel.COLUMNS - 1 || index >= titles.size - 1
                        key.isDownKey && index + VodBrowseModel.COLUMNS >= titles.size -> {
                            // From over the end of a shorter last row, to its last poster.
                            if (index / VodBrowseModel.COLUMNS < (titles.size - 1) / VodBrowseModel.COLUMNS) model.focusGrid = titles.size - 1
                            true
                        }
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
            // Room for the focused poster and its ring inside the grid's clip, and for the last row to
            // come to the top like the others.
            contentPadding = PaddingValues(start = Tsr.layout.contentX, end = Tsr.layout.safeX, top = GridPad, bottom = Tsr.layout.hintsY - WallY - GridPad - Tsr.layout.posterH),
            verticalArrangement = Arrangement.spacedBy(16.dp),
            horizontalArrangement = Arrangement.spacedBy(15.dp),
        ) {
            items(titles.size, key = { index -> titles[index].item.id.let { slots[it] ?: it } }, contentType = { "poster" }) { index ->
                val title = titles[index]
                val itemRef = remember(title, sourceId) { ref(sourceId, model.kind, title.item.id) }
                VodPosterCell(
                    title = title.item.name,
                    posterUrl = Vod.posterOf(title.item),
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
    // Rows running on under the footer fade out.
    Box(Modifier.offset(y = Tsr.layout.hintsY - WallY - FadeH).fillMaxWidth().height(FadeH).fadeInto(Tsr.wash))
}
