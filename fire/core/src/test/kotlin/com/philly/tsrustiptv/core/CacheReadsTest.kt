package com.philly.tsrustiptv.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.util.Random
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference
import kotlin.concurrent.thread

/**
 * The cache's read side: reads by id (ids.idx and single items cut out of group files) against
 * the same answers worked out from whole decoded groups, and the decoded files kept in memory
 * against every writer.
 */
class CacheReadsTest {
    private val root = Fixtures.tempDir("cache-reads")
    private val cache = Cache(root)

    /** What a catalog holds, by decoding every group: kind -> id -> the (group, item) pairs, in group order. */
    private fun truth(c: Cache, sourceId: String): Map<String, Map<String, List<Pair<Int, CatalogItem>>>> =
        Kind.catalog.associateWith { kind ->
            val byId = LinkedHashMap<String, ArrayList<Pair<Int, CatalogItem>>>()
            for (g in c.groups(sourceId, kind) ?: emptyList()) {
                for (item in c.items(sourceId, kind, g.index) ?: emptyList()) {
                    val at = byId.getOrPut(item.id) { ArrayList() }
                    // A group that lists an id twice counts once, as a map by id would have it.
                    if (at.none { it.first == g.index }) at.add(g.index to item)
                }
            }
            byId
        }

    /** The groups search.txt lists each id in: kind -> id -> group indexes, ascending. */
    private fun listed(c: Cache, sourceId: String): Map<String, Map<String, Set<Int>>> {
        val out = Kind.catalog.associateWith { HashMap<String, MutableSet<Int>>() }
        c.forEachIndexLine(sourceId) { line ->
            parseIndexLine(line)?.let { p -> out[p.kind]?.getOrPut(p.id) { sortedSetOf() }?.add(p.groupIndex) }
            true
        }
        return out
    }

    private val oddIds = listOf("a\"b", "x\\y", "ü-1", "id,with}brace", "{\"id\":\"7\"", "sp ace", "日本語", "q\\\"r", "tab-less|pipe", "é\u0001ctl")
    private val oddNames = listOf(
        "{\"id\":\"1\",\"name\":\"trap\"}", "##### HEADING #####", "", "Tab\there", "Quote \" and \\ slash", "Curly } then { then \"", "Plain name",
    )

    private fun item(kind: String, id: String, rnd: Random, groupId: String): CatalogItem {
        val name = if (rnd.nextInt(6) == 0) oddNames[rnd.nextInt(oddNames.size)] else "Title $id " + "x".repeat(rnd.nextInt(30))
        return when (kind) {
            Kind.LIVE -> Channel(
                id = id, name = name, num = rnd.nextInt(900), groupId = groupId, logo = if (rnd.nextBoolean()) "http://logo.invalid/$id.png" else "",
                headers = if (rnd.nextInt(4) == 0) StreamHeaders(userAgent = "UA {\"id\":\"$id\"}", referrer = "r}") else null,
                catchup = if (rnd.nextInt(5) == 0) Catchup("shift", "{utc}") else null,
            )
            Kind.MOVIE -> Movie(id = id, name = name, poster = if (rnd.nextInt(3) > 0) "http://img.invalid/" + "p".repeat(rnd.nextInt(60)) else "", groupId = groupId, year = "20${10 + rnd.nextInt(15)}", added = rnd.nextInt(1_000_000).toLong(), ext = "mkv")
            else -> Series(id = id, name = name, poster = "http://img.invalid/$id.jpg", groupId = groupId, rating = "7.${rnd.nextInt(9)}", added = rnd.nextInt(1_000_000).toLong())
        }
    }

    /** Commits a catalog of random groups, some ids odd, some listed in two groups; answers the items by kind and group. */
    private fun commit(c: Cache, sourceId: String, seed: Long, groupsPerKind: Int = 5, maxItems: Int = 300): Map<String, List<List<CatalogItem>>> {
        val rnd = Random(seed)
        val w = c.beginSync(sourceId)
        val all = LinkedHashMap<String, List<List<CatalogItem>>>()
        for (kind in Kind.catalog) {
            val groups = (0 until groupsPerKind).map { Group("g$it", "$kind group $it", 0, kind) }
            w.putGroups(kind, groups)
            val lists = ArrayList<List<CatalogItem>>()
            var next = 0
            for (g in groups.indices) {
                val items = ArrayList<CatalogItem>()
                repeat(rnd.nextInt(maxItems + 1)) {
                    val id = when (rnd.nextInt(12)) {
                        0 -> oddIds[rnd.nextInt(oddIds.size)] + "-" + next++
                        // An id an earlier group of the kind lists too.
                        1 -> lists.flatten().takeIf { it.isNotEmpty() }?.let { it[rnd.nextInt(it.size)].id } ?: "n${next++}"
                        else -> "${1000 + next++}"
                    }
                    if (items.none { it.id == id }) items.add(item(kind, id, rnd, groups[g].id))
                }
                w.putItems(kind, g, items)
                lists.add(items)
            }
            all[kind] = lists
        }
        assertTrue(w.commit(Counts()))
        return all
    }

