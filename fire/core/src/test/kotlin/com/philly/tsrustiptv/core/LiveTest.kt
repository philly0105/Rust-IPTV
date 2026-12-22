package com.philly.tsrustiptv.core

import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Port of the Live TV cases of roku/tests/live.test.brs, and the screen's own channel list. */
class LiveTest {
    private val chans = listOf(Channel("a"), Channel("b"), Channel("c"), Channel("d"))

    @Test fun groupsColumn() {
        val groups = listOf(Group("10", "News", 3, index = 0), Group("11", "Sports", 5, index = 1))
        val col = Live.groupColumn(groups, 2, 0)
        assertEquals(4, col.size)
        assertEquals("@fav", col[0].id)
        assertEquals(2, col[0].count)
        assertEquals("@recent", col[1].id)
        assertTrue(col[1].special)
        assertEquals("News", col[2].name)
        assertEquals(1, col[3].index)
        assertFalse(col[3].special)
        assertEquals(3, Live.columnIndex(col, "11"))
        assertEquals(-1, Live.columnIndex(col, "zz"))
        assertTrue(Live.isSpecial("@fav") && Live.isSpecial("@recent") && !Live.isSpecial("10"))
    }

    @Test fun entries() {
        val entries = listOf(
            Entry("s1|live|a", "A", g = 1), Entry("s2|live|b", "B"), Entry("s1|movie|m", "M"),
            Entry("s1|live|c", "C", g = 0), Entry("s1|live|d", "D", g = 1), Entry("s1|live|e", "E", g = 9),
        )
        val mine = Live.sourceEntries(entries, "s1", "live")
        assertEquals(4, mine.size)
        assertEquals(listOf(LiveRef("a", 1), LiveRef("c", 0), LiveRef("d", 1), LiveRef("e", 9)), Live.entryRefs(mine))
        assertEquals(listOf(LiveRef("b")), Live.entryRefs(listOf(Entry("s2|live|b", "B"))))

        val wanted = setOf("a", "c", "d")
        val found = HashMap<String, Pair<Channel, Int>>()
        assertEquals(2, Live.collect(listOf(Channel("a", "A"), Channel("x"), Channel("d", "D")), wanted, found, 1))
        assertEquals(1, found.getValue("a").second)
        assertEquals("collect again adds nothing", 0, Live.collect(listOf(Channel("a")), wanted, found, 0))
        assertEquals("collect keeps the first copy", 1, found.getValue("a").second)
        Live.collect(listOf(Channel("c", "C")), wanted, found, 0)
        val ordered = Live.orderByEntries(listOf("a", "c", "d", "gone"), found)
        assertEquals(3, ordered.size)
        assertEquals("a", ordered[0].first.id)
        assertEquals("c", ordered[1].first.id)
    }

    @Test fun playWindow() {
        assertEquals("a small list plays whole", 0..9, Live.playWindow(10, 3, 2000))
        assertEquals(4000..5999, Live.playWindow(10000, 5000, 2000))
        assertEquals(0..1999, Live.playWindow(10000, 10, 2000))
        assertEquals(8000..9999, Live.playWindow(10000, 9990, 2000))
        assertTrue(Live.playWindow(0, 0).isEmpty())
    }

    @Test fun qualityFilter() {
        val items = listOf(
            Channel("1", quality = "sd"), Channel("2", quality = "hd"), Channel("3"),
            Channel("4", quality = "uhd"), Channel("5", quality = "fhd"),
        )
        assertEquals(5, Live.filterQuality(items, "all").size)
        assertEquals(5, Live.filterQuality(items, null).size)
        val hd = Live.filterQuality(items, "hd")
        assertEquals("hd keeps untagged", 4, hd.size)
        assertEquals("hd drops sd", "2", hd[0].id)
        assertEquals(2, Live.filterQuality(items, "uhd").size)
    }

