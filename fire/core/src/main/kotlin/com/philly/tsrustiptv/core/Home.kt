// The logic behind Home, Search and Library (home area), a port of
// roku/app/components/lib/Home.brs and HomeLayout.brs, free of Android so HomeTest runs it on the
// JVM. HomeData.kt resolves the Store's refs; this file turns the result into cards and rails and
// decides what a key does on a card.
//
//   Requests    requestLists(names): the Store lists HomeResolver.load resolves
//   Cards       cards, homeRails, librarySections, searchRails
//   Saved Home  saved, fromSaved: what the next start draws before its first load
//   Actions     heroActions, menuItems, defaultAction, playAction, playRequest
//   Layout      cardMetrics, visibleCount, railOffset, pageY (in dp), railAhead
//   Searches    pushRecent, recentSearches, saveRecentSearch, removeRecentSearch; SearchFlow
//
// Words come from the app's string resources: the few sentences built here go through HomeWords,
// and actions carry a label key (HomeLabel) the app maps to a string.
package com.philly.tsrustiptv.core

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonPrimitive

/** The sentences this file builds. */
interface HomeWords {
    /** "{time} left" */
    fun left(time: String): String

    /** "Resume at {time}" */
    fun resumeAt(time: String): String

    /** "1 season", "{count} seasons" */
    fun seasons(count: Int): String

    /** "Rated {rating}" */
    fun rated(rating: String): String
}

/** Label keys of actions and menu entries (the Roku string keys). */
object HomeLabel {
    const val RESUME = "action.resume"
    const val PLAY = "action.play"
    const val WATCH = "action.watch"
    const val DETAILS = "action.details"
    const val EPISODES = "action.episodes"
    const val SERIES = "action.series"
    const val START = "action.start"
    const val ADD_MYLIST = "action.addMyList"
    const val REMOVE_MYLIST = "action.removeMyList"
    const val ADD_FAV = "action.addFav"
    const val REMOVE_FAV = "action.removeFav"
    const val REMOVE_RESUME = "action.removeResume"
    const val WATCHED = "action.watched"
    const val REMOVE_HISTORY = "action.removeHistory"
    const val OPEN_LIVE = "action.openLive"
}

/** What a card can do. `id` is play, resume, start, details, series, openLive, fav, mylist, removeResume, watched or removeHistory. */
data class HomeAction(val id: String, val label: String, val icon: String = "")

/**
 * One card. `key` is its ref; `kind` live, movie, series or episode. `item` is the catalog item
 * (null for an episode, and for a title the cache no longer holds); an episode card has `episode`
 * (null when its series info isn't cached), its `series`, and the season's `list` with its `index`.
 * `listId` names the rail it sits in, which decides its menu.
 */
data class HomeCard(
    val key: String,
    val kind: String,
    val sourceId: String,
    val id: String,
    val listId: String,
    val cardType: String = POSTER,
    val title: String = "",
    val subtitle: String = "",
    val image: String = "",
    val progress: Double = 0.0,
    val watched: Boolean = false,
    val item: CatalogItem? = null,
    val episode: Episode? = null,
    val group: String = "",
    val groupIndex: Int? = null,
    val position: Int = 0,
    val duration: Int = 0,
    val quality: String = "",
    val series: Series? = null,
    val seriesId: String = "",
    val list: List<Episode> = emptyList(),
    val index: Int = -1,
    val season: Int = 0,
    /** The title (or an episode's series) was rebuilt from a saved ref: its details are missing. */
    val needsInfo: Boolean = false,
) {
    /** False for a card whose item couldn't be found: it can open its series at most. */
    val hasItem: Boolean get() = item != null || episode != null

    /** When the title was added to its catalog (movies and series). */
    val added: Long
        get() = when (val i = item) {
            is Movie -> i.added
            is Series -> i.added
            else -> 0
        }

    companion object {
        const val POSTER = "poster"
        const val CHANNEL = "channel"
        const val WIDE = "wide"
    }
}

/** A row of cards. `kind` is set on search rails. */
data class HomeRail(val id: String, val cardType: String, val cards: List<HomeCard>, val kind: String = "")

/** Why a title or channel is at the top of Home. */
enum class HeroWhy { RESUME, LIVE, SAVED, NEW }

/** One pick for the top of Home: what it opens and why it is there. */
data class HomeHero(val card: HomeCard, val why: HeroWhy) {
    val resume: Boolean get() = why == HeroWhy.RESUME
}

/** What the hero's line shows of a title's details (from MovieInfo or SeriesInfo). */
@Serializable
data class HeroInfo(
    val year: String = "",
    val genre: String = "",
    val duration: Int = 0,
    val seasons: Int = 0,
    val rating: String = "",
    val plot: String = "",
    val backdrop: String = "",
)

fun MovieInfo.hero(): HeroInfo = HeroInfo(year, genre, duration, 0, rating, plot, backdrop)

fun SeriesInfo.hero(): HeroInfo = HeroInfo(year, genre, 0, seasons.size, rating, plot, backdrop)

/** The size of a card in dp: the picture or tile, its height with the text under it, card plus gap. */
data class CardMetrics(val w: Int, val h: Int, val total: Int, val stride: Int)

/** A details request for a title rebuilt from a saved ref. `kind` is movie or series. */
data class MissingDetails(val ref: String, val sourceId: String, val kind: String, val id: String)

/** What a channel card shows from the guide. */
data class NowPatch(val subtitle: String, val progress: Double)

/** A card's playback request, which the app turns into its PlayRequest. */
data class HomePlay(
    val mode: String,
    val kind: String,
    val sourceId: String,
    val item: Playable,
    val list: List<Playable>,
    val index: Int,
    val startPosition: Int,
    val title: String,
    val subtitle: String,
    val groupName: String = "",
    val groupIndex: Int? = null,
    val series: Series? = null,
    val seriesId: String? = null,
    val seriesRef: String? = null,
    val season: Int? = null,
    /** The person asked for the beginning: the player must not resume a saved position. */
    val fromStart: Boolean = false,
    /** Channel id to its own group name, for a zapping list that mixes groups (parental checks). */
    val groupNames: Map<String, String> = emptyMap(),
)

