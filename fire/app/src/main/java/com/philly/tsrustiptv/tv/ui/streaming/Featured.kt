// The featured title at the top of a service page: art, a kicker, the title in the look's display
// face, a meta line, the plot once details arrive, and Play, Details and My List.
//
// Details cost nothing on opening: `cached` answers from the cache at once, and `afterRest` runs
// only while focus rests on the title, the screen is on top and the entrance has ended. It waits
// part B's FEATURED_REST_MS itself and makes at most one polite request; leaving focus cancels it.
// No stream is ever opened for it.
package com.philly.tsrustiptv.tv.ui.streaming

import android.util.Log
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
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
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.tv.material3.Text
import coil3.compose.AsyncImage
import com.philly.tsrustiptv.core.FeaturedInfo
import com.philly.tsrustiptv.core.Kind
import com.philly.tsrustiptv.core.StreamingTitle
import com.philly.tsrustiptv.tv.App
import com.philly.tsrustiptv.tv.R
import com.philly.tsrustiptv.tv.ui.LocalScreenActive
import com.philly.tsrustiptv.tv.ui.Tsr
import com.philly.tsrustiptv.tv.ui.home.tryFocus
import com.philly.tsrustiptv.tv.ui.isChannelDownKey
import com.philly.tsrustiptv.tv.ui.isChannelUpKey
import com.philly.tsrustiptv.tv.ui.isFwdKey
import com.philly.tsrustiptv.tv.ui.isLeftKey
import com.philly.tsrustiptv.tv.ui.isPlayKey
import com.philly.tsrustiptv.tv.ui.isRepeat
import com.philly.tsrustiptv.tv.ui.isRewKey
import com.philly.tsrustiptv.tv.ui.isRightKey
import com.philly.tsrustiptv.tv.ui.onKeys
import com.philly.tsrustiptv.tv.ui.streaming.look.FeaturedVariant
import com.philly.tsrustiptv.tv.ui.streaming.look.LocalServiceLook
import com.philly.tsrustiptv.tv.ui.streaming.look.TextPart
import com.philly.tsrustiptv.tv.ui.streaming.look.rememberButtonTracking
import com.philly.tsrustiptv.tv.ui.streaming.look.cased
import com.philly.tsrustiptv.tv.ui.streaming.look.tracked
import com.philly.tsrustiptv.tv.ui.widgets.ActionButton
import com.philly.tsrustiptv.tv.ui.widgets.defaultFocus
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** The featured area's height: art and text above the first rail, in dp. */
internal val FEATURED_H = 304.dp

/** The parts the block is built in under an entrance: the text, the buttons, the art. */
internal const val FEATURED_PARTS = 3

/** Where the art of a BILLBOARD starts, from the left edge (16:9 to the right edge). */
private val BILLBOARD_X = 288.dp

/** The top of a FRAMED card: clear of the wordmark line. */
private val FRAME_TOP = 66.dp

/** The upright poster that stands in for a backdrop. */
private val STAND_W = 140.dp
private val STAND_H = 210.dp

class FeaturedState {
    var title by mutableStateOf<StreamingTitle?>(null)

    /** Details from FeaturedDetails, or null. */
    var info by mutableStateOf<FeaturedInfo?>(null)

    var hasFocus by mutableStateOf(false)

    /**
     * Parts built so far while an entrance covers the page, of FEATURED_PARTS; the page's reveal
     * counts them up. Not read once the entrance has ended.
     */
    var parts by mutableIntStateOf(0)

    /** Play, Details, My List: one requester each, and which had focus last. */
    internal val buttons = List(3) { FocusRequester() }
    internal var buttonIndex by mutableIntStateOf(0)

    /** A new title drops the details of the old one. */
    fun show(next: StreamingTitle?) {
        if (next?.key != title?.key) info = null
        title = next
    }

    /** Focus on the button that had it last. */
    fun focus(): Boolean = tryFocus(buttons[buttonIndex.coerceIn(0, buttons.size - 1)])
}

