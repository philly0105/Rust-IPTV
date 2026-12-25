// The cards of the app (docs/design.md, Widgets): MediaCard, a picture with lines under it, and
// ChannelCard, one of a live channel; GroupChip, one of the choices over a wall of cards.
package com.philly.tsrustiptv.tv.ui.widgets

import androidx.annotation.DrawableRes
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.tv.material3.Icon
import androidx.tv.material3.Text
import com.philly.tsrustiptv.core.Vod
import com.philly.tsrustiptv.core.qualityLabel
import com.philly.tsrustiptv.tv.R
import com.philly.tsrustiptv.tv.ui.Tsr

/**
 * The focus ring around a part of an element, while the element has focus: the picture of a card,
 * whose lines under it stay outside the ring. Drawn as [focusRing] draws it.
 */
@Composable
fun Modifier.focusFrame(focused: Boolean, shape: Shape = TsrShape): Modifier {
    val look = Tsr.look
    val colors = Tsr.colors
    val level = animateFloatAsState(if (focused) 1f else 0f, tween(look.focusMs), label = "ring")
    return drawRing(look, colors, shape.orLook(look)) { level.value }
}

/**
 * A picture `w` by `h` with `caption` under it. The whole of it takes focus, so a wall that brings
 * the focused card into view brings its lines along; the picture grows and has the ring.
 */
@Composable
fun MediaCard(
    w: Dp,
    h: Dp,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    onMenu: (() -> Unit)? = null,
    onFocus: (Boolean) -> Unit = {},
    caption: @Composable ColumnScope.(focused: Boolean) -> Unit,
    picture: @Composable BoxScope.() -> Unit,
) {
    var focused by remember { mutableStateOf(false) }
    Column(
        modifier.width(w).focusRing(onClick, onMenu, ring = false, onFocus = {
            focused = it
            onFocus(it)
        }),
    ) {
        Box(Modifier.focusLift(focused).focusFrame(focused).size(w, h).clip(TsrShape), contentAlignment = Alignment.Center, content = picture)
        caption(focused)
    }
}

