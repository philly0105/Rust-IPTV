// A titled row of cards that scrolls sideways, and its cards: a 2:3 poster with a resume bar and a
// watched tick, whose title shows under it with focus; or a 16:9 card, of a half-watched title or of
// a channel, with two lines under it. A focused card grows (Tsr.layout.focusScale) inside its ring.
//
// Left and Right move along the row (Right stops at the last card; Left from the first card
// leaves the row), Rewind and Fast forward jump a page, Select, Play and Menu go to the screen.
// The screen moves between rows itself, so each row keeps its own place.
package com.philly.tsrustiptv.tv.ui.home

import androidx.compose.foundation.background
import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusDirection
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.layout
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.tv.material3.Text
import coil3.compose.AsyncImage
import com.philly.tsrustiptv.core.Home
import com.philly.tsrustiptv.core.HomeCard
import com.philly.tsrustiptv.core.Kind
import com.philly.tsrustiptv.core.NowPatch
import com.philly.tsrustiptv.tv.R
import com.philly.tsrustiptv.tv.ui.Tsr
import com.philly.tsrustiptv.tv.ui.isChannelDownKey
import com.philly.tsrustiptv.tv.ui.isChannelUpKey
import com.philly.tsrustiptv.tv.ui.isFwdKey
import com.philly.tsrustiptv.tv.ui.isLeftKey
import com.philly.tsrustiptv.tv.ui.isPlayKey
import com.philly.tsrustiptv.tv.ui.isRepeat
import com.philly.tsrustiptv.tv.ui.isRewKey
import com.philly.tsrustiptv.tv.ui.isRightKey
import com.philly.tsrustiptv.tv.ui.onKeys
import com.philly.tsrustiptv.tv.ui.widgets.CardLines
import com.philly.tsrustiptv.tv.ui.widgets.CardProgress
import com.philly.tsrustiptv.tv.ui.widgets.CellPicture
import com.philly.tsrustiptv.tv.ui.widgets.ChannelCard
import com.philly.tsrustiptv.tv.ui.widgets.MediaCard
import com.philly.tsrustiptv.tv.ui.widgets.Still
import com.philly.tsrustiptv.tv.ui.widgets.WatchedMark
import com.philly.tsrustiptv.tv.ui.widgets.defaultFocus
import kotlinx.coroutines.launch

/** Gap between a rail and the next row, in dp. */
const val RAIL_GAP = 20

/**
 * How far a rail's cards may draw left of the rail, in dp: the first card grows on focus and has
 * its ring around it, and a scrolling row clips what it draws along its length.
 */
private val BLEED = 12.dp

/** Focus on `requester`, false when it isn't on screen (yet). */
fun tryFocus(requester: FocusRequester): Boolean = try {
    requester.requestFocus(FocusDirection.Enter)
} catch (e: IllegalStateException) {
    false
}

/** A rail's cards, which of them has (or had) focus, and how to give it focus. */
class RailState {
    val list = LazyListState()

    /** The card that has focus, or gets it when the rail does. */
    var focusIndex by mutableIntStateOf(0)

    /** True while one of the rail's cards has focus. */
    var hasFocus by mutableStateOf(false)

    var cards by mutableStateOf<List<HomeCard>>(emptyList())
        private set

    private val requesters = HashMap<String, FocusRequester>()

    fun requester(key: String): FocusRequester = requesters.getOrPut(key) { FocusRequester() }

    /** The card at `focusIndex`, or null for an empty rail. */
    val focused: HomeCard? get() = cards.getOrNull(focusIndex)

