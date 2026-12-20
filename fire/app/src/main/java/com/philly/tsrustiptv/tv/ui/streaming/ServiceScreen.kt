// One streaming service's page, pushed over the wall and drawn in the service's look (the shell
// wraps it in LookScope): the wordmark, the featured title, then the sections ServiceRows.sections
// gives in the look's order. Rows page vertically as Home's do: the focused rail slides to a fixed
// line under the wordmark and the featured title fades as the rails rise.
//
// Remote (contract C 5): Left and Right along a rail stop at its ends; Up and Down move between
// rows (Up on the featured title and Down on the last rail are used up); Rewind and Fast forward
// page a rail; Select opens, Play plays or resumes, Menu opens the title's menu; Back is the
// shell's and returns to the wall.
package com.philly.tsrustiptv.tv.ui.streaming

import android.util.Log
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import com.philly.tsrustiptv.core.ServiceId
import com.philly.tsrustiptv.tv.App
import com.philly.tsrustiptv.tv.R
import com.philly.tsrustiptv.tv.ui.Hint
import com.philly.tsrustiptv.tv.ui.LocalNav
import com.philly.tsrustiptv.tv.ui.LocalScreenActive
import com.philly.tsrustiptv.tv.ui.Route
import com.philly.tsrustiptv.tv.ui.ScreenHints
import com.philly.tsrustiptv.tv.ui.Tsr
import com.philly.tsrustiptv.tv.ui.isDownKey
import com.philly.tsrustiptv.tv.ui.isUpKey
import com.philly.tsrustiptv.tv.ui.onKeys
import com.philly.tsrustiptv.tv.ui.streaming.look.ActiveLook
import com.philly.tsrustiptv.tv.ui.streaming.look.CardKind
import com.philly.tsrustiptv.tv.ui.streaming.look.LocalServiceLook
import com.philly.tsrustiptv.tv.ui.streaming.look.LookLevel
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** The featured title's row id, beside the rails' own ids. */
private const val FEATURED_ROW = "featured"

/** The wordmark: its height, and the line a focused rail slides up to, below it. */
private val MARK_H = 28.dp
private val TOP_Y = 78.dp

/** Space between rails, and the few-titles line's height. */
private val RAIL_GAP = 20.dp
private val NOTE_H = 34.dp

/** The fade over rails running on under the footer: its top. */
private val FADE_Y = 468.dp

/**
 * Rails the page composes around the one focus is on: two behind it and three ahead. With the
 * focused rail on its line a screen shows it and one or two below, so after a step Down the rails
 * in sight are already built, and after a step Up the rail above is. The rest of a page (a dozen
 * rails, up to twenty-one) is not composed: every one of them used to be built and to load its
 * posters on each opening, and held them while the page stood under a title page or the player.
 */
private const val RAILS_BEHIND = 2
private const val RAILS_AHEAD = 3

/** Steps the reveal takes in a frame while the page is in sight. */
private const val REVEAL_STEP = 3

/**
 * How long after a key rails out of sight wait before they are built, in ns. A move slides the
 * page and scrolls rows; the rail three rows ahead can wait for it to end.
 */
private const val KEY_SETTLE_NS = 250_000_000L

/**
 * Steps a frame while an entrance rests over the page. Nobody sees these frames, but the rest lasts
 * as long as they take, so they carry more than the frames in sight; still a few cards at a time,
 * because composing a whole page in one frame held the main thread for seconds.
 */
private const val BUILD_STEP = 6

/**
 * While an entrance's opening plays, the page builds one step in a frame that follows a frame on
 * time: one that came within ON_TIME_MS of the one before, or within ON_TIME_SLACK times the
 * shortest gap this build has seen, for a display or a renderer whose own pace is slower than
 * 60 Hz. A step that ran long is thus followed by frames with no step, and the motion above gets
 * them to itself.
 */
private const val ON_TIME_MS = 20f
private const val ON_TIME_SLACK = 1.5f

