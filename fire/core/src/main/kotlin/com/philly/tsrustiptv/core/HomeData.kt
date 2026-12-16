// What Home and Library read off the main thread (home area), a port of
// roku/app/components/lib/HomeData.brs. Store lists hold refs and short names only, so each ref is
// looked up in its source's cached catalog: the group the entry remembers (`g`) when it has one,
// else through search.txt (Catalog.itemsByRef). Episodes resolve through the series' cached info,
// and Recently added comes from recent.json. File reads only: no provider requests.
package com.philly.tsrustiptv.core

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** A Store entry to resolve. `restore`: rebuild the title from its saved name when the catalog dropped it. */
data class HomeEntry(val entry: Entry, val restore: Boolean = false)

/**
 * The catalog entry behind a ref. Live, movie and series refs have `item`. An episode ref has its
 * `seriesId`, the resolved `series` (or null), and, when the series info is cached, the `episode`,
 * its `season`, the season's episodes in `list` and its `index` there.
 */
data class HomeRes(
    val ref: String,
    val kind: String,
    val sourceId: String,
    val id: String,
    val groupIndex: Int? = null,
    val group: String = "",
    val item: CatalogItem? = null,
    val episode: Episode? = null,
    val seriesId: String = "",
    val series: Series? = null,
    val season: Int = 0,
    val list: List<Episode> = emptyList(),
    val index: Int = -1,
    /** The series was rebuilt from the saved entry: its info must be fetched before Resume works. */
    val needsInfo: Boolean = false,
)

/** An entry and what it resolved to (null when the item is gone). */
class Resolved(val entry: Entry, val res: HomeRes?)

/** One Recently added title. */
data class RecentEntry(val sourceId: String, val groupIndex: Int, val group: String, val item: CatalogItem)

/** The resolver's answer: the lists by name, Recently added, and the sources without a catalog yet. */
class HomeLoad(
    val lists: Map<String, List<Resolved>> = emptyMap(),
    val recentMovies: List<RecentEntry> = emptyList(),
    val recentSeries: List<RecentEntry> = emptyList(),
    val missing: List<String> = emptyList(),
)

class HomeResolver(private val catalog: Catalog, private val cache: Cache) {

