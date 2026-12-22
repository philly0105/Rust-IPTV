// Movies, Series and their detail pages (vod area): a port of roku/app/components/lib/VodLogic.brs
// (categories, sorting, filters, marks, episode order, Up next, the series Play target, watched
// writes, episode titles, play requests) and of tasks/VodTask.brs (the poster grid's view, built
// from the cached catalog off the main thread).
//
// Marks: screens read the Store once (`Vod.marks`) and hand these pure functions
//   watched    a set of refs
//   positions  Store "positions" entries, newest first; an episode's entry carries `s`, the
//              series ref
// Words stay in the app's strings: a special category has no name here, and an episode without a
// title of its own answers "".
package com.philly.tsrustiptv.core

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runInterruptible
import java.util.concurrent.Callable
import java.util.concurrent.ExecutionException
import java.util.concurrent.Executors
import java.util.concurrent.Future
import java.util.concurrent.atomic.AtomicInteger

/**
 * A row of the category column. `id` is "all", "continue", "mylist", "recent" (their names are
 * the app's) or "g{index}" for a provider group; `count` is -1 when unknown.
 */
data class VodCategory(
    val id: String,
    val name: String = "",
    val groupIndex: Int = -1,
    val groupName: String = "",
    val count: Int = -1,
    /** The group's titles are fetched when it is opened. */
    val lazy: Boolean = false,
)

/** The caller's best guesses for the special categories; -1 hides one. */
data class VodCounts(val all: Int = -1, val continueWatching: Int = -1, val myList: Int = -1)

/** A title of the grid with the name of the group it came from (for parental checks). */
data class VodTitle(val item: CatalogItem, val groupName: String = "")

data class DecadeCount(val decade: Int, val count: Int)

/** What [Vod.buildView] filters and sorts by. `order`: refs for continue and mylist, in their order. */
data class VodViewOptions(
    val sourceId: String,
    val kind: String,
    val category: String,
    val order: List<String> = emptyList(),
    val sort: String = "added",
    val hideWatched: Boolean = false,
    /** 0 for every year, or a decade such as 1990. */
    val decade: Int = 0,
    val watched: Set<String> = emptySet(),
)

/** The titles a category shows, and the decades they cover before the decade filter. */
data class VodView(val items: List<VodTitle>, val decades: List<DecadeCount>)

/** The Store's marks for one kind of one source (see [Vod.marks]). */
data class VodMarks(
    val watched: Set<String>,
    /** Newest first. */
    val positions: List<Entry>,
    /** Poster progress, 0..1 by ref. */
    val progress: Map<String, Double>,
    val continueRefs: List<String>,
    val myListRefs: List<String>,
)

/** An episode with the number of its season. */
data class SeasonEpisode(val season: Int, val episode: Episode)

/** A list to walk for Up next and where in it to start. */
data class EpisodeWalk(val list: List<SeasonEpisode>, val index: Int)

/** Where a series' Play button starts: `index` into the play order; `position` in seconds. */
data class ResumeTarget(val index: Int, val resume: Boolean, val position: Int)

/** The writes behind a watched mark: set `refs` to `watched`, and the series' own mark too when `series`. */
data class WatchedWrite(val watched: Boolean, val refs: List<String>, val series: Boolean)

/**
 * What to play, for the app to turn into its PlayRequest. `list` and `index` are what Up next
 * walks. Episodes carry the series and the season every episode of `list` is in.
 */
data class VodPlay(
    /** movie or episode. */
    val kind: String,
    val sourceId: String,
    val ref: String,
    val item: Playable,
    val list: List<Playable>,
    val index: Int,
    /** Seconds. */
    val startPosition: Int,
    val title: String,
    val subtitle: String,
    val seriesRef: String? = null,
    val series: Series? = null,
    val season: Int? = null,
    /** The person asked for the beginning: the player must not resume a saved position. */
    val fromStart: Boolean = false,
)

object Vod {
    // ---- settings --------------------------------------------------------------------------------

    val sortKeys = listOf("added", "name", "year", "rating")

    /** A sort key from a setting value; "added" for anything unknown. */
    fun sortKey(v: String?): String = if (v != null && v in sortKeys) v else "added"

    // ---- categories ------------------------------------------------------------------------------

    /**
     * The category column: All, Continue watching, My List, Recently added, then the provider's
     * groups (already filtered for parental controls). A source whose groups are fetched on demand
     * has no All or Recently added: they would need every group, hundreds of provider requests.
     */
    fun categories(kind: String, groups: List<Group>, counts: VodCounts = VodCounts()): List<VodCategory> {
        val lazy = isLazy(groups)
        val out = ArrayList<VodCategory>(groups.size + 4)
        if (!lazy) out.add(VodCategory("all", count = counts.all))
        out.add(VodCategory("continue", count = counts.continueWatching))
        out.add(VodCategory("mylist", count = counts.myList))
        if (!lazy) out.add(VodCategory("recent"))
        for (g in groups) {
            var label = sectionlessName(g.name, kind)
            if (g.is4k == true && !label.uppercase().contains("4K")) label = "4K $label"
            out.add(VodCategory("g${g.index}", label, g.index, g.name, g.count, g.lazy == true))
        }
        return out
    }

