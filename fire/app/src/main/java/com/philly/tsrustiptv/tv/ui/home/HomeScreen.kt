// Home (home area, a port of the Roku HomeScreen): a hero for the top Continue watching item (or
// the newest Recently added title) with its backdrop, details and buttons, then rails: Continue
// watching, Favorite channels (with what's on), Recently watched channels, My List, Recently added
// movies and series. Empty rails are hidden.
//
// Rows, top to bottom: the hero (when there is one) and the visible rails. Up and Down move
// between rows, the page slides so the focused row is in view, Back from a lower row returns to
// the top. HomeResolver resolves the Store lists off the main thread; the result is applied in
// place, so focus stays on the same card across reloads. Reloads happen when the screen comes back
// on top, after a sync, and after any Store write while it is on top.
package com.philly.tsrustiptv.tv.ui.home

import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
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
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.tv.material3.Text
import coil3.compose.AsyncImage
import com.philly.tsrustiptv.core.ErrorCode
import com.philly.tsrustiptv.core.HeroInfo
import com.philly.tsrustiptv.core.Home
import com.philly.tsrustiptv.core.HomeAction
import com.philly.tsrustiptv.core.HomeCard
import com.philly.tsrustiptv.core.HomeHero
import com.philly.tsrustiptv.core.HomeLoad
import com.philly.tsrustiptv.core.HomeResolver
import com.philly.tsrustiptv.core.Kind
import com.philly.tsrustiptv.core.Live
import com.philly.tsrustiptv.core.MissingDetails
import com.philly.tsrustiptv.core.NowEntry
import com.philly.tsrustiptv.core.NowNext
import com.philly.tsrustiptv.core.NowPatch
import com.philly.tsrustiptv.core.Outcome
import com.philly.tsrustiptv.core.SyncProgress
import com.philly.tsrustiptv.core.hero
import com.philly.tsrustiptv.core.nowSec
import com.philly.tsrustiptv.tv.App
import com.philly.tsrustiptv.tv.R
import com.philly.tsrustiptv.tv.ui.Hint
import com.philly.tsrustiptv.tv.ui.LocalNav
import com.philly.tsrustiptv.tv.ui.LocalScreen
import com.philly.tsrustiptv.tv.ui.LocalScreenActive
import com.philly.tsrustiptv.tv.ui.ScreenHints
import com.philly.tsrustiptv.tv.ui.Tsr
import com.philly.tsrustiptv.tv.ui.errorText
import com.philly.tsrustiptv.tv.ui.isBackKey
import com.philly.tsrustiptv.tv.ui.isDownKey
import com.philly.tsrustiptv.tv.ui.isPlayKey
import com.philly.tsrustiptv.tv.ui.isRepeat
import com.philly.tsrustiptv.tv.ui.isRightKey
import com.philly.tsrustiptv.tv.ui.isUpKey
import com.philly.tsrustiptv.tv.ui.onKeys
import com.philly.tsrustiptv.tv.ui.syncStageText
import com.philly.tsrustiptv.tv.ui.widgets.ActionButton
import com.philly.tsrustiptv.tv.ui.widgets.EmptyState
import com.philly.tsrustiptv.tv.ui.widgets.ProgressBar
import com.philly.tsrustiptv.tv.ui.widgets.Spinner
import com.philly.tsrustiptv.tv.ui.widgets.defaultFocus
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private const val HERO = "hero"
private const val HERO_H = 280

private val homeRails = listOf(
    Home.RESUME to HomeCard.POSTER,
    Home.FAV_LIVE to HomeCard.CHANNEL,
    Home.HISTORY to HomeCard.CHANNEL,
    Home.MYLIST to HomeCard.POSTER,
    "recentMovie" to HomeCard.POSTER,
    "recentSeries" to HomeCard.POSTER,
)

