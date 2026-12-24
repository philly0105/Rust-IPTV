// A series' page (the Roku channel's SeriesDetailScreen), top to bottom over its picture: the
// title, the facts (year, seasons, rating, genres), plot and cast; the buttons Resume /
// Play the next episode, My List, Mark season watched; the season pills; a row of episode cards
// (still, number, title, length, resume bar, watched tick) with the focused episode's plot under
// it. The seasons come from `Catalog.seriesInfo` with a skeleton while they load. A locked series
// asks for the PIN first.
//
// Focus areas, top to bottom, Up and Down between them: the button row, the season pills
// (Left/Right switch season) and the episode row (Left/Right, Rewind / Fast forward page). The
// Resume button follows `Vod.resumeTarget`; marks follow the Store, so they are right after the
// player and after every change made here.
package com.philly.tsrustiptv.tv.ui.vod

import androidx.compose.foundation.border
import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.gestures.LocalBringIntoViewSpec
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusDirection
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.tv.material3.Text
import com.philly.tsrustiptv.core.Episode
import com.philly.tsrustiptv.core.ErrorCode
import com.philly.tsrustiptv.core.Kind
import com.philly.tsrustiptv.core.Outcome
import com.philly.tsrustiptv.core.Season
import com.philly.tsrustiptv.core.SeasonEpisode
import com.philly.tsrustiptv.core.SeriesInfo
import com.philly.tsrustiptv.core.Vod
import com.philly.tsrustiptv.core.VodMarks
import com.philly.tsrustiptv.core.durationText
import com.philly.tsrustiptv.core.episodeLabel
import com.philly.tsrustiptv.core.fraction
import com.philly.tsrustiptv.core.pageIndex
import com.philly.tsrustiptv.core.positionText
import com.philly.tsrustiptv.core.ref
import com.philly.tsrustiptv.tv.App
import com.philly.tsrustiptv.tv.R
import com.philly.tsrustiptv.tv.ui.Hint
import com.philly.tsrustiptv.tv.ui.LocalNav
import com.philly.tsrustiptv.tv.ui.LocalScreenActive
import com.philly.tsrustiptv.tv.ui.OnResult
import com.philly.tsrustiptv.tv.ui.PlayerResult
import com.philly.tsrustiptv.tv.ui.Route
import com.philly.tsrustiptv.tv.ui.ScreenHints
import com.philly.tsrustiptv.tv.ui.ToastKind
import com.philly.tsrustiptv.tv.ui.Tsr
import com.philly.tsrustiptv.tv.ui.errorText
import com.philly.tsrustiptv.tv.ui.isChannelDownKey
import com.philly.tsrustiptv.tv.ui.isChannelUpKey
import com.philly.tsrustiptv.tv.ui.isDownKey
import com.philly.tsrustiptv.tv.ui.isFwdKey
import com.philly.tsrustiptv.tv.ui.isLeftKey
import com.philly.tsrustiptv.tv.ui.isMenuKey
import com.philly.tsrustiptv.tv.ui.isPlayKey
import com.philly.tsrustiptv.tv.ui.isRepeat
import com.philly.tsrustiptv.tv.ui.isRewKey
import com.philly.tsrustiptv.tv.ui.isRightKey
import com.philly.tsrustiptv.tv.ui.isUpKey
import com.philly.tsrustiptv.tv.ui.onKeys
import com.philly.tsrustiptv.tv.ui.streaming.look.LocalServiceLook
import com.philly.tsrustiptv.tv.ui.streaming.look.TextPart
import com.philly.tsrustiptv.tv.ui.streaming.look.rememberButtonTracking
import com.philly.tsrustiptv.tv.ui.streaming.look.tracked
import com.philly.tsrustiptv.tv.ui.streaming.look.cased
import com.philly.tsrustiptv.tv.ui.streaming.look.LookLevel
import com.philly.tsrustiptv.tv.ui.widgets.ActionButton
import com.philly.tsrustiptv.tv.ui.widgets.Art
import com.philly.tsrustiptv.tv.ui.widgets.ArtKind
import com.philly.tsrustiptv.tv.ui.widgets.ChipGap
import com.philly.tsrustiptv.tv.ui.widgets.ChipH
import com.philly.tsrustiptv.tv.ui.widgets.EmptyState
import com.philly.tsrustiptv.tv.ui.widgets.FocusBox
import com.philly.tsrustiptv.tv.ui.widgets.GroupChip
import com.philly.tsrustiptv.tv.ui.widgets.HeroArt
import com.philly.tsrustiptv.tv.ui.widgets.MenuItem
import com.philly.tsrustiptv.tv.ui.widgets.defaultFocus

