package com.philly.tsrustiptv.core

import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import kotlin.concurrent.thread

/** Port of roku/tests/store.test.brs with the Fire TV caps (no registry budget here). */
class StoreTest {
    private val dir = Fixtures.tempDir("store")
    private val store = Store(dir, async = false)

    private fun src(id: String, name: String = "S") = Source(id = id, type = "m3u", name = name)

    @Test fun sources() {
        assertEquals(0, store.sources().size)
        assertTrue(store.saveSource(src("s1", "One")))
        assertTrue(store.updateSource("s1") { it.copy(lastSync = 123, counts = Counts(live = 5)) })
        assertEquals(123L, store.source("s1")!!.lastSync)
        assertEquals("One", store.source("s1")!!.name)
        assertFalse(store.updateSource("nope") { it })
        assertTrue(store.saveSource(src("s1", "Renamed")))
        assertEquals("Renamed", store.source("s1")!!.name)
        assertEquals(1, store.sources().size)
        for (i in 2..20) store.saveSource(src("s$i"))
        assertEquals(20, store.sources().size)
        assertFalse("the 21st is refused", store.saveSource(src("s21")))
        assertTrue(File(dir, "sources.json").readText().contains("Renamed"))
        assertFalse(File(dir, "sources.json.tmp").exists())

        // A fresh store reads the same files.
        assertEquals(20, Store(dir, async = false).sources().size)
    }

    @Test fun settings() {
        assertEquals("home", store.str("startScreen"))
        store.setSetting("accent", "teal")
        assertEquals("teal", store.str("accent"))
        assertEquals(JsonPrimitive("teal"), store.settings()["accent"])
        assertEquals("12h", store.settings()["timeFormat"].text())
        assertNull(store.setting("nope"))
        assertTrue(store.bool("upNext"))
        store.setSetting("upNext", false)
        assertFalse(store.bool("upNext"))
        store.setSetting("volume", 7)
        assertEquals(7, Store(dir, async = false).int("volume"))
    }

    @Test fun favoritesHistoryAndCaps() {
        assertFalse(store.isFavorite("s1|live|1"))
        assertTrue(store.toggleFavorite("s1|live|1", "BBC One"))
        assertTrue(store.isFavorite("s1|live|1"))
        assertFalse(store.toggleFavorite("s1|live|1", "BBC One"))
        assertFalse(store.isFavorite("s1|live|1"))

        for (i in 1..55) store.addHistory("s1|live|$i", "Channel $i")
        val hist = store.history()
        assertEquals(50, hist.size)
        assertEquals("s1|live|55", hist[0].r)
        assertEquals("s1|live|6", hist[49].r)
        store.addHistory("s1|live|10", "Channel 10")
        assertEquals("s1|live|10", store.history()[0].r)
        assertEquals(50, store.history().size)
        store.listPut(Store.FAVORITES, Entry(r = "x|live|1", n = "A very long channel name that goes on and on and on"))
        assertEquals(40, store.listFind(Store.FAVORITES, "x|live|1")!!.n.length)
        assertTrue(store.listFind(Store.FAVORITES, "x|live|1")!!.t > 0)

        // Favorites and history keep the group hint.
        store.toggleFavorite("s1|live|5", "Five", g = 3)
        assertEquals(3, store.listFind(Store.FAVORITES, "s1|live|5")!!.g)
        store.addHistory("s1|live|5", "Five", g = 2)
        assertEquals(2, store.history()[0].g)
        assertEquals(50, Store(dir, async = false).history().size)
    }

    @Test fun positionsAndWatched() {
        store.setPosition("s1|movie|7", "Sintel", 300, 900, e = "x")
        val p = store.position("s1|movie|7")!!
        assertEquals(300, p.p)
        assertEquals(900, p.d)
        assertEquals("x", p.e)
        assertEquals(1, store.continueWatching().size)
        store.setWatched("s1|movie|7", true)
        assertTrue(store.isWatched("s1|movie|7"))
        assertEquals(0, store.continueWatching().size)
        store.setWatched("s1|movie|7", false)
        assertFalse(store.isWatched("s1|movie|7"))
        store.clearPosition("s1|movie|7")
        assertNull(store.position("s1|movie|7"))
        store.setWatchedMany(listOf("s1|episode|1", "s1|episode|2", "s1|series|9"), true)
        assertTrue(store.isWatched("s1|episode|2") && store.isWatched("s1|series|9"))
        store.setWatchedMany(listOf("s1|episode|1", "s1|series|9"), false)
        assertTrue(!store.isWatched("s1|episode|1") && store.isWatched("s1|episode|2"))

        store.setWatchedMany((1..5000).map { "s2|episode|$it" }, true)
        store.setWatched("s2|episode|5450", true)
        val again = Store(dir, async = false)
        assertTrue(again.isWatched("s2|episode|5450"))
        assertFalse("the oldest is dropped", again.isWatched("s1|episode|2"))
        assertEquals(5000, again.watched().size)
    }

