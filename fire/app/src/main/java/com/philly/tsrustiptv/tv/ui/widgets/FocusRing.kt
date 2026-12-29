// How anything becomes focusable (docs/design.md, Remote control model): focus is always visible,
// as a white ring that stands off the element or as a pale fill, Select clicks, Menu or a long
// press of Select opens the context menu.
//
//     Box(Modifier.size(110.dp, 165.dp).focusRing(onClick = { open(movie) }, onMenu = { menu(movie) }))
//
//     FocusBox(onClick = { play(channel) }, fill = true) { focused ->
//         Text(channel.name, color = if (focused) Tsr.colors.accentFg else Tsr.colors.fg)
//     }
//
// Put `Modifier.defaultFocus()` in front of the one element a screen wants focused when it opens
// or when its content arrives. Cards and tiles also grow while focused:
//
//     Box(Modifier.focusLift(focused).focusRing(onClick = { open(movie) }, onFocus = { focused = it }))
//
// These are modifier nodes, not `composed` modifiers: a list builds hundreds of focusables, so one
// costs a node or two and nothing in the composition, two of them made with the same arguments
// compare equal (a composable handed one can be skipped), and a focus animation exists only from
// the first time its element is focused. The nodes read the colours, the look and the focus layer
// from the composition where they sit, when they draw or gain focus.
package com.philly.tsrustiptv.tv.ui.widgets

import androidx.compose.animation.VectorConverter
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.AnimationVector1D
import androidx.compose.animation.core.AnimationVector4D
import androidx.compose.animation.core.tween
import androidx.compose.foundation.focusable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.focus.FocusEventModifierNode
import androidx.compose.ui.focus.FocusRequesterModifierNode
import androidx.compose.ui.focus.FocusState
import androidx.compose.ui.focus.requestFocus
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.GraphicsLayerScope
import androidx.compose.ui.graphics.Outline
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.drawOutline
import androidx.compose.ui.graphics.drawscope.ContentDrawScope
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.input.key.KeyEvent
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.KeyInputModifierNode
import androidx.compose.ui.input.key.type
import androidx.compose.ui.layout.Measurable
import androidx.compose.ui.layout.MeasureResult
import androidx.compose.ui.layout.MeasureScope
import androidx.compose.ui.node.CompositionLocalConsumerModifierNode
import androidx.compose.ui.node.DrawModifierNode
import androidx.compose.ui.node.LayoutModifierNode
import androidx.compose.ui.node.ModifierNodeElement
import androidx.compose.ui.node.currentValueOf
import androidx.compose.ui.node.invalidateDraw
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import com.philly.tsrustiptv.tv.ui.FocusLayer
import com.philly.tsrustiptv.tv.ui.FocusSpot
import com.philly.tsrustiptv.tv.ui.LocalTsrColors
import com.philly.tsrustiptv.tv.ui.LocalTsrLook
import com.philly.tsrustiptv.tv.ui.ScreenEntry
import com.philly.tsrustiptv.tv.ui.Tsr
import com.philly.tsrustiptv.tv.ui.TsrColors
import com.philly.tsrustiptv.tv.ui.TsrLook
import com.philly.tsrustiptv.tv.ui.isMenuKey
import com.philly.tsrustiptv.tv.ui.isSelectKey
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

/** The screen, dialog or player layer being composed (the shell provides it). */
val LocalFocusLayer = compositionLocalOf<FocusLayer?> { null }

/**
 * The corner shape most focusables use (`Tsr.layout.radius`). Passed to [focusRing], [FocusBox] or
 * [focusLift] it also means "the look's shape": those draw `Tsr.look.shape` instead, which is this
 * same shape outside a service look. `.clip(TsrShape)` and `.background(x, TsrShape)` stay as they are.
 */
val TsrShape: Shape = RoundedCornerShape(Tsr.layout.radius)

