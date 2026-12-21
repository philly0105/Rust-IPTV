package com.philly.tsrustiptv.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

/** Port of roku/tests/cache.test.brs, plus the index the commit writes. */
class CacheTest {
    private val root = Fixtures.tempDir("cache")
    private val cache = Cache(root)

    private fun ch(id: String, name: String) = Channel(id = id, name = name)

    @Test fun syncSwapsACatalogIn() {
        assertEquals(File(root, "a~2Fb"), cache.dir("a/b"))
        assertNull(cache.meta("s1"))
        assertFalse(cache.hasCatalog("s1"))
        assertNull(cache.groups("s1", Kind.LIVE))
        assertNull(cache.items("s1", Kind.LIVE, 0))

        val w = cache.beginSync("s1")
        assertTrue(w.ok)
        val groups = w.putGroups(Kind.LIVE, listOf(Group("g1", "News ⁴ᴷ", 2, Kind.LIVE), Group("g2", "Sports", 1, Kind.LIVE)))
        assertEquals(1, groups[1].index)
        assertEquals("names are cleaned", "News", groups[0].name)
        w.putItems(Kind.LIVE, 0, listOf(ch("1", "One"), ch("2", "Two")))
        w.putItems(Kind.LIVE, 1, listOf(ch("3", "Three"), ch("4", "##### SPORTS #####")))
        assertNull("staged catalog not visible", cache.groups("s1", Kind.LIVE))
        assertTrue(w.commit(Counts(live = 3)))
        val meta = cache.meta("s1")!!
        assertEquals(3, meta.counts.live)
        assertTrue(meta.syncedAt > 0)
        assertEquals(2, cache.groups("s1", Kind.LIVE)!!.size)
        assertEquals(0, cache.groups("s1", Kind.LIVE)!![0].index)
        assertEquals("Two", cache.items("s1", Kind.LIVE, 0)!![1].name)
        assertTrue(cache.hasItems("s1", Kind.LIVE, 1))
        assertFalse(File(root, "s1~new").exists())

        // The commit wrote the search index, heading rows left out.
        assertEquals("live\t1\t0\tOne\nlive\t2\t0\tTwo\nlive\t3\t1\tThree\n", cache.readText("s1", "search.txt"))
        val hits = cache.findByIds("s1", Kind.LIVE, listOf("3", "nope", "1"))
        assertEquals(listOf("3", "1"), hits.map { it.item.id })
        assertEquals(1, hits[0].groupIndex)
        assertEquals("Sports", hits[0].group)
        assertEquals("s1|live|3", hits[0].ref)

        // Info caches and side files survive a re-sync; old group files don't.
        assertTrue(cache.writeMovieInfo("s1", "m/1", MovieInfo(plot = "P")))
        assertEquals("P", cache.readMovieInfo("s1", "m/1")!!.plot)
        assertNull(cache.readSeriesInfo("s1", "9"))
        assertTrue(cache.writeText("s1", "xt-meta.json", "{}"))

        val w2 = cache.beginSync("s1")
        w2.putGroups(Kind.LIVE, listOf(Group("g9", "Only", 1, Kind.LIVE)))
        w2.putItems(Kind.LIVE, 0, listOf(ch("9", "Nine")))
        assertTrue(w2.commit(Counts(live = 1)) { it.copy(lazy = true) })
        assertEquals(true, cache.meta("s1")!!.lazy)
        assertEquals(1, cache.groups("s1", Kind.LIVE)!!.size)
        assertNull("old group file removed", cache.items("s1", Kind.LIVE, 1))
        assertEquals("Nine", cache.items("s1", Kind.LIVE, 0)!![0].name)
        assertEquals("P", cache.readMovieInfo("s1", "m/1")!!.plot)
        assertEquals("{}", cache.readText("s1", "xt-meta.json"))
        assertEquals("live\t9\t0\tNine\n", cache.readText("s1", "search.txt"))

        // A kind kept from the last sync keeps its groups, indexes, items and index lines.
        val w5 = cache.beginSync("s1")
        assertEquals(1, w5.keepKind(Kind.LIVE))
        assertEquals(0, w5.keepKind(Kind.MOVIE))
        assertTrue(w5.commit(Counts(live = 1)))
        assertEquals("Only", cache.groups("s1", Kind.LIVE)!![0].name)
        assertEquals("Nine", cache.items("s1", Kind.LIVE, 0)!![0].name)
        assertEquals("live\t9\t0\tNine\n", cache.readText("s1", "search.txt"))

        // A failed write keeps the old catalog.
        val w3 = cache.beginSync("s1")
        w3.ok = false
        assertFalse(w3.commit(Counts()))
        assertEquals(1, cache.groups("s1", Kind.LIVE)!!.size)

        // Items of another kind than the file's fail the sync instead of writing a broken file.
        val w6 = cache.beginSync("s1")
        w6.putItems(Kind.LIVE, 0, listOf(Movie(id = "m")))
        assertFalse(w6.ok)
        w6.abort()

        val w4 = cache.beginSync("s2")
        w4.abort()
        assertFalse(File(root, "s2~new").exists())
        assertFalse(cache.hasCatalog("s2"))
    }

