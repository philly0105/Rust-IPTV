// What the player draws over the picture (the Roku PlayerView.xml layers at half their pixel
// sizes): the live banner, the title and controls bar of a movie, the spinner and error panel,
// the channel list (Left) and mini guide (Right), stream info and the Up next card. Each reads
// the PlayerSession's state and calls back into it; none of them holds playback state.
package com.philly.tsrustiptv.tv.player

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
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
import com.philly.tsrustiptv.core.truncate
import com.philly.tsrustiptv.tv.App
import com.philly.tsrustiptv.tv.R
import com.philly.tsrustiptv.tv.ui.Tsr
import com.philly.tsrustiptv.tv.ui.isFwdKey
import com.philly.tsrustiptv.tv.ui.isRewKey
import com.philly.tsrustiptv.tv.ui.onKeys
import com.philly.tsrustiptv.tv.ui.widgets.ActionButton
import com.philly.tsrustiptv.tv.ui.widgets.ChannelRow
import com.philly.tsrustiptv.tv.ui.widgets.FocusBox
import com.philly.tsrustiptv.tv.ui.widgets.LogoPlate
import com.philly.tsrustiptv.tv.ui.widgets.ProgressBar
import com.philly.tsrustiptv.tv.ui.widgets.Spinner
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private val panelBg = Color(0xF2121A29)
private const val DOT = "  ·  "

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

// ---- loading and errors --------------------------------------------------------------------------