    @Test fun rows() {
        val now = Programme(1000, 2000, "Evening news")
        assertEquals(0.5f, Live.progressOf(now, 1500))
        assertEquals(0f, Live.progressOf(now, 900))
        assertEquals(1f, Live.progressOf(now, 2100))
        assertEquals(0f, Live.progressOf(Programme(0, 0), 5))
        assertEquals(0f, Live.progressOf(null, 5))
        assertEquals(9, Live.minutesLeft(now, 1500))
        assertEquals("rounds up", 1, Live.minutesLeft(now, 1941))
        assertEquals("not on", 0, Live.minutesLeft(now, 2000))
        assertEquals("not started", 0, Live.minutesLeft(now, 900))
        assertTrue(Live.timeRange(now, true).contains(" - "))
        assertEquals("", Live.timeRange(null, true))
    }

    @Test fun guideWindow() {
        assertEquals(2..15, Live.window(5, 100, 3, 10))
        assertEquals(0..3, Live.window(1, 4, 3, 10))
        assertTrue(Live.window(0, 0, 3, 3).isEmpty())

        val cache = mapOf(
            "a" to NowEntry(900, Programme(800, 1200)),
            "b" to NowEntry(100),
            "c" to NowEntry(900, Programme(800, 950)),
        )
        val stale = Live.staleChannels(chans, 0, 3, cache, 1000, 300)
        assertEquals("an old entry, an ended programme, a missing one", listOf("b", "c", "d"), stale.map { it.id })
        assertEquals("a range past the end", 1, Live.staleChannels(chans, 3, 9, cache, 1000, 300).size)

        val entry = NowEntry(0, Programme(0, 100, "A"), Programme(100, 200, "B"))
        assertEquals("A", Live.cachedNow(entry, 50)?.title)
        assertEquals("rolls to next", "B", Live.cachedNow(entry, 150)?.title)
        assertNull(Live.cachedNow(entry, 250))
        assertEquals("B", Live.cachedNext(entry, 50)?.title)
        assertNull("next once started", Live.cachedNext(entry, 150))
        assertNull(Live.cachedNow(null, 1))
    }

    @Test fun outwardsFromTheFocusedRow() {
        val ids = listOf("a", "b", "c", "d", "e", "f", "g")
        val index = ids.withIndex().associate { (i, id) -> id to i }
        assertEquals(
            "the focused row, then the row below before the row above, a step further each time",
            listOf("d", "e", "c", "f", "b", "g", "a"), Live.outwards(ids.reversed(), index, 3, 0..6),
        )
        assertEquals("rows outside the window are left out", listOf("e", "f", "d"), Live.outwards(ids, index, 4, 3..5))
        assertEquals("focus need not be among them", listOf("c", "b", "a"), Live.outwards(listOf("a", "b", "c"), index, 6, 0..6))
        assertEquals("a row the list no longer has is left out", listOf("b"), Live.outwards(listOf("zz", "b"), index, 0, 0..6))
        assertTrue(Live.outwards(ids, index, 0, IntRange.EMPTY).isEmpty())
        assertTrue(Live.outwards(emptyList(), index, 0, 0..6).isEmpty())
    }

    @Test fun whatTheProviderIsAskedForFirst() {
        val items = listOf("a" to "", "b" to "1", "c" to "", "d" to "", "e" to "", "f" to "2").map { (id, guide) -> Channel(id = id, epgId = guide) }
        val index = items.withIndex().associate { (i, c) -> c.id to i }
        fun order(focus: Int, ids: Collection<String> = index.keys, window: IntRange = 0..5) = Live.fetchOrder(ids, index, items, focus, window)
        assertEquals("the focused row, those with a guide id nearest first, then the others", listOf("d", "f", "b", "e", "c", "a"), order(3))
        assertEquals("the focused row is answered already", listOf("f", "b", "e", "c", "a"), order(3, index.keys - "d"))
        assertEquals("rows outside the window are left out", listOf("d", "e", "c"), order(3, window = 2..4))
    }

