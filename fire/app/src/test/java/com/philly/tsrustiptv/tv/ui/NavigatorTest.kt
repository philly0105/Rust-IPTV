package com.philly.tsrustiptv.tv.ui

import com.philly.tsrustiptv.core.Channel
import com.philly.tsrustiptv.core.Kind
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The navigation rules: tab ids, the stack, what Back does. */
class NavigatorTest {
    @Test fun railItems() {
        assertEquals(listOf("home", "live", "guide", "movies", "series", "search", "settings"), Rail.items.map { it.id })
        assertEquals("Search and Settings are the icon tabs", listOf("search", "settings"), Rail.items.filter { it.iconOnly }.map { it.id })
        assertEquals("home", Rail.startId(""))
        assertEquals("home", Rail.startId("lastChannel"))
        assertEquals("guide", Rail.startId("guide"))
        assertEquals("series", Rail.idOf(Route.VodBrowse(Kind.SERIES)))
        assertEquals("movies", Rail.idOf(Route.VodBrowse(Kind.MOVIE)))
        assertEquals("live", Rail.idOf(Route.Live(playLast = true)))
        assertNull(Rail.idOf(Route.Welcome))
        assertNull(Rail.idOf(Route.PhoneAdd))
        assertNull("Library is pushed over Home", Rail.idOf(Route.Library))
        assertNull("Sources is pushed over Settings", Rail.idOf(Route.Sources))
        for (item in Rail.items) assertEquals(item.id, Rail.idOf(item.route))
    }

    @Test fun stackAndResults() {
        val nav = Navigator()
        nav.go("live")
        assertEquals("live", nav.rootRailId)
        assertTrue(nav.railAllowed)
        val root = nav.top!!
        nav.push(Route.SourceEditor("s1"))
        assertFalse("no rail over a pushed screen", nav.railAllowed)
        assertEquals(Route.SourceEditor("s1"), nav.top!!.route)
        nav.replace(Route.PhoneAdd)
        assertEquals(2, nav.stack.size)
        assertEquals(Route.PhoneAdd, nav.top!!.route)
        nav.close("saved")
        assertEquals(root, nav.top)
        assertEquals("screen", root.result!!.from)
        assertEquals("saved", root.result!!.value)
        nav.close()
        assertEquals("closing the root does nothing", 1, nav.stack.size)
        nav.go("nonsense")
        assertEquals("home", nav.rootRailId)
        nav.go(Route.Welcome)
        assertNull(nav.rootRailId)
        assertFalse(nav.railAllowed)

        nav.go("library")
        assertEquals(listOf(Route.Home, Route.Library), nav.stack.map { it.route })
        nav.go("sources")
        assertEquals(listOf(Route.Settings, Route.Sources), nav.stack.map { it.route })
    }

    @Test fun screensOpenedFromTheTabBarKeepItsFocus() {
        val nav = Navigator()
        nav.go("home")
        assertFalse(nav.top!!.railOpen)
        nav.tabsFocused = true
        nav.go("movies")
        assertTrue("a tab switched to while the bar has focus leaves focus there", nav.top!!.railOpen)
        nav.go("library")
        assertFalse("a pushed screen takes focus", nav.top!!.railOpen)
        nav.tabsFocused = false
        nav.go("live")
        assertFalse(nav.top!!.railOpen)
    }

    @Test fun back() {
        val nav = Navigator()
        var asked = 0
        nav.go("settings")
        nav.push(Route.PhoneAdd)
        nav.back { asked++ }
        assertEquals("a pushed screen pops", Route.Settings, nav.top!!.route)
        nav.back { asked++ }
        assertEquals("another top-level screen goes Home", "home", nav.rootRailId)
        assertEquals(0, asked)
        nav.back { asked++ }
        assertEquals("Home asks to exit", 1, asked)
        nav.go(Route.Welcome)
        nav.back { asked++ }
        assertEquals("Welcome asks to exit", 2, asked)
    }

    @Test fun playerAndDialogs() {
        val nav = Navigator()
        nav.go("live")
        val channel = Channel(id = "7", name = "Seven")
        val request = PlayRequest(mode = "live", sourceId = "s", item = channel, list = listOf(channel))
        assertEquals(Kind.LIVE, request.kind)
        assertEquals(Kind.MOVIE, PlayRequest(mode = "vod", sourceId = "s", item = channel).kind)
        nav.dialog { }
        nav.play(request)
        assertTrue("starting the player closes open dialogs", nav.dialogs.isEmpty())
        assertEquals(request, nav.playing)
        nav.closePlayer(PlayerResult(channel, 0))
        assertNull(nav.playing)
        assertEquals("player", nav.top!!.result!!.from)
        assertEquals(channel, (nav.top!!.result!!.value as PlayerResult).item)

        // "Find other versions": the player hands back a title and Search opens with it.
        nav.play(request)
        nav.closePlayer(PlayerResult(channel, 0, search = "Seven"))
        assertEquals(Route.Search("Seven"), nav.top!!.route)

        val a = nav.dialog { }
        val b = nav.dialog { }
        nav.dismiss(a)
        assertEquals(listOf(b), nav.dialogs.toList())
        nav.closeDialogs()
        assertTrue(nav.dialogs.isEmpty())
    }
}