class Home(private val store: Store, private val parental: Parental, private val words: HomeWords) {

    companion object {
        // The Store lists a screen asks for.
        const val RESUME = "resume"
        const val FAVORITES = "favorites"
        const val FAV_LIVE = "favLive"
        const val HISTORY = "history"
        const val MYLIST = "mylist"

        /** Cards in Home's Continue watching rail. */
        const val RESUME_MAX = 60

        /** The rows of Home that are made from more than one list ([homeRows]). */
        const val UP_NEXT = "upNext"
        const val ON_NOW = "onNow"

        /** Half-watched titles and favourite channels in Up next, and the picks at the top of Home. */
        const val NEXT_TITLES = 6
        const val NEXT_CHANNELS = 8
        const val PICKS = 6

        /** The Store lists Home's rails are made from. */
        val homeLists = listOf(RESUME, FAV_LIVE, HISTORY, MYLIST)

        /** Cards of each rail the saved Home holds: a page of the widest one and some to spare. */
        const val SAVED_CARDS = 12

        /** How many cards each of Home's Store rails shows: what `HomeResolver.load` resolves for Home. */
        val railLimits = mapOf(RESUME to RESUME_MAX, FAV_LIVE to 30, HISTORY to 20, MYLIST to 30)

        /** The library tabs in order. */
        val libraryTabs = listOf("favorites", "mylist", "resume", "recent")

        // ---- layout ------------------------------------------------------------------------------

        /** A rail's title line with the gap under it, in dp (room too for a card growing on focus). */
        const val RAIL_HEADER = 32

        /**
         * "poster": 2:3 (110x165), the focused one's title under it; "channel": a 16:9 card of the
         * channel (160x90) with what's on and its name under it; "wide": the same, larger (201x113),
         * for Up next. Seven posters, five channels or four wide cards fit the 864 dp content width.
         */
        fun cardMetrics(cardType: String): CardMetrics = when (cardType) {
            HomeCard.CHANNEL -> CardMetrics(160, 90, 138, 176)
            HomeCard.WIDE -> CardMetrics(201, 113, 161, 221)
            else -> CardMetrics(110, 165, 190, 125)
        }

        /** A rail's height: title, gap, cards. */
        fun railHeight(cardType: String): Int = RAIL_HEADER + cardMetrics(cardType).total

        /** Cards that fit wholly in a rail `viewWidth` wide with cards `stride` apart (card + gap). */
        fun visibleCount(viewWidth: Int, cardW: Int, stride: Int): Int =
            if (stride <= 0) 1 else (Math.floorDiv(viewWidth - cardW, stride) + 1).coerceAtLeast(1)

        /**
         * The first card shown so that `index` stays in view, moving as little as possible from
         * `offset`. 0 when everything fits.
         */
        fun railOffset(index: Int, offset: Int, visible: Int, count: Int): Int {
            if (count <= visible) return 0
            var o = offset
            if (index < o) o = index
            if (index > o + visible - 1) o = index - visible + 1
            return o.coerceIn(0, count - visible)
        }

        /**
         * The page's y so that a row at `rowY` (page coordinates), `rowH` tall, is in view: 0 while
         * it fits above `bottomY` unscrolled, else the row's top at `topY`.
         */
        fun pageY(rowY: Int, rowH: Int, topY: Int, bottomY: Int): Int = if (rowY + rowH <= bottomY) 0 else topY - rowY

        /**
         * The rail Home composes ahead of the view once the view has rested: the one under the last
         * of `inView`. Null past the last rail, and while focus is in the tab bar: a Home opened from
         * there composes what is in view, and nothing under the footer until focus comes down.
         */
        fun railAhead(rails: List<String>, inView: List<String>, tabsFocused: Boolean): String? =
            if (tabsFocused) null else rails.getOrNull(rails.indexOfLast { it in inView } + 1)

        // ---- actions that need no state ----------------------------------------------------------

        /** Opening, playing and Live TV ask for the PIN on a locked card; toggles don't. */
        fun needsGate(action: String): Boolean = action in setOf("play", "resume", "start", "details", "series", "openLive")

        /**
         * What Select on a card does: "resume" (resume cards), "play" (channels), "details"
         * (movies, series), "series" (an episode whose episode item couldn't be found).
         */
        fun defaultAction(card: HomeCard): String = when {
            card.kind == Kind.LIVE -> "play"
            card.kind == Kind.EPISODE -> if (card.episode == null) "series" else "resume"
            card.listId == RESUME && card.position > 0 -> "resume"
            else -> "details"
        }

        /** What Play on a card does: playback, or the series page for a series. */
        fun playAction(card: HomeCard): String = when (card.kind) {
            Kind.SERIES -> "details"
            Kind.EPISODE -> "resume"
            else -> "play"
        }

        /** The hint label key for Select on a card. */
        fun okLabel(card: HomeCard): String = when (defaultAction(card)) {
            "play" -> HomeLabel.WATCH
            "resume" -> HomeLabel.RESUME
            "series" -> HomeLabel.SERIES
            else -> if (card.kind == Kind.SERIES) HomeLabel.EPISODES else HomeLabel.DETAILS
        }

        /** The store list a library rail removes from, by rail id. */
        fun listSection(listId: String): String = when {
            listId.startsWith("fav") -> Store.FAVORITES
            listId.startsWith("mylist") -> Store.MYLIST
            listId == RESUME -> Store.POSITIONS
            listId == HISTORY -> Store.HISTORY
            else -> ""
        }

        /** The list of `requestLists` a library tab is made from (`librarySections` reads it). */
        fun tabList(tabId: String): String = when (tabId) {
            "mylist" -> MYLIST
            "resume" -> RESUME
            "recent" -> HISTORY
            else -> FAVORITES
        }

        /** The store list a library tab shows (and Clear empties). */
        fun tabSection(tabId: String): String = when (tabId) {
            "favorites" -> Store.FAVORITES
            "mylist" -> Store.MYLIST
            "resume" -> Store.POSITIONS
            "recent" -> Store.HISTORY
            else -> ""
        }

        /** The first of [pickHeroes]: the top Continue watching card, else the newest title. */
        fun pickHero(rails: List<HomeRail>): HomeHero? = pickHeroes(rails).firstOrNull()

        /**
         * What the top of Home offers, at most [PICKS] of `rails` ([homeRails]): the title half
         * watched last, or the newest one when there is none; then in turn something new, a
         * favourite channel, a title of My List and the other half-watched ones. Nothing twice.
         */
        fun pickHeroes(rails: List<HomeRail>): List<HomeHero> {
            fun of(id: String) = rails.firstOrNull { it.id == id }?.cards ?: emptyList()
            val resume = of(RESUME).map { HomeHero(it, HeroWhy.RESUME) }
            val movies = of("recentMovie")
            val series = of("recentSeries")
            val seriesFirst = (series.firstOrNull()?.added ?: -1) > (movies.firstOrNull()?.added ?: -1)
            val new = (if (seriesFirst) takingTurns(series, movies) else takingTurns(movies, series)).map { HomeHero(it, HeroWhy.NEW) }
            val live = (of(FAV_LIVE) + of(HISTORY)).map { HomeHero(it, HeroWhy.LIVE) }
            val saved = of(MYLIST).filter { !it.watched }.map { HomeHero(it, HeroWhy.SAVED) }
            val rounds = listOf(resume, new, live, saved)
            val out = LinkedHashMap<String, HomeHero>()
            var i = 0
            while (out.size < PICKS && rounds.any { i < it.size }) {
                for (list in rounds) {
                    val pick = list.getOrNull(i) ?: continue
                    if (out.size < PICKS) out.putIfAbsent(pick.card.key, pick)
                }
                i++
            }
            return out.values.toList()
        }

        /** The two lists as one, an entry of each in turn, `first`'s first; the longer one's rest ends it. */
        fun <T> takingTurns(first: List<T>, second: List<T>): List<T> {
            val out = ArrayList<T>(first.size + second.size)
            for (i in 0 until maxOf(first.size, second.size)) {
                first.getOrNull(i)?.let(out::add)
                second.getOrNull(i)?.let(out::add)
            }
            return out
        }

        /**
         * The rows Home shows, in order, from its rails ([homeRails]), empty ones included:
         * - Up next: half-watched titles and favourite channels, taking turns.
         * - On now: the other favourite channels, then the ones watched last. No channel twice.
         * - New movies, new shows, My List.
         *
         * A card keeps the list it came from (`listId`), which decides its menu and what zapping
         * walks through.
         */
        fun homeRows(rails: List<HomeRail>): List<HomeRail> {
            fun of(id: String) = rails.firstOrNull { it.id == id }?.cards ?: emptyList()
            val favorites = of(FAV_LIVE)
            val next = favorites.take(NEXT_CHANNELS)
            val shown = next.mapTo(HashSet()) { it.key }
            return listOf(
                HomeRail(UP_NEXT, HomeCard.WIDE, takingTurns(of(RESUME).take(NEXT_TITLES), next)),
                HomeRail(ON_NOW, HomeCard.CHANNEL, (favorites.drop(NEXT_CHANNELS) + of(HISTORY)).filter { shown.add(it.key) }),
                HomeRail("recentMovie", HomeCard.POSTER, of("recentMovie")),
                HomeRail("recentSeries", HomeCard.POSTER, of("recentSeries")),
                HomeRail(MYLIST, HomeCard.POSTER, of(MYLIST)),
            )
        }

        /** One details request per missing movie or parent series, even with several saved episodes. */
        fun missingDetails(cards: List<HomeCard>, asked: Set<String>): List<MissingDetails> {
            val seen = HashSet(asked)
            val out = ArrayList<MissingDetails>()
            for (card in cards) {
                if (!card.needsInfo) continue
                val kind = if (card.kind == Kind.EPISODE) Kind.SERIES else card.kind
                val id = if (card.kind == Kind.EPISODE) card.seriesId else card.id
                val ref = ref(card.sourceId, kind, id)
                if (id.isNotEmpty() && seen.add(ref)) out.add(MissingDetails(ref, card.sourceId, kind, id))
            }
            return out
        }

        /** Channel cards grouped by source, for the guide's nowNext. */
        fun channelsBySource(cards: List<HomeCard>): List<Pair<String, List<Channel>>> {
            val out = LinkedHashMap<String, ArrayList<Channel>>()
            for (c in cards) {
                val channel = c.item as? Channel ?: continue
                out.getOrPut(c.sourceId) { ArrayList() }.add(channel)
            }
            return out.map { it.key to it.value }
        }

        /**
         * Finds out what is on for the channels of `cards`, for those `lines` (by source, then
         * channel id) has no answer for or an old one. What the guide holds comes first and at
         * once; then the provider is asked for the others, one channel at a time in the cards'
         * order, so each line shows with its own answer. `show` runs after each, with the ids
         * answered. `guide` as in [LiveGuide]; a source it fails for is left for the next call.
         */
        suspend fun whatsOn(
            cards: List<HomeCard>,
            lines: MutableMap<String, MutableMap<String, NowEntry>>,
            guide: suspend (sourceId: String, channels: List<Channel>, fetch: Boolean) -> Map<String, NowNext>?,
            show: (sourceId: String, ids: Set<String>) -> Unit,
        ) {
            val waiting = ArrayList<Pair<String, Channel>>()
            val failed = HashSet<String>()

            suspend fun ask(sourceId: String, channels: List<Channel>, fetch: Boolean): Map<String, NowNext>? {
                if (sourceId in failed) return null
                val answer = guide(sourceId, channels, fetch)
                if (answer == null) {
                    failed.add(sourceId)
                    return null
                }
                val at = nowSec()
                val known = lines.getOrPut(sourceId) { HashMap() }
                // A failed or ended listing comes back with nothing on now: marked all the same.
                for ((id, v) in answer) known[id] = NowEntry(at, v.now, v.next)
                if (answer.isNotEmpty()) show(sourceId, answer.keys)
                return answer
            }

            for ((sourceId, channels) in channelsBySource(cards)) {
                val due = Live.staleChannels(channels, 0, channels.lastIndex, lines[sourceId] ?: emptyMap(), nowSec(), LiveGuide.MAX_AGE)
                // A favourite is often in the history too. A channel without an id is never answered.
                for (part in due.filter { it.id.isNotEmpty() }.distinctBy { it.id }.chunked(LiveGuide.PART)) {
                    val held = ask(sourceId, part, false) ?: break
                    part.filter { it.id !in held }.mapTo(waiting) { sourceId to it }
                }
            }
            for ((sourceId, channel) in waiting) ask(sourceId, listOf(channel), true)
        }

        /** What a channel card shows from nowNext's answer, or null when the guide has nothing on now. */
        fun nowPatch(card: HomeCard, nowNext: Map<String, NowNext>, nowSec: Long): NowPatch? {
            val now = nowNext[card.id]?.now ?: return null
            if (now.title.isEmpty()) return null
            return NowPatch(now.title, fraction(nowSec - now.start, now.stop - now.start))
        }

        /** The recent searches with `query` first: trimmed, no repeat (case aside), at most `max`. */
        fun pushRecent(list: List<String>, query: String, max: Int): List<String> {
            val q = query.trim()
            val out = ArrayList<String>()
            if (q.isNotEmpty()) out.add(q)
            for (old in list) {
                val s = old.trim()
                if (s.isNotEmpty() && !s.equals(q, ignoreCase = true) && out.size < max) out.add(s)
            }
            return out
        }
    }

