package com.philly.tsrustiptv.tv.debug

import com.philly.tsrustiptv.core.Cache
import com.philly.tsrustiptv.core.CatalogItem
import com.philly.tsrustiptv.core.DemoProvider
import com.philly.tsrustiptv.core.FakeHttp
import com.philly.tsrustiptv.core.Group
import com.philly.tsrustiptv.core.Kind
import com.philly.tsrustiptv.core.Movie
import com.philly.tsrustiptv.core.Outcome
import com.philly.tsrustiptv.core.Parental
import com.philly.tsrustiptv.core.ProviderEnv
import com.philly.tsrustiptv.core.Series
import com.philly.tsrustiptv.core.ServiceDetect
import com.philly.tsrustiptv.core.ServiceFacet
import com.philly.tsrustiptv.core.ServiceId
import com.philly.tsrustiptv.core.ServiceLanguage
import com.philly.tsrustiptv.core.ServiceMatch
import com.philly.tsrustiptv.core.Source
import com.philly.tsrustiptv.core.Store
import com.philly.tsrustiptv.core.StreamRequest
import com.philly.tsrustiptv.core.TitleRules
import com.philly.tsrustiptv.core.ref
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

/** The debug Streaming demo source (contract B sections 9 and 10): its catalog, art, streams, and how it is added. */
class StreamingDemoProviderTest {
    @get:Rule val tmp = TemporaryFolder()

    private val p = StreamingDemoProvider
    private val source = p.source

    private class Synced(val http: FakeHttp, val env: ProviderEnv, val cache: Cache)

    private fun synced(): Synced {
        val http = FakeHttp()
        val cache = Cache(tmp.newFolder())
        val env = ProviderEnv(http, cache, Store(tmp.newFolder(), async = false))
        val out = p.sync(source, env) { _, _, _ -> }
        assertTrue("sync answers Ok: $out", out is Outcome.Ok)
        return Synced(http, env, cache)
    }

    private fun Synced.groups(kind: String): List<Group> = cache.groups(source.id, kind) ?: error("no $kind groups cached")

    private fun Synced.items(kind: String): List<Pair<Group, List<CatalogItem>>> =
        groups(kind).map { g -> g to (cache.items(source.id, kind, g.index) ?: error("no items for ${g.name}")) }

    private fun <T> ok(o: Outcome<T>): T = (o as? Outcome.Ok<T>)?.data ?: error("not Ok: $o")

    private fun Synced.match(kind: String, g: Group): ServiceMatch? = ServiceDetect.category(g.raw, g.name, g.is4k, kind)

    // ---- the catalog ---------------------------------------------------------------------------

    @Test fun syncWritesMoviesAndSeriesAndAnEmptyLiveList() {
        val s = synced()
        assertEquals(emptyList<Group>(), s.groups(Kind.LIVE))
        val movies = s.items(Kind.MOVIE)
        val series = s.items(Kind.SERIES)
        assertTrue(movies.isNotEmpty() && series.isNotEmpty())
        for ((g, list) in movies + series) {
            assertEquals("count of ${g.name}", g.count, list.size)
            assertTrue("${g.name} has titles", list.isNotEmpty())
        }
        assertTrue(movies.all { (_, l) -> l.all { it is Movie } })
        assertTrue(series.all { (_, l) -> l.all { it is Series } })
        val meta = s.cache.meta(source.id)
        assertNotNull(meta)
        assertEquals(movies.sumOf { it.second.size }, meta!!.counts.movie)
        assertEquals(series.sumOf { it.second.size }, meta.counts.series)
    }

    @Test fun theProvidersDecoratedNamesArePassedThrough() {
        val s = synced()
        val raw = p.categoryNames
        assertEquals(raw.getValue(Kind.MOVIE).size, s.groups(Kind.MOVIE).size)
        // The cache cleans the superscript marks off the shown name and keeps them in raw (B 2).
        val dv = s.groups(Kind.MOVIE).first { it.raw?.startsWith("NETFLIX MOVIES ⁴ᴷ") == true }
        assertEquals("NETFLIX MOVIES", dv.name)
        assertEquals(true, dv.is4k)
    }

