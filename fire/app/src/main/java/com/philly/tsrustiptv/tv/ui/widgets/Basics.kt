// Small shared widgets: ActionButton, Spinner, ProgressBar, LogoPlate, EmptyState, KeyHints, Toast.
package com.philly.tsrustiptv.tv.ui.widgets

import androidx.annotation.DrawableRes
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.constrainHeight
import androidx.compose.ui.unit.constrainWidth
import androidx.compose.ui.unit.dp
import androidx.tv.material3.Icon
import androidx.tv.material3.Text
import coil3.compose.AsyncImage
import com.philly.tsrustiptv.core.Room
import com.philly.tsrustiptv.core.initials
import com.philly.tsrustiptv.tv.R
import com.philly.tsrustiptv.tv.ui.ArtReadings
import com.philly.tsrustiptv.tv.ui.Hint
import com.philly.tsrustiptv.tv.ui.LocalScreenActive
import com.philly.tsrustiptv.tv.ui.ToastKind
import com.philly.tsrustiptv.tv.ui.ToastMessage
import com.philly.tsrustiptv.tv.ui.Tsr
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * A 40 dp pill. `primary` is the one main thing to do in a view: white with near-black text. Any
 * other is dark, so it reads on the page and on a picture alike, and one that is on (`selected`)
 * is pale with dark text. The focused one has the ring around it, and a dark one is a step
 * lighter. `danger` colours the label of a destructive action, red under focus.
 *
 * On a Streaming service page a button takes the look's shape and fills with its accent on focus.
 */