    /** A guide answer through a fake, as the screen keeps it: asked rows are not asked again. */
    @Test fun nowNextThroughAFake() {
        val asked = ArrayList<List<String>>()
        val guide = { channels: List<Channel> ->
            asked.add(channels.map { it.id })
            channels.filter { it.id != "d" }.associate { it.id to NowNext(Programme(900, 1900, "On ${it.id}"), Programme(1900, 2500, "Later")) }
        }
        val cache = HashMap<String, NowEntry>()
        fun ask(focus: Int, nowSec: Long) {
            val w = Live.window(focus, chans.size, 1, 1)
            val stale = Live.staleChannels(chans, w.first, w.last, cache, nowSec, 600)
            if (stale.isEmpty()) return
            stale.forEach { cache[it.id] = NowEntry(nowSec) }
            guide(stale).forEach { (id, v) -> cache[id] = NowEntry(nowSec, v.now, v.next) }
        }
        ask(0, 1000)
        ask(1, 1000)
        ask(3, 1000)
        ask(3, 1100)
        assertEquals("only rows around the focus, each once", listOf(listOf("a", "b"), listOf("c"), listOf("d")), asked)
        assertEquals("On a", Live.cachedNow(cache["a"], 1000)?.title)
        assertNull("a channel without guide stays empty", Live.cachedNow(cache["d"], 1000))
        ask(0, 2000)
        assertEquals("an ended programme is asked again", listOf("a", "b"), asked.last())
    }

    @Test fun previewRule() {
        assertEquals("full", Live.okAction(false, "", "none", "r1"))
        assertEquals("preview", Live.okAction(true, "", "none", "r1"))
        assertEquals("preview", Live.okAction(true, "r2", "playing", "r1"))
        assertEquals("full", Live.okAction(true, "r1", "playing", "r1"))
        assertEquals("full", Live.okAction(true, "r1", "buffering", "r1"))
        assertEquals("Select after an error tries again", "preview", Live.okAction(true, "r1", "error", "r1"))
    }

    @Test fun streamErrors() {
        assertEquals("auth", Live.streamError(401))
        assertEquals("refused", Live.streamError(403))
        assertEquals("notFound", Live.streamError(404, "network"))
        assertEquals("limit", Live.streamError(458))
        assertEquals("unsupported", Live.streamError(0, "unsupported"))
        assertEquals("drm", Live.streamError(0, "drm"))
        assertEquals("network", Live.streamError(0, "network"))
        assertEquals("network", Live.streamError(503))
        assertEquals("unknown", Live.streamError(0))
    }

    @Test fun lastPlace() {
        val lp = Live.lastPlace(JsonObject(mapOf("s" to JsonPrimitive("s1"), "g" to JsonPrimitive(10))))
        assertEquals("s1", lp.s)
        assertEquals("the group as text", "10", lp.g)
        assertEquals("", lp.c)
        assertEquals("", Live.lastPlace(null).s)
        assertEquals(LivePlace("s", "g", "c"), Live.lastPlace(LivePlace("s", "g", "c").toJson()))
        val sources = listOf(Source("a", "demo"), Source("b", "demo"))
        assertEquals("b", Live.pickSource(sources, "b", "a"))
        assertEquals("b", Live.pickSource(sources, "", "b"))
        assertEquals("a", Live.pickSource(sources, "z", "y"))
        assertEquals("", Live.pickSource(emptyList(), "a", "b"))
    }

    // ---- the channel list, against the demo source and a big fake ----------------------------------

    @Test fun demoGroup() = runBlocking {
        val app = TestApp()
        val groups = app.catalog.groups("demo", Kind.LIVE).getOrNull()!!
        val news = Live.loadGroup(app.catalog, app.parental, "demo", groups[0].index, groups[0].name, "all").getOrNull()!!
        assertEquals(3, news.size)
        assertEquals(2, news.indexById["d-l-3"])
        assertNull(news.groupNameOf("d-l-1"))

        val kidsHd = Live.loadGroup(app.catalog, app.parental, "demo", 2, "Kids", "hd").getOrNull()!!
        assertEquals("the quality filter drops the SD channel, keeps the untagged one", listOf("d-l-6"), kidsHd.items.map { it.id })

        app.store.setHidden(ref("demo", Kind.LIVE, "d-l-2"), "Demo World HD", true)
        val hidden = Live.loadGroup(app.catalog, app.parental, "demo", 0, "News", "all").getOrNull()!!
        assertEquals(listOf("d-l-1", "d-l-3"), hidden.items.map { it.id })
        assertEquals(listOf("d-l-3"), hidden.without("d-l-1").items.map { it.id })
        assertEquals(0, hidden.without("d-l-1").indexById["d-l-3"])

        assertEquals(ErrorCode.NOT_FOUND, Live.loadGroup(app.catalog, app.parental, "demo", 9, "", "all").errOrNull()?.code)
    }