    // ---- requests --------------------------------------------------------------------------------

    /** The Store entries a screen asks HomeResolver to resolve: newest first, capped. */
    fun requestLists(names: List<String>): Map<String, List<HomeEntry>> {
        val out = LinkedHashMap<String, List<HomeEntry>>()
        // Worked out once per source and kind, not per entry: the answer looks through every hidden key.
        val restores = HashMap<String, Boolean>()
        for (name in names) {
            when (name) {
                RESUME -> out[name] = store.continueWatching().map { entry ->
                    val p = parseRef(entry.r)
                    // A title the catalog dropped comes back from its saved name, unless its
                    // category might be one parental controls hide.
                    HomeEntry(
                        entry,
                        p != null && restores.getOrPut("${p.sourceId}|${p.kind}") {
                            store.source(p.sourceId)?.type == "xtream" && parental.canRestore(p.sourceId, p.kind)
                        },
                    )
                }
                FAVORITES -> out[name] = take(store.newestFirst(Store.FAVORITES), Store.caps.getValue(Store.FAVORITES), "")
                FAV_LIVE -> out[name] = take(store.newestFirst(Store.FAVORITES), 30, Kind.LIVE)
                HISTORY -> out[name] = take(store.history(), Store.caps.getValue(Store.HISTORY), Kind.LIVE)
                MYLIST -> out[name] = take(store.newestFirst(Store.MYLIST), Store.caps.getValue(Store.MYLIST), "")
            }
        }
        return out
    }

