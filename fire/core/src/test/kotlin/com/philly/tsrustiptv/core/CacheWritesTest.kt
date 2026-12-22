package com.philly.tsrustiptv.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.util.Random
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.concurrent.thread

/**
 * The write side of the cache: groups a sync carries over without decoding them, and on-demand
 * groups written in a run. Each is held to what the slower way before it left on disk.
 */
class CacheWritesTest {
    private val random = Random(77)

    private fun movie(id: String, group: String, added: Long) = Movie(id = id, name = "Movie $id \"of\" $group", groupId = group, added = added, year = "2019", ext = "mkv")

    private fun show(id: String, group: String, added: Long) = Series(id = id, name = "Show $id", groupId = group, added = added)

    /** A catalog as an Xtream account leaves it: groups in sync order, most opened later one by one. */
    private fun library(cache: Cache, id: String) {
        val w = cache.beginSync(id)
        w.putGroups(Kind.LIVE, (0 until 3).map { Group("l$it", "Live $it", -1, Kind.LIVE, lazy = true) })
        w.putGroups(Kind.MOVIE, (0 until 6).map { Group("m$it", "Movies $it", -1, Kind.MOVIE, lazy = true) })
        w.putGroups(Kind.SERIES, (0 until 3).map { Group("s$it", "Series $it", -1, Kind.SERIES, lazy = true) })
        assertTrue(w.commit(Counts(-1, -1, -1)) { it.copy(lazy = true) })
        var added = 1_700_000_000L
        // Opened out of order, as a viewer would; movie group 4 and live group 2 stay unopened.
        for (g in listOf(3, 0, 5, 1, 2)) {
            val items = (0 until 30 + g).map { movie("${g}x$it", "m$g", added++) } + Movie(id = "h$g", name = "##### HEADING #####", groupId = "m$g")
            assertTrue(cache.writeLazyItems(id, Kind.MOVIE, g, items))
        }
        for (g in listOf(2, 0, 1)) assertTrue(cache.writeLazyItems(id, Kind.SERIES, g, (0 until 25).map { show("${g}y$it", "s$g", added++) }))
        for (g in listOf(1, 0)) assertTrue(cache.writeLazyItems(id, Kind.LIVE, g, (0 until 12).map { Channel(id = "${g}c$it", name = "Channel $g $it", groupId = "l$g") }))
    }

    /** The new order of a kind's groups: for each new index, the old one. */
    private class Move(val kind: String, val from: List<Int>)

    /** The re-sync as it was done before: every kept group decoded and put again. */
    private fun resyncByDecoding(cache: Cache, id: String, moves: List<Move>) {
        val w = cache.beginSync(id)
        for (m in moves) {
            val old = cache.groups(id, m.kind)!!
            val groups = m.from.map { old[it] }.toMutableList()
            for ((to, from) in m.from.withIndex()) {
                val items = cache.items(id, m.kind, from) ?: continue
                w.putItems(m.kind, to, items)
            }
            w.putGroups(m.kind, groups)
        }
        assertTrue(w.commit(Counts()) { it.copy(lazy = true) })
    }

    private fun resyncByCarrying(cache: Cache, id: String, moves: List<Move>) {
        val w = cache.beginSync(id)
        for (m in moves) {
            val old = cache.groups(id, m.kind)!!
            for ((to, from) in m.from.withIndex()) w.carry(m.kind, from, to)
            w.putGroups(m.kind, m.from.map { old[it] })
        }
        assertTrue(w.commit(Counts()) { it.copy(lazy = true) })
    }

    private fun searchLines(cache: Cache, id: String): List<String> = cache.readText(id, "search.txt").lines().filter { it.isNotEmpty() }

    /** A group's search.txt lines in their order, by "kind group". */
    private fun linesByGroup(cache: Cache, id: String): Map<String, List<String>> =
        searchLines(cache, id).groupBy { parseIndexLine(it)!!.let { l -> "${l.kind} ${l.groupIndex}" } }

    private fun sameCatalog(a: Cache, b: Cache, id: String) {
        for (kind in Kind.catalog) {
            val groups = a.groups(id, kind)!!
            assertEquals(groups, b.groups(id, kind))
            for (g in groups.indices) {
                assertEquals("$kind $g", a.items(id, kind, g), b.items(id, kind, g))
                assertEquals("$kind $g", a.file(id, "$kind-g-$g.json").takeIf { it.isFile }?.readText(), b.file(id, "$kind-g-$g.json").takeIf { it.isFile }?.readText())
            }
        }
        assertEquals(linesByGroup(a, id), linesByGroup(b, id))
        assertEquals(a.recent(id), b.recent(id))
    }