    /** What one run reads, memoised: group lists, group items, and the refs resolved so far. */
    private inner class Ctx {
        val groupLists = HashMap<String, List<Group>>()
        val groups = HashMap<String, Map<String, CatalogItem>>()
        val done = HashMap<String, HomeRes?>()

        fun groupName(sourceId: String, kind: String, groupIndex: Int): String =
            groupLists.getOrPut("$sourceId|$kind") { cache.groups(sourceId, kind) ?: emptyList() }.getOrNull(groupIndex)?.name ?: ""

        fun groupItems(sourceId: String, kind: String, groupIndex: Int): Map<String, CatalogItem> =
            groups.getOrPut("$sourceId|$kind|$groupIndex") { cache.items(sourceId, kind, groupIndex)?.associateBy { it.id } ?: emptyMap() }

        /** Resolves live, movie and series refs, each with the group index its entry remembers. */
        suspend fun resolveAll(wanted: List<Pair<String, Int?>>) {
            val rest = LinkedHashMap<Pair<String, String>, LinkedHashSet<String>>()
            for ((r, g) in wanted) {
                if (done.containsKey(r)) continue
                val p = parseRef(r)
                if (p == null || p.kind !in Kind.catalog) {
                    done[r] = null
                    continue
                }
                val item = if (g != null && g >= 0) groupItems(p.sourceId, p.kind, g)[p.id] else null
                if (item != null) {
                    done[r] = HomeRes(r, p.kind, p.sourceId, p.id, g, groupName(p.sourceId, p.kind, g!!), item)
                } else {
                    rest.getOrPut(p.sourceId to p.kind) { LinkedHashSet() }.add(p.id)
                }
            }
            for ((key, ids) in rest) {
                val (sourceId, kind) = key
                val hits = catalog.itemsByRef(sourceId, kind, ids.toList()).getOrNull() ?: emptyList()
                for (id in ids) done[ref(sourceId, kind, id)] = null
                for (h in hits) done[h.ref] = HomeRes(h.ref, kind, sourceId, h.item.id, h.groupIndex, h.group, h.item)
            }
        }

        suspend fun resolve(ref: String, g: Int? = null): HomeRes? {
            if (!done.containsKey(ref)) resolveAll(listOf(ref to g))
            return done[ref]
        }

        suspend fun episode(e: HomeEntry): HomeRes? {
            val p = parseRef(e.entry.r)
            if (p == null || p.kind != Kind.EPISODE) return null
            val s = e.entry.s ?: ""
            // The series comes from the entry's `s`: a series ref, or a series id of the same source.
            val seriesId = parseRef(s)?.id ?: s
            var out = HomeRes(e.entry.r, Kind.EPISODE, p.sourceId, p.id, seriesId = seriesId)
            if (seriesId.isEmpty()) return out
            val found = resolve(ref(p.sourceId, Kind.SERIES, seriesId))
            if (found != null) {
                out = out.copy(series = found.item as? Series, group = found.group, groupIndex = found.groupIndex)
            } else if (!e.restore) {
                // The series' category is unknown, so parental controls can't check it: no card
                // (a rebuilt one is only allowed when no category could hide it, see `restore`).
                return out
            }
            val info = cache.readSeriesInfo(p.sourceId, seriesId)
            if (e.restore) {
                if (out.series == null) {
                    // The entry is an episode's ("Show S1 E2"): the details' name, else the entry's without its label.
                    val label = e.entry.e ?: ""
                    val saved = if (label.isNotEmpty()) e.entry.n.removeSuffix(" $label") else e.entry.n
                    val series = Series(
                        id = seriesId, name = info?.name?.takeIf { it.isNotEmpty() } ?: saved, poster = info?.poster ?: "",
                        year = info?.year ?: "", rating = info?.rating ?: "",
                    )
                    // Details cached before they held the name and poster are asked for again.
                    out = out.copy(series = series, needsInfo = info == null || catalog.seriesInfoOutdated(p.sourceId, info))
                } else if (info == null) {
                    // The poster can outlive the episode list that Resume needs.
                    out = out.copy(needsInfo = true)
                }
            }
            if (info == null) return out
            for (season in info.seasons) {
                val i = season.episodes.indexOfFirst { it.id == p.id }
                if (i >= 0) return out.copy(episode = season.episodes[i], season = season.num, list = season.episodes, index = i)
            }
            return out
        }

        /** A movie the catalog no longer lists, rebuilt from the saved entry and its cached details. */
        fun restoredMovie(e: HomeEntry, p: ItemRef): HomeRes {
            val info = cache.readMovieInfo(p.sourceId, p.id)
            val item = Movie(
                id = p.id, name = info?.name?.takeIf { it.isNotEmpty() } ?: e.entry.n, poster = info?.poster ?: "",
                year = info?.year ?: "", rating = info?.rating ?: "", ext = info?.ext ?: "", needsInfo = if (info == null) true else null,
            )
            return HomeRes(e.entry.r, p.kind, p.sourceId, p.id, item = item)
        }

        /** The newest movies or series across sources, newest first, at most `limit`. */
        suspend fun recent(sourceIds: List<String>, kind: String, limit: Int): List<RecentEntry> {
            val all = ArrayList<Pair<Long, RecentEntry>>()
            for (sid in sourceIds) {
                val recent = catalog.recent(sid).getOrNull() ?: continue
                if (kind == Kind.MOVIE) {
                    for (e in recent.movie) all.add(e.item.added to RecentEntry(sid, e.groupIndex, groupName(sid, kind, e.groupIndex), e.item))
                } else {
                    for (e in recent.series) all.add(e.item.added to RecentEntry(sid, e.groupIndex, groupName(sid, kind, e.groupIndex), e.item))
                }
            }
            return all.sortedByDescending { it.first }.take(limit).map { it.second }
        }
    }

    /** The catalog entry behind a live, movie or series ref, or null when the cache doesn't hold it. */
    suspend fun resolveRef(ref: String, g: Int? = null): HomeRes? = withContext(Dispatchers.IO) { Ctx().resolve(ref, g) }

    /** A resume point of an episode; null when the ref is not an episode. */
    suspend fun resolveEpisode(e: HomeEntry): HomeRes? = withContext(Dispatchers.IO) { Ctx().episode(e) }

    /** The newest movies (`kind` movie) or series across sources. */
    suspend fun recent(sourceIds: List<String>, kind: String, limit: Int): List<RecentEntry> =
        withContext(Dispatchers.IO) { Ctx().recent(sourceIds, kind, limit) }

    /**
     * Resolves the lists of `Home.requestLists`, reads Recently added of `sourceIds` (at most
     * `recentLimit` of each kind, 0 for none) and names the sources that have no catalog yet.
     */
    suspend fun load(lists: Map<String, List<HomeEntry>>, sourceIds: List<String>, recentLimit: Int): HomeLoad = withContext(Dispatchers.IO) {
        val ctx = Ctx()
        ctx.resolveAll(lists.values.flatten().map { it.entry.r to it.entry.g })
        val resolved = LinkedHashMap<String, List<Resolved>>()
        for ((name, entries) in lists) {
            resolved[name] = entries.mapNotNull { e ->
                val p = parseRef(e.entry.r) ?: return@mapNotNull null
                var res = if (p.kind == Kind.EPISODE) ctx.episode(e) else ctx.done[e.entry.r]
                if (res == null && name == Home.RESUME && e.restore && p.kind == Kind.MOVIE) res = ctx.restoredMovie(e, p)
                Resolved(e.entry, res)
            }
        }
        HomeLoad(
            lists = resolved,
            recentMovies = if (recentLimit > 0) ctx.recent(sourceIds, Kind.MOVIE, recentLimit) else emptyList(),
            recentSeries = if (recentLimit > 0) ctx.recent(sourceIds, Kind.SERIES, recentLimit) else emptyList(),
            missing = sourceIds.filter { !cache.hasCatalog(it) },
        )
    }
}