    /** The first `limit` entries of a list (of one ref kind when `kind` is set). */
    private fun take(list: List<Entry>, limit: Int, kind: String): List<HomeEntry> =
        list.asSequence().filter { kind.isEmpty() || parseRef(it.r)?.kind == kind }.take(limit).map { HomeEntry(it) }.toList()

    // ---- cards -----------------------------------------------------------------------------------

    /**
     * Cards for one resolved list. Items that are gone or hidden by parental controls drop out.
     * At most `limit` cards.
     */
    fun cards(listId: String, resolved: List<Resolved>?, limit: Int): List<HomeCard> {
        val out = ArrayList<HomeCard>()
        for (r in resolved ?: emptyList()) {
            if (out.size >= limit) break
            cardFromResolved(listId, r.entry, r.res)?.let { out.add(it) }
        }
        return out
    }

    /** True when a resolved entry of list `listId` becomes a card: `HomeResolver.load` counts a rail's cards with it. */
    fun shows(listId: String, resolved: Resolved): Boolean = cardFromResolved(listId, resolved.entry, resolved.res) != null

    private fun cardFromResolved(listId: String, entry: Entry, res: HomeRes?): HomeCard? {
        if (res == null) return null
        // A rebuilt title's category is unknown: the rule that let it be rebuilt is asked again
        // here, since the cards may be built later than the load (a category hidden meanwhile).
        if (res.restored && !parental.canRestore(res.sourceId, res.kind)) return null
        if (res.kind == Kind.EPISODE) {
            if (res.episode == null && res.series == null) return null
            val seriesRef = ref(res.sourceId, Kind.SERIES, res.seriesId)
            if (parental.isHidden(res.ref, res.group) || parental.isHidden(seriesRef, res.group)) return null
            val label = entry.e?.takeIf { it.isNotEmpty() } ?: res.episode?.let { episodeLabel(res.season, it.num) } ?: ""
            val card = HomeCard(
                key = res.ref, kind = Kind.EPISODE, sourceId = res.sourceId, id = res.id, listId = listId,
                title = res.series?.name?.takeIf { it.isNotEmpty() } ?: entry.n,
                image = res.series?.poster?.takeIf { it.isNotEmpty() } ?: res.episode?.still ?: "",
                episode = res.episode, group = res.group, groupIndex = res.groupIndex,
                series = res.series, seriesId = res.seriesId, list = res.list, index = res.index, season = res.season,
                needsInfo = res.needsInfo,
            )
            return applyResume(card, entry, label)
        }
        val item = res.item ?: return null
        if (parental.isHidden(res.ref, res.group)) return null
        val card = itemCard(listId, res.kind, res.sourceId, item, res.group, res.groupIndex)
        return if (listId == RESUME) applyResume(card, entry, "") else card
    }

