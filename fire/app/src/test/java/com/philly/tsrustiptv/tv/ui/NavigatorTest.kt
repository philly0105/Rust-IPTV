package com.philly.tsrustiptv.tv.ui

import com.philly.tsrustiptv.core.Channel
import com.philly.tsrustiptv.core.Kind
import com.philly.tsrustiptv.core.Movie
import com.philly.tsrustiptv.core.Series
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The navigation rules: tab ids, the stack, what Back does. */
class NavigatorTest {
    @Test fun railItems() {
        assertEquals(listOf("home", "live", "guide", "movies", "series", "streaming", "library", "search", "settings"), Rail.items.map { it.id })
        assertEquals("Search and Settings are the icon tabs", listOf("search", "settings"), Rail.items.filter { it.iconOnly }.map { it.id })
        assertEquals("home", Rail.startId(""))
        assertEquals("home", Rail.startId("lastChannel"))
        assertEquals("guide", Rail.startId("guide"))
        assertEquals("streaming", Rail.startId("streaming"))
        assertEquals("streaming", Rail.idOf(Route.Streaming))
        assertEquals("series", Rail.idOf(Route.VodBrowse(Kind.SERIES)))
        assertEquals("movies", Rail.idOf(Route.VodBrowse(Kind.MOVIE)))
        assertEquals("live", Rail.idOf(Route.Live(playLast = true)))
        assertNull(Rail.idOf(Route.Welcome))
        assertNull(Rail.idOf(Route.PhoneAdd))
        assertEquals("library", Rail.idOf(Route.Library))
        assertNull("Sources is pushed over Settings", Rail.idOf(Route.Sources))
        for (item in Rail.items) assertEquals(item.id, Rail.idOf(item.route))
    }

    @Test fun lookIds() {
        assertEquals("netflix", Route.Service("netflix").lookId())
        assertEquals("hulu", Route.ServiceGrid("hulu", "new").lookId())
        assertEquals("peacock", Route.MovieDetail("s", Movie("1"), lookId = "peacock").lookId())
        assertEquals("hbo-max", Route.SeriesDetail("s", Series("2"), lookId = "hbo-max").lookId())
        assertNull("a title page opened elsewhere keeps the app's theme", Route.MovieDetail("s", Movie("1")).lookId())
        assertNull(Route.SeriesDetail("s", Series("2")).lookId())
        assertNull(Route.Home.lookId())
        assertNull("the wall draws in the app's theme", Route.Streaming.lookId())
        assertNull(Route.VodBrowse(Kind.MOVIE).lookId())
        assertNull("a service screen is pushed, not a tab", Rail.idOf(Route.Service("netflix")))
        assertNull(Rail.idOf(Route.ServiceGrid("netflix", "top")))
        assertEquals("existing detail calls open without a look or a shown name", null, Route.MovieDetail("s", Movie("1"), "g", true).shownName)
    }

    @Test fun leavingAService() {
        val nav = Navigator()
        val opened = listOf(Route.Streaming, Route.Service("netflix"), Route.MovieDetail("s", Movie("1"), lookId = "netflix"))
        fun openTitle() {
            nav.go("streaming")
            nav.push(opened[1])
            nav.push(opened[2])
            assertEquals(opened, nav.stack.map { it.route })
        }
        openTitle()
        assertFalse("no tab bar over a service", nav.railAllowed)
        var asked = 0
        nav.back { asked++ }
        assertEquals("Back on a title page returns to the service", opened.take(2), nav.stack.map { it.route })
        nav.back { asked++ }
        assertEquals("Back on a service returns to the wall", listOf(Route.Streaming), nav.stack.map { it.route })
        assertTrue(nav.railAllowed)
        nav.back { asked++ }
        assertEquals("Back on the wall goes Home", listOf(Route.Home), nav.stack.map { it.route })
        assertEquals(0, asked)

        openTitle()
        nav.restartRoot()
        assertEquals("a relock restarts on the plain wall", listOf(Route.Streaming), nav.stack.map { it.route })

        openTitle()
        val movie = Movie("1", "Paper Lantern")
        nav.play(PlayRequest(mode = "vod", sourceId = "s", item = movie))
        nav.closePlayer(PlayerResult(movie, 0, search = "Paper Lantern"))
        assertEquals("Find other versions leaves the service", listOf(Route.Search("Paper Lantern")), nav.stack.map { it.route })

        openTitle()
        nav.go("guide")
        assertEquals("the Guide key leaves the service", listOf(Route.Guide), nav.stack.map { it.route })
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
        assertEquals("Library is a tab", listOf(Route.Library), nav.stack.map { it.route })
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
        assertTrue(nav.top!!.railOpen)
        nav.go("sources")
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