@Composable
fun HomeScreen() {
    val app = App.get()
    val nav = LocalNav.current
    val context = LocalContext.current
    val entry = LocalScreen.current
    val active = LocalScreenActive.current
    val actions = rememberHomeActions()
    val home = actions.home
    val scope = rememberCoroutineScope()
    val resolver = remember { HomeResolver(app.catalog, app.cache) }
    val layout = Tsr.layout

    val change by app.store.changes.collectAsState()
    val sourcesChanged by app.store.sourcesChanged.collectAsState()
    val unlocked by app.parental.unlocked.collectAsState()
    val progress by app.catalog.syncProgress.collectAsState()

    val states = remember { homeRails.associate { it.first to RailState() } }
    var loaded by remember { mutableStateOf(false) }
    var applied by remember { mutableIntStateOf(0) }
    var reloadTick by remember { mutableIntStateOf(0) }
    var hero by remember { mutableStateOf<HomeHero?>(null) }
    var heroActions by remember { mutableStateOf<List<HomeAction>>(emptyList()) }
    var heroInfo by remember { mutableStateOf<Pair<String, HeroInfo>?>(null) }
    var heroIndex by remember { mutableIntStateOf(0) }
    val heroButtons = remember { List(2) { FocusRequester() } }
    val now = remember { mutableStateMapOf<String, NowPatch>() }
    // What the guide answered, by source and channel id, with when it was asked.
    val nowCache = remember { HashMap<String, HashMap<String, NowEntry>>() }

    // The row that has focus, or had it last.
    var rowId by remember { mutableStateOf(HERO) }
    val rowAt = remember { intArrayOf(0) }
    var heroFocused by remember { mutableStateOf(false) }
    var refocus by remember { mutableStateOf(false) }

    var missingDetails by remember { mutableStateOf<List<MissingDetails>>(emptyList()) }
    val detailsAsked = remember { HashSet<String>() }
    var detailsPaused by remember { mutableStateOf(false) }
    val syncAsked = remember { HashSet<String>() }
    var syncsRunning by remember { mutableIntStateOf(0) }
    var syncError by remember { mutableStateOf<Pair<String, Outcome.Err>?>(null) }

    val rows = (if (hero != null && heroActions.isNotEmpty()) listOf(HERO) else emptyList()) +
        homeRails.map { it.first }.filter { states.getValue(it).cards.isNotEmpty() }
    val currentRows by rememberUpdatedState(rows)
    // A function: effects call it long after the composition they started in.
    fun rowFocused(): Boolean = if (rowId == HERO) heroFocused else states[rowId]?.hasFocus == true
    val focusedAt = if (rowFocused()) rows.indexOf(rowId) else -1

    fun focusRow(id: String) {
        if (id == HERO) {
            tryFocus(heroButtons[heroIndex.coerceIn(0, (heroActions.size - 1).coerceAtLeast(0))])
        } else {
            val state = states.getValue(id)
            scope.launch { state.focusAt(state.focusIndex, 1) }
        }
    }

    /** Syncs (once per screen) the sources that have no catalog yet, e.g. the demo source just added. */
    fun syncMissing(ids: List<String>) {
        for (sid in ids) {
            if (!syncAsked.add(sid)) continue
            syncsRunning++
            // On the app's scope: a sync isn't dropped when the screen is.
            app.scope.launch {
                val out = app.catalog.sync(sid)
                syncsRunning--
                if (out is Outcome.Err && out.code != ErrorCode.CANCELLED) syncError = (app.store.source(sid)?.name ?: "") to out
            }
        }
    }

    /** Puts the resolver's answer on screen. */
    fun show(data: HomeLoad) {
        val rails = home.homeRails(data)
        val had = if (entry.hasFocus && rowFocused()) rowId else null
        var lost = false
        for (rail in rails) {
            val kept = states.getValue(rail.id).setCards(rail.cards)
            if (had == rail.id && !kept) lost = true
        }
        val picked = Home.pickHero(rails)
        val buttons = if (picked == null) emptyList() else home.heroActions(picked.card)
        if (had == HERO && buttons.map { it.id } != heroActions.map { it.id }) lost = true
        hero = picked
        heroActions = buttons
        loaded = true
        applied++
        syncMissing(data.missing)
        missingDetails = Home.missingDetails(rails[0].cards, detailsAsked)
        if (lost) {
            refocus = true
        } else if (had != null && had != HERO) {
            // The focused card may have moved along its rail.
            focusRow(had)
        }
    }

    // ---- data ----

    LaunchedEffect(active, change.stamp, sourcesChanged, unlocked, reloadTick) {
        if (!active) return@LaunchedEffect
        // Writes come in bursts: wait for the last one.
        if (loaded) delay(300)
        val ids = app.store.sources().map { it.id }
        show(resolver.load(home.requestLists(listOf(Home.RESUME, Home.FAV_LIVE, Home.HISTORY, Home.MYLIST)), ids, 30))
    }

    val syncing = progress?.active == true

    // Focus that sat on a row or card that is gone moves to the nearest row.
    LaunchedEffect(refocus, active) {
        if (!refocus || !active) return@LaunchedEffect
        withFrameNanos { }
        refocus = false
        val list = currentRows
        if (list.isNotEmpty()) focusRow(if (rowId in list) rowId else list[rowAt[0].coerceIn(0, list.size - 1)])
    }

    // Titles rebuilt from a saved ref get their details, one request at a time, so a request the
    // user is waiting for can go in between.
    LaunchedEffect(active, missingDetails, detailsPaused) {
        if (!active || detailsPaused) return@LaunchedEffect
        var fetched = 0
        for (req in missingDetails) {
            if (req.ref in detailsAsked) continue
            val out = if (req.kind == Kind.MOVIE) app.catalog.movieInfo(req.sourceId, req.id).map { } else app.catalog.seriesInfo(req.sourceId, req.id).map { }
            detailsAsked.add(req.ref)
            if (out is Outcome.Err && out.code != ErrorCode.NOT_FOUND) {
                detailsPaused = true
                break
            }
            fetched++
        }
        if (fetched > 0) reloadTick++
    }

    // What's on, for the channel rails: after every reload and every minute, only while the screen
    // is on top and the app is in front. A channel is asked again after 10 minutes or once its
    // programme has ended, like Live TV does, so a guide without data (or a failing panel) isn't
    // asked every minute; the cards redraw from the cache each minute.
    val lifecycleState by LocalLifecycleOwner.current.lifecycle.currentStateFlow.collectAsState()
    val ticking = active && lifecycleState.isAtLeast(Lifecycle.State.STARTED)
    LaunchedEffect(ticking, applied) {
        if (!ticking || applied == 0) return@LaunchedEffect
        while (true) {
            val cards = homeRails.filter { it.second == HomeCard.CHANNEL }.flatMap { states.getValue(it.first).cards }
            for ((sourceId, channels) in Home.channelsBySource(cards)) {
                val cache = nowCache.getOrPut(sourceId) { HashMap() }
                val due = Live.staleChannels(channels, 0, channels.lastIndex, cache, nowSec(), 600)
                if (due.isEmpty()) continue
                val answer = app.epg.nowNext(sourceId, due).getOrNull() ?: continue
                // A failed or ended listing comes back with nothing on now: marked all the same.
                // Channels past the fetch cap are absent and stay due.
                val at = nowSec()
                for ((id, v) in answer) cache[id] = NowEntry(at, v.now, v.next)
            }
            val t = nowSec()
            for (card in cards) {
                val entry = nowCache[card.sourceId]?.get(card.id)
                val patch = Home.nowPatch(card, mapOf(card.id to NowNext(Live.cachedNow(entry, t))), t)
                if (patch != null) now[card.key] = patch else now.remove(card.key)
            }
            delay(60_000)
        }
    }

    // The hero's details (plot, genre, backdrop). A locked title's wait for the PIN, as on its page.
    val heroCard = hero?.card
    LaunchedEffect(heroCard?.key, active, unlocked) {
        val card = heroCard
        if (card == null || !active || heroInfo?.first == card.key || home.isLocked(card)) return@LaunchedEffect
        val info = when {
            card.kind == Kind.MOVIE -> app.catalog.movieInfo(card.sourceId, card.id).getOrNull()?.hero()
            card.kind == Kind.SERIES -> app.catalog.seriesInfo(card.sourceId, card.id).getOrNull()?.hero()
            card.kind == Kind.EPISODE && card.seriesId.isNotEmpty() -> app.catalog.seriesInfo(card.sourceId, card.seriesId).getOrNull()?.hero()
            else -> null
        }
        if (info != null) heroInfo = card.key to info
    }

    // ---- state: content, a wait, or the empty state ----

    val waiting = !loaded || syncsRunning > 0 || syncing
    val failed = syncError
    val showEmpty = rows.isEmpty() && (!waiting || failed != null)

    val focusedCard = if (focusedAt >= 0 && rowId != HERO) states.getValue(rowId).focused else null
    // The footer keeps its hints while a menu is open over the screen.
    if (active) ScreenHints(
        *listOfNotNull(
            when {
                focusedCard != null -> Hint(stringResource(R.string.hint_ok), actions.okLabel(focusedCard))
                focusedAt >= 0 -> Hint(stringResource(R.string.hint_ok), stringResource(R.string.hint_select))
                showEmpty -> Hint(stringResource(R.string.hint_ok), stringResource(if (failed != null) R.string.common_retry else R.string.home_browse_live))
                else -> null
            },
            if (focusedAt >= 0) Hint(stringResource(R.string.hint_options), stringResource(R.string.hint_options_label)) else null,
            if (focusedCard != null) Hint(stringResource(R.string.hint_revfwd), stringResource(R.string.hint_page)) else null,
            Hint(stringResource(R.string.hint_left), stringResource(R.string.hint_menu)),
        ).toTypedArray(),
    )

    // ---- layout ----

    // Each rail's y on the page, and the page's y for the focused row.
    val railY = HashMap<String, Int>()
    var y = if (HERO in rows) HERO_H else 65
    for ((id, cardType) in homeRails) {
        if (id !in rows) continue
        railY[id] = y
        y += Home.railHeight(cardType) + RAIL_GAP
    }
    if (focusedAt >= 0) rowAt[0] = focusedAt
    val focusedRailType = homeRails.firstOrNull { it.first == rowId }?.second
    val pageTarget = if (focusedRailType != null && rowId in rows) Home.pageY(railY.getValue(rowId), Home.railHeight(focusedRailType), 55, 495) else 0
    val pageY by animateDpAsState(pageTarget.dp, tween(160), label = "page")

    Box(
        Modifier.fillMaxSize().onKeys { key ->
            val list = currentRows
            val at = focusedAt
            when {
                key.isUpKey || key.isDownKey -> {
                    val to = if (key.isUpKey) at - 1 else at + 1
                    if (at >= 0 && to in list.indices) focusRow(list[to])
                    at >= 0
                }
                key.isBackKey && at > 0 -> {
                    if (!key.isRepeat) focusRow(list[0])
                    true
                }
                at >= 0 && rowId == HERO && key.isRightKey -> heroIndex >= heroActions.size - 1
                at >= 0 && rowId == HERO && key.isPlayKey -> {
                    val card = hero?.card
                    if (card != null && !key.isRepeat) actions.act(card, Home.playAction(card), emptyList())
                    true
                }
                else -> false
            }
        },
    ) {
        if (rows.isNotEmpty()) {
            Box(Modifier.fillMaxWidth().height(layout.hintsY).clipToBounds()) {
                Box(Modifier.offset { IntOffset(0, pageY.roundToPx()) }) {
                    val shown = hero
                    if (shown != null && HERO in rows) {
                        // A locked title shows no details until the PIN (the screen recomposes on
                        // `unlocked`, which it reads).
                        val info = if (home.isLocked(shown.card)) null else heroInfo?.takeIf { it.first == shown.card.key }?.second
                        Hero(
                            hero = shown,
                            info = info,
                            meta = remember(shown, info) { home.heroMeta(shown.card, info) },
                            actions = heroActions,
                            buttons = heroButtons,
                            onAction = { actions.act(shown.card, it, emptyList()) },
                            onMenu = { actions.showMenu(shown.card, emptyList()) },
                            onFocus = { index, focused ->
                                if (focused) {
                                    heroIndex = index
                                    rowId = HERO
                                }
                                if (focused || heroIndex == index) heroFocused = focused
                            },
                        )
                    } else {
                        Text(
                            stringResource(R.string.nav_home), Modifier.offset(layout.contentX, layout.safeY),
                            style = Tsr.type.headline, color = Tsr.colors.fg,
                        )
                    }
                    for ((id, cardType) in homeRails) {
                        val top = railY[id] ?: continue
                        val state = states.getValue(id)
                        key(id) {
                            HomeRailRow(
                                state = state,
                                title = railTitle(context, id),
                                cardType = cardType,
                                viewWidth = layout.contentRight - layout.contentX,
                                rowWidth = layout.screenW - layout.contentX,
                                modifier = Modifier.offset(layout.contentX, top.dp).onFocusChanged { if (it.hasFocus) rowId = id },
                                defaultFocus = rows.firstOrNull() == id,
                                now = now,
                                onSelect = { actions.act(it, Home.defaultAction(it), state.cards) },
                                onPlay = { actions.act(it, Home.playAction(it), state.cards) },
                                onMenu = { actions.showMenu(it, state.cards) },
                            )
                        }
                    }
                }
            }
        } else if (showEmpty) {
            Box(Modifier.offset(layout.contentX, 150.dp).width(layout.contentRight - layout.contentX), contentAlignment = Alignment.TopCenter) {
                if (failed != null) {
                    EmptyState(
                        title = stringResource(R.string.home_sync_failed, failed.first),
                        message = errorText(context, failed.second),
                        icon = R.drawable.ic_alert,
                        actionLabel = stringResource(R.string.common_retry),
                        onAction = {
                            syncError = null
                            syncAsked.clear()
                            reloadTick++
                        },
                    )
                } else {
                    Column(
                        Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp))
                            .background(Tsr.colors.surface).padding(24.dp),
                        verticalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        Text(stringResource(R.string.nav_home), style = Tsr.type.caption, color = Tsr.colors.accent)
                        Text(stringResource(R.string.home_empty_title), style = Tsr.type.headline, color = Tsr.colors.fg)
                        Text(stringResource(R.string.home_empty_body), style = Tsr.type.body, color = Tsr.colors.fgMuted)
                        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            ActionButton(stringResource(R.string.home_browse_live), { nav.go("live") },
                                modifier = Modifier.defaultFocus(), icon = R.drawable.ic_live)
                            ActionButton(stringResource(R.string.nav_guide), { nav.go("guide") }, icon = R.drawable.ic_guide)
                            ActionButton(stringResource(R.string.nav_search), { nav.go("search") }, icon = R.drawable.ic_search)
                        }
                    }
                }
            }
        } else {
            Spinner(Modifier.align(Alignment.Center), size = 40.dp, text = syncText(progress) ?: stringResource(R.string.home_preparing))
        }

        // "Demo: Movies 2 of 3" while a catalog sync runs behind the content.
        val text = syncText(progress)
        if (text != null && rows.isNotEmpty()) {
            Row(
                Modifier
                    .align(Alignment.TopEnd)
                    .padding(end = layout.screenW - layout.contentRight, top = layout.safeY)
                    .clip(RoundedCornerShape(50))
                    .background(Tsr.colors.surface2)
                    .padding(start = 8.dp, end = 14.dp, top = 5.dp, bottom = 5.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Spinner(size = 16.dp)
                Spacer(Modifier.width(8.dp))
                Text(text, style = Tsr.type.caption, color = Tsr.colors.fgMuted, maxLines = 1)
            }
        }
    }
}