    /** A card for a catalog item (search results and Recently added use it directly). */
    fun itemCard(listId: String, kind: String, sourceId: String, item: CatalogItem, group: String, groupIndex: Int? = null): HomeCard {
        val key = ref(sourceId, kind, item.id)
        val base = HomeCard(
            key = key, kind = kind, sourceId = sourceId, id = item.id, listId = listId, title = item.name,
            item = item, group = group, groupIndex = groupIndex,
        )
        return when (item) {
            is Channel -> base.copy(cardType = HomeCard.CHANNEL, image = item.logo, subtitle = group, quality = item.quality)
            is Movie -> marks(base.copy(image = item.poster, subtitle = item.year, needsInfo = item.needsInfo == true))
            is Series -> marks(base.copy(image = item.poster, subtitle = item.year))
        }
    }

    /** The resume bar and the watched tick of a movie or series card. */
    private fun marks(card: HomeCard): HomeCard {
        val watched = store.isWatched(card.key)
        val saved = store.position(card.key)
        val progress = if (watched || saved == null) 0.0 else fraction(saved.p ?: 0, saved.d ?: 0)
        return card.copy(progress = progress, watched = watched)
    }

    /** Resume details from a positions entry: progress, position, and "S1 E2 · 12m left". */
    private fun applyResume(card: HomeCard, entry: Entry, label: String): HomeCard {
        val p = entry.p ?: 0
        val d = entry.d ?: 0
        val remain = remainText(p, d)
        val subtitle = when {
            label.isNotEmpty() && remain.isNotEmpty() -> "$label · $remain"
            label.isNotEmpty() -> label
            else -> remain
        }
        return card.copy(position = p, duration = d, progress = fraction(p, d), subtitle = subtitle)
    }

    /** "12m left", or "Resume at 4:05" when the length is unknown, "" without a position. */
    fun remainText(position: Int, duration: Int): String = when {
        duration > position && position > 0 -> words.left(durationText((duration - position).toLong()))
        position > 0 -> words.resumeAt(positionText(position.toLong()))
        else -> ""
    }

    /** Cards for Recently added, without hidden ones. */
    fun recentCards(listId: String, kind: String, entries: List<RecentEntry>, limit: Int): List<HomeCard> {
        val out = ArrayList<HomeCard>()
        // An item listed in two groups is one card.
        val seen = HashSet<String>()
        for (e in entries) {
            if (out.size >= limit) break
            val ref = ref(e.sourceId, kind, e.item.id)
            if (!parental.isHidden(ref, e.group) && seen.add(ref)) out.add(itemCard(listId, kind, e.sourceId, e.item, e.group, e.groupIndex))
        }
        return out
    }

    /**
     * The rails Home is made from (empty ones included): [homeRows] arranges them for the screen.
     * `data` is the resolver's answer for lists resume, favLive, history and mylist.
     */
    fun homeRails(data: HomeLoad): List<HomeRail> = listOf(
        HomeRail(RESUME, HomeCard.POSTER, cards(RESUME, data.lists[RESUME], railLimits.getValue(RESUME))),
        HomeRail(FAV_LIVE, HomeCard.CHANNEL, cards(FAV_LIVE, data.lists[FAV_LIVE], railLimits.getValue(FAV_LIVE))),
        HomeRail(HISTORY, HomeCard.CHANNEL, cards(HISTORY, data.lists[HISTORY], railLimits.getValue(HISTORY))),
        HomeRail(MYLIST, HomeCard.POSTER, cards(MYLIST, data.lists[MYLIST], railLimits.getValue(MYLIST))),
        HomeRail("recentMovie", HomeCard.POSTER, recentCards("recentMovie", Kind.MOVIE, data.recentMovies, 30)),
        HomeRail("recentSeries", HomeCard.POSTER, recentCards("recentSeries", Kind.SERIES, data.recentSeries, 30)),
    )

    // ---- the saved Home --------------------------------------------------------------------------

