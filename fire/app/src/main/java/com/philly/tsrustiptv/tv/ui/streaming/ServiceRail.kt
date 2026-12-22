// One rail of a service page: its title line and a row of cards that scrolls sideways, ending in a
// See all tile when the row holds more than it shows. Left and Right move along it and stop at
// both ends; Rewind and Fast forward (and Channel down and up) jump a page; Play acts on the
// focused card. The page moves between rails itself, so each rail keeps its own place.
package com.philly.tsrustiptv.tv.ui.streaming

import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.gestures.LocalBringIntoViewSpec
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.tv.material3.Text
import com.philly.tsrustiptv.core.Home
import com.philly.tsrustiptv.tv.ui.Tsr
import com.philly.tsrustiptv.tv.ui.home.tryFocus
import com.philly.tsrustiptv.tv.ui.isChannelDownKey
import com.philly.tsrustiptv.tv.ui.isChannelUpKey
import com.philly.tsrustiptv.tv.ui.isFwdKey
import com.philly.tsrustiptv.tv.ui.isLeftKey
import com.philly.tsrustiptv.tv.ui.isPlayKey
import com.philly.tsrustiptv.tv.ui.isRepeat
import com.philly.tsrustiptv.tv.ui.isRewKey
import com.philly.tsrustiptv.tv.ui.isRightKey
import com.philly.tsrustiptv.tv.ui.onKeys
import com.philly.tsrustiptv.tv.ui.streaming.look.CardKind
import com.philly.tsrustiptv.tv.ui.streaming.look.LocalServiceLook
import com.philly.tsrustiptv.tv.ui.streaming.look.TextPart
import com.philly.tsrustiptv.tv.ui.streaming.look.cased
import com.philly.tsrustiptv.tv.ui.streaming.look.tracked
import com.philly.tsrustiptv.tv.ui.vod.rememberMinimalScroll
import com.philly.tsrustiptv.tv.ui.widgets.defaultFocus
import kotlinx.coroutines.launch

/** The key of a rail's See all tile, beside the cards' own keys. */
internal const val SEE_ALL_KEY = "see-all"

class ServiceRailState(val rowId: String) {
    val list = LazyListState()

    /** The item that has focus, or gets it when the rail does; `cards.size` is the See all tile. */
    var focusIndex by mutableIntStateOf(0)

    /** True while one of the rail's items has focus. */
    var hasFocus by mutableStateOf(false)

    var cards by mutableStateOf<List<RailCard>>(emptyList())
        private set

    /** The row holds more than the rail shows: a See all tile ends it. */
    var more by mutableStateOf(false)
        private set

    /** A numbered top row (Full look only): rank numerals before the cards. */
    var numbered by mutableStateOf(false)

    /** Titles in the whole row, shown beside the title; 0 shows none (Continue watching, My List, brands). */
    var count by mutableIntStateOf(0)

    /** Items that fit a page, set by the rail as it lays out; Rewind and Fast forward move by it. */
    var visible = 1
        internal set

    /** The width of the rail's view in px, set by the rail as it lays out: an item past it is not wholly in view. */
    internal var viewPx = 0

    /**
     * True when item `index` lies wholly inside the view. An item cut at either edge is not: on a
     * numbered rail its rank numeral, which sits before the card, would be cut at the left edge.
     */
    internal fun wholeInView(index: Int): Boolean {
        val item = list.layoutInfo.visibleItemsInfo.firstOrNull { it.index == index } ?: return false
        return item.offset >= 0 && (viewPx <= 0 || item.offset + item.size <= viewPx)
    }

    /**
     * Cards the rail composes so far, counted from `revealFrom`. A page composes its rails one
     * step a frame (ServiceScreen's reveal) instead of all of them in one frame that stalls the
     * screen: at -1 the rail is not composed at all, at 0 it is an empty row of its full size,
     * then its cards come in. Nothing moves meanwhile, because the page places every rail by its
     * own offset. Any focus or key on the rail shows it whole at once.
     */
    var shown by mutableIntStateOf(Int.MAX_VALUE)

    /**
     * The first item of the rail's view when its reveal began. A rail the page dropped (far from
     * focus) and builds again has kept its place along the row, and the cards to bring in are the
     * ones in its view, not the first ones of the row.
     */
    internal var revealFrom = 0

    /** True once every card and the See all tile are composed. */
    val complete: Boolean get() = shown >= itemCount

    /**
     * True once the cards in the rail's view are composed: the whole ones and the one cut at the end.
     * The row composes nothing past them until it scrolls, so this is all of the rail anyone sees.
     */
    val firstScreenShown: Boolean get() = shown >= minOf(itemCount - revealFrom, visible + 1)

    /** Composes the whole rail from the next frame on. */
    fun showAll() {
        if (shown != Int.MAX_VALUE) shown = Int.MAX_VALUE
    }