    @Test fun myListLocksHidden() {
        assertTrue(store.toggleMyList("s1|series|4", "Show"))
        assertTrue(store.inMyList("s1|series|4"))
        assertTrue(store.setLocked("s1|live|9", "Adult", true))
        assertTrue(store.isLocked("s1|live|9"))
        store.setHidden("g:s1:live:Adult", "Adult", true)
        assertTrue(store.isHidden("g:s1:live:Adult"))
        assertEquals(setOf("g:s1:live:Adult"), store.keys(Store.HIDDEN))
        for (i in 1..499) store.setLocked("s3|live|$i", "L", true)
        assertFalse("a lock past the cap is refused", store.setLocked("s3|live|520", "L", true))
        assertTrue("the first lock never drops", store.isLocked("s1|live|9"))
        assertFalse(store.isLocked("s3|live|520"))
        assertTrue(store.setLocked("s1|live|9", "", false))
        assertFalse(store.isLocked("s1|live|9"))
    }

    @Test fun deleteSourceCleansItsRefs() {
        store.saveSource(src("s2"))
        store.toggleFavorite("s2|live|1", "Fav")
        store.toggleFavorite("s1|live|1", "Other")
        store.setWatched("s2|episode|450", true)
        assertTrue(store.deleteSource("s2"))
        assertNull(store.source("s2"))
        assertFalse(store.isFavorite("s2|live|1"))
        assertTrue(store.isFavorite("s1|live|1"))
        assertFalse(store.isWatched("s2|episode|450"))
        assertFalse(store.deleteSource("s2"))
    }

    @Test fun changesAreAnnounced() {
        val before = store.changes.value.stamp
        store.setSetting("timeFormat", "24h")
        assertEquals("settings", store.changes.value.section)
        assertTrue(store.changes.value.stamp > before)
        val bumped = store.sourcesChanged.value
        store.saveSource(src("s1"))
        store.updateSource("s1") { it.copy(lastSync = 5) }
        assertEquals(bumped + 2, store.sourcesChanged.value)

        // A quiet change is saved like any other and announced by neither flow.
        val change = store.changes.value
        assertTrue(store.updateSource("s1", quiet = true) { it.copy(lastSync = 9) })
        assertEquals(9, store.source("s1")!!.lastSync)
        assertEquals(bumped + 2, store.sourcesChanged.value)
        assertEquals(change, store.changes.value)
        assertTrue(store.persisted(Store.SOURCES))
        assertEquals(9, Store(dir, async = false).source("s1")!!.lastSync)
    }

    @Test fun readersShareOneViewUntilTheNextWrite() {
        store.toggleFavorite("s1|live|1", "One", 3)
        store.setHidden("s1|live|2", "Two", true)
        store.setWatched("s1|movie|3", true)
        val favorites = store.list(Store.FAVORITES)
        val hidden = store.keys(Store.HIDDEN)
        val watched = store.watched()
        val refs = store.watchedSet()
        assertSame("not copied per read", favorites, store.list(Store.FAVORITES))
        assertSame(hidden, store.keys(Store.HIDDEN))
        assertSame(watched, store.watched())
        assertSame(refs, store.watchedSet())
        // A write to another section leaves a view standing; a write to its own replaces it.
        store.toggleFavorite("s1|live|4", "Four")
        assertSame(hidden, store.keys(Store.HIDDEN))
        assertEquals("a view is the section as it was", listOf("s1|live|1"), favorites.map { it.r })
        assertEquals(listOf("s1|live|1", "s1|live|4"), store.list(Store.FAVORITES).map { it.r })
        assertEquals(listOf("s1|live|4", "s1|live|1"), store.newestFirst(Store.FAVORITES).map { it.r })
        assertEquals(setOf("s1|live|1", "s1|live|4"), store.keys(Store.FAVORITES))
        store.setHidden("s1|live|5", "Five", true)
        assertEquals(setOf("s1|live|2"), hidden)
        assertEquals(setOf("s1|live|2", "s1|live|5"), store.keys(Store.HIDDEN))
        store.setWatchedMany(listOf("s1|movie|6", "s1|movie|7"), true)
        assertEquals(listOf("s1|movie|3"), watched)
        assertEquals(setOf("s1|movie|3"), refs)
        assertEquals(listOf("s1|movie|3", "s1|movie|6", "s1|movie|7"), store.watched())
        assertEquals(setOf("s1|movie|3", "s1|movie|6", "s1|movie|7"), store.watchedSet())
        store.listClear(Store.WATCHED)
        assertTrue(store.watched().isEmpty() && store.watchedSet().isEmpty())
        store.deleteSource("s1")
        assertEquals(2, store.list(Store.FAVORITES).size)
        store.saveSource(src("s1"))
        store.deleteSource("s1")
        assertTrue(store.list(Store.FAVORITES).isEmpty() && store.keys(Store.HIDDEN).isEmpty())
        assertEquals(emptyList<Entry>(), store.list("nope"))
        assertEquals(emptySet<String>(), store.keys("nope"))
        // No reader can change what the next one gets.
        store.toggleFavorite("s1|live|8", "Eight")
        for (view in listOf<Collection<*>>(store.list(Store.FAVORITES), store.keys(Store.FAVORITES), store.watched(), store.watchedSet())) {
            @Suppress("UNCHECKED_CAST")
            val changed = try {
                (view as MutableCollection<Any?>).clear()
                true
            } catch (e: UnsupportedOperationException) {
                false
            }
            assertFalse(changed)
        }
        assertEquals(1, store.list(Store.FAVORITES).size)
    }