/** [TsrShape] (by identity) stands for the look's shape; any other shape is kept. */
internal fun Shape.orLook(look: TsrLook): Shape = if (this === TsrShape) look.shape else this

/**
 * How far into focus an element is, 0 (at rest) to 1. A modifier node owns one and moves it from
 * its own scope; the value is read while drawing or in a layer block, so the animation recomposes
 * nothing. It moves as `animateFloatAsState` with a tween moved it (FocusLevelTest compares the
 * two frame by frame), but what animates it is made at the first move, so an element that is never
 * focused carries one small state and no animation.
 */
internal class FocusLevel(focused: Boolean = false) {
    private val level = mutableFloatStateOf(if (focused) 1f else 0f)
    private var moving: Animatable<Float, AnimationVector1D>? = null
    private var job: Job? = null

    val value: Float get() = level.floatValue

    /** Moves to 1 (`focused`) or 0 over `ms`, from wherever it is. */
    fun moveTo(focused: Boolean, ms: Int, scope: CoroutineScope) {
        val moving = moving ?: Animatable(level.floatValue).also { moving = it }
        // A move that is under way gives way to this one, which goes on from its last frame.
        job = scope.launch { moving.animateTo(if (focused) 1f else 0f, tween(ms)) { level.floatValue = value } }
    }

    /** There at once. */
    fun snapTo(focused: Boolean) {
        job?.cancel()
        job = null
        moving = null
        level.floatValue = if (focused) 1f else 0f
    }
}

/**
 * Makes an element focusable and handles its keys. Select clicks on release; holding Select (or
 * the Menu key) calls `onMenu`. `ring` draws the focus ring while it has focus ([drawFocusRing]: in
 * the app 5.5 dp past the element's edge, so a list that clips its items needs that much room around
 * them); pass false when the element shows focus itself (see [FocusBox] `fill`).
 * `onFocus` tells when focus comes and goes.
 */
fun Modifier.focusRing(
    onClick: (() -> Unit)? = null,
    onMenu: (() -> Unit)? = null,
    shape: Shape = TsrShape,
    ring: Boolean = true,
    enabled: Boolean = true,
    onFocus: ((Boolean) -> Unit)? = null,
): Modifier = this.then(FocusRingElement(onClick, onMenu, shape, ring, onFocus)).focusable(enabled)

private data class FocusRingElement(
    val onClick: (() -> Unit)?,
    val onMenu: (() -> Unit)?,
    val shape: Shape,
    val ring: Boolean,
    val onFocus: ((Boolean) -> Unit)?,
) : ModifierNodeElement<FocusRingNode>() {
    override fun create() = FocusRingNode(onClick, onMenu, shape, ring, onFocus)

    override fun update(node: FocusRingNode) = node.update(onClick, onMenu, shape, ring, onFocus)
}

/**
 * Sits in front of the stock `focusable`: hears its focus, handles Select and Menu on their way
 * up from it, reports the element to its layer and draws the ring over what comes after it.
 */
