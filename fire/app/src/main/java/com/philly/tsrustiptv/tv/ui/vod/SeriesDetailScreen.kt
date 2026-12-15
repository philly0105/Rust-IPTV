// A series' page (the Roku channel's SeriesDetailScreen): the header on the left (backdrop under a
// scrim, poster, title, year, seasons, rating, genre, plot, cast; the buttons Resume / Play the
// next episode, My List, Mark season watched) and on the right season tabs over an episode list
// (still, number, title, duration, plot, resume bar, watched tick). The seasons come from
// `Catalog.seriesInfo` with a skeleton while they load. A locked series asks for the PIN first.
//
// Focus areas: the button column (Up/Down; Right to the episodes), the season tabs (Left/Right
// switch season, Down to the episodes) and the episode list (Up from the top to the tabs, Left to
// the buttons). The Resume button follows `Vod.resumeTarget`; marks follow the Store, so they are
// right after the player and after every change made here.
package com.philly.tsrustiptv.tv.ui.vod

import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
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
import com.philly.tsrustiptv.tv.ui.widgets.ActionButton
import com.philly.tsrustiptv.tv.ui.widgets.EmptyState
import com.philly.tsrustiptv.tv.ui.widgets.FocusBox
import com.philly.tsrustiptv.tv.ui.widgets.MenuItem
import com.philly.tsrustiptv.tv.ui.widgets.defaultFocus

private enum class SeriesArea { Buttons, Tabs, Episodes, Empty }

/** How many episode rows a Rewind / Fast forward jump moves. */
private const val EPISODE_PAGE = 5

private val LeftW = 302.dp
private val RightX = 380.dp

