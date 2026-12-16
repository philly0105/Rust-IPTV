// What the three VOD screens share (the Roku channel's VodUi.brs and the wording helpers of
// VodLogic.brs): play requests, toasts, the parental PIN prompt, labels, moving focus to an item
// of a lazy list, and how far a list scrolls for the focused item.
package com.philly.tsrustiptv.tv.ui.vod

import android.content.Context
import androidx.compose.foundation.gestures.BringIntoViewSpec
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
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
fun Modifier.focusWhen(wanted: Boolean, done: () -> Unit): Modifier = composed {
    val requester = remember { FocusRequester() }
    val finished by rememberUpdatedState(done)
    val layer = LocalFocusLayer.current
    if (wanted) {
        LaunchedEffect(Unit) {
            // After the frame that placed it.
            withFrameNanos { }
            if ((layer as? ScreenEntry)?.railOpen != true) {
                try {
                    requester.requestFocus()
                } catch (e: IllegalStateException) {
                    // Gone again.
                }
            }
            finished()
        }
    }
    focusRequester(requester)
}

/**
 * Scrolls a list only as far as it takes to show the focused item with `margin` to spare, room for
 * a card that grows on focus. On a TV the default keeps the focused item a third of the way in,
 * which leaves part rows above and below in the two-row poster grid; with this the grid shows
 * whole rows and a page is two of them.
 */
@Composable
fun rememberMinimalScroll(margin: Dp): BringIntoViewSpec {
    val px = with(LocalDensity.current) { margin.toPx() }
    return remember(px) {
        object : BringIntoViewSpec {
            override fun calculateScrollDistance(offset: Float, size: Float, containerSize: Float): Float =
                super.calculateScrollDistance(offset - px, size + px * 2, containerSize)
        }
    }
}