    /**
     * Every read by id of the catalog against [truth] and [listed]. The reads of many ids at once
     * are checked for every id, the reads of one for a few hundred.
     */
    private fun checkAll(c: Cache, sourceId: String) {
        val fresh = Cache(c.root)
        val truth = truth(fresh, sourceId)
        val lines = listed(fresh, sourceId)
        val mixed = ArrayList<ItemWant>()
        for (kind in Kind.catalog) {
            val byId = truth.getValue(kind)
            val names = fresh.groups(sourceId, kind)!!
            // An id is found through search.txt in the first group that lists it and still holds it.
            val found = LinkedHashMap<String, Pair<Int, CatalogItem>>()
            for ((id, at) in byId) at.firstOrNull { it.first in (lines.getValue(kind)[id] ?: emptySet()) }?.let { found[id] = it }
            val ids = byId.keys.toList() + listOf("no-such-id", "")
            val hits = c.findByIds(sourceId, kind, ids)
            assertEquals("$kind: every id search.txt lists is found, in the order asked", ids.filter { it in found }, hits.map { it.item.id })
            for (h in hits) {
                val (group, item) = found.getValue(h.item.id)
                assertEquals("$kind ${h.item.id}: the first group that lists it", group, h.groupIndex)
                assertEquals(item, h.item)
                assertEquals(names[h.groupIndex].name, h.group)
                assertEquals(indexName(h.item.name), h.name)
                assertEquals(ref(sourceId, kind, h.item.id), h.ref)
                assertEquals(kind, h.kind)
            }
            assertEquals(lines.getValue(kind).filterKeys { it in byId }.mapValues { it.value.toList() }, c.locate(sourceId, kind, ids))
            for (g in names.indices) {
                val inGroup = byId.filter { (_, at) -> at.any { it.first == g } }.mapValues { (_, at) -> at.first { it.first == g }.second }
                assertEquals(inGroup, c.itemsById(sourceId, kind, g, inGroup.keys + byId.keys.take(60) + "no-such-id"))
            }
            val step = maxOf(1, byId.size / 200)
            for ((id, at) in byId.entries.filterIndexed { i, _ -> i % step == 0 }) {
                for ((g, item) in at) {
                    assertEquals("$kind $id in group $g", item, c.item(sourceId, kind, g, id))
                    // A hint is honoured where search.txt agrees, and is the last resort where it lists nothing that holds the id.
                    val hinted = c.find(sourceId, listOf(ItemWant(kind, id, g))).single()
                    if (g in (lines.getValue(kind)[id] ?: emptySet())) assertEquals(g to item, hinted.groupIndex to hinted.item)
                    if (id !in found) assertEquals(g to item, hinted.groupIndex to hinted.item)
                }
                val elsewhere = names.indices.firstOrNull { g -> at.none { it.first == g } }
                if (elsewhere != null) assertNull("$kind $id is not in group $elsewhere", c.item(sourceId, kind, elsewhere, id))
                // A stale hint falls back to where search.txt lists the id.
                found[id]?.let { assertEquals(it.first, c.find(sourceId, listOf(ItemWant(kind, id, 99))).single().groupIndex) }
            }
            found.keys.take(25).forEach { mixed.add(ItemWant(kind, it)) }
        }
        // Kinds mixed in one call, a want twice, an unknown kind.
        val wanted = mixed.shuffled(Random(5)) + mixed.take(3) + ItemWant("episode", "1") + ItemWant(Kind.MOVIE, "no-such-id")
        val hits = c.find(sourceId, wanted)
        assertEquals(wanted.filter { it.kind in Kind.catalog && it.id != "no-such-id" }.map { it.kind to it.id }, hits.map { it.kind to it.item.id })
    }

    @Test fun readsByIdAnswerAsWholeGroupsWould() {
        for (seed in 1L..6L) {
            commit(cache, "s$seed", seed)
            assertTrue("the commit writes the id index", cache.file("s$seed", "ids.idx").isFile)
            checkAll(cache, "s$seed")
        }
    }

