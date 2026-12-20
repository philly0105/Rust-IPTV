// See all: one row of a service as a grid, pushed over the service page in the same look. An
// order id pages through part B with its cursor (`TitlePage.next`, never a computed offset), the
// next page asked once focus comes within two lines of the loaded end; Continue watching and My
// List come whole. Rewind and Fast forward move two lines; Back returns to the card it came from.
package com.philly.tsrustiptv.tv.ui.streaming

import android.util.Log
import androidx.compose.foundation.background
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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyGridState
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.itemsIndexed
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.tv.material3.Text
import com.philly.tsrustiptv.core.ServiceId
import com.philly.tsrustiptv.core.Sources
import com.philly.tsrustiptv.core.StreamingQueries
import com.philly.tsrustiptv.tv.App
import com.philly.tsrustiptv.tv.R
import com.philly.tsrustiptv.tv.ui.Hint
import com.philly.tsrustiptv.tv.ui.LocalNav
import com.philly.tsrustiptv.tv.ui.LocalScreenActive
import com.philly.tsrustiptv.tv.ui.Route
import com.philly.tsrustiptv.tv.ui.ScreenHints
import com.philly.tsrustiptv.tv.ui.Tsr
import com.philly.tsrustiptv.tv.ui.home.tryFocus
import com.philly.tsrustiptv.tv.ui.isChannelDownKey
import com.philly.tsrustiptv.tv.ui.isChannelUpKey
import com.philly.tsrustiptv.tv.ui.isDownKey
import com.philly.tsrustiptv.tv.ui.isFwdKey
import com.philly.tsrustiptv.tv.ui.isLeftKey
import com.philly.tsrustiptv.tv.ui.isPlayKey
import com.philly.tsrustiptv.tv.ui.isRepeat
import com.philly.tsrustiptv.tv.ui.isRewKey
import com.philly.tsrustiptv.tv.ui.isRightKey
import com.philly.tsrustiptv.tv.ui.isUpKey
import com.philly.tsrustiptv.tv.ui.onKeys
import com.philly.tsrustiptv.tv.ui.streaming.look.CardKind
import com.philly.tsrustiptv.tv.ui.streaming.look.LocalServiceLook
import com.philly.tsrustiptv.tv.ui.streaming.look.TextPart
import com.philly.tsrustiptv.tv.ui.streaming.look.cased
import com.philly.tsrustiptv.tv.ui.streaming.look.tracked
import com.philly.tsrustiptv.tv.ui.widgets.EmptyState
import com.philly.tsrustiptv.tv.ui.widgets.Spinner
import com.philly.tsrustiptv.tv.ui.widgets.defaultFocus
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** Store keeps at most this many positions and My List entries (Store.kt:69): those grids come whole. */
private const val CONTINUE_MAX = 300
private const val MY_LIST_MAX = 500

/** Where the grid starts, under its header. */
private val GRID_TOP = 96.dp

/** The fades over the grid's top and bottom edges. */
private val EDGE_FADE = 14.dp

/** What a grid holds and how far it has read. */
private class GridData(val cards: List<RailCard>, val next: Int?, val count: Int)

/** Reads a grid up to at least `want` cards (a reload refills what was loaded). No provider request. */
private suspend fun readGrid(index: StreamingQueries, service: ServiceId, rowId: String, want: Int): GridData = withContext(Dispatchers.IO) {
    when (rowId) {
        ROW_CONTINUE -> index.continueWatching(service, CONTINUE_MAX).map(RailCard::of).let { GridData(it, null, it.size) }
        ROW_MY_LIST -> index.myList(service, MY_LIST_MAX).map(RailCard::of).let { GridData(it, null, it.size) }
        else -> {
            val rails = index.rails(service)
            val count = when (rowId) {
                ROW_ALL_SERIES -> rails.series
                ROW_ALL_MOVIES -> rails.movies
                "all" -> rails.movies + rails.series
                else -> rails.rails.firstOrNull { it.spec.id == rowId }?.count ?: 0
            }
            val cards = ArrayList<RailCard>()
            var next: Int? = 0
            while (next != null && (cards.isEmpty() || cards.size < want)) {
                val page = index.page(service, rowId, next, GRID_PAGE)
                page.titles.mapTo(cards, RailCard::of)
                next = page.next
                if (page.titles.isEmpty()) break
            }
            GridData(cards, next, count)
        }
    }
}

@Composable
fun ServiceGridScreen(route: Route.ServiceGrid) {
    val service = ServiceId.parse(route.serviceId)
    val nav = LocalNav.current
    if (service == null) {
        ScreenHints(Hint(stringResource(R.string.hint_back), stringResource(R.string.streaming_hint_back)))
        ServiceEmpty("", onBack = { nav.back {} })
        return
    }
    GridPage(service, route.rowId)
}