    @Test fun recentKeepsTheNewestMoviesAndSeries() {
        val w = cache.beginSync("s1")
        w.putGroups(Kind.MOVIE, listOf(Group("a", "A", 50, Kind.MOVIE), Group("b", "B", 1, Kind.MOVIE)))
        w.putItems(Kind.MOVIE, 0, (1..50).map { Movie(id = "m$it", name = "Movie $it", added = 1000L + it) } + Movie(id = "old", name = "No date"))
        w.putItems(Kind.MOVIE, 1, listOf(Movie(id = "new", name = "Newest", added = 9999)))
        w.putGroups(Kind.SERIES, listOf(Group("s", "S", 1, Kind.SERIES)))
        w.putItems(Kind.SERIES, 0, listOf(Series(id = "x", name = "Show", added = 5)))
        assertTrue(w.commit(Counts(movie = 52, series = 1)))
        val recent = cache.recent("s1")
        assertEquals(RECENT_MAX, recent.movie.size)
        assertEquals("new", recent.movie[0].item.id)
        assertEquals(1, recent.movie[0].groupIndex)
        assertEquals("m50", recent.movie[1].item.id)
        assertEquals("m12", recent.movie.last().item.id)
        assertEquals("x", recent.series[0].item.id)
        assertEquals(Recent(), cache.recent("none"))
    }

    @Test fun aKindWithNoGroupsIsCommittedEmpty() {
        val w = cache.beginSync("s1")
        w.putGroups(Kind.LIVE, listOf(Group("g", "G", 1, Kind.LIVE)))
        w.putItems(Kind.LIVE, 0, listOf(ch("1", "One")))
        assertEquals("nothing committed to keep", 0, w.keepKind(Kind.MOVIE))
        assertTrue(w.commit(Counts(live = 1, movie = -1)))
        assertEquals(1, cache.groups("s1", Kind.LIVE)!!.size)
        assertEquals("not missing: a reader would sync again", emptyList<Group>(), cache.groups("s1", Kind.MOVIE))
        assertEquals(emptyList<Group>(), cache.groups("s1", Kind.SERIES))
    }

    @Test fun anIncompleteCommitLeavesAMissingKindMissing() {
        // Stalker's phase 1: channels committed while movies and series are still being fetched.
        val w = cache.beginSync("s1")
        w.putGroups(Kind.LIVE, listOf(Group("g", "G", 1, Kind.LIVE)))
        w.putItems(Kind.LIVE, 0, listOf(ch("1", "One")))
        assertEquals(0, w.keepKind(Kind.MOVIE))
        assertTrue(w.commit(Counts(live = 1), complete = false))
        assertEquals(1, cache.groups("s1", Kind.LIVE)!!.size)
        assertNull("still loading: a reader waits for the sync", cache.groups("s1", Kind.MOVIE))
        assertNull(cache.groups("s1", Kind.SERIES))

        // Phase 2 ends with no movies or series: now they read as empty.
        val w2 = cache.beginSync("s1")
        assertEquals(1, w2.keepKind(Kind.LIVE))
        assertTrue(w2.commit(Counts(live = 1, movie = -1)))
        assertEquals(emptyList<Group>(), cache.groups("s1", Kind.MOVIE))
        assertEquals(emptyList<Group>(), cache.groups("s1", Kind.SERIES))
    }