    /**
     * What the next start may draw before its first load, from the load Home shows (its lists are
     * [homeLists]), the `sources` it was made from and the hero's details with their card's key.
     */
    fun saved(data: HomeLoad, sources: List<String>, hero: Pair<String, HeroInfo>?): SavedHome {
        val logins = HashMap<String, List<String>>()

        // A picture's address is kept unless it carries a login: user info, a query, or a part of
        // the path that is the source's own.
        fun image(sourceId: String, url: String): String {
            val login = logins.getOrPut(sourceId) {
                store.source(sourceId)?.let { listOf(it.username, it.password, it.mac) }.orEmpty().filter { it.isNotEmpty() }
            }
            return if ('?' in url || '@' in url || url.split('/').any { it in login }) "" else url
        }

        fun channel(sourceId: String, c: Channel) = Channel(c.id, c.name, logo = image(sourceId, c.logo), quality = c.quality)
        fun movie(sourceId: String, m: Movie) = Movie(m.id, m.name, image(sourceId, m.poster), year = m.year, rating = m.rating, added = m.added)
        fun series(sourceId: String, s: Series) = Series(s.id, s.name, image(sourceId, s.poster), year = s.year, rating = s.rating, added = s.added)

        fun title(r: HomeRes): SavedCard {
            val item = r.item
            return SavedCard(
                r.ref, r.group, r.groupIndex,
                live = (item as? Channel)?.let { channel(r.sourceId, it) },
                movie = (item as? Movie)?.let { movie(r.sourceId, it) },
                series = (item as? Series ?: r.series)?.let { series(r.sourceId, it) },
                episode = r.episode?.let { Episode(it.id, it.num, it.title, still = image(r.sourceId, it.still)) },
                seriesId = r.seriesId, season = r.season, restored = r.restored,
            )
        }

        fun recent(kind: String, entries: List<RecentEntry>): List<SavedCard> = entries.asSequence()
            .map { HomeRes(ref(it.sourceId, kind, it.item.id), kind, it.sourceId, it.item.id, it.groupIndex, it.group, it.item) }
            .filter { !parental.isHidden(it.ref, it.group) }
            .take(SAVED_CARDS).map(::title).toList()

        val heroSource = hero?.let { parseRef(it.first)?.sourceId } ?: ""
        return SavedHome(
            v = SavedHome.FORMAT,
            sources = sources,
            titles = homeLists.flatMap { name ->
                data.lists[name].orEmpty().asSequence().filter { shows(name, it) }.take(SAVED_CARDS).mapNotNull { it.res }.map(::title).toList()
            }.distinctBy { it.ref },
            recentMovies = recent(Kind.MOVIE, data.recentMovies),
            recentSeries = recent(Kind.SERIES, data.recentSeries),
            heroKey = hero?.first ?: "",
            hero = hero?.second?.let { it.copy(backdrop = image(heroSource, it.backdrop)) },
        )
    }

    /**
     * The load a saved Home stands for, to be shown until the first real one is there. The lists
     * are the Store's of now, in their order and with their positions, without the entries the
     * file has no title for: what was removed or watched since is not in it. [homeRails] makes the
     * cards under the parental rules of now, as from any load. Null when the sources differ.
     */
    fun fromSaved(saved: SavedHome): HomeLoad? {
        if (saved.sources != store.sources().map { it.id }) return null
        val titles = saved.titles.associateBy { it.ref }
        return HomeLoad(
            lists = requestLists(homeLists).mapValues { (_, entries) ->
                entries.mapNotNull { e -> titles[e.entry.r]?.let { Resolved(e.entry, it.res()) } }
            },
            recentMovies = saved.recentMovies.mapNotNull { it.recent() },
            recentSeries = saved.recentSeries.mapNotNull { it.recent() },
        )
    }

    /**
     * The rails of one library tab, empty ones left out. `data` is the resolver's answer for lists
     * favorites, mylist, resume and history. Rail ids: favLive, favMovie, favSeries, mylistMovie,
     * mylistSeries, resume, history.
     */
    fun librarySections(tabId: String, data: HomeLoad): List<HomeRail> {
        val out = ArrayList<HomeRail>()
        fun push(id: String, cardType: String, cards: List<HomeCard>) {
            if (cards.isNotEmpty()) out.add(HomeRail(id, cardType, cards.map { it.copy(listId = id) }))
        }
        when (tabId) {
            "favorites" -> {
                val cards = cards(FAVORITES, data.lists[FAVORITES], Store.caps.getValue(Store.FAVORITES))
                push("favLive", HomeCard.CHANNEL, cards.filter { it.kind == Kind.LIVE })
                push("favMovie", HomeCard.POSTER, cards.filter { it.kind == Kind.MOVIE })
                push("favSeries", HomeCard.POSTER, cards.filter { it.kind == Kind.SERIES })
            }
            "mylist" -> {
                val cards = cards(MYLIST, data.lists[MYLIST], Store.caps.getValue(Store.MYLIST))
                push("mylistMovie", HomeCard.POSTER, cards.filter { it.kind == Kind.MOVIE })
                push("mylistSeries", HomeCard.POSTER, cards.filter { it.kind == Kind.SERIES })
            }
            "resume" -> push(RESUME, HomeCard.POSTER, cards(RESUME, data.lists[RESUME], Store.caps.getValue(Store.POSITIONS)))
            "recent" -> push(HISTORY, HomeCard.CHANNEL, cards(HISTORY, data.lists[HISTORY], Store.caps.getValue(Store.HISTORY)))
        }
        return out
    }

    /** Search results as rails: Channels, Movies, Series, without hidden items. Empty rails included. */
    fun searchRails(results: List<ItemHit>): List<HomeRail> {
        val rails = listOf(
            Triple("searchLive", Kind.LIVE, HomeCard.CHANNEL),
            Triple("searchMovie", Kind.MOVIE, HomeCard.POSTER),
            Triple("searchSeries", Kind.SERIES, HomeCard.POSTER),
        )
        return rails.map { (id, kind, cardType) ->
            val cards = results.filter { it.kind == kind && !parental.isHidden(it.ref, it.group) }
                .map { itemCard(id, kind, it.sourceId, it.item, it.group, it.groupIndex) }
            HomeRail(id, cardType, cards, kind)
        }
    }

    // ---- hero ------------------------------------------------------------------------------------

    /** The hero's buttons, the main one first. */
    fun heroActions(card: HomeCard): List<HomeAction> = when (card.kind) {
        Kind.EPISODE ->
            if (card.episode == null) {
                listOf(HomeAction("series", HomeLabel.SERIES, "series"))
            } else {
                listOf(HomeAction("resume", HomeLabel.RESUME, "play"), HomeAction("series", HomeLabel.SERIES, "series"))
            }
        Kind.SERIES -> listOf(
            HomeAction("details", HomeLabel.EPISODES, "series"),
            if (store.inMyList(card.key)) HomeAction("mylist", HomeLabel.REMOVE_MYLIST, "check") else HomeAction("mylist", HomeLabel.ADD_MYLIST, "plus"),
        )
        Kind.MOVIE -> listOf(
            if (card.position > 0) HomeAction("resume", HomeLabel.RESUME, "play") else HomeAction("play", HomeLabel.PLAY, "play"),
            HomeAction("details", HomeLabel.DETAILS, "info"),
        )
        else -> listOf(HomeAction("play", HomeLabel.WATCH, "play"), HomeAction("openLive", HomeLabel.OPEN_LIVE, "live"))
    }