    @Test fun favoritesAndRecent() = runBlocking {
        val app = TestApp()
        app.catalog.groups("demo", Kind.LIVE)
        val entries = listOf(
            Entry("demo|live|d-l-5", "Sports 2", g = 1),
            Entry("demo|live|d-l-1", "News"),
            Entry("demo|live|gone", "Gone", g = 0),
            Entry("demo|live|d-l-7", "Toons", g = 0),
        )
        val list = Live.loadRefs(app.catalog, app.cache, app.parental, "demo", entries, "all").getOrNull()!!
        assertEquals("entry order, a wrong hint found through the index, a gone one left out", listOf("d-l-5", "d-l-1", "d-l-7"), list.items.map { it.id })
        assertEquals(1, list.groupIndexOf("d-l-5"))
        assertEquals("Sports", list.groupNameOf("d-l-5"))
        assertEquals(0, list.groupIndexOf("d-l-1"))
        assertEquals("Kids", list.groupNameOf("d-l-7"))

        assertEquals(listOf("d-l-5", "d-l-1"), Live.loadRefs(app.catalog, app.cache, app.parental, "demo", entries, "hd").getOrNull()!!.items.map { it.id })

        app.store.setHidden(Parental.groupKey("demo", Kind.LIVE, "Sports"), "Sports", true)
        val after = Live.loadRefs(app.catalog, app.cache, app.parental, "demo", entries, "all").getOrNull()!!
        assertEquals("a channel of a hidden group is left out", listOf("d-l-1", "d-l-7"), after.items.map { it.id })
        assertEquals(0, Live.loadRefs(app.catalog, app.cache, app.parental, "demo", emptyList(), "all").getOrNull()!!.size)
    }

    @Test fun reordered() {
        val list = LiveList(chans, mapOf("a" to 1, "c" to 2), mapOf("a" to "News", "c" to "Kids"))
        val next = list.reordered(listOf("c", "gone", "a", "c"))
        assertEquals("the order asked, without what the list lacks, each once", listOf("c", "a"), next.items.map { it.id })
        assertEquals(1, next.indexById["a"])
        assertNull(next.indexById["b"])
        assertEquals("each keeps its group", "Kids", next.groupNameOf("c"))
        assertEquals(1, next.groupIndexOf("a"))
        assertEquals(0, list.reordered(emptyList()).size)
    }

    @Test fun whereFocusLandsWhenRowsLeave() {
        val list = LiveList(listOf("a", "b", "c", "d").map { Channel(id = it) })
        assertEquals("a row that stays keeps focus", "b", list.landing(1, setOf("d", "b", "a")))
        assertEquals("a row that left: the next one", "c", list.landing(1, setOf("a", "c", "d")))
        assertEquals("the next that is still there", "d", list.landing(1, setOf("a", "d")))
        assertEquals("nothing below: the last", "c", list.landing(3, setOf("a", "b", "c")))
        assertEquals("nothing left", "", list.landing(1, emptySet()))
        assertEquals("", LiveList.empty.landing(0, setOf("a")))
    }

    /**
     * Two groups that share a channel, and a third fetched on demand. `lazy` is what the catalog's
     * meta says: only then may a group without a file be asked of the provider.
     */
    private class SharedProvider(private val lazy: Boolean) : UnsupportedProvider() {
        var fetched = 0

