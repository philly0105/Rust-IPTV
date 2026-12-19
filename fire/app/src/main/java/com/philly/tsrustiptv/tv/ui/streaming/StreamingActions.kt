// What Select, Play and Menu do on a title of a service screen or its See all grid. A locked title
// asks for the PIN before anything else, and the PIN dialog names nothing (ruling 4). Then the
// title's copy is resolved from the cache (no provider request) and the movie or series page opens
// in the service's look, or the player starts. A copy the cache no longer holds toasts and makes
// the screen reload.
package com.philly.tsrustiptv.tv.ui.streaming

import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.platform.LocalContext
import com.philly.tsrustiptv.core.CatalogItem
import com.philly.tsrustiptv.core.ErrorCode
import com.philly.tsrustiptv.core.Home
import com.philly.tsrustiptv.core.HomeEntry
import com.philly.tsrustiptv.core.HomeResolver
import com.philly.tsrustiptv.core.Kind
import com.philly.tsrustiptv.core.Movie
import com.philly.tsrustiptv.core.MovieInfo
import com.philly.tsrustiptv.core.Outcome
import com.philly.tsrustiptv.core.Resolved
import com.philly.tsrustiptv.core.SavedTitle
import com.philly.tsrustiptv.core.Series
import com.philly.tsrustiptv.core.ServiceId
import com.philly.tsrustiptv.core.StreamingTitle
import com.philly.tsrustiptv.core.TitleCopy
import com.philly.tsrustiptv.core.Vod
import com.philly.tsrustiptv.core.parseRef
import com.philly.tsrustiptv.tv.App
import com.philly.tsrustiptv.tv.R
import com.philly.tsrustiptv.tv.ui.LocalNav
import com.philly.tsrustiptv.tv.ui.Navigator
import com.philly.tsrustiptv.tv.ui.Route
import com.philly.tsrustiptv.tv.ui.ToastKind
import com.philly.tsrustiptv.tv.ui.errorText
import com.philly.tsrustiptv.tv.ui.home.HomeActions
import com.philly.tsrustiptv.tv.ui.settings.unlockWithPin
import com.philly.tsrustiptv.tv.ui.vod.toRequest
import com.philly.tsrustiptv.tv.ui.vod.toastWatched
import com.philly.tsrustiptv.tv.ui.widgets.MenuItem
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.launch