    @Test fun aCacheWithoutAnIdIndexGetsOne() {
        commit(cache, "s1", 11)
        val index = cache.file("s1", "ids.idx")
        // A cache an earlier version wrote has none.
        assertTrue(index.delete())
        checkAll(cache, "s1")
        assertTrue(index.isFile)
        // One that is cut short or of another search.txt (a start after a crash) is built again.
        index.writeBytes(index.readBytes().copyOf(40))
        checkAll(Cache(root), "s1")
        val other = Cache(Fixtures.tempDir("cache-other"))
        commit(other, "s1", 12)
        other.file("s1", "ids.idx").copyTo(index, overwrite = true)
        checkAll(Cache(root), "s1")
        index.writeText("not an index")
        checkAll(Cache(root), "s1")
        assertEquals(emptyList<ItemHit>(), cache.findByIds("nope", Kind.MOVIE, listOf("1")))
        assertEquals(emptyMap<String, CatalogItem>(), cache.itemsById("nope", Kind.MOVIE, 0, listOf("1")))
    }

    @Test fun onDemandGroupsAreFoundThroughTheLinesAppended() {
        val w = cache.beginSync("s1")
        w.putGroups(Kind.MOVIE, (0 until 40).map { Group("g$it", "Group $it", -1, Kind.MOVIE, lazy = true) })
        w.putGroups(Kind.LIVE, listOf(Group("l", "Live", 1, Kind.LIVE)))
        w.putItems(Kind.LIVE, 0, listOf(Channel(id = "c1", name = "One")))
        assertTrue(w.commit(Counts()) { it.copy(lazy = true) })
        val index = cache.file("s1", "ids.idx")
        val built = index.readBytes()
        val rnd = Random(3)
        // A few groups: the index stays as the commit wrote it and the new lines are read as its tail.
        for (g in 0 until 3) assertTrue(cache.writeLazyItems("s1", Kind.MOVIE, g, (0 until 200).map { item(Kind.MOVIE, "m$g-$it", rnd, "g$g") }))
        assertEquals("m2-7", cache.findByIds("s1", Kind.MOVIE, listOf("m2-7")).single().item.id)
        assertTrue(built.contentEquals(index.readBytes()))
        checkAll(cache, "s1")
        // Many: past the tail's limit the index is built again, and covers them.
        for (g in 3 until 40) assertTrue(cache.writeLazyItems("s1", Kind.MOVIE, g, (0 until 400).map { item(Kind.MOVIE, "m$g-$it", rnd, "g$g") }))
        assertTrue(cache.file("s1", "search.txt").length() > IdIndex.TAIL_MAX)
        assertEquals(39, cache.findByIds("s1", Kind.MOVIE, listOf("m39-399")).single().groupIndex)
        assertFalse(built.contentEquals(index.readBytes()))
        checkAll(cache, "s1")
        // A group written again lists its titles twice in search.txt: still one answer each.
        assertTrue(cache.writeLazyItems("s1", Kind.MOVIE, 1, (0 until 50).map { item(Kind.MOVIE, "m1-$it", rnd, "g1") } + Movie(id = "new", name = "New")))
        assertEquals(listOf("new", "m1-3"), cache.findByIds("s1", Kind.MOVIE, listOf("new", "m1-150", "m1-3")).map { it.item.id })
        checkAll(cache, "s1")
    }

    @Test fun anItemIsFoundWhereverItStandsInALargeGroup() {
        // Short titles first and long ones after: a title's place among the lines says little about
        // its place in the file, so the read has to look further out.
        val items = (0 until 14_000).map { i ->
            Movie(id = "m$i", name = if (i % 97 == 0) "##### PART #####" else "Movie $i", poster = if (i < 7000) "" else "http://img.invalid/" + "p".repeat(150), added = i.toLong())
        }
        val w = cache.beginSync("big")
        w.putGroups(Kind.MOVIE, listOf(Group("a", "A", items.size, Kind.MOVIE), Group("b", "B", 3, Kind.MOVIE)))
        w.putItems(Kind.MOVIE, 0, items)
        w.putItems(Kind.MOVIE, 1, items.take(3))
        assertTrue(w.commit(Counts(movie = items.size)))
        assertTrue(cache.file("big", "movie-g-0.json").length() > (1L shl 20))
        val rnd = Random(9)
        val ids = (0 until 300).map { "m${rnd.nextInt(items.size)}" }.distinct().filter { it.substring(1).toInt() % 97 != 0 } + listOf("m13999", "m4")
        val hits = cache.findByIds("big", Kind.MOVIE, ids)
        assertEquals(ids, hits.map { it.item.id })
        for (h in hits) assertEquals(items[h.item.id.substring(1).toInt()], h.item)
        assertEquals(listOf(0, 1), cache.locate("big", Kind.MOVIE, listOf("m1")).getValue("m1"))
        assertEquals(items[13_999], cache.item("big", Kind.MOVIE, 0, "m13999"))
        // A heading row has no line in search.txt; its group still holds it.
        assertEquals(items[97], cache.item("big", Kind.MOVIE, 0, "m97"))
        assertEquals(emptyList<ItemHit>(), cache.findByIds("big", Kind.MOVIE, listOf("m97")))
    }

