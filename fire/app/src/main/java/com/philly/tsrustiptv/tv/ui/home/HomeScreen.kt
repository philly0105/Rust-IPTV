// Home (home area): up to six picks at the top (Home.pickHeroes), one of them open: its picture
// runs behind the tab bar and gives the room its colour, with its title, facts, plot and buttons
// over it and the picks as small stills under them; resting on a still opens that pick. Then the
// rows (Home.homeRows): Up next (half-watched titles and favourite channels in turn), On now, new
// movies, new shows, My List. Empty rows are hidden.
//
// Up and Down move between the rows; Up from the top one is plain focus movement into the tab bar. The page
// stays put while the focused row fits above the footer, else it slides that row up under the tab
// bar and fades out the rows above it. Back from a lower row returns to the top row; from the top
// row it falls through, so the shell moves focus to the tabs. HomeResolver resolves the Store
// lists off the main thread; the result is applied in place, so focus stays on the same card
// across reloads. A load is made under a stamp of everything it reads (HomeStamp): the screen
// loads again when it is on top and the stamp has moved (a Store write, a sync, the parental
// session), not each time it comes back on top. The last load outlives the screen (HomeMemory),
// so a Home opened again has its rails in its first frame and brings them up to date in place.
// The first Home after a start does the same with the one the last run left on disk (Cache.home).
// A rail is composed once the page brings it into view, and the one under it after focus has
// rested: a Home that opens composes the rails it shows, not all six.
package com.philly.tsrustiptv.tv.ui.home

import androidx.activity.compose.LocalActivity
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloatAsState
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
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.tv.material3.Text
import com.philly.tsrustiptv.core.ErrorCode
import com.philly.tsrustiptv.core.HeroInfo
import com.philly.tsrustiptv.core.HeroWhy
import com.philly.tsrustiptv.core.Home
import com.philly.tsrustiptv.core.HomeAction
import com.philly.tsrustiptv.core.HomeCard
import com.philly.tsrustiptv.core.HomeHero
import com.philly.tsrustiptv.core.HomeLoad
import com.philly.tsrustiptv.core.HomeRail
import com.philly.tsrustiptv.core.HomeResolver
import com.philly.tsrustiptv.core.Kind
import com.philly.tsrustiptv.core.Live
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
import com.philly.tsrustiptv.tv.ui.fadeInto
import com.philly.tsrustiptv.tv.ui.isBackKey
import com.philly.tsrustiptv.tv.ui.isDownKey
import com.philly.tsrustiptv.tv.ui.isPlayKey
import com.philly.tsrustiptv.tv.ui.isRepeat
import com.philly.tsrustiptv.tv.ui.isRightKey
import com.philly.tsrustiptv.tv.ui.isUpKey
import com.philly.tsrustiptv.tv.ui.onKeys
import com.philly.tsrustiptv.tv.ui.syncStageText
import com.philly.tsrustiptv.tv.ui.widgets.ActionButton
import com.philly.tsrustiptv.tv.ui.widgets.Art
import com.philly.tsrustiptv.tv.ui.widgets.ArtKind
import com.philly.tsrustiptv.tv.ui.widgets.ChannelIdent
import com.philly.tsrustiptv.tv.ui.widgets.EmptyState
import com.philly.tsrustiptv.tv.ui.widgets.HERO_REST_MS
import com.philly.tsrustiptv.tv.ui.widgets.HeroArt
import com.philly.tsrustiptv.tv.ui.widgets.LiveLine
import com.philly.tsrustiptv.tv.ui.widgets.ProgressBar
import com.philly.tsrustiptv.tv.ui.widgets.Spinner
import com.philly.tsrustiptv.tv.ui.widgets.Still
import com.philly.tsrustiptv.tv.ui.widgets.TsrShape
import com.philly.tsrustiptv.tv.ui.widgets.defaultFocus
import com.philly.tsrustiptv.tv.ui.widgets.focusLift
import com.philly.tsrustiptv.tv.ui.widgets.focusRing
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

private const val HERO = "hero"
private const val PICKS = "picks"

