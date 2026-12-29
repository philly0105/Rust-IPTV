// What HomeScreen, SearchScreen and LibraryScreen share (a port of the Roku HomeCommon.brs):
// opening a card through the navigator (asking for the parental PIN first when it is locked), the
// Menu key's menu and its choices, and the words for what core/Home.kt answers in keys.
package com.philly.tsrustiptv.tv.ui.home

import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalContext
import com.philly.tsrustiptv.core.Channel
import com.philly.tsrustiptv.core.Home
import com.philly.tsrustiptv.core.HomeCard
import com.philly.tsrustiptv.core.HomeLabel
import com.philly.tsrustiptv.core.HomePlay
import com.philly.tsrustiptv.core.HomeWords
import com.philly.tsrustiptv.core.Kind
import com.philly.tsrustiptv.core.Movie
import com.philly.tsrustiptv.core.Series
import com.philly.tsrustiptv.core.Store
import com.philly.tsrustiptv.tv.App
import com.philly.tsrustiptv.tv.R
import com.philly.tsrustiptv.tv.ui.LocalNav
import com.philly.tsrustiptv.tv.ui.Navigator
import com.philly.tsrustiptv.tv.ui.PlayRequest
import com.philly.tsrustiptv.tv.ui.Route
import com.philly.tsrustiptv.tv.ui.ToastKind
import com.philly.tsrustiptv.tv.ui.pinErrorText
import com.philly.tsrustiptv.tv.ui.unlockPromptText
import com.philly.tsrustiptv.tv.ui.widgets.MenuItem

/** The sentences core/Home.kt builds, from the string resources. */
private class ResourceWords(private val context: Context) : HomeWords {
    override fun left(time: String): String = context.getString(R.string.home_left, time)
    override fun resumeAt(time: String): String = context.getString(R.string.home_resume_at, time)
    override fun seasons(count: Int): String =
        if (count == 1) context.getString(R.string.home_season) else context.getString(R.string.home_seasons, count)
    override fun rated(rating: String): String = context.getString(R.string.home_rated, rating)
}

/** The text of an action's label key (HomeLabel). */
fun homeLabel(context: Context, key: String): String = context.getString(
    when (key) {
        HomeLabel.RESUME -> R.string.home_action_resume
        HomeLabel.PLAY -> R.string.home_action_play
        HomeLabel.WATCH -> R.string.home_action_watch
        HomeLabel.EPISODES -> R.string.home_action_episodes
        HomeLabel.SERIES -> R.string.home_action_series
        HomeLabel.START -> R.string.home_action_start
        HomeLabel.ADD_MYLIST -> R.string.home_action_add_my_list
        HomeLabel.REMOVE_MYLIST -> R.string.home_action_remove_my_list
        HomeLabel.ADD_FAV -> R.string.home_action_add_fav
        HomeLabel.REMOVE_FAV -> R.string.home_action_remove_fav
        HomeLabel.REMOVE_RESUME -> R.string.home_action_remove_resume
        HomeLabel.WATCHED -> R.string.home_action_watched
        HomeLabel.REMOVE_HISTORY -> R.string.home_action_remove_history
        HomeLabel.OPEN_LIVE -> R.string.home_action_open_live
        else -> R.string.home_action_details
    },
)

/** A rail's title by its id (Home and Search rails). */
fun railTitle(context: Context, id: String): String = context.getString(
    when (id) {
        Home.UP_NEXT -> R.string.home_rail_up_next
        Home.ON_NOW -> R.string.home_rail_on_now
        Home.RESUME -> R.string.home_rail_resume
        Home.FAV_LIVE -> R.string.home_rail_fav_channels
        Home.HISTORY -> R.string.home_rail_recent_channels
        Home.MYLIST -> R.string.home_rail_my_list
        "recentMovie" -> R.string.home_rail_recent_movies
        "recentSeries" -> R.string.home_rail_recent_series
        "searchMovie" -> R.string.home_search_movies
        "searchSeries" -> R.string.home_search_series
        else -> R.string.home_search_channels
    },
)

private fun HomePlay.toRequest(): PlayRequest = PlayRequest(
    mode = mode, sourceId = sourceId, item = item, list = list, index = index, startPosition = startPosition,
    title = title, subtitle = subtitle, kind = kind, groupName = groupName, groupIndex = groupIndex,
    seriesRef = seriesRef, series = series, seriesId = seriesId, season = season,
    fromStart = fromStart, groupNames = groupNames,
)