    /** Many ids a group no longer holds (titles the provider dropped), asked beside ones it holds: the answers are the same as for a few. */
    @Test fun manyIdsAGroupLacksLeaveTheOthersFound() {
        val items = (0 until 3000).map { Movie(id = "m$it", name = "Movie $it", poster = "http://img.invalid/" + "p".repeat(80), added = it.toLong()) }
        val w = cache.beginSync("s1")
        w.putGroups(Kind.MOVIE, listOf(Group("a", "A", items.size, Kind.MOVIE), Group("b", "B", 2, Kind.MOVIE)))
        w.putItems(Kind.MOVIE, 0, items)
        w.putItems(Kind.MOVIE, 1, listOf(Movie(id = "other", name = "Elsewhere"), Movie(id = "m7", name = "Movie 7 again")))
        assertTrue(w.commit(Counts(movie = items.size + 2)))
        // Gone and held ids mixed, the held ones before, between and after the gone ones.
        val ids = (0 until 90).map { if (it % 3 == 0) "m${it * 31}" else "gone-$it" } + "other" + "m2999"
        val held = ids.filter { it.startsWith("m") }
        assertEquals(held.associateWith { items[it.substring(1).toInt()] }, cache.itemsById("s1", Kind.MOVIE, 0, ids))
        val hits = cache.find("s1", ids.map { ItemWant(Kind.MOVIE, it, 0) })
        // A hint that no longer holds falls back to where search.txt lists the id.
        assertEquals(ids.filter { !it.startsWith("gone") }, hits.map { it.item.id })
        assertEquals(1, hits.single { it.item.id == "other" }.groupIndex)
        for (h in hits) if (h.item.id != "other") assertEquals(0 to items[h.item.id.substring(1).toInt()], h.groupIndex to h.item)
        assertEquals(emptyMap<String, CatalogItem>(), cache.itemsById("s1", Kind.MOVIE, 1, (0 until 40).map { "gone-$it" }))
        assertEquals("Movie 7 again", cache.itemsById("s1", Kind.MOVIE, 1, (0 until 40).map { "gone-$it" } + "m7").getValue("m7").name)
    }

    /** A search.txt long enough for a build in several parts: the index lists every line, and the lines appended after it. */
    @Test fun anIndexBuiltInPartsListsEveryLine() {
        val dir = Fixtures.tempDir("cache-index")
        val search = File(dir, "search.txt")
        val rnd = Random(17)
        val truth = HashMap<Pair<Int, String>, MutableSet<Int>>()
        fun line(kind: Int, id: String, group: Int): String {
            truth.getOrPut(kind to id) { sortedSetOf() }.add(group)
            return "${Kind.catalog[kind]}\t$id\t$group\tA title of some length ${"x".repeat(rnd.nextInt(20))}\n"
        }
        search.bufferedWriter().use { out ->
            for (i in 0 until 130_000) {
                // The same number is an id of every kind, and one id in nine stands in a second group.
                val id = if (i % 500 == 0) oddIds[i / 500 % oddIds.size] + i else "${i / 3}"
                out.write(line(i % 3, id, rnd.nextInt(400)))
                if (i % 9 == 0) out.write(line(i % 3, id, 400 + rnd.nextInt(100)))
            }
        }
        assertTrue("several parts", search.length() > (4L shl 20))
        val index = File(dir, "ids.idx")
        assertTrue(IdIndex.build(search, index))
        assertEquals("the spool files are gone", listOf("ids.idx", "search.txt"), dir.list()!!.sorted())
        search.appendText(line(1, "0", 777) + line(0, "appended", 5))
        val asks = truth.keys.map { IdAsk(it.first, it.second) } + IdAsk(0, "no-such-id") + IdAsk(2, "appended")
        IdIndex.open(search, index, checked = false)!!.use { reader -> asks.chunked(4000).forEach { reader.lookup(it) } }
        for (a in asks) {
            assertEquals("${Kind.catalog[a.kind]} ${a.id}", truth[a.kind to a.id]?.toList() ?: emptyList<Int>(), a.spots.map { it.group }.distinct().sorted())
        }
    }

