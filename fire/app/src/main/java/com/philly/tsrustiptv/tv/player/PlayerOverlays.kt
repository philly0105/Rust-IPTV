// What the player draws over the picture: the live banner, the title and controls of a movie,
// the spinner and the error card, the channel list (Left), the mini guide (Right), the options
// panel (Menu), stream info, the Up next card and the "other versions" card. Each reads the
// PlayerSession's state and calls back into it; none of them holds playback state.
//
// Text over the picture sits on a black gradient (dark in every theme, as video needs). The three
// side panels share one frame, SidePanel: a header, a list whose focused row is filled with the
// accent, and the key hints at the bottom, where every screen shows them.
package com.philly.tsrustiptv.tv.player

import androidx.annotation.DrawableRes
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.tv.material3.Icon
import androidx.tv.material3.Text
import coil3.compose.AsyncImage
import com.philly.tsrustiptv.core.Channel
import com.philly.tsrustiptv.core.Kind
import com.philly.tsrustiptv.core.PlayerLogic
import com.philly.tsrustiptv.core.Programme
import com.philly.tsrustiptv.core.Store
import com.philly.tsrustiptv.core.clockText
import com.philly.tsrustiptv.core.pageIndex
import com.philly.tsrustiptv.core.positionText
import com.philly.tsrustiptv.core.qualityLabel
import com.philly.tsrustiptv.core.ref
import com.philly.tsrustiptv.tv.App
import com.philly.tsrustiptv.tv.R
import com.philly.tsrustiptv.tv.ui.Hint
import com.philly.tsrustiptv.tv.ui.Navigator
import com.philly.tsrustiptv.tv.ui.PlayerTheme
import com.philly.tsrustiptv.tv.ui.Tsr
import com.philly.tsrustiptv.tv.ui.isBackKey
import com.philly.tsrustiptv.tv.ui.isFwdKey
import com.philly.tsrustiptv.tv.ui.isLeftKey
import com.philly.tsrustiptv.tv.ui.isMenuKey
import com.philly.tsrustiptv.tv.ui.isRepeat
import com.philly.tsrustiptv.tv.ui.isRewKey
import com.philly.tsrustiptv.tv.ui.isRightKey
import com.philly.tsrustiptv.tv.ui.onKeys
import com.philly.tsrustiptv.tv.ui.widgets.ActionButton
import com.philly.tsrustiptv.tv.ui.widgets.ChannelRow
import com.philly.tsrustiptv.tv.ui.widgets.FocusBox
import com.philly.tsrustiptv.tv.ui.widgets.KeyHints
import com.philly.tsrustiptv.tv.ui.widgets.LogoPlate
import com.philly.tsrustiptv.tv.ui.widgets.ProgressBar
import com.philly.tsrustiptv.tv.ui.widgets.Spinner
import com.philly.tsrustiptv.tv.ui.widgets.defaultFocus
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private const val DOT = "  ·  "

/**
 * Side panels: their width, how far they float from the edges of the picture, and the shadow they
 * cast over it. What is in one starts at the title-safe margin.
 */
private val PanelW = 396.dp
private val PanelGap = 20.dp
private val PanelShadowW = 56.dp

/** The live banner and the movie bar leave the hint row where every screen has it. */
private val HintsBottom = 14.dp

/**
 * Under text over the picture: black, rising from clear. It is dark well above the first line of
 * text, so white titles still read over bright video (end credits, snow).
 */
private val BottomShade = Brush.verticalGradient(
    0f to Color.Transparent,
    0.25f to Color.Black.copy(alpha = 0.7f),
    0.55f to Color.Black.copy(alpha = 0.88f),
    1f to Color.Black.copy(alpha = 0.95f),
)
private val TopShade = Brush.verticalGradient(0f to Color.Black.copy(alpha = 0.85f), 1f to Color.Transparent)

/** A requester that takes focus once the element it is put on has appeared. */
@Composable
private fun focusOnAppear(): FocusRequester {
    val requester = remember { FocusRequester() }
    LaunchedEffect(Unit) {
        withFrameNanos { }
        try {
            requester.requestFocus()
        } catch (e: IllegalStateException) {
            // Gone again already.
        }
    }
    return requester
}

/** A small label: a state (LIVE, Paused), a quality or a track mark. */
@Composable
private fun Badge(text: String, fill: Color = Color.White.copy(alpha = 0.18f), ink: Color = Tsr.colors.fg) {
    Box(Modifier.clip(CircleShape).background(fill).padding(horizontal = 9.dp, vertical = 2.dp)) {
        Text(text, style = Tsr.type.caption, fontWeight = FontWeight.SemiBold, color = ink, maxLines = 1)
    }
}

// ---- loading and errors --------------------------------------------------------------------------