        override fun sync(source: Source, env: ProviderEnv, progress: SyncReporter): Outcome<Counts> {
            val w = env.cache.beginSync(source.id)
            w.putGroups(
                Kind.LIVE,
                listOf(Group("g0", "First", 2, Kind.LIVE), Group("g1", "Second", 2, Kind.LIVE), Group("g2", "Later", -1, Kind.LIVE, lazy = true)),
            )
            w.putItems(Kind.LIVE, 0, listOf(Channel(id = "x", name = "Shared"), Channel(id = "a", name = "A")))
            w.putItems(Kind.LIVE, 1, listOf(Channel(id = "b", name = "B"), Channel(id = "x", name = "Shared")))
            val counts = Counts(live = 4)
            return if (w.commit(counts) { it.copy(lazy = if (lazy) true else null) }) Outcome.Ok(counts) else err(ErrorCode.STORAGE)
        }

        override fun loadGroup(source: Source, kind: String, groupIndex: Int, env: ProviderEnv): Outcome<List<CatalogItem>> {
            fetched++
            if (groupIndex != 2) return err(ErrorCode.NOT_FOUND, "no such group")
            val items = listOf(Channel(id = "late", name = "Late"), Channel(id = "later", name = "Later"))
            env.cache.writeLazyItems(source.id, kind, groupIndex, items)
            return Outcome.Ok(items)
        }
    }

    @Test fun savedChannelsAreReadById() = runBlocking {
        val provider = SharedProvider(lazy = false)
        val app = TestApp(ProviderRegistry(mapOf("demo" to provider)))
        app.catalog.groups("demo", Kind.LIVE)
        val entries = listOf(
            Entry("demo|live|x", "Shared", g = 1), Entry("demo|live|a", "A", g = 0), Entry("demo|live|b", "B"),
            Entry("demo|live|late", "Late", g = 2), Entry("demo|live|x", "Shared", g = 0),
        )
        // The catalog's meta and group list are held from here on; a group's channels would add to them.
        app.cache.meta("demo")
        val held = app.cache.memoryHeld
        val list = Live.loadRefs(app.catalog, app.cache, app.parental, "demo", entries, "all").getOrNull()!!
        assertEquals("entry order, each id once, what the catalog lacks left out", listOf("x", "a", "b"), list.items.map { it.id })
        assertEquals("a channel of two groups comes from the one it was saved in", 1, list.groupIndexOf("x"))
        assertEquals("Second", list.groupNameOf("x"))
        assertEquals("First", list.groupNameOf("a"))
        assertEquals("no hint: where the index lists it", 1, list.groupIndexOf("b"))
        assertEquals("no group's list was decoded to stay in memory", held, app.cache.memoryHeld)
        assertEquals("a group without a file is not asked of a provider that has every group", 0, provider.fetched)
    }

    @Test fun savedChannelOfAGroupNotFetchedYet() = runBlocking {
        val provider = SharedProvider(lazy = true)
        val app = TestApp(ProviderRegistry(mapOf("demo" to provider)))
        app.catalog.groups("demo", Kind.LIVE)
        val unhinted = listOf(Entry("demo|live|a", "A", g = 0), Entry("demo|live|late", "Late"))
        assertEquals(listOf("a"), Live.loadRefs(app.catalog, app.cache, app.parental, "demo", unhinted, "all").getOrNull()!!.items.map { it.id })
        assertEquals("nothing says which group to fetch", 0, provider.fetched)

        val entries = listOf(Entry("demo|live|late", "Late", g = 2), Entry("demo|live|a", "A", g = 0), Entry("demo|live|later", "Later", g = 2))
        val list = Live.loadRefs(app.catalog, app.cache, app.parental, "demo", entries, "all").getOrNull()!!
        assertEquals(listOf("late", "a", "later"), list.items.map { it.id })
        assertEquals("Later", list.groupNameOf("late"))
        assertEquals("the group is fetched once for both its channels", 1, provider.fetched)
        Live.loadRefs(app.catalog, app.cache, app.parental, "demo", entries, "all")
        assertEquals("and read from the cache after that", 1, provider.fetched)
    }