/** The two lines under a 16:9 card: what it is, and one quiet line, led by the red dot for what is on air. */
@Composable
fun CardLines(title: String, line: String, onAir: Boolean = false) {
    val colors = Tsr.colors
    Spacer(Modifier.height(9.dp))
    Text(title, style = Tsr.type.body, fontWeight = FontWeight.SemiBold, color = colors.fg, maxLines = 1, overflow = TextOverflow.Ellipsis)
    Row(verticalAlignment = Alignment.CenterVertically) {
        if (onAir) {
            Box(Modifier.size(6.dp).background(colors.liveDot, CircleShape))
            Spacer(Modifier.width(6.dp))
        }
        Text(line, style = Tsr.type.caption, color = colors.fgMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/**
 * A live channel: its own card (its logo on the logo's colour), with how far its programme is, what
 * is on and its name under it. Without a guide the name comes first and `group` under it. The marks
 * at the top say what is special about it.
 */
@Composable
fun ChannelCard(
    name: String,
    logo: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    w: Dp = 160.dp,
    h: Dp = 90.dp,
    onMenu: (() -> Unit)? = null,
    onFocus: (Boolean) -> Unit = {},
    now: String = "",
    progress: Float = 0f,
    group: String = "",
    num: Int = 0,
    quality: String = "",
    favorite: Boolean = false,
    archive: Boolean = false,
    locked: Boolean = false,
    playing: Boolean = false,
) {
    MediaCard(
        w, h, onClick, modifier, onMenu, onFocus,
        caption = { if (now.isNotEmpty()) CardLines(now, name, onAir = true) else CardLines(name, group) },
    ) {
        ChannelIdent(logo, name, Modifier.fillMaxSize())
        val quiet = Color.White.copy(alpha = 0.72f)
        if (num > 0) {
            Text(num.toString(), Modifier.align(Alignment.TopStart).padding(horizontal = 9.dp, vertical = 6.dp), style = Tsr.type.caption, fontWeight = FontWeight.Medium, color = quiet, maxLines = 1)
        }
        Row(Modifier.align(Alignment.TopEnd).padding(horizontal = 9.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
            if (playing) CardMark(R.drawable.ic_play, Color.White)
            if (locked) CardMark(R.drawable.ic_lock, quiet)
            if (archive) CardMark(R.drawable.ic_live_catchup, quiet)
            if (favorite) CardMark(R.drawable.ic_star, Color.White)
            val label = qualityLabel(quality)
            if (label.isNotEmpty()) Text(label, style = Tsr.type.caption, fontWeight = FontWeight.SemiBold, color = quiet, maxLines = 1)
        }
        if (progress > 0f) CardProgress(progress)
    }
}

@Composable
private fun CardMark(@DrawableRes icon: Int, tint: Color) {
    Icon(painterResource(icon), contentDescription = null, modifier = Modifier.size(14.dp), tint = tint)
}

/** How far a title or programme has come: a bar in the foot of its picture, over a shade it reads on. */
@Composable
fun BoxScope.CardProgress(progress: Float) {
    Box(
        Modifier.align(Alignment.BottomCenter).fillMaxWidth().height(26.dp)
            .background(Brush.verticalGradient(listOf(Color.Transparent, Color.Black.copy(alpha = 0.6f)))),
    )
    ProgressBar(
        progress, Modifier.align(Alignment.BottomCenter).padding(horizontal = 8.dp).padding(bottom = 7.dp).fillMaxWidth(),
        height = 3.dp, color = Color.White, trackColor = Color.White.copy(alpha = 0.3f),
    )
}

/** The tick on a title watched to the end. */
@Composable
fun WatchedMark(modifier: Modifier) {
    Box(modifier.padding(5.dp).size(20.dp).clip(CircleShape).background(Color(0xCC000000)), contentAlignment = Alignment.Center) {
        Icon(painterResource(R.drawable.ic_check), contentDescription = null, modifier = Modifier.size(13.dp), tint = Color.White)
    }
}

/** The height of a row of chips, and the room between them (each has its ring around it). */
val ChipH = 36.dp
val ChipGap = 12.dp

/**
 * One choice of a row of them: a group, a category, a season. The one that is on is pale with dark
 * text, the others are dark pills; the focused one has the ring. `count` below 0 shows none.
 */
@Composable
fun GroupChip(
    name: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    current: Boolean = false,
    @DrawableRes icon: Int? = null,
    count: Int = -1,
    locked: Boolean = false,
    onMenu: (() -> Unit)? = null,
    onFocus: (Boolean) -> Unit = {},
) {
    val colors = Tsr.colors
    var focused by remember { mutableStateOf(false) }
    val shape = RoundedCornerShape(50)
    val ink = if (current) colors.accentFg else colors.fg
    val quiet = if (current) colors.accentFg.copy(alpha = 0.75f) else colors.fgSubtle
    Row(
        modifier
            .height(ChipH)
            .focusRing(onClick, onMenu, shape, onFocus = {
                focused = it
                onFocus(it)
            })
            .focusFill(if (current) colors.accent else if (focused) colors.lift else colors.deep.copy(alpha = 0.78f), shape)
            .then(if (current) Modifier else Modifier.border(1.dp, colors.edge, shape))
            .padding(horizontal = 15.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (icon != null) {
            Icon(painterResource(icon), contentDescription = null, modifier = Modifier.size(15.dp), tint = ink)
            Spacer(Modifier.width(7.dp))
        }
        Text(name, Modifier.widthIn(max = 260.dp), style = Tsr.type.body, fontWeight = FontWeight.Medium, color = ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
        if (locked) {
            Spacer(Modifier.width(6.dp))
            Icon(painterResource(R.drawable.ic_lock), contentDescription = null, modifier = Modifier.size(13.dp), tint = quiet)
        }
        if (count >= 0) Text(Vod.thousands(count), Modifier.padding(start = 7.dp), style = Tsr.type.caption, color = quiet, maxLines = 1)
    }
}
