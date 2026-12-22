package com.philly.tsrustiptv.core

import com.philly.tsrustiptv.core.ProviderFakes.queryParam
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.io.File
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.atomic.AtomicReference
import kotlin.concurrent.thread

/**
 * What an Xtream account costs its provider and the device after the first sync: a re-sync that
 * finds the panel as it was, one that finds its categories changed, and the background index's
 * whole-list pass when it gives way and is taken up again. Requests are counted throughout: no
 * change here may ask a panel for more than it was asked before.
 */
class XtreamSyncTest {
    private val xt = XtreamProvider

    @Before fun noRetryPause() {
        XtreamProvider.retryDelayMs = 0
    }

    private fun source(id: String = "xt1") = Source(id = id, type = "xtream", name = "Panel", server = "http://panel.example:8080/", username = "demo", password = "secret")

    /** `num` null: the panel numbers the row by its place in the answer, as panels do. */
    private class Row(val id: Int, val name: String, val cats: List<String>, val num: Int? = null, val added: Long = 0)

    /**
     * A panel with categories of every kind, whose lists answer whole or for one category and
     * number their rows 1, 2, 3 in each answer.
     */
    private class Panel(val http: FakeHttp) {
        val categories = hashMapOf(
            Kind.LIVE to arrayListOf("1" to "News", "2" to "Sports", "3" to "Quiet Hours"),
            Kind.MOVIE to arrayListOf("10" to "Films", "11" to "Documentaries", "12" to "Empty Shelf"),
            Kind.SERIES to arrayListOf("20" to "Drama", "21" to "Comedy"),
        )
        val rows = hashMapOf(
            Kind.LIVE to arrayListOf(
                Row(101, "BBC One", listOf("1")), Row(201, "Sky Sports", listOf("2")), Row(102, "Sky News", listOf("1", "2")),
                Row(202, "Eurosport", listOf("2")), Row(103, "CNN", listOf("1")),
            ),
            Kind.MOVIE to arrayListOf(
                Row(301, "Harbor Lights", listOf("10"), added = 1_700_000_300), Row(302, "Paper Moons", listOf("11"), added = 1_700_000_100),
                Row(303, "Quiet Field", listOf("10"), added = 1_700_000_200), Row(304, "Lost Category", listOf("99")),
            ),
            Kind.SERIES to arrayListOf(Row(401, "The Show", listOf("20"), added = 1_700_000_050), Row(402, "Another Show", listOf("21"), added = 1_700_000_060)),
        )

        /** Actions answered with a login page. */
        val loggedOut = HashSet<String>()

        /** Answers a list action with this text whatever is asked. */
        val bodies = HashMap<String, String>()

        init {
            http.on("/player_api.php?") { call -> HttpResult(200, answer(call.url), null) }
        }

        private fun kindOf(action: String): String = when (action) {
            "get_live_categories", "get_live_streams" -> Kind.LIVE
            "get_vod_categories", "get_vod_streams" -> Kind.MOVIE
            else -> Kind.SERIES
        }

        private fun answer(url: String): String {
            val action = queryParam(url, "action")
            if (action.isEmpty()) return Fixtures.text("xtream/account.json")
            if (action in loggedOut) return "<html><body>Please log in</body></html>"
            bodies[action]?.let { return it }
            val kind = kindOf(action)
            if (action.endsWith("_categories")) {
                return categories.getValue(kind).joinToString(",", "[", "]") { """{"category_id":"${it.first}","category_name":"${it.second}","parent_id":0}""" }
            }
            return list(kind, queryParam(url, "category_id"))
        }

        fun list(kind: String, category: String = ""): String {
            var n = 0
            return rows.getValue(kind).filter { category.isEmpty() || category in it.cats }.joinToString(",", "[", "]") { r ->
                n++
                val cats = """"category_id":"${r.cats[0]}","category_ids":[${r.cats.joinToString(",")}]"""
                when (kind) {
                    Kind.LIVE -> """{"num":${r.num ?: n},"name":"${r.name}","stream_type":"live","stream_id":${r.id},"stream_icon":"","epg_channel_id":"c${r.id}",$cats}"""
                    Kind.MOVIE -> """{"num":$n,"name":"${r.name}","stream_id":${r.id},"added":"${r.added}","container_extension":"mkv",$cats}"""
                    else -> """{"num":$n,"name":"${r.name}","series_id":${r.id},"last_modified":"${r.added}",$cats}"""
                }
            }
        }

        /** Movies asked for whole answer these rows only; a category by itself answers all it has, or an error. */
        fun cap(rows: List<Row>, categories: Boolean = true) {
            val all = this.rows.getValue(Kind.MOVIE)
            this.rows[Kind.MOVIE] = ArrayList(rows)
            val whole = list(Kind.MOVIE)
            this.rows[Kind.MOVIE] = all
            http.on("action=get_vod_streams") { call ->
                val category = queryParam(call.url, "category_id")
                if (category.isNotEmpty() && !categories) HttpResult(404, "", httpErrorFor(404)) else HttpResult(200, if (category.isEmpty()) whole else list(Kind.MOVIE, category), null)
            }
        }

        fun actions(): List<String> = http.calls.map { queryParam(it.url, "action") }

        /** Requests for a kind's list: "" for the whole list, else the category asked for. */
        fun lists(action: String): List<String> = http.calls.filter { queryParam(it.url, "action") == action }.map { queryParam(it.url, "category_id") }
    }

    private val quiet = SyncReporter { _, _, _ -> }

    /** A file's name to its size and time, for every file a source has cached. */
    private fun files(cache: Cache, id: String): Map<String, Pair<Long, Long>> =
        cache.dir(id).walkTopDown().filter { it.isFile }.associate { it.relativeTo(cache.dir(id)).path to (it.length() to it.lastModified()) }

    /** The account as the background index leaves it: every list sorted in, the passes recorded. */
    private fun indexed(app: TestApp, s: Source) {
        assertTrue(xt.sync(s, app.env, quiet).isOk)
        for (kind in listOf(Kind.LIVE, Kind.SERIES, Kind.MOVIE)) assertTrue(xt.indexWhole(s, kind, app.env).isOk)
        // The live category pass: the categories the list had nothing for are asked for one by one.
        for (i in app.cache.groups(s.id, Kind.LIVE)!!.indices) if (!app.cache.hasItems(s.id, Kind.LIVE, i)) assertTrue(xt.loadGroup(s, Kind.LIVE, i, app.env).isOk)
        val live = app.cache.groups(s.id, Kind.LIVE)!!.sumOf { maxOf(it.count, 0) }
        assertTrue(app.cache.updateMeta(s.id) { it.copy(wholeIndexed = listOf(Kind.LIVE, Kind.SERIES, Kind.MOVIE), seriesIndexed = "english", liveIndexed = true, counts = it.counts.with(Kind.LIVE, live)) })
    }

    private val categoryRequests = listOf("", "get_live_categories", "get_vod_categories", "get_series_categories")