@Composable
fun FeaturedTitle(
    state: FeaturedState,
    entrancePlaying: Boolean,
    onOpen: (StreamingTitle) -> Unit,
    onPlay: (StreamingTitle) -> Unit,
    onMyList: (StreamingTitle) -> Unit,
    modifier: Modifier = Modifier,
    defaultFocus: Boolean = false,
    /** Menu or a long Select on a button: the title's menu. */
    onMenu: ((StreamingTitle) -> Unit)? = null,
) {
    val title = state.title ?: return
    val app = App.get()
    val active = LocalScreenActive.current

    // What the cache already holds, at once and without a request.
    LaunchedEffect(title.key) {
        val cached = ask { app.featured.cached(title) }
        if (cached != null && state.title?.key == title.key) state.info = cached
    }
    // The one polite request, only while focus rests here with the page on top and no entrance.
    val resting = state.hasFocus && active && !entrancePlaying
    LaunchedEffect(title.key, resting) {
        if (!resting) return@LaunchedEffect
        val info = ask { app.featured.afterRest(title) }
        if (info != null && state.title?.key == title.key) state.info = info
    }

    val look = LocalServiceLook.current
    val framed = look?.featured == FeaturedVariant.FRAMED
    // The art comes a frame after the text and buttons. The frame a page's first load lands in
    // composed the featured title whole with every rail's first step, the heaviest frame of a first
    // open; the text and the buttons (default focus) cannot wait, the art can.
    var artDue by remember { mutableStateOf(false) }
    if (!artDue) {
        LaunchedEffect(Unit) {
            withFrameNanos { }
            artDue = true
        }
    }
    // Under an entrance the block comes in parts, each a step of the page's build (ServiceScreen's
    // reveal): composed whole it was the longest frame of an opening, and beneath the cover nobody
    // sees it arrive. Without an entrance, or once it has ended, all of it is there.
    val parts = if (entrancePlaying) state.parts else FEATURED_PARTS
    val art = artDue && parts >= 3
    Box(modifier.size(Tsr.layout.screenW, FEATURED_H)) {
        if (framed) {
            Framed(state, title, art, parts >= 1, parts >= 2, defaultFocus, onOpen, onPlay, onMyList, onMenu)
        } else {
            Billboard(state, title, art, parts >= 1, parts >= 2, defaultFocus, onOpen, onPlay, onMyList, onMenu)
        }
    }
}

/** A details call that never takes the page down: a failure shows no details. */
private suspend fun ask(call: suspend () -> FeaturedInfo?): FeaturedInfo? = try {
    withContext(Dispatchers.IO) { call() }
} catch (e: CancellationException) {
    throw e
} catch (e: Exception) {
    Log.w("FeaturedTitle", "details failed: ${e.javaClass.simpleName}")
    null
}

/** BILLBOARD: 16:9 art from x 288 to the right edge, from the top, fading into the page where the text sits. */
@Composable
private fun BoxScope.Billboard(
    state: FeaturedState,
    title: StreamingTitle,
    artDue: Boolean,
    text: Boolean,
    buttons: Boolean,
    defaultFocus: Boolean,
    onOpen: (StreamingTitle) -> Unit,
    onPlay: (StreamingTitle) -> Unit,
    onMyList: (StreamingTitle) -> Unit,
    onMenu: ((StreamingTitle) -> Unit)?,
) {
    val colors = Tsr.colors
    val layout = Tsr.layout
    val artW = layout.screenW - BILLBOARD_X
    val artH = artW * 9 / 16
    // The art runs on under the first rail, so the Box does not clip it.
    Box(Modifier.offset(x = BILLBOARD_X).size(artW, artH)) {
        if (artDue) Art(state, title, Modifier.fillMaxSize(), standEnd = layout.safeX, standTop = FRAME_TOP)
        // One gradient across, anchored on the text at the left, and one down into the rails: no box, no full scrim.
        Box(
            Modifier.fillMaxSize().background(
                Brush.horizontalGradient(0f to colors.bg, 0.1f to colors.bg.copy(alpha = 0.88f), 0.55f to Color.Transparent),
            ),
        )
        Box(Modifier.fillMaxSize().background(Brush.verticalGradient(0.4f to Color.Transparent, 0.8f to colors.bg)))
    }
    Copy(
        state, title, text, buttons, defaultFocus, onOpen, onPlay, onMyList, onMenu,
        Modifier.align(Alignment.BottomStart).padding(start = layout.safeX, bottom = 14.dp),
        width = 480.dp, plotLines = 2,
    )
}