/** Where the words at the top end and the picture under them, in dp from the top of the screen. */
private const val HERO_H = 302
private const val ART_H = 420

/** Where a row sits once the page slides it up, and the first row's y without a hero, in dp. */
private const val TOP_Y = 76

/** A focused row stays where it is while its bottom is above this, in dp (the footer fade starts here). */
private const val FIT_Y = 466

/** The fade over content running under the key hint footer: its top, in dp. */
private const val FADE_Y = 468

/** The stills of the picks. */
private const val PICK_W = 110
private const val PICK_H = 62
private const val PICKS_Y = HERO_H + 12

/** The rows under the picks, in order: Home.homeRows' ids with their card types. */
private val homeRows = Home.homeRows(emptyList()).map { it.id to it.cardType }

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

    // The last load, when it may still be shown (the same sources, no Clear cache since) and has
    // anything to show: its rails are in the first frame, built under the parental rules of now.
    val seed = remember<Pair<HomeMemory.Kept, List<HomeRail>>?> {
        val kept = HomeMemory.last ?: return@remember null
        val now = resolver.stamp(change.stamp, sourcesChanged, unlocked, kept.stamp.tick, app.store.sources().map { it.id })
        if (!kept.stamp.showsUnder(now)) return@remember null
        val rails = home.homeRails(kept.load)
        if (rails.all { it.cards.isEmpty() }) null else kept to rails
    }
    // The first Home of the process: the rails of the last run, from disk, under the same rules.
    val saved = remember { if (HomeMemory.last == null) app.cache.home else null }
    val savedRails = remember { saved?.let(home::fromSaved)?.let(home::homeRails)?.takeIf { rails -> rails.any { it.cards.isNotEmpty() } } }
    val opening = seed?.second ?: savedRails
    // False while the rails are the ones from disk: until the load under way has answered, their
    // cards only show (they hold nothing to play), and nothing is asked for them.
    var fresh by remember { mutableStateOf(savedRails == null) }
    // The load on screen with its stamp, and whether this screen made it (or took it from memory).
    val onScreen = remember { arrayOf(seed?.first) }
    val loadedHere = remember { booleanArrayOf(false) }

    val states = remember {
        val first = opening?.let(Home::homeRows)
        homeRows.associate { (id, _) ->
            id to RailState().also { state -> first?.firstOrNull { it.id == id }?.let { state.setCards(it.cards) } }
        }
    }
    // The lists the rows were made from: zapping from a channel walks through all of its list.
    val lists = remember { arrayOf(opening ?: emptyList()) }
    var loaded by remember { mutableStateOf(opening != null) }
    // Counts the loads applied, and starts at 0 for rails from memory too: what's on is asked once
    // the load below has answered or found the rails standing. Asked from the first frame, its
    // listing request would be aborted by the load that follows at once, and sent again.
    var applied by remember { mutableIntStateOf(0) }
    // Goes on from the kept load's count, so a Home opened again finds its stamp standing.
    var reloadTick by remember { mutableIntStateOf(seed?.first?.stamp?.tick ?: 0) }
    var picks by remember { mutableStateOf(opening?.let(Home::pickHeroes) ?: emptyList()) }
    // The pick that is open, and the still that has focus or had it last: it opens after a rest.
    var pickIndex by remember { mutableIntStateOf(0) }
    var stillIndex by remember { mutableIntStateOf(0) }
    val hero = picks.getOrNull(pickIndex)
    val heroActions = remember(hero?.card, change.stamp) { hero?.let { home.heroActions(it.card) } ?: emptyList() }
    // The picks' details as they were last shown: a Home opened again has its picture and plot at once.
    val infos = remember {
        mutableStateMapOf<String, HeroInfo>().apply {
            if (seed != null) putAll(HomeMemory.infos)
            if (savedRails != null) saved?.hero?.let { put(saved.heroKey, it) }
        }
    }
    var heroIndex by remember { mutableIntStateOf(0) }
    val heroButtons = remember { List(2) { FocusRequester() } }
    val stills = remember { List(Home.PICKS) { FocusRequester() } }
    var picksFocused by remember { mutableStateOf(false) }
    val now = remember { mutableStateMapOf<String, NowPatch>() }
    // What the guide answered, by source and channel id, with when it was asked.
    val nowCache = remember { HashMap<String, MutableMap<String, NowEntry>>() }

    // The row that has focus, or had it last.
    var rowId by remember { mutableStateOf(HERO) }
    val rowAt = remember { intArrayOf(0) }
    var heroFocused by remember { mutableStateOf(false) }
    var refocus by remember { mutableStateOf(false) }

    var missingDetails by remember { mutableStateOf(seed?.let { Home.missingDetails(Home.homeRows(it.second)[0].cards, emptySet()) } ?: emptyList()) }
    val detailsAsked = remember { HashSet<String>() }
    var detailsPaused by remember { mutableStateOf(false) }
    val syncAsked = remember { HashSet<String>() }
    var syncsRunning by remember { mutableIntStateOf(0) }
    var syncError by remember { mutableStateOf<Pair<String, Outcome.Err>?>(null) }

    val railRows = homeRows.map { it.first }.filter { states.getValue(it).cards.isNotEmpty() }
    val rows = (if (hero != null) listOf(HERO) else emptyList()) + (if (picks.size > 1) listOf(PICKS) else emptyList()) + railRows
    val currentRows by rememberUpdatedState(rows)
    // A function: effects call it long after the composition they started in.
    fun rowFocused(): Boolean = when (rowId) {
        HERO -> heroFocused
        PICKS -> picksFocused
        else -> states[rowId]?.hasFocus == true
    }
    val focusedAt = if (rowFocused()) rows.indexOf(rowId) else -1

    // The rails composed so far (see the layout below): one stays composed once it was.
    var composedRails by remember { mutableStateOf(emptySet<String>()) }

    fun focusRow(id: String) {
        if (id == HERO) {
            tryFocus(heroButtons[heroIndex.coerceIn(0, (heroActions.size - 1).coerceAtLeast(0))])
        } else if (id == PICKS) {
            tryFocus(stills[stillIndex.coerceIn(0, (picks.size - 1).coerceAtLeast(0))])
        } else {
            // A rail that takes focus is composed, wherever the page stands.
            if (id !in composedRails) composedRails = composedRails + id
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
        val rowsNow = Home.homeRows(rails)
        for (row in rowsNow) {
            val kept = states.getValue(row.id).setCards(row.cards)
            if (had == row.id && !kept) lost = true
        }
        lists[0] = rails
        fresh = true
        val next = Home.pickHeroes(rails)
        val open = hero?.card
        // Someone who has walked the picks stays on theirs; otherwise the first one is open.
        val at = if (pickIndex == 0) 0 else next.indexOfFirst { it.card.key == open?.key }.coerceAtLeast(0)
        val buttons = next.getOrNull(at)?.let { home.heroActions(it.card) } ?: emptyList()
        if (had == HERO && buttons.map { it.id } != heroActions.map { it.id }) lost = true
        if (had == PICKS && next.size < 2) lost = true
        picks = next
        pickIndex = at
        stillIndex = at
        HomeMemory.top = next.firstOrNull()?.card?.key
        HomeMemory.infos.keys.retainAll(next.mapTo(HashSet()) { it.card.key })
        loaded = true
        applied++
        syncMissing(data.missing)
        missingDetails = Home.missingDetails(rowsNow[0].cards, detailsAsked)
        if (lost) {
            refocus = true
        } else if (had != null && had != HERO) {
            // The focused card may have moved along its row.
            focusRow(had)
        }
    }

    var pressed by remember { mutableStateOf<Job?>(null) }

    /**
     * Runs what a key asks of a card. A press on a card from disk waits for the load, a moment
     * away, and then acts on the card the load brought (on none when the title is gone).
     */
    fun onCard(card: HomeCard, run: (HomeCard) -> Unit) {
        pressed?.cancel()
        if (fresh) {
            run(card)
            return
        }
        pressed = scope.launch {
            snapshotFlow { fresh }.first { it }
            lists[0].firstOrNull { it.id == card.listId }?.cards?.firstOrNull { it.key == card.key }?.let(run)
        }
    }

    /** What zapping walks through from a channel: the list it came from. */
    fun zapOf(card: HomeCard): List<HomeCard> = if (card.kind == Kind.LIVE) lists[0].firstOrNull { it.id == card.listId }?.cards ?: emptyList() else emptyList()

    // ---- data ----

    // A still that focus rests on opens its pick. It goes on when focus leaves the stills: Up from
    // one lands on its buttons.
    LaunchedEffect(stillIndex, picks) {
        if (stillIndex == pickIndex || stillIndex !in picks.indices) return@LaunchedEffect
        delay(HERO_REST_MS)
        pickIndex = stillIndex
        heroIndex = 0
    }

    LaunchedEffect(active, change.stamp, sourcesChanged, unlocked, reloadTick) {
        if (!active) return@LaunchedEffect
        val ids = app.store.sources().map { it.id }
        val fileStamp = app.cache.homeStamp()
        // Taken before the load: a catalog write that lands during it counts against the stamp.
        var stamp = resolver.stamp(change.stamp, sourcesChanged, unlocked, reloadTick, ids)
        val last = onScreen[0]
        if (last != null && last.stamp == stamp && !resolver.detailsArrived(last.load)) {
            // Nothing a load reads has changed (a menu closed, a title page was left, Home was
            // opened again): the rails stand. A source without a catalog is still synced once,
            // and rails from memory get their what's on.
            syncMissing(last.load.missing)
            if (applied == 0) applied = 1
            return@LaunchedEffect
        }
        // Writes come in bursts: wait for the last one. Rails from memory are brought up to date at once.
        if (loadedHere[0]) {
            delay(300)
            stamp = resolver.stamp(change.stamp, sourcesChanged, unlocked, reloadTick, ids)
        }
        val data = resolver.load(home.requestLists(Home.homeLists), ids, 30, Home.railLimits, home::shows)
        show(data)
        loadedHere[0] = true
        val kept = HomeMemory.Kept(stamp, data, fileStamp)
        onScreen[0] = kept
        HomeMemory.last = kept
        HomeMemory.save(app, home)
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
    // is on top and the app is in front: what the guide holds at once, then the others from the
    // provider one at a time, each card with its own answer (Home.whatsOn). A channel is asked
    // again after 10 minutes or once its programme has ended, like Live TV does, so a guide
    // without data (or a failing panel) isn't asked every minute; the cards redraw from the cache
    // each minute.
    val lifecycleState by LocalLifecycleOwner.current.lifecycle.currentStateFlow.collectAsState()
    val ticking = active && lifecycleState.isAtLeast(Lifecycle.State.STARTED)
    LaunchedEffect(ticking, applied) {
        if (!ticking || applied == 0) return@LaunchedEffect
        while (true) {
            val cards = states.values.flatMap { it.cards }.filter { it.kind == Kind.LIVE }
            fun draw(some: List<HomeCard>) {
                val t = nowSec()
                for (card in some) {
                    val entry = nowCache[card.sourceId]?.get(card.id)
                    val patch = Home.nowPatch(card, mapOf(card.id to NowNext(Live.cachedNow(entry, t))), t)
                    if (patch != null) now[card.key] = patch else now.remove(card.key)
                }
            }
            draw(cards)
            Home.whatsOn(
                cards, nowCache,
                guide = { sourceId, channels, fetch -> app.epg.nowNext(sourceId, channels, fetch, fetchMax = 1).getOrNull() },
                show = { sourceId, ids -> draw(cards.filter { it.sourceId == sourceId && it.id in ids }) },
            )
            delay(60_000)
        }
    }

    // The open pick's details (plot, genre, backdrop). A locked title's wait for the PIN, as on its page.
    val heroCard = hero?.card
    LaunchedEffect(heroCard?.key, active, unlocked, fresh) {
        val card = heroCard
        if (card == null || !active || !fresh || card.kind == Kind.LIVE || home.isLocked(card)) return@LaunchedEffect
        // Details from disk show meanwhile and are asked for all the same, once.
        if (card.key in HomeMemory.infos) return@LaunchedEffect
        val info = when {
            card.kind == Kind.MOVIE -> app.catalog.movieInfo(card.sourceId, card.id).getOrNull()?.hero()
            card.kind == Kind.SERIES -> app.catalog.seriesInfo(card.sourceId, card.id).getOrNull()?.hero()
            card.kind == Kind.EPISODE && card.seriesId.isNotEmpty() -> app.catalog.seriesInfo(card.sourceId, card.seriesId).getOrNull()?.hero()
            else -> null
        }
        if (info != null) {
            infos[card.key] = info
            HomeMemory.infos[card.key] = info
            if (card.key == HomeMemory.top) HomeMemory.save(app, home)
        }
    }

    // ---- state: content, a wait, or the empty state ----

    val waiting = !loaded || syncsRunning > 0 || syncing
    val failed = syncError
    val showEmpty = rows.isEmpty() && (!waiting || failed != null)

    // The time from launch to Home's rails, for logcat ("Fully drawn"): the frame that has them is
    // on its way when the next one starts.
    val activity = LocalActivity.current
    LaunchedEffect(rows.isNotEmpty()) {
        if (rows.isEmpty() || HomeMemory.reported) return@LaunchedEffect
        withFrameNanos { }
        HomeMemory.reported = true
        activity?.reportFullyDrawn()
    }

    // What Select does on the focused card, for the footer. Read through a derived state: moving
    // along a rail composes the screen again only when the label changes, not for every card.
    val okLabel by remember(actions) {
        derivedStateOf {
            val id = rowId
            if (id == HERO) null else if (id == PICKS) picks.getOrNull(stillIndex)?.card?.takeIf { picksFocused }?.let(actions::okLabel) else states[id]?.takeIf { it.hasFocus }?.focused?.let(actions::okLabel)
        }
    }
    val cardLabel = okLabel
    // Back from a lower row goes to the top row; from the top row the shell moves focus to the tabs.
    val backHint = Hint(stringResource(R.string.hint_back), stringResource(if (focusedAt > 0) R.string.home_hint_top else R.string.hint_tabs))
    // The footer keeps its hints while a menu is open over the screen.
    if (active) ScreenHints(
        *when {
            cardLabel != null -> listOf(
                Hint(stringResource(R.string.hint_ok), cardLabel),
                Hint(stringResource(R.string.hint_options), stringResource(R.string.hint_options_label)),
                Hint(stringResource(R.string.hint_revfwd), stringResource(R.string.hint_page)),
                backHint,
            )
            focusedAt >= 0 -> listOf(Hint(stringResource(R.string.hint_options), stringResource(R.string.hint_options_label)), backHint)
            showEmpty -> listOf(
                Hint(stringResource(R.string.hint_ok), stringResource(if (failed != null) R.string.common_retry else R.string.home_browse_live)),
                backHint,
            )
            else -> emptyList()
        }.toTypedArray(),
    )

    // ---- layout ----

    // Each row's y on the page, and the page's y for the focused row: it stays at 0 while that row
    // fits above the footer, else the row moves up to TOP_Y.
    val rowY = HashMap<String, Int>()
    var y = if (HERO in rows) PICKS_Y else TOP_Y
    if (PICKS in rows) {
        rowY[PICKS] = y
        y += PICK_H + RAIL_GAP
    }
    for ((id, cardType) in homeRows) {
        if (id !in rows) continue
        rowY[id] = y
        y += Home.railHeight(cardType) + RAIL_GAP
    }
    if (focusedAt >= 0) rowAt[0] = focusedAt
    fun rowHeight(id: String): Int = if (id == PICKS) PICK_H else Home.railHeight(homeRows.first { it.first == id }.second)
    val pageTarget = if (rowId != HERO && rowId in rows) Home.pageY(rowY.getValue(rowId), rowHeight(rowId), TOP_Y, FIT_Y) else 0
    val pageY by animateDpAsState(pageTarget.dp, tween(layout.focusMs + 40), label = "page")
    // Once the page has moved, the rows above the focused one fade out: they would sit under the tabs.
    val shownFrom = if (pageTarget == 0) 0 else rows.indexOf(rowId).coerceAtLeast(0)

    // A rail is composed from the moment the page, placed for the focused row, has its top above
    // the footer; the rails further down wait (their places are kept by `rowY`). The row under the
    // focused one is always among those in view, so Down lands on cards that are there.
    val inView = railRows.filter { rowY.getValue(it) + pageTarget < layout.hintsY.value }
    val composed = if (composedRails.containsAll(inView)) composedRails else composedRails + inView
    if (composed !== composedRails) SideEffect { composedRails = composed }
    // Once focus has rested, the rail under the last one in view follows: the next Down slides
    // onto cards that are composed, with their pictures on the way. Not while focus is in the tab
    // bar: a Home opened from there, or passed through, composes nothing under the footer.
    val ahead = Home.railAhead(railRows, inView, nav.tabsFocused)
    LaunchedEffect(ahead) {
        if (ahead == null || ahead in composedRails) return@LaunchedEffect
        delay(400)
        composedRails = composedRails + ahead
    }

    Box(
        Modifier.fillMaxSize().onKeys { key ->
            val list = currentRows
            val at = focusedAt
            when {
                // Up from the top row is plain focus movement: it lands in the tab bar.
                key.isUpKey && at == 0 -> false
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
                at >= 0 && rowId == PICKS && key.isRightKey -> stillIndex >= picks.size - 1
                at >= 0 && (rowId == HERO || rowId == PICKS) && key.isPlayKey -> {
                    val card = picks.getOrNull(if (rowId == PICKS) stillIndex else pickIndex)?.card
                    if (card != null && !key.isRepeat) onCard(card) { actions.act(it, Home.playAction(it), zapOf(it)) }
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
                    if (shown != null) {
                        // A locked title shows no details until the PIN (the screen recomposes on
                        // `unlocked`, which it reads).
                        val info = if (home.isLocked(shown.card)) null else infos[shown.card.key]
                        // Read in the layer, as the rows' fades are: a fade composes nothing again.
                        val heroAlpha = animateFloatAsState(if (pageTarget == 0) 1f else 0f, tween(layout.focusMs), label = "hero")
                        Box(Modifier.graphicsLayer { alpha = heroAlpha.value }) {
                            HeroArt(artOf(shown.card, info), ART_H.dp)
                            Hero(
                                hero = shown,
                                now = now[shown.card.key],
                                info = info,
                                meta = remember(shown, info) { home.heroMeta(shown.card, info) },
                                actions = heroActions,
                                buttons = heroButtons,
                                onAction = { action -> onCard(shown.card) { actions.act(it, action, zapOf(it)) } },
                                onMenu = { onCard(shown.card) { actions.showMenu(it, zapOf(it)) } },
                                onFocus = { index, focused ->
                                    if (focused) {
                                        heroIndex = index
                                        rowId = HERO
                                    }
                                    if (focused || heroIndex == index) heroFocused = focused
                                },
                            )
                            if (PICKS in rows) {
                                PicksRow(
                                    picks = picks,
                                    open = pickIndex,
                                    infos = infos,
                                    requesters = stills,
                                    modifier = Modifier
                                        .offset(layout.contentX, PICKS_Y.dp)
                                        .onFocusChanged {
                                            picksFocused = it.hasFocus
                                            if (it.hasFocus) rowId = PICKS
                                        },
                                    onFocus = { stillIndex = it },
                                    onOpen = { card -> onCard(card) { actions.act(it, Home.defaultAction(it), zapOf(it)) } },
                                    onMenu = { card -> onCard(card) { actions.showMenu(it, zapOf(it)) } },
                                )
                            }
                        }
                    }
                    for ((id, cardType) in homeRows) {
                        val top = rowY[id] ?: continue
                        if (id !in composed) continue
                        val state = states.getValue(id)
                        key(id) {
                            HomeRailRow(
                                state = state,
                                title = railTitle(context, id),
                                cardType = cardType,
                                viewWidth = layout.contentRight - layout.contentX,
                                rowWidth = layout.screenW - layout.contentX,
                                modifier = Modifier
                                    .offset(layout.contentX, top.dp)
                                    .rowAlpha(rows.indexOf(id) >= shownFrom)
                                    .onFocusChanged { if (it.hasFocus) rowId = id },
                                defaultFocus = rows.firstOrNull() == id,
                                now = now,
                                onSelect = { card -> onCard(card) { actions.act(it, Home.defaultAction(it), zapOf(it)) } },
                                onPlay = { card -> onCard(card) { actions.act(it, Home.playAction(it), zapOf(it)) } },
                                onMenu = { card -> onCard(card) { actions.showMenu(it, zapOf(it)) } },
                            )
                        }
                    }
                }
                // Rows running on under the footer fade out instead of ending in a hard cut.
                Box(
                    Modifier
                        .offset(y = FADE_Y.dp)
                        .fillMaxWidth()
                        .height(layout.hintsY - FADE_Y.dp)
                        .fadeInto(Tsr.wash),
                )
            }
        } else if (showEmpty) {
            Box(Modifier.offset(layout.contentX, 130.dp).width(layout.contentRight - layout.contentX), contentAlignment = Alignment.TopCenter) {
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
                    EmptyState(
                        title = stringResource(R.string.home_empty_title),
                        message = stringResource(R.string.home_empty_body),
                        icon = R.drawable.ic_home,
                        actionLabel = stringResource(R.string.home_browse_live),
                        onAction = { nav.go("live") },
                    )
                }
            }
        } else {
            Spinner(Modifier.align(Alignment.Center), size = 40.dp, text = syncText(progress) ?: stringResource(R.string.home_preparing))
        }

        // "Demo: Movies 2 of 3" while a catalog sync runs behind the content: on the footer's line,
        // at the right, clear of the tab bar's clock and the toast.
        val text = syncText(progress)
        if (text != null && rows.isNotEmpty()) {
            Row(
                Modifier
                    .align(Alignment.TopEnd)
                    .padding(end = layout.screenW - layout.contentRight, top = layout.hintsY - 1.dp)
                    .clip(RoundedCornerShape(50))
                    .background(Tsr.colors.deep)
                    .padding(start = 6.dp, end = 12.dp, top = 3.dp, bottom = 3.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Spinner(size = 14.dp)
                Spacer(Modifier.width(8.dp))
                Text(text, style = Tsr.type.caption, color = Tsr.colors.fgMuted, maxLines = 1)
            }
        }
    }
}

/**
 * A row fades out (and back in) as the page moves past it. The fade is read where the row's layer
 * is drawn, so its frames compose nothing again. The layer does not clip: it is there at rest too,
 * and a focused card grows past its rail's edge.
 */
@Composable
private fun Modifier.rowAlpha(shown: Boolean): Modifier {
    val alpha = animateFloatAsState(if (shown) 1f else 0f, tween(Tsr.layout.focusMs), label = "row")
    return graphicsLayer { this.alpha = alpha.value }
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
    "plus" -> R.drawable.ic_plus
    "info" -> R.drawable.ic_info
    "live" -> R.drawable.ic_live
    else -> null
}

/** The picture of a pick: its backdrop, its poster until (or unless) there is one, or its channel's card. */
private fun artOf(card: HomeCard, info: HeroInfo?): Art {
    val backdrop = info?.backdrop?.takeIf { it.isNotEmpty() && it != card.image }
    return when {
        card.kind == Kind.LIVE -> Art(card.image, card.title, ArtKind.CHANNEL)
        backdrop != null -> Art(backdrop, card.title)
        else -> Art(card.image, card.title, ArtKind.POSTER)
    }
}

/**
 * The open pick's words and buttons, laid out upwards from the buttons: a title without a plot (or
 * with a two-line name) leaves the room above it to the picture.
 */
@Composable
private fun Hero(
    hero: HomeHero,
    now: NowPatch?,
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
    val live = hero.why == HeroWhy.LIVE
    // A channel's programme is what is worth watching: the channel stands on the line under it.
    val title = if (live) now?.subtitle ?: card.title else card.title
    var titleLines by remember(title) { mutableIntStateOf(1) }
    Box(Modifier.fillMaxWidth().height(HERO_H.dp)) {
        Column(Modifier.align(Alignment.BottomStart).padding(start = layout.contentX).width(560.dp)) {
            Text(
                title, style = Tsr.type.bill(title, 0.86f), color = colors.onImage, maxLines = 2, overflow = TextOverflow.Ellipsis,
                onTextLayout = { titleLines = it.lineCount },
            )
            Spacer(Modifier.height(8.dp))
            if (live) {
                LiveLine(if (now != null) card.title else card.group, color = colors.onImageMuted)
            } else {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    val why = stringResource(
                        when (hero.why) {
                            HeroWhy.RESUME -> R.string.home_kicker_resume
                            HeroWhy.SAVED -> R.string.home_kicker_saved
                            else -> R.string.home_kicker_new
                        },
                    )
                    Text(why, style = Tsr.type.body, fontWeight = FontWeight.SemiBold, color = colors.onImage, maxLines = 1, softWrap = false)
                    if (meta.isNotEmpty()) Text("  ·  $meta", style = Tsr.type.body, color = colors.onImageMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
            val progress = if (live) now?.progress ?: 0.0 else card.progress
            if (progress > 0) {
                Spacer(Modifier.height(9.dp))
                ProgressBar(progress.toFloat(), Modifier.width(220.dp), height = 4.dp)
            }
            val plot = info?.plot ?: ""
            if (plot.isNotEmpty()) {
                Spacer(Modifier.height(8.dp))
                Text(
                    plot, Modifier.width(500.dp), style = Tsr.type.body, color = colors.onImageMuted,
                    maxLines = if (titleLines > 1) 1 else 2, overflow = TextOverflow.Ellipsis,
                )
            }
            Spacer(Modifier.height(14.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                actions.forEachIndexed { index, action ->
                    key(action.id) {
                        ActionButton(
                            text = homeLabel(context, action.label),
                            onClick = { onAction(action.id) },
                            modifier = Modifier
                                .widthIn(min = 112.dp)
                                .focusRequester(buttons[index])
                                .onFocusChanged { onFocus(index, it.isFocused) }
                                .defaultFocus(index == 0),
                            icon = actionIcon(action.icon),
                            primary = index == 0,
                            onMenu = onMenu,
                        )
                    }
                }
            }
        }
    }
}

/**
 * The picks as small stills, the open one lit. `requesters` holds one per pick; `onFocus` gets the
 * index of the still that gains focus.
 */
@Composable
private fun PicksRow(
    picks: List<HomeHero>,
    open: Int,
    infos: Map<String, HeroInfo>,
    requesters: List<FocusRequester>,
    modifier: Modifier,
    onFocus: (Int) -> Unit,
    onOpen: (HomeCard) -> Unit,
    onMenu: (HomeCard) -> Unit,
) {
    Row(modifier, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        picks.forEachIndexed { index, pick ->
            val card = pick.card
            key(card.key) {
                var focused by remember { mutableStateOf(false) }
                Box(
                    Modifier
                        .focusLift(focused)
                        .size(PICK_W.dp, PICK_H.dp)
                        .focusRequester(requesters[index])
                        .focusRing(onClick = { onOpen(card) }, onMenu = { onMenu(card) }, onFocus = {
                            focused = it
                            if (it) onFocus(index)
                        })
                        .clip(TsrShape),
                ) {
                    if (card.kind == Kind.LIVE) {
                        ChannelIdent(card.image, card.title, Modifier.fillMaxSize())
                    } else {
                        // The backdrop only once the pick has been open: the poster is on hand.
                        val backdrop = infos[card.key]?.backdrop.orEmpty()
                        Still(backdrop.ifEmpty { card.image }, card.title, Modifier.fillMaxSize(), poster = backdrop.isEmpty())
                    }
                    // The others stand back a little.
                    if (index != open && !focused) Box(Modifier.fillMaxSize().background(Color.Black.copy(alpha = 0.35f)))
                }
            }
        }
    }
}