    @Test fun aCarriedGroupIsWhatDecodingAndPuttingItLeft() {
        val moves = listOf(
            // Reordered, with the unopened group in the middle.
            Move(Kind.MOVIE, listOf(5, 4, 0, 1, 2, 3)),
            // Two groups trade places.
            Move(Kind.SERIES, listOf(1, 0, 2)),
            Move(Kind.LIVE, listOf(2, 1, 0)),
        )
        val a = Cache(Fixtures.tempDir("carry-a"))
        val b = Cache(Fixtures.tempDir("carry-b"))
        library(a, "s")
        library(b, "s")
        val stamp = 1_600_000_000_000L
        assertTrue(b.file("s", "movie-g-5.json").setLastModified(stamp))
        val before = a.items("s", Kind.MOVIE, 5)
        // Left by a commit or a run that was cut off: the next commit clears them away.
        for (stray in listOf("movie-g-9.json.keep", "movie-g-0.json.keep", "series-g-3.json.tmp")) b.file("s", stray).writeText("[]")
        resyncByDecoding(a, "s", moves)
        resyncByCarrying(b, "s", moves)
        sameCatalog(a, b, "s")
        assertEquals(a.dir("s").list()!!.sorted(), b.dir("s").list()!!.sorted())
        assertFalse(java.io.File(b.root, "s~new").exists())
        assertEquals(before, b.items("s", Kind.MOVIE, 0))
        assertEquals("a carried file keeps its time", stamp, b.file("s", "movie-g-0.json").lastModified())
        assertFalse("an unopened group has no file after it either", b.hasItems("s", Kind.MOVIE, 1))
        assertEquals(RECENT_MAX, b.recent("s").movie.size)

        // Reads by id find the titles at their new indexes, heading rows through a hint.
        val hits = b.find("s", listOf(ItemWant(Kind.MOVIE, "5x3"), ItemWant(Kind.MOVIE, "0x7"), ItemWant(Kind.SERIES, "1y1"), ItemWant(Kind.MOVIE, "h3", 5), ItemWant(Kind.LIVE, "1c4")))
        assertEquals(listOf(0, 2, 0, 5, 1), hits.map { it.groupIndex })
        assertEquals(listOf("Movies 5", "Movies 0", "Series 1", "Movies 3", "Live 1"), hits.map { it.group })
    }

    /** Titles further down move up when a category that held one of the newest is gone. */
    @Test fun recentlyAddedIsWorkedOutAgainWhenACarriedListLosesATitle() {
        val moves = listOf(
            // Movie group 2 was written last and holds the newest movies: it is dropped.
            Move(Kind.MOVIE, listOf(0, 1, 3, 5)),
            Move(Kind.SERIES, listOf(2, 1)),
            Move(Kind.LIVE, listOf(0, 1, 2)),
        )
        val a = Cache(Fixtures.tempDir("carry-a"))
        val b = Cache(Fixtures.tempDir("carry-b"))
        library(a, "s")
        library(b, "s")
        assertTrue(a.recent("s").movie.any { it.groupIndex == 2 })
        resyncByDecoding(a, "s", moves)
        resyncByCarrying(b, "s", moves)
        sameCatalog(a, b, "s")
        assertEquals(RECENT_MAX, b.recent("s").movie.size)
        assertTrue(b.recent("s").movie.none { it.item.groupId == "m2" })
        assertTrue(searchLines(b, "s").none { it.contains("\t2x") })

        // A recent.json that is gone is worked out again as well.
        assertTrue(b.file("s", "recent.json").delete())
        val w = b.beginSync("s")
        for (kind in Kind.catalog) w.keepKind(kind)
        assertTrue(w.commit(Counts()) { it.copy(lazy = true) })
        assertEquals(a.recent("s"), b.recent("s"))
    }

    @Test fun aKeptKindIsNotDecoded() {
        val cache = Cache(Fixtures.tempDir("keep"))
        library(cache, "s")
        val lines = linesByGroup(cache, "s")
        val recent = cache.recent("s")
        // A file that no longer decodes is carried as it is, as any other.
        val broken = cache.file("s", "live-g-1.json")
        broken.writeText("[{\"id\":")
        val w = cache.beginSync("s")
        assertEquals(24, w.keepKind(Kind.LIVE))
        assertEquals(166, w.keepKind(Kind.MOVIE))
        assertEquals(75, w.keepKind(Kind.SERIES))
        assertTrue(w.commit(Counts()) { it.copy(lazy = true) })
        assertEquals(lines, linesByGroup(cache, "s"))
        assertEquals(recent, cache.recent("s"))
        assertEquals("[{\"id\":", broken.readText())
        assertEquals(31, cache.items("s", Kind.MOVIE, 0)!!.size)

        // Taking a kind back takes its carried groups back too.
        val w2 = cache.beginSync("s")
        w2.keepKind(Kind.MOVIE)
        w2.dropKind(Kind.MOVIE)
        w2.putGroups(Kind.MOVIE, listOf(Group("n", "New", 1, Kind.MOVIE)))
        w2.putItems(Kind.MOVIE, 0, listOf(movie("n1", "n", 5)))
        assertTrue(w2.commit(Counts()))
        assertEquals(listOf("movie\tn1\t0\tMovie n1 \"of\" n"), searchLines(cache, "s"))
        assertEquals(listOf("n1"), cache.recent("s").movie.map { it.item.id })
        assertNull(cache.items("s", Kind.MOVIE, 1))
    }