    @Test fun groupsThatOpenFromTheCache() = runBlocking {
        val app = TestApp(ProviderRegistry(mapOf("demo" to SharedProvider(lazy = true))))
        assertFalse("no catalog yet", Live.groupHeld(app.cache, "demo", 0))
        app.catalog.groups("demo", Kind.LIVE)
        val late = listOf(LiveRef("a", 0), LiveRef("late", 2))
        assertTrue("its file is there", Live.groupHeld(app.cache, "demo", 0))
        assertFalse("nobody fetched it", Live.groupHeld(app.cache, "demo", 2))
        assertTrue("saved channels of groups with a file", Live.groupHeld(app.cache, "demo", -1, listOf(LiveRef("a", 0), LiveRef("b"))))
        assertTrue("none saved", Live.groupHeld(app.cache, "demo", -1))
        assertFalse("one saved from a group nobody fetched", Live.groupHeld(app.cache, "demo", -1, late))
        app.catalog.channels("demo", 2)
        assertTrue("fetched", Live.groupHeld(app.cache, "demo", 2) && Live.groupHeld(app.cache, "demo", -1, late))

        val whole = TestApp(ProviderRegistry(mapOf("demo" to SharedProvider(lazy = false))))
        whole.catalog.groups("demo", Kind.LIVE)
        assertTrue("a provider that has every group is not asked for a saved one", Live.groupHeld(whole.cache, "demo", -1, late))
    }

    /** A source with one group of 20,000 channels. */
    private object BigProvider : UnsupportedProvider() {
        const val COUNT = 20_000

        override fun sync(source: Source, env: ProviderEnv, progress: SyncReporter): Outcome<Counts> {
            val w = env.cache.beginSync(source.id)
            val big = List(COUNT) { i -> Channel(id = "c$i", name = "Channel $i", num = i + 1, quality = if (i % 4 == 0) "sd" else "hd") }
            w.putGroups(Kind.LIVE, listOf(Group("g0", "Everything", COUNT, Kind.LIVE), Group("g1", "Few", 1, Kind.LIVE)))
            w.putItems(Kind.LIVE, 0, big)
            w.putItems(Kind.LIVE, 1, listOf(Channel(id = "x1", name = "Other")))
            val counts = Counts(live = COUNT + 1)
            return if (w.commit(counts)) Outcome.Ok(counts) else err(ErrorCode.STORAGE)
        }
    }

    @Test fun twentyThousandChannels() = runBlocking {
        val app = TestApp(ProviderRegistry(mapOf("demo" to BigProvider)))
        app.catalog.groups("demo", Kind.LIVE)
        Live.loadGroup(app.catalog, app.parental, "demo", 0, "Everything", "all")
        val started = System.nanoTime()
        val list = Live.loadGroup(app.catalog, app.parental, "demo", 0, "Everything", "all").getOrNull()!!
        val ms = (System.nanoTime() - started) / 1_000_000
        assertEquals(BigProvider.COUNT, list.size)
        assertEquals(19_999, list.indexById["c19999"])
        assertTrue("a big group opens in well under a few seconds ($ms ms)", ms < 5000)

        assertEquals(15_000, Live.loadGroup(app.catalog, app.parental, "demo", 0, "Everything", "hd").getOrNull()!!.size)

        app.store.setHidden(ref("demo", Kind.LIVE, "c7"), "Channel 7", true)
        val hidden = Live.loadGroup(app.catalog, app.parental, "demo", 0, "Everything", "all").getOrNull()!!
        assertEquals(BigProvider.COUNT - 1, hidden.size)
        assertEquals(7, hidden.indexById["c8"])

        val window = Live.playWindow(list.size, 12_345)
        assertEquals(Live.PLAY_CAP, window.count())
        assertTrue(12_345 in window)

        val recent = listOf(Entry("demo|live|c19000", "A", g = 0), Entry("demo|live|x1", "B"))
        val found = Live.loadRefs(app.catalog, app.cache, app.parental, "demo", recent, "all").getOrNull()!!
        assertEquals(listOf("c19000", "x1"), found.items.map { it.id })
        assertEquals("Few", found.groupNameOf("x1"))
    }
}
