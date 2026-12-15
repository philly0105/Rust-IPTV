package com.philly.tsrustiptv.core

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

/** Port of roku/tests/parental.test.brs. The steps build on each other, as there. */
class ParentalTest {
    private val storeDir = Fixtures.tempDir("store")
    private val store = Store(storeDir, async = false)
    private val par = Parental(store)

    @Test fun clockWentBack() {
        par.setPin("4821")
        // A pause that ends far in the future can only come from a clock that went back.
        store.setSetting("parentalTries", JsonObject(mapOf("f" to JsonPrimitive(9), "u" to JsonPrimitive(nowSec() + 86_400 * 365))))
        assertEquals(300L, par.retryAfter())
        assertFalse(par.checkPin("4821"))
        assertEquals("the count is kept", 9, par.failedAttempts())
        // The pause now ends 300 s from the new time, so it does run out.
        val end = (store.setting("parentalTries") as JsonObject)["u"].num()
        assertTrue(end - nowSec() in 295..300)
        store.setSetting("parentalTries", JsonObject(mapOf("f" to JsonPrimitive(9), "u" to JsonPrimitive(nowSec() - 1))))
        assertTrue(par.checkPin("4821"))
    }

    @Test fun adultNames() {
        for (yes in listOf("XXX", "xxx movies", "Adult", "ADULTS ONLY", "adults", "18+", "Movies 18+", "+18 Channels", "[XXX] Hot", "|XXX| VOD", "VOD | ADULT", "(18+)", "Porn", "EROTIC", "Playboy TV", "HUSTLER HD", "Private", "US: Adult", "Adult Swim Adult", "Young Adult Fiction", "XXX-Rated")) {
            assertTrue("adult: $yes", Parental.isAdultGroup(yes))
        }
        for (no in listOf("", "Adult Swim", "ADULT SWIM", "adult swim HD", "US | Adult Swim", "[Adult Swim]", "Adult-Swim", "Kids", "News", "Sussex", "Pornography", "Adulting", "XXXL Sports", "118+", "18", "Sky Sports+", "Privates")) {
            assertFalse("not adult: $no", Parental.isAdultGroup(no))
        }
        assertEquals(listOf("xxx", "hot", "18+", "éé"), Parental.tokens("[xxx] hot|18+ éé"))
    }

    @Test fun keys() {
        assertEquals("g:s1:live:News", Parental.groupKey("s1", "live", "News"))
        assertEquals("g:s1:series:Drama", Parental.groupKey("s1", "episode", "Drama"))
        val longName = "n".repeat(100)
        val longKey = Parental.groupKey("s1", "live", longName)
        assertTrue(longKey.length <= "g:s1:live:".length + 48 + 9)
        assertEquals(longKey, Parental.groupKey("s1", "live", longName))
        assertTrue(Parental.groupKey("s1", "live", longName + "x") != longKey)
        assertEquals(LockTarget.GroupKey("s1", "movie", "Kids: Films"), Parental.describeKey("g:s1:movie:Kids: Films"))
        assertEquals(LockTarget.ItemKey("s1", "live", "42"), Parental.describeKey("s1|live|42"))
        assertNull(Parental.describeKey("nope"))
        assertNull(Parental.describeKey("g:s1"))
    }

    @Test fun pins() {
        assertTrue(Parental.isValidPin("0423"))
        assertTrue(Parental.isValidPin("12345678"))
        assertFalse(Parental.isValidPin("123"))
        assertFalse(Parental.isValidPin("123456789"))
        assertFalse(Parental.isValidPin("12a4"))
        assertTrue(Parental.isWeakPin("0000"))
        assertTrue(Parental.isWeakPin("1234"))
        assertTrue(Parental.isWeakPin("87654"))
        assertFalse(Parental.isWeakPin("1243"))
        assertFalse(Parental.isWeakPin("1357"))

        val h = Parental.hash("4821", "salt")
        assertTrue(h.startsWith("sha256\$salt\$"))
        assertFalse(h.contains("4821"))
        assertEquals(h, Parental.hash("4821", "salt"))
        assertTrue(Parental.hash("4821", "pepper") != h)
        assertTrue(Parental.matches("4821", h))
        assertFalse(Parental.matches("4822", h))
        assertFalse(Parental.matches("4821", "sha256\$salt"))
    }