    @Test fun aSyncOfAnAccountThatIsAsItWasWritesNothing() {
        val app = TestApp()
        val panel = Panel(app.http)
        val s = source()
        indexed(app, s)
        val dir = app.cache.dir(s.id)

        // The first sync after the index brings the counts the index made known: one small file.
        dir.listFiles()!!.filter { it.isFile }.forEach { assertTrue(it.setLastModified(1_600_000_000_000L)) }
        var before = files(app.cache, s.id)
        var counts = xt.sync(s, app.env, quiet).getOrNull()!!
        assertEquals("a movie category the list had nothing for leaves the movie count open", Counts(live = 6, movie = -1, series = 2), counts)
        assertEquals(counts, app.cache.meta(s.id)!!.counts)
        assertEquals(listOf("meta.json"), files(app.cache, s.id).filter { before[it.key] != it.value }.keys.toList())

        // From then on a sync of the account as it was is its four small requests and no write.
        dir.listFiles()!!.filter { it.isFile }.forEach { assertTrue(it.setLastModified(1_600_000_000_000L)) }
        before = files(app.cache, s.id)
        val generation = app.cache.generation(s.id)
        val meta = app.cache.meta(s.id)!!
        app.http.calls.clear()
        counts = xt.sync(s, app.env, quiet).getOrNull()!!
        assertEquals(categoryRequests, panel.actions())
        assertEquals(before, files(app.cache, s.id))
        assertEquals(generation, app.cache.generation(s.id))
        assertEquals(meta, app.cache.meta(s.id))
        assertEquals(meta.counts, counts)
        assertEquals(true, meta.liveIndexed)
        assertEquals("english", meta.seriesIndexed)
        assertFalse(File(app.cache.root, "${s.id}~new").exists())

        // The server's clock moved: its side file is written, the catalog is not.
        app.cache.writeText(s.id, "xt-meta.json", "{\"offset\":7200}")
        assertTrue(xt.sync(s, app.env, quiet).isOk)
        assertEquals(3600L, xt.meta(app.cache, s.id).offset)
        assertEquals(generation, app.cache.generation(s.id))
        assertEquals(meta, app.cache.meta(s.id))

        // A kind the panel does not answer for keeps its rows, and counts those it kept: no
        // catalog file but the one with the counts is written.
        before = files(app.cache, s.id)
        panel.loggedOut.add("get_vod_categories")
        assertEquals(3, xt.sync(s, app.env, quiet).getOrNull()!!.movie)
        assertEquals(listOf("meta.json"), files(app.cache, s.id).filter { before[it.key] != it.value }.keys.toList())
        assertEquals(meta.syncedAt, app.cache.meta(s.id)!!.syncedAt)

        // A catalog that lost its search index is not as it should be: the sync writes it again.
        assertTrue(app.cache.file(s.id, "search.txt").delete())
        assertTrue(xt.sync(s, app.env, quiet).isOk)
        assertEquals(listOf(0, 1), app.cache.findByIds(s.id, Kind.MOVIE, listOf("301", "302")).map { it.groupIndex })
        assertEquals(listOf(0, 1, 0), app.cache.findByIds(s.id, Kind.LIVE, listOf("101", "201", "102")).map { it.groupIndex })
    }

    /** A panel without series answers an empty list for them every time: still nothing to write. */
    @Test fun aKindThePanelDoesNotHaveIsAsItWasToo() {
        val app = TestApp()
        val panel = Panel(app.http)
        panel.categories.getValue(Kind.SERIES).clear()
        panel.rows.getValue(Kind.SERIES).clear()
        val s = source()
        assertEquals(Counts(live = -1, movie = -1, series = 0), xt.sync(s, app.env, quiet).getOrNull())
        assertEquals(emptyList<Group>(), app.cache.groups(s.id, Kind.SERIES))
        val before = files(app.cache, s.id)
        val generation = app.cache.generation(s.id)
        app.http.calls.clear()
        assertEquals(Counts(live = -1, movie = -1, series = 0), xt.sync(s, app.env, quiet).getOrNull())
        assertEquals(categoryRequests + "get_series", panel.actions())
        assertEquals(before, files(app.cache, s.id))
        assertEquals(generation, app.cache.generation(s.id))

        // Series appear: the catalog is written, and written once.
        panel.rows.getValue(Kind.SERIES).add(Row(401, "The Show", listOf("20")))
        assertEquals(1, xt.sync(s, app.env, quiet).getOrNull()!!.series)
        assertNotEquals(generation, app.cache.generation(s.id))
        assertEquals(listOf("401"), app.cache.items(s.id, Kind.SERIES, 0)!!.map { it.id })
        assertEquals(1, app.cache.findByIds(s.id, Kind.SERIES, listOf("401")).size)
    }

    /** A missing groups file is no catalog as it was: the sync that keeps the kind writes it. */
    @Test fun aKeptKindWithoutItsGroupsFileIsWritten() {
        val app = TestApp()
        val panel = Panel(app.http)
        val s = source()
        assertTrue(xt.sync(s, app.env, quiet).isOk)
        assertTrue(app.cache.file(s.id, "movie-groups.json").delete())
        panel.loggedOut.addAll(listOf("get_vod_categories", "get_vod_streams"))
        assertEquals(-1, xt.sync(s, app.env, quiet).getOrNull()!!.movie)
        assertEquals(emptyList<Group>(), app.cache.groups(s.id, Kind.MOVIE))
    }

    @Test fun changedCategoriesCarryTheirItemsOverAsFiles() {
        val app = TestApp()
        val panel = Panel(app.http)
        val s = source()
        indexed(app, s)
        assertTrue(xt.sync(s, app.env, quiet).isOk)
        val films = app.cache.items(s.id, Kind.MOVIE, 0)!!
        val recent = app.cache.recent(s.id)
        val stamp = 1_600_000_000_000L
        assertTrue(app.cache.file(s.id, "movie-g-0.json").setLastModified(stamp))
        val bytes = app.cache.file(s.id, "movie-g-0.json").readText()
        val generation = app.cache.generation(s.id)

        // The panel adds a movie category in front, renames one and drops none.
        val movies = panel.categories.getValue(Kind.MOVIE)
        movies.add(0, "13" to "New Arrivals")
        movies[2] = "11" to "Documentaries ᴴᴰ"
        app.http.calls.clear()
        val counts = xt.sync(s, app.env, quiet).getOrNull()!!
        assertEquals("as many requests as any sync", categoryRequests, panel.actions())
        assertNotEquals(generation, app.cache.generation(s.id))
        val groups = app.cache.groups(s.id, Kind.MOVIE)!!
        assertEquals(listOf("13", "10", "11", "12"), groups.map { it.id })
        assertEquals(listOf(-1, 2, 1, -1), groups.map { it.count })
        assertEquals("Documentaries ᴴᴰ", groups[2].raw)
        assertEquals(listOf(null, null, null, true), groups.map { it.wholeEmpty })
        assertEquals(films, app.cache.items(s.id, Kind.MOVIE, 1))
        assertEquals("the file went over as it was", bytes, app.cache.file(s.id, "movie-g-1.json").readText())
        assertEquals("with its time", stamp, app.cache.file(s.id, "movie-g-1.json").lastModified())
        assertFalse(app.cache.hasItems(s.id, Kind.MOVIE, 0))
        assertEquals(listOf(1, 2, 1), app.cache.find(s.id, listOf(ItemWant(Kind.MOVIE, "301"), ItemWant(Kind.MOVIE, "302"), ItemWant(Kind.MOVIE, "303"))).map { it.groupIndex })
        assertEquals(recent.movie.map { it.item }, app.cache.recent(s.id).movie.map { it.item })
        assertEquals(listOf(1, 1, 2), app.cache.recent(s.id).movie.map { it.groupIndex })
        assertEquals(recent.series, app.cache.recent(s.id).series)
        assertEquals(-1, counts.movie)

        // Live and series are as they were: their passes stay recorded, and so does the live count.
        // The movie list is due again: nothing else would fill the new category.
        val meta = app.cache.meta(s.id)!!
        assertEquals(listOf(Kind.LIVE, Kind.SERIES), meta.wholeIndexed)
        assertEquals(true, meta.liveIndexed)
        assertEquals("english", meta.seriesIndexed)
        assertEquals(6, counts.live)

        // A new live category has to be fetched: the live pass is due again, the series pass is not.
        panel.categories.getValue(Kind.LIVE).add("4" to "Late Addition")
        assertTrue(xt.sync(s, app.env, quiet).isOk)
        assertNull(app.cache.meta(s.id)!!.liveIndexed)
        assertEquals("english", app.cache.meta(s.id)!!.seriesIndexed)
        assertEquals(3, app.cache.items(s.id, Kind.LIVE, 0)!!.size)

        // A category the panel dropped takes its titles out of the index and of Recently added.
        movies.removeAll { it.first == "10" }
        assertTrue(xt.sync(s, app.env, quiet).isOk)
        assertEquals(listOf("13", "11", "12"), app.cache.groups(s.id, Kind.MOVIE)!!.map { it.id })
        assertEquals(listOf("302"), app.cache.recent(s.id).movie.map { it.item.id })
        assertEquals(emptyList<ItemHit>(), app.cache.findByIds(s.id, Kind.MOVIE, listOf("301", "303")))
        assertEquals(listOf("302"), app.cache.items(s.id, Kind.MOVIE, 1)!!.map { it.id })
    }