    @Test fun dropKindTakesBackAFailedSection() {
        // The last catalog: one movie group, one series group.
        val w0 = cache.beginSync("s1")
        w0.putGroups(Kind.MOVIE, listOf(Group("a", "Old", 1, Kind.MOVIE)))
        w0.putItems(Kind.MOVIE, 0, listOf(Movie(id = "old", name = "Old one", added = 5)))
        assertTrue(w0.commit(Counts(movie = 1)))

        // This sync: live and series done, the movie section fails after two categories.
        val w = cache.beginSync("s1")
        w.putGroups(Kind.LIVE, listOf(Group("g", "G", 1, Kind.LIVE)))
        w.putItems(Kind.LIVE, 0, listOf(ch("1", "One")))
        w.putItems(Kind.MOVIE, 0, listOf(Movie(id = "p1", name = "Partial", added = 50)))
        w.putItems(Kind.MOVIE, 1, listOf(Movie(id = "p2", name = "Orphan", added = 60)))
        w.putItems(Kind.SERIES, 0, listOf(Series(id = "s", name = "Show", added = 7)))
        w.putGroups(Kind.SERIES, listOf(Group("s", "S", 1, Kind.SERIES)))
        w.dropKind(Kind.MOVIE)
        assertEquals(1, w.keepKind(Kind.MOVIE))
        w.putItems(Kind.LIVE, 1, listOf(ch("2", "Two")))
        assertTrue(w.ok)
        assertTrue(w.commit(Counts(live = 2, movie = 1, series = 1)))

        assertFalse("orphan group file gone", File(cache.dir("s1"), "movie-g-1.json").exists())
        assertEquals("Old one", cache.items("s1", Kind.MOVIE, 0)!![0].name)
        // The lines of a kind carried over come after the lines of what was put.
        assertEquals(
            "live\t1\t0\tOne\nseries\ts\t0\tShow\nlive\t2\t1\tTwo\nmovie\told\t0\tOld one\n",
            cache.readText("s1", "search.txt"),
        )
        val recent = cache.recent("s1")
        assertEquals(listOf("old"), recent.movie.map { it.item.id })
        assertEquals(listOf("s"), recent.series.map { it.item.id })

        // First sync, nothing to keep: no movie rows at all.
        val w2 = cache.beginSync("s2")
        w2.putItems(Kind.MOVIE, 0, listOf(Movie(id = "p1", name = "Partial", added = 50)))
        w2.dropKind(Kind.MOVIE)
        assertEquals(0, w2.keepKind(Kind.MOVIE))
        assertTrue(w2.commit(Counts(movie = -1)))
        assertEquals("", cache.readText("s2", "search.txt"))
        assertEquals(Recent(), cache.recent("s2"))
        assertNull(cache.items("s2", Kind.MOVIE, 0))
        assertEquals(emptyList<Group>(), cache.groups("s2", Kind.MOVIE))
    }

    @Test fun aLargeGroupIsStreamedToItsFile() {
        val movies = (1..50_000).map { Movie(id = "m$it", name = "Movie $it", added = it.toLong(), ext = "mkv") }
        val w = cache.beginSync("s1")
        w.putGroups(Kind.MOVIE, listOf(Group("a", "A", movies.size, Kind.MOVIE), Group("b", "B", -1, Kind.MOVIE, lazy = true)))
        w.putItems(Kind.MOVIE, 0, movies)
        assertTrue(w.ok)
        assertTrue(w.commit(Counts(movie = movies.size)) { it.copy(lazy = true) })
        val read = cache.items("s1", Kind.MOVIE, 0)!!
        assertEquals(movies.size, read.size)
        assertEquals(movies.last(), read.last())
        assertEquals("m50000", cache.findByIds("s1", Kind.MOVIE, listOf("m50000"))[0].item.id)

        // An on-demand group goes the same way.
        assertTrue(cache.writeLazyItems("s1", Kind.MOVIE, 1, movies))
        assertEquals(movies.size, cache.items("s1", Kind.MOVIE, 1)!!.size)

        // An item of another kind partway leaves no half-written file.
        val bad = movies.take(1000) + Channel(id = "c")
        assertFalse(cache.writeLazyItems("s1", Kind.MOVIE, 2, bad))
        assertFalse(File(cache.dir("s1"), "movie-g-2.json").exists())
        val w2 = cache.beginSync("s2")
        w2.putItems(Kind.MOVIE, 0, bad)
        assertFalse(w2.ok)
        assertFalse(w2.file("movie-g-0.json").exists())
        w2.abort()
    }