    /** A catalog whose search.txt is gone gets its lines again from the items of the groups carried. */
    @Test fun aMissingIndexIsWrittenAgainFromTheItems() {
        val cache = Cache(Fixtures.tempDir("noindex"))
        library(cache, "s")
        val lines = linesByGroup(cache, "s")
        assertTrue(cache.file("s", "search.txt").delete())
        val w = cache.beginSync("s")
        for (kind in Kind.catalog) w.keepKind(kind)
        assertTrue(w.commit(Counts()) { it.copy(lazy = true) })
        assertEquals(lines, linesByGroup(cache, "s"))
        assertEquals(3, cache.findByIds("s", Kind.MOVIE, listOf("3x4")).single().groupIndex)
    }

    /** A run of on-demand groups leaves what writing them one by one left. */
    @Test fun aRunOfOnDemandGroupsIsWhatWritingThemOneByOneLeft() {
        val a = Cache(Fixtures.tempDir("lazy-a"))
        val b = Cache(Fixtures.tempDir("lazy-b"))
        val groups = 2 * Cache.LAZY_FLUSH + 7
        for (cache in listOf(a, b)) {
            val w = cache.beginSync("s")
            w.putGroups(Kind.MOVIE, (0 until groups).map { Group("m$it", "Movies $it", -1, Kind.MOVIE, lazy = true) })
            w.putGroups(Kind.LIVE, listOf(Group("l0", "Live", -1, Kind.LIVE, lazy = true)))
            assertTrue(w.commit(Counts(-1, -1, 0)) { it.copy(lazy = true) })
            assertTrue(cache.markWholeEmpty("s", Kind.MOVIE, listOf(3)))
        }
        val content = (0 until groups).map { g -> (0 until random.nextInt(6)).map { movie("${g}x$it", "m$g", if (random.nextInt(5) == 0) 0 else 1_700_000_000L + random.nextInt(100_000)) } }
        for (g in 0 until groups) assertTrue(a.writeLazyItems("s", Kind.MOVIE, g, content[g]))

        val w = b.lazyWriter("s", Kind.MOVIE)
        for (g in 0 until groups) {
            assertTrue(w.put(g, content[g]))
            // Readable at once: its file and its place in the search index.
            assertEquals(content[g], b.items("s", Kind.MOVIE, g))
            content[g].firstOrNull()?.let { assertEquals(g, b.findByIds("s", Kind.MOVIE, listOf(it.id)).single().groupIndex) }
            // Its count follows with the batch it is in.
            val flushed = (g + 1) / Cache.LAZY_FLUSH * Cache.LAZY_FLUSH
            val counts = b.groups("s", Kind.MOVIE)!!.map { it.count }
            assertEquals(content.take(flushed).map { it.size }, counts.take(flushed))
            assertTrue(counts.drop(flushed).all { it == -1 })
        }
        assertEquals(true, b.groups("s", Kind.MOVIE)!![3].wholeEmpty == null)
        assertTrue(w.close())
        assertTrue("nothing left to record", w.close())
        for (name in listOf("movie-groups.json", "recent.json", "search.txt")) assertEquals(name, a.readText("s", name), b.readText("s", name))
        // And what a group at a time always left: every count, every line in order, the newest titles.
        assertEquals(content.map { it.size }, b.groups("s", Kind.MOVIE)!!.map { it.count })
        assertEquals(content.withIndex().flatMap { (g, items) -> items.map { indexLine(Kind.MOVIE, it, g) } }, b.readText("s", "search.txt").lines().filter { it.isNotEmpty() })
        val newest = ArrayList<RecentMovie>()
        for ((g, items) in content.withIndex()) for (item in items) Cache.keepRecent(newest, RecentMovie(g, item)) { it.item.added }
        assertEquals(newest, b.recent("s").movie)
        assertEquals(RECENT_MAX, newest.size)
        for (g in 0 until groups) assertEquals(a.file("s", "movie-g-$g.json").readText(), b.file("s", "movie-g-$g.json").readText())
        assertFalse(b.dir("s").list()!!.any { it.endsWith(".tmp") })

        // Channels have no place in Recently added, and a group of another kind's items is refused.
        val recent = b.readText("s", "recent.json")
        val live = b.lazyWriter("s", Kind.LIVE)
        assertTrue(live.put(0, listOf(Channel(id = "c1", name = "One"))))
        assertFalse(live.put(0, listOf(movie("x", "l0", 5))))
        assertTrue(live.close())
        assertEquals(1, b.groups("s", Kind.LIVE)!![0].count)
        assertEquals(recent, b.readText("s", "recent.json"))
    }