    /** The sum of the groups' counts (the All category). */
    fun totalCount(groups: List<Group>): Int = groups.sumOf { if (it.count > 0) it.count else 0 }

    /** True when the groups are fetched on demand. */
    fun isLazy(groups: List<Group>): Boolean = groups.any { it.lazy == true }

    /** The rest before a focused category opens when the cache holds it: two key repeats (50 ms each). */
    const val REST_CACHED_MS = 100L

    /** The rest before a category opens with more than a read of the cache. */
    const val REST_SLOW_MS = 300L

    /**
     * How long focus must rest on a category of the column, in milliseconds since the last key,
     * before the grid opens it. A category the cache holds costs a millisecond or two, so it
     * opens almost at once and still not while a key is held. The longer rest is for an
     * on-demand category nobody fetched (`count` below 0, and not in `fetched`, the group
     * indexes the screen fetched since it read its groups), so walking down the column asks the
     * provider for one category, not for each row passed, and for All and Recently added while
     * the whole catalog is not held (`wholeHeld`), which read every group file.
     */
    fun categoryRest(cat: VodCategory, fetched: Set<Int>, wholeHeld: Boolean): Long {
        val slow = when {
            cat.groupIndex >= 0 -> cat.lazy && cat.count < 0 && cat.groupIndex !in fetched
            cat.id == "all" || cat.id == "recent" -> !wholeHeld
            else -> false
        }
        return if (slow) REST_SLOW_MS else REST_CACHED_MS
    }

    /** The index of a category by id, or -1. */
    fun categoryIndex(categories: List<VodCategory>, id: String): Int = categories.indexOfFirst { it.id == id }

    fun isSpecialCategory(id: String): Boolean = id == "all" || id == "continue" || id == "mylist" || id == "recent"

    /**
     * "Movies | Action" reads "Action" on the Movies page: a leading section word followed by "|",
     * ":" or "-" goes when something is left; a country tag ("EN |") stays.
     */
    fun sectionlessName(name: String, kind: String): String {
        val words = if (kind == Kind.SERIES) {
            listOf("tv series", "tv shows", "tv show", "series", "vod")
        } else {
            listOf("movies", "movie", "films", "film", "vod")
        }
        val lower = name.lowercase()
        var lead = 0
        while (lead < name.length && name[lead] == ' ') lead++
        for (w in words) {
            if (!lower.startsWith(w, lead)) continue
            var i = lead + w.length
            while (i < name.length && name[i] == ' ') i++
            if (i < name.length && name[i] in "|:-–") {
                val rest = name.substring(i + 1).trim()
                if (rest.isNotEmpty()) return rest
            }
            return name
        }
        return name
    }

    // ---- marks -----------------------------------------------------------------------------------

    /** The Store's marks for a kind (movie or series) of a source, read once. */
    fun marks(store: Store, kind: String, sourceId: String): VodMarks {
        // The Store's own set, shared until a watched mark changes: no copy of 5,000 refs per read.
        val watched = store.watchedSet()
        val positions = store.newestFirst(Store.POSITIONS)
        return VodMarks(
            watched,
            positions,
            progressMap(positions, watched, kind, sourceId),
            continueRefs(positions, watched, kind, sourceId),
            myListRefs(store.list(Store.MYLIST), kind, sourceId),
        )
    }

    /** The player's own resume threshold, in seconds. */
    const val MIN_RESUME_SEC = 5

    /** A saved position worth offering Resume for: past 5 s and before 95 % (or no known duration). */
    fun isResumable(entry: Entry?): Boolean {
        val p = entry?.p ?: return false
        if (p <= MIN_RESUME_SEC) return false
        val d = entry.d ?: 0
        return d <= 0 || p < d * 0.95
    }

    /** The resume position of a ref in seconds, 0 when it isn't resumable (or watched). */
    fun resumeOf(positions: List<Entry>, watched: Set<String>, ref: String): Int {
        if (ref in watched) return 0
        val e = positionEntry(positions, ref)
        return if (isResumable(e)) e?.p ?: 0 else 0
    }

    fun positionEntry(positions: List<Entry>, ref: String): Entry? = positions.firstOrNull { it.r == ref }

    /**
     * Poster progress per ref: movies by their own resume point, series by the newest resumable
     * episode. Watched titles get no bar (they get a tick).
     */
    fun progressMap(positions: List<Entry>, watched: Set<String>, kind: String, sourceId: String): Map<String, Double> {
        val out = HashMap<String, Double>()
        val moviePrefix = "$sourceId|movie|"
        val seriesPrefix = "$sourceId|series|"
        for (e in positions) {
            if (!isResumable(e) || e.r in watched) continue
            if (kind == Kind.MOVIE) {
                if (e.r.startsWith(moviePrefix)) out[e.r] = fraction(e.p ?: 0, e.d ?: 0)
            } else {
                val s = e.s ?: ""
                if (s.startsWith(seriesPrefix) && s !in out) out[s] = fraction(e.p ?: 0, e.d ?: 0)
            }
        }
        return out
    }