    /** Through the worker: a sync that changed nothing moves the source's time and tells no screen. */
    @Test fun aSyncThatChangedNothingReloadsNoList() = runBlocking {
        val app = TestApp()
        val panel = Panel(app.http)
        val s = source()
        app.store.saveSource(s)
        assertTrue(app.catalog.sync(s.id, force = true).isOk)
        app.store.updateSource(s.id) { it.copy(lastSync = 1000) }
        val sources = app.store.sourcesChanged.value
        val change = app.store.changes.value
        app.http.calls.clear()
        assertTrue(app.catalog.sync(s.id).isOk)
        assertEquals("a stale source is asked its four requests", categoryRequests, panel.actions())
        assertTrue("the sync is on record", app.store.source(s.id)!!.lastSync > 1000)
        assertEquals("no list has a reason to load again", sources, app.store.sourcesChanged.value)
        assertEquals(change, app.store.changes.value)
        assertEquals(false, app.catalog.syncProgress.value?.active)
        assertEquals("done", app.catalog.syncProgress.value?.stage)
        app.http.calls.clear()
        assertTrue(app.catalog.sync(s.id).isOk)
        assertEquals("fresh now: nothing is asked", emptyList<String>(), panel.actions())

        // A category opened since makes its count known: the sync says so, and the lists load.
        assertTrue(app.catalog.items(s.id, Kind.SERIES, 0).isOk)
        assertTrue(app.catalog.items(s.id, Kind.SERIES, 1).isOk)
        assertTrue(app.catalog.sync(s.id, force = true).isOk)
        assertEquals(2, app.store.source(s.id)!!.counts.series)
        assertEquals(sources + 1, app.store.sourcesChanged.value)

        // A change at the panel does too.
        panel.categories.getValue(Kind.SERIES).add("22" to "Late Addition")
        assertTrue(app.catalog.sync(s.id, force = true).isOk)
        assertEquals(sources + 2, app.store.sourcesChanged.value)
        assertEquals(3, app.cache.groups(s.id, Kind.SERIES)!!.size)
    }

    // ---- the whole-list pass -------------------------------------------------------------------

    /** A movie list long enough to go to the spill files several times, with every oddity a list has. */
    private fun bigMovies(panel: Panel, count: Int = 60_000) {
        val cats = panel.categories.getValue(Kind.MOVIE)
        cats.clear()
        for (i in 0 until 30) cats.add("${100 + i}" to "Movies $i")
        cats.add("199" to "Empty Shelf")
        val rows = panel.rows.getValue(Kind.MOVIE)
        rows.clear()
        for (i in 0 until count) {
            val own = "${100 + i % 30}"
            val listed = when {
                i % 97 == 0 -> listOf(own, "${100 + (i + 7) % 30}")
                i % 211 == 0 -> listOf("999")
                else -> listOf(own)
            }
            // Every 500th row repeats the id of a row before it in its category.
            rows.add(Row(if (i % 500 == 499) 500_000 + i - 30 else 500_000 + i, "Movie $i of the list", listed, added = 1_700_000_000L + (i * 7919L) % 50_000))
        }
        panel.bodies["get_vod_streams"] = panel.list(Kind.MOVIE)
    }

    /** Everything the pass wrote for movies, as text: groups, each category's file, the index lines by category, Recently added. */
    private fun movieCatalog(cache: Cache, id: String): List<String> {
        val groups = cache.groups(id, Kind.MOVIE)!!
        val lines = cache.readText(id, "search.txt").lines().filter { it.startsWith("movie\t") }.groupBy { parseIndexLine(it)!!.groupIndex }
        return groups.map { it.toString() } +
            groups.indices.map { i -> "$i " + (cache.file(id, "movie-g-$i.json").takeIf { it.isFile }?.readText() ?: "none") } +
            groups.indices.map { i -> "$i " + lines[i].orEmpty().joinToString("\n") } +
            cache.recent(id).movie.map { it.toString() }
    }

    /**
     * Runs the movie pass on its own thread and interrupts it once `whenTrue` holds, as the
     * worker does when the pass gives way. True when the interrupt stopped it.
     */
    private fun cutPass(app: TestApp, s: Source, kind: String = Kind.MOVIE, whenTrue: () -> Boolean): Boolean {
        val ended = AtomicReference<Any?>()
        val pass = thread {
            ended.set(
                try {
                    xt.indexWhole(s, kind, app.env)
                } catch (e: InterruptedException) {
                    e
                },
            )
        }
        while (pass.isAlive && !whenTrue()) Thread.sleep(0, 200_000)
        pass.interrupt()
        pass.join()
        return ended.get() is InterruptedException
    }

    @Test fun aPassThatGaveWayIsTakenUpWhereItStood() {
        val control = TestApp()
        val s = source()
        bigMovies(Panel(control.http))
        assertTrue(xt.sync(s, control.env, quiet).isOk)
        assertEquals(30, xt.indexWhole(s, Kind.MOVIE, control.env).getOrNull())
        val expected = movieCatalog(control.cache, s.id)
        assertEquals(true, control.cache.groups(s.id, Kind.MOVIE)!!.last().wholeEmpty)

        // Cut while it sorts, after rows have gone to the spill files.
        var sorting = 0
        for (attempt in 0 until 5) {
            val app = TestApp()
            val panel = Panel(app.http)
            bigMovies(panel)
            assertTrue(xt.sync(s, app.env, quiet).isOk)
            val spill = app.cache.file(s.id, "xt-spill-movie")
            if (!cutPass(app, s) { spill.list()?.isNotEmpty() == true }) continue
            val list = app.cache.file(s.id, "xt-whole-movie.json")
            if (!list.isFile) continue // cut while it wrote, after the sort: the next block's case
            sorting++
            assertTrue(app.cache.groups(s.id, Kind.MOVIE)!!.all { it.count == -1 && it.wholeEmpty == null })
            // The first row is in a spill file by now. Given another id in the kept list (same
            // size, same time), it would come in as one more title if the pass read the list
            // from its first row again.
            val time = list.lastModified()
            val text = list.readText()
            assertTrue(text.contains("\"stream_id\":500000,"))
            list.writeText(text.replaceFirst("\"stream_id\":500000,", "\"stream_id\":777777,"))
            assertTrue(list.setLastModified(time))
            assertEquals(30, xt.indexWhole(s, Kind.MOVIE, app.env).getOrNull())
            assertEquals("one request for the list in all", listOf(""), panel.lists("get_vod_streams"))
            assertEquals(expected, movieCatalog(app.cache, s.id))
            assertFalse(list.exists() || spill.exists())
            break
        }
        assertEquals("a pass was cut while sorting", 1, sorting)

        // Cut while it writes the categories: those written stay, the rest follow.
        var writing = 0
        for (attempt in 0 until 5) {
            val app = TestApp()
            val panel = Panel(app.http)
            bigMovies(panel)
            assertTrue(xt.sync(s, app.env, quiet).isOk)
            if (!cutPass(app, s) { app.cache.hasItems(s.id, Kind.MOVIE, 0) }) continue
            writing++
            val written = app.cache.groups(s.id, Kind.MOVIE)!!.indices.count { app.cache.hasItems(s.id, Kind.MOVIE, it) }
            assertTrue("some categories are in ($written)", written in 1..29)
            assertEquals("each with its count", written, app.cache.groups(s.id, Kind.MOVIE)!!.count { it.count >= 0 })
            assertFalse("the list is sorted and gone", app.cache.file(s.id, "xt-whole-movie.json").exists())
            assertEquals(30 - written, xt.indexWhole(s, Kind.MOVIE, app.env).getOrNull())
            assertEquals(listOf(""), panel.lists("get_vod_streams"))
            assertEquals(expected, movieCatalog(app.cache, s.id))
            break
        }
        assertEquals("a pass was cut while writing", 1, writing)
    }

