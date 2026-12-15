// A movie's page (the Roku channel's MovieDetailScreen): backdrop under a scrim, poster, title,
// year, duration, rating, genre, plot, cast and director, and the buttons Play / Resume (with the
// position), Play from start, My List and Mark watched in one row. The details come from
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
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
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
import com.philly.tsrustiptv.tv.ui.isDownKey
import com.philly.tsrustiptv.tv.ui.isMenuKey
import com.philly.tsrustiptv.tv.ui.isPlayKey
import com.philly.tsrustiptv.tv.ui.isRepeat
import com.philly.tsrustiptv.tv.ui.isUpKey
import com.philly.tsrustiptv.tv.ui.onKeys
import com.philly.tsrustiptv.tv.ui.widgets.ActionButton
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

    fun toggleMyList() = toastMyList(nav, context, app.store.toggleMyList(movieRef, movie.name))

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
        nav.menu(movie.name, items) { id ->
            when (id) {
                "play" -> play(resumeAt)
                "start" -> play(0, fromStart = true)
                "mylist" -> toggleMyList()
                "watched" -> toggleWatched()
            }
        }
    }

    ScreenHints(
        Hint(stringResource(R.string.hint_ok), stringResource(R.string.hint_select)),
        Hint(stringResource(R.string.hint_play), stringResource(R.string.vod_play)),
        Hint(stringResource(R.string.hint_options), stringResource(R.string.vod_options)),
        Hint(stringResource(R.string.hint_back), stringResource(R.string.common_back)),
    )

    LaunchedEffect(Unit) {
        if (!revealed) askPin(nav, context, movie.name, onCancel = { nav.close() }) { revealed = true }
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
        VodBackdrop(details?.backdrop?.ifEmpty { null } ?: poster)
        if (!revealed) return@Box

        Row(Modifier.padding(start = Tsr.layout.safeX, top = 60.dp, end = Tsr.layout.safeX)) {
            PosterArt(movie.name, poster, Modifier.size(150.dp, 225.dp), initialsStyle = Tsr.type.display)
            Spacer(Modifier.width(30.dp))
            Column {
                Text(movie.name, style = Tsr.type.display, color = colors.fg, maxLines = 2, overflow = TextOverflow.Ellipsis)
                val meta = Vod.metaLine(details?.year?.ifEmpty { null } ?: movie.year, details?.rating?.ifEmpty { null } ?: movie.rating, details?.duration ?: 0)
                if (meta.isNotEmpty()) Text(meta, Modifier.padding(top = 6.dp), style = Tsr.type.body, color = colors.fgMuted)
                if (details != null && details.genre.isNotEmpty()) Text(details.genre, Modifier.padding(top = 4.dp), style = Tsr.type.body, color = colors.fgSubtle, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Spacer(Modifier.height(14.dp))
                Column(Modifier.width(560.dp)) {
                    when {
                        loading -> VodSkeleton(listOf(530.dp, 500.dp, 540.dp, 320.dp), Modifier.padding(top = 3.dp))
                        infoError.isNotEmpty() -> Text(infoError, style = Tsr.type.body, color = colors.fg)
                        details != null -> {
                            Text(details.plot, style = Tsr.type.body, color = colors.fg, maxLines = 5, overflow = TextOverflow.Ellipsis)
                            val credits = listOfNotNull(
                                details.cast.ifEmpty { null }?.let { stringResource(R.string.vod_cast, it) },
                                details.director.ifEmpty { null }?.let { stringResource(R.string.vod_director, it) },
                            )
                            for (line in credits) {
                                Text(line, Modifier.padding(top = if (line === credits[0]) 10.dp else 0.dp), style = Tsr.type.caption, color = colors.fgMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            }
                        }
                    }
                }
            }
        }

        Column(Modifier.offset(Tsr.layout.safeX, 400.dp)) {
            Row(
                Modifier.onKeys { key ->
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
                    playLabel, { play(resumeAt) }, Modifier.defaultFocus().focusWhen(focusPlay) { focusPlay = false },
                    icon = R.drawable.ic_play, onMenu = { showOptions() },
                )
                if (resumeAt > 0) ActionButton(startLabel, { play(0, fromStart = true) }, Modifier.onFocusChanged { startFocused = it.isFocused }, onMenu = { showOptions() })
                ActionButton(
                    stringResource(if (inMyList) R.string.vod_in_my_list else R.string.vod_add_my_list), { toggleMyList() },
                    icon = if (inMyList) R.drawable.ic_check else R.drawable.ic_library, onMenu = { showOptions() },
                )
                ActionButton(watchedLabel, { toggleWatched() }, icon = R.drawable.ic_check, onMenu = { showOptions() })
                if (infoError.isNotEmpty()) {
                    ActionButton(
                        stringResource(R.string.common_retry),
                        {
                            focusPlay = true
                            attempt++
                        },
                        onMenu = { showOptions() },
                    )
                }
            }
            if (resumeAt > 0) {
                val duration = position?.d ?: 0
                Row(Modifier.padding(top = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                    ProgressBar(fraction(resumeAt, duration).toFloat(), Modifier.width(240.dp))
                    if (duration > resumeAt) {
                        Spacer(Modifier.width(10.dp))
                        Text(stringResource(R.string.vod_left_of, durationText((duration - resumeAt).toLong())), style = Tsr.type.caption, color = colors.fgMuted)
                    }
                }
            }
        }
    }
}