private enum class SeriesArea { Buttons, Tabs, Episodes, Empty }

/** How many episodes a Rewind / Fast forward jump moves: about the cards in view. */
private const val EPISODE_PAGE = 4

private val HeaderTop = 32.dp
private val PictureH = 400.dp
private val ButtonsTop = 194.dp
private val SeasonsTop = 246.dp
private val EpisodesTop = 296.dp
private val EpisodePlotTop = 452.dp

/** Room on each side of the episode row for the focused card and its ring inside the row's clip. */
private val RowPad = 12.dp

@Composable
fun SeriesDetailScreen(params: Route.SeriesDetail) {
    val app = App.get()
    val nav = LocalNav.current
    val context = LocalContext.current
    val colors = Tsr.colors
    val sourceId = params.sourceId
    val series = params.item
    val groupName = params.groupName ?: ""
    // A card of a service screen shows the cleaned name; the page keeps it (the provider's name
    // still goes to the player and to episode-title cleaning, which strip it from episode titles).
    val shownTitle = params.shownName ?: series.name
    // From a service screen nothing of a locked title shows before the PIN, not even its name.
    val fromService = params.lookId != null
    // The service's look, null from Series. The title and the buttons take its type exactly as the
    // featured title and buttons of the service page do, so the two pages read as one.
    val look = LocalServiceLook.current
    // One tracking for the row of buttons: they drop it together if a label would be cut.
    val tracking = look.rememberButtonTracking()
    val seriesRef = remember { ref(sourceId, Kind.SERIES, series.id) }

    var revealed by remember { mutableStateOf(params.unlocked || !app.parental.needsPin(seriesRef, groupName)) }
    var info by remember { mutableStateOf<SeriesInfo?>(null) }
    var error by remember { mutableStateOf<Outcome.Err?>(null) }
    var attempt by remember { mutableIntStateOf(0) }
    var seasons by remember { mutableStateOf<List<Season>>(emptyList()) }
    var order by remember { mutableStateOf<List<SeasonEpisode>>(emptyList()) }
    var seasonStart by remember { mutableStateOf<List<Int>>(emptyList()) }
    var seasonIndex by remember { mutableIntStateOf(0) }
    var area by remember { mutableStateOf(SeriesArea.Buttons) }

    // Focus requests: an episode (its index in the play order; with `scrollOnly` the list only
    // moves to it), the current season's tab, the Resume button.
    var wantEpisode by remember { mutableIntStateOf(-1) }
    var scrollOnly by remember { mutableStateOf(false) }
    var wantTab by remember { mutableStateOf(false) }
    var wantResume by remember { mutableStateOf(false) }
    var wantRetry by remember { mutableStateOf(false) }
    // The episode that had focus last (its index in the play order). It changes with every Left
    // and Right along the row, so the page itself never reads it while it composes: the plot line
    // does (EpisodePlot), and the rest reads it when a key asks.
    var lastEpisode by remember { mutableIntStateOf(-1) }

    val change by app.store.changes.collectAsState()
    val marks: VodMarks = remember(change) { Vod.marks(app.store, Kind.SERIES, sourceId) }
    val inMyList = remember(change) { app.store.inMyList(seriesRef) }
    val target = remember(order, marks) { Vod.resumeTarget(order, marks.positions, marks.watched, sourceId) }
    val season = seasons.getOrNull(seasonIndex)
    val seasonWatched = remember(season, marks) { season != null && Vod.allWatched(season.episodes, marks.watched, sourceId) }

    /** The season (index into `seasons`) holding order[index]. */
    fun seasonOf(index: Int): Int = seasonStart.indexOfLast { index >= it }.coerceAtLeast(0)

    fun playIndex(index: Int, fromStart: Boolean) {
        val e = order.getOrNull(index) ?: return
        val startAt = if (fromStart) 0 else Vod.resumeOf(marks.positions, marks.watched, Vod.episodeRef(sourceId, e.episode))
        Vod.episodeRequest(sourceId, series, order, index, startAt, fromStart)?.let { nav.play(it.toRequest(groupName)) }
    }

    fun playTarget() {
        target?.let { playIndex(it.index, fromStart = false) }
    }

    /** Applies a watched change to episodes (`refs`) or the whole series (null), keeping the series mark in step. */
    fun setWatched(refs: List<String>?, on: Boolean) {
        val all = order.map { Vod.episodeRef(sourceId, it.episode) }
        val w = Vod.seriesWatchedWrite(all, marks.watched, seriesRef in marks.watched, refs, on)
        // One write for the lot.
        app.store.setWatchedMany(if (w.series) w.refs + seriesRef else w.refs, w.watched)
    }

    fun toggleSeason() {
        val s = season ?: return
        val on = !seasonWatched
        setWatched(s.episodes.map { Vod.episodeRef(sourceId, it) }, on)
        val name = seasonLabel(context, s.num)
        if (on) {
            nav.toast(context.getString(R.string.vod_season_marked_watched, name), ToastKind.Success)
        } else {
            nav.toast(context.getString(R.string.vod_season_marked_unwatched, name))
        }
    }

    fun toggleMyList() = toastMyList(nav, context, app.store.toggleMyList(seriesRef, shownTitle))

    val seasonButtonLabel = stringResource(if (seasonWatched) R.string.vod_mark_season_unwatched else R.string.vod_mark_season_watched)

    /** The Menu key: the focused episode's choices in the list, then season, series and My List. */
    fun showOptions() {
        val items = ArrayList<MenuItem>()
        var title = shownTitle
        val index = if (area == SeriesArea.Episodes) lastEpisode else -1
        val e = order.getOrNull(index)
        if (e != null) {
            val r = Vod.episodeRef(sourceId, e.episode)
            title = Vod.episodeSubtitle(e, series.name)
            items.add(MenuItem("playEpisode", context.getString(R.string.vod_play)))
            if (Vod.resumeOf(marks.positions, marks.watched, r) > 0) items.add(MenuItem("startEpisode", context.getString(R.string.vod_play_from_start)))
            items.add(
                if (r in marks.watched) {
                    MenuItem("episodeUnwatched", context.getString(R.string.vod_mark_unwatched))
                } else {
                    MenuItem("episodeWatched", context.getString(R.string.vod_mark_watched))
                },
            )
        }
        if (seasons.isNotEmpty()) items.add(MenuItem("season", seasonButtonLabel))
        if (order.isNotEmpty()) {
            items.add(
                if (seriesRef in marks.watched) {
                    MenuItem("seriesUnwatched", context.getString(R.string.vod_mark_series_unwatched))
                } else {
                    MenuItem("seriesWatched", context.getString(R.string.vod_mark_series_watched))
                },
            )
        }
        items.add(MenuItem("mylist", context.getString(if (inMyList) R.string.vod_remove_my_list else R.string.vod_add_my_list)))
        nav.menu(title, items) { id ->
            when (id) {
                "playEpisode" -> playIndex(index, fromStart = false)
                "startEpisode" -> playIndex(index, fromStart = true)
                "episodeWatched", "episodeUnwatched" -> if (e != null) {
                    setWatched(listOf(Vod.episodeRef(sourceId, e.episode)), id == "episodeWatched")
                    toastWatched(nav, context, id == "episodeWatched")
                }
                "season" -> toggleSeason()
                "seriesWatched", "seriesUnwatched" -> {
                    setWatched(null, id == "seriesWatched")
                    toastWatched(nav, context, id == "seriesWatched")
                }
                "mylist" -> toggleMyList()
            }
        }
    }

    fun enterEpisodes() {
        val s = season ?: return
        if (s.episodes.isEmpty()) return
        val base = seasonStart[seasonIndex]
        scrollOnly = false
        wantEpisode = if (lastEpisode in base until base + s.episodes.size) lastEpisode else base
    }

    LaunchedEffect(Unit) {
        if (!revealed) askPin(nav, context, if (fromService) "" else series.name, onCancel = { nav.close() }) { revealed = true }
    }

    /** Puts the details on the page. */
    fun showDetails(data: SeriesInfo) {
        val sorted = Vod.sortedSeasons(data.seasons)
        var at = 0
        seasonStart = sorted.map { s -> at.also { at += s.episodes.size } }
        seasons = sorted
        order = Vod.episodeOrder(sorted)
        info = data
    }

    /** The episode the Resume button would play: where the list opens. */
    fun resumeIndex(): Int = Vod.resumeTarget(order, marks.positions, marks.watched, sourceId)?.index ?: 0

    /**
     * New details came in behind the page: the list stays on the episode it was on, and focus with
     * it. A page nobody has moved in goes to the episode Resume means now, which may be the new one.
     */
    fun showNewDetails(data: SeriesInfo) {
        val untouched = area == SeriesArea.Buttons && lastEpisode == resumeIndex() && seasonIndex == seasonOf(lastEpisode)
        val episode = order.getOrNull(lastEpisode)?.episode?.id
        val seasonNum = seasons.getOrNull(seasonIndex)?.num
        val before = lastEpisode
        showDetails(data)
        val same = order.indexOfFirst { it.episode.id == episode }
        when {
            untouched -> {
                lastEpisode = resumeIndex()
                seasonIndex = seasonOf(lastEpisode)
            }
            else -> {
                seasonIndex = seasons.indexOfFirst { it.num == seasonNum }.takeIf { it >= 0 } ?: seasonOf(same.coerceAtLeast(0))
                lastEpisode = if (same >= 0) same else seasonStart.getOrElse(seasonIndex) { 0 }
            }
        }
        if (lastEpisode != before) {
            scrollOnly = area != SeriesArea.Episodes
            wantEpisode = lastEpisode
        }
    }

    LaunchedEffect(revealed, attempt) {
        if (!revealed) return@LaunchedEffect
        error = null
        when (val out = app.catalog.seriesInfo(sourceId, series.id)) {
            is Outcome.Err -> if (out.code != ErrorCode.CANCELLED) error = out
            is Outcome.Ok -> {
                showDetails(out.data)
                val first = resumeIndex()
                seasonIndex = seasonOf(first)
                lastEpisode = first
                scrollOnly = true
                wantEpisode = first
            }
        }
    }

    // The page opened with details kept from an earlier visit: new episodes come in behind it. Not
    // while the player or a menu covers the page; back on top it looks again.
    val active = LocalScreenActive.current
    val shown = info != null
    LaunchedEffect(shown, active) {
        if (shown && active) app.behindTheScreen { app.catalog.seriesInfoAgain(sourceId, series.id) }?.let { showNewDetails(it) }
    }

    // After the player: the list shows the episode it ended on (its season comes up first), and
    // that episode has focus when the list had it.
    OnResult { result ->
        val id = (result.value as? PlayerResult)?.item?.id ?: return@OnResult
        val index = order.indexOfFirst { it.episode.id == id }
        if (index < 0) return@OnResult
        seasonIndex = seasonOf(index)
        lastEpisode = index
        scrollOnly = area != SeriesArea.Episodes
        wantEpisode = index
    }

    val details = info
    val loading = revealed && details == null && error == null
    val hasEpisodes = season != null && season.episodes.isNotEmpty() && error == null

    val ok = stringResource(R.string.hint_ok)
    val optionsHint = Hint(stringResource(R.string.hint_options), stringResource(R.string.vod_options))
    val backHint = Hint(stringResource(R.string.hint_back), stringResource(R.string.hint_close))
    when {
        area == SeriesArea.Episodes && hasEpisodes -> ScreenHints(
            Hint(ok, stringResource(R.string.vod_play)), optionsHint,
            Hint(stringResource(R.string.hint_revfwd), stringResource(R.string.vod_hint_page)), backHint,
        )
        area == SeriesArea.Tabs && hasEpisodes -> ScreenHints(
            Hint(stringResource(R.string.hint_leftright), stringResource(R.string.vod_hint_seasons)),
            Hint(stringResource(R.string.hint_down), stringResource(R.string.vod_hint_episodes)), optionsHint, backHint,
        )
        hasEpisodes -> ScreenHints(
            Hint(stringResource(R.string.hint_play), stringResource(R.string.vod_play)),
            Hint(stringResource(R.string.hint_down), stringResource(R.string.vod_hint_seasons)), optionsHint, backHint,
        )
        else -> ScreenHints(optionsHint, backHint)
    }

    Box(
        Modifier.fillMaxSize().onKeys { key ->
            if (key.isMenuKey && revealed) {
                if (!key.isRepeat) showOptions()
                true
            } else {
                false
            }
        },
    ) {
        // The app's own page has its picture at the top, melting into the page over the episodes; one in
        // a service's look keeps that look: its poster beside the words, over a dimmed backdrop.
        val backdrop = details?.backdrop?.ifEmpty { null }
        if (revealed || !fromService) {
            if (look != null) {
                VodBackdrop(backdrop ?: series.poster, dim = 0.3f)
            } else if (!loading || backdrop != null) {
                HeroArt(if (backdrop != null) Art(backdrop, shownTitle) else Art(series.poster, shownTitle, ArtKind.POSTER), PictureH, reach = 0.86f)
            }
        }
        if (!revealed) return@Box
        val contentW = Tsr.layout.screenW - Tsr.layout.safeX * 2

        // ---- header ----
        Row(Modifier.offset(Tsr.layout.safeX, HeaderTop).size(contentW, 150.dp)) {
            if (look != null) {
                PosterArt(shownTitle, series.poster, Modifier.size(100.dp, 150.dp))
                Spacer(Modifier.width(24.dp))
            }
            // Beside a poster the words start at its top; without one they stand on the buttons.
            Column(Modifier.weight(1f).then(if (look != null) Modifier else Modifier.align(Alignment.Bottom))) {
                Text(look.cased(TextPart.TITLE, shownTitle), style = look?.display() ?: Tsr.type.bill(shownTitle, 0.84f), color = colors.fg, maxLines = 1, overflow = TextOverflow.Ellipsis)
                val year = Vod.yearOf(details?.year?.ifEmpty { null } ?: series.year)
                val seasonCount = when {
                    details == null || seasons.isEmpty() -> null
                    seasons.size == 1 -> stringResource(R.string.vod_one_season)
                    else -> stringResource(R.string.vod_seasons, seasons.size)
                }
                // The same lists while their words stand, so the chips are skipped when the page composes again.
                VodChips(
                    facts = remember(year, seasonCount) { listOfNotNull(if (year > 0) year.toString() else null, seasonCount) },
                    rating = Vod.ratingText(details?.rating?.ifEmpty { null } ?: series.rating),
                    genres = remember(details?.genre) { genreList(details?.genre ?: "") },
                    modifier = Modifier.padding(top = 8.dp),
                )
                Column(Modifier.padding(top = 10.dp).widthIn(max = 640.dp)) {
                    if (loading) {
                        VodSkeleton(listOf(600.dp, 560.dp), Modifier.padding(top = 4.dp))
                    } else if (details != null) {
                        if (details.plot.isNotEmpty()) Text(details.plot, style = Tsr.type.body, color = colors.fg, maxLines = 2, overflow = TextOverflow.Ellipsis)
                        Credit(stringResource(R.string.vod_cast_label), details.cast, Modifier.padding(top = 6.dp))
                    }
                }
            }
        }

        // ---- buttons ----
        Row(
            Modifier
                .offset(Tsr.layout.safeX, ButtonsTop)
                .onFocusChanged { if (it.hasFocus) area = SeriesArea.Buttons }
                .onKeys { key ->
                    when {
                        key.isDownKey -> {
                            // The seasons, or Try again when they failed to load.
                            when {
                                error != null -> wantRetry = true
                                season != null -> wantTab = true
                            }
                            true
                        }
                        key.isPlayKey -> {
                            if (!key.isRepeat) playTarget()
                            true
                        }
                        key.isUpKey -> true
                        else -> false
                    }
                }
                // Left and Right stay inside the row.
                .focusProperties {
                    onExit = { if (requestedFocusDirection != FocusDirection.Enter) cancelFocusChange() }
                }
                .focusGroup(),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            val resumeLabel = when {
                error != null -> stringResource(R.string.vod_episodes_failed)
                details == null -> stringResource(R.string.vod_loading_episodes)
                target == null -> stringResource(R.string.vod_no_episodes)
                else -> {
                    val e = order[target.index]
                    val label = episodeLabel(e.season, e.episode.num)
                    if (target.resume) {
                        stringResource(R.string.vod_resume_episode, label, positionText(target.position.toLong()))
                    } else {
                        stringResource(R.string.vod_play_episode, label)
                    }
                }
            }
            ActionButton(
                look.cased(TextPart.BUTTON, resumeLabel), { playTarget() },
                Modifier.defaultFocus().focusWhen(wantResume) { wantResume = false },
                icon = R.drawable.ic_play, onMenu = { showOptions() }, primary = true,
                letterSpacing = tracking.spacing, onLabelCut = tracking::cut,
            )
            ActionButton(
                look.cased(TextPart.BUTTON, stringResource(if (inMyList) R.string.vod_in_my_list else R.string.vod_add_my_list)), { toggleMyList() },
                icon = if (inMyList) R.drawable.ic_check else if (look != null) R.drawable.ic_library else R.drawable.ic_plus, onMenu = { showOptions() },
                letterSpacing = tracking.spacing, onLabelCut = tracking::cut,
            )
            if (seasons.isNotEmpty()) {
                ActionButton(
                    look.cased(TextPart.BUTTON, seasonButtonLabel), { toggleSeason() }, icon = R.drawable.ic_check, onMenu = { showOptions() },
                    letterSpacing = tracking.spacing, onLabelCut = tracking::cut,
                )
            }
        }

        // ---- seasons and episodes ----
        val failed = error
        Box(Modifier.offset(Tsr.layout.safeX, SeasonsTop).size(contentW, Tsr.layout.contentBottom - SeasonsTop)) {
            when {
                failed != null -> Box(
                    Modifier
                        .align(Alignment.Center)
                        .onFocusChanged { if (it.hasFocus) area = SeriesArea.Empty }
                        .onKeys { key ->
                            when {
                                key.isUpKey -> {
                                    wantResume = true
                                    true
                                }
                                key.isLeftKey || key.isDownKey || key.isRightKey -> true
                                else -> false
                            }
                        }
                        .focusWhen(wantRetry) { wantRetry = false }
                        .focusGroup(),
                ) {
                    EmptyState(
                        stringResource(R.string.vod_episodes_failed), message = errorText(context, failed), icon = R.drawable.ic_alert,
                        actionLabel = look.cased(TextPart.BUTTON, stringResource(R.string.common_retry)),
                        onAction = {
                            wantResume = true
                            attempt++
                        },
                    )
                }
                loading -> Column {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        repeat(3) { VodSkeleton(listOf(96.dp), barHeight = 30.dp) }
                    }
                    Spacer(Modifier.height(EpisodesTop - SeasonsTop - 30.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                        repeat(4) {
                            Column {
                                VodSkeleton(listOf(VodEpisodeW), barHeight = VodEpisodeH, color = colors.surface2)
                                VodSkeleton(listOf(140.dp, 80.dp), Modifier.padding(top = 12.dp))
                            }
                        }
                    }
                }
                details != null && order.isEmpty() -> EmptyState(
                    stringResource(R.string.vod_no_episodes), Modifier.align(Alignment.Center),
                    message = stringResource(R.string.vod_no_episodes_body), icon = R.drawable.ic_series,
                )
                season != null -> {
                    SeasonTabs(
                        seasons = seasons,
                        selected = seasonIndex,
                        want = wantTab,
                        onWantDone = { wantTab = false },
                        onSelect = { seasonIndex = it },
                        onFocus = { area = SeriesArea.Tabs },
                        onUp = { wantResume = true },
                        onEnter = { enterEpisodes() },
                    )
                    val base = seasonStart[seasonIndex]
                    Episodes(
                        season = season,
                        base = base,
                        seriesName = series.name,
                        seriesPoster = series.poster,
                        sourceId = sourceId,
                        marks = marks,
                        want = wantEpisode,
                        scrollOnly = scrollOnly,
                        onWantDone = { wantEpisode = -1 },
                        onFocus = { index ->
                            area = SeriesArea.Episodes
                            lastEpisode = index
                        },
                        onPlay = { playIndex(it, fromStart = false) },
                        onMenu = { index ->
                            area = SeriesArea.Episodes
                            lastEpisode = index
                            showOptions()
                        },
                        onUp = { wantTab = true },
                        // RowPad wider on both sides than the box it sits in.
                        modifier = Modifier
                            .offset(-RowPad, EpisodesTop - SeasonsTop)
                            .wrapContentWidth(Alignment.Start, unbounded = true)
                            .size(contentW + RowPad * 2, VodEpisodeCardH),
                    )
                    // The focused episode's plot.
                    EpisodePlot(
                        plot = { if (area == SeriesArea.Episodes) order.getOrNull(lastEpisode)?.episode?.plot ?: "" else "" },
                        modifier = Modifier.offset(y = EpisodePlotTop - SeasonsTop).widthIn(max = 720.dp),
                    )
                }
            }
        }
    }
}

