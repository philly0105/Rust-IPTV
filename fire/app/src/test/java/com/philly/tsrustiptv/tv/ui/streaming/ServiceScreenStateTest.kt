package com.philly.tsrustiptv.tv.ui.streaming

import com.philly.tsrustiptv.core.CatalogItem
import com.philly.tsrustiptv.core.IndexStatus
import com.philly.tsrustiptv.core.Kind
import com.philly.tsrustiptv.core.RailCounts
import com.philly.tsrustiptv.core.RailInfo
import com.philly.tsrustiptv.core.SavedTitle
import com.philly.tsrustiptv.core.ServiceId
import com.philly.tsrustiptv.core.ServiceRails
import com.philly.tsrustiptv.core.ServiceRows
import com.philly.tsrustiptv.core.StreamingQueries
import com.philly.tsrustiptv.core.StreamingTitle
import com.philly.tsrustiptv.core.TitleCopy
import com.philly.tsrustiptv.core.TitlePage
import com.philly.tsrustiptv.core.Wall
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** A service page's read (ServiceScreenState): its two steps on a first load, the kept read, the read ahead. */
class ServiceScreenStateTest {
    /**
     * An index with four catalogue rails of three titles each and no saved entries. With `holdAt`
     * set, the page query of that number (counted from 1) waits for `gate`, and `reached` says it
     * has been asked.
     */
    private class FakeIndex(private val service: ServiceId, var pending: Boolean = false) : StreamingQueries {
        override val status = MutableStateFlow(IndexStatus(generation = 1, ready = true))
        var holdAt = 0
        var gate = CompletableDeferred<Unit>()
        var reached = CompletableDeferred<Unit>()
        var pages = 0
        var queries = 0

        private val specs = ServiceRows.rails(service, RailCounts(datedMovies = 40, datedSeries = 40, rated = 40, facets = emptyMap()))

        private fun title(rail: String, n: Int) = StreamingTitle(
            service, Kind.MOVIE, "$rail-$n", "Title $n", "2020", "", "", 0, null, false,
            TitleCopy("s", Kind.MOVIE, "$rail-$n", "g", 0, "Group"), 1,
        )

        override suspend fun wall(): Wall = Wall(emptyList(), pending = false)

        override suspend fun rails(service: ServiceId): ServiceRails {
            queries++
            return ServiceRails(service, specs.map { RailInfo(it, 40) }, movies = 40, series = 40, pending = pending, empty = false)
        }

        override suspend fun page(service: ServiceId, rail: String, from: Int, limit: Int): TitlePage {
            queries++
            pages++
            if (pages == holdAt) {
                reached.complete(Unit)
                gate.await()
            }
            return TitlePage(List(3) { title(rail, it) }, null)
        }

        override suspend fun continueWatching(service: ServiceId, limit: Int): List<SavedTitle> = emptyList<SavedTitle>().also { queries++ }

        override suspend fun myList(service: ServiceId, limit: Int): List<SavedTitle> = emptyList<SavedTitle>().also { queries++ }

        override suspend fun featured(service: ServiceId): List<StreamingTitle> = listOf(title("featured", 0)).also { queries++ }

        override suspend fun servicesOf(ref: String): List<ServiceId> = emptyList()

        override suspend fun resolve(copy: TitleCopy): CatalogItem? = null
    }

    @Test fun aFirstLoadShowsTheOpeningRowsBeforeItHasReadTheRest() = runBlocking {
        val service = ServiceId.NETFLIX
        val index = FakeIndex(service).apply { holdAt = 4 }
        val state = ServiceScreenState(service)
        val stamp = Any()
        val load = launch { state.load(index, stamp) }
        index.reached.await()
        // The fourth rail has not answered: the featured title and the first three rails are on screen.
        assertTrue(state.loaded)
        assertEquals(ServicePhase.READY, state.phase)
        assertNotNull(state.featured.title)
        assertEquals(3, state.rails.size)
        // Half a read is never kept.
        assertFalse(ServiceScreenState(service).restore(stamp))
        val first = state.rails.toList()

        index.gate.complete(Unit)
        load.join()
        assertEquals(4, state.rails.size)
        // The rails already on screen stay the same objects, so their place and focus are kept.
        assertEquals(first, state.rails.take(3))
        val again = ServiceScreenState(service)
        assertTrue(again.restore(stamp))
        assertEquals(state.rails.map { it.rowId }, again.rails.map { it.rowId })
    }

    @Test fun aReloadShowsNothingUntilItIsWhole() = runBlocking {
        val service = ServiceId.HULU
        val index = FakeIndex(service)
        val state = ServiceScreenState(service)
        state.load(index, Any())
        assertEquals(4, state.rails.size)

        index.pages = 0
        index.holdAt = 4
        val load = launch { state.load(index, Any()) }
        index.reached.await()
        // Its first three rows alone would have taken the fourth rail from under the focus.
        assertEquals(4, state.rails.size)
        index.gate.complete(Unit)
        load.join()
        assertEquals(4, state.rails.size)
    }

    @Test fun aReadAheadIsShownUnderItsStampOnly() = runBlocking {
        val service = ServiceId.PEACOCK
        val index = FakeIndex(service)
        val stamp = serviceStamp(generation = 7, unlocked = false, storeStamp = 3L, numberAllowed = true)
        ServiceScreenState.warm(index, service, stamp, numbers = true)

        val other = ServiceScreenState(service)
        assertFalse(other.restore(serviceStamp(generation = 7, unlocked = true, storeStamp = 3L, numberAllowed = true)))
        assertFalse(other.loaded)

        val state = ServiceScreenState(service)
        assertTrue(state.restore(serviceStamp(generation = 7, unlocked = false, storeStamp = 3L, numberAllowed = true)))
        assertTrue(state.loaded)
        assertEquals(4, state.rails.size)
        assertNotNull(state.featured.title)

        // Kept already: reading ahead again under the same stamp asks the index nothing.
        val before = index.queries
        ServiceScreenState.warm(index, service, stamp, numbers = true)
        assertEquals(before, index.queries)
    }

    @Test fun moreComingIsAskedAgainOnItsOwn() = runBlocking {
        val service = ServiceId.SHOWTIME
        val index = FakeIndex(service, pending = true)
        val state = ServiceScreenState(service)
        state.load(index, Any())
        assertTrue(state.partial)

        index.pending = false
        val before = index.queries
        state.refreshPartial(index)
        assertFalse(state.partial)
        assertEquals(before + 1, index.queries)
    }
}
