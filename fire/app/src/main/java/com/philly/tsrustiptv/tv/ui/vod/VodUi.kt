// What the three VOD screens share (the Roku channel's VodUi.brs and the wording helpers of
// VodLogic.brs): play requests, toasts, the parental PIN prompt, labels, moving focus to an item
// of a lazy list, and how far a list scrolls for the focused item.
package com.philly.tsrustiptv.tv.ui.vod

import android.content.Context
import androidx.compose.foundation.gestures.BringIntoViewSpec
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequesterModifierNode
import androidx.compose.ui.focus.requestFocus
import androidx.compose.ui.node.CompositionLocalConsumerModifierNode
import androidx.compose.ui.node.ModifierNodeElement
import androidx.compose.ui.node.currentValueOf
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Dp
import com.philly.tsrustiptv.core.Vod
import com.philly.tsrustiptv.core.VodPlay
import com.philly.tsrustiptv.tv.App
import com.philly.tsrustiptv.tv.R
import com.philly.tsrustiptv.tv.ui.Navigator
import com.philly.tsrustiptv.tv.ui.PlayRequest
import com.philly.tsrustiptv.tv.ui.ScreenEntry
import com.philly.tsrustiptv.tv.ui.ToastKind
import com.philly.tsrustiptv.tv.ui.pinErrorText
import com.philly.tsrustiptv.tv.ui.unlockPromptText
import com.philly.tsrustiptv.tv.ui.widgets.LocalFocusLayer
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

/** The player's request for a movie or episode (`Vod.movieRequest`, `Vod.episodeRequest`). */
fun VodPlay.toRequest(groupName: String = ""): PlayRequest = PlayRequest(
    mode = "vod",
    sourceId = sourceId,
    item = item,
    list = list,
    index = index,
    startPosition = startPosition,
    title = title,
    subtitle = subtitle,
    kind = kind,
    groupName = groupName,
    seriesRef = seriesRef,
    series = series,
    seriesId = series?.id,
    season = season,
    fromStart = fromStart,
)

fun toastMyList(nav: Navigator, context: Context, on: Boolean) {
    if (on) {
        nav.toast(context.getString(R.string.vod_added_my_list), ToastKind.Success)
    } else {
        nav.toast(context.getString(R.string.vod_removed_my_list))
    }
}

fun toastWatched(nav: Navigator, context: Context, on: Boolean) {
    if (on) {
        nav.toast(context.getString(R.string.vod_marked_watched), ToastKind.Success)
    } else {
        nav.toast(context.getString(R.string.vod_marked_unwatched))
    }
}

/** Asks for the parental PIN in front of a locked title; `onOpen` runs once it is right. */
fun askPin(nav: Navigator, context: Context, name: String, onCancel: () -> Unit = {}, onOpen: () -> Unit) {
    val parental = App.get().parental
    nav.pin(context.getString(R.string.par_unlock_title), unlockPromptText(context, name), onCancel = onCancel) { pin ->
        if (parental.checkPin(pin)) {
            onOpen()
            null
        } else {
            pinErrorText(context, parental.pinError())
        }
    }
}

/** "1 title" / "1,234 titles". */
fun titlesText(context: Context, count: Int): String =
    if (count == 1) context.getString(R.string.vod_one_title) else context.getString(R.string.vod_titles, Vod.thousands(count))

fun sortName(context: Context, key: String): String = context.getString(
    when (Vod.sortKey(key)) {
        "name" -> R.string.vod_sort_name
        "year" -> R.string.vod_sort_year
        "rating" -> R.string.vod_sort_rating
        else -> R.string.vod_sort_added
    },
)

/** "2010s", or "All years" for 0. */
fun decadeLabel(context: Context, decade: Int): String =
    if (decade <= 0) context.getString(R.string.vod_all_years) else context.getString(R.string.vod_decade, decade)

/** "Season 2", or "Specials" for season 0. */
fun seasonLabel(context: Context, num: Int): String =
    if (num <= 0) context.getString(R.string.vod_specials) else context.getString(R.string.vod_season, num)