    /**
     * New cards. `focusIndex` follows the card it was on; when that card is gone it stays where it
     * was (clamped) and the answer is false: focus must be given again.
     *
     * A rail nobody has moved in (no focus, on its first card, its row at the start) stays at its
     * start instead, so a card put first shows and is the one focus lands on. The row would follow
     * the card it started with, and leave the new one off its left edge.
     */
    fun setCards(next: List<HomeCard>, fresh: Boolean = false): Boolean {
        val atStart = cards.isNotEmpty() && !hasFocus && focusIndex == 0 &&
            list.firstVisibleItemIndex == 0 && list.firstVisibleItemScrollOffset == 0
        val old = focused?.key
        val at = if (old == null || fresh) -1 else next.indexOfFirst { it.key == old }
        focusIndex = if (atStart || fresh) 0 else if (at >= 0) at else focusIndex.coerceIn(0, (next.size - 1).coerceAtLeast(0))
        cards = next
        if (atStart) list.requestScrollToItem(0)
        // An emptied rail leaves the screen without a focus event.
        if (next.isEmpty()) hasFocus = false
        val keys = next.mapTo(HashSet()) { it.key }
        requesters.keys.retainAll(keys)
        return at >= 0
    }

    /** Gives card `index` (clamped) focus, bringing it into view first. `visible`: cards per page. */
    suspend fun focusAt(index: Int, visible: Int) {
        val count = cards.size
        if (count == 0) return
        val i = index.coerceIn(0, count - 1)
        if (list.layoutInfo.visibleItemsInfo.none { it.index == i }) {
            list.scrollToItem(Home.railOffset(i, list.firstVisibleItemIndex, visible, count))
        }
        focusIndex = i
        val target = requester(cards[i].key)
        // The card may not be composed until the next frames.
        repeat(20) {
            if (tryFocus(target)) return
            withFrameNanos { }
        }
    }
}

/**
 * A rail. `viewWidth` is the width cards are counted in for a page; the row itself runs on to the
 * screen's right edge. `now` patches channel cards with what's on. `onLeftEdge` runs for Left on
 * the first card and answers whether it used the key.
 */
@Composable
fun HomeRailRow(
    state: RailState,
    title: String,
    cardType: String,
    viewWidth: Dp,
    modifier: Modifier = Modifier,
    rowWidth: Dp = viewWidth,
    defaultFocus: Boolean = false,
    now: Map<String, NowPatch> = emptyMap(),
    onLeftEdge: () -> Boolean = { false },
    onSelect: (HomeCard) -> Unit,
    onPlay: (HomeCard) -> Unit,
    onMenu: (HomeCard) -> Unit,
) {
    val metrics = Home.cardMetrics(cardType)
    val visible = Home.visibleCount(viewWidth.value.toInt(), metrics.w, metrics.stride)
    val scope = rememberCoroutineScope()
    val cards = state.cards
    Column(
        modifier
            .width(rowWidth)
            .onFocusChanged { state.hasFocus = it.hasFocus }
            .onKeys { key ->
                val index = state.focusIndex
                when {
                    key.isRightKey -> index >= cards.size - 1
                    key.isLeftKey -> index <= 0 && onLeftEdge()
                    key.isFwdKey || key.isChannelDownKey -> {
                        scope.launch { state.focusAt(index + visible, visible) }
                        true
                    }
                    key.isRewKey || key.isChannelUpKey -> {
                        scope.launch { state.focusAt(index - visible, visible) }
                        true
                    }
                    key.isPlayKey -> {
                        if (!key.isRepeat) state.focused?.let(onPlay)
                        true
                    }
                    else -> false
                }
            }
            .focusGroup(),
    ) {
        Text(title, Modifier.height(Home.RAIL_HEADER.dp), style = Tsr.type.title, color = Tsr.colors.fg, maxLines = 1, overflow = TextOverflow.Ellipsis)
        LazyRow(
            Modifier
                // The row starts BLEED left of the rail, its first card BLEED in: room to grow.
                .layout { measurable, constraints ->
                    val bleed = BLEED.roundToPx()
                    val placeable = measurable.measure(constraints.copy(minWidth = constraints.maxWidth + bleed, maxWidth = constraints.maxWidth + bleed))
                    layout(constraints.maxWidth, placeable.height) { placeable.place(-bleed, 0) }
                }
                .height(metrics.total.dp),
            state = state.list,
            horizontalArrangement = Arrangement.spacedBy((metrics.stride - metrics.w).dp),
            contentPadding = PaddingValues(start = BLEED, end = (rowWidth - viewWidth).coerceAtLeast(0.dp)),
        ) {
            itemsIndexed(cards, key = { _, card -> card.key }) { index, card ->
                val place = Modifier.focusRequester(state.requester(card.key)).defaultFocus(defaultFocus && index == 0)
                val onFocus = { focused: Boolean -> if (focused) state.focusIndex = index }
                if (cardType != HomeCard.POSTER) {
                    WideTile(card, now[card.key], cardType, place, { onSelect(card) }, { onMenu(card) }, onFocus)
                } else {
                    PosterTile(card, place, { onSelect(card) }, { onMenu(card) }, onFocus)
                }
            }
        }
    }
}