@Composable
fun ServiceScreen(route: Route.Service) {
    val service = ServiceId.parse(route.serviceId)
    val nav = LocalNav.current
    if (service == null) {
        ScreenHints(Hint(stringResource(R.string.hint_back), stringResource(R.string.streaming_hint_back)))
        ServiceEmpty("", onBack = { nav.back {} })
        return
    }
    val look = LocalServiceLook.current
    // The read starts here, as the page is pushed (or is the one the wall made ahead), and runs on
    // the IO pool while an entrance plays; the page composes beneath the entrance once its overlay
    // has drawn, and builds its first screen there.
    val state = rememberServiceScreenState(service)
    var reloadTick by remember(service) { mutableIntStateOf(0) }
    ServiceLoad(service, look, state, reloadTick)
    EntranceHost(service, look, pageWhole = state::firstScreenWhole) { playing, stage ->
        ServicePage(service, look, state, playing, stage, onGone = { reloadTick++ })
    }
}

/**
 * Loads the page's read on the reload triggers (contract C 5, Reloading), whether or not the page
 * is composed yet. A service opened again, or one the wall read ahead, shows that read at once.
 *
 * A read is made only under a new stamp (or when an action asked for a reload). Coming back from
 * a title page or the player with nothing changed used to read the whole page again, a query a
 * rail, while the user was already moving; so did a page that had just shown its kept read. Under
 * an equal stamp only the more-coming line can be out of date, and it is asked on its own.
 */