    @Test fun lockoutSteps() {
        assertEquals(0, Parental.lockoutSecs(4))
        assertEquals(30, Parental.lockoutSecs(5))
        assertEquals(60, Parental.lockoutSecs(6))
        assertEquals(240, Parental.lockoutSecs(8))
        assertEquals(300, Parental.lockoutSecs(9))
        assertEquals(300, Parental.lockoutSecs(40))
    }

    @Test fun decisions() {
        // ---- controls off ----
        assertFalse(par.isEnabled())
        assertEquals("hide", par.mode())
        assertTrue(par.autoLockAdult())
        assertFalse(par.checkPin("1111"))
        assertTrue(store.setLocked("s1|live|1", "Locked One", true))
        assertFalse(par.isLocked("s1|live|1", ""))
        assertFalse(par.isLocked("s1|live|2", "XXX"))
        assertFalse(par.isHidden("s1|live|1", ""))
        assertFalse(par.needsPin("s1|live|1", ""))
        store.setHidden("s1|live|3", "Hidden Three", true)
        assertTrue("user hidden while off", par.isHidden("s1|live|3", ""))
        store.setHidden("s1|live|3", "Hidden Three", false)
        val twoGroups = listOf(Group("1", "News"), Group("2", "XXX"))
        assertEquals(2, par.filterGroups(twoGroups, "s1", "live").size)

        // ---- hide mode ----
        par.setPin("4821")
        assertTrue(par.isEnabled())
        assertFalse(store.str("parentalPin").contains("4821"))
        assertFalse("the PIN on disk is hashed", java.io.File(storeDir, "settings.json").readText().contains("4821"))
        assertFalse(par.isUnlocked())
        assertTrue(par.isLocked("s1|live|1", ""))
        assertFalse(par.isLocked("s1|live|9", "News"))
        assertTrue(par.isLocked("s1|live|2", "XXX"))
        assertTrue(par.isGroupLocked("s1", "live", "Adult"))
        store.setLocked(Parental.groupKey("s1", "live", "Kids"), "Kids", true)
        assertTrue(par.isLocked("s1|live|5", "Kids"))
        assertFalse("group lock is per kind", par.isLocked("s1|movie|5", "Kids"))
        assertFalse("group lock is per source", par.isLocked("s2|live|5", "Kids"))
        val snap = par.snapshot()
        for ((r, g) in listOf("s1|live|1" to "", "s1|live|9" to "News", "s1|live|2" to "XXX", "s1|live|5" to "Kids", "s1|movie|5" to "Kids", "s2|live|5" to "Kids")) {
            assertEquals("snapshot agrees: $r $g", par.isLocked(r, g), snap.isLocked(r, g))
        }
        assertTrue(par.isHidden("s1|live|1", ""))
        assertTrue(par.isHidden("s1|live|2", "XXX"))
        assertFalse("hide mode never asks", par.needsPin("s1|live|1", ""))

        store.setSetting("autoLockAdult", false)
        assertFalse(par.isLocked("s1|live|2", "XXX"))
        assertTrue(par.isLocked("s1|live|1", ""))
        store.setSetting("autoLockAdult", true)

        assertTrue(par.verifyPin("4821") && !par.isUnlocked())
        assertTrue(par.checkPin("4821"))
        assertTrue(par.isUnlocked() && par.unlocked.value)
        assertFalse(par.isHidden("s1|live|1", ""))
        assertTrue("still locked while unlocked", par.isLocked("s1|live|1", ""))
        par.lock()
        assertFalse(par.isUnlocked())
        assertTrue(par.isHidden("s1|live|1", ""))

        // ---- ask mode ----
        store.setSetting("parentalMode", "ask")
        assertEquals("ask", par.mode())
        assertFalse(par.isHidden("s1|live|1", ""))
        assertTrue(par.needsPin("s1|live|1", ""))
        assertTrue(par.needsPin("s1|live|2", "XXX"))
        assertTrue(par.groupNeedsPin("s1", "live", "Kids"))
        assertFalse(par.groupNeedsPin("s1", "live", "News"))
        assertFalse(par.needsPin("s1|live|9", "News"))
        assertFalse(par.checkPin("0000"))
        assertTrue(par.needsPin("s1|live|1", ""))
        assertTrue(par.checkPin("4821"))
        assertFalse("asked once per session", par.needsPin("s1|live|1", ""))
        assertFalse(par.needsPin("s1|live|2", "XXX"))
        par.lock()
        assertTrue(par.needsPin("s1|live|1", ""))
        assertEquals(0, par.failedAttempts())
        store.setSetting("parentalMode", "hide")

        // ---- filters ----
        val groups = listOf(Group("1", "News"), Group("2", "XXX"), Group("3", "Kids"), Group("4", "Adult Swim"))
        assertEquals(listOf("News", "Adult Swim"), par.filterGroups(groups, "s1", "live").map { it.name })
        assertEquals(3, par.filterGroups(groups, "s1", "movie").size)
        val items = listOf(Channel(id = "1", name = "Locked One"), Channel(id = "9", name = "Open"), Channel(id = "10", name = "Ten"))
        assertEquals(listOf("9", "10"), par.filterItems(items, "s1", "live", "News").map { it.id })
        assertEquals(0, par.filterItems(items, "s1", "live", "Kids").size)
        assertEquals(0, par.filterItems(items, "s1", "live", "XXX").size)
        assertEquals(2, par.filterItems(items, "s1", "live", "").size)

        // User-hidden keys apply whatever the mode or session, and are case-sensitive.
        store.setHidden(Parental.groupKey("s1", "live", "News"), "News", true)
        store.setHidden("s1|live|9", "Open", true)
        par.checkPin("4821")
        assertEquals(listOf("XXX", "Kids", "Adult Swim"), par.filterGroups(groups, "s1", "live").map { it.name })
        assertEquals(0, par.filterItems(items, "s1", "live", "News").size)
        assertEquals(2, par.filterItems(items, "s1", "live", "Sports").size)
        assertEquals(1, par.filterGroups(listOf(Group("5", "NEWS")), "s1", "live").size)
        assertFalse(par.canRestore("s1", "live"))
        assertTrue(par.canRestore("s1", "movie"))
        par.lock()
        assertFalse(par.canRestore("s1", "movie"))
        store.setHidden(Parental.groupKey("s1", "live", "News"), "News", false)
        store.setHidden("s1|live|9", "Open", false)

        // Nothing to filter: the same list comes back.
        par.checkPin("4821")
        assertSame(items, par.filterItems(items, "s1", "live", "News"))
        par.lock()

        // ---- lockout ----
        assertFalse(par.checkPin("1111"))
        assertEquals(PinError.TriesLeft(4), par.pinError())
        repeat(3) { par.checkPin("1111") }
        assertEquals(PinError.TriesLeft(1), par.pinError())
        assertEquals(0L, par.retryAfter())
        par.checkPin("1111")
        assertTrue(par.retryAfter() in 26..30)
        assertTrue(par.pinError() is PinError.LockedOut)
        assertFalse("the right PIN is refused during the pause", par.checkPin("4821"))
        assertFalse(par.isUnlocked())
        assertEquals("a refused try is not counted", 5, par.failedAttempts())
        store.setSetting("parentalTries", JsonObject(mapOf("f" to JsonPrimitive(5), "u" to JsonPrimitive(nowSec() - 1))))
        assertEquals(0L, par.retryAfter())
        assertTrue(par.checkPin("4821"))
        assertEquals(0, par.failedAttempts())
        par.lock()

        // ---- clear ----
        par.checkPin("4821")
        par.clearPin()
        assertFalse(par.isEnabled())
        assertFalse(par.isUnlocked())
        assertTrue("locks are kept", store.isLocked("s1|live|1"))
        assertFalse(par.isLocked("s1|live|1", ""))
        assertEquals("", store.str("parentalPin"))
        assertFalse(par.checkPin("4821"))
        par.setPin("2580")
        assertTrue(par.checkPin("2580"))
        assertTrue(par.isLocked("s1|live|1", ""))
    }
}