    /** A run cut off between two flushes left files without counts: adopting them records both. */
    @Test fun aGroupWithoutItsCountIsTakenIn() {
        val cache = Cache(Fixtures.tempDir("adopt"))
        val w = cache.beginSync("s")
        w.putGroups(Kind.MOVIE, (0 until 3).map { Group("m$it", "Movies $it", -1, Kind.MOVIE, lazy = true) })
        assertTrue(w.commit(Counts()) { it.copy(lazy = true) })
        val cut = cache.lazyWriter("s", Kind.MOVIE)
        assertTrue(cut.put(1, listOf(movie("a", "m1", 50), movie("b", "m1", 60))))
        // Never closed: the count and Recently added are missing.
        assertEquals(-1, cache.groups("s", Kind.MOVIE)!![1].count)
        assertEquals(Recent(), cache.recent("s"))
        val lines = cache.readText("s", "search.txt")

        val next = cache.lazyWriter("s", Kind.MOVIE)
        assertTrue(next.adopt(1))
        assertFalse("no file to take in", next.adopt(2))
        assertTrue(next.close())
        assertEquals(listOf(-1, 2, -1), cache.groups("s", Kind.MOVIE)!!.map { it.count })
        assertEquals(listOf("b", "a"), cache.recent("s").movie.map { it.item.id })
        assertEquals("its lines are not written twice", lines, cache.readText("s", "search.txt"))
        // Taken in twice, its titles are still listed once.
        val again = cache.lazyWriter("s", Kind.MOVIE)
        assertTrue(again.adopt(1) && again.close())
        assertEquals(listOf("b", "a"), cache.recent("s").movie.map { it.item.id })
    }

    /** Readers get through while a run writes: the write lock is not held for a category's encoding. */
    @Test fun readersAnswerBesideARun() {
        val cache = Cache(Fixtures.tempDir("beside"))
        val w = cache.beginSync("s")
        w.putGroups(Kind.MOVIE, (0 until 40).map { Group("m$it", "Movies $it", -1, Kind.MOVIE, lazy = true) })
        assertTrue(w.commit(Counts()) { it.copy(lazy = true) })
        val big = (0 until 4000).map { movie("x$it", "m", 1_700_000_000L + it) }
        val done = AtomicBoolean()
        val failures = ArrayList<String>()
        val reader = thread {
            while (!done.get()) {
                for (g in 0 until 40) {
                    val items = cache.items("s", Kind.MOVIE, g) ?: continue
                    if (items.size != big.size) synchronized(failures) { failures.add("group $g read ${items.size} items") }
                }
                if (cache.groups("s", Kind.MOVIE)?.size != 40) synchronized(failures) { failures.add("groups") }
            }
        }
        val run = cache.lazyWriter("s", Kind.MOVIE)
        for (g in 0 until 40) assertTrue(run.put(g, big))
        assertTrue(run.close())
        done.set(true)
        reader.join()
        assertEquals(emptyList<String>(), failures)
        assertTrue(cache.groups("s", Kind.MOVIE)!!.all { it.count == big.size })
        assertEquals(File(cache.dir("s"), "movie-g-39.json").length(), File(cache.dir("s"), "movie-g-0.json").length())
    }

    /** The small files are written whole or not at all: one that can't be written leaves the last one readable. */
    @Test fun aGroupListThatCannotBeWrittenStaysAsItWas() {
        val cache = Cache(Fixtures.tempDir("whole"))
        library(cache, "a")
        val groups = cache.groups("a", Kind.MOVIE)
        val meta = cache.meta("a")
        // The place it is written in first is taken, as good as a disk without room.
        for (name in listOf("movie-groups.json", "meta.json")) File(cache.file("a", "$name.tmp"), "x").mkdirs()
        assertFalse(cache.markWholeEmpty("a", Kind.MOVIE, listOf(4)))
        assertFalse(cache.writeLazyItems("a", Kind.MOVIE, 4, listOf(movie("n", "m4", 5))))
        assertFalse(cache.updateMeta("a") { it.copy(liveIndexed = true) })
        assertEquals(groups, Cache(cache.root).groups("a", Kind.MOVIE))
        assertEquals(meta, Cache(cache.root).meta("a"))
    }
}