private class FocusRingNode(
    private var onClick: (() -> Unit)?,
    private var onMenu: (() -> Unit)?,
    private var shape: Shape,
    private var ring: Boolean,
    private var onFocus: ((Boolean) -> Unit)?,
) : Modifier.Node(),
    FocusEventModifierNode,
    FocusRequesterModifierNode,
    KeyInputModifierNode,
    DrawModifierNode,
    CompositionLocalConsumerModifierNode,
    FocusSpot {
    private var focused = false

    /** Select is down, and the press began here; `long` once its auto-repeat opened the menu. */
    private var down = false
    private var long = false

    /** The layer this element last reported itself to. */
    private var layer: FocusLayer? = null

    /** The ring's opacity. Made the first time the element gains focus: most never do. */
    private var level: FocusLevel? = null

    // Automatic invalidation stays on (the default). The ring is drawn in colours and a look read
    // from the composition, which are not snapshot state: when either changes Compose redraws the
    // nodes that read composition locals, but skips one that turned automatic invalidation off.
    // The same redraw follows an update, so a new shape needs no call here.
    fun update(onClick: (() -> Unit)?, onMenu: (() -> Unit)?, shape: Shape, ring: Boolean, onFocus: ((Boolean) -> Unit)?) {
        this.onClick = onClick
        this.onMenu = onMenu
        this.onFocus = onFocus
        this.shape = shape
        if (ring != this.ring) {
            this.ring = ring
            if (focused && isAttached) moveRing()
        }
    }

    override fun onFocusEvent(focusState: FocusState) {
        val now = focusState.isFocused
        if (now == focused) return
        focused = now
        if (!now) down = false
        if (isAttached) {
            if (now) layer = currentValueOf(LocalFocusLayer)?.also { it.lastFocused = this }
            if (ring || level != null) moveRing()
        } else {
            // An element removed while it had focus is told so once it is gone: no scope to animate in.
            level?.snapTo(false)
        }
        onFocus?.invoke(now)
    }

    private fun moveRing() {
        val level = level ?: FocusLevel().also {
            level = it
            // Nothing has read it yet: this draw is the first that does.
            invalidateDraw()
        }
        level.moveTo(focused && ring, currentValueOf(LocalTsrLook).focusMs, coroutineScope)
    }

    override fun takeFocus(): Boolean = isAttached && requestFocus()

    override fun onKeyEvent(event: KeyEvent): Boolean = when {
        event.isSelectKey && (onClick != null || onMenu != null) -> {
            if (event.type == KeyEventType.KeyDown) {
                if (event.nativeKeyEvent.repeatCount == 0) {
                    down = true
                    long = false
                } else if (down && !long && onMenu != null) {
                    // The first auto-repeat is the long press.
                    long = true
                    onMenu?.invoke()
                }
            } else if (event.type == KeyEventType.KeyUp) {
                // Only a press that started here clicks: a key up left over from the
                // screen or dialog before is ignored.
                if (down && !long) onClick?.invoke()
                down = false
            }
            true
        }
        event.isMenuKey && onMenu != null -> {
            if (event.type == KeyEventType.KeyDown && event.nativeKeyEvent.repeatCount == 0) onMenu?.invoke()
            true
        }
        else -> false
    }

    override fun onPreKeyEvent(event: KeyEvent): Boolean = false

    override fun ContentDrawScope.draw() {
        drawContent()
        val alpha = level?.value ?: 0f
        if (alpha > 0f) {
            val look = currentValueOf(LocalTsrLook)
            drawFocusRing(shape.orLook(look), look, currentValueOf(LocalTsrColors), alpha)
        }
    }

    /** A lazy list hands the node to another item: nothing of the last one stays. */
    override fun onReset() {
        if (layer?.lastFocused === this) layer?.lastFocused = null
        layer = null
        focused = false
        down = false
        long = false
        level?.snapTo(false)
        level = null
    }
}

/**
 * The focus ring at `alpha` around `shape`, as the look has it: 3 dp, white in the app, standing
 * off the element with a dark gap that keeps it apart from any picture; or, on a service page,
 * inside the element's edge with the look's dark band just inside the ring.
 */
