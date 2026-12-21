package com.philly.tsrustiptv.tv.ui.widgets

import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.GraphicsLayerScope
import androidx.compose.ui.layout.AlignmentLine
import androidx.compose.ui.layout.Measurable
import androidx.compose.ui.layout.MeasureScope
import androidx.compose.ui.layout.Placeable
import androidx.compose.ui.node.LayoutModifierNode
import androidx.compose.ui.node.ModifierNodeElement
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.LayoutDirection
import java.lang.reflect.Proxy
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * A lazy list keeps a card that scrolled away for its next item: the card's modifier nodes are
 * detached, its layer and the layer's block stay. Compose runs a layer's block again when state the
 * block read changes, and the reset of a card that was still growing or shrinking changes it. So
 * the block of a `focusLift` layer runs while its node is detached, where reading a composition
 * local throws (Fast forward on a service rail leaves the focused card a page behind, shrinking).
 */
class FocusLiftLayerTest {
    @Test fun theLayerBlockRunsWhileItsNodeIsDetached() {
        // Never attached: as detached as a node kept for reuse.
        val node = (Modifier.focusLift(false) as ModifierNodeElement<*>).create() as LayoutModifierNode
        var block: (GraphicsLayerScope.() -> Unit)? = null
        val placeable = object : Placeable() {
            init {
                measuredSize = IntSize(10, 10)
            }

            override fun get(alignmentLine: AlignmentLine): Int = AlignmentLine.Unspecified

            override fun placeAt(position: IntOffset, zIndex: Float, layerBlock: (GraphicsLayerScope.() -> Unit)?) {
                block = layerBlock
            }
        }
        val measurable = object : Measurable {
            override val parentData: Any? = null

            override fun measure(constraints: Constraints): Placeable = placeable

            override fun minIntrinsicWidth(height: Int) = 0

            override fun maxIntrinsicWidth(height: Int) = 0

            override fun minIntrinsicHeight(width: Int) = 0

            override fun maxIntrinsicHeight(width: Int) = 0
        }
        val scope = object : MeasureScope {
            override val density = 1f
            override val fontScale = 1f
            override val layoutDirection = LayoutDirection.Ltr
        }
        with(node) { with(scope) { measure(measurable, Constraints()) } }.placeChildren()

        val set = HashMap<String, Any?>()
        val layer = Proxy.newProxyInstance(javaClass.classLoader, arrayOf(GraphicsLayerScope::class.java)) { _, method, args ->
            if (method.name.startsWith("set")) set[method.name] = args[0]
            null
        } as GraphicsLayerScope
        block!!.invoke(layer)
        // At rest: full size.
        assertEquals(1f, set["setScaleX"])
        assertEquals(1f, set["setScaleY"])
    }
}