    @Test fun aKeptListIsSortedAgainForOtherCategoriesAndAskedForAgainAfterADay() {
        val app = TestApp()
        val panel = Panel(app.http)
        val s = source()
        assertTrue(xt.sync(s, app.env, quiet).isOk)
        fun interrupted() {
            Thread.currentThread().interrupt()
            try {
                xt.indexWhole(s, Kind.MOVIE, app.env)
            } catch (e: InterruptedException) {
                // The pass gave way before its first row.
            } finally {
                Thread.interrupted()
            }
        }
        // The version before sorted into one folder for every kind; a pass of it that was killed
        // left the folder behind, and a pass that starts clean takes it away.
        val leftover = app.cache.file(s.id, "xt-spill")
        assertTrue(leftover.mkdirs())
        File(leftover, "0").writeText("{}\n")
        interrupted()
        assertFalse(leftover.exists())
        val list = app.cache.file(s.id, "xt-whole-movie.json")
        assertTrue(list.isFile)
        assertEquals(listOf(""), panel.lists("get_vod_streams"))

        // A sync that finds the account as it was leaves the catalog its time: the list, which
        // came in after that, still serves.
        assertTrue(xt.sync(s, app.env, quiet).isOk)
        interrupted()
        assertEquals(listOf(""), panel.lists("get_vod_streams"))

        // A minute later a sync brings a category the panel has added, with a title in it. The
        // kept list is from before that category: sorted now, it would leave it marked as
        // holding nothing, and no later pass comes for it. The panel is asked again.
        assertTrue(list.setLastModified(list.lastModified() - 60_000))
        panel.categories.getValue(Kind.MOVIE).add(0, "13" to "New Arrivals")
        panel.rows.getValue(Kind.MOVIE).add(Row(305, "Fresh Title", listOf("13"), added = 1_700_000_400))
        assertTrue(xt.sync(s, app.env, quiet).isOk)
        assertTrue("a provider side file: the sync leaves it", list.isFile)
        assertEquals(3, xt.indexWhole(s, Kind.MOVIE, app.env).getOrNull())
        assertEquals(listOf("", ""), panel.lists("get_vod_streams"))
        assertEquals(listOf(1, 2, 1, -1), app.cache.groups(s.id, Kind.MOVIE)!!.map { it.count })
        assertEquals(listOf(null, null, null, true), app.cache.groups(s.id, Kind.MOVIE)!!.map { it.wholeEmpty })
        assertEquals(listOf("305"), app.cache.items(s.id, Kind.MOVIE, 0)!!.map { it.id })
        assertFalse(list.exists())

        // A list kept for over a day is not sorted: the panel is asked again.
        val series = app.cache.file(s.id, "xt-whole-series.json")
        Thread.currentThread().interrupt()
        try {
            xt.indexWhole(s, Kind.SERIES, app.env)
        } catch (e: InterruptedException) {
            // as above
        } finally {
            Thread.interrupted()
        }
        assertTrue(series.setLastModified(System.currentTimeMillis() - 25 * 3600 * 1000L))
        panel.rows.getValue(Kind.SERIES).add(Row(403, "Newer Show", listOf("20")))
        assertEquals(2, xt.indexWhole(s, Kind.SERIES, app.env).getOrNull())
        assertEquals(listOf("", ""), panel.lists("get_series"))
        assertEquals(listOf("401", "403"), app.cache.items(s.id, Kind.SERIES, 0)!!.map { it.id })

        // A kept list that does not read fails the pass and is gone: the next pass asks again.
        val live = app.cache.file(s.id, "xt-whole-live.json")
        live.writeText("[{\"stream_id\":101,\"name\":\"BBC One\",\"category_id\":\"1\"},{\"stream_id\":")
        assertEquals(ErrorCode.FORMAT, ProviderFakes.code(xt.indexWhole(s, Kind.LIVE, app.env)))
        assertFalse(live.exists())
        assertFalse(app.cache.hasItems(s.id, Kind.LIVE, 0))
        assertEquals(emptyList<String>(), panel.lists("get_live_streams"))
        assertEquals(2, xt.indexWhole(s, Kind.LIVE, app.env).getOrNull())
        assertEquals(listOf(""), panel.lists("get_live_streams"))
    }

    /** One request for every live channel leaves each category as its own request would. */
    @Test fun theWholeLiveListFillsTheCategoriesAsTheirOwnAnswersWould() {
        val whole = TestApp()
        val each = TestApp()
        val s = source()
        for (app in listOf(whole, each)) {
            Panel(app.http)
            assertTrue(xt.sync(s, app.env, quiet).isOk)
        }
        assertEquals(2, xt.indexWhole(s, Kind.LIVE, whole.env).getOrNull())
        assertEquals(listOf(""), whole.http.calls.filter { queryParam(it.url, "action") == "get_live_streams" }.map { queryParam(it.url, "category_id") })
        for (g in 0..2) assertTrue(xt.loadGroup(s, Kind.LIVE, g, each.env).isOk)

        for (g in 0..1) assertEquals("category $g", each.cache.items(s.id, Kind.LIVE, g), whole.cache.items(s.id, Kind.LIVE, g))
        assertEquals("numbered within the category", listOf(1, 2, 3), whole.cache.items(s.id, Kind.LIVE, 0)!!.map { (it as Channel).num })
        assertEquals(listOf(1, 2, 3), whole.cache.items(s.id, Kind.LIVE, 1)!!.map { (it as Channel).num })
        assertEquals(listOf("201", "102", "202"), whole.cache.items(s.id, Kind.LIVE, 1)!!.map { it.id })
        // The category the list has nothing for is marked, not written: opening it still asks.
        assertEquals(listOf(3, 3, -1), whole.cache.groups(s.id, Kind.LIVE)!!.map { it.count })
        assertEquals(true, whole.cache.groups(s.id, Kind.LIVE)!![2].wholeEmpty)
        assertEquals(listOf(0, 1), whole.cache.findByIds(s.id, Kind.LIVE, listOf("102", "202")).map { it.groupIndex })
    }

    /** Numbers of the panel's own all stay, also those of the first channels, which happen to be their places in the list. */
    @Test fun aPanelsOwnChannelNumbersStay() {
        val app = TestApp()
        val panel = Panel(app.http)
        val own = listOf(1, 2, 3, 4, 5, 50, 0)
        panel.rows[Kind.LIVE] = ArrayList(own.mapIndexed { i, n -> Row(600 + i, "Channel $i", listOf(if (i < 2) "1" else "2"), num = n) })
        val s = source()
        assertTrue(xt.sync(s, app.env, quiet).isOk)
        assertEquals(2, xt.indexWhole(s, Kind.LIVE, app.env).getOrNull())
        assertEquals(own, (0..1).flatMap { g -> app.cache.items(s.id, Kind.LIVE, g)!!.map { (it as Channel).num } })
    }

    // ---- what a bad day must not leave behind --------------------------------------------------

    /** Runs the background index to its end. */
    private suspend fun index(app: TestApp) {
        var now = System.currentTimeMillis()
        val idx = XtreamIndexer(app.catalog, app.store, app.cache, clock = { now })
        idx.plan()
        var steps = 0
        while (idx.active && steps++ < 60) {
            idx.step()
            now += 31_000
        }
        assertFalse(idx.active)
    }

    private suspend fun syncAndIndex(app: TestApp, s: Source) {
        assertTrue(app.catalog.sync(s.id, force = true).isOk)
        index(app)
    }

    private fun found(app: TestApp, s: Source, kind: String, vararg ids: String): List<String> = app.cache.findByIds(s.id, kind, ids.toList()).map { it.item.id }

    /** Movies dropped with their categories come back into search once the panel has them again. */
    @Test fun moviesComeBackAfterABadDay() = runBlocking {
        val days = mapOf<String, (TestApp, Panel, Source) -> Unit>(
            "no movies at all" to { app, panel, s ->
                panel.bodies["get_vod_categories"] = "[]"
                panel.bodies["get_vod_streams"] = "[]"
                runBlocking { syncAndIndex(app, s) }
                assertEquals(emptyList<Group>(), app.cache.groups(s.id, Kind.MOVIE))
                panel.bodies.clear()
            },
            "categories numbered anew" to { _, panel, _ ->
                panel.categories[Kind.MOVIE] = ArrayList(panel.categories.getValue(Kind.MOVIE).map { "9" + it.first to it.second })
                panel.rows[Kind.MOVIE] = ArrayList(panel.rows.getValue(Kind.MOVIE).map { Row(it.id, it.name, it.cats.map { c -> "9$c" }, added = it.added) })
            },
            "a group list cut short" to { app, _, s -> app.cache.file(s.id, "movie-groups.json").let { it.writeText(it.readText().take(60)) } },
        )
        for ((day, happens) in days) {
            val app = TestApp()
            val panel = Panel(app.http)
            val s = source()
            app.store.saveSource(s)
            syncAndIndex(app, s)
            assertEquals(day, listOf("301", "302"), found(app, s, Kind.MOVIE, "301", "302"))
            happens(app, panel, s)
            syncAndIndex(app, s)
            assertEquals(day, listOf("301", "302"), found(app, s, Kind.MOVIE, "301", "302"))
            assertTrue(day, Kind.MOVIE in app.cache.meta(s.id)!!.wholeIndexed!!)
        }
    }