    /**
     * The Continue watching category: refs of this source's movies with a resume point, or of the
     * series one of whose episodes has one, newest first, none watched.
     */
    fun continueRefs(positions: List<Entry>, watched: Set<String>, kind: String, sourceId: String): List<String> {
        val out = ArrayList<String>()
        val seen = HashSet<String>()
        val moviePrefix = "$sourceId|movie|"
        val seriesPrefix = "$sourceId|series|"
        for (e in positions) {
            if (!isResumable(e) || e.r in watched) continue
            if (kind == Kind.MOVIE) {
                if (e.r.startsWith(moviePrefix) && seen.add(e.r)) out.add(e.r)
            } else {
                val s = e.s ?: ""
                if (s.startsWith(seriesPrefix) && s !in watched && seen.add(s)) out.add(s)
            }
        }
        return out
    }

    /** My List refs of this source and kind, newest first (entries come oldest first from the Store). */
    fun myListRefs(entries: List<Entry>, kind: String, sourceId: String): List<String> {
        val prefix = "$sourceId|$kind|"
        return entries.asReversed().map { it.r }.filter { it.startsWith(prefix) }
    }

    // ---- years -----------------------------------------------------------------------------------

    /** A year as a number (1900..2100), 0 when there is none: "2010", "2010-05-01". */
    fun yearOf(year: String): Int {
        val text = year.trim()
        if (text.length < 4) return 0
        val head = text.substring(0, 4)
        if (!head.all { it in '0'..'9' }) return 0
        val y = head.toInt()
        return if (y < 1900 || y > 2100) 0 else y
    }

    fun yearOf(item: CatalogItem): Int = yearOf(item.year)

    fun decadeOf(year: Int): Int = if (year <= 0) 0 else (year / 10) * 10

    /** The decades the items cover with their counts, newest first. */
    fun decades(items: List<CatalogItem>): List<DecadeCount> {
        val counts = HashMap<Int, Int>()
        for (item in items) {
            val d = decadeOf(yearOf(item))
            if (d > 0) counts[d] = (counts[d] ?: 0) + 1
        }
        return counts.map { DecadeCount(it.key, it.value) }.sortedByDescending { it.decade }
    }

    // ---- the grid view ---------------------------------------------------------------------------

    /** How many titles Recently added shows. */
    const val RECENT_LIMIT = 100

    /**
     * The titles a category shows, filtered and sorted. `titles`: every title the category draws
     * from (one group's, or every group's for the special categories).
     */
    fun buildView(titles: List<VodTitle>, opts: VodViewOptions): VodView {
        var picked: List<VodTitle>
        var natural = false
        when (opts.category) {
            "continue", "mylist" -> {
                val byId = HashMap<String, VodTitle>(titles.size * 2)
                for (t in titles) byId[t.item.id] = t
                val prefix = "${opts.sourceId}|${opts.kind}|"
                picked = opts.order.filter { it.startsWith(prefix) }.mapNotNull { byId.remove(it.substring(prefix.length)) }
                natural = true
            }
            "recent" -> {
                picked = sortTitles(titles.filter { it.item.added > 0 }, "added").take(RECENT_LIMIT)
                natural = true
            }
            else -> picked = titles
        }
        if (opts.hideWatched) picked = picked.filter { ref(opts.sourceId, opts.kind, it.item.id) !in opts.watched }
        val decades = decades(picked.map { it.item })
        if (opts.decade > 0) picked = picked.filter { decadeOf(yearOf(it.item)) == opts.decade }
        val sort = sortKey(opts.sort)
        if (!(natural && sort == "added")) picked = sortTitles(picked, sort)
        return VodView(picked, decades)
    }

    /** [sortItems] for titles. */
    fun sortTitles(titles: List<VodTitle>, key: String): List<VodTitle> = sortedBy(titles, key) { it.item }

    /**
     * Sorted copies: added, year and rating highest first, A-Z by name (case-insensitive). Ties go
     * A-Z; items without a year or rating come last.
     */
    fun <T : CatalogItem> sortItems(items: List<T>, key: String): List<T> = sortedBy(items, key) { it }

    private fun <T> sortedBy(list: List<T>, key: String, item: (T) -> CatalogItem): List<T> {
        // The keys are worked out once: a catalog can hold 50,000 titles. The name settles ties.
        // A sort by date has few, so there a name is lowercased when a comparison first needs it
        // (measured on 40,000 titles: a third less time by date; by year or rating, where most
        // titles tie, waiting costs up to a tenth more than lowercasing them all first).
        class Keyed(val value: T, val rank: Long, var name: String?)
        val byDate = key != "name" && key != "year" && key != "rating"
        val keyed = list.map { v ->
            val c = item(v)
            val rank = when (key) {
                "name" -> 0L
                "year" -> -yearOf(c).toLong()
                "rating" -> -Math.round(ratingOf(c.rating) * 100)
                else -> -c.added.coerceAtLeast(0)
            }
            Keyed(v, rank, if (byDate) null else c.name.lowercase())
        }
        fun name(k: Keyed): String = k.name ?: item(k.value).name.lowercase().also { k.name = it }
        // One comparator on the numbers themselves: compareBy would box two of them per comparison.
        return keyed.sortedWith { a, b -> if (a.rank != b.rank) a.rank.compareTo(b.rank) else name(a).compareTo(name(b)) }.map { it.value }
    }