internal fun DrawScope.drawFocusRing(shape: Shape, look: TsrLook, colors: TsrColors, alpha: Float) {
    val stroke = 3.dp.toPx()
    val gap = look.ringGap?.toPx()
    if (gap != null) {
        val radius = (shape.createOutline(size, layoutDirection, this) as? Outline.Rounded)?.roundRect?.topLeftCornerRadius?.x ?: 0f
        // Drawn round the element, its corners concentric with the element's own.
        fun around(out: Float, width: Float, color: Color) = drawRoundRect(
            color.copy(alpha = color.alpha * alpha),
            topLeft = Offset(-out, -out),
            size = Size(size.width + 2 * out, size.height + 2 * out),
            cornerRadius = CornerRadius(radius + out),
            style = Stroke(width),
        )
        if (gap > 0f) around(gap / 2, gap, colors.focusGap)
        around(gap + stroke / 2, stroke, colors.focus)
        return
    }
    val outline = shape.createOutline(Size(size.width - stroke, size.height - stroke), layoutDirection, this)
    translate(stroke / 2, stroke / 2) { drawOutline(outline, colors.focus.copy(alpha = alpha), style = Stroke(stroke)) }
    val band = look.ringBand ?: return
    // A dark band just inside the ring keeps it readable over any art.
    val width = 2.dp.toPx()
    val inset = stroke + width / 2
    val inner = shape.createOutline(Size(size.width - 2 * inset, size.height - 2 * inset), layoutDirection, this)
    translate(inset, inset) { drawOutline(inner, band.copy(alpha = band.alpha * alpha), style = Stroke(width)) }
}

/** Draws the ring around `shape` at `level` (read while drawing), over the content. */
internal fun Modifier.drawRing(look: TsrLook, colors: TsrColors, shape: Shape = look.shape, level: () -> Float): Modifier = drawWithContent {
    drawContent()
    val alpha = level()
    if (alpha > 0f) drawFocusRing(shape, look, colors, alpha)
}

/**
 * Paints `color` in `shape` behind the content, as `background(color, shape)` does, and animates
 * to a new colour over the look's focus time while drawing: the fill of a focused row or key
 * changes without recomposing it on every frame. A colour that changes before the element was
 * ever drawn is there at once.
 */
fun Modifier.focusFill(color: Color, shape: Shape = TsrShape): Modifier = this.then(FocusFillElement(color, shape))

private data class FocusFillElement(val color: Color, val shape: Shape) : ModifierNodeElement<FocusFillNode>() {
    override fun create() = FocusFillNode(color, shape)

    override fun update(node: FocusFillNode) = node.update(color, shape)
}

private class FocusFillNode(private var color: Color, private var shape: Shape) :
    Modifier.Node(), DrawModifierNode, CompositionLocalConsumerModifierNode {
    /** On its way to `color`, or resting on it. Made at the first change: most fills never change. */
    private var moving: Animatable<Color, AnimationVector4D>? = null
    private var drawn = false

    private var outline: Outline? = null
    private var outlineSize = Size.Unspecified
    private var outlineDirection: LayoutDirection? = null

    override val shouldAutoInvalidate: Boolean get() = false

    fun update(color: Color, shape: Shape) {
        if (shape != this.shape) {
            this.shape = shape
            outline = null
            invalidateDraw()
        }
        if (color == this.color) return
        val from = this.color
        this.color = color
        if (drawn && isAttached) {
            val moving = moving ?: Animatable(from, Color.VectorConverter(from.colorSpace)).also { moving = it }
            val ms = currentValueOf(LocalTsrLook).focusMs
            coroutineScope.launch { moving.animateTo(color, tween(ms)) }
        } else {
            moving = null
        }
        invalidateDraw()
    }

    override fun ContentDrawScope.draw() {
        drawn = true
        val fill = moving?.value ?: color
        if (fill.alpha > 0f) {
            val cached = outline
            val shown = if (cached != null && size == outlineSize && layoutDirection == outlineDirection) {
                cached
            } else {
                shape.createOutline(size, layoutDirection, this).also {
                    outline = it
                    outlineSize = size
                    outlineDirection = layoutDirection
                }
            }
            drawOutline(shown, fill)
        }
        drawContent()
    }

    /** A lazy list hands the node to another item, whose colour is there at once. */
    override fun onReset() {
        moving = null
        drawn = false
    }
}