/** A poster carries no words of its own: the focused one shows its title, year and the like under it. */
@Composable
private fun PosterTile(card: HomeCard, modifier: Modifier, onClick: () -> Unit, onMenu: () -> Unit, onFocus: (Boolean) -> Unit) {
    val colors = Tsr.colors
    val metrics = Home.cardMetrics(HomeCard.POSTER)
    MediaCard(
        metrics.w.dp, metrics.h.dp, onClick, modifier, onMenu, onFocus,
        caption = { focused ->
            if (focused) {
                Text(
                    if (card.subtitle.isEmpty()) card.title else card.title + " · " + card.subtitle, Modifier.padding(top = 8.dp),
                    style = Tsr.type.caption, fontWeight = FontWeight.Medium, color = colors.fg, maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
            }
        },
    ) {
        Box(Modifier.fillMaxSize().background(colors.surface2), contentAlignment = Alignment.Center) {
            Text(
                card.title, Modifier.padding(6.dp), style = Tsr.type.caption, fontWeight = FontWeight.Medium, color = colors.fgSubtle,
                textAlign = TextAlign.Center, maxLines = 3, overflow = TextOverflow.Ellipsis,
            )
        }
        if (card.image.isNotEmpty()) {
            AsyncImage(model = CellPicture(card.image), contentDescription = null, modifier = Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
        }
        if (card.watched) WatchedMark(Modifier.align(Alignment.TopEnd))
        if (card.progress > 0) CardProgress(card.progress.toFloat())
    }
}

/**
 * A 16:9 card with two lines under it: a half-watched title (its picture, its name, "Resume" and
 * what is left) or a channel (its own card, what is on, and its name beside the red dot). A channel
 * whose guide says nothing shows its name and group.
 */
@Composable
private fun WideTile(card: HomeCard, now: NowPatch?, cardType: String, modifier: Modifier, onClick: () -> Unit, onMenu: () -> Unit, onFocus: (Boolean) -> Unit) {
    val metrics = Home.cardMetrics(cardType)
    if (card.kind == Kind.LIVE) {
        ChannelCard(
            card.title, card.image, onClick, modifier, metrics.w.dp, metrics.h.dp, onMenu, onFocus,
            now = now?.subtitle ?: "", progress = (now?.progress ?: 0.0).toFloat(), group = card.subtitle, quality = card.quality,
        )
        return
    }
    MediaCard(
        metrics.w.dp, metrics.h.dp, onClick, modifier, onMenu, onFocus,
        caption = {
            // "Resume at 4:05", for a title of unknown length, says it already.
            val line = if (card.duration <= 0 || card.subtitle.isEmpty()) card.subtitle else stringResource(R.string.home_action_resume) + " · " + card.subtitle
            CardLines(card.title, line)
        },
    ) {
        Still(card.image, card.title, Modifier.fillMaxSize(), poster = true)
        if (card.progress > 0) CardProgress(card.progress.toFloat())
    }
}