/** FRAMED: the art inside a large rounded card, the text over one gradient rising from its foot corner. */
@Composable
private fun BoxScope.Framed(
    state: FeaturedState,
    title: StreamingTitle,
    artDue: Boolean,
    text: Boolean,
    buttons: Boolean,
    defaultFocus: Boolean,
    onOpen: (StreamingTitle) -> Unit,
    onPlay: (StreamingTitle) -> Unit,
    onMyList: (StreamingTitle) -> Unit,
    onMenu: ((StreamingTitle) -> Unit)?,
) {
    val colors = Tsr.colors
    val layout = Tsr.layout
    val look = LocalServiceLook.current
    val shape = RoundedCornerShape(Tsr.look.radius * 2)
    val w = layout.contentRight - layout.safeX
    val h = FEATURED_H - FRAME_TOP - 10.dp
    Box(
        Modifier
            .offset(layout.safeX, FRAME_TOP)
            .size(w, h)
            // The look's rest hairline keeps the card's edge on a dark page, as the desktop's frame does.
            .then(look?.restBorder?.let { Modifier.border(1.dp, it, shape) } ?: Modifier)
            .clip(shape)
            .background(colors.surface),
    ) {
        if (artDue) Art(state, title, Modifier.fillMaxSize(), standEnd = 24.dp, standTop = (h - STAND_H) / 2)
        Box(
            Modifier.fillMaxSize().background(
                Brush.radialGradient(
                    0f to colors.bg.copy(alpha = 0.94f),
                    0.55f to colors.bg.copy(alpha = 0.7f),
                    1f to Color.Transparent,
                    center = Offset(0f, Float.POSITIVE_INFINITY),
                    radius = with(androidx.compose.ui.platform.LocalDensity.current) { (w * 0.78f).toPx() },
                ),
            ),
        )
        Copy(
            state, title, text, buttons, defaultFocus, onOpen, onPlay, onMyList, onMenu,
            Modifier.align(Alignment.BottomStart).padding(start = 28.dp, bottom = 18.dp),
            width = 440.dp, plotLines = 1,
        )
    }
}

/**
 * The backdrop once details bring one; until then the poster's colour field with the upright
 * poster at the end (140x210), so the area is never a blank box.
 */
@Composable
private fun Art(state: FeaturedState, title: StreamingTitle, modifier: Modifier, standEnd: Dp, standTop: Dp) {
    val colors = Tsr.colors
    val backdrop = state.info?.backdrop.orEmpty().takeIf { it != title.poster }.orEmpty()
    var ready by remember(backdrop) { mutableStateOf(false) }
    // The cross-fade is read in the two layers; composition only learns when it has ended, so the
    // poster's side leaves then and the 24 frames between recompose nothing.
    val shown = animateFloatAsState(if (ready) 1f else 0f, tween(400), label = "backdrop")
    val faded by remember { derivedStateOf { shown.value >= 1f } }
    Box(modifier) {
        if (!faded) {
            Box(Modifier.fillMaxSize().graphicsLayer { alpha = 1f - shown.value }) {
                // One request gives the upright poster and the field behind it (PosterArt).
                val art = rememberPosterArt(title.poster)
                PosterField(art.field, colors.surface, Modifier.fillMaxSize())
                if (title.poster.isNotEmpty()) {
                    AsyncImage(
                        model = art.request, contentDescription = null, contentScale = ContentScale.Crop,
                        modifier = Modifier
                            .align(Alignment.TopEnd)
                            .padding(end = standEnd, top = standTop)
                            .size(STAND_W, STAND_H)
                            .clip(LocalServiceLook.current?.cardShape ?: RoundedCornerShape(Tsr.look.radius)),
                        onSuccess = art.onPoster,
                    )
                }
            }
        }
        if (backdrop.isNotEmpty()) {
            AsyncImage(
                model = backdrop, contentDescription = null, contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize().graphicsLayer {
                    alpha = shown.value
                    // One picture and nothing over it: no buffer for each frame of the fade (VodBackdrop).
                    compositingStrategy = CompositingStrategy.ModulateAlpha
                },
                onSuccess = { ready = true },
            )
        }
    }
}

/**
 * Kicker, title, meta, plot and the three buttons, laid out upwards from the buttons. `text` and
 * `buttons` say which of the two are built yet (FeaturedState.parts).
 */