/**
 * The plot under the episode row. `plot` is asked here, so the state it reads (which episode has
 * focus) composes this line again on a move along the row, and nothing else of the page.
 */
@Composable
private fun EpisodePlot(plot: () -> String, modifier: Modifier) {
    val text = plot()
    if (text.isNotEmpty()) Text(text, modifier, style = Tsr.type.body, color = Tsr.colors.fgMuted, maxLines = 2, overflow = TextOverflow.Ellipsis)
}

/**
 * The seasons: focus on one shows it. In the app they are chips; in a service's look pills, the
 * shown one filled and the others outlined, so it reads without colour.
 */
@Composable
private fun SeasonTabs(
    seasons: List<Season>,
    selected: Int,
    want: Boolean,
    onWantDone: () -> Unit,
    onSelect: (Int) -> Unit,
    onFocus: () -> Unit,
    onUp: () -> Unit,
    onEnter: () -> Unit,
) {
    val context = LocalContext.current
    val colors = Tsr.colors
    val state = rememberLazyListState()
    // In a look at Full the tabs take its button shape and capitals, so they match the buttons above
    // them (square on Showtime, a pill on Apple TV+); elsewhere they stay pills.
    val look = LocalServiceLook.current
    val pill = if (look?.level == LookLevel.FULL) Tsr.look.buttonShape else RoundedCornerShape(50)
    LaunchedEffect(selected, want) {
        if (state.layoutInfo.visibleItemsInfo.none { it.index == selected }) state.scrollToItem(selected)
    }
    // RowPad wider at both ends than the page's text, for the ring of the first and last tab.
    LazyRow(
        Modifier
            .offset(x = -RowPad)
            .wrapContentWidth(Alignment.Start, unbounded = true)
            .width(Tsr.layout.screenW - Tsr.layout.safeX * 2 + RowPad * 2)
            .height(if (look == null) ChipH else 30.dp)
            .onFocusChanged { if (it.hasFocus) onFocus() }
            .onKeys { key ->
                when {
                    (key.isLeftKey && selected == 0) || (key.isRightKey && selected == seasons.size - 1) -> true
                    key.isDownKey -> {
                        onEnter()
                        true
                    }
                    key.isUpKey -> {
                        onUp()
                        true
                    }
                    else -> false
                }
            },
        state = state,
        contentPadding = PaddingValues(horizontal = RowPad),
        horizontalArrangement = Arrangement.spacedBy(if (look == null) ChipGap else 8.dp),
    ) {
        itemsIndexed(seasons, key = { index, _ -> index }) { index, s ->
            val shown = index == selected
            if (look == null) {
                GroupChip(
                    seasonLabel(context, s.num), onClick = onEnter, modifier = Modifier.focusWhen(want && shown, onWantDone), current = shown,
                    onFocus = { if (it && index != selected) onSelect(index) },
                )
                return@itemsIndexed
            }
            FocusBox(
                onClick = onEnter,
                modifier = Modifier
                    .height(30.dp)
                    .widthIn(min = 84.dp)
                    .focusWhen(want && shown, onWantDone)
                    .then(if (shown) Modifier else Modifier.border(1.dp, colors.edge, pill)),
                shape = pill,
                fill = true,
                selected = shown,
                contentAlignment = Alignment.Center,
                onFocus = { if (it && index != selected) onSelect(index) },
            ) { focused ->
                Text(
                    look.cased(TextPart.BUTTON, seasonLabel(context, s.num)),
                    Modifier.padding(horizontal = 16.dp), style = look.tracked(TextPart.BUTTON, Tsr.type.body),
                    fontWeight = if (shown) FontWeight.SemiBold else FontWeight.Normal, maxLines = 1,
                    color = when {
                        focused -> colors.accentFg
                        shown -> colors.fg
                        else -> colors.fgMuted
                    },
                )
            }
        }
    }
}