    @Test fun onDemandGroupsJoinTheCommittedCatalog() {
        val w = cache.beginSync("s1")
        w.putGroups(Kind.MOVIE, listOf(Group("a", "A", -1, Kind.MOVIE, lazy = true)))
        assertTrue(w.commit(Counts()) { it.copy(lazy = true) })
        assertNull(cache.items("s1", Kind.MOVIE, 0))
        assertTrue(cache.writeLazyItems("s1", Kind.MOVIE, 0, listOf(Movie(id = "m1", name = "One", added = 7))))
        assertEquals(1, cache.groups("s1", Kind.MOVIE)!![0].count)
        assertEquals("One", cache.items("s1", Kind.MOVIE, 0)!![0].name)
        assertEquals("m1", cache.findByIds("s1", Kind.MOVIE, listOf("m1"))[0].item.id)
        assertEquals("m1", cache.recent("s1").movie[0].item.id)
        assertTrue(cache.updateMeta("s1") { it.copy(liveIndexed = true) })
        assertEquals(true, cache.meta("s1")!!.liveIndexed)
        assertFalse(cache.updateMeta("nope") { it })
    }

    @Test fun housekeeping() {
        val epg = cache.epgDir("s1")
        assertEquals(File(root, "s1/epg"), epg)
        assertTrue(epg.isDirectory)
        cache.writeText("s1", "x.txt", "1")
        cache.clearSource("s1")
        assertEquals("", cache.readText("s1", "x.txt"))
        cache.writeText("s3", "x.txt", "1")
        cache.clearAll()
        assertEquals("", cache.readText("s3", "x.txt"))
        assertTrue(Cache.isCatalogFile("movie-g-12.json") && Cache.isCatalogFile("series-groups.json") && !Cache.isCatalogFile("series-12.json"))
        assertTrue(Cache.isCatalogFile("episode-g-3.json") && Cache.isCatalogFile("recent.json") && !Cache.isCatalogFile("xt-meta.json"))
        assertTrue(isSeparatorName("##### SPORTS #####") && isSeparatorName("=== UK") && !isSeparatorName("BBC One"))
        assertEquals(IndexLine("live", "7", 2, "BBC\tOne"), parseIndexLine("live\t7\t2\tBBC\tOne"))
    }

    /**
     * A cache the app wrote before Streaming (no `raw`, no `wholeEmpty`, no `matchedIndexed`)
     * loads as it is: the update needs no migration and no re-sync to start.
     */
    @Test fun aCacheWrittenBeforeStreamingStillLoads() {
        val dir = cache.dir("old").apply { mkdirs() }
        File(dir, "meta.json").writeText(
            """{"syncedAt":1765000000,"counts":{"live":-1,"movie":-1,"series":2},"lazy":true,"seriesIndexed":"english","wholeIndexed":["series","movie"]}""",
        )
        File(dir, "movie-groups.json").writeText(
            """[{"id":"219","name":"NETFLIX MOVIES","count":-1,"kind":"movie","is4k":true,"lazy":true},""" +
                """{"id":"137","name":"NETFLIX MOVIES","count":3,"kind":"movie","index":1,"lazy":true}]""",
        )
        val meta = cache.meta("old")!!
        assertEquals(listOf(Kind.SERIES, Kind.MOVIE), meta.wholeIndexed)
        assertEquals("english", meta.seriesIndexed)
        assertNull(meta.matchedIndexed)
        val groups = cache.groups("old", Kind.MOVIE)!!
        assertEquals(listOf("219", "137"), groups.map { it.id })
        assertEquals(true, groups[0].is4k)
        assertEquals(1, groups[1].index)
        assertTrue(groups.all { it.raw == null && it.wholeEmpty == null })

        // Unset, the new fields are not written either, so an unchanged group's line stays as it was.
        val text = Model.json.encodeToString(Group.serializer(), groups[1])
        assertEquals("""{"id":"137","name":"NETFLIX MOVIES","count":3,"kind":"movie","index":1,"lazy":true}""", text)
        assertFalse(Model.json.encodeToString(Meta.serializer(), meta).contains("matchedIndexed"))
    }