/** Opening, playing and the menu of a title on a service screen (contract C section 5). */
class StreamingActions(
    private val app: App,
    private val nav: Navigator,
    private val context: Context,
    private val service: ServiceId,
    /** Called when a title no longer resolves, so the screen reloads. */
    private val onGone: () -> Unit,
    /** Where resolving runs: the screen's scope, so leaving the screen cancels it. */
    private val scope: CoroutineScope = MainScope(),
) {
    /**
     * The action still resolving. A second Select while the cache is read would push the page
     * twice, so it is ignored until the first one ends.
     */
    private var running: Job? = null

    /**
     * PIN first when title.locked, then resolve and push the title page in the service's look.
     * A locked title carries name "", so after the PIN the page shows the resolved item's name.
     */
    fun open(title: StreamingTitle) = gated(title.copy, title.locked) { unlocked ->
        val item = resolveOrGone(title.copy) ?: return@gated
        push(title.copy, item, unlocked, title.name)
    }

    /** A movie plays from its resume point (PIN and resolve first); a series opens. */
    fun play(title: StreamingTitle) {
        if (title.kind != Kind.MOVIE) {
            open(title)
            return
        }
        gated(title.copy, title.locked) { _ ->
            val movie = resolveOrGone(title.copy) as? Movie ?: return@gated
            val ref = title.copy.ref
            val position = app.store.position(ref)
            val start = if (!app.store.isWatched(ref) && Vod.isResumable(position)) position?.p ?: 0 else 0
            playMovie(title.copy, movie, start)
        }
    }

    /**
     * Continue watching. PIN first when the title is locked. A movie entry plays from its saved
     * position; an episode entry resolves through the series' cached info and plays as Home's
     * resume does, or opens the series page when that info is not cached.
     */
    fun resume(saved: SavedTitle) {
        val copy = saved.title.copy
        val entryRef = parseRef(saved.entry.r)
        gated(copy, saved.title.locked) { unlocked ->
            if (entryRef?.kind != Kind.EPISODE) {
                val movie = resolveOrGone(copy) as? Movie ?: return@gated
                playMovie(copy, movie, saved.entry.p ?: 0)
                return@gated
            }
            val res = HomeResolver(app.catalog, app.cache).resolveEpisode(HomeEntry(saved.entry))
            val actions = HomeActions(app, nav, context)
            val card = actions.home.cards(Home.RESUME, listOf(Resolved(saved.entry, res)), 1).firstOrNull()
            when {
                card != null && card.episode != null -> if (stillHere()) actions.act(card, "resume", emptyList())
                // The series info isn't cached, or the episode left it: the series page lists what is there.
                else -> {
                    val series = res?.series ?: resolveOrGone(copy) as? Series ?: return@gated
                    push(copy, series, unlocked, saved.title.name)
                }
            }
        }
    }

    /**
     * Details, Play (movies), My List add or remove, Mark watched or unwatched, and "See all in
     * <row>" when `onSeeAll` is set. A locked title's menu is titled "Locked", and every choice
     * but See all asks for the PIN first.
     */
    fun menu(title: StreamingTitle, rowTitle: String?, onSeeAll: (() -> Unit)?) {
        val ref = title.copy.ref
        val inMyList = app.store.inMyList(ref)
        val watched = app.store.isWatched(ref)
        val items = listOfNotNull(
            MenuItem("details", context.getString(R.string.streaming_menu_details)),
            // A series plays from its page: Play would do what Details does.
            if (title.kind == Kind.MOVIE) MenuItem("play", context.getString(R.string.streaming_menu_play)) else null,
            MenuItem(
                "mylist",
                context.getString(if (inMyList) R.string.streaming_menu_mylist_remove else R.string.streaming_menu_mylist_add),
            ),
            MenuItem(
                "watched",
                context.getString(if (watched) R.string.streaming_menu_unwatched else R.string.streaming_menu_watched),
            ),
            if (onSeeAll != null && !rowTitle.isNullOrEmpty()) {
                MenuItem("seeAll", context.getString(R.string.streaming_menu_see_all, rowTitle))
            } else {
                null
            },
        )
        val heading = if (title.locked) context.getString(R.string.streaming_locked) else title.name
        nav.menu(heading, items) { id ->
            when (id) {
                "details" -> open(title)
                "play" -> play(title)
                "mylist" -> toggleMyList(title)
                "watched" -> gated(title.copy, title.locked) { _ ->
                    // Read again: the store may have changed while the PIN dialog was open.
                    val on = !app.store.isWatched(ref)
                    app.store.setWatched(ref, on)
                    toastWatched(nav, context, on)
                }
                "seeAll" -> onSeeAll?.invoke()
            }
        }
    }

    /**
     * PIN first when locked; then My List add or remove and a toast. The saved name is the shown
     * name, or for a locked title the resolved item's own name, read only after the PIN.
     */
    fun toggleMyList(title: StreamingTitle) = gated(title.copy, title.locked) { _ ->
        val name = title.name.ifEmpty {
            (resolveOrGone(title.copy) ?: return@gated).name
        }
        if (app.store.toggleMyList(title.copy.ref, name)) {
            nav.toast(context.getString(R.string.streaming_toast_mylist_added), ToastKind.Success)
        } else {
            nav.toast(context.getString(R.string.streaming_toast_mylist_removed))
        }
    }

    // ---- helpers -------------------------------------------------------------------------------

    /**
     * Runs `action` once the title may be seen: at once when nothing locks it, else after the
     * PIN. The PIN dialog shows no name. `locked` comes from the index; the parental check here
     * also catches a lock added since the screen last loaded, so the page never asks for the PIN
     * itself with the title's name in its prompt. `action` gets whether the PIN was asked here.
     */
    private fun gated(copy: TitleCopy, locked: Boolean, action: suspend (unlocked: Boolean) -> Unit) {
        if (running?.isActive == true) return
        val needsPin = locked || app.parental.needsPin(copy.ref, copy.groupName)
        if (!needsPin) {
            launch(false, action)
            return
        }
        unlockWithPin(nav, context) { launch(true, action) }
    }

    private fun launch(unlocked: Boolean, action: suspend (unlocked: Boolean) -> Unit) {
        val origin = nav.top
        running = scope.launch {
            // The screen that asked must still be on top, with nothing playing over it.
            if (nav.top !== origin) return@launch
            action(unlocked)
        }
    }

    /** True while the screen that asked is on top and the player is closed. */
    private fun stillHere(): Boolean = nav.playing == null && (nav.top?.route).let { it is Route.Service || it is Route.ServiceGrid }

    /** The cached item behind `copy`, or null after the gone toast and a reload. */
    private suspend fun resolveOrGone(copy: TitleCopy): CatalogItem? {
        val item = try {
            app.streaming.resolve(copy)
        } catch (e: Exception) {
            // A cache file that can't be read counts as gone; the reload shows what is left.
            null
        }
        val fits = when (copy.kind) {
            Kind.MOVIE -> item is Movie
            Kind.SERIES -> item is Series
            else -> false
        }
        if (item != null && fits) return item
        if (stillHere()) {
            nav.toast(context.getString(R.string.streaming_title_gone), ToastKind.Error)
            onGone()
        }
        return null
    }

    /** The title page in the service's look. `shownName` is the card's cleaned name ("" when locked). */
    private fun push(copy: TitleCopy, item: CatalogItem, unlocked: Boolean, shownName: String) {
        if (!stillHere()) return
        val group = copy.groupName.ifEmpty { null }
        val shown = shownName.ifEmpty { null }
        when (item) {
            is Movie -> nav.push(Route.MovieDetail(copy.sourceId, item, group, unlocked, lookId = service.id, shownName = shown))
            is Series -> nav.push(Route.SeriesDetail(copy.sourceId, item, group, unlocked, lookId = service.id, shownName = shown))
            else -> Unit
        }
    }

    /**
     * Starts the player for a movie. An Xtream movie listed without a container plays only once its
     * details name one, as on its page: Play is a user action, so that one request is allowed.
     */
    private suspend fun playMovie(copy: TitleCopy, movie: Movie, start: Int) {
        var info: MovieInfo? = null
        if (movie.ext.isEmpty() && movie.url == null) {
            when (val out = app.catalog.movieInfo(copy.sourceId, movie.id)) {
                is Outcome.Ok -> info = out.data
                is Outcome.Err -> {
                    if (out.code != ErrorCode.CANCELLED && stillHere()) {
                        nav.toast(errorText(context, out), ToastKind.Error)
                    }
                    return
                }
            }
        }
        if (!stillHere()) return
        nav.play(Vod.movieRequest(copy.sourceId, movie, info, start).toRequest(copy.groupName))
    }
}

@Composable
fun rememberStreamingActions(service: ServiceId, onGone: () -> Unit): StreamingActions {
    val nav = LocalNav.current
    val context = LocalContext.current
    val gone = rememberUpdatedState(onGone)
    val scope = rememberCoroutineScope()
    return remember(service, nav, scope) { StreamingActions(App.get(), nav, context, service, { gone.value() }, scope) }
}