@Composable
private fun ServiceLoad(service: ServiceId, look: ActiveLook?, state: ServiceScreenState, reloadTick: Int) {
    val app = App.get()
    val active = LocalScreenActive.current
    val status by app.streaming.status.collectAsState()
    val unlocked by app.parental.unlocked.collectAsState()
    val change by app.store.changes.collectAsState()
    val numberAllowed = look?.level == LookLevel.FULL
    // A kept read is shown only under the same stamp.
    val stamp = serviceStamp(status.generation, unlocked, change.stamp, numberAllowed)
    val readKey = stamp to reloadTick
    remember(service) {
        state.numberAllowed = numberAllowed
        if (state.restore(stamp)) state.readUnder = readKey
    }

    LaunchedEffect(active, status.generation, unlocked, change.stamp, reloadTick) {
        if (!active) return@LaunchedEffect
        val standing = state.readUnder == readKey && (state.phase == ServicePhase.READY || state.phase == ServicePhase.FEW)
        // Writes come in bursts: wait for the last one.
        if (state.loaded && !standing) delay(300)
        state.numberAllowed = numberAllowed
        try {
            if (standing) {
                state.refreshPartial(app.streaming)
            } else {
                state.load(app.streaming, stamp)
                state.readUnder = readKey
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            // The index logs nothing of its own; the class name says enough without a title or path.
            Log.w("ServiceScreen", "load failed: ${e.javaClass.simpleName}")
        }
    }
}

/** Which card shape a row draws: Continue watching and brands have their own, the rest the look's. */
private fun kindOf(rowId: String, look: ActiveLook?): CardKind = when (rowId) {
    ROW_CONTINUE -> look?.continueKind ?: CardKind.POSTER
    ROW_BRANDS -> CardKind.WIDE
    else -> look?.cardKind ?: CardKind.POSTER
}

@Composable
private fun ServicePage(
    service: ServiceId,
    look: ActiveLook?,
    state: ServiceScreenState,
    entrancePlaying: Boolean,
    stage: () -> EntranceStage,
    onGone: () -> Unit,
) {
    val nav = LocalNav.current
    val context = LocalContext.current
    val active = LocalScreenActive.current
    val layout = Tsr.layout
    val colors = Tsr.colors
    val slideMs = Tsr.look.focusMs + 40
    val scope = rememberCoroutineScope()
    val actions = rememberStreamingActions(service, onGone)

    val showPage = state.phase == ServicePhase.READY || state.phase == ServicePhase.FEW
    val featured = state.featured
    val hasFeatured = showPage && featured.title != null
    val rails = if (showPage) state.rails else emptyList()
    val rows = (if (hasFeatured) listOf(FEATURED_ROW) else emptyList()) + rails.map { it.rowId }
    val currentRows by rememberUpdatedState(rows)
    var rowId by remember { mutableStateOf(FEATURED_ROW) }
    val railById = rails.associateBy { it.rowId }

    fun rowFocused(id: String): Boolean = if (id == FEATURED_ROW) featured.hasFocus else railById[id]?.hasFocus == true

    fun focusRow(id: String) {
        if (id == FEATURED_ROW) {
            featured.focus()
        } else {
            val rail = state.rails.firstOrNull { it.rowId == id } ?: return
            scope.launch { rail.focusAt(rail.focusIndex, rail.visible) }
        }
    }

    val focusedAt = if (rowFocused(rowId)) rows.indexOf(rowId) else -1
    SideEffect { if (focusedAt >= 0) state.focusedRow = focusedAt }

    // The rail focus is on (or last was), counted among the rails: -1 on the featured title. A row
    // a reload took away leaves the place it had. Only the rails around it are composed.
    val railAt = (rows.indexOf(rowId).takeIf { it >= 0 } ?: state.focusedRow.coerceIn(0, (rows.size - 1).coerceAtLeast(0))) -
        (rows.size - rails.size)
    val window = (railAt - RAILS_BEHIND)..(railAt + RAILS_AHEAD)

    // Focus that sat on a card or row a reload took away moves to the same place, or the nearest row.
    LaunchedEffect(state.refocus, active) {
        if (!state.refocus || !active) return@LaunchedEffect
        withFrameNanos { }
        state.refocus = false
        val list = currentRows
        if (list.isNotEmpty()) focusRow(if (rowId in list) rowId else list[state.focusedRow.coerceIn(0, list.size - 1)])
    }

    // ---- footer ----

    // While the entrance plays any key only ends it, so hints for what keys do would not be true.
    if (active && entrancePlaying) {
        ScreenHints()
    } else if (active) {
        ScreenHints(
            *when (state.phase) {
                ServicePhase.READY, ServicePhase.FEW -> listOf(
                    Hint(stringResource(R.string.hint_ok), stringResource(R.string.hint_open)),
                    Hint(stringResource(R.string.hint_play), stringResource(R.string.streaming_hint_play)),
                    Hint(stringResource(R.string.hint_options), stringResource(R.string.hint_options_label)),
                    Hint(stringResource(R.string.hint_revfwd), stringResource(R.string.hint_page)),
                    Hint(stringResource(R.string.hint_back), stringResource(R.string.streaming_hint_back)),
                )
                ServicePhase.EMPTY -> listOf(
                    Hint(stringResource(R.string.hint_ok), stringResource(R.string.streaming_empty_action)),
                    Hint(stringResource(R.string.hint_back), stringResource(R.string.streaming_hint_back)),
                )
                ServicePhase.LOADING -> listOf(Hint(stringResource(R.string.hint_back), stringResource(R.string.streaming_hint_back)))
            }.toTypedArray(),
        )
    }

    // ---- layout ----

    // Each row's top on the page, and the page's offset that brings the focused rail to TOP_Y.
    val rowY = HashMap<String, Dp>()
    var y = if (hasFeatured) FEATURED_H else TOP_Y
    val noteY = y
    if (showPage && state.phase == ServicePhase.FEW) y += NOTE_H
    for (rail in rails) {
        rowY[rail.rowId] = y
        y += railHeight(kindOf(rail.rowId, look)) + RAIL_GAP
    }
    val pageTarget = rowY[rowId]?.let { (TOP_Y - it).coerceAtMost(0.dp) } ?: 0.dp
    val pageY by animateDpAsState(pageTarget, tween(slideMs), label = "page")
    val moved = pageTarget < 0.dp
    // Once the page has moved, rows above the focused one fade: they would sit under the wordmark.
    val shownFrom = if (moved) rows.indexOf(rowId).coerceAtLeast(0) else 0
    // A rail whose title line would end under the key hints is not drawn: its heading shows whole
    // or not at all, instead of peeking half cut above the footer. Judged where the page is going,
    // so the rail fades in as the page rises to bring it in.
    fun headFits(top: Dp): Boolean = top + pageTarget + ServiceCardMetrics.Header <= layout.hintsY

    /** Whether rail `i` is drawn where the page is going: not above the focused row, its heading whole. */
    fun inSight(i: Int): Boolean = i + rows.size - rails.size >= shownFrom && headFits(rowY.getValue(rails[i].rowId))
    val sight by rememberUpdatedState(rails.indices.filter(::inSight).mapTo(HashSet()) { rails[it].rowId })
    // When a key last went down, for the reveal below: plain, since nothing draws from it.
    val lastKey = remember { longArrayOf(0L) }

    // The rails whose heading shows on the opening screen, the page unmoved: what an entrance waits
    // for before it shows the page.
    val firstScreen = rails.filter { rowY.getValue(it.rowId) + ServiceCardMetrics.Header <= layout.hintsY }.mapTo(HashSet()) { it.rowId }
    SideEffect { state.firstScreen = firstScreen }

    // The rails around the focused row come in a step a frame, nearest first, instead of all in
    // the frame the load lands in: composing every card of every rail at once held the main thread
    // for seconds on a first open. A step is a rail's empty row or one card, and a rail is done
    // once the cards in its view are there (a LazyRow composes none past the view). With the page
    // in sight, REVEAL_STEP a frame: the rails in sight at once, the others of the window once no
    // key has gone down for a moment, so nothing is built beside a slide it is not part of.
    // Under an entrance only the first screen is built, the featured title's parts first: a step
    // in each frame that follows one on time while the opening plays, and BUILD_STEP a frame if the
    // picture has to rest for it. Once the entrance shows the page nothing more arrives until it
    // has ended; the other rails follow then. Focus or a key on a rail shows it whole at once
    // (ServiceRailState.showAll).
    LaunchedEffect(state.rails, railAt, hasFeatured) {
        val all = state.rails
        val near = window.filter { it in all.indices }.sortedBy { kotlin.math.abs(it - railAt) * 2 + if (it < railAt) 1 else 0 }.map { all[it] }
        var last = 0L
        var best = Float.MAX_VALUE
        while (true) {
            if (near.all { it.complete } && (stage() == EntranceStage.NONE || state.featuredBuilt())) break
            val frame = withFrameNanos { it }
            val gap = if (last == 0L) null else (frame - last) / 1_000_000f
            last = frame
            if (gap != null && gap < best) best = gap
            val now = stage()
            val first = state.firstScreen.orEmpty()
            val settled = frame - lastKey[0] >= KEY_SETTLE_NS
            var budget = when (now) {
                EntranceStage.NONE -> REVEAL_STEP
                EntranceStage.OPENING -> if (gap != null && gap <= maxOf(ON_TIME_MS, best * ON_TIME_SLACK)) 1 else 0
                EntranceStage.RESTING -> BUILD_STEP
                // The rest's limit passed before the first screen was whole: finish it while still covered.
                EntranceStage.COVERED -> if (state.firstScreenWhole()) 0 else 1
                EntranceStage.SHOWING -> 0
            }
            if (now != EntranceStage.NONE && featured.title != null) {
                val add = minOf(budget, FEATURED_PARTS - featured.parts).coerceAtLeast(0)
                featured.parts += add
                budget -= add
            }
            for (rail in near) {
                if (budget == 0) break
                if (rail.complete) continue
                if (now != EntranceStage.NONE) {
                    if (rail.rowId !in first) continue
                } else if (!settled && rail.rowId !in sight) {
                    continue
                }
                if (rail.firstScreenShown) {
                    rail.showAll()
                    continue
                }
                if (rail.shown < 0) {
                    // In sight an empty row is a frame's work on its own: its list lays out for the
                    // first time. Under an entrance it is one step, and its cards may follow.
                    rail.begin()
                    if (now == EntranceStage.NONE) break
                    budget--
                    if (budget == 0) break
                }
                val add = minOf(budget, rail.itemCount - rail.revealFrom - rail.shown).coerceAtLeast(0)
                rail.shown += add
                budget -= add
            }
        }
    }

    Box(
        Modifier.fillMaxSize().onPreviewKeyEvent {
            if (it.type == KeyEventType.KeyDown) lastKey[0] = System.nanoTime()
            false
        }.onKeys { key ->
            val list = currentRows
            val at = list.indexOf(rowId).takeIf { it >= 0 && rowFocused(rowId) } ?: -1
            when {
                at < 0 -> false
                key.isUpKey -> {
                    if (at > 0) focusRow(list[at - 1])
                    true
                }
                key.isDownKey -> {
                    if (at < list.size - 1) focusRow(list[at + 1])
                    true
                }
                else -> false
            }
        },
    ) {
        when {
            !state.loaded -> Unit
            state.phase == ServicePhase.LOADING -> ServiceLoading(service.brand)
            state.phase == ServicePhase.EMPTY -> ServiceEmpty(service.brand, onBack = { nav.back {} })
            else -> {
                Box(Modifier.fillMaxWidth().height(layout.hintsY).clipToBounds()) {
                    Box(Modifier.offset { IntOffset(0, pageY.roundToPx()) }) {
                        val title = featured.title
                        if (hasFeatured && title != null) {
                            val featuredAlpha = animateFloatAsState(if (moved) 0f else 1f, tween(slideMs), label = "featured")
                            FeaturedTitle(
                                state = featured,
                                entrancePlaying = entrancePlaying,
                                onOpen = actions::open,
                                onPlay = actions::play,
                                onMyList = actions::toggleMyList,
                                modifier = Modifier
                                    .fade(featuredAlpha)
                                    .onFocusChanged { if (it.hasFocus) rowId = FEATURED_ROW },
                                defaultFocus = true,
                                onMenu = { actions.menu(it, null, null) },
                            )
                        }
                        if (state.phase == ServicePhase.FEW) {
                            FewTitlesNote(
                                service.brand, state.titles,
                                Modifier.offset(layout.safeX, noteY).width(layout.screenW - layout.safeX * 2).rowAlpha(!moved),
                            )
                        }
                        for (i in maxOf(window.first, 0)..minOf(window.last, rails.lastIndex)) {
                            val rail = rails[i]
                            val top = rowY.getValue(rail.rowId)
                            val rowTitle = StreamingText.rowTitle(context, service, rail.rowId)
                            val seeAll = { nav.push(Route.ServiceGrid(service.id, rail.rowId)) }
                            key(rail.rowId) {
                                // A rail that leaves the window comes back through the reveal, at
                                // the place along its row its state has kept.
                                DisposableEffect(rail) { onDispose { rail.hide() } }
                                ServiceRail(
                                    state = rail,
                                    title = rowTitle,
                                    kind = kindOf(rail.rowId, look),
                                    numbered = rail.numbered,
                                    viewWidth = layout.screenW - layout.safeX * 2,
                                    rowWidth = layout.screenW - layout.safeX,
                                    modifier = Modifier
                                        .offset(layout.safeX, top)
                                        .rowAlpha(inSight(i))
                                        .onFocusChanged { if (it.hasFocus) rowId = rail.rowId },
                                    defaultFocus = !hasFeatured && i == 0,
                                    onSelect = { card ->
                                        val facet = card.facet
                                        val title = card.title ?: card.saved?.title
                                        when {
                                            facet != null -> nav.push(Route.ServiceGrid(service.id, FACET_PREFIX + facet.id))
                                            title != null -> actions.open(title)
                                        }
                                    },
                                    onPlay = { card ->
                                        val saved = card.saved
                                        when {
                                            saved != null && rail.rowId == ROW_CONTINUE -> actions.resume(saved)
                                            saved != null -> actions.play(saved.title)
                                            card.title != null -> actions.play(card.title)
                                        }
                                    },
                                    onMenu = { card ->
                                        val title = card.title ?: card.saved?.title
                                        if (title != null) actions.menu(title, rowTitle, if (rail.more) seeAll else null)
                                    },
                                    onSeeAll = seeAll,
                                )
                            }
                        }
                    }
                    // Rails sliding up pass under the wordmark: a band of the page colour keeps it clear.
                    val band = animateFloatAsState(if (moved) 1f else 0f, tween(slideMs), label = "band")
                    Box(
                        Modifier
                            .fillMaxWidth()
                            .height(TOP_Y)
                            .fade(band)
                            .background(Brush.verticalGradient(0.75f to colors.bg, 1f to Color.Transparent)),
                    )
                    // Rails running on under the footer fade out instead of ending in a hard cut.
                    Box(
                        Modifier
                            .offset(y = FADE_Y)
                            .fillMaxWidth()
                            .height(layout.hintsY - FADE_Y)
                            .background(Brush.verticalGradient(listOf(Color.Transparent, colors.bg))),
                    )
                }
            }
        }
        if (showPage || !state.loaded) {
            PageWordmark(MARK_H, Modifier.offset(layout.safeX, layout.safeY))
            if (state.partial && showPage) {
                MoreComingNote(Modifier.offset(layout.safeX, layout.safeY + MARK_H + 6.dp).alpha(if (moved) 0f else 1f))
            }
        }
    }
}

/** A row fades out (and back in) as the page moves past it. */
@Composable
private fun Modifier.rowAlpha(shown: Boolean): Modifier =
    fade(animateFloatAsState(if (shown) 1f else 0f, tween(Tsr.look.focusMs), label = "row"))

/**
 * `alpha` as Modifier.alpha draws it (clipped to the box while it is below 1), read in the layer:
 * read in composition, every frame of a fade ran the whole page again, since the page's rows are
 * laid out by inline calls that belong to the page's own scope.
 */
private fun Modifier.fade(alpha: State<Float>): Modifier = graphicsLayer {
    this.alpha = alpha.value
    clip = alpha.value < 1f
}