    @Test fun theProvidersCategoryNameIsKeptOnlyWhenCleaningChangedIt() {
        val tagged = "NETFLIX MOVIES ⁴ᴷ ³⁸⁴⁰ᴾ ᴰᵒˡᵇʸ ⱽᶦˢᶦᵒⁿ"
        val w = cache.beginSync("s1")
        val groups = w.putGroups(
            Kind.MOVIE,
            listOf(
                Group("219", tagged, -1, Kind.MOVIE, lazy = true),
                Group("137", "NETFLIX MOVIES", -1, Kind.MOVIE, lazy = true),
                // Already clean and carrying its provider name from before: that name stays.
                Group("9", "VIAPLAY MOVIES", -1, Kind.MOVIE, raw = "VIAPLAY MOVIES ᴴᴰ", lazy = true),
            ),
        )
        w.putGroups(Kind.LIVE, listOf(Group("1", "News ⁴ᴷ", 0, Kind.LIVE), Group("2", "Sports", 0, Kind.LIVE)))
        assertTrue(w.commit(Counts()) { it.copy(lazy = true) })
        assertEquals("NETFLIX MOVIES", groups[0].name)
        assertEquals(tagged, groups[0].raw)
        assertEquals(true, groups[0].is4k)
        assertNull(groups[1].raw)
        assertEquals("VIAPLAY MOVIES ᴴᴰ", groups[2].raw)
        assertEquals(tagged, cache.groups("s1", Kind.MOVIE)!![0].raw)
        assertNull(cache.groups("s1", Kind.MOVIE)!![1].raw)
        val live = cache.groups("s1", Kind.LIVE)!!
        assertEquals("one rule for every kind", "News ⁴ᴷ", live[0].raw)
        assertNull(live[0].is4k)
        assertNull(live[1].raw)

        // Opening the category rewrites the groups file with its count: the name stays.
        assertTrue(cache.writeLazyItems("s1", Kind.MOVIE, 0, listOf(Movie(id = "m1", name = "Harbor Lights"))))
        assertEquals(1, cache.groups("s1", Kind.MOVIE)!![0].count)
        assertEquals(tagged, cache.groups("s1", Kind.MOVIE)!![0].raw)

        // A sync that carries the kind over copies the file as it is.
        val w2 = cache.beginSync("s1")
        w2.putGroups(Kind.LIVE, emptyList())
        assertEquals(1, w2.keepKind(Kind.MOVIE))
        assertTrue(w2.commit(Counts()) { it.copy(lazy = true) })
        assertEquals(tagged, cache.groups("s1", Kind.MOVIE)!![0].raw)
        assertEquals("VIAPLAY MOVIES ᴴᴰ", cache.groups("s1", Kind.MOVIE)!![2].raw)
    }