    @Test fun sameRunSameCatalog() {
        val a = synced().items(Kind.SERIES).flatMap { it.second }
        val b = synced().items(Kind.SERIES).flatMap { it.second }
        assertEquals(a, b)
    }

    @Test fun idsAreUniqueAndSomeTitlesAreListedTwice() {
        val s = synced()
        for (kind in listOf(Kind.MOVIE, Kind.SERIES)) {
            val all = s.items(kind).flatMap { it.second }
            assertEquals("ids unique in $kind", all.size, all.map { it.id }.toSet().size)
        }
        // The same title (same poster) under two ids in two categories, for the merge to fold.
        val posters = s.items(Kind.MOVIE).flatMap { (g, l) -> l.map { (it as Movie).poster to g.index } }
        val twice = posters.groupBy({ it.first }, { it.second }).filterValues { it.toSet().size > 1 }
        assertTrue("titles in two movie categories: ${twice.size}", twice.size >= 20)
    }

    // ---- detection (needs A2's ServiceDetect) --------------------------------------------------

    @Test fun categoriesFeedEveryServiceAndLookAlikesStayOut() {
        val s = synced()
        val counts = HashMap<ServiceId, Int>()
        val facets = HashMap<ServiceId, MutableSet<ServiceFacet>>()
        val unmatched = ArrayList<String>()
        for (kind in listOf(Kind.MOVIE, Kind.SERIES)) {
            for ((g, list) in s.items(kind)) {
                val m = s.match(kind, g)
                if (m == null) {
                    unmatched.add(g.raw ?: g.name)
                    continue
                }
                counts[m.service] = (counts[m.service] ?: 0) + list.size
                facets.getOrPut(m.service) { HashSet() }.addAll(m.facets.toList())
            }
        }
        assertEquals("every service has categories", ServiceId.entries.toSet(), counts.keys)
        assertEquals("only the look-alikes match nothing", setOf("PARAMOUNT PICTURES", "NORDIC SKY SHOWTIME"), unmatched.toSet())
        val disney = facets.getValue(ServiceId.entries.first { it.id == "disney-plus" })
        assertTrue("Disney+ has the four brands: $disney", disney.containsAll(ServiceFacet.BRANDS))
        val netflix = facets.getValue(ServiceId.entries.first { it.id == "netflix" })
        for (f in listOf(ServiceFacet.UHD, ServiceFacet.DOLBY_VISION, ServiceFacet.KIDS, ServiceFacet.DOCS, ServiceFacet.ANIME)) {
            assertTrue("Netflix has $f: $netflix", f in netflix)
        }
        // Showtime: 14 series and no movies, the few-titles state.
        val showtime = ServiceId.entries.first { it.id == "showtime" }
        val showtimeMovies = s.items(Kind.MOVIE).filter { (g, _) -> s.match(Kind.MOVIE, g)?.service == showtime }
        assertTrue(showtimeMovies.isEmpty())
        assertEquals(14, counts[showtime])
    }

    @Test fun theEnglishSettingHidesOnlyTheLanguageTaggedCategories() {
        val s = synced()
        val hidden = ArrayList<String>()
        for (kind in listOf(Kind.MOVIE, Kind.SERIES)) for ((g, list) in s.items(kind)) {
            val m = s.match(kind, g) ?: continue
            if (!ServiceLanguage.inEnglishScope(m.lang)) {
                hidden.add(g.name)
                continue
            }
            // Inside a shown category every title is English, so the rails are full.
            val input = ServiceDetect.input(g.raw, g.name)
            for (item in list) assertFalse("'${item.name}' in ${g.name}", ServiceLanguage.isNonEnglish(item.name, input))
        }
        assertEquals(setOf("[GE] NETFLIX", "VIAPLAY ÍSLANDS KVIKMYNDIR"), hidden.toSet())
    }

    // ---- parental -------------------------------------------------------------------------------

    /** The one category the name rule locks (ruling 23: an invented name, ordinary titles). */
    private val lockedName = "PEACOCK MOVIES (18+)"