    /** A movie category the panel adds is filled by the index, as series and live ones are. */
    @Test fun aNewMovieCategoryIsFilled() = runBlocking {
        val app = TestApp()
        val panel = Panel(app.http)
        val s = source()
        app.store.saveSource(s)
        syncAndIndex(app, s)
        panel.categories.getValue(Kind.MOVIE).add("13" to "New Shelf")
        panel.rows.getValue(Kind.MOVIE).add(Row(999, "Brand New Film", listOf("13"), added = 1_800_000_000))
        syncAndIndex(app, s)
        assertEquals(listOf("999"), found(app, s, Kind.MOVIE, "999"))
        assertEquals("999", app.cache.recent(s.id).movie.first().item.id)

        // One the version before left unfilled, with the list on record as sorted in: the same.
        panel.categories.getValue(Kind.MOVIE).add("14" to "Newer Shelf")
        panel.rows.getValue(Kind.MOVIE).add(Row(998, "Another New Film", listOf("14")))
        assertTrue(app.catalog.sync(s.id, force = true).isOk)
        assertTrue(app.cache.updateMeta(s.id) { it.copy(wholeIndexed = listOf(Kind.LIVE, Kind.SERIES, Kind.MOVIE)) })
        syncAndIndex(app, s)
        assertEquals(listOf("998"), found(app, s, Kind.MOVIE, "998"))
    }

    /** A category file a power cut left empty is no file: the next sync has the category fetched again. */
    @Test fun anEmptiedCategoryFileIsFetchedAgain() = runBlocking {
        for ((kind, id) in listOf(Kind.LIVE to "101", Kind.SERIES to "401", Kind.MOVIE to "301")) {
            val app = TestApp()
            Panel(app.http)
            val s = source()
            app.store.saveSource(s)
            syncAndIndex(app, s)
            app.cache.file(s.id, "$kind-g-0.json").writeText("")
            assertFalse(app.cache.hasItems(s.id, kind, 0))
            syncAndIndex(app, s)
            assertEquals(kind, listOf(id), found(app, s, kind, id))
            assertEquals(kind, 1, app.cache.readText(s.id, "search.txt").lines().count { it.startsWith("$kind\t$id\t0\t") })
        }
    }

    /** `[]` or an account object in place of a whole list is a failed pass, not a sorted one. */
    @Test fun aListWithoutTitlesIsNoList() = runBlocking {
        for (body in listOf("[]", "{\"user_info\":{\"auth\":0}}", "")) {
            val app = TestApp()
            val panel = Panel(app.http)
            val s = source()
            app.store.saveSource(s)
            assertTrue(app.catalog.sync(s.id, force = true).isOk)
            panel.bodies["get_vod_streams"] = body
            index(app)
            assertEquals(listOf(Kind.LIVE, Kind.SERIES), app.cache.meta(s.id)!!.wholeIndexed)
            assertTrue(app.cache.groups(s.id, Kind.MOVIE)!!.all { it.wholeEmpty == null })
            // The next start asks again, and the panel is back.
            panel.bodies.clear()
            index(app)
            assertEquals(listOf("301"), found(app, s, Kind.MOVIE, "301"))
        }
    }

    /**
     * The live list fills the categories the Categories setting shows, as the category pass did:
     * the guide keeps listings for every channel on disk. A hidden category is fetched when opened.
     */
    @Test fun theLiveListLeavesHiddenCategoriesToBeOpened() {
        fun panel(app: TestApp): Panel = Panel(app.http).also {
            it.categories.getValue(Kind.LIVE).add("5" to "Ελληνικά")
            it.rows.getValue(Kind.LIVE).add(Row(501, "ERT1", listOf("5")))
            it.categories.getValue(Kind.MOVIE).add("15" to "Ελληνικές ταινίες")
            it.rows.getValue(Kind.MOVIE).add(Row(305, "Ταινία", listOf("15")))
        }
        val app = TestApp()
        val panel = panel(app)
        val s = source()
        assertTrue(xt.sync(s, app.env, quiet).isOk)
        assertEquals(2, xt.indexWhole(s, Kind.LIVE, app.env).getOrNull())
        val groups = app.cache.groups(s.id, Kind.LIVE)!!
        assertEquals(listOf(3, 3, -1, -1), groups.map { it.count })
        assertEquals("shown and empty is marked, hidden is left alone", listOf(null, null, true, null), groups.map { it.wholeEmpty })
        assertFalse(app.cache.hasItems(s.id, Kind.LIVE, 3))
        assertEquals(listOf(""), panel.lists("get_live_streams"))
        assertEquals(listOf("501"), xt.loadGroup(s, Kind.LIVE, 3, app.env).getOrNull()!!.map { it.id })
        // Movies and series come whole whatever the setting, as they always did.
        assertEquals(3, xt.indexWhole(s, Kind.MOVIE, app.env).getOrNull())
        assertEquals(listOf("305"), app.cache.items(s.id, Kind.MOVIE, 3)!!.map { it.id })

        // Every language shown: the live list brings them all.
        val other = TestApp()
        panel(other)
        other.store.setSetting("groupLanguage", "all")
        assertTrue(xt.sync(s, other.env, quiet).isOk)
        assertEquals(3, xt.indexWhole(s, Kind.LIVE, other.env).getOrNull())
        assertEquals(listOf("501"), other.cache.items(s.id, Kind.LIVE, 3)!!.map { it.id })
    }

    /**
     * A pass that gave way is taken up for the categories it was sorting into. A live category the
     * Categories setting shows only since was not one of them: taken up where the pass stood, it
     * would get the rows of the rest of the list and pass for fetched. (The setting changes it
     * here. A sync that renamed it would write the catalog, and the list is then asked for again.)
     */
    @Test fun aLivePassTakenUpAgainLeavesNoCategoryShort() {
        val s = source()
        var cut = 0
        for (attempt in 0 until 5) {
            val app = TestApp()
            val panel = Panel(app.http)
            val cats = panel.categories.getValue(Kind.LIVE)
            cats.clear()
            for (i in 0 until 9) cats.add("${10 + i}" to "Channels $i")
            cats.add("50" to "Ελληνικά")
            val rows = panel.rows.getValue(Kind.LIVE)
            rows.clear()
            for (i in 0 until 60_000) rows.add(Row(100_000 + i, "Channel $i of the list", listOf(if (i % 10 == 9) "50" else "${10 + i % 10}")))
            panel.bodies["get_live_streams"] = panel.list(Kind.LIVE)
            assertTrue(xt.sync(s, app.env, quiet).isOk)
            val spill = app.cache.file(s.id, "xt-spill-live")
            if (!cutPass(app, s, Kind.LIVE) { spill.list()?.isNotEmpty() == true }) continue
            if (!app.cache.file(s.id, "xt-whole-live.json").isFile) continue // cut after the sort
            cut++
            assertFalse(app.cache.hasItems(s.id, Kind.LIVE, 9))

            app.store.setSetting("groupLanguage", "all")
            assertEquals(10, xt.indexWhole(s, Kind.LIVE, app.env).getOrNull())
            assertEquals("every channel of the category shown since", 6000, app.cache.items(s.id, Kind.LIVE, 9)!!.size)
            assertEquals(List(9) { 6000 }, (0 until 9).map { app.cache.items(s.id, Kind.LIVE, it)!!.size })
            assertEquals("one request for the list in all", listOf(""), panel.lists("get_live_streams"))
            break
        }
        assertEquals("a pass was cut while sorting", 1, cut)
    }

    /**
     * The live category pass stays on record through a sync only while it has nothing left to ask
     * for. A category the Categories setting shows since the pass (or one whose request failed)
     * has no file: the sync takes the record back, and the pass fetches it, as it did when every
     * sync started the pass again.
     */
    @Test fun aLiveCategoryShownSinceThePassIsFetchedAfterTheNextSync() = runBlocking {
        val app = TestApp()
        val panel = Panel(app.http)
        panel.categories.getValue(Kind.LIVE).add("5" to "Ελληνικά")
        panel.rows.getValue(Kind.LIVE).add(Row(501, "ERT1", listOf("5")))
        val s = source()
        app.store.saveSource(s)
        assertTrue(app.catalog.sync(s.id, force = true).isOk)
        var now = 1_000_000L
        val idx = XtreamIndexer(app.catalog, app.store, app.cache, clock = { now })
        suspend fun index() {
            idx.plan()
            var steps = 0
            while (idx.active && steps < 30) {
                idx.step()
                now += 31_000
                steps++
            }
            assertFalse(idx.active)
        }
        index()
        assertEquals(true, app.cache.meta(s.id)!!.liveIndexed)
        assertEquals(6, app.store.source(s.id)!!.counts.live)
        assertFalse("hidden: left to be opened", app.cache.hasItems(s.id, Kind.LIVE, 3))

        // Every shown category is in: a sync leaves the record, and nothing is asked.
        assertTrue(app.catalog.sync(s.id, force = true).isOk)
        assertEquals(true, app.cache.meta(s.id)!!.liveIndexed)

        app.store.setSetting("groupLanguage", "all")
        index()
        app.http.calls.clear()
        val generation = app.cache.generation(s.id)
        assertTrue(app.catalog.sync(s.id, force = true).isOk)
        assertNull(app.cache.meta(s.id)!!.liveIndexed)
        assertEquals("the count stands until the pass has the new one", 6, app.store.source(s.id)!!.counts.live)
        assertNotEquals(generation, app.cache.generation(s.id))
        index()
        assertEquals("the one category, not the list again", listOf("5"), panel.lists("get_live_streams"))
        assertEquals(listOf("501"), app.cache.items(s.id, Kind.LIVE, 3)!!.map { it.id })
        assertEquals(true, app.cache.meta(s.id)!!.liveIndexed)
        assertEquals(7, app.store.source(s.id)!!.counts.live)

        // And from then on a sync writes nothing again.
        val after = app.cache.generation(s.id)
        assertTrue(app.catalog.sync(s.id, force = true).isOk)
        assertEquals(after, app.cache.generation(s.id))
        assertEquals(true, app.cache.meta(s.id)!!.liveIndexed)
    }