    @Test fun aGroupFileInAnotherLayoutIsDecodedWhole() {
        val w = cache.beginSync("s1")
        w.putGroups(Kind.SERIES, listOf(Group("a", "A", 2, Kind.SERIES)))
        w.putItems(Kind.SERIES, 0, listOf(Series(id = "1", name = "One"), Series(id = "2", name = "Two")))
        assertTrue(w.commit(Counts(series = 2)))
        cache.file("s1", "series-g-0.json").writeText("[ {\"name\": \"One\", \"id\": \"1\"},\n  {\"id\": \"2\", \"name\": \"Two\"} ]")
        assertEquals(listOf("Two", "One"), cache.findByIds("s1", Kind.SERIES, listOf("2", "1")).map { it.item.name })
        assertEquals("One", cache.item("s1", Kind.SERIES, 0, "1")!!.name)
        cache.file("s1", "series-g-0.json").writeText("[]")
        assertEquals(emptyList<ItemHit>(), cache.findByIds("s1", Kind.SERIES, listOf("2")))
    }

    @Test fun aGroupInMemoryAnswersReadsById() {
        commit(cache, "s1", 21)
        for (kind in Kind.catalog) for (g in 0 until 5) cache.items("s1", kind, g, keep = true)
        checkAll(cache, "s1")
    }

    // ---- in memory -------------------------------------------------------------------------------

    private fun small(c: Cache = cache, sourceId: String = "s1") {
        val w = c.beginSync(sourceId)
        w.putGroups(Kind.MOVIE, listOf(Group("a", "A", 2, Kind.MOVIE), Group("b", "B", -1, Kind.MOVIE, lazy = true)))
        w.putItems(Kind.MOVIE, 0, listOf(Movie(id = "m1", name = "One", added = 5), Movie(id = "m2", name = "Two", added = 6)))
        assertTrue(w.commit(Counts(movie = 2)) { it.copy(lazy = true) })
    }

    @Test fun whatWasReadIsKeptAndEveryWriterIsSeen() {
        small()
        val g0 = cache.generation("s1")
        assertSame("decoded once", cache.groups("s1", Kind.MOVIE), cache.groups("s1", Kind.MOVIE))
        assertSame(cache.meta("s1"), cache.meta("s1"))
        assertSame(cache.recent("s1"), cache.recent("s1"))
        assertNotSame("a group is kept only when asked", cache.items("s1", Kind.MOVIE, 0), cache.items("s1", Kind.MOVIE, 0))
        val kept = cache.items("s1", Kind.MOVIE, 0, keep = true)
        assertSame(kept, cache.items("s1", Kind.MOVIE, 0))
        assertEquals("nothing was written", g0, cache.generation("s1"))

        // writeLazyItems: the group, the kind's group list, Recently added.
        assertTrue(cache.writeLazyItems("s1", Kind.MOVIE, 1, listOf(Movie(id = "m3", name = "Three", added = 9))))
        assertEquals(1, cache.groups("s1", Kind.MOVIE)!![1].count)
        assertEquals("m3", cache.recent("s1").movie[0].item.id)
        assertEquals("Three", cache.items("s1", Kind.MOVIE, 1, keep = true)!![0].name)
        assertTrue(cache.writeLazyItems("s1", Kind.MOVIE, 1, listOf(Movie(id = "m3", name = "Three again", added = 9))))
        assertEquals("Three again", cache.items("s1", Kind.MOVIE, 1)!![0].name)
        assertEquals("Three again", cache.findByIds("s1", Kind.MOVIE, listOf("m3")).single().item.name)
        val g1 = cache.generation("s1")
        assertTrue(g1 > g0)

        // markWholeEmpty, updateMeta and a group list written as a side file (Xtream's Uncategorized).
        val w = cache.beginSync("s2")
        w.putGroups(Kind.SERIES, listOf(Group("x", "X", -1, Kind.SERIES, lazy = true)))
        assertTrue(w.commit(Counts()) { it.copy(lazy = true) })
        assertNull(cache.groups("s2", Kind.SERIES)!![0].wholeEmpty)
        assertTrue(cache.markWholeEmpty("s2", Kind.SERIES, listOf(0)))
        assertEquals(true, cache.groups("s2", Kind.SERIES)!![0].wholeEmpty)
        assertNull(cache.meta("s2")!!.liveIndexed)
        val g2 = cache.generation("s2")
        assertTrue(cache.updateMeta("s2") { it.copy(liveIndexed = true) })
        assertEquals(true, cache.meta("s2")!!.liveIndexed)
        assertTrue(cache.generation("s2") > g2)
        assertTrue(cache.writeText("s2", "series-groups.json", "[{\"id\":\"y\",\"name\":\"Y\"}]"))
        assertEquals("Y", cache.groups("s2", Kind.SERIES)!![0].name)
        assertEquals("another source's writes leave this one alone", g1, cache.generation("s1"))

        // Info files are kept and replaced, and are no change of the catalog.
        assertNull(cache.readSeriesInfo("s1", "9"))
        assertTrue(cache.writeSeriesInfo("s1", "9", SeriesInfo(plot = "P")))
        assertSame(cache.readSeriesInfo("s1", "9"), cache.readSeriesInfo("s1", "9"))
        assertTrue(cache.writeSeriesInfo("s1", "9", SeriesInfo(plot = "Q")))
        assertEquals("Q", cache.readSeriesInfo("s1", "9")!!.plot)
        assertTrue(cache.writeMovieInfo("s1", "m1", MovieInfo(plot = "M")))
        assertEquals("M", cache.readMovieInfo("s1", "m1")!!.plot)
        assertTrue(cache.writeText("s1", "xt-meta.json", "{}"))
        assertEquals(g1, cache.generation("s1"))

        // A commit replaces everything of the source.
        cache.items("s1", Kind.MOVIE, 0, keep = true)
        val w2 = cache.beginSync("s1")
        w2.putGroups(Kind.MOVIE, listOf(Group("z", "Z", 1, Kind.MOVIE)))
        w2.putItems(Kind.MOVIE, 0, listOf(Movie(id = "m9", name = "Nine")))
        assertTrue(w2.commit(Counts(movie = 1)))
        assertEquals("Z", cache.groups("s1", Kind.MOVIE)!!.single().name)
        assertEquals("Nine", cache.items("s1", Kind.MOVIE, 0)!!.single().name)
        assertEquals(1, cache.meta("s1")!!.counts.movie)
        assertNull(cache.meta("s1")!!.lazy)
        assertTrue(cache.recent("s1").movie.isEmpty())
        assertEquals(emptyList<ItemHit>(), cache.findByIds("s1", Kind.MOVIE, listOf("m1")))
        assertEquals("Q", cache.readSeriesInfo("s1", "9")!!.plot)
        val g3 = cache.generation("s1")
        assertTrue(g3 > g1)

        // clearSource and clearAll.
        cache.items("s1", Kind.MOVIE, 0, keep = true)
        cache.clearSource("s1")
        assertNull(cache.meta("s1"))
        assertNull(cache.groups("s1", Kind.MOVIE))
        assertNull(cache.items("s1", Kind.MOVIE, 0))
        assertNull(cache.readSeriesInfo("s1", "9"))
        assertTrue(cache.generation("s1") > g3)
        assertEquals(0L, cache.recent("s1").movie.size.toLong())
        val g4 = cache.generation("s2")
        cache.clearAll()
        assertNull(cache.meta("s2"))
        assertNull(cache.groups("s2", Kind.SERIES))
        assertTrue(cache.generation("s2") > g4)
        assertEquals(0L, cache.memoryHeld)
    }

