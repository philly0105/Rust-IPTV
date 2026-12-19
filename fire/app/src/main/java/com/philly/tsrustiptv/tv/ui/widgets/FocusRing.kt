// How anything becomes focusable (docs/design.md, Remote control model): focus is always visible
// as an accent ring or an accent fill, Select clicks, Menu or a long press of Select opens the
// context menu.
//
//     Box(Modifier.size(110.dp, 165.dp).focusRing(onClick = { open(movie) }, onMenu = { menu(movie) }))
//
//     FocusBox(onClick = { play(channel) }, fill = true) { focused ->
//         Text(channel.name, color = if (focused) Tsr.colors.accentFg else Tsr.colors.fg)
//     }
//
// Put `Modifier.defaultFocus()` in front of the one element a screen wants focused when it opens
// or when its content arrives. Cards and tiles also grow and glow while focused:
//
//     Box(Modifier.focusLift(focused).focusRing(onClick = { open(movie) }, onFocus = { focused = it }))
package com.philly.tsrustiptv.tv.ui.widgets

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.focusable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Outline
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.drawOutline
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import com.philly.tsrustiptv.tv.ui.FocusLayer
import com.philly.tsrustiptv.tv.ui.ScreenEntry
import com.philly.tsrustiptv.tv.ui.Tsr
import com.philly.tsrustiptv.tv.ui.TsrLook
import com.philly.tsrustiptv.tv.ui.isMenuKey
import com.philly.tsrustiptv.tv.ui.isSelectKey

/** The screen, dialog or player layer being composed (the shell provides it). */
val LocalFocusLayer = compositionLocalOf<FocusLayer?> { null }

/**
 * The corner shape most focusables use (`Tsr.layout.radius`). Passed to [focusRing], [FocusBox] or
 * [focusLift] it also means "the look's shape": those draw `Tsr.look.shape` instead, which is this
 * same 8 dp shape outside a service look. `.clip(TsrShape)` and `.background(x, TsrShape)` stay 8 dp.
 */
val TsrShape: Shape = RoundedCornerShape(Tsr.layout.radius)

/** [TsrShape] (by identity) stands for the look's shape; any other shape is kept. */
private fun Shape.orLook(look: TsrLook): Shape = if (this === TsrShape) look.shape else this

private class Press {
    var down = false
    var long = false
}

/**
 * Makes an element focusable and handles its keys. Select clicks on release; holding Select (or
 * the Menu key) calls `onMenu`. `ring` draws the 3 dp accent ring inside the element's bounds
 * while it has focus; pass false when the element shows focus itself (see [FocusBox] `fill`).
 * `onFocus` tells when focus comes and goes.
 */
fun Modifier.focusRing(
    onClick: (() -> Unit)? = null,
    onMenu: (() -> Unit)? = null,
    shape: Shape = TsrShape,
    ring: Boolean = true,
    enabled: Boolean = true,
    onFocus: ((Boolean) -> Unit)? = null,
): Modifier = composed {
    var focused by remember { mutableStateOf(false) }
    val press = remember { Press() }
    val click by rememberUpdatedState(onClick)
    val menu by rememberUpdatedState(onMenu)
    val focusCallback by rememberUpdatedState(onFocus)
    val accent = Tsr.colors.accent
    val look = Tsr.look
    val band = look.ringBand
    val outlineShape = shape.orLook(look)
    val alpha by animateFloatAsState(if (focused && ring) 1f else 0f, tween(look.focusMs), label = "ring")
    val layer = LocalFocusLayer.current
    val own = remember { FocusRequester() }
    this
        .focusRequester(own)
        .onFocusChanged {
            if (focused != it.isFocused) {
                focused = it.isFocused
                if (focused) layer?.lastFocused = own else press.down = false
                focusCallback?.invoke(focused)
            }
        }
        .onKeyEvent { event ->
            when {
                event.isSelectKey && (click != null || menu != null) -> {
                    if (event.type == KeyEventType.KeyDown) {
                        if (event.nativeKeyEvent.repeatCount == 0) {
                            press.down = true
                            press.long = false
                        } else if (press.down && !press.long && menu != null) {
                            // The first auto-repeat is the long press.
                            press.long = true
                            menu?.invoke()
                        }
                    } else if (event.type == KeyEventType.KeyUp) {
                        // Only a press that started here clicks: a key up left over from the
                        // screen or dialog before is ignored.
                        if (press.down && !press.long) click?.invoke()
                        press.down = false
                    }
                    true
                }
                event.isMenuKey && menu != null -> {
                    if (event.type == KeyEventType.KeyDown && event.nativeKeyEvent.repeatCount == 0) menu?.invoke()
                    true
                }
                else -> false
            }
        }
        .focusable(enabled)
        .drawWithContent {
            drawContent()
            if (alpha > 0f) {
                val stroke = 3.dp.toPx()
                val outline = outlineShape.createOutline(Size(size.width - stroke, size.height - stroke), layoutDirection, this)
                translate(stroke / 2, stroke / 2) {
                    drawOutline(outline, accent.copy(alpha = alpha), style = Stroke(stroke))
                }
                if (band != null) {
                    // A dark band just inside the ring keeps it readable over any art.
                    val width = 2.dp.toPx()
                    val inset = stroke + width / 2
                    val inner = outlineShape.createOutline(Size(size.width - 2 * inset, size.height - 2 * inset), layoutDirection, this)
                    translate(inset, inset) {
                        drawOutline(inner, band.copy(alpha = band.alpha * alpha), style = Stroke(width))
                    }
                }
            }
        }
}