    /** The background index asks for live channels once, then only for the categories that list left out. */
    @Test fun theIndexAsksForTheLiveChannelsOnce() = runBlocking {
        val app = TestApp()
        val panel = Panel(app.http)
        val s = source()
        app.store.saveSource(s)
        assertTrue(app.catalog.sync(s.id, force = true).isOk)
        var now = 1_000_000L
        val idx = XtreamIndexer(app.catalog, app.store, app.cache, clock = { now })
        idx.plan()
        assertTrue(idx.current!!.whole && idx.current!!.kind == Kind.LIVE)
        assertEquals(3000L, idx.current!!.idleMs)
        var steps = 0
        while (idx.active && steps < 30) {
            idx.step()
            now += 31_000
            steps++
        }
        assertFalse(idx.active)
        val meta = app.cache.meta(s.id)!!
        assertEquals(listOf(Kind.LIVE, Kind.SERIES, Kind.MOVIE), meta.wholeIndexed)
        assertEquals(true, meta.liveIndexed)
        // The whole list, then the one category it had nothing for: two requests, where every
        // category cost one before.
        assertEquals(listOf("", "3"), panel.lists("get_live_streams"))
        assertEquals(listOf(""), panel.lists("get_series"))
        assertEquals(listOf(""), panel.lists("get_vod_streams"))
        assertEquals(6, app.store.source(s.id)!!.counts.live)
        assertEquals(listOf(3, 3, 0), app.cache.groups(s.id, Kind.LIVE)!!.map { it.count })

        // The daily sync after it: four requests, and no pass has anything to ask.
        app.http.calls.clear()
        assertTrue(app.catalog.sync(s.id, force = true).isOk)
        idx.plan()
        assertFalse(idx.active)
        assertEquals(categoryRequests, panel.actions())
    }

    /**
     * A cache the version before left: the series and movie lists sorted in, every shown live
     * category fetched by its own request, no live list and no times on record. The first index of
     * this version asks for each list once and, finding the catalog as it is, writes no category.
     */
    @Test fun aCacheOfTheVersionBeforeIsGoneThroughOnce() = runBlocking {
        val app = TestApp()
        val panel = Panel(app.http)
        val s = source()
        app.store.saveSource(s)
        assertTrue(app.catalog.sync(s.id, force = true).isOk)
        for (kind in listOf(Kind.SERIES, Kind.MOVIE)) assertTrue(xt.indexWhole(s, kind, app.env).isOk)
        for (i in app.cache.groups(s.id, Kind.LIVE)!!.indices) assertTrue(xt.loadGroup(s, Kind.LIVE, i, app.env).isOk)
        assertTrue(app.cache.updateMeta(s.id) { it.copy(wholeIndexed = listOf(Kind.SERIES, Kind.MOVIE), seriesIndexed = "english", liveIndexed = true, counts = it.counts.with(Kind.LIVE, 6)) })
        val channels = app.cache.items(s.id, Kind.LIVE, 0)
        val before = files(app.cache, s.id).filterKeys { "-g-" in it || it == "search.txt" }

        app.http.calls.clear()
        assertTrue(app.catalog.sync(s.id, force = true).isOk)
        var now = System.currentTimeMillis()
        val idx = XtreamIndexer(app.catalog, app.store, app.cache, clock = { now })
        idx.plan()
        var steps = 0
        while (idx.active && steps < 30) {
            idx.step()
            now += 31_000
            steps++
        }
        assertFalse(idx.active)
        assertEquals("the sync's four requests and the lists", categoryRequests + listOf("get_live_streams", "get_series", "get_vod_streams"), panel.actions())
        assertEquals(before, files(app.cache, s.id).filterKeys { "-g-" in it || it == "search.txt" })
        val meta = app.cache.meta(s.id)!!
        assertEquals("the live list is on record", setOf(Kind.LIVE, Kind.SERIES, Kind.MOVIE), meta.wholeIndexed!!.toSet())
        assertEquals(true, meta.liveIndexed)
        assertEquals("english", meta.seriesIndexed)
        assertEquals(channels, app.cache.items(s.id, Kind.LIVE, 0))
        assertEquals(6, app.store.source(s.id)!!.counts.live)
    }

    // ---- titles that change at the panel -------------------------------------------------------

    /** Makes every whole list of the source as old as that. */
    private fun ageLists(app: TestApp, s: Source, hours: Int) {
        val at = System.currentTimeMillis() - hours * 3_600_000L
        assertTrue(app.cache.updateMeta(s.id) { m -> m.copy(wholeAt = Kind.catalog.associateWith { at }) })
    }

    private fun ids(app: TestApp, s: Source, kind: String, group: Int): List<String> = app.cache.items(s.id, kind, group)!!.map { it.id }

    /** What a cache holds that a person can see, for comparing two of them. */
    private fun seen(cache: Cache, id: String): List<String> = Kind.catalog.flatMap { kind ->
        val groups = cache.groups(id, kind)!!
        groups.map { it.toString() } + groups.indices.map { "$kind $it ${cache.items(id, kind, it)}" }
    } + cache.readText(id, "search.txt").lines().sorted() + cache.recent(id).toString()

    /**
     * The daily round: new titles come in, dropped ones go, a changed name and address follow, and
     * the catalog is what a first index of the panel makes. Only the categories that changed are written.
     */
    @Test fun aDayLaterTheListsAreGoneThroughAgain() = runBlocking {
        val app = TestApp()
        val panel = Panel(app.http)
        val s = source()
        app.store.saveSource(s)
        syncAndIndex(app, s)
        val done = app.store.source(s.id)!!
        assertTrue("the titles are from now", System.currentTimeMillis() / 1000 - done.titlesAt in 0..60)
        app.http.calls.clear()
        ageLists(app, s, 19)
        index(app)
        assertEquals("the same day: nothing is asked", emptyList<String>(), panel.actions())

        ageLists(app, s, 21)
        val sources = app.store.sourcesChanged.value
        app.cache.dir(s.id).listFiles()!!.filter { "-g-" in it.name }.forEach { assertTrue(it.setLastModified(1_600_000_000_000L)) }
        panel.rows.getValue(Kind.MOVIE).let { rows ->
            rows.removeAll { it.id == 303 }
            rows.add(0, Row(305, "Brand New Film", listOf("10"), added = 1_800_000_000))
        }
        panel.rows.getValue(Kind.SERIES).add(Row(403, "Brand New Show", listOf("21"), added = 1_800_000_000))
        panel.rows.getValue(Kind.LIVE).let { rows -> rows[0] = Row(101, "BBC One HD", listOf("1")) }
        index(app)
        assertEquals("one request per list", listOf("get_live_streams", "get_series", "get_vod_streams"), panel.actions())
        assertEquals(listOf("305", "301"), ids(app, s, Kind.MOVIE, 0))
        assertEquals(listOf("402", "403"), ids(app, s, Kind.SERIES, 1))
        assertEquals("BBC One HD", app.cache.items(s.id, Kind.LIVE, 0)!![0].name)
        assertEquals("305", app.cache.recent(s.id).movie.first().item.id)
        assertEquals(emptyList<String>(), found(app, s, Kind.MOVIE, "303"))
        assertEquals("the screens hear of it once", sources + 1, app.store.sourcesChanged.value)
        assertEquals(7, app.store.source(s.id)!!.counts.live + app.store.source(s.id)!!.counts.series - 2)
        val written = app.cache.dir(s.id).listFiles()!!.filter { "-g-" in it.name && it.lastModified() != 1_600_000_000_000L }.map { it.name }
        assertEquals(setOf("movie-g-0.json", "series-g-1.json", "live-g-0.json"), written.toSet())
        assertEquals("the sync's own time stands", app.cache.meta(s.id)!!.syncedAt, Cache(app.cache.root).meta(s.id)!!.syncedAt)

        // The same panel met for the first time.
        val fresh = TestApp()
        Panel(fresh.http).let { it.rows.putAll(panel.rows) }
        fresh.store.saveSource(s)
        syncAndIndex(fresh, s)
        assertEquals(seen(fresh.cache, s.id), seen(app.cache, s.id))

        // Nothing more that day, and after a start neither.
        app.http.calls.clear()
        index(app)
        assertEquals(emptyList<String>(), panel.actions())

        // A round that finds everything as it was writes no category and tells no screen.
        ageLists(app, s, 21)
        val before = files(app.cache, s.id).filterKeys { it != "meta.json" }
        index(app)
        assertEquals(before, files(app.cache, s.id).filterKeys { it != "meta.json" })
        assertEquals(sources + 1, app.store.sourcesChanged.value)
    }

