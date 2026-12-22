// Home (home area, a port of the Roku HomeScreen): a hero for the top Continue watching item (or
// the newest Recently added title) with its backdrop running behind the tab bar, its details and
// buttons; then Your library (shortcut tiles that open Library on one of its sections) and the
// rails: Continue watching, Favorite channels (with what's on), Recently watched channels, My
// List, Recently added movies and series. Empty rails are hidden.
//
// Rows, top to bottom: the hero (when there is one), Your library and the visible rails. Up and
// Down move between rows; Up from the top row is plain focus movement into the tab bar. The page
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
import androidx.compose.foundation.shape.CircleShape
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
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.tv.material3.Icon
import androidx.tv.material3.Text
import coil3.compose.AsyncImage
import com.philly.tsrustiptv.core.ErrorCode
import com.philly.tsrustiptv.core.HeroInfo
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
import com.philly.tsrustiptv.tv.ui.isBackKey
import com.philly.tsrustiptv.tv.ui.isDownKey
import com.philly.tsrustiptv.tv.ui.isPlayKey
import com.philly.tsrustiptv.tv.ui.isRepeat
import com.philly.tsrustiptv.tv.ui.isRightKey
import com.philly.tsrustiptv.tv.ui.isUpKey
import com.philly.tsrustiptv.tv.ui.onKeys
import com.philly.tsrustiptv.tv.ui.syncStageText
import com.philly.tsrustiptv.tv.ui.widgets.ActionButton
import com.philly.tsrustiptv.tv.ui.widgets.CellPicture
import com.philly.tsrustiptv.tv.ui.widgets.EmptyState
import com.philly.tsrustiptv.tv.ui.widgets.ProgressBar
import com.philly.tsrustiptv.tv.ui.widgets.Spinner
import com.philly.tsrustiptv.tv.ui.widgets.TsrShape
import com.philly.tsrustiptv.tv.ui.widgets.defaultFocus
import com.philly.tsrustiptv.tv.ui.widgets.focusRing
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

private const val HERO = "hero"
private const val LIBRARY = "library"

/** The hero's height in dp, from the top of the screen (its backdrop runs behind the tab bar). */
private const val HERO_H = 300

/** Where a row sits once the page slides it up, and the first row's y without a hero, in dp. */
private const val TOP_Y = 76

/** A focused row stays where it is while its bottom is above this, in dp (the footer fade starts here). */
private const val FIT_Y = 466

/** The fade over content running under the key hint footer: its top, in dp. */
private const val FADE_Y = 468

/** Your library's tiles. */
private const val TILE_W = 204
private const val TILE_H = 64
private const val LIBRARY_H = Home.RAIL_HEADER + TILE_H

/** Your library's tiles: the Library section each opens, its icon, label and line. */
private class LibraryTile(val tab: String, val icon: Int, val label: Int, val line: Int)