    /**
     * The hero's line under the title: year, genre, length or what's left, seasons, rating, from
     * the card and its details (`info`, null until they arrive).
     */
    fun heroMeta(card: HomeCard, info: HeroInfo?): String {
        val parts = ArrayList<String>()
        if (card.kind == Kind.EPISODE) {
            val episode = card.episode
            if (episode != null) {
                parts.add(episodeLabel(card.season, episode.num))
                if (episode.title.isNotEmpty()) parts.add(episode.title)
                remainText(card.position, card.duration).takeIf { it.isNotEmpty() }?.let { parts.add(it) }
            } else if (card.subtitle.isNotEmpty()) {
                parts.add(card.subtitle)
            }
            return parts.joinToString("  ·  ")
        }
        val item = card.item
        val itemYear = (item as? Movie)?.year ?: (item as? Series)?.year ?: ""
        val itemRating = (item as? Movie)?.rating ?: (item as? Series)?.rating ?: ""
        itemYear.ifEmpty { info?.year ?: "" }.takeIf { it.isNotEmpty() }?.let { parts.add(it) }
        truncate(info?.genre ?: "", 32).takeIf { it.isNotEmpty() }?.let { parts.add(it) }
        if (card.kind == Kind.MOVIE) {
            if (card.position > 0 && card.subtitle.isNotEmpty()) {
                parts.add(card.subtitle)
            } else if ((info?.duration ?: 0) > 0) {
                parts.add(durationText(info!!.duration.toLong()))
            }
        } else if (card.kind == Kind.SERIES && (info?.seasons ?: 0) > 0) {
            parts.add(words.seasons(info!!.seasons))
        }
        val rating = itemRating.ifEmpty { info?.rating ?: "" }
        if (rating.isNotEmpty() && rating != "0") parts.add(words.rated(rating))
        return parts.joinToString("  ·  ")
    }

    // ---- menus and playback ----------------------------------------------------------------------

    /** The Menu key's entries for a card. */
    fun menuItems(card: HomeCard): List<HomeAction> {
        val out = ArrayList<HomeAction>()
        fun toggle(id: String, on: Boolean, onLabel: String, offLabel: String) = out.add(HomeAction(id, if (on) onLabel else offLabel))
        val kind = card.kind
        if (kind == Kind.LIVE) {
            out.add(HomeAction("play", HomeLabel.WATCH))
            toggle("fav", store.isFavorite(card.key), HomeLabel.REMOVE_FAV, HomeLabel.ADD_FAV)
            if (card.listId == HISTORY) out.add(HomeAction("removeHistory", HomeLabel.REMOVE_HISTORY))
            out.add(HomeAction("openLive", HomeLabel.OPEN_LIVE))
            return out
        }
        if (card.listId == RESUME || kind == Kind.EPISODE) {
            if (card.hasItem) {
                out.add(HomeAction("resume", HomeLabel.RESUME))
                out.add(HomeAction("start", HomeLabel.START))
            }
            out.add(if (kind == Kind.EPISODE) HomeAction("series", HomeLabel.SERIES) else HomeAction("details", HomeLabel.DETAILS))
            out.add(HomeAction("removeResume", HomeLabel.REMOVE_RESUME))
            out.add(HomeAction("watched", HomeLabel.WATCHED))
            return out
        }
        if (kind == Kind.MOVIE) {
            if (card.progress > 0) {
                out.add(HomeAction("resume", HomeLabel.RESUME))
                out.add(HomeAction("start", HomeLabel.START))
            } else {
                out.add(HomeAction("play", HomeLabel.PLAY))
            }
            out.add(HomeAction("details", HomeLabel.DETAILS))
        } else {
            out.add(HomeAction("details", HomeLabel.EPISODES))
        }
        toggle("mylist", store.inMyList(card.key), HomeLabel.REMOVE_MYLIST, HomeLabel.ADD_MYLIST)
        toggle("fav", store.isFavorite(card.key), HomeLabel.REMOVE_FAV, HomeLabel.ADD_FAV)
        return out
    }

    /** True when opening the card asks for the PIN first (Ask mode, locked item or category). */
    fun isLocked(card: HomeCard): Boolean {
        if (parental.needsPin(card.key, card.group)) return true
        return card.kind == Kind.EPISODE && card.seriesId.isNotEmpty() &&
            parental.needsPin(ref(card.sourceId, Kind.SERIES, card.seriesId), card.group)
    }

    /**
     * The playback request for a channel, movie or episode card, null when the card has nothing to
     * play. Mode "resume" starts at the saved position, "start" and "play" at 0 (a movie's "play"
     * resumes when it has a position). `zap` holds the rail's cards: its channels of the card's
     * source become the zapping list, each with its own group name (a rail mixes groups).
     */
    fun playRequest(card: HomeCard, mode: String, zap: List<HomeCard>): HomePlay? {
        val item = card.item
        if (item is Channel) {
            val list = ArrayList<Channel>()
            val groupNames = HashMap<String, String>()
            var index = 0
            for (c in zap) {
                val channel = c.item as? Channel ?: continue
                if (c.sourceId != card.sourceId) continue
                if (c.key == card.key) index = list.size
                list.add(channel)
                if (c.group.isNotEmpty()) groupNames[channel.id] = c.group
            }
            if (list.isEmpty()) list.add(item)
            if (card.group.isNotEmpty()) groupNames[item.id] = card.group
            return HomePlay(
                "live", Kind.LIVE, card.sourceId, item, list, index, 0, card.title, card.group, card.group, card.groupIndex,
                groupNames = groupNames,
            )
        }
        var start = 0
        if (mode == "resume" || (mode == "play" && card.kind == Kind.MOVIE)) {
            start = card.position
            if (start <= 0 && !store.isWatched(card.key)) start = store.position(card.key)?.p ?: 0
        }
        val episode = card.episode
        if (card.kind == Kind.EPISODE && episode != null) {
            var subtitle = episodeLabel(card.season, episode.num)
            if (episode.title.isNotEmpty()) subtitle += " · " + episode.title
            return HomePlay(
                "vod", Kind.EPISODE, card.sourceId, episode, card.list, card.index, start, card.title, subtitle, card.group, card.groupIndex,
                card.series, card.seriesId, ref(card.sourceId, Kind.SERIES, card.seriesId), card.season, fromStart = mode == "start",
            )
        }
        if (item is Movie) {
            return HomePlay(
                "vod", Kind.MOVIE, card.sourceId, item, listOf(item), 0, start, card.title, item.year, card.group, card.groupIndex,
                fromStart = mode == "start",
            )
        }
        return null
    }

