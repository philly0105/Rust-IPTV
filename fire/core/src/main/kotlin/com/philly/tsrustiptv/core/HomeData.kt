// What Home and Library read off the main thread (home area), a port of
// roku/app/components/lib/HomeData.brs. Store lists hold refs and short names only, so each ref is
// looked up in its source's cached catalog by id (Catalog.itemsByRefs: one call per source for
// every kind, each ref with the group its entry remembers, `g`, when it has one). Episodes resolve
// through the series' cached info, and Recently added comes from recent.json. File reads only: no
// provider requests. A load reads each file once: the series of every episode entry go into the
// same call as the other refs, and a series' info and a source's recent.json are read once.
package com.philly.tsrustiptv.core

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable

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
    /**
     * The title (or an episode's series) is not in the catalog and was rebuilt from the saved
     * entry, so its category is unknown: a card shows it only while `Parental.canRestore` holds.
     */
    val restored: Boolean = false,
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

/**
 * What a load was made from, in numbers that move when any of it changes: the Store's last write,
 * its count of source changes, the parental session, the screen's own reload count, the sources
 * and each one's catalog generation, and how often the cache was cleared. A load made under a
 * stamp is the answer for as long as the stamp stands (`HomeResolver.stamp`, taken before the
 * load). Details files are not in it: see `HomeResolver.detailsArrived`.
 */
data class HomeStamp(
    val store: Long,
    val sources: Int,
    val unlocked: Boolean,
    val tick: Int,
    val ids: List<String>,
    val generations: List<Long>,
    val cleared: Int,
) {
    /**
     * True when a load made under this stamp may be shown while one under `now` is made: the same
     * sources, and no Clear cache in between. Cards are built from it under today's parental rules.
     */
    fun showsUnder(now: HomeStamp): Boolean = ids == now.ids && cleared == now.cleared
}

/**
 * Home as the next start of the app draws it before its first load (home.json, see
 * `Cache.writeHome`): what the titles its rails showed resolved to, a rail's first cards of each,
 * and the hero's details. `Home.saved` makes it and `Home.fromSaved` turns it back into a load.
 * It holds no list and no position (those are the Store's), and what a card shows of a title only:
 * no stream address, header or provider key, so nothing in it can be played.
 */
@Serializable
data class SavedHome(
    /** [FORMAT], or the file is of another version of the app and reads as missing. */
    val v: Int = 0,
    /** The sources it was made from: with others saved now it is not shown. */
    val sources: List<String> = emptyList(),
    /** The titles of the Store's lists, each once. */
    val titles: List<SavedCard> = emptyList(),
    val recentMovies: List<SavedCard> = emptyList(),
    val recentSeries: List<SavedCard> = emptyList(),
    /** The hero's details with its card's key. */
    val heroKey: String = "",
    val hero: HeroInfo? = null,
) {
    companion object {
        const val FORMAT = 1
    }
}

/** What one ref resolved to. An episode's `series` is its series. */
@Serializable
data class SavedCard(
    val ref: String,
    val group: String = "",
    val groupIndex: Int? = null,
    val live: Channel? = null,
    val movie: Movie? = null,
    val series: Series? = null,
    val episode: Episode? = null,
    val seriesId: String = "",
    val season: Int = 0,
    val restored: Boolean = false,
) {
    fun res(): HomeRes? {
        val p = parseRef(ref) ?: return null
        val own = p.kind != Kind.EPISODE
        return HomeRes(
            ref, p.kind, p.sourceId, p.id, groupIndex, group, item = if (own) live ?: movie ?: series else null, episode = episode,
            seriesId = seriesId, series = if (own) null else series, season = season, restored = restored,
        )
    }

    fun recent(): RecentEntry? {
        val res = res()
        return RecentEntry(res?.sourceId ?: return null, groupIndex ?: 0, group, res.item ?: return null)
    }
}

class HomeResolver(private val catalog: Catalog, private val cache: Cache) {

