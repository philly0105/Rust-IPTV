package com.philly.tsrustiptv.tv.ui.widgets

import androidx.compose.foundation.shape.CircleShape
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.key.KeyEvent
import androidx.compose.ui.node.CompositionLocalConsumerModifierNode
import androidx.compose.ui.node.DrawModifierNode
import androidx.compose.ui.node.ModifierNodeElement
import com.philly.tsrustiptv.tv.ui.onKeys
import com.philly.tsrustiptv.tv.ui.onPreviewKeys
import com.philly.tsrustiptv.tv.ui.vod.focusWhen
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The focus and key modifiers compare equal when made with the same arguments. Compose skips a
 * composable whose parameters are all equal to the last ones, and updates a modifier's node only
 * when the modifier differs, so this is what lets a row, key or card that is handed one of these
 * in its `modifier` be skipped while its parent recomposes. (As `composed` modifiers they never
 * compared equal.)
 */
class FocusModifiersTest {
    private val click = {}
    private val menu = {}
    private val focus = { _: Boolean -> }
    private val keys = { _: KeyEvent -> false }

    @Test fun focusRing() {
        assertEquals(Modifier.focusRing(click, menu, onFocus = focus), Modifier.focusRing(click, menu, onFocus = focus))
        assertEquals(Modifier.focusRing(click, ring = false), Modifier.focusRing(click, ring = false))
        assertNotEquals(Modifier.focusRing(click), Modifier.focusRing({}))
        assertNotEquals(Modifier.focusRing(click), Modifier.focusRing(click, ring = false))
        assertNotEquals(Modifier.focusRing(click), Modifier.focusRing(click, shape = CircleShape))
        assertNotEquals(Modifier.focusRing(click), Modifier.focusRing(click, enabled = false))
        assertNotEquals(Modifier.focusRing(click), Modifier.focusRing(click, onFocus = focus))
    }

    @Test fun aRingIsRedrawnWhenTheColoursAroundItChange() {
        // The ring's node reads the colours and the look where it sits while it draws. They are not
        // snapshot state: when one changes, Compose redraws the nodes that read composition locals,
        // except a node that turned automatic invalidation off.
        val ring = Modifier.focusRing(click).foldIn(emptyList<Modifier.Node>()) { nodes, element ->
            if (element is ModifierNodeElement<*> && element.javaClass.name.startsWith("com.philly.")) nodes + element.create() else nodes
        }.single { it is DrawModifierNode && it is CompositionLocalConsumerModifierNode }
        assertTrue(ring.shouldAutoInvalidate)
    }

    @Test fun focusLift() {
        // The default scale is NaN ("the look's growth"): it must still compare equal to itself.
        assertEquals(Modifier.focusLift(false), Modifier.focusLift(false))
        assertEquals(Modifier.focusLift(true, scale = 1.04f), Modifier.focusLift(true, scale = 1.04f))
        assertNotEquals(Modifier.focusLift(false), Modifier.focusLift(true))
        assertNotEquals(Modifier.focusLift(true), Modifier.focusLift(true, scale = 1.04f))
    }

    @Test fun focusFill() {
        assertEquals(Modifier.focusFill(Color.Red), Modifier.focusFill(Color.Red))
        assertNotEquals(Modifier.focusFill(Color.Red), Modifier.focusFill(Color.Blue))
        assertNotEquals(Modifier.focusFill(Color.Red), Modifier.focusFill(Color.Red, CircleShape))
    }

    @Test fun defaultFocusAndTrackFocus() {
        assertEquals(Modifier.defaultFocus(), Modifier.defaultFocus())
        assertEquals(Modifier.trackFocus(), Modifier.trackFocus())
        assertNotEquals(Modifier.defaultFocus(), Modifier.trackFocus())
        // An element that is not the default one carries nothing for it.
        assertSame(Modifier, Modifier.defaultFocus(false))
    }

    @Test fun keys() {
        assertEquals(Modifier.onKeys(keys), Modifier.onKeys(keys))
        assertEquals(Modifier.onPreviewKeys(keys), Modifier.onPreviewKeys(keys))
        assertNotEquals(Modifier.onKeys(keys), Modifier.onPreviewKeys(keys))
        assertNotEquals(Modifier.onKeys(keys), Modifier.onKeys { false })
    }

    @Test fun keysByMethodReference() {
        // `Modifier.onKeys(state::gridKey)` makes a new reference on each composition: references to
        // the same method of the same object are equal, so the handler's node is left alone.
        val a = Handler()
        assertEquals(Modifier.onKeys(a::handle), Modifier.onKeys(a::handle))
        assertNotEquals(Modifier.onKeys(a::handle), Modifier.onKeys(Handler()::handle))
    }

    @Test fun focusWhen() {
        assertEquals(Modifier.focusWhen(false, click), Modifier.focusWhen(false, click))
        assertNotEquals(Modifier.focusWhen(false, click), Modifier.focusWhen(true, click))
    }

    @Test fun aWholeChain() {
        // What a key of the search keyboard is handed.
        fun key(first: Boolean) = Modifier.onKeys(keys).defaultFocus(first).focusRing(click, menu, ring = false, onFocus = focus).focusFill(Color.Red)
        assertEquals(key(true), key(true))
        assertEquals(key(false), key(false))
        assertNotEquals(key(true), key(false))
    }

    private class Handler {
        fun handle(event: KeyEvent): Boolean = false
    }
}