/** The title's artwork behind the spinner until the picture starts. */
@Composable
fun LoadArt(session: PlayerSession) {
    if (session.art.isEmpty() || !session.loading || session.error != null) return
    Box(Modifier.fillMaxSize()) {
        AsyncImage(model = session.art, contentDescription = null, modifier = Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
        Box(Modifier.fillMaxSize().background(Color.Black.copy(alpha = 0.8f)))
    }
}

/** The spinner, and under it what the player is doing (loading, buffering, trying again). */
@Composable
fun LoadingSpinner(session: PlayerSession, modifier: Modifier = Modifier) {
    if (!session.loading || session.error != null) return
    val colors = Tsr.colors
    Column(
        modifier.clip(RoundedCornerShape(Tsr.layout.sheet)).background(colors.scrim).padding(horizontal = 28.dp, vertical = 20.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Spinner(size = 44.dp)
        if (session.loadingText.isNotEmpty()) {
            Spacer(Modifier.height(14.dp))
            Text(
                session.loadingText, Modifier.widthIn(max = 420.dp), style = Tsr.type.body, color = colors.onImage,
                textAlign = TextAlign.Center, maxLines = 1, overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

/** An icon in a tinted disc, at the top of the error and "other versions" cards. */
@Composable
private fun CardIcon(@DrawableRes icon: Int, tint: Color) {
    Box(Modifier.size(60.dp).clip(CircleShape).background(tint.copy(alpha = 0.16f)), contentAlignment = Alignment.Center) {
        Icon(painterResource(icon), contentDescription = null, modifier = Modifier.size(30.dp), tint = tint)
    }
}

/**
 * What went wrong and the one thing to do: Try again, drawn as the focused button because Select
 * anywhere retries. The other keys are hints beside it.
 */
@Composable
fun ErrorPanel(session: PlayerSession, modifier: Modifier = Modifier) {
    val message = session.error ?: return
    val colors = Tsr.colors
    val live = session.mode == "live" && session.list.size > 1
    // Short enough to stay above the live banner, which shows with it.
    Column(
        modifier.width(560.dp).clip(RoundedCornerShape(Tsr.layout.sheet)).background(colors.deep).padding(horizontal = 32.dp, vertical = 22.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        CardIcon(R.drawable.ic_alert, colors.danger)
        Spacer(Modifier.height(12.dp))
        Text(
            stringResource(R.string.player_error_title, PlayerLogic.itemName(session.item)),
            style = Tsr.type.headline, color = colors.fg, textAlign = TextAlign.Center, maxLines = 1, overflow = TextOverflow.Ellipsis,
        )
        Spacer(Modifier.height(6.dp))
        Text(message, style = Tsr.type.body, color = colors.fgMuted, textAlign = TextAlign.Center, maxLines = 3, overflow = TextOverflow.Ellipsis)
        Spacer(Modifier.height(18.dp))
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(20.dp)) {
            Box(Modifier.clip(CircleShape).background(colors.solid).padding(horizontal = 22.dp, vertical = 10.dp)) {
                Text(stringResource(R.string.player_try_again), style = Tsr.type.body, fontWeight = FontWeight.SemiBold, color = colors.solidFg)
            }
            val hints = ArrayList<Hint>()
            if (live) hints.add(Hint(stringResource(R.string.hint_updown), stringResource(R.string.player_hint_other_channel)))
            hints.add(Hint(stringResource(R.string.hint_back), stringResource(R.string.player_hint_leave)))
            KeyHints(hints)
        }
    }
}

/**
 * A card over the player for a title that can't play well here (no sound, no picture, never
 * starting): what happened and one action, Find other versions. Back keeps playing (`keepLabel`
 * says so). Drawn in the player's palette like the rest of the player.
 */
fun Navigator.playerNotice(title: String, message: String, keepLabel: String, onFind: () -> Unit) {
    dialog { dismiss ->
        PlayerTheme {
            val colors = Tsr.colors
            Box(
                Modifier
                    .fillMaxSize()
                    .background(colors.scrim)
                    .onKeys { key ->
                        if (key.isBackKey) {
                            if (!key.isRepeat) dismiss()
                            true
                        } else {
                            false
                        }
                    },
                contentAlignment = Alignment.Center,
            ) {
                Column(
                    Modifier.width(500.dp).clip(RoundedCornerShape(Tsr.layout.sheet)).background(colors.deep).padding(horizontal = 32.dp, vertical = 26.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    CardIcon(R.drawable.ic_alert, colors.accentText)
                    Spacer(Modifier.height(14.dp))
                    Text(title, style = Tsr.type.headline, color = colors.fg, textAlign = TextAlign.Center, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    Spacer(Modifier.height(8.dp))
                    Text(message, style = Tsr.type.body, color = colors.fgMuted, textAlign = TextAlign.Center, maxLines = 3, overflow = TextOverflow.Ellipsis)
                    Spacer(Modifier.height(20.dp))
                    ActionButton(
                        stringResource(R.string.player_find_others),
                        onClick = {
                            dismiss()
                            onFind()
                        },
                        modifier = Modifier.defaultFocus(),
                        icon = R.drawable.ic_search,
                        primary = true,
                    )
                    Spacer(Modifier.height(14.dp))
                    KeyHints(listOf(Hint(stringResource(R.string.hint_back), keepLabel)))
                }
            }
        }
    }
}

// ---- live banner ---------------------------------------------------------------------------------

/**
 * Bottom of the picture: the channel (number, logo, name, badges, place in the list), the clock,
 * now with its progress and next, and the keys.
 */
@Composable
fun LiveBanner(session: PlayerSession, modifier: Modifier = Modifier) {
    val channel = session.item as? Channel ?: return
    if (!session.bannerVisible || session.mode != "live") return
    val app = App.get()
    val colors = Tsr.colors
    val change by app.store.changes.collectAsState()
    val now = session.clock
    val use24h = session.use24h
    val favorite = remember(change, channel.id, session.sourceId) { app.store.isFavorite(ref(session.sourceId, Kind.LIVE, channel.id)) }
    val entry = session.nowCache[channel.id]
    val onNow = PlayerLogic.cachedNow(entry, now)
    val onNext = PlayerLogic.cachedNext(entry, now)
    // The programme lines start under the channel name, right of the logo.
    val logoW = 128.dp
    val indent = logoW + 18.dp

    Box(modifier.fillMaxWidth().height(300.dp).background(BottomShade)) {
        Column(Modifier.align(Alignment.BottomStart).fillMaxWidth().padding(start = Tsr.layout.safeX, end = Tsr.layout.safeX, bottom = HintsBottom)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                LogoPlate(channel.logo, channel.name, width = logoW, height = 72.dp)
                Spacer(Modifier.width(18.dp))
                Column(Modifier.weight(1f)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        if (channel.num > 0) {
                            Text(channel.num.toString(), style = Tsr.type.headline, color = colors.onImageMuted, maxLines = 1)
                            Spacer(Modifier.width(12.dp))
                        }
                        Text(channel.name, style = Tsr.type.display, color = colors.onImage, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                    Spacer(Modifier.height(4.dp))
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        if (session.paused) {
                            Badge(stringResource(R.string.player_paused))
                        } else {
                            Badge(stringResource(R.string.player_live), fill = colors.live, ink = colors.onImage)
                        }
                        qualityLabel(channel.quality).takeIf { it.isNotEmpty() }?.let { Badge(it) }
                        if (session.subtitleTracks > 0) Badge(stringResource(R.string.player_badge_subtitles))
                        if (session.audioTracks > 1) Badge(stringResource(R.string.player_badge_audio, session.audioTracks))
                        if (channel.archive) Badge(stringResource(R.string.player_archive))
                        if (favorite) Icon(painterResource(R.drawable.ic_star), contentDescription = null, modifier = Modifier.size(16.dp), tint = colors.accentText)
                        val place = ArrayList<String>()
                        if (session.groupLine.isNotEmpty()) place.add(session.groupLine)
                        if (session.list.size > 1) place.add(stringResource(R.string.player_position, session.index + 1, session.list.size))
                        Text(
                            place.joinToString(DOT), Modifier.padding(start = 4.dp), style = Tsr.type.body, color = colors.onImageMuted,
                            maxLines = 1, overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
                Spacer(Modifier.width(18.dp))
                Column(horizontalAlignment = Alignment.End) {
                    Text(clockText(now, use24h), style = Tsr.type.headline, color = colors.onImage, maxLines = 1)
                    if (session.sleepEnds > 0) {
                        Text(
                            stringResource(R.string.player_sleep_on, session.sleepLeftText(session.sleepEnds - now)),
                            style = Tsr.type.caption, fontWeight = FontWeight.Medium, color = colors.accentText, maxLines = 1,
                        )
                    }
                }
            }
            Spacer(Modifier.height(16.dp))
            Column(Modifier.padding(start = indent)) {
                if (onNow != null) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        ProgrammeLabel(stringResource(R.string.player_now), colors.accentText)
                        Text(onNow.title, Modifier.weight(1f), style = Tsr.type.title, fontWeight = FontWeight.SemiBold, color = colors.onImage, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        val left = PlayerLogic.minutesLeft(onNow, now)
                        val range = PlayerLogic.timeRange(onNow, use24h)
                        Text(
                            if (left > 0) range + DOT + stringResource(R.string.player_min_left, left) else range,
                            Modifier.padding(start = 12.dp), style = Tsr.type.body, color = colors.onImageMuted, maxLines = 1,
                        )
                    }
                    ProgressBar(
                        PlayerLogic.progressOf(onNow, now), Modifier.padding(start = ProgrammeLabelW, top = 7.dp).fillMaxWidth(),
                        height = 4.dp, color = colors.light, trackColor = colors.onImage.copy(alpha = 0.22f),
                    )
                    Row(Modifier.padding(top = 9.dp), verticalAlignment = Alignment.CenterVertically) {
                        ProgrammeLabel(stringResource(R.string.player_next), colors.onImageMuted)
                        if (onNext != null) {
                            Text(
                                clockText(onNext.start, use24h) + "   " + onNext.title, style = Tsr.type.body, color = colors.onImageMuted,
                                maxLines = 1, overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                } else {
                    Text(stringResource(R.string.player_no_guide), style = Tsr.type.body, color = colors.onImageMuted, maxLines = 1)
                }
            }
            Spacer(Modifier.height(18.dp))
            // While the error card shows, it lists the keys that work then (Left and Right don't).
            KeyHints(
                if (session.error != null) {
                    emptyList()
                } else {
                    listOf(
                        Hint(stringResource(R.string.hint_updown), stringResource(R.string.player_hint_zap)),
                        Hint(stringResource(R.string.hint_left), stringResource(R.string.player_hint_channels)),
                        Hint(stringResource(R.string.hint_right), stringResource(R.string.player_hint_guide)),
                        Hint(stringResource(R.string.hint_menu), stringResource(R.string.player_hint_options)),
                    )
                },
            )
        }
    }
}

private val ProgrammeLabelW = 56.dp

/** NOW or NEXT in front of a programme line. */
@Composable
private fun ProgrammeLabel(text: String, color: Color) {
    Text(text, Modifier.width(ProgrammeLabelW), style = Tsr.type.caption, fontWeight = FontWeight.Bold, color = color, maxLines = 1)
}

// ---- movies, episodes and catch-up ---------------------------------------------------------------

/** The title at the top for the first seconds of a movie, episode or catch-up programme. */
@Composable
fun VodTitle(session: PlayerSession, modifier: Modifier = Modifier) {
    if (!session.titleVisible || session.mode == "live" || session.barVisible) return
    val colors = Tsr.colors
    Column(modifier.fillMaxWidth().height(130.dp).background(TopShade).padding(start = Tsr.layout.safeX, end = Tsr.layout.safeX, top = Tsr.layout.safeY)) {
        Text(session.title, style = Tsr.type.bill(session.title, 0.76f), color = colors.onImage, maxLines = 1, overflow = TextOverflow.Ellipsis)
        if (session.subtitle.isNotEmpty()) {
            Text(session.subtitle, style = Tsr.type.title, color = colors.onImageMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

private val barButtonIds = listOf("playpause", "back10", "fwd30", "audio", "subs", "restart", "more")

/**
 * The bottom of the picture for a movie, episode or catch-up: the title, the seek bar with the
 * time played, what is left and when it ends, and (after Down) the buttons.
 */
@Composable
fun VodBar(session: PlayerSession, modifier: Modifier = Modifier) {
    if (!session.barVisible || session.mode == "live" || session.error != null) return
    val colors = Tsr.colors
    val at = session.positionSec
    val duration = session.durationSec
    val progress = if (duration > 0) (at.toFloat() / duration).coerceIn(0f, 1f) else 0f
    val seeking = session.seekTarget >= 0
    Box(modifier.fillMaxWidth().height(if (session.barButtons) 360.dp else 300.dp).background(BottomShade)) {
        Column(Modifier.align(Alignment.BottomStart).fillMaxWidth().padding(start = Tsr.layout.safeX, end = Tsr.layout.safeX, bottom = HintsBottom)) {
            Row(verticalAlignment = Alignment.Bottom) {
                Column(Modifier.weight(1f)) {
                    Text(session.title, style = Tsr.type.bill(session.title, 0.76f), color = colors.onImage, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    if (session.subtitle.isNotEmpty()) {
                        Text(session.subtitle, style = Tsr.type.title, color = colors.onImageMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
                Row(Modifier.padding(start = 16.dp, bottom = 4.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    if (session.mode == "catchup") Badge(stringResource(R.string.player_catchup))
                    // A speed other than Normal shows beside it.
                    if (session.speed != 1f) Badge(PlayerLogic.speedText(session.speed))
                    if (session.paused) Badge(stringResource(R.string.player_paused), fill = colors.accent, ink = colors.accentFg)
                }
            }
            Spacer(Modifier.height(8.dp))
            SeekBar(progress, if (seeking) positionText(at.toLong()) else "")
            Row(Modifier.padding(top = 6.dp)) {
                Text(
                    positionText(at.toLong()), Modifier.weight(1f), style = Tsr.type.body, fontWeight = FontWeight.Medium,
                    color = if (seeking) colors.accentText else colors.onImage,
                )
                if (duration > 0) {
                    val left = (duration - at).coerceAtLeast(0)
                    // The end on the wall clock: what is left, at the speed it plays.
                    val ends = session.clock + (left / session.speed).toLong()
                    Text(
                        stringResource(R.string.player_left, positionText(left.toLong())) + DOT + stringResource(R.string.player_ends, clockText(ends, session.use24h)),
                        style = Tsr.type.body, color = colors.onImageMuted, maxLines = 1,
                    )
                }
            }
            if (session.barButtons) {
                val first = focusOnAppear()
                Row(Modifier.padding(top = 16.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    for (id in barButtonIds) {
                        val label = when (id) {
                            "playpause" -> stringResource(if (session.paused) R.string.player_play else R.string.player_pause)
                            "back10" -> stringResource(R.string.player_back10)
                            "fwd30" -> stringResource(R.string.player_fwd30)
                            "audio" -> stringResource(R.string.player_bar_audio)
                            "subs" -> stringResource(R.string.player_bar_subs)
                            "restart" -> stringResource(R.string.player_restart)
                            else -> stringResource(R.string.player_more)
                        }
                        BarButton(
                            label,
                            onClick = { session.barAction(id) },
                            modifier = if (id == "playpause") Modifier.focusRequester(first) else Modifier,
                            glyph = if (id == "playpause") (if (session.paused) Glyph.PLAY else Glyph.PAUSE) else null,
                        )
                    }
                }
            }
            Spacer(Modifier.height(14.dp))
            val hints = if (session.barButtons) {
                listOf(
                    Hint(stringResource(R.string.hint_revfwd), stringResource(R.string.player_hint_seek)),
                    Hint(stringResource(R.string.hint_up), stringResource(R.string.player_hint_hide)),
                    Hint(stringResource(R.string.hint_menu), stringResource(R.string.player_hint_options)),
                )
            } else {
                listOf(
                    Hint(stringResource(R.string.hint_leftright), stringResource(R.string.player_hint_seek)),
                    Hint(stringResource(R.string.hint_down), stringResource(R.string.player_hint_controls)),
                    Hint(stringResource(R.string.hint_menu), stringResource(R.string.player_hint_options)),
                    Hint(stringResource(R.string.hint_back), stringResource(R.string.player_hint_hide)),
                )
            }
            KeyHints(hints)
        }
    }
}

/** The seek bar: track, played part, knob; while a seek is pending the target time rides above the knob. */
@Composable
private fun SeekBar(progress: Float, target: String) {
    val colors = Tsr.colors
    val track = colors.onImage.copy(alpha = 0.25f)
    val accent = colors.light
    BoxWithConstraints(Modifier.fillMaxWidth().height(46.dp)) {
        val knob = if (target.isNotEmpty()) 20.dp else 16.dp
        Canvas(Modifier.align(Alignment.BottomStart).fillMaxWidth().height(20.dp)) {
            val bar = 6.dp.toPx()
            val top = (size.height - bar) / 2
            val radius = CornerRadius(bar / 2)
            drawRoundRect(track, Offset(0f, top), Size(size.width, bar), radius)
            drawRoundRect(accent, Offset(0f, top), Size(size.width * progress, bar), radius)
            val r = knob.toPx() / 2
            drawCircle(accent, r, Offset((size.width * progress).coerceIn(r, size.width - r), size.height / 2))
        }
        if (target.isNotEmpty()) {
            val bubbleW = 84.dp
            val x = (maxWidth * progress - bubbleW / 2).coerceIn(0.dp, maxWidth - bubbleW)
            Box(
                Modifier.offset(x = x).width(bubbleW).clip(CircleShape).background(colors.accent).padding(vertical = 2.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(target, style = Tsr.type.body, fontWeight = FontWeight.SemiBold, color = colors.accentFg, maxLines = 1)
            }
        }
    }
}

private enum class Glyph { PLAY, PAUSE }

/** A pill of the movie bar, clear over the picture and white with focus. */
@Composable
private fun BarButton(label: String, onClick: () -> Unit, modifier: Modifier = Modifier, glyph: Glyph? = null) {
    val colors = Tsr.colors
    FocusBox(
        onClick = onClick,
        modifier = modifier.height(40.dp),
        shape = RoundedCornerShape(20.dp),
        fill = true,
        background = colors.onImage.copy(alpha = 0.16f),
        contentAlignment = Alignment.Center,
    ) { focused ->
        val ink = if (focused) colors.accentFg else colors.onImage
        Row(Modifier.padding(horizontal = 18.dp), verticalAlignment = Alignment.CenterVertically) {
            if (glyph != null) {
                GlyphIcon(glyph, ink, 14.dp)
                Spacer(Modifier.width(8.dp))
            }
            Text(label, style = Tsr.type.body, fontWeight = FontWeight.Medium, color = ink, maxLines = 1)
        }
    }
}

@Composable
private fun GlyphIcon(glyph: Glyph, color: Color, dim: Dp) {
    Canvas(Modifier.size(dim)) {
        val w = size.width
        val h = size.height
        when (glyph) {
            Glyph.PLAY -> {
                val path = Path().apply {
                    moveTo(w * 0.15f, 0f)
                    lineTo(w, h / 2)
                    lineTo(w * 0.15f, h)
                    close()
                }
                drawPath(path, color)
            }
            Glyph.PAUSE -> {
                val radius = CornerRadius(1.dp.toPx())
                drawRoundRect(color, Offset(w * 0.08f, 0f), Size(w * 0.32f, h), radius)
                drawRoundRect(color, Offset(w * 0.6f, 0f), Size(w * 0.32f, h), radius)
            }
        }
    }
}

/** The next episode, 20 s before the end, counting down from 10. */
@Composable
fun UpNextCard(session: PlayerSession, modifier: Modifier = Modifier) {
    val card = session.upNext ?: return
    val colors = Tsr.colors
    val focus = focusOnAppear()
    val left = PlayerLogic.countdown(card.shownAt, session.clock)
    Column(
        modifier
            .padding(end = Tsr.layout.safeX, bottom = 40.dp)
            .width(340.dp)
            .clip(RoundedCornerShape(Tsr.layout.sheet))
            .background(colors.deep)
            .padding(22.dp),
    ) {
        Text(stringResource(R.string.player_up_next), style = Tsr.type.caption, fontWeight = FontWeight.Bold, color = colors.accentText)
        Text(card.title, Modifier.padding(top = 4.dp), style = Tsr.type.title, color = colors.fg, maxLines = 2, overflow = TextOverflow.Ellipsis)
        Row(Modifier.padding(top = 14.dp), verticalAlignment = Alignment.CenterVertically) {
            ActionButton(stringResource(R.string.player_play_now), onClick = { session.playNext() }, modifier = Modifier.focusRequester(focus), icon = R.drawable.ic_play, primary = true)
            Spacer(Modifier.width(16.dp))
            Column(Modifier.weight(1f)) {
                Text(stringResource(R.string.player_up_next_in, left), style = Tsr.type.body, color = colors.fgMuted, maxLines = 1)
                ProgressBar(left / 10f, Modifier.padding(top = 5.dp).fillMaxWidth())
            }
        }
        KeyHints(listOf(Hint(stringResource(R.string.hint_back), stringResource(R.string.player_keep_watching))), Modifier.padding(top = 14.dp))
    }
}

// ---- side panels ---------------------------------------------------------------------------------

/**
 * The frame of the channel list, the mini guide and the options panel: a sheet that floats at the
 * left or right of the picture, a header (an optional `leading` logo, `title`, a `context` line), the content,
 * then `hints` where every screen has them. A shadow falls from its side over the picture.
 */
@Composable
private fun SidePanel(
    atEnd: Boolean,
    title: String,
    context: String,
    hints: List<Hint>,
    modifier: Modifier = Modifier,
    leading: (@Composable () -> Unit)? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    val colors = Tsr.colors
    val shadow = Color.Black.copy(alpha = 0.5f)
    val edge = Brush.horizontalGradient(if (atEnd) listOf(Color.Transparent, shadow) else listOf(shadow, Color.Transparent))
    Box(modifier.fillMaxHeight().width(PanelGap + PanelW + PanelShadowW).background(edge)) {
        Column(
            Modifier
                .align(if (atEnd) Alignment.TopEnd else Alignment.TopStart)
                .padding(start = if (atEnd) 0.dp else PanelGap, top = PanelGap, end = if (atEnd) PanelGap else 0.dp, bottom = PanelGap)
                .width(PanelW)
                .fillMaxHeight()
                .clip(RoundedCornerShape(24.dp))
                .background(colors.deep)
                .padding(horizontal = 20.dp),
        ) {
            Row(Modifier.padding(start = 8.dp, top = 20.dp, end = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                if (leading != null) {
                    leading()
                    Spacer(Modifier.width(12.dp))
                }
                Column {
                    Text(title, style = Tsr.type.headline, color = colors.fg, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    if (context.isNotEmpty()) {
                        Text(context, style = Tsr.type.body, color = colors.fgMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
            }
            Spacer(Modifier.height(14.dp))
            Column(Modifier.weight(1f).fillMaxWidth(), content = content)
            KeyHints(hints, Modifier.padding(start = 8.dp, top = 10.dp, bottom = 16.dp))
        }
    }
}

/** The request's channels over the left of the picture; Select tunes one. */
@Composable
fun ChannelOverlay(session: PlayerSession, modifier: Modifier = Modifier) {
    val app = App.get()
    val channels = session.channels
    val scope = rememberCoroutineScope()
    val change by app.store.changes.collectAsState()
    val favorites = remember(change) { app.store.keys(Store.FAVORITES) }
    val start = remember { session.index.coerceIn(0, (channels.size - 1).coerceAtLeast(0)) }
    val state = rememberLazyListState(initialFirstVisibleItemIndex = (start - 3).coerceAtLeast(0))
    val focus = remember { FocusRequester() }
    // The row that gets focus: the playing channel at first, then where a page jump lands.
    var wanted by remember { mutableIntStateOf(start) }
    var focused by remember { mutableIntStateOf(start) }
    val now = session.clock

    fun focusRow(i: Int) {
        wanted = i
        scope.launch {
            state.scrollToItem((i - 3).coerceAtLeast(0))
            withFrameNanos { }
            try {
                focus.requestFocus()
            } catch (e: IllegalStateException) {
                // The overlay closed meanwhile.
            }
        }
    }
    LaunchedEffect(Unit) { focusRow(start) }
    // Guide data for the rows around the focused one: with the list, and once a held key stops.
    LaunchedEffect(focused) {
        session.overlayFocused(focused)
        if (focused != start) delay(80)
        session.askOverlayGuide()
    }

    val count = stringResource(R.string.player_channel_count, channels.size)
    SidePanel(
        atEnd = false,
        title = stringResource(R.string.player_channels_title),
        context = if (session.groupLine.isNotEmpty()) session.groupLine + DOT + count else count,
        hints = listOf(
            Hint(stringResource(R.string.hint_ok), stringResource(R.string.player_hint_watch)),
            Hint(stringResource(R.string.hint_revfwd), stringResource(R.string.player_hint_page)),
            Hint(stringResource(R.string.hint_back), stringResource(R.string.player_hint_close)),
        ),
        modifier = modifier.onKeys { key ->
            if (key.isRewKey || key.isFwdKey) {
                focusRow(pageIndex(focused, if (key.isRewKey) -1 else 1, 8, channels.size))
                true
            } else {
                false
            }
        },
    ) {
        LazyColumn(state = state, verticalArrangement = Arrangement.spacedBy(4.dp)) {
            itemsIndexed(channels, key = { i, c -> "$i:${c.id}" }) { i, channel ->
                val onNow = PlayerLogic.cachedNow(session.nowCache[channel.id], now)
                ChannelRow(
                    name = channel.name,
                    logoUrl = channel.logo,
                    onClick = { session.overlaySelected(i) },
                    modifier = if (i == wanted) Modifier.focusRequester(focus) else Modifier,
                    num = channel.num,
                    nowPlaying = onNow?.title.orEmpty(),
                    nowProgress = onNow?.let { PlayerLogic.progressOf(it, now) },
                    favorite = ref(session.sourceId, Kind.LIVE, channel.id) in favorites,
                    quality = channel.quality,
                    playing = i == session.index,
                    onFocus = { if (it) focused = i },
                )
            }
        }
    }
}

/** The channel's programmes over the right of the picture; Select on one with catch-up plays it. */
@Composable
fun MiniGuide(session: PlayerSession, modifier: Modifier = Modifier) {
    val channel = session.item as? Channel ?: return
    val colors = Tsr.colors
    val guide = session.guide
    val now = session.clock
    var focused by remember { mutableIntStateOf(-1) }
    val watch = guide.programmes.getOrNull(focused)?.let { PlayerLogic.canCatchUp(channel, it, now) } == true
    val hints = ArrayList<Hint>()
    if (watch) hints.add(Hint(stringResource(R.string.hint_ok), stringResource(R.string.player_hint_watch_start)))
    hints.add(Hint(stringResource(R.string.hint_back), stringResource(R.string.player_hint_close)))
    SidePanel(
        atEnd = true,
        title = channel.name,
        context = stringResource(R.string.player_guide_context, clockText(now, session.use24h)),
        hints = hints,
        modifier = modifier,
        leading = { LogoPlate(channel.logo, channel.name) },
    ) {
        Box(Modifier.weight(1f).fillMaxWidth()) {
            when {
                guide.loading -> Spinner(Modifier.align(Alignment.Center), text = stringResource(R.string.player_guide_loading))
                guide.programmes.isEmpty() -> Column(Modifier.align(Alignment.Center), horizontalAlignment = Alignment.CenterHorizontally) {
                    Icon(painterResource(R.drawable.ic_guide), contentDescription = null, modifier = Modifier.size(36.dp), tint = colors.fgSubtle)
                    Spacer(Modifier.height(10.dp))
                    Text(guide.message, style = Tsr.type.body, color = colors.fgMuted, textAlign = TextAlign.Center)
                }
                else -> GuideList(session, channel, guide.programmes) { focused = it }
            }
        }
    }
}

@Composable
private fun GuideList(session: PlayerSession, channel: Channel, programmes: List<Programme>, onFocused: (Int) -> Unit) {
    val colors = Tsr.colors
    val now = session.clock
    val use24h = session.use24h
    val start = remember(programmes) { PlayerLogic.nowIndex(programmes, now).coerceAtLeast(0) }
    val state = rememberLazyListState(initialFirstVisibleItemIndex = (start - 2).coerceAtLeast(0))
    val focus = focusOnAppear()
    LazyColumn(state = state, verticalArrangement = Arrangement.spacedBy(4.dp)) {
        itemsIndexed(programmes, key = { i, p -> "$i:${p.start}" }) { i, p ->
            val isNow = p.start <= now && now < p.stop
            val archive = PlayerLogic.canCatchUp(channel, p, now)
            val faded = p.stop <= now && !archive
            FocusBox(
                onClick = { session.guideSelected(p) },
                modifier = (if (i == start) Modifier.focusRequester(focus) else Modifier).fillMaxWidth().height(Tsr.layout.rowH),
                fill = true,
                selected = isNow,
                onFocus = { if (it) onFocused(i) },
            ) { focused ->
                val ink = when {
                    focused -> colors.accentFg
                    faded -> colors.fgSubtle
                    else -> colors.fg
                }
                val muted = if (focused) colors.accentFg else colors.fgMuted
                Row(Modifier.fillMaxSize().padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.width(66.dp)) {
                        Text(
                            if (isNow) stringResource(R.string.player_now) else clockText(p.start, use24h),
                            style = Tsr.type.caption, fontWeight = FontWeight.Bold,
                            color = when {
                                focused -> colors.accentFg
                                isNow -> colors.accentText
                                else -> colors.fgMuted
                            },
                            maxLines = 1,
                        )
                        if (isNow) {
                            ProgressBar(
                                PlayerLogic.progressOf(p, now), Modifier.padding(top = 4.dp).width(50.dp), height = 3.dp,
                                color = if (focused) colors.accentFg else colors.light,
                            )
                        }
                    }
                    Column(Modifier.weight(1f)) {
                        Text(p.title, style = Tsr.type.body, fontWeight = FontWeight.Medium, color = ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        val left = if (isNow) PlayerLogic.minutesLeft(p, now) else 0
                        val range = PlayerLogic.timeRange(p, use24h)
                        Text(
                            if (left > 0) range + DOT + stringResource(R.string.player_min_left, left) else range,
                            style = Tsr.type.caption, color = muted, maxLines = 1,
                        )
                    }
                    if (archive) {
                        Icon(
                            painterResource(R.drawable.ic_live_catchup), contentDescription = stringResource(R.string.player_archive),
                            modifier = Modifier.padding(start = 8.dp).size(18.dp), tint = muted,
                        )
                    }
                }
            }
        }
    }
}

// ---- options -------------------------------------------------------------------------------------

/** One line of the options panel: `value` (the current setting) shows at the right, `checked` ticks a choice. */
data class PlayerOption(val id: String, val label: String, val value: String = "", val checked: Boolean = false)

/**
 * The player's options (and each choice list under them) as a panel at the right of the picture,
 * in the player's palette. Select reports the option's id to `onChosen`. Back goes to `onBack`
 * (the list this one came from) or closes; Menu closes. Focus starts on the checked line.
 */
fun Navigator.playerMenu(
    title: String,
    items: List<PlayerOption>,
    context: String = "",
    onBack: (() -> Unit)? = null,
    onChosen: (id: String) -> Unit,
) {
    dialog { dismiss ->
        PlayerTheme {
            OptionsPanel(
                title, context, items,
                onChosen = {
                    dismiss()
                    onChosen(it)
                },
                onBack = {
                    dismiss()
                    onBack?.invoke()
                },
                onClose = dismiss,
                backToList = onBack != null,
            )
        }
    }
}

@Composable
private fun OptionsPanel(
    title: String,
    context: String,
    items: List<PlayerOption>,
    onChosen: (String) -> Unit,
    onBack: () -> Unit,
    onClose: () -> Unit,
    backToList: Boolean,
) {
    val colors = Tsr.colors
    val start = remember(items) { items.indexOfFirst { it.checked }.coerceAtLeast(0) }
    val state = rememberLazyListState(initialFirstVisibleItemIndex = (start - 4).coerceAtLeast(0))
    Box(
        Modifier
            .fillMaxSize()
            .onKeys { key ->
                when {
                    key.isBackKey -> {
                        if (!key.isRepeat) onBack()
                        true
                    }
                    key.isMenuKey -> {
                        if (!key.isRepeat) onClose()
                        true
                    }
                    // The panel is the only thing to move in.
                    key.isLeftKey || key.isRightKey -> true
                    else -> false
                }
            },
        contentAlignment = Alignment.CenterEnd,
    ) {
        SidePanel(
            atEnd = true,
            title = title,
            context = context,
            hints = listOf(
                Hint(stringResource(R.string.hint_ok), stringResource(R.string.player_hint_choose)),
                Hint(stringResource(R.string.hint_back), stringResource(if (backToList) R.string.player_hint_options else R.string.player_hint_close)),
            ),
        ) {
            LazyColumn(state = state, verticalArrangement = Arrangement.spacedBy(4.dp)) {
                itemsIndexed(items, key = { _, item -> item.id }) { i, item ->
                    FocusBox(
                        onClick = { onChosen(item.id) },
                        modifier = Modifier.fillMaxWidth().height(44.dp).defaultFocus(i == start),
                        fill = true,
                    ) { focused ->
                        val ink = if (focused) colors.accentFg else colors.fg
                        Row(Modifier.padding(horizontal = 14.dp), verticalAlignment = Alignment.CenterVertically) {
                            Text(item.label, Modifier.weight(1f), style = Tsr.type.body, fontWeight = FontWeight.Medium, color = ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            if (item.value.isNotEmpty()) {
                                Text(
                                    item.value, Modifier.padding(start = 12.dp).widthIn(max = 150.dp), style = Tsr.type.body,
                                    color = if (focused) colors.accentFg else colors.fgMuted, maxLines = 1, overflow = TextOverflow.Ellipsis,
                                )
                            }
                            if (item.checked) {
                                Icon(
                                    painterResource(R.drawable.ic_check), contentDescription = null, modifier = Modifier.padding(start = 12.dp).size(18.dp),
                                    tint = if (focused) colors.accentFg else colors.accentText,
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

// ---- stream info ---------------------------------------------------------------------------------

/** What the player reports about the stream. Never the address. */
@Composable
fun InfoPanel(session: PlayerSession, modifier: Modifier = Modifier) {
    if (!session.infoVisible) return
    val colors = Tsr.colors
    val unknown = stringResource(R.string.player_info_unknown)
    val values = PlayerLogic.streamInfo(session.facts)
    val labels = listOf(
        R.string.player_info_resolution, R.string.player_info_video, R.string.player_info_audio,
        R.string.player_info_bitrate, R.string.player_info_measured, R.string.player_info_format,
    )
    Column(
        modifier
            // Below where the shell's toast shows.
            .padding(end = Tsr.layout.safeX, top = Tsr.layout.contentTop + 52.dp)
            .width(320.dp)
            .clip(RoundedCornerShape(Tsr.layout.sheet))
            .background(colors.deep.copy(alpha = 0.94f))
            .padding(horizontal = 20.dp, vertical = 16.dp),
    ) {
        Text(stringResource(R.string.player_stream_info), style = Tsr.type.title, fontWeight = FontWeight.SemiBold, color = colors.fg)
        Spacer(Modifier.height(8.dp))
        labels.forEachIndexed { i, label ->
            var value = values[i].ifEmpty { unknown }
            if (i == labels.lastIndex && session.relayed && values[i].isNotEmpty()) value = stringResource(R.string.player_info_relay, value)
            InfoRow(stringResource(label), value)
        }
        if (session.speed != 1f) InfoRow(stringResource(R.string.player_info_speed), PlayerLogic.speedText(session.speed))
    }
}

@Composable
private fun InfoRow(label: String, value: String) {
    val colors = Tsr.colors
    Row(Modifier.height(26.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(label, Modifier.width(116.dp), style = Tsr.type.caption, color = colors.fgSubtle, maxLines = 1)
        Text(value, style = Tsr.type.body, fontWeight = FontWeight.Medium, color = colors.fg, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}