@Composable
private fun Copy(
    state: FeaturedState,
    title: StreamingTitle,
    text: Boolean,
    buttons: Boolean,
    defaultFocus: Boolean,
    onOpen: (StreamingTitle) -> Unit,
    onPlay: (StreamingTitle) -> Unit,
    onMyList: (StreamingTitle) -> Unit,
    onMenu: ((StreamingTitle) -> Unit)?,
    modifier: Modifier,
    width: Dp,
    plotLines: Int,
) {
    val app = App.get()
    val colors = Tsr.colors
    val look = LocalServiceLook.current
    // One tracking for the row of buttons: they drop it together if a label would be cut.
    val tracking = look.rememberButtonTracking()
    val change by app.store.changes.collectAsState()
    val resume = remember(title.key, change.stamp) { app.store.position(title.copy.ref) != null }
    val inList = remember(title.key, change.stamp) { app.store.inMyList(title.copy.ref) }
    var titleLines by remember(title.key) { mutableIntStateOf(1) }
    val info = state.info
    val brand = title.service.brand

    Column(modifier.width(width)) {
        if (text) Text(
            look.cased(TextPart.KICKER, if (resume) stringResource(R.string.streaming_featured_resume) else stringResource(R.string.streaming_featured_new, brand)),
            style = look.tracked(TextPart.KICKER, Tsr.type.caption), fontWeight = FontWeight.Bold, color = colors.accentText, maxLines = 1,
        )
        Spacer(Modifier.height(4.dp))
        if (text) Text(
            look.cased(TextPart.TITLE, title.name),
            style = look?.display() ?: Tsr.type.display,
            color = colors.fg,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
            onTextLayout = { titleLines = it.lineCount },
        )
        val meta = listOf(title.year.ifEmpty { info?.year.orEmpty() }, title.rating.ifEmpty { info?.rating.orEmpty() }, info?.genre.orEmpty())
            .filter { it.isNotEmpty() }
        if (text && meta.isNotEmpty()) {
            Spacer(Modifier.height(6.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                meta.forEach { Text(it, style = Tsr.type.body, color = colors.fgMuted, maxLines = 1, overflow = TextOverflow.Ellipsis) }
            }
        }
        val plot = info?.plot.orEmpty()
        if (text && plot.isNotEmpty()) {
            Spacer(Modifier.height(8.dp))
            Text(
                plot, style = Tsr.type.body, color = colors.fgMuted,
                // A two-line title leaves one line to the plot, so the block keeps its height.
                maxLines = if (titleLines > 1) 1 else plotLines, overflow = TextOverflow.Ellipsis,
            )
        }
        Spacer(Modifier.height(16.dp))
        val series = title.kind == Kind.SERIES
        val labels = listOf(
            look.cased(TextPart.BUTTON, stringResource(if (resume && !series) R.string.streaming_resume else R.string.streaming_play)),
            look.cased(TextPart.BUTTON, stringResource(if (series) R.string.streaming_episodes else R.string.streaming_details)),
            look.cased(TextPart.BUTTON, stringResource(R.string.streaming_my_list)),
        )
        val icons = listOf(R.drawable.ic_play, if (series) R.drawable.ic_series else null, if (inList) R.drawable.ic_check else R.drawable.ic_library)
        val acts = listOf({ onPlay(title) }, { onOpen(title) }, { onMyList(title) })
        if (buttons) Row(
            Modifier
                .onFocusChanged { state.hasFocus = it.hasFocus }
                .onKeys { key ->
                    when {
                        key.isPlayKey -> {
                            if (!key.isRepeat) onPlay(title)
                            true
                        }
                        // Nothing to page through here: consumed, so focus does not jump.
                        key.isRewKey || key.isFwdKey || key.isChannelUpKey || key.isChannelDownKey -> true
                        key.isLeftKey -> state.buttonIndex <= 0
                        key.isRightKey -> state.buttonIndex >= labels.size - 1
                        else -> false
                    }
                },
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            labels.forEachIndexed { i, label ->
                ActionButton(
                    text = label,
                    onClick = acts[i],
                    modifier = Modifier
                        .widthIn(min = 112.dp)
                        .focusRequester(state.buttons[i])
                        .onFocusChanged { if (it.isFocused) state.buttonIndex = i }
                        .defaultFocus(defaultFocus && i == 0),
                    icon = icons[i],
                    onMenu = onMenu?.let { m -> { m(title) } },
                    letterSpacing = tracking.spacing, onLabelCut = tracking::cut,
                )
            }
        }
    }
}