/** One season's episodes as a row of cards. `base` is the season's first index in the play order. */
@Composable
private fun Episodes(
    season: Season,
    base: Int,
    seriesName: String,
    seriesPoster: String,
    sourceId: String,
    marks: VodMarks,
    want: Int,
    scrollOnly: Boolean,
    onWantDone: () -> Unit,
    onFocus: (Int) -> Unit,
    onPlay: (Int) -> Unit,
    onMenu: (Int) -> Unit,
    onUp: () -> Unit,
    modifier: Modifier,
) {
    val state = rememberLazyListState()
    val episodes = season.episodes
    var focusedRow by remember { mutableIntStateOf(0) }
    var jumpTo by remember { mutableIntStateOf(-1) }
    var shownBase by remember { mutableIntStateOf(base) }

    fun visible(row: Int): Boolean = state.layoutInfo.visibleItemsInfo.any { it.index == row }

    // Another season starts at its first episode; a wanted episode is scrolled to first.
    LaunchedEffect(base, want) {
        val row = want - base
        if (want >= 0 && row in episodes.indices) {
            if (!visible(row)) state.scrollToItem(row)
            if (scrollOnly) onWantDone()
        } else if (base != shownBase) {
            state.scrollToItem(0)
        }
        shownBase = base
    }
    LaunchedEffect(jumpTo) {
        if (jumpTo >= 0 && !visible(jumpTo)) state.scrollToItem(jumpTo)
    }

    // Cards stay put until the focused one would leave the row.
    CompositionLocalProvider(LocalBringIntoViewSpec provides rememberMinimalScroll(RowPad)) {
        LazyRow(
            modifier.onKeys { key ->
                when {
                    key.isUpKey -> {
                        onUp()
                        true
                    }
                    key.isPlayKey -> {
                        if (!key.isRepeat) onPlay(base + focusedRow)
                        true
                    }
                    key.isRewKey || key.isChannelUpKey -> {
                        jumpTo = pageIndex(focusedRow, -1, EPISODE_PAGE, episodes.size)
                        true
                    }
                    key.isFwdKey || key.isChannelDownKey -> {
                        jumpTo = pageIndex(focusedRow, 1, EPISODE_PAGE, episodes.size)
                        true
                    }
                    key.isDownKey || (key.isLeftKey && focusedRow == 0) || (key.isRightKey && focusedRow == episodes.size - 1) -> true
                    else -> false
                }
            },
            state = state,
            contentPadding = PaddingValues(horizontal = RowPad),
            horizontalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            itemsIndexed(episodes, key = { row, _ -> base + row }) { row, episode ->
                val index = base + row
                EpisodeItem(
                    episode, season.num, seriesName, seriesPoster, sourceId, marks,
                    onClick = { onPlay(index) },
                    onMenu = { onMenu(index) },
                    onFocus = {
                        focusedRow = row
                        onFocus(index)
                    },
                    modifier = Modifier
                        .focusWhen(!scrollOnly && want == index, onWantDone)
                        .focusWhen(jumpTo == row) { jumpTo = -1 },
                )
            }
        }
    }
}