    @Test fun listsHandedOutCannotBeChanged() {
        small()
        cache.items("s1", Kind.MOVIE, 0, keep = true)
        for (list in listOf<List<*>>(cache.groups("s1", Kind.MOVIE)!!, cache.items("s1", Kind.MOVIE, 0)!!)) {
            @Suppress("UNCHECKED_CAST")
            val changed = try {
                (list as MutableList<Any?>).removeAt(0)
                true
            } catch (e: UnsupportedOperationException) {
                false
            }
            assertFalse(changed)
        }
        assertEquals(2, cache.groups("s1", Kind.MOVIE)!!.size)
        assertEquals(2, cache.items("s1", Kind.MOVIE, 0)!!.size)
    }

    @Test fun memoryIsBoundedByWhatTheFilesHold() {
        val bound = 64L * 1024
        val c = Cache(Fixtures.tempDir("cache-bound"), memoryBytes = bound)
        val w = c.beginSync("s1")
        w.putGroups(Kind.MOVIE, (0 until 30).map { Group("g$it", "G$it", 40, Kind.MOVIE) })
        for (g in 0 until 29) w.putItems(Kind.MOVIE, g, (0 until 40).map { Movie(id = "m$g-$it", name = "Movie $g $it", poster = "http://img.invalid/$it.jpg") })
        // One group over half the bound.
        w.putItems(Kind.MOVIE, 29, (0 until 400).map { Movie(id = "big-$it", name = "Movie $it", poster = "http://img.invalid/$it.jpg") })
        assertTrue(w.commit(Counts(movie = 1560)))
        assertTrue(c.file("s1", "movie-g-29.json").length() * 2 > bound / 2)
        for (g in 0 until 30) {
            c.items("s1", Kind.MOVIE, g, keep = true)
            assertTrue("held ${c.memoryHeld}", c.memoryHeld <= bound)
        }
        assertTrue(c.memoryHeld > bound / 2)
        assertSame("the last one read is there", c.items("s1", Kind.MOVIE, 28), c.items("s1", Kind.MOVIE, 28))
        assertNotSame("the first was pushed out", c.items("s1", Kind.MOVIE, 0), c.items("s1", Kind.MOVIE, 0))
        assertNotSame("a group over half the bound is never kept", c.items("s1", Kind.MOVIE, 29, keep = true), c.items("s1", Kind.MOVIE, 29, keep = true))
        assertEquals(2L shl 20, Cache.memoryFor(48L shl 20))
        assertEquals(6L shl 20, Cache.memoryFor(192L shl 20))
        assertEquals(8L shl 20, Cache.memoryFor(512L shl 20))
    }