    /** Refresh has the lists asked for again at once, a plain sync does not, and the app may be closed in between. */
    @Test fun refreshAsksForTheListsAgain() = runBlocking {
        val app = TestApp()
        val panel = Panel(app.http)
        val s = source()
        app.store.saveSource(s)
        syncAndIndex(app, s)
        panel.rows.getValue(Kind.MOVIE).add(Row(305, "Brand New Film", listOf("10"), added = 1_800_000_000))
        app.http.calls.clear()
        syncAndIndex(app, s)
        assertEquals(categoryRequests, panel.actions())

        val at = app.store.source(s.id)!!.titlesAt
        assertTrue(app.catalog.refresh(s.id).isOk)
        assertEquals("the titles are not said to be newer before they are", at, app.store.source(s.id)!!.titlesAt)
        val idx = XtreamIndexer(app.catalog, app.store, Cache(app.cache.root))
        idx.plan()
        assertTrue(idx.current!!.whole)
        assertEquals("without the daily round's wait", 3000L, idx.current!!.idleMs)
        app.http.calls.clear()
        index(app)
        assertEquals(listOf("get_live_streams", "get_series", "get_vod_streams"), panel.actions())
        assertEquals(listOf("305"), found(app, s, Kind.MOVIE, "305"))
    }

    /** An app that stays open for days goes through the lists when they come due, once it is idle, and not while something plays. */
    @Test fun aListThatComesDueWhileTheAppIsOpenIsAskedFor() = runBlocking(Dispatchers.Default) {
        val app = TestApp()
        val panel = Panel(app.http)
        val s = source()
        app.store.saveSource(s)
        syncAndIndex(app, s)
        val now = AtomicLong(System.currentTimeMillis())
        val idle = AtomicLong(0)
        val idx = XtreamIndexer(app.catalog, app.store, app.cache, idleFor = { idle.get() }, clock = { now.get() }, tickMs = 5)
        app.http.calls.clear()
        val job = launch { idx.run() }
        delay(100)
        assertFalse(idx.active)
        now.addAndGet(21 * 3_600_000L)
        withTimeout(5000) { while (!idx.active) delay(5) }
        delay(100)
        assertEquals("something plays", emptyList<String>(), panel.actions())
        idle.set(Long.MAX_VALUE)
        withTimeout(5000) { while (idx.active || panel.actions().size < 3) delay(5) }
        job.cancelAndJoin()
        assertEquals(listOf("get_live_streams", "get_series", "get_vod_streams"), panel.actions())
    }

    /** `n` movies in each of ten categories, the way a large account has them. */
    private fun shelves(panel: Panel, n: Int) {
        panel.categories[Kind.MOVIE] = ArrayList((0 until 10).map { "${100 + it}" to "Movies $it" })
        panel.rows[Kind.MOVIE] = ArrayList((0 until n * 10).map { Row(1000 + it, "Movie $it", listOf("${100 + it % 10}"), added = 1_700_000_000L + it) })
    }

    /**
     * An answer that is empty, refused, cut off, capped or far too short takes nothing away; what
     * it has more of still comes in where a category loses nothing by it.
     */
    @Test fun aListInTroubleTakesNothingAway() = runBlocking {
        val bad = mapOf<String, (Panel) -> Unit>(
            "empty" to { it.bodies["get_vod_streams"] = "[]" },
            "an account object" to { it.bodies["get_vod_streams"] = "{\"user_info\":{\"auth\":0}}" },
            "a web page" to { it.loggedOut.add("get_vod_streams") },
            "cut off" to { it.bodies["get_vod_streams"] = it.list(Kind.MOVIE).dropLast(200) },
            "a third of it" to { p -> p.rows[Kind.MOVIE] = ArrayList(p.rows.getValue(Kind.MOVIE).take(171)) },
            "capped at a round number" to { p -> p.cap(ArrayList(p.rows.getValue(Kind.MOVIE).drop(10).take(1000))) },
            "whole categories missing" to { p -> p.rows.getValue(Kind.MOVIE).removeAll { it.cats[0] in listOf("100", "101", "102") } },
        )
        for ((what, spoil) in bad) {
            val app = TestApp()
            val panel = Panel(app.http)
            shelves(panel, if (what.startsWith("capped")) 101 else 51)
            val s = source()
            app.store.saveSource(s)
            syncAndIndex(app, s)
            val before = seen(app.cache, s.id)
            val at = app.store.source(s.id)!!.titlesAt
            ageLists(app, s, 21)
            spoil(panel)
            app.http.calls.clear()
            index(app)
            assertEquals(what, before, seen(app.cache, s.id))
            assertEquals("$what: not up to date", listOf(Kind.MOVIE), app.cache.meta(s.id)!!.wholeUnsure)
            assertEquals(what, at, app.store.source(s.id)!!.titlesAt)
            assertTrue("$what: few categories are asked for", panel.lists("get_vod_streams").count { it.isNotEmpty() } <= 10)
            // The next start does not ask again before tomorrow.
            app.http.calls.clear()
            index(app)
            assertEquals(what, emptyList<String>(), panel.actions())
        }
    }

    /** A capped list still brings new titles to a category that keeps all it had. */
    @Test fun aCappedListAddsButTakesNothing() = runBlocking {
        val app = TestApp()
        val panel = Panel(app.http)
        shelves(panel, 101)
        val s = source()
        app.store.saveSource(s)
        syncAndIndex(app, s)
        ageLists(app, s, 21)
        // A thousand rows of 1,011: the first ten are new, and the last of each category are missing.
        val rows = panel.rows.getValue(Kind.MOVIE)
        val new = (0 until 10).map { Row(9000 + it, "Brand New Film $it", listOf("${100 + it}"), added = 1_800_000_000) }
        val old = rows.toList()
        rows.addAll(0, new)
        panel.cap(rows.take(1000))
        index(app)
        assertEquals("the category asked for by itself, or the list and what it lacks", List(10) { 102 }, (0..9).map { ids(app, s, Kind.MOVIE, it).size })
        assertEquals(10, found(app, s, Kind.MOVIE, *(9000..9009).map { "$it" }.toTypedArray()).size)

        // With no category answering by itself it comes to the same.
        ageLists(app, s, 21)
        val newer = Row(9100, "Newer Film", listOf("100"), added = 1_800_000_001)
        panel.cap((listOf(newer) + new + old).take(1000), categories = false)
        index(app)
        assertEquals("9100", ids(app, s, Kind.MOVIE, 0)[0])
        assertEquals(listOf(103) + List(9) { 102 }, (0..9).map { ids(app, s, Kind.MOVIE, it).size })
        assertEquals(103, ids(app, s, Kind.MOVIE, 0).toSet().size)
    }

    /** A provider that dropped far over a tenth of its titles is followed all the same: its categories say so one by one. */
    @Test fun aLargeClearOutIsFollowed() = runBlocking {
        val app = TestApp()
        val panel = Panel(app.http)
        shelves(panel, 51)
        val s = source()
        app.store.saveSource(s)
        syncAndIndex(app, s)
        panel.rows.getValue(Kind.MOVIE).removeAll { it.id % 1000 >= 340 }
        ageLists(app, s, 21)
        index(app)
        assertEquals(List(10) { 34 }, (0..9).map { ids(app, s, Kind.MOVIE, it).size })
        ageLists(app, s, 21)
        index(app)
        assertEquals("the next list is full again", emptyList<String>(), app.cache.meta(s.id)!!.wholeUnsure.orEmpty())
    }