    /** The index a Rewind / Fast forward page jump lands on in a grid: whole rows, clamped to the list. */
    fun pageJump(current: Int, pages: Int, columns: Int, rows: Int, count: Int): Int = pageIndex(current, pages, columns * rows, count)

    /**
     * The poster a grid stands on once `next` takes the place of `old`: the same title wherever it
     * went, or the same place when it is gone.
     */
    fun gridPlace(old: List<VodTitle>, next: List<VodTitle>, index: Int): Int {
        val id = old.getOrNull(index)?.item?.id
        if (id != null && next.getOrNull(index)?.item?.id != id) {
            val at = next.indexOfFirst { it.item.id == id }
            if (at >= 0) return at
        }
        return index.coerceIn(0, (next.size - 1).coerceAtLeast(0))
    }

    /**
     * The first `count` titles of a view by id, each with its place. A grid that keys them by it and
     * every other title by its id draws the first posters of the next view in the cells the first
     * ones of this view were in. The numbers stay with their titles while the view stands, so a
     * reload that moves a title moves its cell too.
     */
    fun gridSlots(titles: List<VodTitle>, count: Int): Map<String, Int> {
        val out = HashMap<String, Int>()
        for (i in 0 until minOf(count, titles.size)) out[titles[i].item.id] = i
        return out
    }

    // ---- text ------------------------------------------------------------------------------------

    private fun ratingOf(rating: String): Double {
        val v = rating.trim().toDoubleOrNull() ?: return 0.0
        return if (v.isNaN() || v <= 0) 0.0 else v.coerceAtMost(10.0)
    }

    /** A provider rating (0..10) to one decimal: "7.4"; "" for none or 0. */
    fun ratingText(rating: String): String {
        val v = ratingOf(rating)
        if (v <= 0) return ""
        val tenths = Math.floor(v * 10 + 0.5).toInt()
        return "${tenths / 10}.${tenths % 10}"
    }

    /**
     * The line under a focused poster or a detail title: "2010 · 1h 32m · 7.4/10" (parts left out
     * when unknown).
     */
    fun metaLine(year: String, rating: String, durationSec: Int = 0): String {
        val parts = ArrayList<String>(3)
        val y = yearOf(year)
        if (y > 0) parts.add(y.toString())
        if (durationSec > 0) parts.add(durationText(durationSec.toLong()))
        val r = ratingText(rating)
        if (r.isNotEmpty()) parts.add("$r/10")
        return parts.joinToString(" · ")
    }

    fun metaLine(item: CatalogItem, durationSec: Int = 0): String = metaLine(item.year, item.rating, durationSec)

    /** The poster of a movie or series. */
    fun posterOf(item: CatalogItem): String = item.poster

    /** 1234567 as "1,234,567". */
    fun thousands(n: Int): String {
        var s = Math.abs(n.toLong()).toString()
        val out = StringBuilder()
        while (s.length > 3) {
            out.insert(0, "," + s.takeLast(3))
            s = s.dropLast(3)
        }
        out.insert(0, s)
        return if (n < 0) "-$out" else out.toString()
    }

    // ---- episodes --------------------------------------------------------------------------------

    /** Seasons ascending with their episodes by number, season 0 (specials) last. */
    fun sortedSeasons(seasons: List<Season>?): List<Season> =
        (seasons ?: emptyList())
            .map { s -> s.copy(episodes = s.episodes.sortedBy { it.num }) }
            .sortedBy { if (it.num <= 0) 999999 else it.num }

    /** Every episode in play order, from [sortedSeasons]. */
    fun episodeOrder(sorted: List<Season>): List<SeasonEpisode> = sorted.flatMap { s -> s.episodes.map { SeasonEpisode(s.num, it) } }

    fun episodeRef(sourceId: String, episode: Episode): String = ref(sourceId, Kind.EPISODE, episode.id)

    /**
     * The index in `order` of the episode after `index`, or -1: the next episode to offer. A
     * regular season never runs on into the specials.
     */
    fun nextEpisode(order: List<SeasonEpisode>, index: Int): Int {
        if (index < 0 || index + 1 >= order.size) return -1
        if (order[index + 1].season <= 0 && order[index].season > 0) return -1
        return index + 1
    }

    /**
     * The episodes that follow on from order[index] across seasons: the regular seasons for a
     * regular episode, the specials for a special.
     */
    fun playList(order: List<SeasonEpisode>, index: Int): EpisodeWalk {
        if (index !in order.indices) return EpisodeWalk(emptyList(), 0)
        val special = order[index].season <= 0
        val list = ArrayList<SeasonEpisode>()
        var at = 0
        for ((i, e) in order.withIndex()) {
            if ((e.season <= 0) != special) continue
            if (i == index) at = list.size
            list.add(e)
        }
        return EpisodeWalk(list, at)
    }

    /** The episodes of order[index]'s own season: what one play request can carry (it names one season). */
    fun seasonRun(order: List<SeasonEpisode>, index: Int): EpisodeWalk {
        if (index !in order.indices) return EpisodeWalk(emptyList(), 0)
        val season = order[index].season
        val first = order.indexOfFirst { it.season == season }
        return EpisodeWalk(order.filter { it.season == season }, index - first)
    }