    @Test fun aReadThatAWriteOvertookIsNotKept() {
        val m = CacheMemory(1000)
        val before = m.stamp()
        m.wrote("s1", "meta.json", catalog = true)
        m.put("s1/meta.json", "old", 10, before, 5, 7)
        assertNull(m.get("s1/meta.json", 5, 7))
        m.put("s1/meta.json", "new", 10, m.stamp(), 5, 7)
        m.put("s2/a", "a", 400, m.stamp(), 1, 1)
        assertEquals("new", m.get("s1/meta.json", 5, 7))
        // Least recently used first; one value over half the bound is refused.
        m.put("s2/b", "b", 400, m.stamp(), 1, 1)
        m.put("s2/c", "c", 400, m.stamp(), 1, 1)
        assertNull(m.get("s2/a", 1, 1))
        assertEquals("new", m.get("s1/meta.json", 5, 7))
        m.put("s2/huge", "h", 501, m.stamp(), 1, 1)
        assertNull(m.get("s2/huge", 1, 1))
        assertEquals(810L, m.bytes())
        // A file of another size or time than the one read is not what memory holds.
        assertNull(m.get("s2/c", 2, 1))
        assertNull(m.get("s2/c", 1, 1))
        assertEquals(410L, m.bytes())
        val g = m.generation("s2")
        m.wroteSource("s2")
        assertNull(m.get("s2/b", 1, 1))
        assertEquals(10L, m.bytes())
        assertEquals(g + 1, m.generation("s2"))
        m.wrote("s1", "info-movie-1.json", catalog = false)
        assertEquals(1L, m.generation("s1"))
        m.wroteAll()
        assertNull(m.get("s1/meta.json", 5, 7))
        assertEquals(2L, m.generation("s1"))
        assertNotEquals(g + 1, m.generation("s2"))
    }

    @Test fun aFileThatVanishedOrChangedBehindTheCacheIsReadAgain() {
        small()
        assertEquals(2, cache.groups("s1", Kind.MOVIE)!!.size)
        assertEquals(2, cache.items("s1", Kind.MOVIE, 0, keep = true)!!.size)
        assertTrue(cache.hasCatalog("s1"))
        // The files can go at any time: a missing one reads as not cached, whatever was read before.
        assertTrue(cache.file("s1", "movie-groups.json").delete())
        assertNull(cache.groups("s1", Kind.MOVIE))
        cache.file("s1", "movie-g-0.json").writeText("[{\"id\":\"other\",\"name\":\"Another film entirely\"}]")
        assertEquals("other", cache.items("s1", Kind.MOVIE, 0)!!.single().id)
        assertEquals("other", cache.item("s1", Kind.MOVIE, 0, "other")!!.id)
        assertNull(cache.item("s1", Kind.MOVIE, 0, "m1"))
        assertTrue(cache.file("s1", "meta.json").delete())
        assertFalse(cache.hasCatalog("s1"))
    }