@Composable
private fun GridPage(service: ServiceId, rowId: String) {
    val app = App.get()
    val nav = LocalNav.current
    val context = LocalContext.current
    val active = LocalScreenActive.current
    val layout = Tsr.layout
    val colors = Tsr.colors
    val look = LocalServiceLook.current
    val scope = rememberCoroutineScope()

    val status by app.streaming.status.collectAsState()
    val unlocked by app.parental.unlocked.collectAsState()
    val change by app.store.changes.collectAsState()
    var reloadTick by remember { mutableIntStateOf(0) }
    val gridActions = rememberStreamingActions(service) { reloadTick++ }

    var cards by remember { mutableStateOf<List<RailCard>>(emptyList()) }
    var next by remember { mutableStateOf<Int?>(null) }
    var count by remember { mutableIntStateOf(0) }
    var loaded by remember { mutableStateOf(false) }
    var loadingMore by remember { mutableStateOf(false) }
    var focusIndex by remember { mutableIntStateOf(0) }
    var refocus by remember { mutableStateOf(false) }
    val grid = remember { LazyGridState() }
    val requesters = remember { HashMap<String, FocusRequester>() }
    fun requester(key: String) = requesters.getOrPut(key) { FocusRequester() }

    val kind = if (rowId == ROW_CONTINUE) look?.continueKind ?: CardKind.POSTER else look?.cardKind ?: CardKind.POSTER
    val columns = if (kind == CardKind.WIDE) 4 else 6

    // What the cards on screen were read under. Back from a title page or the player with none of
    // it changed, the grid stands as it is: it used to read every page it held again, 60 titles
    // at a time, while the user was already moving.
    val readKey = listOf(status.generation, unlocked, change.stamp, reloadTick)
    var readUnder by remember { mutableStateOf<Any?>(null) }

    LaunchedEffect(active, status.generation, unlocked, change.stamp, reloadTick) {
        if (!active || readUnder == readKey) return@LaunchedEffect
        if (loaded) delay(300)
        val focusedKey = cards.getOrNull(focusIndex)?.key
        try {
            val data = readGrid(app.streaming, service, rowId, cards.size)
            readUnder = readKey
            cards = data.cards
            next = data.next
            count = data.count
            // Focus follows its card; a card that is gone leaves focus at the same position.
            if (focusedKey != null) {
                val at = data.cards.indexOfFirst { it.key == focusedKey }
                if (at >= 0) focusIndex = at else {
                    focusIndex = focusIndex.coerceIn(0, (data.cards.size - 1).coerceAtLeast(0))
                    refocus = true
                }
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            Log.w("ServiceGrid", "load failed: ${e.javaClass.simpleName}")
        }
        loaded = true
    }

    // The next page, once focus is within two lines of the loaded end.
    LaunchedEffect(focusIndex, cards.size, next, active) {
        val from = next ?: return@LaunchedEffect
        if (!active || loadingMore || focusIndex < cards.size - columns * 2) return@LaunchedEffect
        loadingMore = true
        try {
            val page = withContext(Dispatchers.IO) { app.streaming.page(service, rowId, from, GRID_PAGE) }
            val known = cards.mapTo(HashSet()) { it.key }
            cards = cards + page.titles.map(RailCard::of).filter { it.key !in known }
            next = page.next
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            Log.w("ServiceGrid", "page failed: ${e.javaClass.simpleName}")
            next = null
        } finally {
            loadingMore = false
        }
    }

    suspend fun focusAt(index: Int) {
        if (cards.isEmpty()) return
        val i = index.coerceIn(0, cards.size - 1)
        if (grid.layoutInfo.visibleItemsInfo.none { it.index == i }) grid.scrollToItem((i - columns).coerceAtLeast(0))
        focusIndex = i
        val target = requester(cards[i].key)
        repeat(20) {
            if (tryFocus(target)) return
            withFrameNanos { }
        }
    }

    LaunchedEffect(refocus, active) {
        if (!refocus || !active) return@LaunchedEffect
        withFrameNanos { }
        refocus = false
        focusAt(focusIndex)
    }

    if (active) {
        ScreenHints(
            Hint(stringResource(R.string.hint_ok), stringResource(R.string.hint_open)),
            Hint(stringResource(R.string.hint_play), stringResource(R.string.streaming_hint_play)),
            Hint(stringResource(R.string.hint_options), stringResource(R.string.hint_options_label)),
            Hint(stringResource(R.string.hint_revfwd), stringResource(R.string.hint_page)),
            Hint(stringResource(R.string.hint_back), stringResource(R.string.streaming_hint_back)),
        )
    }

    val rowTitle = StreamingText.rowTitle(context, service, rowId)
    Box(Modifier.fillMaxSize()) {
        // Header: the wordmark, the row's title and its count.
        Column(Modifier.offset(layout.safeX, layout.safeY)) {
            PageWordmark(20.dp)
            Spacer(Modifier.height(10.dp))
            Row(verticalAlignment = Alignment.Bottom) {
                Text(
                    look.cased(TextPart.HEADING, rowTitle),
                    Modifier.alignByBaseline(),
                    style = look.tracked(TextPart.HEADING, look?.headline() ?: Tsr.type.headline),
                    color = colors.fg,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                if (loaded && count > 0) {
                    Spacer(Modifier.width(12.dp))
                    Text(
                        pluralStringResource(R.plurals.streaming_grid_count, count, Sources.formatCount(count)),
                        Modifier.alignByBaseline(),
                        style = Tsr.type.body,
                        color = colors.fgSubtle,
                        maxLines = 1,
                    )
                }
            }
        }
        when {
            !loaded -> Spinner(Modifier.align(Alignment.Center), size = 32.dp)
            cards.isEmpty() -> Box(Modifier.fillMaxSize().padding(top = GRID_TOP), contentAlignment = Alignment.Center) {
                EmptyState(stringResource(R.string.streaming_empty_title), icon = R.drawable.ic_streaming)
            }
            else -> LazyVerticalGrid(
                columns = GridCells.Fixed(columns),
                state = grid,
                modifier = Modifier
                    .offset(y = GRID_TOP)
                    .padding(horizontal = layout.safeX - ServiceCardMetrics.Bleed)
                    .fillMaxWidth()
                    .height(layout.hintsY - GRID_TOP)
                    .onKeys { key ->
                        val i = focusIndex
                        val last = cards.size - 1
                        when {
                            key.isLeftKey -> i % columns == 0
                            key.isRightKey -> i >= last || i % columns == columns - 1
                            key.isUpKey -> i < columns
                            // The last line, unless a page is still to come.
                            key.isDownKey -> i / columns == last / columns && (next == null || loadingMore)
                            key.isFwdKey || key.isChannelDownKey -> {
                                scope.launch { focusAt(i + columns * 2) }
                                true
                            }
                            key.isRewKey || key.isChannelUpKey -> {
                                scope.launch { focusAt(i - columns * 2) }
                                true
                            }
                            key.isPlayKey -> {
                                if (!key.isRepeat) cards.getOrNull(i)?.let { card ->
                                    val saved = card.saved
                                    when {
                                        saved != null && rowId == ROW_CONTINUE -> gridActions.resume(saved)
                                        saved != null -> gridActions.play(saved.title)
                                        card.title != null -> gridActions.play(card.title)
                                    }
                                }
                                true
                            }
                            else -> false
                        }
                    },
                contentPadding = PaddingValues(ServiceCardMetrics.Bleed),
                horizontalArrangement = Arrangement.spacedBy(ServiceCardMetrics.Gap),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                itemsIndexed(cards, key = { _, card -> card.key }) { index, card ->
                    val place = Modifier.focusRequester(requester(card.key)).defaultFocus(index == 0)
                    val onFocus = { f: Boolean -> if (f) focusIndex = index }
                    val title = card.title ?: card.saved?.title
                    val open = { if (title != null) gridActions.open(title) }
                    val menu = { if (title != null) gridActions.menu(title, rowTitle, null) }
                    Box(contentAlignment = Alignment.TopCenter) {
                        if (kind == CardKind.WIDE) {
                            ServiceWideCard(card, open, menu, onFocus, place)
                        } else {
                            ServicePosterCard(card, open, menu, onFocus, place)
                        }
                    }
                }
            }
        }
        if (loaded && cards.isNotEmpty()) {
            // Cards scrolled past the grid's edges fade into the page instead of ending in a hard cut.
            Box(
                Modifier
                    .offset(y = GRID_TOP)
                    .fillMaxWidth()
                    .height(EDGE_FADE)
                    .background(Brush.verticalGradient(listOf(colors.bg, Color.Transparent))),
            )
            Box(
                Modifier
                    .offset(y = layout.hintsY - EDGE_FADE)
                    .fillMaxWidth()
                    .height(EDGE_FADE)
                    .background(Brush.verticalGradient(listOf(Color.Transparent, colors.bg))),
            )
        }
    }
}
