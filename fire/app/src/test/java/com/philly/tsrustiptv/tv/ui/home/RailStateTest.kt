package com.philly.tsrustiptv.tv.ui.home

import androidx.compose.foundation.lazy.LazyListState
import com.philly.tsrustiptv.core.HomeCard
import java.lang.reflect.Proxy
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * A rail that is on screen when its cards change: Home opens on the rails of its last load, and
 * the load that follows puts the title just watched first in Continue watching.
 */
class RailStateTest {
    private fun cards(vararg ids: String) = ids.map { HomeCard(key = it, kind = "movie", sourceId = "s", id = it, listId = "resume") }

    /** A rail on `ids` that has been laid out, its row starting at card `first`. */
    private fun laidOut(vararg ids: String, first: Int = 0): RailState {
        val rail = RailState()
        rail.setCards(cards(*ids))
        if (first > 0) rail.list.requestScrollToItem(first)
        // What a measure leaves behind: the key the row follows its first card by.
        val position = position(rail.list)
        position.javaClass.getDeclaredField("lastKnownFirstItemKey").apply { isAccessible = true }.set(position, ids[first])
        return rail
    }

    private fun position(list: LazyListState): Any =
        LazyListState::class.java.getDeclaredField("scrollPosition").apply { isAccessible = true }.get(list)!!

    /** The card the row starts at in its next measure, by the step of Compose's own that decides it. */
    private fun firstShown(rail: RailState): String {
        val keys = rail.cards.map { it.key }
        val type = Class.forName("androidx.compose.foundation.lazy.LazyListItemProvider")
        val provider = Proxy.newProxyInstance(type.classLoader, arrayOf(type)) { _, method, args ->
            when (method.name) {
                "getItemCount" -> keys.size
                "getKey" -> keys[args[0] as Int]
                "getIndex" -> keys.indexOf(args[0])
                else -> null
            }
        }
        val step = LazyListState::class.java.methods.first { it.name.startsWith("updateScrollPositionIfTheFirstItemWasMoved") }
        return keys[step.invoke(rail.list, provider, rail.list.firstVisibleItemIndex) as Int]
    }

    @Test fun aRailNobodyMovedInShowsTheCardPutFirst() {
        val rail = laidOut("a", "b", "c")
        rail.setCards(cards("x", "a", "b", "c"))
        assertEquals("focus lands on it", "x", rail.focused?.key)
        assertEquals("and the row starts at it", "x", firstShown(rail))
    }

    @Test fun aRailWithFocusStaysOnItsCard() {
        val rail = laidOut("a", "b", "c")
        rail.hasFocus = true
        assertEquals(true, rail.setCards(cards("x", "a", "b", "c")))
        assertEquals("a", rail.focused?.key)
        assertEquals("a", firstShown(rail))
    }

    @Test fun aRailMovedAlongKeepsItsPlace() {
        val rail = laidOut("a", "b", "c")
        rail.focusIndex = 2
        rail.setCards(cards("x", "a", "b", "c"))
        assertEquals("c", rail.focused?.key)
        assertEquals("a", firstShown(rail))
    }

    @Test fun aScrolledRailKeepsItsPlace() {
        val rail = laidOut("a", "b", "c", "d", first = 2)
        rail.setCards(cards("x", "a", "b", "c", "d"))
        assertEquals("c", firstShown(rail))
    }
}