    // ---- recent searches -------------------------------------------------------------------------

    fun recentSearches(): List<String> =
        store.setting("recentSearches").arr().map { it.text() }.filter { it.isNotEmpty() }

    /** Puts `query` first in the recent searches (the last 8). */
    fun saveRecentSearch(query: String) = setRecentSearches(pushRecent(recentSearches(), query, 8))

    fun removeRecentSearch(query: String) = setRecentSearches(recentSearches().filter { it != query })

    fun clearRecentSearches() = setRecentSearches(emptyList())

    private fun setRecentSearches(list: List<String>) = store.setSetting("recentSearches", JsonArray(list.map { JsonPrimitive(it) }))
}

// ---- the search screen's flow --------------------------------------------------------------------

/**
 * What the search screen shows. `phase` is prompt, short (one letter), searching, results, none,
 * error or timeout. `request` is the id of the search in flight (0 for none); `debounce` grows each
 * time typing should restart the wait before a search.
 */
data class SearchUi(
    val query: String = "",
    val shownQuery: String = "",
    val phase: String = "prompt",
    val request: Int = 0,
    val requests: Int = 0,
    val pending: String = "",
    val debounce: Int = 0,
    val rails: List<HomeRail> = emptyList(),
    val count: Int = 0,
    /** With series among the results and more than one kind: each rail's id and count. */
    val breakdown: List<Pair<String, Int>> = emptyList(),
    val error: ErrorCode? = null,
    /**
     * The search in flight (or the last one answered) reruns the shown query because the index
     * grew: the results stay on screen while it runs, and a failure keeps them.
     */
    val quiet: Boolean = false,
)

/** The search screen's steps (a port of SearchScreen.brs): each takes the state and answers the next. */
object SearchFlow {
    /** The text changed: the search in flight is dropped; two letters or more wait for [start]. */
    fun onText(s: SearchUi, text: String): SearchUi {
        val q = text.trim()
        val next = s.copy(query = text, request = 0, quiet = false)
        return when {
            q.isEmpty() -> next.copy(shownQuery = "", rails = emptyList(), phase = "prompt")
            q.length < 2 -> next.copy(shownQuery = "", rails = emptyList(), phase = "short")
            else -> next.copy(debounce = s.debounce + 1)
        }
    }

    /**
     * Starts a search for the text unless one runs or its results are showing already (after the
     * wait, on Select of a recent search, when the screen comes back, on Play after a timeout).
     */
    fun start(s: SearchUi): SearchUi {
        val q = s.query.trim()
        if (q.length < 2 || s.request != 0) return s
        if (q == s.shownQuery && (s.phase == "results" || s.phase == "none")) return s
        return s.copy(pending = q, requests = s.requests + 1, request = s.requests + 1, phase = "searching", quiet = false)
    }

    /**
     * The search index grew: reruns the query whose results (or "no results") are showing, keeping
     * them on screen meanwhile. Nothing happens while a search runs or the text differs from the
     * shown query (the wait after typing searches anyway).
     */
    fun refresh(s: SearchUi): SearchUi {
        val q = s.query.trim()
        if (s.request != 0 || q.length < 2 || q != s.shownQuery || (s.phase != "results" && s.phase != "none")) return s
        return s.copy(pending = q, requests = s.requests + 1, request = s.requests + 1, quiet = true)
    }

    /** The screen is covered: the search in flight is dropped ([start] asks again). */
    fun hide(s: SearchUi): SearchUi = s.copy(request = 0, quiet = false)

    /** The search took too long (a rerun just stops). */
    fun timeout(s: SearchUi): SearchUi = when {
        s.request == 0 -> s
        s.quiet -> s.copy(request = 0, quiet = false)
        else -> s.copy(request = 0, shownQuery = "", rails = emptyList(), phase = "timeout")
    }

    /** The answer of search `id`; one that is no longer in flight is ignored. */
    fun onResults(s: SearchUi, id: Int, out: Outcome<List<ItemHit>>, home: Home): SearchUi {
        if (s.request == 0 || id != s.request) return s
        if (out is Outcome.Err && s.quiet) return s.copy(request = 0, quiet = false)
        if (out is Outcome.Err) return s.copy(request = 0, shownQuery = "", rails = emptyList(), phase = "error", error = out.code)
        val rails = home.searchRails((out as Outcome.Ok).data)
        val sections = rails.filter { it.cards.isNotEmpty() }.map { it.id to it.cards.size }
        val hasSeries = rails.any { it.kind == Kind.SERIES && it.cards.isNotEmpty() }
        val count = rails.sumOf { it.cards.size }
        return s.copy(
            request = 0, shownQuery = s.pending, rails = rails, count = count,
            breakdown = if (hasSeries && sections.size > 1) sections else emptyList(),
            phase = if (count == 0) "none" else "results",
        )
    }
}