@Composable
fun SeriesDetailScreen(params: Route.SeriesDetail) {
    val app = App.get()
    val nav = LocalNav.current
    val context = LocalContext.current
    val colors = Tsr.colors
    val sourceId = params.sourceId
    val series = params.item
    val groupName = params.groupName ?: ""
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
    // The episode that had focus last (its index in the play order).
    var lastEpisode by remember { mutableIntStateOf(-1) }

    val change by app.store.changes.collectAsState()
    val marks: VodMarks = remember(change) { Vod.marks(app.store, Kind.SERIES, sourceId) }
    val inMyList = remember(change) { app.store.inMyList(seriesRef) }
    val target = remember(order, marks) { Vod.resumeTarget(order, marks.positions, marks.watched, sourceId) }
    val season = seasons.getOrNull(seasonIndex)
    val seasonWatched = season != null && Vod.allWatched(season.episodes, marks.watched, sourceId)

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

    fun toggleMyList() = toastMyList(nav, context, app.store.toggleMyList(seriesRef, series.name))

    val seasonButtonLabel = stringResource(if (seasonWatched) R.string.vod_mark_season_unwatched else R.string.vod_mark_season_watched)

    /** The Menu key: the focused episode's choices in the list, then season, series and My List. */
    fun showOptions() {
        val items = ArrayList<MenuItem>()
        var title = series.name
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
        if (!revealed) askPin(nav, context, series.name, onCancel = { nav.close() }) { revealed = true }
    }

    LaunchedEffect(revealed, attempt) {
        if (!revealed) return@LaunchedEffect
        error = null
        when (val out = app.catalog.seriesInfo(sourceId, series.id)) {
            is Outcome.Err -> if (out.code != ErrorCode.CANCELLED) error = out
            is Outcome.Ok -> {
                val sorted = Vod.sortedSeasons(out.data.seasons)
                val all = Vod.episodeOrder(sorted)
                var at = 0
                seasonStart = sorted.map { s -> at.also { at += s.episodes.size } }
                seasons = sorted
                order = all
                info = out.data
                // The list opens on the episode the Resume button would play.
                val first = Vod.resumeTarget(all, marks.positions, marks.watched, sourceId)?.index ?: 0
                seasonIndex = seasonOf(first)
                lastEpisode = first
                scrollOnly = true
                wantEpisode = first
            }
        }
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
    val backHint = Hint(stringResource(R.string.hint_back), stringResource(R.string.common_back))
    when {
        area == SeriesArea.Episodes && hasEpisodes -> ScreenHints(
            Hint(ok, stringResource(R.string.vod_play)), optionsHint,
            Hint(stringResource(R.string.hint_revfwd), stringResource(R.string.vod_hint_page)), backHint,
        )
        area == SeriesArea.Tabs && hasEpisodes -> ScreenHints(
            Hint(stringResource(R.string.vod_hint_left_right), stringResource(R.string.vod_hint_seasons)),
            Hint(ok, stringResource(R.string.vod_hint_episodes)), backHint,
        )
        hasEpisodes -> ScreenHints(
            Hint(ok, stringResource(R.string.hint_select)),
            Hint(stringResource(R.string.hint_right), stringResource(R.string.vod_hint_episodes)), optionsHint, backHint,
        )
        else -> ScreenHints(Hint(ok, stringResource(R.string.hint_select)), optionsHint, backHint)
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
        VodBackdrop(details?.backdrop?.ifEmpty { null } ?: series.poster, dim = 0.45f)
        if (!revealed) return@Box

        // ---- header ----
        Column(Modifier.offset(Tsr.layout.safeX, 40.dp).width(LeftW).height(320.dp)) {
            Row {
                PosterArt(series.name, series.poster, Modifier.size(100.dp, 150.dp))
                Spacer(Modifier.width(14.dp))
                Column {
                    Text(series.name, style = Tsr.type.headline, color = colors.fg, maxLines = 3, overflow = TextOverflow.Ellipsis)
                    val year = Vod.yearOf(details?.year?.ifEmpty { null } ?: series.year)
                    val rating = Vod.ratingText(details?.rating?.ifEmpty { null } ?: series.rating)
                    val meta = listOfNotNull(
                        if (year > 0) year.toString() else null,
                        when {
                            details == null || seasons.isEmpty() -> null
                            seasons.size == 1 -> stringResource(R.string.vod_one_season)
                            else -> stringResource(R.string.vod_seasons, seasons.size)
                        },
                        if (rating.isNotEmpty()) "$rating/10" else null,
                    ).joinToString(" · ")
                    if (meta.isNotEmpty()) Text(meta, Modifier.padding(top = 5.dp), style = Tsr.type.body, color = colors.fgMuted, maxLines = 2)
                    if (details != null && details.genre.isNotEmpty()) {
                        Text(details.genre, Modifier.padding(top = 3.dp), style = Tsr.type.caption, color = colors.fgSubtle, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    }
                }
            }
            Spacer(Modifier.height(16.dp))
            if (loading) {
                VodSkeleton(listOf(295.dp, 280.dp, 300.dp, 190.dp), Modifier.padding(top = 3.dp))
            } else if (details != null) {
                Text(details.plot, Modifier.weight(1f, fill = false), style = Tsr.type.body, color = colors.fg, maxLines = 6, overflow = TextOverflow.Ellipsis)
                if (details.cast.isNotEmpty()) {
                    Text(stringResource(R.string.vod_cast, details.cast), Modifier.padding(top = 8.dp), style = Tsr.type.caption, color = colors.fgMuted, maxLines = 2, overflow = TextOverflow.Ellipsis)
                }
            }
        }

        // ---- buttons ----
        Column(
            Modifier
                .offset(Tsr.layout.safeX, 366.dp)
                .width(LeftW)
                .onFocusChanged { if (it.hasFocus) area = SeriesArea.Buttons }
                .onKeys { key ->
                    when {
                        key.isRightKey -> {
                            // The episodes, or Try again when they failed to load.
                            if (error != null) wantRetry = true else enterEpisodes()
                            true
                        }
                        key.isPlayKey -> {
                            if (!key.isRepeat) playTarget()
                            true
                        }
                        key.isLeftKey -> true
                        else -> false
                    }
                }
                // Up and Down stay inside the column.
                .focusProperties {
                    onExit = {
                        if (requestedFocusDirection == FocusDirection.Up || requestedFocusDirection == FocusDirection.Down) cancelFocusChange()
                    }
                }
                .focusGroup(),
            verticalArrangement = Arrangement.spacedBy(7.dp),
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
                resumeLabel, { playTarget() },
                Modifier.fillMaxWidth().defaultFocus().focusWhen(wantResume) { wantResume = false },
                icon = R.drawable.ic_play, onMenu = { showOptions() },
            )
            ActionButton(
                stringResource(if (inMyList) R.string.vod_in_my_list else R.string.vod_add_my_list), { toggleMyList() }, Modifier.fillMaxWidth(),
                icon = if (inMyList) R.drawable.ic_check else R.drawable.ic_library, onMenu = { showOptions() },
            )
            if (seasons.isNotEmpty()) {
                ActionButton(seasonButtonLabel, { toggleSeason() }, Modifier.fillMaxWidth(), icon = R.drawable.ic_check, onMenu = { showOptions() })
            }
        }

        // ---- seasons and episodes ----
        val failed = error
        Box(Modifier.offset(RightX, 40.dp).size(Tsr.layout.contentRight - RightX, 454.dp)) {
            when {
                failed != null -> Box(
                    Modifier
                        .align(Alignment.Center)
                        .onFocusChanged { if (it.hasFocus) area = SeriesArea.Empty }
                        .onKeys { key ->
                            when {
                                key.isLeftKey -> {
                                    wantResume = true
                                    true
                                }
                                key.isUpKey || key.isDownKey || key.isRightKey -> true
                                else -> false
                            }
                        }
                        .focusWhen(wantRetry) { wantRetry = false }
                        .focusGroup(),
                ) {
                    EmptyState(
                        stringResource(R.string.vod_episodes_failed), message = errorText(context, failed), icon = R.drawable.ic_alert,
                        actionLabel = stringResource(R.string.common_retry),
                        onAction = {
                            wantResume = true
                            attempt++
                        },
                    )
                }
                loading -> Column {
                    VodSkeleton(listOf(85.dp), barHeight = 28.dp)
                    Spacer(Modifier.height(17.dp))
                    VodSkeleton(listOf(532.dp, 532.dp, 532.dp), barHeight = 73.dp, gap = 7.dp, color = colors.surface2)
                }
                details != null && order.isEmpty() -> EmptyState(
                    stringResource(R.string.vod_no_episodes), Modifier.align(Alignment.Center),
                    message = stringResource(R.string.vod_no_episodes_body), icon = R.drawable.ic_series,
                )
                season != null -> Column {
                    SeasonTabs(
                        seasons = seasons,
                        selected = seasonIndex,
                        want = wantTab,
                        onWantDone = { wantTab = false },
                        onSelect = { seasonIndex = it },
                        onFocus = { area = SeriesArea.Tabs },
                        onLeave = { wantResume = true },
                        onEnter = { enterEpisodes() },
                    )
                    Spacer(Modifier.height(13.dp))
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
                        onLeft = { wantResume = true },
                        onUp = { wantTab = true },
                    )
                }
            }
        }
    }
}

