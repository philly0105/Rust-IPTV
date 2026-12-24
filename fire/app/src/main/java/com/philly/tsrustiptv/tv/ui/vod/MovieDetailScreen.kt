// A movie's page (the Roku channel's MovieDetailScreen): the backdrop full bleed under its scrims,
// poster, title, the facts as chips (year, length, rating, genres), plot, cast and director, and
// right under them the buttons Play / Resume (with the position and a progress bar), Play from
// start, My List and Mark watched in one row. The details come from
// `Catalog.movieInfo` with a skeleton while they load; Play works before they arrive, except for
// a movie listed without a container, which waits for them. A locked title asks for the PIN
// first. Resume point, My List and watched follow the Store, so they are right after the player.
package com.philly.tsrustiptv.tv.ui.vod

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.tv.material3.Text
import com.philly.tsrustiptv.core.ErrorCode
import com.philly.tsrustiptv.core.Kind
import com.philly.tsrustiptv.core.MovieInfo
import com.philly.tsrustiptv.core.Outcome
import com.philly.tsrustiptv.core.Vod
import com.philly.tsrustiptv.core.durationText
import com.philly.tsrustiptv.core.fraction
import com.philly.tsrustiptv.core.positionText
import com.philly.tsrustiptv.core.ref
import com.philly.tsrustiptv.tv.App
import com.philly.tsrustiptv.tv.R
import com.philly.tsrustiptv.tv.ui.Hint
import com.philly.tsrustiptv.tv.ui.LocalNav
import com.philly.tsrustiptv.tv.ui.Route
import com.philly.tsrustiptv.tv.ui.ScreenHints
import com.philly.tsrustiptv.tv.ui.Tsr
import com.philly.tsrustiptv.tv.ui.errorText
import com.philly.tsrustiptv.tv.ui.heading
import com.philly.tsrustiptv.tv.ui.isDownKey
import com.philly.tsrustiptv.tv.ui.isMenuKey
import com.philly.tsrustiptv.tv.ui.isPlayKey
import com.philly.tsrustiptv.tv.ui.isRepeat
import com.philly.tsrustiptv.tv.ui.isUpKey
import com.philly.tsrustiptv.tv.ui.onKeys
import com.philly.tsrustiptv.tv.ui.streaming.look.LocalServiceLook
import com.philly.tsrustiptv.tv.ui.streaming.look.TextPart
import com.philly.tsrustiptv.tv.ui.streaming.look.rememberButtonTracking
import com.philly.tsrustiptv.tv.ui.streaming.look.cased
import com.philly.tsrustiptv.tv.ui.widgets.ActionButton
import com.philly.tsrustiptv.tv.ui.widgets.Art
import com.philly.tsrustiptv.tv.ui.widgets.ArtKind
import com.philly.tsrustiptv.tv.ui.widgets.HeroArt
import com.philly.tsrustiptv.tv.ui.widgets.MenuItem
import com.philly.tsrustiptv.tv.ui.widgets.ProgressBar
import com.philly.tsrustiptv.tv.ui.widgets.defaultFocus