    /** The reveal's first step: the rail's empty row, its cards counted from the first in its view. */
    fun begin() {
        revealFrom = list.firstVisibleItemIndex
        shown = 0
    }

    /** Not composed until its reveal begins again: the page has dropped the rail, far from focus. */
    fun hide() {
        shown = -1
        revealFrom = 0
    }

    private val requesters = HashMap<String, FocusRequester>()

    fun requester(key: String): FocusRequester = requesters.getOrPut(key) { FocusRequester() }

    /** Cards plus the See all tile. */
    val itemCount: Int get() = cards.size + if (more) 1 else 0

    private fun keyAt(index: Int): String? = when {
        index < cards.size -> cards.getOrNull(index)?.key
        more && index == cards.size -> SEE_ALL_KEY
        else -> null
    }

    /** The card with focus, null on the See all tile or an empty rail. */
    val focused: RailCard? get() = cards.getOrNull(focusIndex)

    /**
     * New cards; focus follows the card it was on. False when that card is gone. A rail nobody has
     * moved in stays at its start, so a card put first shows (Home's RailState does the same).
     */
    fun setCards(next: List<RailCard>, more: Boolean, fresh: Boolean = false): Boolean {
        val atStart = cards.isNotEmpty() && !hasFocus && focusIndex == 0 &&
            list.firstVisibleItemIndex == 0 && list.firstVisibleItemScrollOffset == 0
        val old = keyAt(focusIndex)
        val at = when {
            old == null || fresh -> -1
            old == SEE_ALL_KEY -> if (more) next.size else -1
            else -> next.indexOfFirst { it.key == old }
        }
        val count = next.size + if (more) 1 else 0
        focusIndex = if (atStart || fresh) 0 else if (at >= 0) at else focusIndex.coerceIn(0, (count - 1).coerceAtLeast(0))
        cards = next
        this.more = more
        if (atStart) list.requestScrollToItem(0)
        // An emptied rail leaves the screen without a focus event.
        if (next.isEmpty()) hasFocus = false
        val keys = next.mapTo(HashSet()) { it.key }
        keys.add(SEE_ALL_KEY)
        requesters.keys.retainAll(keys)
        return at >= 0
    }

    /**
     * Focus card `index` (clamped), scrolling it into view first. The row moves by whole items
     * (Home's railOffset), so the first item shown starts at the view's edge with its rank numeral
     * whole; `animate` slides it there, for a step of one card.
     */
    suspend fun focusAt(index: Int, visible: Int, animate: Boolean = false) {
        val count = itemCount
        if (count == 0) return
        showAll()
        val i = index.coerceIn(0, count - 1)
        // Set first, so a key pressed again while the row slides counts from here.
        focusIndex = i
        if (!wholeInView(i)) {
            val first = Home.railOffset(i, list.firstVisibleItemIndex, visible.coerceAtLeast(1), count)
            if (animate) list.animateScrollToItem(first) else list.scrollToItem(first)
        }
        val target = requester(keyAt(i) ?: return)
        // The card may not be composed until the next frames.
        repeat(20) {
            if (tryFocus(target)) return
            withFrameNanos { }
        }
    }
}

/** A rail's height: title line, cards, caption line. */
fun railHeight(kind: CardKind): Dp = ServiceCardMetrics.Header + ServiceCardMetrics.height(kind) + ServiceCardMetrics.Caption