/** The line for a running sync, null when none runs. */
@Composable
private fun syncText(p: SyncProgress?): String? {
    if (p == null || !p.active) return null
    val context = LocalContext.current
    val name = App.get().store.source(p.sourceId)?.name ?: ""
    val stage = syncStageText(context, p.stage)
    return if (p.total > 0) {
        stringResource(R.string.home_preparing_count, name, stage, p.done, p.total)
    } else {
        stringResource(R.string.home_preparing_stage, name, stage)
    }
}

private fun actionIcon(name: String): Int? = when (name) {
    "play" -> R.drawable.ic_play
    "series" -> R.drawable.ic_series
    "check" -> R.drawable.ic_check
    else -> null
}

@Composable
private fun Hero(
    hero: HomeHero,
    info: HeroInfo?,
    meta: String,
    actions: List<HomeAction>,
    buttons: List<FocusRequester>,
    onAction: (id: String) -> Unit,
    onMenu: () -> Unit,
    onFocus: (index: Int, focused: Boolean) -> Unit,
) {
    val colors = Tsr.colors
    val layout = Tsr.layout
    val context = LocalContext.current
    val card = hero.card
    val backdrop = info?.backdrop?.takeIf { it.isNotEmpty() && it != card.image } ?: ""
    var backdropReady by remember(backdrop) { mutableStateOf(false) }
    var titleLines by remember(card.key) { mutableIntStateOf(1) }
    Box(Modifier.fillMaxWidth().height(HERO_H.dp).background(
        Brush.horizontalGradient(listOf(colors.bg, colors.surface2, colors.bg)),
    )) {
        // A wide backdrop replaces the poster art once it has loaded.
        if (backdrop.isNotEmpty()) {
            AsyncImage(
                model = backdrop, contentDescription = null, contentScale = ContentScale.Crop,
                modifier = Modifier.offset(x = 360.dp).size(600.dp, 310.dp).alpha(if (backdropReady) 1f else 0f),
                onSuccess = { backdropReady = true },
            )
            Box(Modifier.offset(x = 358.dp).size(260.dp, 310.dp).background(Brush.horizontalGradient(listOf(colors.surface2, Color.Transparent))))
            Box(Modifier.offset(x = 358.dp, y = 200.dp).size(602.dp, 110.dp).background(Brush.verticalGradient(listOf(Color.Transparent, colors.bg))))
        }
        if (!backdropReady && card.image.isNotEmpty()) {
            AsyncImage(
                model = card.image, contentDescription = null, contentScale = ContentScale.Crop,
                modifier = Modifier.offset(760.dp, 36.dp).size(135.dp, 202.dp).clip(RoundedCornerShape(6.dp)),
            )
        }
        Column(Modifier.padding(start = layout.contentX, top = 34.dp).width(480.dp)) {
            Text(
                stringResource(if (hero.resume) R.string.home_kicker_resume else R.string.home_kicker_new),
                modifier = Modifier.clip(RoundedCornerShape(16.dp)).background(colors.selected)
                    .padding(horizontal = 12.dp, vertical = 3.dp),
                style = Tsr.type.caption, fontWeight = FontWeight.Bold, color = colors.accent,
            )
            Text(
                card.title, style = Tsr.type.display, color = colors.fg, maxLines = 2, overflow = TextOverflow.Ellipsis,
                onTextLayout = { titleLines = it.lineCount },
            )
            Spacer(Modifier.height(5.dp))
            Text(meta, style = Tsr.type.body, color = colors.fgMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Spacer(Modifier.height(4.dp))
            Text(
                info?.plot ?: "", Modifier.width(470.dp), style = Tsr.type.body, color = colors.fgMuted,
                maxLines = if (titleLines > 1) 1 else 2, overflow = TextOverflow.Ellipsis,
            )
        }
        if (card.progress > 0) {
            ProgressBar(card.progress.toFloat(), Modifier.offset(layout.contentX, 205.dp).width(210.dp))
        }
        Row(Modifier.offset(layout.contentX, 220.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            actions.forEachIndexed { index, action ->
                key(action.id) {
                    ActionButton(
                        text = homeLabel(context, action.label),
                        onClick = { onAction(action.id) },
                        modifier = Modifier
                            .widthIn(min = 110.dp)
                            .focusRequester(buttons[index])
                            .onFocusChanged { onFocus(index, it.isFocused) }
                            .defaultFocus(index == 0),
                        icon = actionIcon(action.icon),
                        onMenu = onMenu,
                    )
                }
            }
        }
    }
}