    @Test fun writesFromManyThreadsAllReachTheDisk() {
        val asyncDir = Fixtures.tempDir("store-burst")
        val s = Store(asyncDir)
        val threads = (0 until 4).map { t ->
            thread {
                for (i in 0 until 400) {
                    s.setPosition("s$t|movie|${i % 50}", "Film", i + 1, 100)
                    s.setWatched("s$t|episode|$i", i % 3 != 0)
                    if (i % 40 == 0) s.setSetting("vodSort", if (t % 2 == 0) "az" else "year")
                    if (i % 25 == 0) s.toggleMyList("s$t|series|${i % 4}", "Show")
                    s.keys(Store.POSITIONS)
                    s.watchedSet()
                }
            }
        }
        threads.forEach { it.join() }
        assertTrue(s.persisted(Store.POSITIONS, Store.WATCHED, Store.SETTINGS, Store.MYLIST))
        val again = Store(asyncDir, async = false)
        assertEquals(s.list(Store.POSITIONS), again.list(Store.POSITIONS))
        assertEquals(200, again.list(Store.POSITIONS).size)
        assertEquals(s.watched(), again.watched())
        assertEquals(s.list(Store.MYLIST), again.list(Store.MYLIST))
        assertEquals(s.str("vodSort"), again.str("vodSort"))
        // The writes that waited are gone with the flush: nothing is written twice later.
        val written = File(asyncDir, "positions.json").lastModified()
        s.flush()
        assertEquals(written, File(asyncDir, "positions.json").lastModified())
    }

    @Test fun aFileThatDoesNotReadBackIsKeptAside() {
        for (i in 1..40) store.toggleFavorite("s1|live|$i", "Channel $i")
        store.toggleMyList("s1|series|4", "Show")
        store.setWatched("s1|movie|3", true)
        val file = File(dir, "favorites.json")
        val torn = file.readText().dropLast(1)
        file.writeText(torn)
        File(dir, "watched.json").writeText("")
        val s = Store(dir, async = false)
        assertTrue(s.list(Store.FAVORITES).isEmpty() && s.watched().isEmpty())
        assertTrue("the other lists are read", s.inMyList("s1|series|4"))
        // The next change starts a new list and leaves the old file alone.
        s.toggleFavorite("s1|live|50", "New")
        assertEquals(torn, File(dir, "favorites.json.bad1").readText())
        assertTrue(File(dir, "watched.json.bad1").exists())
        assertEquals(listOf("s1|live|50"), Store(dir, async = false).list(Store.FAVORITES).map { it.r })
        // A second one does not replace the first.
        file.writeText("[{")
        val again = Store(dir, async = false)
        assertEquals(torn, File(dir, "favorites.json.bad1").readText())
        assertEquals("[{", File(dir, "favorites.json.bad2").readText())
        // Reset forgets those too.
        again.clearAll()
        assertEquals(emptyList<String>(), dir.list()!!.filter { "bad" in it })
        assertEquals(Store.sections.size, dir.list()!!.size)
    }

    @Test fun asyncWritesLandAfterFlushAndClearAllForgets() {
        val asyncDir = Fixtures.tempDir("store-async")
        val s = Store(asyncDir)
        for (i in 1..30) s.setPosition("s1|movie|$i", "M", i, 100)
        s.saveSource(src("s1"))
        s.flush()
        val again = Store(asyncDir, async = false)
        assertEquals(30, again.list(Store.POSITIONS).size)
        assertEquals(1, again.sources().size)
        again.clearAll()
        assertEquals(0, Store(asyncDir, async = false).sources().size)
        assertEquals(0, Store(asyncDir, async = false).list(Store.POSITIONS).size)
    }
}