    /** What one run reads, memoised: group lists, series info, Recently added, and the refs resolved so far. */
    private inner class Ctx {
        val groupLists = HashMap<String, List<Group>>()
        val infos = HashMap<String, SeriesInfo?>()
        val recents = HashMap<String, Recent?>()
        val done = HashMap<String, HomeRes?>()

        fun groupName(sourceId: String, kind: String, groupIndex: Int): String =
            groupLists.getOrPut("$sourceId|$kind") { cache.groups(sourceId, kind) ?: emptyList() }.getOrNull(groupIndex)?.name ?: ""

        fun seriesInfo(sourceId: String, seriesId: String): SeriesInfo? {
            val key = "$sourceId|$seriesId"
            if (!infos.containsKey(key)) infos[key] = cache.readSeriesInfo(sourceId, seriesId)
            return infos[key]
        }

        /**
         * Resolves live, movie and series refs, each with the group index its entry remembers: one
         * read by id per source for all of them, so no category is decoded and the id index is
         * opened once.
         */
        suspend fun resolveAll(wanted: List<Pair<String, Int?>>) {
            val bySource = LinkedHashMap<String, LinkedHashMap<String, ItemWant>>()
            for ((r, g) in wanted) {
                if (done.containsKey(r)) continue
                val p = parseRef(r)
                if (p == null || p.kind !in Kind.catalog) {
                    done[r] = null
                    continue
                }
                // A ref asked twice (a favourite that is also in the history) is read once.
                bySource.getOrPut(p.sourceId) { LinkedHashMap() }.putIfAbsent(r, ItemWant(p.kind, p.id, g))
            }
            for ((sourceId, wants) in bySource) {
                for (r in wants.keys) done[r] = null
                val hits = catalog.itemsByRefs(sourceId, wants.values.toList()).getOrNull() ?: continue
                for (h in hits) done[h.ref] = HomeRes(h.ref, h.kind, sourceId, h.item.id, h.groupIndex, h.group, h.item)
            }
        }

        /** What an entry asks of the catalog: its own ref, or for an episode its series. */
        fun want(e: HomeEntry): Pair<String, Int?>? {
            val p = parseRef(e.entry.r) ?: return null
            if (p.kind != Kind.EPISODE) return e.entry.r to e.entry.g
            val seriesId = seriesIdOf(e.entry)
            return if (seriesId.isEmpty()) null else ref(p.sourceId, Kind.SERIES, seriesId) to e.entry.g
        }

        /** An entry of list `name` with what it resolved to, once [resolveAll] has run for its [want]. */
        suspend fun resolved(name: String, e: HomeEntry): Resolved? {
            val p = parseRef(e.entry.r) ?: return null
            var res = if (p.kind == Kind.EPISODE) episode(e) else done[e.entry.r]
            if (res == null && name == Home.RESUME && e.restore && p.kind == Kind.MOVIE) res = restoredMovie(e, p)
            return Resolved(e.entry, res)
        }

        suspend fun resolve(ref: String, g: Int? = null): HomeRes? {
            if (!done.containsKey(ref)) resolveAll(listOf(ref to g))
            return done[ref]
        }

        suspend fun episode(e: HomeEntry): HomeRes? {
            val p = parseRef(e.entry.r)
            if (p == null || p.kind != Kind.EPISODE) return null
            val seriesId = seriesIdOf(e.entry)
            var out = HomeRes(e.entry.r, Kind.EPISODE, p.sourceId, p.id, seriesId = seriesId)
            if (seriesId.isEmpty()) return out
            val found = resolve(ref(p.sourceId, Kind.SERIES, seriesId), e.entry.g)
            if (found != null) {
                out = out.copy(series = found.item as? Series, group = found.group, groupIndex = found.groupIndex)
            } else if (!e.restore) {
                // The series' category is unknown, so parental controls can't check it: no card
                // (a rebuilt one is only allowed when no category could hide it, see `restore`).
                return out
            }
            val info = seriesInfo(p.sourceId, seriesId)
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
                    out = out.copy(series = series, needsInfo = info == null || catalog.seriesInfoOutdated(p.sourceId, info), restored = true)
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
            return HomeRes(e.entry.r, p.kind, p.sourceId, p.id, item = item, restored = true)
        }

        /** The newest movies or series across sources, newest first, at most `limit`. */
        suspend fun recent(sourceIds: List<String>, kind: String, limit: Int): List<RecentEntry> {
            val all = ArrayList<Pair<Long, RecentEntry>>()
            for (sid in sourceIds) {
                if (!recents.containsKey(sid)) recents[sid] = catalog.recent(sid).getOrNull()
                val recent = recents[sid] ?: continue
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
     *
     * A list named in `limits` is a rail that shows that many cards: its entries are resolved from
     * the newest on, a rail's worth and a few more at a time, and its answer ends with the entry
     * that fills the rail, so a long list costs what the rail shows. `shows` says whether an entry
     * becomes a card (`Home.shows`); more entries are read only while too few do. A list without a
     * limit is resolved whole.
     */
    suspend fun load(
        lists: Map<String, List<HomeEntry>>,
        sourceIds: List<String>,
        recentLimit: Int,
        limits: Map<String, Int> = emptyMap(),
        shows: (list: String, Resolved) -> Boolean = { _, r -> r.res != null },
    ): HomeLoad = withContext(Dispatchers.IO) {
        val ctx = Ctx()
        val resolved = LinkedHashMap<String, ArrayList<Resolved>>()
        for (name in lists.keys) resolved[name] = ArrayList()
        val taken = HashMap<String, Int>()
        val shown = HashMap<String, Int>()
        while (true) {
            // The next entries of every list that is not full yet, resolved together.
            val next = LinkedHashMap<String, List<HomeEntry>>()
            for ((name, entries) in lists) {
                val from = taken[name] ?: 0
                val limit = limits[name]
                if (from >= entries.size || (limit != null && (shown[name] ?: 0) >= limit)) continue
                val to = if (limit == null) entries.size else minOf(entries.size, from + limit + SPARE)
                next[name] = entries.subList(from, to)
                taken[name] = to
            }
            if (next.isEmpty()) break
            ctx.resolveAll(next.values.flatMap { entries -> entries.mapNotNull { ctx.want(it) } })
            for ((name, entries) in next) {
                val limit = limits[name]
                val out = resolved.getValue(name)
                for (e in entries) {
                    if (limit != null && (shown[name] ?: 0) >= limit) break
                    val r = ctx.resolved(name, e) ?: continue
                    out.add(r)
                    if (limit != null && shows(name, r)) shown[name] = (shown[name] ?: 0) + 1
                }
            }
        }
        HomeLoad(
            lists = resolved,
            recentMovies = if (recentLimit > 0) ctx.recent(sourceIds, Kind.MOVIE, recentLimit) else emptyList(),
            recentSeries = if (recentLimit > 0) ctx.recent(sourceIds, Kind.SERIES, recentLimit) else emptyList(),
            missing = sourceIds.filter { !cache.hasCatalog(it) },
        )
    }

    /**
     * The stamp a load of `sourceIds`' catalogs is made under: take it before the load, never
     * after (a catalog write that lands during the load must count against it).
     */
    fun stamp(store: Long, sources: Int, unlocked: Boolean, tick: Int, sourceIds: List<String>): HomeStamp =
        HomeStamp(store, sources, unlocked, tick, sourceIds, sourceIds.map { cache.generation(it) }, catalog.cleared.value)

    /**
     * True when details a resume point of `load` lacked are in the cache now, so loading again
     * would change its card: the series info that holds an episode (its card could only open the
     * series), or the details of a title rebuilt from its saved entry. A stamp does not count
     * details files, and a title page opened over the screen may have fetched them. Never true
     * for an answer loading again would only repeat, or the screen would load on every return.
     */
    suspend fun detailsArrived(load: HomeLoad): Boolean = withContext(Dispatchers.IO) {
        val infos = HashMap<String, SeriesInfo?>()
        load.lists[Home.RESUME].orEmpty().any { r ->
            val res = r.res ?: return@any false
            if (res.kind == Kind.EPISODE) {
                // Without its series (the catalog dropped it and it may not be rebuilt) an episode
                // has no card whatever the info holds: the info is not even read for it.
                if (res.series == null || (res.episode != null && !res.needsInfo)) return@any false
                val key = "${res.sourceId}|${res.seriesId}"
                if (!infos.containsKey(key)) infos[key] = cache.readSeriesInfo(res.sourceId, res.seriesId)
                val info = infos[key] ?: return@any false
                (res.episode == null && info.seasons.any { s -> s.episodes.any { it.id == res.id } }) ||
                    (res.needsInfo && !catalog.seriesInfoOutdated(res.sourceId, info))
            } else {
                (res.item as? Movie)?.needsInfo == true && cache.readMovieInfo(res.sourceId, res.id) != null
            }
        }
    }

    private companion object {
        /** Entries resolved beyond a rail's limit in one go, for the ones that turn out gone or hidden. */
        const val SPARE = 10

        /** The series of an episode entry, from its `s`: a series ref, or a series id of the same source. */
        fun seriesIdOf(entry: Entry): String {
            val s = entry.s ?: ""
            return parseRef(s)?.id ?: s
        }
    }
}