/** The season tabs: focus on a tab shows its season. */
@Composable
private fun SeasonTabs(
    seasons: List<Season>,
    selected: Int,
    want: Boolean,
    onWantDone: () -> Unit,
    onSelect: (Int) -> Unit,
    onFocus: () -> Unit,
    onLeave: () -> Unit,
    onEnter: () -> Unit,
) {
    val context = LocalContext.current
    val colors = Tsr.colors
    val state = rememberLazyListState()
    LaunchedEffect(selected, want) {
        if (state.layoutInfo.visibleItemsInfo.none { it.index == selected }) state.scrollToItem(selected)
    }
    LazyRow(
        Modifier
            .fillMaxWidth()
            .height(32.dp)
            .onFocusChanged { if (it.hasFocus) onFocus() }
            .onKeys { key ->
                when {
                    key.isLeftKey && selected == 0 -> {
                        onLeave()
                        true
                    }
                    key.isRightKey && selected == seasons.size - 1 -> true
                    key.isDownKey -> {
                        onEnter()
                        true
                    }
                    key.isUpKey -> true
                    else -> false
                }
            },
        state = state,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        itemsIndexed(seasons, key = { index, _ -> index }) { index, s ->
            FocusBox(
                onClick = onEnter,
                modifier = Modifier.height(28.dp).widthIn(min = 75.dp).focusWhen(want && index == selected, onWantDone),
                shape = RoundedCornerShape(50),
                fill = true,
                selected = index == selected,
                background = colors.surface2.copy(alpha = 0.8f),
                contentAlignment = Alignment.Center,
                onFocus = { if (it && index != selected) onSelect(index) },
            ) { focused ->
                Text(
                    seasonLabel(context, s.num), Modifier.padding(horizontal = 14.dp), style = Tsr.type.body, fontWeight = FontWeight.SemiBold, maxLines = 1,
                    color = when {
                        focused -> colors.accentFg
                        index == selected -> colors.fg
                        else -> colors.fgMuted
                    },
                )
            }
        }
    }
}

/** One season's episodes. `base` is the season's first index in the play order. */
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
    onLeft: () -> Unit,
    onUp: () -> Unit,
) {
    val state = rememberLazyListState()
    val episodes = season.episodes
    var focusedRow by remember { mutableIntStateOf(0) }
    var jumpTo by remember { mutableIntStateOf(-1) }
    var shownBase by remember { mutableIntStateOf(base) }

    fun visible(row: Int): Boolean = state.layoutInfo.visibleItemsInfo.any { it.index == row }

    // Another season starts at its top; a wanted episode is scrolled to first.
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

    LazyColumn(
        Modifier
            .fillMaxSize()
            .onKeys { key ->
                when {
                    key.isLeftKey -> {
                        onLeft()
                        true
                    }
                    key.isUpKey && focusedRow == 0 -> {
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
                    key.isRightKey || (key.isDownKey && focusedRow == episodes.size - 1) -> true
                    else -> false
                }
            },
        state = state,
        verticalArrangement = Arrangement.spacedBy(7.dp),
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
    VodEpisodeRow(
        title = stringResource(R.string.vod_episode_row, episode.num, clean.ifEmpty { stringResource(R.string.vod_episode_num, episode.num) }),
        stillUrl = episode.still.ifEmpty { seriesPoster },
        plot = episode.plot,
        duration = durationText(episode.duration.toLong()),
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