    @Test fun oneCategoryOfOneServiceIsLockedByItsNameAndNothingElse() {
        val s = synced()
        val byName = ArrayList<String>()
        for (kind in listOf(Kind.MOVIE, Kind.SERIES)) for (g in s.groups(kind)) {
            if (Parental.isAdultGroup(g.name) || Parental.isAdultGroup(g.raw ?: g.name)) byName.add("$kind ${g.name}")
        }
        assertEquals("only one category has a name the rules lock", listOf("${Kind.MOVIE} $lockedName"), byName)

        val (g, list) = s.items(Kind.MOVIE).single { it.first.name == lockedName }
        val m = s.match(Kind.MOVIE, g) ?: error("$lockedName matches no service")
        assertEquals("peacock", m.service.id)
        assertTrue("the English setting shows it", ServiceLanguage.inEnglishScope(m.lang))
        assertEquals(6, list.size)
        // Its titles are its own: a title also listed in a shown category would stay unlocked there.
        val posters = list.map { (it as Movie).poster }.toSet()
        val elsewhere = s.items(Kind.MOVIE).filter { it.first.name != lockedName }.flatMap { (_, l) -> l.map { (it as Movie).poster } }
        assertEquals(emptySet<String>(), posters intersect elsewhere.toSet())
        // Nothing explicit: the titles are ordinary invented names, nothing the rules would flag.
        for (item in list) assertFalse(item.name, Parental.isAdultGroup(item.name))
    }

    @Test fun thePinLocksOrHidesThatCategoryOnly() {
        val s = synced()
        val store = Store(tmp.newFolder(), async = false)
        val parental = Parental(store)
        val all = listOf(Kind.MOVIE, Kind.SERIES).flatMap { k -> s.items(k).map { (g, l) -> Triple(k, g, l) } }
        fun locked() = all.flatMap { (k, g, l) -> l.filter { parental.isLocked(ref(source.id, k, it.id), g.name) }.map { g.name } }.toSet()

        assertEquals("controls off: nothing locked", emptySet<String>(), locked())
        parental.setPin("2580")
        store.setSetting("parentalMode", "ask")
        assertEquals(setOf(lockedName), locked())
        val (_, g, list) = all.single { it.second.name == lockedName }
        assertTrue(list.all { parental.needsPin(ref(source.id, Kind.MOVIE, it.id), g.name) })

        store.setSetting("parentalMode", "hide")
        for ((k, grp, l) in all) {
            val shown = parental.filterItems(l, source.id, k, grp.name)
            assertEquals(grp.name, if (grp.name == lockedName) 0 else l.size, shown.size)
        }
    }

    @Test fun everyOtherCategoryIsAsItWas() {
        val s = synced()
        val movies = s.items(Kind.MOVIE).filter { it.first.name != lockedName }
        val series = s.items(Kind.SERIES)
        // The catalog before the locked category came: 27 movie and 23 series categories holding
        // 277 and 293 listed copies.
        assertEquals(27, movies.size)
        assertEquals(23, series.size)
        assertEquals(277, movies.sumOf { it.second.size })
        assertEquals(293, series.sumOf { it.second.size })
        // It is the last movie category, so every other group keeps its index and its ids.
        assertEquals(lockedName, s.groups(Kind.MOVIE).last().name)
    }

    // ---- art -----------------------------------------------------------------------------------

    @Test fun postersAndBackdropsAreDrawnAndNamedLikeTheirPoster() {
        val s = synced()
        val poster = Regex("""tsrdemo://poster/([a-z+-]+)/(\d+)""")
        for (kind in listOf(Kind.MOVIE, Kind.SERIES)) {
            for ((_, list) in s.items(kind)) for (item in list) {
                val (url, name) = when (item) {
                    is Movie -> item.poster to item.name
                    is Series -> item.poster to item.name
                    else -> error("unexpected $item")
                }
                val m = poster.matchEntire(url) ?: error("poster $url")
                val drawn = DemoTitles.name(m.groupValues[1], m.groupValues[2].toInt())
                assertTrue(
                    "'$name' is the poster's '$drawn', at most with a tag the title rules strip",
                    name == drawn || name == "EN - $drawn" || Regex("""\Q$drawn\E \(\d{4}\)""").matches(name),
                )
                // The card shows the cleaned name, so it must read exactly what the poster reads.
                assertEquals("cleaned '$name'", drawn, TitleRules.name(name).display)
            }
        }
        val movie = s.items(Kind.MOVIE).first().second.first() as Movie
        val info = ok(p.movieInfo(source, movie.id, s.env))
        assertTrue(info.backdrop, info.backdrop.startsWith("tsrdemo://backdrop/"))
        assertEquals(movie.poster.replace("/poster/", "/backdrop/"), info.backdrop)
        assertEquals(movie.year, info.year)
        assertEquals(movie.rating, info.rating)
        assertTrue(info.plot.isNotBlank())
        val show = s.items(Kind.SERIES).first().second.first() as Series
        val sInfo = ok(p.seriesInfo(source, show.id, s.env))
        assertEquals(show.poster.replace("/poster/", "/backdrop/"), sInfo.backdrop)
        assertEquals(2, sInfo.seasons.size)
        assertTrue(sInfo.seasons.all { it.episodes.isNotEmpty() })
    }

