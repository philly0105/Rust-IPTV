// Small shared widgets: ActionButton, Spinner, ProgressBar, LogoPlate, EmptyState, KeyHints, Toast.
package com.philly.tsrustiptv.tv.ui.widgets

import androidx.annotation.DrawableRes
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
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
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.tv.material3.Icon
import androidx.tv.material3.Text
import coil3.compose.AsyncImage
import com.philly.tsrustiptv.core.initials
import com.philly.tsrustiptv.tv.ui.Hint
import com.philly.tsrustiptv.tv.ui.ToastKind
import com.philly.tsrustiptv.tv.ui.ToastMessage
import com.philly.tsrustiptv.tv.ui.Tsr
import kotlinx.coroutines.delay

/**
 * A button: accent fill while focused. `selected` marks the current choice of a set; `danger`
 * colours the label of a destructive action.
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
    onMenu: (() -> Unit)? = null,
) {
    val colors = Tsr.colors
    FocusBox(
        onClick = onClick,
        onMenu = onMenu,
        modifier = modifier.heightIn(min = 36.dp),
        fill = true,
        selected = selected,
        background = colors.surface3,
        enabled = enabled,
        contentAlignment = Alignment.Center,
    ) { focused ->
        val ink = when {
            focused -> colors.accentFg
            !enabled -> colors.fgSubtle
            danger -> colors.danger
            else -> colors.fg
        }
        Row(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            if (icon != null) {
                Icon(painterResource(icon), contentDescription = null, modifier = Modifier.size(18.dp), tint = ink)
                Spacer(Modifier.width(8.dp))
            }
            Text(text, style = Tsr.type.body, fontWeight = FontWeight.Medium, color = ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

/** A turning arc for a wait, with optional text beside it. */
@Composable
fun Spinner(modifier: Modifier = Modifier, size: Dp = 28.dp, text: String = "") {
    val angle by rememberInfiniteTransition(label = "spinner").animateFloat(
        0f, 360f, infiniteRepeatable(tween(900, easing = LinearEasing)), label = "angle",
    )
    val colors = Tsr.colors
    Row(modifier, verticalAlignment = Alignment.CenterVertically) {
        Canvas(Modifier.size(size)) {
            val stroke = this.size.minDimension / 9
            drawArc(colors.surface3, 0f, 360f, false, style = Stroke(stroke))
            drawArc(colors.accent, angle, 100f, false, style = Stroke(stroke, cap = StrokeCap.Round))
        }
        if (text.isNotEmpty()) {
            Spacer(Modifier.width(12.dp))
            Text(text, style = Tsr.type.body, color = colors.fgMuted)
        }
    }
}

/** A thin progress bar; `progress` is 0..1. */
@Composable
fun ProgressBar(
    progress: Float,
    modifier: Modifier = Modifier,
    height: Dp = 3.dp,
    color: Color = Tsr.colors.accent,
    trackColor: Color = Tsr.colors.surface3,
) {
    Box(modifier.height(height).clip(RoundedCornerShape(50)).background(trackColor)) {
        Box(Modifier.fillMaxHeight().fillMaxWidth(progress.coerceIn(0f, 1f)).background(color))
    }
}

/**
 * A channel logo on the light plate (many logos are dark on transparent); the channel's initials
 * show until the image loads, and stay when there is none.
 */
@Composable
fun LogoPlate(url: String, name: String, modifier: Modifier = Modifier, width: Dp = Tsr.layout.logoW, height: Dp = Tsr.layout.logoH) {
    var loaded by remember(url) { mutableStateOf(false) }
    Box(modifier.size(width, height).clip(RoundedCornerShape(4.dp)).background(Tsr.colors.plate), contentAlignment = Alignment.Center) {
        if (!loaded) Text(initials(name), style = Tsr.type.body, fontWeight = FontWeight.Bold, color = Color(0xFF3A4558))
        if (url.isNotEmpty()) {
            AsyncImage(
                model = url,
                contentDescription = null,
                modifier = Modifier.fillMaxSize().padding(3.dp),
                contentScale = ContentScale.Fit,
                onSuccess = { loaded = true },
            )
        }
    }
}

/** What a screen shows instead of an empty list or after an error, with an optional button. */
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
    Column(modifier.widthIn(max = 440.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        if (icon != null) {
            Icon(painterResource(icon), contentDescription = null, modifier = Modifier.size(40.dp), tint = colors.fgSubtle)
            Spacer(Modifier.height(12.dp))
        }
        Text(title, style = Tsr.type.headline, color = colors.fg, textAlign = TextAlign.Center)
        if (message.isNotEmpty()) {
            Spacer(Modifier.height(8.dp))
            Text(message, style = Tsr.type.body, color = colors.fgMuted, textAlign = TextAlign.Center)
        }
        if (actionLabel.isNotEmpty() && onAction != null) {
            Spacer(Modifier.height(16.dp))
            ActionButton(actionLabel, onAction, Modifier.defaultFocus())
        }
    }
}

/** The one-line key hint footer: each key's name in a badge, then what it does. */
@Composable
fun KeyHints(hints: List<Hint>, modifier: Modifier = Modifier) {
    val colors = Tsr.colors
    Row(modifier.height(22.dp), horizontalArrangement = Arrangement.spacedBy(18.dp), verticalAlignment = Alignment.CenterVertically) {
        for (hint in hints) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.clip(RoundedCornerShape(4.dp)).background(colors.surface3).padding(horizontal = 7.dp, vertical = 2.dp)) {
                    Text(hint.key, style = Tsr.type.caption, fontWeight = FontWeight.Medium, color = colors.fg)
                }
                Spacer(Modifier.width(6.dp))
                Text(hint.label, style = Tsr.type.caption, color = colors.fgSubtle)
            }
        }
    }
}

/** Shows `message` for a few seconds: a panel with a stripe in the colour of its kind. */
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
    AnimatedVisibility(visible, modifier, enter = fadeIn(tween(160)), exit = fadeOut(tween(300))) {
        val m = shown
        if (m != null) {
            val stripe = when (m.kind) {
                ToastKind.Error -> colors.danger
                ToastKind.Success -> colors.success
                ToastKind.Info -> colors.accent
            }
            Row(Modifier.widthIn(max = 520.dp).clip(RoundedCornerShape(6.dp)).background(colors.surface3).height(androidx.compose.foundation.layout.IntrinsicSize.Min)) {
                Box(Modifier.width(4.dp).fillMaxHeight().background(stripe))
                Text(m.text, Modifier.padding(horizontal = 14.dp, vertical = 10.dp), style = Tsr.type.body, color = colors.fg)
            }
        }
    }
}
