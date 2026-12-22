// A titled row of cards that scrolls sideways, and its two cards (a port of the Roku HomeRail and
// HomeCard): a 2:3 poster with a resume bar, a watched tick, and title and subtitle under it; or a
// channel tile with the logo plate, quality, name, what's on and its progress. A focused card grows
// (Tsr.layout.focusScale) inside its accent ring.
//
// Left and Right move along the row (Right stops at the last card; Left from the first card
// leaves the row), Rewind and Fast forward jump a page, Select, Play and Menu go to the screen.
// The screen moves between rows itself, so each row keeps its own place.
package com.philly.tsrustiptv.tv.ui.home

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusDirection
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.layout
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.tv.material3.Icon
import androidx.tv.material3.Text
import coil3.compose.AsyncImage
import com.philly.tsrustiptv.core.Home
import com.philly.tsrustiptv.core.HomeCard
import com.philly.tsrustiptv.core.NowPatch
import com.philly.tsrustiptv.core.qualityLabel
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
import com.philly.tsrustiptv.tv.ui.widgets.CellPicture
import com.philly.tsrustiptv.tv.ui.widgets.LogoPlate
import com.philly.tsrustiptv.tv.ui.widgets.ProgressBar
import com.philly.tsrustiptv.tv.ui.widgets.TsrShape
import com.philly.tsrustiptv.tv.ui.widgets.defaultFocus
import com.philly.tsrustiptv.tv.ui.widgets.focusRing
import kotlinx.coroutines.launch

/** Gap between a rail and the next row, in dp. */
const val RAIL_GAP = 20

/**
 * How far a rail's cards may draw left of the rail, in dp: the first card grows on focus, and a
 * scrolling row clips what it draws along its length.
 */
private val BLEED = 8.dp

/** The element grows to `Tsr.layout.focusScale` while `focused`, animated. */
@Composable
fun Modifier.focusGrow(focused: Boolean): Modifier {
    val layout = Tsr.layout
    val scale by animateFloatAsState(if (focused) layout.focusScale else 1f, tween(layout.focusMs), label = "grow")
    return graphicsLayer {
        scaleX = scale
        scaleY = scale
    }
}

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
                if (cardType == HomeCard.CHANNEL) {
                    ChannelTile(card, now[card.key], place, { onSelect(card) }, { onMenu(card) }, onFocus)
                } else {
                    PosterTile(card, place, { onSelect(card) }, { onMenu(card) }, onFocus)
                }
            }
        }
    }
}

@Composable
private fun PosterTile(card: HomeCard, modifier: Modifier, onClick: () -> Unit, onMenu: () -> Unit, onFocus: (Boolean) -> Unit) {
    var focused by remember { mutableStateOf(false) }
    val colors = Tsr.colors
    val metrics = Home.cardMetrics(HomeCard.POSTER)
    Column(Modifier.width(metrics.w.dp).focusGrow(focused)) {
        Box(
            modifier
                .size(metrics.w.dp, metrics.h.dp)
                .focusRing(onClick, onMenu, onFocus = {
                    focused = it
                    onFocus(it)
                })
                .clip(TsrShape)
                .background(colors.surface2),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                card.title, Modifier.padding(6.dp), style = Tsr.type.caption, fontWeight = FontWeight.Medium, color = colors.fgSubtle,
                textAlign = TextAlign.Center, maxLines = 3, overflow = TextOverflow.Ellipsis,
            )
            if (card.image.isNotEmpty()) {
                AsyncImage(model = CellPicture(card.image), contentDescription = null, modifier = Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
            }
            if (card.watched) {
                Box(Modifier.align(Alignment.TopEnd).padding(5.dp).size(18.dp).clip(CircleShape).background(colors.success), contentAlignment = Alignment.Center) {
                    Icon(painterResource(R.drawable.ic_check), contentDescription = null, modifier = Modifier.size(12.dp), tint = colors.bg)
                }
            }
            if (card.progress > 0) {
                ProgressBar(card.progress.toFloat(), Modifier.align(Alignment.BottomCenter).fillMaxWidth(), trackColor = colors.scrim)
            }
        }
        Spacer(Modifier.height(6.dp))
        Text(card.title, style = Tsr.type.caption, fontWeight = FontWeight.Medium, color = if (focused) colors.fg else colors.fgMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Text(card.subtitle, style = Tsr.type.caption, color = colors.fgSubtle, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
private fun ChannelTile(card: HomeCard, now: NowPatch?, modifier: Modifier, onClick: () -> Unit, onMenu: () -> Unit, onFocus: (Boolean) -> Unit) {
    var focused by remember { mutableStateOf(false) }
    val colors = Tsr.colors
    val progress = now?.progress ?: card.progress
    val metrics = Home.cardMetrics(HomeCard.CHANNEL)
    Box(
        modifier
            .focusGrow(focused)
            .size(metrics.w.dp, metrics.h.dp)
            .focusRing(onClick, onMenu, onFocus = {
                focused = it
                onFocus(it)
            })
            .clip(TsrShape)
            .background(if (focused) colors.selected else colors.surface2),
    ) {
        Column(Modifier.padding(start = 10.dp, end = 10.dp, top = 9.dp)) {
            Row {
                LogoPlate(card.image, card.title)
                Spacer(Modifier.weight(1f))
                val quality = qualityLabel(card.quality)
                if (quality.isNotEmpty()) Text(quality, style = Tsr.type.caption, fontWeight = FontWeight.Bold, color = colors.fgSubtle)
            }
            Spacer(Modifier.height(4.dp))
            Text(card.title, style = Tsr.type.body, fontWeight = FontWeight.Medium, color = colors.fg, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(
                now?.subtitle ?: card.subtitle, style = Tsr.type.caption, color = if (focused) colors.fg else colors.fgMuted,
                maxLines = 1, overflow = TextOverflow.Ellipsis,
            )
        }
        if (progress > 0) {
            ProgressBar(progress.toFloat(), Modifier.align(Alignment.BottomCenter).padding(start = 10.dp, end = 10.dp, bottom = 5.dp).fillMaxWidth(), height = 2.dp)
        }
    }
}