@Composable
private fun EpisodeItem(
    episode: Episode,
    seasonNum: Int,
    seriesName: String,
    seriesPoster: String,
    sourceId: String,
    marks: VodMarks,
    onClick: () -> Unit,
    onMenu: () -> Unit,
    onFocus: () -> Unit,
    modifier: Modifier,
) {
    val episodeRef = remember(episode.id) { Vod.episodeRef(sourceId, episode) }
    val clean = remember(episode) { Vod.episodeTitle(SeasonEpisode(seasonNum, episode), seriesName) }
    val watched = episodeRef in marks.watched
    val entry = if (watched) null else Vod.positionEntry(marks.positions, episodeRef)?.takeIf { Vod.isResumable(it) }
    val p = entry?.p ?: 0
    val d = entry?.d ?: 0
    VodEpisodeCard(
        number = episode.num,
        title = stringResource(R.string.vod_episode_row, episode.num, clean.ifEmpty { stringResource(R.string.vod_episode_num, episode.num) }),
        stillUrl = episode.still.ifEmpty { seriesPoster },
        duration = if (episode.duration > 0) durationText(episode.duration.toLong()) else "",
        status = when {
            watched -> stringResource(R.string.vod_watched)
            entry == null -> ""
            d > p -> stringResource(R.string.vod_left_of, durationText((d - p).toLong()))
            else -> stringResource(R.string.vod_resume_at, positionText(p.toLong()))
        },
        statusKind = when {
            watched -> EpisodeStatus.Watched
            entry != null -> EpisodeStatus.Progress
            else -> EpisodeStatus.None
        },
        progress = if (entry != null) fraction(p, d).toFloat() else 0f,
        onClick = onClick,
        onMenu = onMenu,
        onFocus = { if (it) onFocus() },
        modifier = modifier,
    )
}