    /**
     * Where the series' Play button starts: the newest unfinished episode (resumed); after the
     * newest finished one, the next episode not watched; else the first unwatched episode; else
     * the first. Null for no episodes.
     */
    fun resumeTarget(order: List<SeasonEpisode>, positions: List<Entry>, watched: Set<String>, sourceId: String): ResumeTarget? {
        if (order.isEmpty()) return null
        val indexByRef = HashMap<String, Int>()
        for ((i, e) in order.withIndex()) indexByRef[episodeRef(sourceId, e.episode)] = i
        val latest = positions.firstOrNull { it.r in indexByRef }
        if (latest != null) {
            val i = indexByRef.getValue(latest.r)
            val seen = latest.r in watched
            if (isResumable(latest) && !seen) return ResumeTarget(i, true, latest.p ?: 0)
            val finished = seen || (latest.p ?: 0) > MIN_RESUME_SEC
            val after = firstUnwatched(order, watched, sourceId, if (finished) i + 1 else i)
            if (after >= 0) return ResumeTarget(after, false, 0)
        }
        return ResumeTarget(firstUnwatched(order, watched, sourceId, 0).coerceAtLeast(0), false, 0)
    }

    fun firstUnwatched(order: List<SeasonEpisode>, watched: Set<String>, sourceId: String, start: Int): Int {
        for (i in start.coerceAtLeast(0) until order.size) {
            if (episodeRef(sourceId, order[i].episode) !in watched) return i
        }
        return -1
    }

    /** True when every episode of a list is watched (false for none). */
    fun allWatched(episodes: List<Episode>, watched: Set<String>, sourceId: String): Boolean =
        episodes.isNotEmpty() && episodes.all { episodeRef(sourceId, it) in watched }

    /**
     * The writes behind a watched mark on a series: for the whole series (`refs` null) or some
     * episodes. `allRefs`: every episode ref; `seriesWatched`: the series' own mark.
     *   - the whole series: every episode not already in that state, and the series mark;
     *   - unmarking episodes clears the series mark when it is set;
     *   - marking episodes sets the series mark when that leaves no known episode unwatched.
     */
    fun seriesWatchedWrite(allRefs: List<String>, watched: Set<String>, seriesWatched: Boolean, refs: List<String>?, on: Boolean): WatchedWrite {
        if (refs == null) return WatchedWrite(on, allRefs.filter { (it in watched) != on }, true)
        if (!on) return WatchedWrite(false, refs, seriesWatched)
        val marked = refs.toHashSet()
        val series = !seriesWatched && allRefs.isNotEmpty() && allRefs.all { it in watched || it in marked }
        return WatchedWrite(true, refs, series)
    }

    private const val TITLE_SEP = "[\\s\\-–—:·|.,_]*"
    private const val TITLE_CODE = "(?:[Ss]0*([0-9]+)\\s*[.\\-_ ]?\\s*[Ee]0*([0-9]+)|0*([0-9]+)[xX]0*([0-9]+))(?![0-9])"
    private val leadCode = Regex("^$TITLE_CODE$TITLE_SEP")
    private val trailCode = Regex("$TITLE_SEP$TITLE_CODE$")

    /**
     * An episode title without the noise panels wrap around it: "Captain Kindling - S01E02 - Last
     * Call" gives "Last Call". Strips a leading series name and a leading or trailing code for
     * this season and episode (S01E02, 1x02); "" when nothing else is left.
     */
    fun cleanEpisodeTitle(title: String, seriesName: String, season: Int, episode: Int): String {
        var t = title.trim()
        val series = seriesName.trim()
        if (series.isNotEmpty()) {
            if (t.equals(series, ignoreCase = true)) return ""
            if (t.startsWith(series, ignoreCase = true)) {
                val rest = t.substring(series.length)
                var i = 0
                while (i < rest.length && rest[i] == ' ') i++
                if (i < rest.length && rest[i] in "-–—:·|") t = rest.substring(i + 1).trim()
            }
        }
        leadCode.find(t)?.let { if (codeMatches(it, season, episode)) t = t.substring(it.value.length) }
        trailCode.find(t)?.let { if (codeMatches(it, season, episode)) t = t.substring(0, it.range.first) }
        t = t.trim()
        return if (series.isNotEmpty() && t.equals(series, ignoreCase = true)) "" else t
    }

    private fun codeMatches(found: MatchResult, season: Int, episode: Int): Boolean {
        val g = found.groupValues
        val (s, e) = if (g[1].isNotEmpty()) g[1] to g[2] else g[3] to g[4]
        return s.isNotEmpty() && e.isNotEmpty() && s.toIntOrNull() == season && e.toIntOrNull() == episode
    }

    /** The title an episode row shows, "" when the provider's title holds nothing of its own. */
    fun episodeTitle(e: SeasonEpisode, seriesName: String): String =
        cleanEpisodeTitle(e.episode.title, seriesName, e.season, e.episode.num)

    /** "S1 E2 · Title" (the player's subtitle), or the code alone. */
    fun episodeSubtitle(e: SeasonEpisode, seriesName: String): String {
        val code = episodeLabel(e.season, e.episode.num)
        val t = episodeTitle(e, seriesName)
        return if (t.isEmpty()) code else "$code · $t"
    }

    // ---- play requests ---------------------------------------------------------------------------