    // ---- no network, demo streams only -----------------------------------------------------------

    @Test fun noRequestAndOnlyTheBuiltInDemoStreams() {
        val s = synced()
        val allowed = DemoProvider.onDemandStreams.toSet()
        val urls = ArrayList<String>()
        for ((_, list) in s.items(Kind.MOVIE)) for (m in list) {
            m as Movie
            urls.add(m.url ?: "")
            urls.add(ok(p.streamUrl(source, StreamRequest(Kind.MOVIE, m), s.env)).url)
            ok(p.movieInfo(source, m.id, s.env))
        }
        for ((_, list) in s.items(Kind.SERIES)) for (show in list) {
            val info = ok(p.seriesInfo(source, show.id, s.env))
            for (e in info.seasons.flatMap { it.episodes }) {
                urls.add(e.url ?: "")
                urls.add(ok(p.streamUrl(source, StreamRequest(Kind.EPISODE, e), s.env)).url)
            }
        }
        assertTrue(urls.isNotEmpty())
        assertEquals("only the built-in Demo's public test streams", emptySet<String>(), urls.toSet() - allowed)
        assertEquals("no request through sync, details and streams", emptyList<FakeHttp.Call>(), s.http.calls)
        assertTrue(p.streamUrlIsLocal)
        assertEquals(Outcome.Ok(null), p.account(source, s.env))
    }

    @Test fun unknownIdsAreNotFound() {
        val s = synced()
        for (id in listOf("", "sdm", "sdm.netflix.1", "sdm.netflix.x.0", "sdm.hulu.1.0", "sds.netflix.1.0", "sdm.netflix.1.999")) {
            assertTrue("movie '$id'", p.movieInfo(source, id, s.env) is Outcome.Err)
        }
        assertTrue(p.seriesInfo(source, "sdm.netflix.1.0", s.env) is Outcome.Err)
        val off = Movie(id = "x", url = "https://example.invalid/a.m3u8")
        assertTrue("an address that is not a demo stream is refused", p.streamUrl(source, StreamRequest(Kind.MOVIE, off), s.env) is Outcome.Err)
    }

    // ---- how it is added -----------------------------------------------------------------------

    @Test fun theMarkerFileAddsTheSourceOnceAndGoes() {
        val files = tmp.newFolder()
        val store = Store(tmp.newFolder(), async = false)
        DebugSources.onLaunch(null, files, store)
        assertNull("nothing asked, nothing added", store.source("sdemo"))

        val marker = File(files, "streaming-demo").apply { writeText("") }
        DebugSources.onLaunch(null, files, store)
        val added = store.source("sdemo")
        assertEquals(Source(id = "sdemo", type = "streaming-demo", name = "Streaming demo"), added)
        assertEquals("unsynced, so the start-up refresh syncs it", 0L, added!!.lastSync)
        assertFalse("the marker is used up", marker.exists())

        // An existing source is left alone.
        store.updateSource("sdemo") { it.copy(name = "Renamed", lastSync = 42) }
        marker.writeText("")
        DebugSources.onLaunch(null, files, store)
        assertEquals("Renamed", store.source("sdemo")!!.name)
        assertEquals(1, store.sources().count { it.id == "sdemo" })
    }

    @Test fun theDebugBuildRegistersTheType() {
        assertEquals(mapOf("streaming-demo" to StreamingDemoProvider), DebugSources.providers)
    }
}