@Composable
fun ServiceRail(
    state: ServiceRailState,
    title: String,
    kind: CardKind,
    numbered: Boolean,
    viewWidth: Dp,
    onSelect: (RailCard) -> Unit,
    onPlay: (RailCard) -> Unit,
    onMenu: (RailCard) -> Unit,
    onSeeAll: () -> Unit,
    modifier: Modifier = Modifier,
    defaultFocus: Boolean = false,
    rowWidth: Dp = viewWidth,
) {
    val look = LocalServiceLook.current
    val colors = Tsr.colors
    val context = androidx.compose.ui.platform.LocalContext.current
    val scope = rememberCoroutineScope()
    val m = ServiceCardMetrics
    val itemW = m.width(kind) + if (numbered) m.RankW else 0.dp
    val visible = Home.visibleCount(viewWidth.value.toInt(), itemW.value.toInt(), (itemW + m.Gap).value.toInt())
    state.visible = visible
    state.viewPx = with(LocalDensity.current) { viewWidth.roundToPx() }
    val minimalScroll = rememberMinimalScroll(m.Bleed)
    val cards = state.cards
    // Read through derived states, so a reveal step recomposes only what it reveals: the rail
    // once, its title line once, and each card once, never the cards already there.
    val composed by remember(state) { derivedStateOf { state.shown >= 0 } }
    val headed by remember(state) { derivedStateOf { state.shown > 0 } }
    if (!composed) return
    Column(
        modifier
            .width(rowWidth)
            .onFocusChanged {
                state.hasFocus = it.hasFocus
                if (it.hasFocus) state.showAll()
            }
            .onKeys { key ->
                state.showAll()
                val index = state.focusIndex
                when {
                    // Both ends stop the D-pad: nothing wraps, and nothing beside the rail takes focus.
                    key.isRightKey && index >= state.itemCount - 1 -> true
                    key.isLeftKey && index <= 0 -> true
                    // A numbered rail moves by whole items: the plain focus move scrolls only as far
                    // as the card, which left the rank numeral before the first card cut at the edge.
                    numbered && (key.isRightKey || key.isLeftKey) -> {
                        val target = if (key.isRightKey) index + 1 else index - 1
                        if (state.wholeInView(target)) {
                            false
                        } else {
                            scope.launch { state.focusAt(target, visible, animate = true) }
                            true
                        }
                    }
                    key.isRightKey || key.isLeftKey -> false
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
        // Not shown yet: the title line keeps its room and waits for the first card.
        if (!headed) Spacer(Modifier.width(viewWidth).height(m.Header))
        else Row(Modifier.width(viewWidth).height(m.Header)) {
            val heading = (look?.title() ?: Tsr.type.title)
            Text(
                look.cased(TextPart.HEADING, title),
                Modifier.weight(1f, fill = false).alignByBaseline(),
                style = look.tracked(TextPart.HEADING, heading),
                color = colors.fg,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            if (state.count > 0) {
                Spacer(Modifier.width(10.dp))
                Text(
                    StreamingText.titleCount(context, state.count),
                    Modifier.alignByBaseline(),
                    style = Tsr.type.caption,
                    color = colors.fgSubtle,
                    maxLines = 1,
                )
            }
        }
        // A numbered rail scrolls only as far as a card needs (and by whole items through focusAt):
        // the TV's default keeps the focused card a third of the way in, which left the item before
        // it, rank numeral first, cut at the left edge.
        CompositionLocalProvider(LocalBringIntoViewSpec provides if (numbered) minimalScroll else LocalBringIntoViewSpec.current) {
            LazyRow(
                Modifier
                    // The row starts Bleed left of the rail and its first card Bleed in: room to grow and glow.
                    .layout { measurable, constraints ->
                        val bleed = m.Bleed.roundToPx()
                        val placeable = measurable.measure(constraints.copy(minWidth = constraints.maxWidth + bleed, maxWidth = constraints.maxWidth + bleed))
                        layout(constraints.maxWidth, placeable.height) { placeable.place(-bleed, 0) }
                    }
                    .height(m.height(kind) + m.Caption),
                state = state.list,
                horizontalArrangement = Arrangement.spacedBy(m.Gap),
                contentPadding = PaddingValues(start = m.Bleed, end = (rowWidth - viewWidth).coerceAtLeast(0.dp) + m.Bleed),
            ) {
                itemsIndexed(cards, key = { _, card -> card.key }) { index, card ->
                    val facet = card.facet
                    Revealed(state, index, if (facet != null || kind == CardKind.WIDE) m.WideW else m.PosterW, kind, numbered && facet == null) {
                        val place = Modifier.focusRequester(state.requester(card.key)).defaultFocus(defaultFocus && index == 0)
                        val onFocus = { f: Boolean -> if (f) state.focusIndex = index }
                        val rank = if (numbered) index + 1 else null
                        when {
                            facet != null -> BrandTile(facet, onClick = { onSelect(card) }, onFocus = onFocus, modifier = place)
                            kind == CardKind.WIDE -> ServiceWideCard(card, { onSelect(card) }, { onMenu(card) }, onFocus, place, rank)
                            else -> ServicePosterCard(card, { onSelect(card) }, { onMenu(card) }, onFocus, place, rank)
                        }
                    }
                }
                if (state.more) {
                    item(key = SEE_ALL_KEY) {
                        val index = cards.size
                        Revealed(state, index, m.width(kind), kind, numbered) {
                            Row {
                                // A numbered rail keeps its rhythm: the tile sits where the next rank would be.
                                if (numbered) Spacer(Modifier.width(m.RankW))
                                SeeAllTile(
                                    kind,
                                    onClick = onSeeAll,
                                    onFocus = { if (it) state.focusIndex = index },
                                    modifier = Modifier.focusRequester(state.requester(SEE_ALL_KEY)),
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

/**
 * Item `index` of a rail: `content` once the rail's reveal has reached it, until then an empty box
 * of the item's exact size (`width` plus the rank's room when `ranked`, the card and its caption
 * line), so nothing moves when the card arrives.
 */
@Composable
private fun Revealed(state: ServiceRailState, index: Int, width: Dp, kind: CardKind, ranked: Boolean, content: @Composable () -> Unit) {
    val shown by remember(state, index) { derivedStateOf { index - state.revealFrom < state.shown } }
    if (shown) {
        content()
    } else {
        val m = ServiceCardMetrics
        Spacer(Modifier.width(width + if (ranked) m.RankW else 0.dp).height(m.height(kind) + m.Caption))
    }
}