    /** A category that a full list would empty is asked for by itself, and its own answer counts. */
    @Test fun aCategoryTheListWouldEmptyIsAskedForItself() = runBlocking {
        for (gone in listOf(true, false)) {
            val app = TestApp()
            val panel = Panel(app.http)
            // Two small shelves beside the large ones, so the list as a whole stays full.
            shelves(panel, 51)
            panel.categories.getValue(Kind.MOVIE).add("200" to "Seasonal")
            val seasonal = (0 until 12).map { Row(5000 + it, "Holiday $it", listOf("200")) }
            panel.rows.getValue(Kind.MOVIE).addAll(seasonal)
            val s = source()
            app.store.saveSource(s)
            syncAndIndex(app, s)
            ageLists(app, s, 21)
            panel.rows.getValue(Kind.MOVIE).let { rows ->
                rows.removeAll(seasonal.toSet())
                rows.add(Row(4000, "Brand New Film", listOf("100")))
            }
            val list = panel.list(Kind.MOVIE)
            if (!gone) {
                // Missing from the whole list only.
                panel.rows.getValue(Kind.MOVIE).addAll(seasonal)
                app.http.on("action=get_vod_streams") { call -> HttpResult(200, if (queryParam(call.url, "category_id").isEmpty()) list else panel.list(Kind.MOVIE, queryParam(call.url, "category_id")), null) }
            }
            app.http.calls.clear()
            index(app)
            assertEquals(listOf("", "200"), panel.lists("get_vod_streams"))
            assertEquals(if (gone) 0 else 12, ids(app, s, Kind.MOVIE, 10).size)
            assertEquals(listOf("4000"), found(app, s, Kind.MOVIE, "4000"))
            assertEquals(emptyList<String>(), app.cache.meta(s.id)!!.wholeUnsure.orEmpty())
        }
    }

    /** A daily round that gives way or is cut by the app closing ends as one that was left alone. */
    @Test fun aRoundThatWasCutEndsTheSame() {
        fun changed(app: TestApp, s: Source): Panel {
            val panel = Panel(app.http)
            bigMovies(panel, 60_001)
            app.store.saveSource(s)
            runBlocking { syncAndIndex(app, s) }
            ageLists(app, s, 21)
            for (i in 0 until 300) panel.rows.getValue(Kind.MOVIE).add(Row(700_000 + i, "Newer movie $i", listOf("${100 + i % 5}"), added = 1_800_000_000L + i))
            panel.bodies["get_vod_streams"] = panel.list(Kind.MOVIE)
            app.http.calls.clear()
            return panel
        }
        val s = source()
        val control = TestApp()
        changed(control, s)
        assertEquals(5, xt.indexWhole(s, Kind.MOVIE, control.env).getOrNull())
        val expected = movieCatalog(control.cache, s.id)

        val stages = listOf<Pair<String, (TestApp) -> Boolean>>(
            "sorting" to { app -> app.cache.file(s.id, "xt-spill-movie").list()?.isNotEmpty() == true },
            "comparing" to { app -> app.cache.file(s.id, "xt-spill-movie").list()?.isNotEmpty() == true && !app.cache.file(s.id, "xt-whole-movie.json").exists() },
            "writing" to { app -> File(app.cache.root, "${s.id}~new").exists() },
        )
        for ((stage, reached) in stages) {
            val app = TestApp()
            val panel = changed(app, s)
            val cut = cutPass(app, s) { reached(app) }
            println("a round cut while $stage: $cut")
            assertEquals(5, if (cut) xt.indexWhole(s, Kind.MOVIE, app.env).getOrNull() else 5)
            assertEquals(stage, expected, movieCatalog(app.cache, s.id))
            assertEquals("one request in all", listOf(""), panel.lists("get_vod_streams"))
            assertFalse(File(app.cache.root, "${s.id}~new").exists())
            assertFalse(app.cache.file(s.id, "xt-spill-movie").exists())
        }
    }

    /** The round holds a category at a time, not the list: 60,000 movies that all changed. */
    @Test fun aRoundHoldsOneCategoryAtATime() {
        val app = TestApp()
        val panel = Panel(app.http)
        bigMovies(panel, 60_001)
        val s = source()
        app.store.saveSource(s)
        runBlocking { syncAndIndex(app, s) }
        ageLists(app, s, 21)
        val rows = panel.rows.getValue(Kind.MOVIE)
        for (i in rows.indices) rows[i] = Row(rows[i].id, rows[i].name + " again", rows[i].cats, added = rows[i].added)
        panel.bodies["get_vod_streams"] = panel.list(Kind.MOVIE)
        rows.clear()
        val heap = HeapPeak()
        val pass = thread { assertEquals(30, xt.indexWhole(s, Kind.MOVIE, app.env).getOrNull()) }
        // Now and then only: each look is two full collections.
        while (pass.isAlive) {
            heap.sample()
            pass.join(40)
        }
        println("XtreamSyncTest: 60,001 changed movies, ${heap.megabytes} MB held at most")
        // The list is 11 MB of JSON, and twice that as titles; the rows on their way to the spill files are 4 MB.
        assertTrue("held ${heap.megabytes} MB", heap.megabytes < 14)
        assertEquals("Movie 0 of the list again", app.cache.items(s.id, Kind.MOVIE, 0)!![0].name)
    }

    /** An opened category that is old is asked for again behind the list on screen. */
    @Test fun anOldCategoryIsAskedForAgainWhenOpened() = runBlocking {
        val app = TestApp()
        val panel = Panel(app.http)
        val s = source()
        app.store.saveSource(s)
        syncAndIndex(app, s)
        fun age(hours: Int) {
            app.cache.dir(s.id).listFiles()!!.filter { "-g-" in it.name }.forEach { assertTrue(it.setLastModified(System.currentTimeMillis() - hours * 3_600_000L)) }
        }
        app.http.calls.clear()
        age(13)
        panel.rows.getValue(Kind.MOVIE).add(Row(305, "Brand New Film", listOf("10"), added = 1_800_000_000))
        assertNull("the whole list came in within the half day", app.catalog.itemsAgain(s.id, Kind.MOVIE, 0))
        ageLists(app, s, 13)
        assertEquals("the kept list answers at once", 2, app.catalog.movies(s.id, 0).getOrNull()!!.size)
        assertEquals(emptyList<String>(), panel.actions())

        val sources = app.store.sourcesChanged.value
        val meta = app.cache.meta(s.id)!!
        assertEquals(3, app.catalog.itemsAgain(s.id, Kind.MOVIE, 0))
        assertEquals(listOf("10"), panel.lists("get_vod_streams"))
        assertEquals(listOf("301", "303", "305"), app.catalog.movies(s.id, 0).getOrNull()!!.map { it.id })
        assertEquals(3, app.cache.groups(s.id, Kind.MOVIE)!![0].count)
        assertEquals("305", app.cache.recent(s.id).movie.first().item.id)
        assertEquals("each title has one line", 1, app.cache.readText(s.id, "search.txt").lines().count { it.startsWith("movie\t301\t") })
        assertEquals("the screen that asked shows it: no other list loads", sources, app.store.sourcesChanged.value)
        assertEquals("what the passes recorded stands", meta.copy(counts = app.cache.meta(s.id)!!.counts), app.cache.meta(s.id))
        assertNull(app.catalog.itemsAgain(s.id, Kind.MOVIE, 0))
        assertEquals(1, panel.actions().size)

        // As it was: asked once, nothing written.
        val before = files(app.cache, s.id)
        repeat(2) { assertNull(app.catalog.itemsAgain(s.id, Kind.LIVE, 0)) }
        assertEquals(listOf("1"), panel.lists("get_live_streams"))
        assertEquals(before, files(app.cache, s.id))

        // Nothing, a login page, an error: the kept ones stand.
        for (body in listOf("[]", "<html></html>")) {
            panel.bodies["get_series"] = body
            assertNull(app.catalog.itemsAgain(s.id, Kind.SERIES, 0))
            assertEquals(listOf("401"), ids(app, s, Kind.SERIES, 0))
        }

        // A category nobody opened is not asked for here, nor one of a source that is gone.
        assertNull(app.catalog.itemsAgain(s.id, Kind.MOVIE, 2))
        assertNull(app.catalog.itemsAgain("nope", Kind.MOVIE, 0))
    }
}