private val libraryTiles = listOf(
    LibraryTile("favorites", R.drawable.ic_star, R.string.home_library_favorites, R.string.home_tile_favorites),
    LibraryTile("mylist", R.drawable.ic_library, R.string.home_library_mylist, R.string.home_tile_mylist),
    LibraryTile("resume", R.drawable.ic_play, R.string.home_library_resume, R.string.home_tile_resume),
    LibraryTile("recent", R.drawable.ic_live, R.string.home_library_recent, R.string.home_tile_recent),
)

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
        homeRails.associate { (id, _) ->
            id to RailState().also { state -> opening?.firstOrNull { it.id == id }?.let { state.setCards(it.cards) } }
        }
    }
    var loaded by remember { mutableStateOf(opening != null) }
    // Counts the loads applied, and starts at 0 for rails from memory too: what's on is asked once
    // the load below has answered or found the rails standing. Asked from the first frame, its
    // listing request would be aborted by the load that follows at once, and sent again.
    var applied by remember { mutableIntStateOf(0) }
    // Goes on from the kept load's count, so a Home opened again finds its stamp standing.
    var reloadTick by remember { mutableIntStateOf(seed?.first?.stamp?.tick ?: 0) }
    var hero by remember { mutableStateOf(opening?.let { Home.pickHero(it) }) }
    var heroActions by remember { mutableStateOf(hero?.let { home.heroActions(it.card) } ?: emptyList()) }
    // The hero's details as they were last shown: a Home opened again has its backdrop and plot at once.
    var heroInfo by remember {
        mutableStateOf(
            when {
                seed != null -> HomeMemory.heroInfo
                savedRails != null -> saved?.hero?.let { saved.heroKey to it }
                else -> null
            },
        )
    }
    var heroIndex by remember { mutableIntStateOf(0) }
    val heroButtons = remember { List(2) { FocusRequester() } }
    var tileIndex by remember { mutableIntStateOf(0) }
    val tileButtons = remember { List(libraryTiles.size) { FocusRequester() } }
    var tilesFocused by remember { mutableStateOf(false) }
    val now = remember { mutableStateMapOf<String, NowPatch>() }
    // What the guide answered, by source and channel id, with when it was asked.
    val nowCache = remember { HashMap<String, MutableMap<String, NowEntry>>() }

    // The row that has focus, or had it last.
    var rowId by remember { mutableStateOf(HERO) }
    val rowAt = remember { intArrayOf(0) }
    var heroFocused by remember { mutableStateOf(false) }
    var refocus by remember { mutableStateOf(false) }

    var missingDetails by remember { mutableStateOf(seed?.let { Home.missingDetails(it.second[0].cards, emptySet()) } ?: emptyList()) }
    val detailsAsked = remember { HashSet<String>() }
    var detailsPaused by remember { mutableStateOf(false) }
    val syncAsked = remember { HashSet<String>() }
    var syncsRunning by remember { mutableIntStateOf(0) }
    var syncError by remember { mutableStateOf<Pair<String, Outcome.Err>?>(null) }

    val railRows = homeRails.map { it.first }.filter { states.getValue(it).cards.isNotEmpty() }
    // Your library shows with any other row: a Home with nothing on it shows its empty state.
    val rows = (if (hero != null && heroActions.isNotEmpty()) listOf(HERO) else emptyList()) +
        (if (railRows.isNotEmpty()) listOf(LIBRARY) else emptyList()) + railRows
    val currentRows by rememberUpdatedState(rows)
    // A function: effects call it long after the composition they started in.
    fun rowFocused(): Boolean = when (rowId) {
        HERO -> heroFocused
        LIBRARY -> tilesFocused
        else -> states[rowId]?.hasFocus == true
    }
    val focusedAt = if (rowFocused()) rows.indexOf(rowId) else -1

    // The rails composed so far (see the layout below): one stays composed once it was.
    var composedRails by remember { mutableStateOf(emptySet<String>()) }

    fun focusRow(id: String) {
        if (id == HERO) {
            tryFocus(heroButtons[heroIndex.coerceIn(0, (heroActions.size - 1).coerceAtLeast(0))])
        } else if (id == LIBRARY) {
            tryFocus(tileButtons[tileIndex])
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
        for (rail in rails) {
            val kept = states.getValue(rail.id).setCards(rail.cards)
            if (had == rail.id && !kept) lost = true
        }
        fresh = true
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
        } else if (had != null && had != HERO && had != LIBRARY) {
            // The focused card may have moved along its rail.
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
            states.getValue(card.listId).cards.firstOrNull { it.key == card.key }?.let(run)
        }
    }

    // ---- data ----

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
            val cards = homeRails.filter { it.second == HomeCard.CHANNEL }.flatMap { states.getValue(it.first).cards }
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

    // The hero's details (plot, genre, backdrop). A locked title's wait for the PIN, as on its page.
    val heroCard = hero?.card
    LaunchedEffect(heroCard?.key, active, unlocked, fresh) {
        val card = heroCard
        if (card == null || !active || !fresh || home.isLocked(card)) return@LaunchedEffect
        // Details from disk show meanwhile and are asked for all the same, once.
        if (heroInfo?.first == card.key && heroInfo === HomeMemory.heroInfo) return@LaunchedEffect
        val info = when {
            card.kind == Kind.MOVIE -> app.catalog.movieInfo(card.sourceId, card.id).getOrNull()?.hero()
            card.kind == Kind.SERIES -> app.catalog.seriesInfo(card.sourceId, card.id).getOrNull()?.hero()
            card.kind == Kind.EPISODE && card.seriesId.isNotEmpty() -> app.catalog.seriesInfo(card.sourceId, card.seriesId).getOrNull()?.hero()
            else -> null
        }
        if (info != null) {
            heroInfo = card.key to info
            HomeMemory.heroInfo = heroInfo
            HomeMemory.save(app, home)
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
            if (id == HERO || id == LIBRARY) null else states[id]?.takeIf { it.hasFocus }?.focused?.let(actions::okLabel)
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
            focusedAt >= 0 && rowId == LIBRARY -> listOf(Hint(stringResource(R.string.hint_ok), stringResource(R.string.hint_open)), backHint)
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
    var y = if (HERO in rows) HERO_H else TOP_Y
    if (LIBRARY in rows) {
        rowY[LIBRARY] = y
        y += LIBRARY_H + RAIL_GAP
    }
    for ((id, cardType) in homeRails) {
        if (id !in rows) continue
        rowY[id] = y
        y += Home.railHeight(cardType) + RAIL_GAP
    }
    if (focusedAt >= 0) rowAt[0] = focusedAt
    fun rowHeight(id: String): Int = if (id == LIBRARY) LIBRARY_H else Home.railHeight(homeRails.first { it.first == id }.second)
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
                at >= 0 && rowId == LIBRARY && key.isRightKey -> tileIndex >= libraryTiles.size - 1
                at >= 0 && rowId == HERO && key.isPlayKey -> {
                    val card = hero?.card
                    if (card != null && !key.isRepeat) onCard(card) { actions.act(it, Home.playAction(it), emptyList()) }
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
                        // Read in the layer, as the rows' fades are: a fade composes nothing again.
                        val heroAlpha = animateFloatAsState(if (pageTarget == 0) 1f else 0f, tween(layout.focusMs), label = "hero")
                        Box(Modifier.graphicsLayer { alpha = heroAlpha.value }) {
                            HeroArt(shown.card, info)
                            Hero(
                                hero = shown,
                                info = info,
                                meta = remember(shown, info) { home.heroMeta(shown.card, info) },
                                actions = heroActions,
                                buttons = heroButtons,
                                onAction = { action -> onCard(shown.card) { actions.act(it, action, emptyList()) } },
                                onMenu = { onCard(shown.card) { actions.showMenu(it, emptyList()) } },
                                onFocus = { index, focused ->
                                    if (focused) {
                                        heroIndex = index
                                        rowId = HERO
                                    }
                                    if (focused || heroIndex == index) heroFocused = focused
                                },
                            )
                        }
                    }
                    val libraryTop = rowY[LIBRARY]
                    if (libraryTop != null) {
                        LibraryRow(
                            buttons = tileButtons,
                            modifier = Modifier
                                .offset(layout.contentX, libraryTop.dp)
                                .rowAlpha(rows.indexOf(LIBRARY) >= shownFrom)
                                .onFocusChanged {
                                    tilesFocused = it.hasFocus
                                    if (it.hasFocus) rowId = LIBRARY
                                },
                            defaultFocus = rows.firstOrNull() == LIBRARY,
                            onFocus = { tileIndex = it },
                            onOpen = { openLibrary(nav, it) },
                        )
                    }
                    for ((id, cardType) in homeRails) {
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
                                onSelect = { card -> onCard(card) { actions.act(it, Home.defaultAction(it), state.cards) } },
                                onPlay = { card -> onCard(card) { actions.act(it, Home.playAction(it), state.cards) } },
                                onMenu = { card -> onCard(card) { actions.showMenu(it, state.cards) } },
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
                        .background(Brush.verticalGradient(listOf(Color.Transparent, Tsr.colors.bg))),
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
                    .background(Tsr.colors.surface2)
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
    else -> null
}

/**
 * The hero's art, full bleed from the top of the screen behind the tab bar: the backdrop on the
 * right, fading into the background towards the text on the left and the rows below, so the text
 * stays on the theme's own background (fg on Daylight's light one too). The poster stands in until
 * a backdrop has loaded, or when the title has none.
 */
@Composable
private fun HeroArt(card: HomeCard, info: HeroInfo?) {
    val colors = Tsr.colors
    val layout = Tsr.layout
    val backdrop = info?.backdrop?.takeIf { it.isNotEmpty() && it != card.image } ?: ""
    var backdropReady by remember(backdrop) { mutableStateOf(false) }
    // 16:9, from x 288 to the right edge.
    val artX = 288.dp
    val artW = layout.screenW - artX
    val artH = artW * 9 / 16
    if (backdrop.isNotEmpty()) {
        Box(Modifier.offset(x = artX).size(artW, artH).alpha(if (backdropReady) 1f else 0f)) {
            AsyncImage(
                model = backdrop, contentDescription = null, contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize(),
                onSuccess = { backdropReady = true },
            )
            Box(
                Modifier.fillMaxSize().background(
                    Brush.horizontalGradient(0f to colors.bg, 0.12f to colors.bg.copy(alpha = 0.9f), 0.5f to Color.Transparent),
                ),
            )
            Box(Modifier.fillMaxSize().background(Brush.verticalGradient(0.5f to Color.Transparent, 1f to colors.bg)))
        }
    }
    if (!backdropReady && card.image.isNotEmpty()) {
        AsyncImage(
            model = CellPicture(card.image), contentDescription = null, contentScale = ContentScale.Crop,
            modifier = Modifier.offset(layout.contentRight - 140.dp, 74.dp).size(140.dp, 210.dp).clip(RoundedCornerShape(layout.radius)),
        )
    }
}

/**
 * The hero's text and buttons, laid out upwards from the buttons at the bottom of the hero: a
 * title without a plot (or with a two-line name) leaves the room above it to the art.
 */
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
    var titleLines by remember(card.key) { mutableIntStateOf(1) }
    Box(Modifier.fillMaxWidth().height(HERO_H.dp)) {
        Column(Modifier.align(Alignment.BottomStart).padding(start = layout.contentX, bottom = 14.dp).width(500.dp)) {
            Text(
                stringResource(if (hero.resume) R.string.home_kicker_resume else R.string.home_kicker_new),
                style = Tsr.type.caption, fontWeight = FontWeight.Bold, color = colors.accentText,
            )
            Spacer(Modifier.height(2.dp))
            Text(
                card.title, style = Tsr.type.display, color = colors.fg, maxLines = 2, overflow = TextOverflow.Ellipsis,
                onTextLayout = { titleLines = it.lineCount },
            )
            if (meta.isNotEmpty()) {
                Spacer(Modifier.height(6.dp))
                Text(meta, style = Tsr.type.body, color = colors.fgMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            if (card.progress > 0) {
                Spacer(Modifier.height(8.dp))
                ProgressBar(card.progress.toFloat(), Modifier.width(220.dp))
            }
            val plot = info?.plot ?: ""
            if (plot.isNotEmpty()) {
                Spacer(Modifier.height(8.dp))
                Text(
                    plot, Modifier.width(460.dp), style = Tsr.type.body, color = colors.fgMuted,
                    maxLines = if (titleLines > 1) 1 else 2, overflow = TextOverflow.Ellipsis,
                )
            }
            Spacer(Modifier.height(16.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                actions.forEachIndexed { index, action ->
                    key(action.id) {
                        ActionButton(
                            text = homeLabel(context, action.label),
                            onClick = { onAction(action.id) },
                            modifier = Modifier
                                .widthIn(min = 120.dp)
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
}

/**
 * Your library: one tile per Library section, each opening Library on it. `buttons` holds a
 * requester per tile; `onFocus` gets the index of the tile that gains focus.
 */
@Composable
private fun LibraryRow(
    buttons: List<FocusRequester>,
    modifier: Modifier,
    defaultFocus: Boolean,
    onFocus: (Int) -> Unit,
    onOpen: (tab: String) -> Unit,
) {
    val colors = Tsr.colors
    Column(modifier) {
        Text(
            stringResource(R.string.home_rail_library), Modifier.height(Home.RAIL_HEADER.dp),
            style = Tsr.type.title, color = colors.fg, maxLines = 1,
        )
        Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
            libraryTiles.forEachIndexed { index, tile ->
                var focused by remember { mutableStateOf(false) }
                Row(
                    Modifier
                        .focusGrow(focused)
                        .size(TILE_W.dp, TILE_H.dp)
                        .focusRequester(buttons[index])
                        .defaultFocus(defaultFocus && index == 0)
                        .focusRing(onClick = { onOpen(tile.tab) }, onFocus = {
                            focused = it
                            if (it) onFocus(index)
                        })
                        .clip(TsrShape)
                        .background(if (focused) colors.selected else colors.surface2)
                        .padding(horizontal = 12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Box(
                        Modifier.size(36.dp).clip(CircleShape).background(if (focused) colors.accent else colors.surface3),
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(painterResource(tile.icon), contentDescription = null, Modifier.size(20.dp), tint = if (focused) colors.accentFg else colors.accentText)
                    }
                    Spacer(Modifier.width(12.dp))
                    Column {
                        Text(stringResource(tile.label), style = Tsr.type.body, fontWeight = FontWeight.Medium, color = colors.fg, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text(stringResource(tile.line), style = Tsr.type.caption, color = colors.fgMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
            }
        }
    }
}