/** The title's artwork behind the spinner until the picture starts. */
@Composable
fun LoadArt(session: PlayerSession) {
    if (session.art.isEmpty() || !session.loading || session.error != null) return
    Box(Modifier.fillMaxSize()) {
        AsyncImage(model = session.art, contentDescription = null, modifier = Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
        Box(Modifier.fillMaxSize().background(Color(0xD00C1320)))
    }
}

@Composable
fun LoadingSpinner(session: PlayerSession, modifier: Modifier = Modifier) {
    if (!session.loading || session.error != null) return
    Box(modifier.clip(RoundedCornerShape(8.dp)).background(Tsr.colors.scrim).padding(horizontal = 18.dp, vertical = 12.dp)) {
        Spinner(size = 30.dp, text = session.loadingText)
    }
}

/** What went wrong and what to do about it. */
@Composable
fun ErrorPanel(session: PlayerSession, modifier: Modifier = Modifier) {
    val message = session.error ?: return
    val colors = Tsr.colors
    val live = session.mode == "live" && session.list.size > 1
    Column(
        modifier.width(550.dp).clip(RoundedCornerShape(10.dp)).background(colors.surface2).padding(horizontal = 30.dp, vertical = 22.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Icon(painterResource(R.drawable.ic_alert), contentDescription = null, modifier = Modifier.size(36.dp), tint = colors.danger)
        Spacer(Modifier.height(10.dp))
        Text(
            stringResource(R.string.player_error_title, PlayerLogic.itemName(session.item)),
            style = Tsr.type.headline, color = colors.fg, textAlign = TextAlign.Center, maxLines = 2, overflow = TextOverflow.Ellipsis,
        )
        Spacer(Modifier.height(8.dp))
        Text(message, style = Tsr.type.body, color = colors.fgMuted, textAlign = TextAlign.Center, maxLines = 4, overflow = TextOverflow.Ellipsis)
        Spacer(Modifier.height(16.dp))
        Text(
            stringResource(if (live) R.string.player_error_hint_live else R.string.player_error_hint_one),
            style = Tsr.type.caption, fontWeight = FontWeight.Medium, color = colors.accent,
        )
    }
}

// ---- live banner ---------------------------------------------------------------------------------

/** Channel, now and next with progress, the clock and the key hints. */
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

    Column(modifier.fillMaxWidth().height(190.dp).background(colors.scrim).padding(start = Tsr.layout.safeX, end = Tsr.layout.safeX, top = 19.dp)) {
        Row {
            LogoPlate(channel.logo, channel.name, width = 96.dp, height = 54.dp)
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(9.dp)) {
                    if (channel.num > 0) Text(channel.num.toString(), style = Tsr.type.headline, color = colors.accent)
                    Text(truncate(channel.name, 48), style = Tsr.type.headline, color = colors.fg, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Box(Modifier.clip(RoundedCornerShape(3.dp)).background(colors.live).padding(horizontal = 8.dp, vertical = 1.dp)) {
                        Text(
                            stringResource(if (session.paused) R.string.player_paused else R.string.player_live),
                            style = Tsr.type.caption, fontWeight = FontWeight.Bold, color = Color.White,
                        )
                    }
                }
                val parts = ArrayList<String>()
                if (session.groupLine.isNotEmpty()) parts.add(session.groupLine)
                qualityLabel(channel.quality).takeIf { it.isNotEmpty() }?.let { parts.add(it) }
                if (channel.archive) parts.add(stringResource(R.string.player_archive))
                if (favorite) parts.add(stringResource(R.string.player_favorite))
                if (session.list.size > 1) parts.add("${session.index + 1} / ${session.list.size}")
                Text(parts.joinToString(DOT), style = Tsr.type.caption, color = colors.fgMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            Column(horizontalAlignment = Alignment.End) {
                Text(clockText(now, use24h), style = Tsr.type.title, fontWeight = FontWeight.Bold, color = colors.fg)
                if (session.sleepEnds > 0) {
                    Text(
                        stringResource(R.string.player_sleep_on, session.sleepLeftText(session.sleepEnds - now)),
                        style = Tsr.type.caption, fontWeight = FontWeight.Medium, color = colors.accent,
                    )
                }
            }
        }
        Spacer(Modifier.height(6.dp))
        Column(Modifier.padding(start = 108.dp)) {
            if (onNow != null) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(onNow.title, Modifier.weight(1f), style = Tsr.type.title, color = colors.fg, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    val left = PlayerLogic.minutesLeft(onNow, now)
                    val range = PlayerLogic.timeRange(onNow, use24h)
                    Text(
                        if (left > 0) range + DOT + stringResource(R.string.player_min_left, left) else range,
                        style = Tsr.type.caption, color = colors.fgMuted,
                    )
                }
                ProgressBar(PlayerLogic.progressOf(onNow, now), Modifier.padding(top = 4.dp).fillMaxWidth())
                Text(
                    if (onNext != null) stringResource(R.string.player_next, clockText(onNext.start, use24h), onNext.title) else "",
                    Modifier.padding(top = 4.dp), style = Tsr.type.body, color = colors.fgMuted, maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
            } else {
                Text(stringResource(R.string.player_no_guide), style = Tsr.type.title, color = colors.fg)
                Spacer(Modifier.height(26.dp))
            }
        }
        Spacer(Modifier.weight(1f))
        Text(stringResource(R.string.player_hints_live), Modifier.padding(bottom = 32.dp), style = Tsr.type.caption, color = colors.fgSubtle)
    }
}

// ---- movies, episodes and catch-up ---------------------------------------------------------------

/** The title for the first seconds of a movie, episode or catch-up programme. */
@Composable
fun VodTitle(session: PlayerSession, modifier: Modifier = Modifier) {
    if (!session.titleVisible || session.mode == "live" || session.barVisible) return
    val colors = Tsr.colors
    Column(modifier.fillMaxWidth().height(90.dp).background(colors.scrim).padding(start = Tsr.layout.safeX, end = Tsr.layout.safeX, top = Tsr.layout.safeY)) {
        Text(session.title, style = Tsr.type.headline, color = colors.fg, maxLines = 1, overflow = TextOverflow.Ellipsis)
        if (session.subtitle.isNotEmpty()) {
            Text(session.subtitle, style = Tsr.type.body, color = colors.fgMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

private val barButtonIds = listOf("playpause", "back10", "fwd30", "audio", "subs", "restart", "more")

/** The seek bar with the position, what is left, and (after Down) the buttons. */
@Composable
fun VodBar(session: PlayerSession, modifier: Modifier = Modifier) {
    if (!session.barVisible || session.mode == "live" || session.error != null) return
    val colors = Tsr.colors
    val at = session.positionSec
    val duration = session.durationSec
    val progress = if (duration > 0) (at.toFloat() / duration).coerceIn(0f, 1f) else 0f
    Column(modifier.fillMaxWidth().height(230.dp).background(colors.scrim).padding(start = Tsr.layout.safeX, end = Tsr.layout.safeX, top = 26.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(session.title, style = Tsr.type.headline, color = colors.fg, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(session.subtitle, style = Tsr.type.body, color = colors.fgMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            val state = when {
                session.paused -> stringResource(R.string.player_paused)
                session.mode == "catchup" -> stringResource(R.string.player_catchup)
                else -> ""
            }
            // A speed other than Normal shows beside it.
            val speed = if (session.speed == 1f) "" else PlayerLogic.speedText(session.speed)
            Text(listOf(state, speed).filter { it.isNotEmpty() }.joinToString(DOT), style = Tsr.type.title, color = colors.accent)
        }
        Spacer(Modifier.height(12.dp))
        val track = colors.surface3
        val accent = colors.accent
        Canvas(Modifier.fillMaxWidth().height(10.dp)) {
            val bar = 4.dp.toPx()
            val top = (size.height - bar) / 2
            val radius = CornerRadius(bar / 2)
            drawRoundRect(track, Offset(0f, top), Size(size.width, bar), radius)
            drawRoundRect(accent, Offset(0f, top), Size(size.width * progress, bar), radius)
            val knob = size.height
            drawRoundRect(accent, Offset((size.width - knob) * progress, 0f), Size(knob, knob), CornerRadius(2.dp.toPx()))
        }
        Row(Modifier.padding(top = 4.dp)) {
            Text(positionText(at.toLong()), Modifier.weight(1f), style = Tsr.type.body, fontWeight = FontWeight.Medium, color = colors.fg)
            if (duration > 0) {
                Text(
                    stringResource(R.string.player_left, positionText((duration - at).toLong())) + "   /   " + positionText(duration.toLong()),
                    style = Tsr.type.body, color = colors.fgMuted,
                )
            }
        }
        if (session.barButtons) {
            val first = focusOnAppear()
            Row(Modifier.padding(top = 14.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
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
                    ActionButton(
                        label,
                        onClick = { session.barAction(id) },
                        modifier = if (id == "playpause") Modifier.focusRequester(first) else Modifier,
                        icon = if (id == "playpause" && session.paused) R.drawable.ic_play else null,
                    )
                }
            }
            Text(stringResource(R.string.player_bar_hint), Modifier.padding(top = 10.dp), style = Tsr.type.caption, color = colors.fgSubtle, maxLines = 1)
        }
    }
}

/** The next episode, 20 s before the end, counting down from 10. */
@Composable
fun UpNextCard(session: PlayerSession, modifier: Modifier = Modifier) {
    val card = session.upNext ?: return
    val colors = Tsr.colors
    val focus = focusOnAppear()
    Column(
        modifier
            .padding(end = Tsr.layout.safeX, bottom = 65.dp)
            .width(280.dp)
            .clip(RoundedCornerShape(10.dp))
            .background(colors.surface2)
            .padding(16.dp),
    ) {
        Text(stringResource(R.string.player_up_next), style = Tsr.type.caption, fontWeight = FontWeight.Bold, color = colors.accent)
        Text(card.title, Modifier.padding(top = 2.dp), style = Tsr.type.title, color = colors.fg, maxLines = 2, overflow = TextOverflow.Ellipsis)
        Text(
            stringResource(R.string.player_up_next_in, PlayerLogic.countdown(card.shownAt, session.clock)),
            Modifier.padding(top = 6.dp, bottom = 10.dp), style = Tsr.type.body, color = colors.fgMuted,
        )
        ActionButton(stringResource(R.string.player_play_now), onClick = { session.playNext() }, modifier = Modifier.focusRequester(focus), icon = R.drawable.ic_play)
        Text(stringResource(R.string.player_up_next_hint), Modifier.padding(top = 10.dp), style = Tsr.type.caption, color = colors.fgSubtle)
    }
}

// ---- the lists over the picture ------------------------------------------------------------------

/** The request's channels over the left of the picture; Select tunes one. */
@Composable
fun ChannelOverlay(session: PlayerSession, modifier: Modifier = Modifier) {
    val app = App.get()
    val colors = Tsr.colors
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
    // Guide data for the rows around the focused one, once the focus rests.
    LaunchedEffect(focused) {
        delay(350)
        session.askOverlayGuide(focused)
    }

    Column(
        modifier
            .width(380.dp)
            .fillMaxHeight()
            .background(panelBg)
            .onKeys { key ->
                if (key.isRewKey || key.isFwdKey) {
                    focusRow(pageIndex(focused, if (key.isRewKey) -1 else 1, 8, channels.size))
                    true
                } else {
                    false
                }
            }
            .padding(horizontal = 32.dp),
    ) {
        Text(stringResource(R.string.player_channels_title), Modifier.padding(top = 29.dp), style = Tsr.type.title, fontWeight = FontWeight.Bold, color = colors.fg)
        val count = stringResource(R.string.player_channel_count, channels.size)
        Text(
            if (session.groupLine.isNotEmpty()) session.groupLine + DOT + count else count,
            style = Tsr.type.caption, color = colors.fgSubtle, maxLines = 1, overflow = TextOverflow.Ellipsis,
        )
        LazyColumn(Modifier.padding(top = 10.dp).weight(1f), state = state, verticalArrangement = Arrangement.spacedBy(2.dp)) {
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
        Text(stringResource(R.string.player_channels_hint), Modifier.padding(top = 8.dp, bottom = 24.dp), style = Tsr.type.caption, color = colors.fgSubtle)
    }
}

/** The channel's programmes over the right of the picture; Select on one with catch-up plays it. */
@Composable
fun MiniGuide(session: PlayerSession, modifier: Modifier = Modifier) {
    val channel = session.item as? Channel ?: return
    val colors = Tsr.colors
    val guide = session.guide
    val now = session.clock
    val use24h = session.use24h
    var focused by remember { mutableIntStateOf(-1) }
    Column(modifier.width(380.dp).fillMaxHeight().background(panelBg).padding(horizontal = 32.dp)) {
        Text(
            stringResource(R.string.player_guide_title, channel.name), Modifier.padding(top = 29.dp),
            style = Tsr.type.title, fontWeight = FontWeight.Bold, color = colors.fg, maxLines = 1, overflow = TextOverflow.Ellipsis,
        )
        Text(clockText(now, use24h), style = Tsr.type.caption, color = colors.fgSubtle)
        Box(Modifier.padding(top = 10.dp).weight(1f).fillMaxWidth()) {
            when {
                guide.loading -> Spinner(Modifier.align(Alignment.Center), text = stringResource(R.string.player_guide_loading))
                guide.programmes.isEmpty() ->
                    Text(guide.message, Modifier.align(Alignment.Center), style = Tsr.type.body, color = colors.fgMuted, textAlign = TextAlign.Center)
                else -> GuideList(session, channel, guide.programmes) { focused = it }
            }
        }
        val watch = guide.programmes.getOrNull(focused)?.let { PlayerLogic.canCatchUp(channel, it, now) } == true
        Text(
            stringResource(if (watch) R.string.player_guide_watch else R.string.player_guide_close),
            Modifier.padding(top = 8.dp, bottom = 24.dp), style = Tsr.type.caption, color = if (watch) colors.accent else colors.fgSubtle,
        )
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
    LazyColumn(state = state, verticalArrangement = Arrangement.spacedBy(3.dp)) {
        itemsIndexed(programmes, key = { i, p -> "$i:${p.start}" }) { i, p ->
            val isNow = p.start <= now && now < p.stop
            val archive = PlayerLogic.canCatchUp(channel, p, now)
            val faded = p.stop <= now && !archive
            FocusBox(
                onClick = { session.guideSelected(p) },
                modifier = (if (i == start) Modifier.focusRequester(focus) else Modifier).fillMaxWidth().height(46.dp),
                onFocus = { if (it) onFocused(i) },
            ) { focused ->
                Row(Modifier.fillMaxSize().background(if (focused) colors.selected else Color.Transparent).padding(horizontal = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.width(58.dp)) {
                        Text(clockText(p.start, use24h), style = Tsr.type.caption, fontWeight = FontWeight.Medium, color = if (isNow) colors.accent else colors.fgSubtle, maxLines = 1)
                        if (isNow) ProgressBar(PlayerLogic.progressOf(p, now), Modifier.padding(top = 3.dp).width(48.dp), height = 2.dp)
                    }
                    Column(Modifier.weight(1f)) {
                        Text(
                            p.title, style = Tsr.type.body, fontWeight = FontWeight.Medium, color = if (faded) colors.fgSubtle else colors.fg,
                            maxLines = 1, overflow = TextOverflow.Ellipsis,
                        )
                        val left = if (isNow) PlayerLogic.minutesLeft(p, now) else 0
                        val range = PlayerLogic.timeRange(p, use24h)
                        Text(
                            if (left > 0) range + DOT + stringResource(R.string.player_min_left, left) else range,
                            style = Tsr.type.caption, color = colors.fgMuted, maxLines = 1,
                        )
                    }
                    if (archive) Text(stringResource(R.string.player_archive), Modifier.padding(start = 6.dp), style = Tsr.type.caption, color = colors.fgSubtle)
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
            .padding(end = Tsr.layout.safeX, top = Tsr.layout.safeY + 44.dp)
            .width(300.dp)
            .clip(RoundedCornerShape(10.dp))
            .background(colors.surface2)
            .padding(16.dp),
    ) {
        Text(stringResource(R.string.player_stream_info), style = Tsr.type.title, fontWeight = FontWeight.Bold, color = colors.fg)
        Spacer(Modifier.height(8.dp))
        labels.forEachIndexed { i, label ->
            var value = values[i].ifEmpty { unknown }
            if (i == labels.lastIndex && session.relayed && values[i].isNotEmpty()) value = stringResource(R.string.player_info_relay, value)
            Row(Modifier.height(22.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(stringResource(label), Modifier.width(104.dp), style = Tsr.type.caption, color = colors.fgSubtle)
                Text(value, style = Tsr.type.body, fontWeight = FontWeight.Medium, color = colors.fg, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        if (session.speed != 1f) {
            Row(Modifier.height(22.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(stringResource(R.string.player_info_speed), Modifier.width(104.dp), style = Tsr.type.caption, color = colors.fgSubtle)
                Text(PlayerLogic.speedText(session.speed), style = Tsr.type.body, fontWeight = FontWeight.Medium, color = colors.fg, maxLines = 1)
            }
        }
    }
}