@Composable
fun MovieDetailScreen(params: Route.MovieDetail) {
    val app = App.get()
    val nav = LocalNav.current
    val context = LocalContext.current
    val colors = Tsr.colors
    val sourceId = params.sourceId
    val movie = params.item
    val groupName = params.groupName ?: ""
    // A card of a service screen shows the cleaned name; the page keeps it (the player keeps the
    // provider's name).
    val title = params.shownName ?: movie.name
    // From a service screen nothing of a locked title shows before the PIN, not even its name.
    val fromService = params.lookId != null
    // The service's look, null from Movies. The title and the buttons take its type exactly as the
    // featured title and buttons of the service page do, so the two pages read as one.
    val look = LocalServiceLook.current
    // One tracking for the row of buttons: they drop it together if a label would be cut.
    val tracking = look.rememberButtonTracking()
    val movieRef = remember { ref(sourceId, Kind.MOVIE, movie.id) }

    var revealed by remember { mutableStateOf(params.unlocked || !app.parental.needsPin(movieRef, groupName)) }
    var info by remember { mutableStateOf<MovieInfo?>(null) }
    var infoError by remember { mutableStateOf("") }
    var loading by remember { mutableStateOf(false) }
    var attempt by remember { mutableIntStateOf(0) }
    // Play was pressed on a movie whose container only the details know: the start position.
    var waitingToPlay by remember { mutableStateOf<Int?>(null) }
    var waitingFromStart by remember { mutableStateOf(false) }
    // Focus goes back to Play when the button that has it goes away (Try again while loading,
    // Play from start once the movie is watched).
    var focusPlay by remember { mutableStateOf(false) }
    var startFocused by remember { mutableStateOf(false) }

    // Resume point, My List and watched, from the Store.
    val change by app.store.changes.collectAsState()
    val watched = remember(change) { app.store.isWatched(movieRef) }
    val inMyList = remember(change) { app.store.inMyList(movieRef) }
    val position = remember(change) { app.store.position(movieRef) }
    val resumeAt = if (!watched && Vod.isResumable(position)) position?.p ?: 0 else 0

    fun start(startAt: Int, fromStart: Boolean) {
        nav.play(Vod.movieRequest(sourceId, movie, info, startAt, fromStart).toRequest(groupName))
    }

    /** `fromStart`: the person asked for the beginning (Play from start). */
    fun play(startAt: Int, fromStart: Boolean = false) {
        if (movie.ext.isEmpty() && info == null && loading) {
            waitingToPlay = startAt
            waitingFromStart = fromStart
        } else {
            start(startAt, fromStart)
        }
    }

    fun toggleMyList() = toastMyList(nav, context, app.store.toggleMyList(movieRef, title))

    fun toggleWatched() {
        if (!watched && startFocused) focusPlay = true
        app.store.setWatched(movieRef, !watched)
        toastWatched(nav, context, !watched)
    }

    val playLabel = if (resumeAt > 0) stringResource(R.string.vod_resume_at, positionText(resumeAt.toLong())) else stringResource(R.string.vod_play)
    val startLabel = stringResource(R.string.vod_play_from_start)
    val watchedLabel = stringResource(if (watched) R.string.vod_mark_unwatched else R.string.vod_mark_watched)

    fun showOptions() {
        val items = listOfNotNull(
            MenuItem("play", playLabel),
            if (resumeAt > 0) MenuItem("start", startLabel) else null,
            MenuItem("mylist", context.getString(if (inMyList) R.string.vod_remove_my_list else R.string.vod_add_my_list)),
            MenuItem("watched", watchedLabel),
        )
        nav.menu(title, items) { id ->
            when (id) {
                "play" -> play(resumeAt)
                "start" -> play(0, fromStart = true)
                "mylist" -> toggleMyList()
                "watched" -> toggleWatched()
            }
        }
    }

    ScreenHints(
        Hint(stringResource(R.string.hint_play), stringResource(if (resumeAt > 0) R.string.vod_resume else R.string.vod_play)),
        Hint(stringResource(R.string.hint_options), stringResource(R.string.vod_options)),
        Hint(stringResource(R.string.hint_back), stringResource(R.string.hint_close)),
    )

    LaunchedEffect(Unit) {
        if (!revealed) askPin(nav, context, if (fromService) "" else movie.name, onCancel = { nav.close() }) { revealed = true }
    }

    LaunchedEffect(revealed, attempt) {
        if (!revealed) return@LaunchedEffect
        loading = true
        infoError = ""
        when (val out = app.catalog.movieInfo(sourceId, movie.id)) {
            is Outcome.Ok -> info = out.data
            is Outcome.Err -> if (out.code != ErrorCode.CANCELLED) infoError = context.getString(R.string.vod_info_failed) + " " + errorText(context, out)
        }
        loading = false
        waitingToPlay?.let {
            waitingToPlay = null
            start(it, waitingFromStart)
        }
    }

    val details = info
    val poster = movie.poster.ifEmpty { details?.poster ?: "" }
    Box(Modifier.fillMaxSize()) {
        // The app's own page is the picture with the words on its foot; one in a service's look keeps
        // that look: its poster beside the words, over the backdrop in its colours.
        val backdrop = details?.backdrop?.ifEmpty { null }
        if (revealed || !fromService) {
            if (look != null) {
                VodBackdrop(backdrop ?: poster)
            } else if (!loading || backdrop != null) {
                HeroArt(if (backdrop != null) Art(backdrop, title) else Art(poster, title, ArtKind.POSTER), Tsr.layout.screenH, reach = 0.86f)
            }
        }
        if (!revealed) return@Box

        // The text, then the buttons right under it: from the top beside a poster, else up from the foot.
        Column(
            if (look != null) {
                Modifier.padding(start = Tsr.layout.safeX, top = 40.dp, end = Tsr.layout.safeX)
            } else {
                Modifier.align(Alignment.BottomStart).padding(start = Tsr.layout.safeX, end = Tsr.layout.safeX, bottom = Tsr.layout.screenH - 478.dp)
            },
        ) {
            Row {
                if (look != null) {
                    PosterArt(title, poster, Modifier.size(140.dp, 210.dp), initialsStyle = Tsr.look.heading(Tsr.type.display))
                    Spacer(Modifier.width(28.dp))
                }
                Column(Modifier.weight(1f)) {
                    Text(
                        look.cased(TextPart.TITLE, title), if (look != null) Modifier else Modifier.widthIn(max = 760.dp),
                        style = look?.display() ?: Tsr.type.bill(title, 1.12f), color = colors.fg, maxLines = 2, overflow = TextOverflow.Ellipsis,
                    )
                    val year = Vod.yearOf(details?.year?.ifEmpty { null } ?: movie.year)
                    val length = details?.duration ?: 0
                    VodChips(
                        facts = listOfNotNull(
                            if (year > 0) year.toString() else null,
                            if (length > 0) durationText(length.toLong()) else null,
                        ),
                        rating = Vod.ratingText(details?.rating?.ifEmpty { null } ?: movie.rating),
                        genres = genreList(details?.genre ?: ""),
                        modifier = Modifier.padding(top = 10.dp),
                    )
                    Column(Modifier.padding(top = 14.dp).widthIn(max = 600.dp)) {
                        when {
                            loading -> VodSkeleton(listOf(560.dp, 530.dp, 570.dp, 320.dp), Modifier.padding(top = 4.dp))
                            infoError.isNotEmpty() -> Text(infoError, style = Tsr.type.body, color = colors.fg)
                            details != null -> {
                                if (details.plot.isNotEmpty()) Text(details.plot, style = Tsr.type.body, color = colors.fg, maxLines = 4, overflow = TextOverflow.Ellipsis)
                                Credit(stringResource(R.string.vod_cast_label), details.cast, Modifier.padding(top = 10.dp))
                                Credit(stringResource(R.string.vod_director_label), details.director, Modifier.padding(top = 2.dp))
                            }
                        }
                    }
                }
            }

            Row(
                Modifier
                    .padding(top = 24.dp)
                    .onKeys { key ->
                        when {
                            key.isPlayKey -> {
                                if (!key.isRepeat) play(resumeAt)
                                true
                            }
                            key.isMenuKey -> {
                                if (!key.isRepeat) showOptions()
                                true
                            }
                            // One row: nothing above or below.
                            key.isUpKey || key.isDownKey -> true
                            else -> false
                        }
                    },
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                ActionButton(
                    look.cased(TextPart.BUTTON, playLabel), { play(resumeAt) }, Modifier.defaultFocus().focusWhen(focusPlay) { focusPlay = false },
                    icon = R.drawable.ic_play, onMenu = { showOptions() }, primary = true,
                    letterSpacing = tracking.spacing, onLabelCut = tracking::cut,
                )
                if (resumeAt > 0) {
                    ActionButton(
                        look.cased(TextPart.BUTTON, startLabel), { play(0, fromStart = true) }, Modifier.onFocusChanged { startFocused = it.isFocused },
                        onMenu = { showOptions() },
                        letterSpacing = tracking.spacing, onLabelCut = tracking::cut,
                    )
                }
                ActionButton(
                    look.cased(TextPart.BUTTON, stringResource(if (inMyList) R.string.vod_in_my_list else R.string.vod_add_my_list)), { toggleMyList() },
                    icon = if (inMyList) R.drawable.ic_check else if (look != null) R.drawable.ic_library else R.drawable.ic_plus, onMenu = { showOptions() },
                    letterSpacing = tracking.spacing, onLabelCut = tracking::cut,
                )
                ActionButton(
                    look.cased(TextPart.BUTTON, watchedLabel), { toggleWatched() }, icon = R.drawable.ic_check, onMenu = { showOptions() },
                    letterSpacing = tracking.spacing, onLabelCut = tracking::cut,
                )
                if (infoError.isNotEmpty()) {
                    ActionButton(
                        look.cased(TextPart.BUTTON, stringResource(R.string.common_retry)),
                        {
                            focusPlay = true
                            attempt++
                        },
                        onMenu = { showOptions() },
                        letterSpacing = tracking.spacing, onLabelCut = tracking::cut,
                    )
                }
            }
            if (resumeAt > 0) {
                val duration = position?.d ?: 0
                Row(Modifier.padding(top = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                    ProgressBar(fraction(resumeAt, duration).toFloat(), Modifier.width(240.dp), height = 4.dp)
                    if (duration > resumeAt) {
                        Spacer(Modifier.width(12.dp))
                        Text(stringResource(R.string.vod_left_of, durationText((duration - resumeAt).toLong())), style = Tsr.type.caption, color = colors.fgMuted)
                    }
                }
            }
        }
    }
}

/** "Cast  Nicholas Hoult, Zoë Kravitz": the label muted, the names in the text colour; nothing for "". */
@Composable
fun Credit(label: String, names: String, modifier: Modifier = Modifier) {
    if (names.isEmpty()) return
    val colors = Tsr.colors
    Row(modifier) {
        Text(label, style = Tsr.type.caption, fontWeight = FontWeight.Medium, color = colors.fgSubtle, maxLines = 1)
        Spacer(Modifier.width(8.dp))
        Text(names, style = Tsr.type.caption, color = colors.fgMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}