    /** Readers beside the writers of the background index: every read is a catalog that was on disk whole. */
    @Test fun readersBesideWritersNeverSeeAStaleCatalog() {
        val w = cache.beginSync("s1")
        w.putGroups(Kind.MOVIE, (0 until 60).map { Group("g$it", "G$it", -1, Kind.MOVIE, lazy = true) })
        assertTrue(w.commit(Counts()) { it.copy(lazy = true) })
        val stop = AtomicBoolean()
        val failure = AtomicReference<Throwable?>()
        val readers = (0 until 4).map { n ->
            thread {
                try {
                    val rnd = Random(n.toLong())
                    while (!stop.get()) {
                        val g = rnd.nextInt(60)
                        val groups = cache.groups("s1", Kind.MOVIE) ?: continue
                        val items = cache.items("s1", Kind.MOVIE, g, keep = rnd.nextBoolean())
                        if (items != null) {
                            // A group is written whole, with its round in every name.
                            assertEquals(1, items.map { it.name }.distinct().size)
                            val hit = cache.find("s1", listOf(ItemWant(Kind.MOVIE, "m$g-3", if (rnd.nextBoolean()) g else null))).singleOrNull()
                            if (hit != null) assertEquals(g, hit.groupIndex)
                        }
                        assertEquals(60, groups.size)
                        cache.meta("s1")
                        cache.recent("s1")
                    }
                } catch (e: Throwable) {
                    failure.compareAndSet(null, e)
                }
            }
        }
        try {
            for (round in 0 until 4) {
                for (g in 0 until 60) {
                    assertTrue(cache.writeLazyItems("s1", Kind.MOVIE, g, (0 until 30).map { Movie(id = "m$g-$it", name = "round $round", added = (round * 100 + it).toLong()) }))
                    if (g % 7 == 0) cache.updateMeta("s1") { it.copy(wholeIndexed = listOf("r$round")) }
                }
            }
        } finally {
            stop.set(true)
            readers.forEach { it.join() }
        }
        failure.get()?.let { throw it }
        // With the writers done, memory and the files agree.
        val fresh = Cache(root)
        assertEquals(fresh.groups("s1", Kind.MOVIE), cache.groups("s1", Kind.MOVIE))
        assertEquals(fresh.meta("s1"), cache.meta("s1"))
        assertEquals(fresh.recent("s1"), cache.recent("s1"))
        for (g in 0 until 60) {
            assertEquals(fresh.items("s1", Kind.MOVIE, g), cache.items("s1", Kind.MOVIE, g))
            assertEquals("round 3", cache.item("s1", Kind.MOVIE, g, "m$g-29")!!.name)
        }
        assertFalse(File(cache.dir("s1"), "ids.tmp").exists())
    }

    /**
     * Readers by id beside whole syncs and Clear cache: a title moves one group on with every
     * sync and carries the sync and the group in its name, so a hit must be a title of one
     * catalog that was on disk whole, in the group the hit names.
     */
    @Test fun readsByIdBesideSyncsAnswerFromOneCatalog() {
        val groups = 6
        val per = 80
        fun sync(round: Int) {
            val w = cache.beginSync("s1")
            for (kind in listOf(Kind.LIVE, Kind.MOVIE)) {
                w.putGroups(kind, (0 until groups).map { Group("g$it", "G$it", per, kind) })
                for (g in 0 until groups) {
                    val first = (g + groups - round % groups) % groups
                    w.putItems(kind, g, (0 until per).map { if (kind == Kind.LIVE) Channel(id = "x$first-$it", name = "r$round g$g") else Movie(id = "x$first-$it", name = "r$round g$g") })
                }
            }
            assertTrue(w.commit(Counts()))
        }
        sync(0)
        val stop = AtomicBoolean()
        val failure = AtomicReference<Throwable?>()
        val readers = (0 until 4).map { n ->
            thread {
                try {
                    val rnd = Random(n.toLong())
                    while (!stop.get()) {
                        val kind = if (rnd.nextBoolean()) Kind.LIVE else Kind.MOVIE
                        val wanted = (0 until 10).map { ItemWant(kind, "x${rnd.nextInt(groups)}-${rnd.nextInt(per)}", if (rnd.nextInt(3) == 0) rnd.nextInt(groups) else null) }
                        for (hit in cache.find("s1", wanted)) {
                            val round = hit.item.name.substring(1).substringBefore(' ').toInt()
                            val first = hit.item.id.substring(1).substringBefore('-').toInt()
                            assertEquals("${hit.item.id} of ${hit.item.name}", "r$round g${(first + round) % groups}", hit.item.name)
                            assertEquals("${hit.item.id} of ${hit.item.name}", (first + round) % groups, hit.groupIndex)
                        }
                        if (rnd.nextInt(4) == 0) cache.items("s1", kind, rnd.nextInt(groups), keep = true)
                        cache.groups("s1", kind)
                    }
                } catch (e: Throwable) {
                    failure.compareAndSet(null, e)
                }
            }
        }
        try {
            for (round in 1..60) {
                sync(round)
                if (round % 9 == 0) cache.clearSource("s1")
                // As a cache an earlier version wrote: the next read by id builds the index, beside the others.
                if (round % 13 == 0) cache.file("s1", "ids.idx").delete()
            }
            sync(61)
        } finally {
            stop.set(true)
            readers.forEach { it.join() }
        }
        failure.get()?.let { throw it }
        val fresh = Cache(root)
        val ids = (0 until groups).flatMap { g -> (0 until per step 7).map { "x$g-$it" } }
        for (kind in listOf(Kind.LIVE, Kind.MOVIE)) {
            assertEquals(ids, cache.findByIds("s1", kind, ids).map { it.item.id })
            assertEquals(fresh.findByIds("s1", kind, ids), cache.findByIds("s1", kind, ids))
            for (g in 0 until groups) assertEquals(fresh.items("s1", kind, g), cache.items("s1", kind, g))
        }
    }
}