/**
 * Takes focus once when `wanted` turns true, then calls `done`. For the item of a lazy list that
 * should get focus after a jump or a reload: scroll it into view, then set its `wanted`. Goes in
 * front of the modifier that makes the element focusable. A screen that is covered refuses the
 * focus, so a late answer never moves it; while the nav rail holds focus the wish is dropped.
 */
fun Modifier.focusWhen(wanted: Boolean, done: () -> Unit): Modifier = this.then(FocusWhenElement(wanted, done))

/** A modifier node, as the focus modifiers of widgets/FocusRing.kt are: every cell of a grid has one. */
private data class FocusWhenElement(val wanted: Boolean, val done: () -> Unit) : ModifierNodeElement<FocusWhenNode>() {
    override fun create() = FocusWhenNode(wanted, done)

    override fun update(node: FocusWhenNode) = node.update(wanted, done)
}

private class FocusWhenNode(private var wanted: Boolean, private var done: () -> Unit) :
    Modifier.Node(), FocusRequesterModifierNode, CompositionLocalConsumerModifierNode {
    private var wish: Job? = null

    override val shouldAutoInvalidate: Boolean get() = false

    override fun onAttach() {
        if (wanted) take()
    }

    override fun onDetach() {
        wish = null
    }

    fun update(wanted: Boolean, done: () -> Unit) {
        this.done = done
        if (wanted == this.wanted) return
        this.wanted = wanted
        // A wish taken back before its frame came is dropped, without `done`.
        wish?.cancel()
        wish = null
        if (wanted && isAttached) take()
    }

    private fun take() {
        wish = coroutineScope.launch {
            takeWish(
                focus = { if ((currentValueOf(LocalFocusLayer) as? ScreenEntry)?.railOpen != true) requestFocus() },
                done = { done() },
            )
        }
    }
}

/**
 * Takes a wish after the frame that placed its element, then says `done`, which withdraws it: the
 * composition of the next frame tells the node so (`update`), and that cancels this. A wish made
 * again for the same element before that composition (a page key held at the end of a list makes
 * one between two frames) reads there as no change, so nothing tells the node, and the wish would
 * stand untaken for as long as the screen lives: the next wish for that element changes nothing
 * either (Back from the posters did not reach the column), and a new list gives focus to the
 * element at that index by itself. So a wish that still stands a frame after `done` is taken again.
 */
internal suspend fun takeWish(focus: () -> Unit, done: () -> Unit) {
    withFrameNanos { }
    while (true) {
        focus()
        done()
        withFrameNanos { }
    }
}

/**
 * Puts the row with focus at the top of a wall, `margin` below its edge, so every row stands where
 * the first one does, with the next one under it and no half row above.
 */
@Composable
fun rememberRowAtTop(margin: Dp): BringIntoViewSpec {
    val px = with(LocalDensity.current) { margin.toPx() }
    return remember(px) {
        object : BringIntoViewSpec {
            override fun calculateScrollDistance(offset: Float, size: Float, containerSize: Float): Float = offset - px
        }
    }
}

/**
 * Scrolls a list only as far as it takes to show the focused item with `margin` to spare, room for
 * a card that grows on focus (`after` below or past it). On a TV the default keeps the focused item a third of the way in,
 * which leaves part rows above and below in the two-row poster grid; with this the grid shows
 * whole rows and a page is two of them.
 */
@Composable
fun rememberMinimalScroll(margin: Dp, after: Dp = margin): BringIntoViewSpec {
    val px = with(LocalDensity.current) { margin.toPx() }
    val end = with(LocalDensity.current) { after.toPx() }
    return remember(px, end) {
        object : BringIntoViewSpec {
            override fun calculateScrollDistance(offset: Float, size: Float, containerSize: Float): Float =
                super.calculateScrollDistance(offset - px, size + px + end, containerSize)
        }
    }
}