    @Test fun categoriesTheWholeListHadNothingForAreMarked() {
        val w = cache.beginSync("s1")
        w.putGroups(Kind.MOVIE, (0..3).map { Group("$it", "Group $it", -1, Kind.MOVIE, lazy = true) })
        assertTrue(w.commit(Counts()) { it.copy(lazy = true) })
        assertTrue(cache.writeLazyItems("s1", Kind.MOVIE, 1, listOf(Movie(id = "m1", name = "Quiet Field"))))

        assertTrue(cache.markWholeEmpty("s1", Kind.MOVIE, listOf(0, 1, 3, 9, -1)))
        val groups = cache.groups("s1", Kind.MOVIE)!!
        assertEquals(true, groups[0].wholeEmpty)
        assertNull("a category that has its file is not empty", groups[1].wholeEmpty)
        assertNull("not named", groups[2].wholeEmpty)
        assertEquals(true, groups[3].wholeEmpty)
        assertEquals("the mark is no file: opening it still asks", null, cache.items("s1", Kind.MOVIE, 0))
        assertEquals(listOf(-1, 1, -1, -1), groups.map { it.count })

        assertTrue("marking again changes nothing", cache.markWholeEmpty("s1", Kind.MOVIE, listOf(0)))
        // A complete commit writes `[]` for every catalog kind: an index past its end is skipped.
        assertTrue(cache.markWholeEmpty("s1", Kind.SERIES, listOf(0)))
        assertEquals(emptyList<Group>(), cache.groups("s1", Kind.SERIES))
        assertFalse("no groups file", cache.markWholeEmpty("nope", Kind.MOVIE, listOf(0)))
        assertTrue(File(cache.dir("s1"), "live-groups.json").delete())
        assertFalse("no groups file", cache.markWholeEmpty("s1", Kind.LIVE, listOf(0)))
        assertFalse("nothing recreated", File(cache.dir("s1"), "live-groups.json").exists())

        // Opened later and found to hold titles after all: the mark goes.
        assertTrue(cache.writeLazyItems("s1", Kind.MOVIE, 3, listOf(Movie(id = "m3", name = "Late Arrival"))))
        assertNull(cache.groups("s1", Kind.MOVIE)!![3].wholeEmpty)
        assertEquals(true, cache.groups("s1", Kind.MOVIE)!![0].wholeEmpty)
        // An empty answer when opened by hand is a file, so it reads as fetched, not marked.
        assertTrue(cache.writeLazyItems("s1", Kind.MOVIE, 0, emptyList()))
        assertNull(cache.groups("s1", Kind.MOVIE)!![0].wholeEmpty)
        assertTrue(cache.hasItems("s1", Kind.MOVIE, 0))
    }

    @Test fun theStreamingPartOfASourceSurvivesASync() {
        val w = cache.beginSync("s1")
        w.putGroups(Kind.LIVE, listOf(Group("g1", "News", 0, Kind.LIVE)))
        assertTrue(w.commit(Counts()))
        val part = File(cache.dir("s1"), "svc-part").apply { mkdirs() }
        File(part, "netflix.jsonl").writeText("{}\n")
        val w2 = cache.beginSync("s1")
        w2.putGroups(Kind.LIVE, listOf(Group("g2", "Sports", 0, Kind.LIVE)))
        assertTrue(w2.commit(Counts()))
        assertEquals("Sports", cache.groups("s1", Kind.LIVE)!![0].name)
        assertEquals("{}\n", File(part, "netflix.jsonl").readText())
        cache.clearSource("s1")
        assertFalse(part.exists())
    }

    @Test fun clearingASourceWaitsForAStreamingFileOperation() {
        cache.writeText("s1", "x.txt", "1")
        val inside = CountDownLatch(1)
        val release = CountDownLatch(1)
        val holder = thread {
            cache.underReadLock {
                inside.countDown()
                release.await(10, TimeUnit.SECONDS)
            }
        }
        assertTrue(inside.await(5, TimeUnit.SECONDS))
        val cleared = CountDownLatch(1)
        val clearer = thread {
            cache.clearSource("s1")
            cleared.countDown()
        }
        assertFalse("clearSource waits while the block runs", cleared.await(300, TimeUnit.MILLISECONDS))
        // Nothing else reads here: with a writer queued, a new reader would wait behind it.
        assertTrue(File(cache.dir("s1"), "x.txt").isFile)
        release.countDown()
        assertTrue(cleared.await(5, TimeUnit.SECONDS))
        assertFalse(cache.dir("s1").exists())
        holder.join()
        clearer.join()
    }
}