@Composable
fun ActionButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    @DrawableRes icon: Int? = null,
    selected: Boolean = false,
    danger: Boolean = false,
    enabled: Boolean = true,
    primary: Boolean = false,
    onMenu: (() -> Unit)? = null,
    /** Unspecified keeps the body style's spacing; a service look passes its tracked capitals. */
    letterSpacing: TextUnit = TextUnit.Unspecified,
    /** Called when the label does not fit and ends in an ellipsis, so a row can drop its tracking. */
    onLabelCut: (() -> Unit)? = null,
) {
    val colors = Tsr.colors
    val look = Tsr.look
    var focused by remember { mutableStateOf(false) }
    val shape = look.buttonShape
    val dark = look.pills && !primary && !selected
    val fill = when {
        !look.pills -> if (focused) colors.accent else if (selected) colors.selected else colors.surface3
        danger && focused -> colors.live
        primary -> colors.solid
        selected -> colors.accent
        focused -> colors.lift
        else -> colors.deep.copy(alpha = 0.78f)
    }
    val ink = when {
        !enabled -> colors.fgSubtle
        !look.pills && focused -> colors.accentFg
        danger -> if (focused) Color.White else colors.danger
        look.pills && primary -> colors.solidFg
        look.pills && selected -> colors.accentFg
        else -> colors.fg
    }
    Row(
        modifier
            .heightIn(min = 40.dp)
            .focusRing(onClick, onMenu, shape, ring = look.pills, enabled = enabled, onFocus = { focused = it })
            .focusFill(fill, shape)
            .then(if (dark) Modifier.border(1.dp, colors.edge, shape) else Modifier)
            .padding(horizontal = if (icon != null) 16.dp else 20.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.Center,
    ) {
        if (icon != null) {
            Icon(painterResource(icon), contentDescription = null, modifier = Modifier.size(18.dp), tint = ink)
            Spacer(Modifier.width(8.dp))
        }
        Text(
            text, style = Tsr.type.body, fontWeight = FontWeight.SemiBold, color = ink, letterSpacing = letterSpacing,
            maxLines = 1, overflow = TextOverflow.Ellipsis,
            onTextLayout = { if (onLabelCut != null && it.isLineEllipsized(0)) onLabelCut() },
        )
    }
}

/**
 * A turning arc that lengthens and shortens as it goes, for a wait, with optional text beside it.
 * It stands still while its screen is covered (the player or a dialog over it), so a wait behind
 * the player draws no frames.
 */
@Composable
fun Spinner(modifier: Modifier = Modifier, size: Dp = 28.dp, text: String = "", color: Color = Tsr.colors.accent) {
    val colors = Tsr.colors
    Row(modifier, verticalAlignment = Alignment.CenterVertically) {
        if (LocalScreenActive.current) TurningArc(size, color) else Arc(size, color, angle = { 0f }, sweep = { 40f })
        if (text.isNotEmpty()) {
            Spacer(Modifier.width(12.dp))
            Text(text, style = Tsr.type.body, color = colors.fgMuted, maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
    }
}

@Composable
private fun TurningArc(size: Dp, color: Color) {
    val transition = rememberInfiniteTransition(label = "spinner")
    val angle = transition.animateFloat(0f, 360f, infiniteRepeatable(tween(1100, easing = LinearEasing)), label = "angle")
    val sweep = transition.animateFloat(
        40f, 220f, infiniteRepeatable(tween(750, easing = FastOutSlowInEasing), RepeatMode.Reverse), label = "sweep",
    )
    Arc(size, color, angle = { angle.value }, sweep = { sweep.value })
}

/** The spinner's arc. `angle` and `sweep` are read while drawing. */
@Composable
private fun Arc(size: Dp, color: Color, angle: () -> Float, sweep: () -> Float) {
    // A layer of its own: each turn redraws this square, not the screen around it.
    Canvas(Modifier.size(size).graphicsLayer()) {
        val stroke = (this.size.minDimension / 10).coerceAtLeast(2.dp.toPx())
        val inset = stroke / 2
        val arcSize = Size(this.size.width - stroke, this.size.height - stroke)
        val length = sweep()
        drawArc(color.copy(alpha = 0.18f), 0f, 360f, false, Offset(inset, inset), arcSize, style = Stroke(stroke))
        drawArc(color, angle() - length / 2, length, false, Offset(inset, inset), arcSize, style = Stroke(stroke, cap = StrokeCap.Round))
    }
}

/** A thin progress bar; `progress` is 0..1. */
@Composable
fun ProgressBar(
    progress: Float,
    modifier: Modifier = Modifier,
    height: Dp = 3.dp,
    color: Color = Tsr.colors.accent,
    trackColor: Color = Tsr.colors.track,
) {
    Box(modifier.height(height).clip(RoundedCornerShape(50)).background(trackColor)) {
        Box(Modifier.fillMaxHeight().fillMaxWidth(progress.coerceIn(0f, 1f)).background(color))
    }
}

/**
 * A channel's logo on its plate: a dark one, or a light one for a logo drawn in dark ink, chosen
 * once per logo from its pixels. The channel's initials on its own tint show until the logo has
 * been read, and stay when there is none.
 */
@Composable
fun LogoPlate(url: String, name: String, modifier: Modifier = Modifier, width: Dp = Tsr.layout.logoW, height: Dp = Tsr.layout.logoH) {
    val colors = Tsr.colors
    val scope = rememberCoroutineScope()
    var reading by remember(url) { mutableStateOf(ArtReadings.known(url)) }
    val read = reading
    val fill = remember(name, read, colors.plate) {
        when {
            read == null -> Room.nameTones(name).let { (top, foot) -> Brush.verticalGradient(listOf(Color(top), Color(foot))) }
            read.darkInk -> SolidColor(colors.plate)
            else -> SolidColor(DARK_PLATE)
        }
    }
    Box(modifier.size(width, height).clip(RoundedCornerShape(Tsr.layout.radiusSmall)).background(fill), contentAlignment = Alignment.Center) {
        if (read == null) Text(initials(name), style = Tsr.type.body, fontWeight = FontWeight.SemiBold, color = Color.White.copy(alpha = 0.8f))
        if (url.isNotEmpty()) {
            AsyncImage(
                model = url,
                contentDescription = null,
                modifier = Modifier.fillMaxSize().padding(if (read?.solid == true) 0.dp else 3.dp).alpha(if (read == null) 0f else 1f),
                contentScale = ContentScale.Fit,
                onSuccess = { loaded -> if (reading == null) scope.launch { reading = ArtReadings.read(url, loaded.result.image) } },
            )
        }
    }
}

/** The dark plate, the same in every room: white and coloured logos read on it. */
private val DARK_PLATE = Color(0xFF15181A)

/**
 * What a screen shows instead of an empty list or after an error: an icon in a disc, a title, one
 * line of what happened and an optional button, which takes focus.
 */
@Composable
fun EmptyState(
    title: String,
    modifier: Modifier = Modifier,
    message: String = "",
    @DrawableRes icon: Int? = null,
    actionLabel: String = "",
    onAction: (() -> Unit)? = null,
) {
    val colors = Tsr.colors
    Column(modifier.widthIn(max = 480.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        if (icon != null) {
            Box(
                Modifier.size(72.dp).clip(CircleShape).background(colors.surface2),
                contentAlignment = Alignment.Center,
            ) {
                Icon(painterResource(icon), contentDescription = null, modifier = Modifier.size(36.dp), tint = colors.fgMuted)
            }
            Spacer(Modifier.height(18.dp))
        }
        Text(title, style = Tsr.type.headline, color = colors.fg, textAlign = TextAlign.Center, maxLines = 2, overflow = TextOverflow.Ellipsis)
        if (message.isNotEmpty()) {
            Spacer(Modifier.height(8.dp))
            Text(message, style = Tsr.type.body, color = colors.fgMuted, textAlign = TextAlign.Center, maxLines = 3, overflow = TextOverflow.Ellipsis)
        }
        if (actionLabel.isNotEmpty() && onAction != null) {
            Spacer(Modifier.height(22.dp))
            ActionButton(actionLabel, onAction, Modifier.defaultFocus(), primary = true)
        }
    }
}

/**
 * The one-line key hint footer: each key's name on a key cap, then what it does. It never runs
 * wider than the content area (or its parent): a hint that would not fit whole is left out, with
 * the ones after it, so order hints by importance.
 */
@Composable
fun KeyHints(hints: List<Hint>, modifier: Modifier = Modifier) {
    val colors = Tsr.colors
    Layout(
        content = {
            for (hint in hints) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Box(
                        Modifier
                            .heightIn(min = 22.dp)
                            .widthIn(min = 24.dp)
                            .clip(RoundedCornerShape(6.dp))
                            .background(colors.edge)
                            .padding(horizontal = 8.dp, vertical = 2.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(hint.key, style = Tsr.type.caption, fontWeight = FontWeight.SemiBold, color = colors.fg, maxLines = 1, softWrap = false)
                    }
                    Spacer(Modifier.width(8.dp))
                    Text(hint.label, style = Tsr.type.caption, color = colors.fgMuted, maxLines = 1, softWrap = false)
                }
            }
        },
        modifier = modifier.widthIn(max = Tsr.layout.contentRight - Tsr.layout.safeX).heightIn(min = 24.dp),
    ) { measurables, constraints ->
        val gap = 22.dp.roundToPx()
        val placeables = measurables.map { it.measure(Constraints(maxHeight = constraints.maxHeight)) }
        val xs = ArrayList<Int>()
        var right = 0
        for (p in placeables) {
            val x = if (xs.isEmpty()) 0 else right + gap
            if (x + p.width > constraints.maxWidth) break
            xs += x
            right = x + p.width
        }
        val shown = placeables.take(xs.size)
        val height = constraints.constrainHeight(shown.maxOfOrNull { it.height } ?: 0)
        layout(constraints.constrainWidth(right), height) {
            shown.forEachIndexed { i, p -> p.place(xs[i], (height - p.height) / 2) }
        }
    }
}

/**
 * Shows `message` for a few seconds: a dark pill with a mark in the colour of its kind (a tick
 * for success, an alert for an error, an "i" for information).
 */
@Composable
fun Toast(message: ToastMessage?, modifier: Modifier = Modifier) {
    var shown by remember { mutableStateOf<ToastMessage?>(null) }
    var visible by remember { mutableStateOf(false) }
    LaunchedEffect(message) {
        if (message != null && message.text.isNotEmpty()) {
            shown = message
            visible = true
            delay(3500)
            visible = false
        }
    }
    val colors = Tsr.colors
    AnimatedVisibility(
        visible, modifier,
        enter = fadeIn(tween(160)) + slideInVertically(tween(200)) { -it / 3 },
        exit = fadeOut(tween(300)),
    ) {
        val m = shown
        if (m != null) {
            val shape = RoundedCornerShape(50)
            Row(
                Modifier
                    .widthIn(max = 520.dp)
                    .shadow(12.dp, shape)
                    .clip(shape)
                    .background(colors.deep)
                    .border(1.dp, colors.edge, shape)
                    .padding(start = 12.dp, end = 18.dp, top = 10.dp, bottom = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                when (m.kind) {
                    ToastKind.Success -> Box(Modifier.size(26.dp).clip(CircleShape).background(colors.success), contentAlignment = Alignment.Center) {
                        Icon(painterResource(R.drawable.ic_check), contentDescription = null, modifier = Modifier.size(16.dp), tint = Color(0xFF0C0D0B))
                    }
                    // These two icons are discs already, with the mark cut out.
                    ToastKind.Error -> Icon(painterResource(R.drawable.ic_alert), contentDescription = null, modifier = Modifier.size(26.dp), tint = colors.danger)
                    ToastKind.Info -> Icon(painterResource(R.drawable.ic_settings_info), contentDescription = null, modifier = Modifier.size(26.dp), tint = colors.accentText)
                }
                Spacer(Modifier.width(12.dp))
                Text(m.text, style = Tsr.type.body, color = colors.fg, maxLines = 3, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}