    /**
     * A movie's play request. Xtream lists some movies without a container; the details know it
     * (else mp4 is asked), so a movie without `ext` takes it from `info`.
     */
    fun movieRequest(sourceId: String, movie: Movie, info: MovieInfo?, startPosition: Int, fromStart: Boolean = false): VodPlay {
        val ext = info?.ext ?: ""
        val item = if (movie.ext.isEmpty() && ext.isNotEmpty()) movie.copy(ext = ext) else movie
        return VodPlay(
            kind = Kind.MOVIE,
            sourceId = sourceId,
            ref = ref(sourceId, Kind.MOVIE, movie.id),
            item = item,
            list = listOf(item),
            index = 0,
            startPosition = startPosition,
            title = movie.name,
            subtitle = metaLine(movie, info?.duration ?: 0),
            fromStart = fromStart,
        )
    }

    /**
     * An episode's play request, null when `index` names no episode. The list holds the episodes
     * of its season, which Up next walks; an episode without a still gets the series poster.
     */
    fun episodeRequest(sourceId: String, series: Series, order: List<SeasonEpisode>, index: Int, startPosition: Int, fromStart: Boolean = false): VodPlay? {
        val walk = seasonRun(order, index)
        if (walk.list.isEmpty()) return null
        val list = walk.list.map { if (it.episode.still.isEmpty()) it.episode.copy(still = series.poster) else it.episode }
        val at = walk.list[walk.index]
        return VodPlay(
            kind = Kind.EPISODE,
            sourceId = sourceId,
            ref = episodeRef(sourceId, at.episode),
            item = list[walk.index],
            list = list,
            index = walk.index,
            startPosition = startPosition,
            title = series.name,
            subtitle = episodeSubtitle(at, series.name),
            seriesRef = ref(sourceId, Kind.SERIES, series.id),
            series = series,
            season = at.season,
            fromStart = fromStart,
        )
    }
}

// The year, rating, added time and poster of a movie or series ("" and 0 for a channel).
private val CatalogItem.year: String
    get() = when (this) {
        is Movie -> year
        is Series -> year
        is Channel -> ""
    }

private val CatalogItem.rating: String
    get() = when (this) {
        is Movie -> rating
        is Series -> rating
        is Channel -> ""
    }

private val CatalogItem.added: Long
    get() = when (this) {
        is Movie -> added
        is Series -> added
        is Channel -> 0
    }

private val CatalogItem.poster: String
    get() = when (this) {
        is Movie -> poster
        is Series -> poster
        is Channel -> logo
    }

// ---- the grid's worker -------------------------------------------------------------------------------

/**
 * What [VodViews.open] is asked: the category, its group (for a provider category), the groups
 * the screen shows (for the special categories), the sort and filters, and the marks.
 */
data class VodOpen(
    val sourceId: String,
    val kind: String,
    val category: String,
    val groupIndex: Int = -1,
    val groupName: String = "",
    val groups: List<Group> = emptyList(),
    val sort: String = "added",
    val hideWatched: Boolean = false,
    val decade: Int = 0,
    val watched: Set<String> = emptySet(),
    val order: List<String> = emptyList(),
    /** The group's items when the caller just got them from the Catalog (an on-demand group). */
    val items: List<CatalogItem>? = null,
    /**
     * `Cache.generation` of the source as the caller read it before it asked for `items`: with it
     * the worker keeps them for the category's next open ([VodViews.holds]); -1 keeps nothing.
     */
    val itemsAt: Long = -1,
)

/**
 * Builds the Movies / Series grid off the main thread. It reads the catalog files the Catalog
 * worker wrote (no provider traffic happens here), applies parental filtering, the category, Hide
 * watched, the decade filter and the sort. One per browse screen; it keeps the whole catalog of
 * the last source between opens while the catalog and the visible groups stay the same, and the
 * items of the provider category on screen while the catalog stands.
 */
class VodViews(private val cache: Cache, private val store: Store, private val parental: Parental) {
    private class All(val key: String, val titles: List<VodTitle>)

    /** A provider category's items with `Cache.generation` as it was before they were read. */
    private class One(val key: String, val generation: Long, val items: List<CatalogItem>)

    // Both are written under this object's lock, which an open holds for as long as it reads,
    // and let go by `reset` without it. The two questions below read them without it, so the
    // main thread can ask while an open runs.
    @Volatile private var all: All? = null

    /**
     * The provider category opened last, [ONE_MAX] items at most. The screen shows its titles, so
     * this holds little the screen does not unless a decade or Hide watched leaves the grid fewer,
     * and a sort or a filter then decodes nothing, also for a category too large for the cache's
     * memory.
     */
    @Volatile private var one: One? = null

    /** True while the whole catalog of a source is kept: All and Recently added then open without reading a file. */
    val holdsCatalog: Boolean get() = all != null

    /**
     * True while the items of that provider category are kept and the source's catalog is as it
     * was when they were read: [open] then needs no `items`, so the caller need not ask the
     * Catalog for them.
     */
    fun holds(sourceId: String, kind: String, groupIndex: Int): Boolean =
        one?.let { it.key == "$sourceId|$kind|$groupIndex" && it.generation == cache.generation(sourceId) } == true

    /** Counts the resets, so an open can tell that one came while it read. */
    private val resets = AtomicInteger()