/**
 * A focusable box that tells its content whether it has focus. With `fill` the focused box is
 * painted in the accent colour (draw the content in `Tsr.colors.accentFg` then) instead of
 * ringed; `selected` paints the resting box in the selected colour.
 */
@Composable
fun FocusBox(
    onClick: (() -> Unit)?,
    modifier: Modifier = Modifier,
    onMenu: (() -> Unit)? = null,
    shape: Shape = TsrShape,
    fill: Boolean = false,
    selected: Boolean = false,
    background: Color = Color.Transparent,
    enabled: Boolean = true,
    contentAlignment: Alignment = Alignment.CenterStart,
    onFocus: ((Boolean) -> Unit)? = null,
    content: @Composable BoxScope.(focused: Boolean) -> Unit,
) {
    var focused by remember { mutableStateOf(false) }
    val colors = Tsr.colors
    val look = Tsr.look
    val boxShape = shape.orLook(look)
    val target = when {
        focused && fill -> colors.accent
        selected -> colors.selected
        else -> background
    }
    val color by animateColorAsState(target, tween(look.focusMs), label = "fill")
    Box(
        modifier
            .focusRing(onClick, onMenu, shape, ring = !fill, enabled = enabled, onFocus = {
                focused = it
                onFocus?.invoke(it)
            })
            .background(color, boxShape),
        contentAlignment = contentAlignment,
    ) { content(focused) }
}

/**
 * Grows a card or tile while it has focus (to `scale`, animated over `Tsr.look.focusMs`) and
 * lights a soft halo around `shape` behind it: an accent glow on the dark themes, a drop shadow on
 * a light one, where a glow would not show. `scale` NaN (the default) takes the look's growth; a
 * look may turn the halo off or give it its own colour. Goes in front of [focusRing], so the ring grows with
 * the card. The halo reaches 12 dp past the card: a list that clips its items needs that much
 * content padding around them.
 */
fun Modifier.focusLift(focused: Boolean, shape: Shape = TsrShape, scale: Float = Float.NaN): Modifier = composed {
    val colors = Tsr.colors
    val look = Tsr.look
    val grow = if (scale.isNaN()) look.focusScale else scale
    val haloShape = shape.orLook(look)
    val lift by animateFloatAsState(if (focused) 1f else 0f, tween(look.focusMs), label = "lift")
    val halo = look.haloColor ?: if (colors.isLight) colors.fg else colors.accent
    val showHalo = look.halo
    val light = colors.isLight
    this
        .zIndex(if (focused) 1f else 0f)
        .graphicsLayer {
            val s = 1f + (grow - 1f) * lift
            scaleX = s
            scaleY = s
        }
        .drawBehind { if (showHalo && lift > 0f) drawHalo(haloShape, halo, lift, light) }
}

/**
 * A blur drawn as stacked translucent rounded rectangles, each a little larger than the last:
 * blur mask filters are ignored by hardware drawing before Android 9, which older Fire TVs run.
 */
private fun DrawScope.drawHalo(shape: Shape, color: Color, strength: Float, light: Boolean) {
    val layers = 8
    val step = 1.5.dp.toPx()
    val radius = (shape.createOutline(size, layoutDirection, this) as? Outline.Rounded)?.roundRect?.topLeftCornerRadius?.x ?: 0f
    val alpha = (if (light) 0.26f else 0.5f) * strength / layers
    val dy = if (light) 4.dp.toPx() else 0f
    for (i in layers downTo 1) {
        val grow = step * i
        drawRoundRect(
            color.copy(alpha = alpha),
            topLeft = Offset(-grow, -grow + dy),
            size = Size(size.width + 2 * grow, size.height + 2 * grow),
            cornerRadius = CornerRadius(radius + grow),
        )
    }
}

/**
 * Marks the element that takes focus when its screen (or dialog) opens, or when it appears later
 * while nothing on the screen has focus (a list that just loaded), unless the tab bar holds focus
 * over the screen; the shell then sends focus here when the bar gives it back. Goes in front of the modifier that makes the element focusable:
 *
 *     Modifier.defaultFocus().focusRing(onClick = ...)
 */
fun Modifier.defaultFocus(enabled: Boolean = true): Modifier = composed {
    val requester = remember { FocusRequester() }
    val layer = LocalFocusLayer.current
    if (enabled) {
        // The shell sends focus here when the tab bar hands it back to a screen that never had it.
        DisposableEffect(layer) {
            layer?.defaultFocus = requester
            onDispose { if (layer?.defaultFocus === requester) layer.defaultFocus = null }
        }
        LaunchedEffect(Unit) {
            if (layer?.hasFocus != true && (layer as? ScreenEntry)?.railOpen != true) {
                try {
                    requester.requestFocus()
                } catch (e: IllegalStateException) {
                    // Not placed yet: the shell gives the screen focus instead.
                }
            }
        }
    }
    focusRequester(requester)
}

/**
 * For a focusable that isn't made with [focusRing] (a tv-material component, a plain
 * `focusable()`): reports it to its screen when it gains focus, so focus comes back to it after a
 * dialog, a pushed screen or the player. Goes in front of the modifier that makes it focusable.
 */
fun Modifier.trackFocus(): Modifier = composed {
    val layer = LocalFocusLayer.current
    val own = remember { FocusRequester() }
    focusRequester(own).onFocusChanged { if (it.isFocused) layer?.lastFocused = own }
}

/** Draws a line, 1 dp unless `width` says otherwise, along the bottom edge (list separators). */
fun Modifier.bottomEdge(color: Color, width: Dp = 1.dp): Modifier = drawWithContent {
    drawContent()
    drawRect(color, topLeft = Offset(0f, size.height - width.toPx()), size = Size(size.width, width.toPx()))
}