/**
 * A focusable box that tells its content whether it has focus. With `fill` the focused box is
 * painted in the accent colour, pale in the app (draw the content in `Tsr.colors.accentFg` then),
 * instead of ringed: what a row or a cell between others does, where a ring would touch its
 * neighbours. `selected` paints the resting box in the selected colour.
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
    val boxShape = shape.orLook(Tsr.look)
    val target = when {
        focused && fill -> colors.accent
        selected -> colors.selected
        else -> background
    }
    Box(
        modifier
            .focusRing(onClick, onMenu, shape, ring = !fill, enabled = enabled, onFocus = {
                focused = it
                onFocus?.invoke(it)
            })
            .focusFill(target, boxShape),
        contentAlignment = contentAlignment,
    ) { content(focused) }
}

/**
 * Grows a card or tile while it has focus (to `scale`, animated over `Tsr.look.focusMs`) and
 * on a service page lights a soft halo around `shape` behind it. `scale` NaN (the default) takes the
 * look's growth. Goes in front of [focusRing], so the ring grows with the card. A list that clips
 * its items needs 12 dp of content padding around them, for the halo or for the ring.
 */
fun Modifier.focusLift(focused: Boolean, shape: Shape = TsrShape, scale: Float = Float.NaN): Modifier =
    this.then(FocusLiftElement(focused, shape, scale))

private data class FocusLiftElement(val focused: Boolean, val shape: Shape, val scale: Float) : ModifierNodeElement<FocusLiftNode>() {
    override fun create() = FocusLiftNode(focused, shape, scale)

    override fun update(node: FocusLiftNode) = node.update(focused, shape, scale)
}

/**
 * Places what comes after it above its siblings while focused, in a layer that grows with the
 * lift, and draws the halo behind it inside that layer.
 */
private class FocusLiftNode(private var focused: Boolean, private var shape: Shape, private var scale: Float) :
    Modifier.Node(), LayoutModifierNode, DrawModifierNode, CompositionLocalConsumerModifierNode {
    private val level = FocusLevel(focused)
    private var drawn = false

    /** The scale at full lift, as last read while attached. */
    private var full = 1f

    // The layer outlives the node's attachment: a lazy list keeps an item that scrolled away for
    // its next one, nodes detached and layers in place, and Compose runs this block again when the
    // level it read changes, which the reset of a card that was still growing or shrinking does.
    // The look can only be read while attached, so the last scale read is kept for that run.
    private val grow: GraphicsLayerScope.() -> Unit = {
        if (isAttached) full = if (scale.isNaN()) currentValueOf(LocalTsrLook).focusScale else scale
        val s = 1f + (full - 1f) * level.value
        scaleX = s
        scaleY = s
    }

    // The node is measured and drawn again after an update (the default): the element changes with
    // `focused`, which moves the card above or back among its siblings.
    fun update(focused: Boolean, shape: Shape, scale: Float) {
        this.shape = shape
        this.scale = scale
        if (focused == this.focused) return
        this.focused = focused
        // A card that has not been drawn yet is lifted (or not) from its first frame.
        if (drawn && isAttached) level.moveTo(focused, currentValueOf(LocalTsrLook).focusMs, coroutineScope) else level.snapTo(focused)
    }

    override fun MeasureScope.measure(measurable: Measurable, constraints: Constraints): MeasureResult {
        val placeable = measurable.measure(constraints)
        return layout(placeable.width, placeable.height) {
            placeable.placeWithLayer(0, 0, zIndex = if (focused) 1f else 0f, layerBlock = grow)
        }
    }

    override fun ContentDrawScope.draw() {
        drawn = true
        val lift = level.value
        if (lift > 0f) {
            val look = currentValueOf(LocalTsrLook)
            if (look.halo) {
                drawHalo(shape.orLook(look), look.haloColor ?: currentValueOf(LocalTsrColors).accent, lift)
            }
        }
        drawContent()
    }

    /** A lazy list hands the node to another item, which starts as its `focused` says. */
    override fun onReset() {
        drawn = false
        level.snapTo(focused)
    }
}