    /**
     * Forgets the loaded catalog (after a sync). Without the lock, so the main thread never waits
     * for an open in flight; that open then keeps nothing of what it read ([titles]), which may
     * be the catalog from before the sync.
     */
    fun reset() {
        resets.incrementAndGet()
        all = null
        one = null
    }

    /**
     * The view of a category. NOT_FOUND when the catalog files are gone (the cache can vanish):
     * ask the Catalog again, which syncs. `onProgress(done, total)` counts group files while an
     * open reads many; it is called on the worker's thread.
     */
    suspend fun open(args: VodOpen, onProgress: (done: Int, total: Int) -> Unit = { _, _ -> }): Outcome<VodView> =
        runInterruptible(Dispatchers.IO) {
            try {
                titles(args, onProgress).map { Vod.buildView(it, VodViewOptions(args.sourceId, args.kind, args.category, args.order, args.sort, args.hideWatched, args.decade, args.watched)) }
            } catch (e: InterruptedException) {
                throw e
            } catch (e: OutOfMemoryError) {
                // All of a playlist too large for the heap: what was read is let go and the screen
                // says it failed, instead of the app ending.
                reset()
                err(ErrorCode.UNKNOWN, "worker error: out of memory")
            } catch (e: Exception) {
                err(ErrorCode.UNKNOWN, "worker error: " + e.javaClass.simpleName)
            }
        }

    /**
     * The titles a category draws from: one group's, or every visible group's for the special
     * categories. Hidden items are left out; no id comes twice.
     */
    fun titles(args: VodOpen, onProgress: (Int, Int) -> Unit = { _, _ -> }): Outcome<List<VodTitle>> = synchronized(this) {
        // An open that was superseded while it waited for the one before it reads nothing: a walk
        // down the column must not decode each category it passed, one after the other.
        if (Thread.interrupted()) throw InterruptedException()
        val before = resets.get()
        try {
            read(args, onProgress)
        } finally {
            // A reset that came while this read: what was kept is let go, as when the reset waited
            // for the open. The sync time in the catalog's key counts seconds, and a sync can commit
            // twice within one (Stalker), so the key alone does not tell the two catalogs apart.
            if (resets.get() != before) {
                all = null
                one = null
            }
        }
    }

    private fun read(args: VodOpen, onProgress: (Int, Int) -> Unit): Outcome<List<VodTitle>> {
        val sourceId = args.sourceId
        val kind = args.kind
        if (!Vod.isSpecialCategory(args.category)) {
            val list = category(args) ?: return missing
            return Outcome.Ok(parental.filterItems(list, sourceId, kind, args.groupName).distinctBy { it.id }.map { VodTitle(it, args.groupName) })
        }
        one = null

        val meta = cache.meta(sourceId) ?: return missing
        val key = "$sourceId|$kind|${meta.syncedAt}|" + args.groups.joinToString(",") { it.index.toString() }
        all?.let { if (it.key == key) return Outcome.Ok(it.titles) }
        all = null
        // Continue watching and My List need a few titles, read by id; the whole catalog is read
        // and kept for All and Recently added only.
        if (args.category == "continue" || args.category == "mylist") return Outcome.Ok(saved(args))
        val out = whole(args, onProgress)
        all = All(key, out)
        return Outcome.Ok(out)
    }

    /** A provider category's items: the caller's, the ones kept from its last open, or the cache's. */
    private fun category(args: VodOpen): List<CatalogItem>? {
        val key = "${args.sourceId}|${args.kind}|${args.groupIndex}"
        // The generation from before the read (Cache.generation): a write that lands after it
        // leaves the kept list behind the catalog's number, and the next open reads again.
        val generation = if (args.items != null) args.itemsAt else cache.generation(args.sourceId)
        val list = args.items
            ?: one?.takeIf { it.key == key && it.generation == generation }?.items
            ?: cache.items(args.sourceId, args.kind, args.groupIndex, keep = true)
        one = if (list != null && generation >= 0 && list.size <= ONE_MAX) One(key, generation, list) else null
        return list
    }