/** Runs what a key or a menu choice asks of a card. */
class HomeActions(private val app: App, private val nav: Navigator, private val context: Context) {
    val home = Home(app.store, app.parental, ResourceWords(context))

    /**
     * Opens, plays or toggles (the action ids of core/Home.kt). A locked card asks for the PIN
     * first. `zap` holds the rail's cards, for zapping from a channel.
     */
    fun act(card: HomeCard, action: String, zap: List<HomeCard>) {
        if (!Home.needsGate(action) || !home.isLocked(card)) {
            run(card, action, zap, unlocked = false)
            return
        }
        nav.pin(context.getString(R.string.par_unlock_title), unlockPromptText(context, card.title)) { pin ->
            if (app.parental.checkPin(pin)) {
                run(card, action, zap, unlocked = true)
                null
            } else {
                pinErrorText(context, app.parental.pinError())
            }
        }
    }

    private fun gone() = nav.toast(context.getString(R.string.home_toast_gone), ToastKind.Error)

    private fun run(card: HomeCard, action: String, zap: List<HomeCard>, unlocked: Boolean) {
        val store = app.store
        val group = card.group.ifEmpty { null }
        when (action) {
            "play", "resume", "start" -> when {
                card.kind == Kind.SERIES -> run(card, "details", zap, unlocked)
                card.kind == Kind.EPISODE && card.episode == null -> run(card, "series", zap, unlocked)
                else -> {
                    val request = home.playRequest(card, action, zap)
                    if (request == null) gone() else nav.play(request.toRequest())
                }
            }
            "details" -> when (val item = card.item) {
                is Movie -> nav.push(Route.MovieDetail(card.sourceId, item, group, unlocked))
                is Series -> nav.push(Route.SeriesDetail(card.sourceId, item, group, unlocked))
                is Channel -> run(card, "play", zap, unlocked)
                null -> if (card.kind == Kind.EPISODE) run(card, "series", zap, unlocked) else gone()
            }
            "series" -> {
                val series = card.series
                if (series == null) gone() else nav.push(Route.SeriesDetail(card.sourceId, series, group, unlocked))
            }
            "openLive" -> nav.go(Route.Live(sourceId = card.sourceId, groupId = card.item?.groupId, channelRef = card.key))
            "fav" ->
                if (store.toggleFavorite(card.key, card.title, card.groupIndex)) {
                    nav.toast(context.getString(R.string.home_toast_added_fav), ToastKind.Success)
                } else {
                    nav.toast(context.getString(R.string.home_toast_removed_fav))
                }
            "mylist" ->
                if (store.toggleMyList(card.key, card.title)) {
                    nav.toast(context.getString(R.string.home_toast_added_my_list), ToastKind.Success)
                } else {
                    nav.toast(context.getString(R.string.home_toast_removed_my_list))
                }
            "removeResume" -> {
                store.clearPosition(card.key)
                nav.toast(context.getString(R.string.home_toast_removed))
            }
            "watched" -> {
                store.setWatched(card.key, true)
                store.clearPosition(card.key)
                nav.toast(context.getString(R.string.home_toast_watched), ToastKind.Success)
            }
            "removeHistory" -> {
                store.listRemove(Store.HISTORY, card.key)
                nav.toast(context.getString(R.string.home_toast_removed))
            }
        }
    }

    /**
     * The Menu key's menu for a card: its own entries, then the screen's `extras`. A choice goes
     * to `onChosen` first; when that answers false it runs as an action.
     */
    fun showMenu(card: HomeCard, zap: List<HomeCard>, extras: List<MenuItem> = emptyList(), onChosen: (id: String) -> Boolean = { false }) {
        val items = home.menuItems(card).map { MenuItem(it.id, homeLabel(context, it.label)) } + extras
        nav.menu(card.title, items) { id -> if (!onChosen(id)) act(card, id, zap) }
    }

    /** What Select does on a card, for the hint footer. */
    fun okLabel(card: HomeCard): String = homeLabel(context, Home.okLabel(card))
}

@Composable
fun rememberHomeActions(): HomeActions {
    val nav = LocalNav.current
    val context = LocalContext.current
    return remember(nav, context) { HomeActions(App.get(), nav, context) }
}