/**
 * A blur drawn as stacked translucent rounded rectangles, each a little larger than the last:
 * blur mask filters are ignored by hardware drawing before Android 9, which older Fire TVs run.
 */
private fun DrawScope.drawHalo(shape: Shape, color: Color, strength: Float) {
    val layers = 8
    val step = 1.5.dp.toPx()
    val radius = (shape.createOutline(size, layoutDirection, this) as? Outline.Rounded)?.roundRect?.topLeftCornerRadius?.x ?: 0f
    val alpha = 0.5f * strength / layers
    for (i in layers downTo 1) {
        val grow = step * i
        drawRoundRect(
            color.copy(alpha = alpha),
            topLeft = Offset(-grow, -grow),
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
fun Modifier.defaultFocus(enabled: Boolean = true): Modifier = if (enabled) this.then(DefaultFocusElement) else this

private object DefaultFocusElement : ModifierNodeElement<DefaultFocusNode>() {
    override fun create() = DefaultFocusNode()

    override fun update(node: DefaultFocusNode) {}

    override fun hashCode(): Int = System.identityHashCode(this)

    override fun equals(other: Any?): Boolean = other === this
}

private class DefaultFocusNode : Modifier.Node(), FocusRequesterModifierNode, CompositionLocalConsumerModifierNode, FocusSpot {
    private var layer: FocusLayer? = null

    override fun onAttach() {
        // Once the change that attached it is applied whole. A node that a lazy list hands to
        // another item is attached with the last item's modifiers first, and when the new item is
        // not the default one it is gone again by then: it must not take the mark on its way.
        sideEffect {
            if (!isAttached) return@sideEffect
            val layer = currentValueOf(LocalFocusLayer)
            this.layer = layer
            // The shell sends focus here when the tab bar hands it back to a screen that never had it.
            layer?.defaultFocus = this
            // Once that change is on screen.
            coroutineScope.launch {
                if (layer?.hasFocus != true && (layer as? ScreenEntry)?.railOpen != true) takeFocus()
            }
        }
    }

    override fun onDetach() {
        if (layer?.defaultFocus === this) layer?.defaultFocus = null
        layer = null
    }

    override fun takeFocus(): Boolean = isAttached && requestFocus()
}

/**
 * For a focusable that isn't made with [focusRing] (a tv-material component, a plain
 * `focusable()`): reports it to its screen when it gains focus, so focus comes back to it after a
 * dialog, a pushed screen or the player. Goes in front of the modifier that makes it focusable.
 */
fun Modifier.trackFocus(): Modifier = this.then(TrackFocusElement)

private object TrackFocusElement : ModifierNodeElement<TrackFocusNode>() {
    override fun create() = TrackFocusNode()

    override fun update(node: TrackFocusNode) {}

    override fun hashCode(): Int = System.identityHashCode(this)

    override fun equals(other: Any?): Boolean = other === this
}

private class TrackFocusNode :
    Modifier.Node(), FocusEventModifierNode, FocusRequesterModifierNode, CompositionLocalConsumerModifierNode, FocusSpot {
    private var layer: FocusLayer? = null

    override fun onFocusEvent(focusState: FocusState) {
        if (focusState.isFocused) layer = currentValueOf(LocalFocusLayer)?.also { it.lastFocused = this }
    }

    override fun takeFocus(): Boolean = isAttached && requestFocus()

    override fun onReset() {
        if (layer?.lastFocused === this) layer?.lastFocused = null
        layer = null
    }
}

/** Draws a line, 1 dp unless `width` says otherwise, along the bottom edge (list separators). */
fun Modifier.bottomEdge(color: Color, width: Dp = 1.dp): Modifier = drawWithContent {
    drawContent()
    drawRect(color, topLeft = Offset(0f, size.height - width.toPx()), size = Size(size.width, width.toPx()))
}