    /**
     * The titles of Continue watching or My List, read by id (Cache, Reads by id) instead of
     * decoding group after group until all are found. A title comes from the first group of the
     * screen's list that lists it, holds it and does not hide it, which is where that walk found
     * it: the groups that list a wanted id are gone through in the list's order, each for the ids
     * still missing.
     */
    private fun saved(args: VodOpen): List<VodTitle> {
        val sourceId = args.sourceId
        val kind = args.kind
        val wanted = LinkedHashSet<String>()
        for (r in args.order) parseRef(r)?.let { if (it.sourceId == sourceId && it.kind == kind) wanted.add(it.id) }
        val out = ArrayList<VodTitle>()
        if (wanted.isEmpty()) return out
        val seen = HashSet<String>()
        val listed = HashMap<Int, ArrayList<String>>()
        for ((id, groups) in cache.locate(sourceId, kind, wanted)) for (g in groups) listed.getOrPut(g) { ArrayList() }.add(id)
        if (listed.isNotEmpty()) {
            // Nearly every title is held by the first group of the list that lists it. Those are
            // read in one call, which opens the id index once and each group file once; each item
            // is noted under the group it was read from.
            val first = HashMap<String, Int>()
            for (g in args.groups) listed[g.index]?.forEach { if (it !in first) first[it] = g.index }
            val read = HashMap<Int, HashMap<String, CatalogItem>>()
            for (hit in cache.find(sourceId, first.map { ItemWant(kind, it.key, it.value) })) {
                read.getOrPut(hit.groupIndex) { HashMap() }[hit.item.id] = hit.item
            }
            for (g in args.groups) {
                val ids = listed[g.index]?.filter { it !in seen } ?: continue
                if (ids.isEmpty()) continue
                if (Thread.interrupted()) throw InterruptedException()
                val found = ArrayList<CatalogItem>(ids.size)
                val again = ArrayList<String>()
                // An id not read from this group above is rare: its first group hid it, or did not
                // hold it (search.txt can list a title a group lost when it was fetched again).
                // This group's own file is asked for it.
                for (id in ids) read[g.index]?.get(id)?.let { found.add(it) } ?: again.add(id)
                if (again.isNotEmpty()) found.addAll(cache.itemsById(sourceId, kind, g.index, again).values)
                for (item in parental.filterItems(found, sourceId, kind, g.name)) if (seen.add(item.id)) out.add(VodTitle(item, g.name))
                if (out.size == wanted.size) return out
            }
        }
        // An Xtream group that was never opened on this device (or whose file is gone) still
        // lists what was being watched, rebuilt from the saved position and the cached details.
        if (args.category == "continue" && store.source(sourceId)?.type == "xtream" && parental.canRestore(sourceId, kind)) {
            for (entry in store.newestFirst(Store.POSITIONS)) {
                val r = if (kind == Kind.SERIES) entry.s ?: "" else entry.r
                val p = parseRef(r) ?: continue
                if (p.sourceId != sourceId || p.kind != kind || p.id !in wanted || p.id in seen) continue
                if (parental.isHidden(r, "")) continue
                out.add(VodTitle(resumeItem(sourceId, kind, p.id, entry)))
                seen.add(p.id)
            }
        }
        return out
    }

    /**
     * Every title of the screen's groups, for All and Recently added. The group files are decoded
     * on a few threads, up to that many groups ahead of this one, which filters and merges them in
     * the order of the list, so the answer is the one a walk through the files gives. The work is
     * local (no provider is asked), and no more than [WORKERS] decoded groups wait at a time.
     */
    private fun whole(args: VodOpen, onProgress: (Int, Int) -> Unit): List<VodTitle> {
        val sourceId = args.sourceId
        val kind = args.kind
        val groups = args.groups
        val out = ArrayList<VodTitle>()
        val seen = HashSet<String>()
        val pool = Executors.newFixedThreadPool(WORKERS)
        try {
            val ahead = ArrayDeque<Future<List<CatalogItem>?>>()
            var next = 0
            for ((i, g) in groups.withIndex()) {
                if (Thread.interrupted()) throw InterruptedException()
                while (next < groups.size && ahead.size < WORKERS) {
                    val index = groups[next++].index
                    // Null for a group without a file (an on-demand group nobody opened).
                    ahead.add(pool.submit(Callable { cache.items(sourceId, kind, index) }))
                }
                val list = try {
                    ahead.removeFirst().get()
                } catch (e: ExecutionException) {
                    throw e.cause ?: e
                }
                if (list != null) {
                    for (item in parental.filterItems(list, sourceId, kind, g.name)) if (seen.add(item.id)) out.add(VodTitle(item, g.name))
                }
                if (i % 5 == 4) onProgress(i + 1, groups.size)
            }
        } finally {
            // Also when the open was cancelled: the reads in flight end with their files.
            pool.shutdownNow()
        }
        return out
    }

    /** A title rebuilt from a saved position: its name from the entry, the rest from cached details. */
    private fun resumeItem(sourceId: String, kind: String, id: String, entry: Entry): CatalogItem {
        if (kind == Kind.SERIES) {
            val info = cache.readSeriesInfo(sourceId, id)
            // The entry is an episode's: "Show S1 E2".
            val label = entry.e ?: ""
            val name = if (label.isNotEmpty()) entry.n.removeSuffix(" $label") else entry.n
            return Series(
                id = id, name = info?.name?.takeIf { it.isNotEmpty() } ?: name, poster = info?.poster ?: "",
                year = info?.year ?: "", rating = info?.rating ?: "",
            )
        }
        val info = cache.readMovieInfo(sourceId, id)
        return Movie(
            id = id, name = info?.name?.takeIf { it.isNotEmpty() } ?: entry.n, poster = info?.poster ?: "", year = info?.year ?: "",
            rating = info?.rating ?: "", ext = info?.ext ?: "", needsInfo = if (info == null) true else null,
        )
    }

    private val missing = err(ErrorCode.NOT_FOUND, "catalog not cached")

    private companion object {
        /**
         * The most items of a category the worker keeps, about 8 MB: with a decade chosen the grid
         * holds a fraction of them, and the rest would stay in memory for a sort that may never
         * come. A larger category is read again, as every category was before.
         */
        const val ONE_MAX = 20_000

        /** Threads decoding group files for All: the cores but one, which the screen keeps, three at most. */
        val WORKERS = (Runtime.getRuntime().availableProcessors() - 1).coerceIn(1, 3)
    }
}
