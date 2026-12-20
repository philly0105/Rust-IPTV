// The benchmark's library (`gradlew :core:bench`, see BenchRunner.kt): a large invented catalog of
// two sources, the user's lists and the provider answers the sync benchmarks read. Everything is
// derived from one seed by stateless hashing, so two runs write the same library and a later run
// measures the same work.
//
//   bx1  an Xtream account as the app holds it once the background index is through: on-demand
//        groups, every one fetched. Written straight through Cache.beginSync / SyncWriter.
//   bm2  an M3U playlist: a generated playlist file read by the app's own importer (which writes
//        through the same SyncWriter), so its ids and episode files are exactly the app's.
//
// Titles, channel names and addresses are invented; category names follow the shapes real
// providers send (see ServiceDetect.kt and roku/tests/fixtures/xtream/netflix). No request leaves
// the machine: providers get BenchHttp, which answers from files under `answers/`.
package com.philly.tsrustiptv.core.bench

import com.philly.tsrustiptv.core.Cache
import com.philly.tsrustiptv.core.Catalog
import com.philly.tsrustiptv.core.CatalogItem
import com.philly.tsrustiptv.core.Channel
import com.philly.tsrustiptv.core.Counts
import com.philly.tsrustiptv.core.Entry
import com.philly.tsrustiptv.core.Episode
import com.philly.tsrustiptv.core.Group
import com.philly.tsrustiptv.core.Http
import com.philly.tsrustiptv.core.HttpOptions
import com.philly.tsrustiptv.core.HttpResult
import com.philly.tsrustiptv.core.Kind
import com.philly.tsrustiptv.core.Model
import com.philly.tsrustiptv.core.Movie
import com.philly.tsrustiptv.core.MovieInfo
import com.philly.tsrustiptv.core.Outcome
import com.philly.tsrustiptv.core.Parental
import com.philly.tsrustiptv.core.ProviderFakes
import com.philly.tsrustiptv.core.Season
import com.philly.tsrustiptv.core.Series
import com.philly.tsrustiptv.core.SeriesInfo
import com.philly.tsrustiptv.core.ServiceDetect
import com.philly.tsrustiptv.core.Source
import com.philly.tsrustiptv.core.Store
import com.philly.tsrustiptv.core.XtMeta
import com.philly.tsrustiptv.core.episodeLabel
import com.philly.tsrustiptv.core.httpErrorFor
import com.philly.tsrustiptv.core.isEnglishGroup
import com.philly.tsrustiptv.core.nowSec
import com.philly.tsrustiptv.core.ref
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonPrimitive
import java.io.File
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.util.Calendar
import java.util.TimeZone
import java.util.concurrent.atomic.AtomicInteger

/** How big the generated library is. The defaults are the benchmark's; [small] is for tests. */
data class BenchSizes(
    val xtLive: Int = 15_000,
    val xtLiveGroups: Int = 180,
    val xtMovies: Int = 72_000,
    val xtMovieGroups: Int = 150,
    val xtSeries: Int = 15_000,
    val xtSeriesGroups: Int = 90,
    val m3uLive: Int = 10_000,
    val m3uLiveGroups: Int = 120,
    val m3uMovies: Int = 48_000,
    val m3uMovieGroups: Int = 100,
    val m3uSeries: Int = 10_000,
    val m3uSeriesGroups: Int = 60,
    /** Channels the generated XMLTV guide lists, a fifth of them unknown to the catalog. */
    val guideChannels: Int = 2_500,
    val guideHours: Int = 48,
) {
    companion object {
        /** A library of a few thousand items with the same shapes, written in a second or two. */
        fun small(): BenchSizes = BenchSizes(600, 24, 2_400, 36, 600, 24, 400, 16, 1_500, 24, 300, 14, 80, 12)
    }
}

/** Stateless pseudo-random numbers: every value is a hash of the seed, a stream and an index. */
internal object Rng {
    const val SEED = 0x7153_F17E_2026L

    private fun mix(v: Long): Long {
        var z = v + -0x61c8864680b583ebL
        z = (z xor (z ushr 30)) * -0x40a7b892e31b1a47L
        z = (z xor (z ushr 27)) * -0x6b2fb644ecceee15L
        return z xor (z ushr 31)
    }

    fun h(stream: Int, i: Long, salt: Int = 0): Long = mix(mix(SEED + stream * 1_000_003L) xor mix(i * 131 + salt))

    /** 0 until n. */
    fun pick(h: Long, n: Int): Int = ((h ushr 1) % n).toInt()

    /** 0.0 until 1.0. */
    fun unit(h: Long): Double = (h ushr 11).toDouble() / (1L shl 53).toDouble()
}

/** Invented words and the titles built from them. */
internal object Names {
    val ADJ = (
        "Silent Broken Hidden Last Lost Dark Golden Iron Crimson Midnight Eternal Wild Savage Frozen Burning Secret " +
            "Fallen Final Lonely Brave Electric Hollow Distant Scarlet Bitter Sacred Wicked Silver Shattered Forgotten " +
            "Endless Quiet Blind Deadly Royal Ancient Perfect Stolen Northern Southern Little Great Red Black White Blue " +
            "Green Cold Long New Old Young Good Bad Strange Invisible Double Paper Glass Stone"
        ).split(' ')
    val NOUN = (
        "Harbor Garden River Kingdom Empire Shadow Storm Winter Summer Night Dawn Road Bridge City Island Mountain " +
            "Forest Ocean Desert Valley House Castle Tower Station Train Letter Promise Secret Game War Dream Memory Heart " +
            "Soul Blood Fire Ice Star Moon Sun Sky Wolf Tiger Dragon Eagle Raven Hunter Soldier Detective Doctor Queen King " +
            "Prince Daughter Brother Sister Mother Father Stranger Witness Lawyer Pilot Captain Agent Legend Legacy Code " +
            "Signal Echo Mirror Window Door Key Map Crown Sword Arrow Rose Lily Orchid Horizon Frontier Border Highway " +
            "Avenue Hotel Motel Diner Circus Carnival Orchestra Symphony Ballad Anthem Heist Escape Chase Revenge Return Rise"
        ).split(' ')
    val PLACE = (
        "Lisbon Vienna Havana Tokyo Berlin Cairo Paris Rome Oslo Dublin Boston Denver Austin Memphis Savannah Alaska " +
            "Sahara Brooklyn Shanghai Mumbai Istanbul Madrid Prague Warsaw Athens Geneva Monaco Verona Odessa Kyoto Seoul " +
            "Lagos Nairobi Lima Bogota Quebec Dakota Montana Arizona Texas"
        ).split(' ')
    private val FIRST = "Anna Marcus Elena Jonas Clara Victor Nora Felix Ingrid Oscar Lena Hugo Mira Tomas Greta Emil Ada Leon Vera Nils".split(' ')
    private val LAST = "Hartmann Okafor Lindqvist Moreau Castellan Novak Brandt Ferreira Whitlock Sorensen Varga Delacroix Aldana Kimura Oyelaran Petrov".split(' ')
    private val ROMAN = listOf("II", "III", "2", "3", "4", "Part Two")
    private val ARABIC = (
        "مسلسل الحب ليلة قلب بيت الطريق سر نجمة البحر حكاية زمن الأمل رجل المدينة صديق عودة أيام الليل وردة الغريب"
        ).split(' ')
    private val FILLER = (
        "a the of and in to with after before when where while who must find leave return follow discover against " +
            "family truth past future danger hope town friends enemy night long journey home"
        ).split(' ')

    private fun w(list: List<String>, stream: Int, work: Long, salt: Int): String = list[Rng.pick(Rng.h(stream, work, salt), list.size)]

    fun movie(work: Long): String {
        val s = 11
        val a = w(ADJ, s, work, 1)
        val n = w(NOUN, s, work, 2)
        val n2 = w(NOUN, s, work, 3)
        val p = w(PLACE, s, work, 4)
        return when (Rng.pick(Rng.h(s, work, 0), 16)) {
            0, 1, 2 -> "The $a $n"
            3, 4 -> "$a $n"
            5 -> "$n of $p"
            6 -> "The $p $n"
            7 -> "$n and the $n2"
            8 -> "$p $n"
            9 -> "Return of the $a $n"
            10 -> "$a $n ${w(ROMAN, s, work, 5)}"
            11 -> "A $n in $p"
            12 -> "$n: The $a $n2"
            13 -> "${w(FIRST, s, work, 5)} ${w(LAST, s, work, 6)} and the $n"
            14 -> "The $n's $n2"
            else -> "$a $n2 of $p"
        }
    }

    fun series(work: Long): String {
        val s = 12
        val a = w(ADJ, s, work, 1)
        val n = w(NOUN, s, work, 2)
        val n2 = w(NOUN, s, work, 3)
        val p = w(PLACE, s, work, 4)
        return when (Rng.pick(Rng.h(s, work, 0), 12)) {
            0, 1 -> "The $a $n"
            2, 3 -> "$p $n"
            4 -> "$n & $n2"
            5 -> "The $n Files"
            6 -> "$n Street"
            7 -> "${w(FIRST, s, work, 5)} ${w(LAST, s, work, 6)}: $n"
            8 -> "$n of $p"
            9 -> "$a $n"
            10 -> "The $n's $n2"
            else -> "$a $p"
        }
    }

    fun arabic(work: Long): String {
        val s = 13
        val count = 3 + Rng.pick(Rng.h(s, work, 0), 2)
        return (1..count).joinToString(" ") { w(ARABIC, s, work, it) }
    }

    /** A plot-like run of words, about `words` long. */
    fun sentence(stream: Int, key: Long, words: Int): String {
        val sb = StringBuilder()
        for (k in 0 until words) {
            if (k > 0) sb.append(' ')
            val h = Rng.h(stream, key, 100 + k)
            sb.append(
                when (Rng.pick(h, 5)) {
                    0 -> NOUN[Rng.pick(h ushr 8, NOUN.size)].lowercase()
                    1 -> ADJ[Rng.pick(h ushr 8, ADJ.size)].lowercase()
                    else -> FILLER[Rng.pick(h ushr 8, FILLER.size)]
                },
            )
        }
        sb[0] = sb[0].uppercaseChar()
        return sb.append('.').toString()
    }
}

/** One category of the generated library: `size` items numbered from `start` within its kind. */
internal class BenchGroup(
    val id: String,
    val name: String,
    /** A country or language code, or [BenchLayout.ARABIC] for a name in Arabic script. */
    val lang: String,
    val genre: String,
    val uhd: Boolean,
    val service: Boolean,
    val size: Int,
    val start: Int,
) {
    val english: Boolean get() = lang in BenchLayout.ENGLISH
}

internal class LiveRec(val id: String, val name: String, val num: Int, val logo: String, val epgId: String, val archiveDays: Int, val group: Int)

internal class VodRec(
    val id: String,
    val name: String,
    val poster: String,
    /** 0 for none. */
    val year: Int,
    /** In tenths, 0 for none. */
    val rating: Int,
    val added: Long,
    val ext: String,
    val group: Int,
    /** A second category the title is listed in (category_ids), -1 for none. */
    val second: Int,
    val work: Long,
) {
    val ratingText: String get() = if (rating <= 0) "" else if (rating % 10 == 0) (rating / 10).toString() else "${rating / 10}.${rating % 10}"
}

/** The categories of both sources and the items in them, all derived from [sizes]. */
internal class BenchLayout(val sizes: BenchSizes) {
    val xtLive = liveGroups(sizes.xtLiveGroups, sizes.xtLive, 1, 1)
    val xtMovies = vodGroups(Kind.MOVIE, sizes.xtMovieGroups, sizes.xtMovies, 1001, 1)
    val xtSeries = vodGroups(Kind.SERIES, sizes.xtSeriesGroups, sizes.xtSeries, 2001, 1)
    val m3uLive = liveGroups(sizes.m3uLiveGroups, sizes.m3uLive, 1, 2)
    val m3uMovies = vodGroups(Kind.MOVIE, sizes.m3uMovieGroups, sizes.m3uMovies, 1001, 2)
    val m3uSeries = vodGroups(Kind.SERIES, sizes.m3uSeriesGroups, sizes.m3uSeries, 2001, 2)

    fun xt(kind: String): List<BenchGroup> = when (kind) {
        Kind.LIVE -> xtLive
        Kind.MOVIE -> xtMovies
        else -> xtSeries
    }

    private class Cand(val name: String, val lang: String, val weight: Double, val genre: String = "", val service: Boolean = false)

    // ---- categories ------------------------------------------------------------------------------

    private fun vodGroups(kind: String, count: Int, total: Int, idBase: Int, source: Int): List<BenchGroup> {
        val series = kind == Kind.SERIES
        val sep = if (source == 1) " - " else " | "
        val tails = if (series) SERIES_TAILS else MOVIE_TAILS
        val enService = ArrayList<Cand>()
        for ((service, sw) in SERVICES) {
            for ((tail, tw) in tails) {
                val name = if (source == 1) "$service $tail" else "VOD - $service $tail"
                enService += Cand(name, "EN", sw * tw, tail, service = true)
            }
        }
        if (!series) {
            enService += Cand("MARVEL MOVIES (MULTI)", "EN", 1.2, "MOVIES", service = true)
            enService += Cand("MARVEL MOVIES 3840P (MULTI)", "EN", 0.5, "MOVIES", service = true)
        }
        val foService = ArrayList<Cand>()
        for ((service, sw) in SERVICES.take(6)) {
            for (lang in VOD_LANGS) {
                val word = (if (series) LOCAL_SERIES else LOCAL_MOVIES)[lang]
                foService += Cand("$lang$sep$service" + (if (word == null) "" else " $word"), lang, sw * 0.15, "MOVIES", service = true)
            }
        }
        val enPlain = ArrayList<Cand>()
        for ((genre, gw) in GENRES) enPlain += Cand("EN$sep$genre", "EN", gw, genre)
        for (name in if (series) SERIES_SPECIALS else MOVIE_SPECIALS) enPlain += Cand(name, "EN", 0.8, "SPECIAL")
        for (year in 2026 downTo 2012) enPlain += Cand("EN$sep${if (series) "SERIES" else "MOVIES"} $year", "EN", 0.9, "YEAR")
        val foPlain = ArrayList<Cand>()
        for (name in if (series) ARABIC_SERIES else ARABIC_MOVIES) foPlain += Cand(name, ARABIC, 0.6, "ARABIC")
        for ((genre, _) in GENRES) for (lang in VOD_LANGS) foPlain += Cand("$lang$sep$genre", lang, 0.35, genre)

        val nEnService = (count * 20 + 50) / 100
        val nFoService = (count * 10 + 50) / 100
        val nEn = (count * 55 + 50) / 100
        val nEnPlain = nEn - nEnService
        val nFoPlain = count - nEn - nFoService
        val pickedEnService = enService.sortedByDescending { it.weight }.take(nEnService).let { top -> enService.filter { it in top } }
        val pickedFoService = foService.sortedByDescending { it.weight }.take(nFoService)
        // A provider's list opens with its collections, then the services, the genres and the other languages.
        val plain = cycle(enPlain, nEnPlain)
        val chosen = plain.filter { it.genre == "SPECIAL" } + pickedEnService + plain.filter { it.genre != "SPECIAL" } +
            (pickedFoService + cycle(foPlain, nFoPlain)).sortedBy { VOD_LANGS.indexOf(it.lang).let { at -> if (at < 0) 99 else at } }
        return place(chosen, total, idBase)
    }

    private fun liveGroups(count: Int, total: Int, idBase: Int, source: Int): List<BenchGroup> {
        val en = ArrayList<Cand>()
        val fo = ArrayList<Cand>()
        for ((variant, vw) in listOf("" to 1.0, " ᴴᴰ" to 0.7, " ⁴ᴷ" to 0.2)) {
            for ((cc, cw) in LIVE_ENGLISH) for ((genre, gw) in LIVE_GENRES) en += Cand("$cc| $genre$variant", cc, cw * gw * vw, genre)
        }
        for ((genre, gw) in LIVE_GENRES) for (cc in LIVE_FOREIGN) fo += Cand(if (source == 1) "$cc| $genre" else "$cc - $genre", cc, 0.4 * gw, genre)
        val nEn = count / 2
        val pickedEn = en.sortedByDescending { it.weight }.take(nEn).let { top -> en.filter { it in top } }
        val pickedFo = fo.sortedByDescending { it.weight }.take(count - nEn).sortedBy { LIVE_FOREIGN.indexOf(it.lang) }
        return place(pickedEn + pickedFo, total, idBase)
    }

    /** The first `n` of `list`; past its end the names repeat with a number. */
    private fun cycle(list: List<Cand>, n: Int): List<Cand> = List(n) { i ->
        val c = list[i % list.size]
        if (i < list.size) c else Cand("${c.name} ${i / list.size + 1}", c.lang, c.weight, c.genre, c.service)
    }

    /** Sizes in proportion to the weights (2 at least, the heaviest takes the rest) and the item ranges. */
    private fun place(chosen: List<Cand>, total: Int, idBase: Int): List<BenchGroup> {
        check(chosen.map { it.name }.toSet().size == chosen.size) { "two generated categories share a name" }
        val sum = chosen.sumOf { it.weight }
        val sizes = IntArray(chosen.size) { maxOf(2, (total * chosen[it].weight / sum).toInt()) }
        val heaviest = chosen.indices.maxByOrNull { chosen[it].weight } ?: 0
        sizes[heaviest] += total - sizes.sum()
        check(sizes[heaviest] > 0) { "too few items for the categories" }
        var start = 0
        return chosen.mapIndexed { i, c ->
            val uhd = c.name.contains("⁴ᴷ") || c.name.contains("4K") || c.name.contains("3840P")
            BenchGroup((idBase + i).toString(), c.name, c.lang, c.genre, uhd, c.service, sizes[i], start).also { start += sizes[i] }
        }
    }

    // ---- items -----------------------------------------------------------------------------------

    /** Channel `k` of live group `gi` of source 1 (Xtream) or 2 (playlist). */
    fun live(source: Int, groups: List<BenchGroup>, gi: Int, k: Int): LiveRec {
        val g = groups[gi]
        val i = g.start + k
        val stream = 20 + source
        val gh = Rng.h(stream, gi.toLong(), 7)
        val prefix = when (Rng.pick(gh, 20)) {
            in 0..13 -> "${g.lang}| "
            in 14..16 -> "${g.lang}: "
            else -> "${g.lang} - "
        }
        val id = (10_000 + i).toString()
        if (k == 0 && g.size > 40) return LiveRec(id, "##### ${g.lang} ${g.genre} #####", i + 1, "", "", 0, gi)
        val stems = LIVE_STEMS.getValue(g.genre)
        val base = k / 2
        val stem = stems[base % stems.size]
        val n = base / stems.size
        val h = Rng.h(stream, i.toLong(), 0)
        val quality = when {
            g.uhd -> if (k % 2 == 0) "4K" else "UHD"
            Rng.pick(h, 100) < 8 -> "SD"
            k % 2 == 0 -> "HD"
            else -> "FHD"
        }
        val extra = when (Rng.pick(h ushr 9, 100)) {
            in 0..5 -> " HEVC"
            in 6..9 -> " RAW"
            in 10..12 -> " (BACKUP)"
            else -> ""
        }
        val numbered = if (n > 0 || g.genre == "SPORTS" || g.genre == "LOCAL") " ${n + 1}" else ""
        val slug = stem.lowercase().filter { it in 'a'..'z' || it in '0'..'9' } + (n + 1)
        val bh = Rng.h(stream, (gi * 100_000L) + base, 1)
        val epgId = if (Rng.pick(bh, 100) < 62) "$slug.${g.lang.lowercase()}" else ""
        val logo = if (Rng.pick(bh ushr 8, 100) < 75) "http://logos.bench.invalid/${g.lang.lowercase()}/$slug.png" else ""
        val archive = if (Rng.pick(bh ushr 16, 100) < 12) (if (Rng.pick(bh ushr 24, 2) == 0) 3 else 7) else 0
        return LiveRec(id, "$prefix$stem$numbered $quality$extra", i + 1, logo, epgId, archive, gi)
    }

    /** Movie or series `i` (numbered across the kind) of group `gi`. */
    fun vod(source: Int, kind: String, groups: List<BenchGroup>, gi: Int, i: Int): VodRec {
        val g = groups[gi]
        val series = kind == Kind.SERIES
        val stream = (if (series) 40 else 30) + source
        val hi = Rng.h(stream, i.toLong(), 0)
        val shared = if (series) sizes.xtSeries else sizes.xtMovies
        val arabic = g.lang == ARABIC
        val work: Long = when {
            arabic -> 50_000_000L + source * 1_000_000L + i
            // A tenth of the account's titles repeat an earlier one (a 4K copy, another category).
            source == 1 -> if (i > 200 && Rng.pick(hi, 100) < 10) Rng.pick(Rng.h(stream, i.toLong(), 1), i).toLong() else i.toLong()
            // Close to half of the playlist's titles are ones the account lists too.
            else -> if (Rng.pick(hi, 100) < 45) Rng.pick(Rng.h(stream, i.toLong(), 1), shared).toLong() else 10_000_000L + i
        }
        val ws = if (series) 15 else 14
        val title = if (arabic) Names.arabic(work) else if (series) Names.series(work) else Names.movie(work)
        val u = Rng.unit(Rng.h(ws, work, 1))
        val year = 2026 - (66 * u * Math.sqrt(u)).toInt()
        val rh = Rng.h(ws, work, 2)
        val rating = if (Rng.pick(rh, 100) < 72) 30 + Rng.pick(rh ushr 8, 30) + Rng.pick(rh ushr 20, 31) else 0
        val ph = Rng.h(ws, work, 3)
        val poster = if (Rng.pick(ph, 100) < 93) "http://img.bench.invalid/t/p/w600_and_h900_bestv2/${key(ph, 27)}.jpg" else ""
        val f = Rng.pick(Rng.h(stream, i.toLong(), 2), 100)
        val base = when {
            arabic -> if (f < 50) "$title ($year)" else title
            !g.english -> if (f < 80) "${g.lang} - $title ($year)" else "${g.lang}| $title"
            source == 1 -> when {
                f < 45 -> "$title ($year)"
                f < 70 -> "EN - $title ($year)"
                f < 85 -> title
                f < 93 -> "$title - $year"
                else -> "EN| $title ($year)"
            }
            else -> when {
                f < 62 -> "$title ($year)"
                f < 78 -> title
                f < 90 -> "EN - $title ($year)"
                else -> "$title [$year]"
            }
        }
        val t = Rng.pick(Rng.h(stream, i.toLong(), 3), 100)
        val tag = when {
            series -> ""
            g.uhd -> listOf(" 4K", " (4K)", " [4K]", "")[t % 4]
            t < 4 -> " [MULTI-SUB]"
            t < 7 -> " HEVC"
            else -> ""
        }
        val au = Rng.unit(Rng.h(stream, i.toLong(), 4))
        val added = 1_480_000_000L + ((1 - au * au) * 300_000_000L).toLong()
        val e = Rng.pick(Rng.h(stream, i.toLong(), 5), 100)
        val ext = if (e < 70) "mkv" else if (e < 98) "mp4" else "avi"
        var second = -1
        if (source == 1 && !arabic && Rng.pick(Rng.h(stream, i.toLong(), 6), 50) == 0) {
            second = Rng.pick(Rng.h(stream, i.toLong(), 7), groups.size)
            if (second == gi || !groups[second].english) second = -1
        }
        val idBase = if (series) 700_000 else 300_000
        val hasYear = Rng.pick(Rng.h(stream, i.toLong(), 8), 100) < 85
        return VodRec((idBase + i).toString(), base + tag, poster, if (hasYear) year else 0, rating, added, ext, gi, second, work)
    }

    private fun key(h: Long, length: Int): String {
        val sb = StringBuilder(length)
        var v = h
        for (k in 0 until length) {
            if (k % 10 == 9) v = Rng.h(99, v, k)
            sb.append(KEY_CHARS[((v ushr 1) % KEY_CHARS.length).toInt()])
            v = v ushr 6
            if (v == 0L) v = Rng.h(99, h, k)
        }
        return sb.toString()
    }

    /** The group that holds item `i` of a kind. */
    fun groupOf(groups: List<BenchGroup>, i: Int): Int {
        var lo = 0
        var hi = groups.size - 1
        while (lo < hi) {
            val mid = (lo + hi + 1) / 2
            if (groups[mid].start <= i) lo = mid else hi = mid - 1
        }
        return lo
    }

    /** Per group, the items of other groups that also list it as their second category. */
    fun seconds(kind: String): Map<Int, List<Int>> {
        val groups = xt(kind)
        val out = HashMap<Int, MutableList<Int>>()
        for ((gi, g) in groups.withIndex()) {
            for (i in g.start until g.start + g.size) {
                val rec = vod(1, kind, groups, gi, i)
                if (rec.second >= 0) out.getOrPut(rec.second) { ArrayList() }.add(i)
            }
        }
        return out
    }

    companion object {
        const val ARABIC = "ARAB"
        val ENGLISH = setOf("EN", "US", "UK", "CA", "AU", "IE")
        private const val KEY_CHARS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"

        private val SERVICES = listOf(
            "NETFLIX" to 10.0, "AMAZON" to 6.0, "DISNEY+" to 5.0, "HBO MAX" to 4.0, "APPLE+" to 3.0, "PARAMOUNT+" to 2.0,
            "HULU" to 2.0, "PEACOCK" to 1.5, "SHOWTIME" to 1.0, "DISCOVERY+" to 1.0, "CRUNCHYROLL" to 1.0, "VIAPLAY" to 1.0,
        )
        private val MOVIE_TAILS = listOf(
            "MOVIES" to 1.0, "MOVIES ⁴ᴷ ³⁸⁴⁰ᴾ" to 0.35, "KIDS" to 0.3, "DOCU-MOVIES" to 0.2,
            "MOVIES ⁴ᴷ ³⁸⁴⁰ᴾ ᴰᵒˡᵇʸ ⱽᶦˢᶦᵒⁿ" to 0.15, "STAND-UP COMEDY" to 0.1, "ASIA" to 0.1, "ANIME" to 0.1,
        )
        private val SERIES_TAILS = listOf(
            "SERIES" to 1.0, "SERIES ⁴ᴷ ³⁸⁴⁰ᴾ" to 0.35, "KIDS" to 0.3, "DOCU-SERIES" to 0.2,
            "SERIES ⁴ᴷ ³⁸⁴⁰ᴾ ᴰᵒˡᵇʸ ⱽᶦˢᶦᵒⁿ" to 0.15, "REALITY" to 0.1, "ASIA" to 0.1, "ANIME" to 0.1,
        )
        private val VOD_LANGS = listOf("DE", "FR", "ES", "IT", "NL", "PL", "TR", "PT", "SE", "DK", "NO", "GR", "RO", "AL", "IN", "RU")
        private val LOCAL_MOVIES = mapOf("DE" to "FILME", "FR" to "FILMS", "IT" to "FILM", "NL" to "FILMS")
        private val LOCAL_SERIES = mapOf("DE" to "SERIEN", "FR" to "SERIES", "IT" to "SERIE", "NL" to "SERIES")
        private val GENRES = listOf(
            "NEW RELEASE" to 3.0, "ACTION" to 2.0, "COMEDY" to 2.0, "DRAMA" to 2.5, "2020 & OLD" to 4.0, "HORROR" to 1.5,
            "THRILLER" to 1.5, "ROMANCE" to 1.0, "SCIENCE FICTION" to 1.0, "ADVENTURE" to 1.0, "ANIMATION" to 1.0,
            "FAMILY" to 1.0, "CRIME" to 1.0, "WAR" to 0.6, "WESTERN" to 0.5, "DOCUMENTARIES" to 1.0, "MUSICAL" to 0.4,
            "FANTASY" to 0.8, "MYSTERY" to 0.7, "BIOGRAPHY" to 0.5, "CHRISTMAS" to 0.5, "CLASSICS" to 1.0, "KIDS" to 1.2,
            "TOP RATED" to 0.8, "CONCERTS" to 0.4, "TRUE STORY" to 0.4, "DISASTER" to 0.3, "MARTIAL ARTS" to 0.4,
            "SUPERHERO" to 0.5, "SPY" to 0.3, "TEEN" to 0.3, "INDIE" to 0.3, "CULT" to 0.3,
        )
        private val MOVIE_SPECIALS = listOf(
            "TOP MOVIES BLURAY (MULTI-SUBS)", "TOP KIDS BLURAY (MULTI-SUBS)", "JAMES BOND 007", "DREAMWORKS ANIMATION",
            "UNIVERSAL", "PARAMOUNT PICTURES", "ASIA MOVIES (MULTI-SUBS)", "IMAX ENHANCED",
        )
        private val SERIES_SPECIALS = listOf(
            "TOP SERIES (MULTI-SUBS)", "MINI SERIES", "TALK SHOWS", "BBC DRAMA", "SOAPS", "ANIME DUBBED", "TRUE CRIME", "COOKING SHOWS",
        )
        private val ARABIC_MOVIES = listOf(
            "أفلام عربية", "أفلام أجنبية 2025", "أفلام تركية مدبلجة", "أفلام هندية", "أفلام كرتون", "مسرحيات", "أفلام مصرية", "أفلام وثائقية",
        )
        private val ARABIC_SERIES = listOf(
            "مسلسلات عربية", "مسلسلات تركية مترجمة", "مسلسلات رمضان 2026", "مسلسلات خليجية", "مسلسلات أجنبية", "برامج عربية",
            "مسلسلات شامية", "مسلسلات مصرية",
        )
        private val LIVE_ENGLISH = listOf("US" to 3.0, "UK" to 2.5, "CA" to 1.0, "AU" to 0.7, "IE" to 0.4)
        private val LIVE_FOREIGN = listOf(
            "DE", "FR", "ES", "IT", "NL", "BE", "PT", "BR", "PL", "TR", "GR", "SE", "NO", "DK", "FI", "RO", "HU", "CZ", "RS", "HR",
            "BG", "AL", "RU", "UA", "IN", "PK", "AR", "IL", "IR", "MX", "CN", "JP", "KR", "PH",
        )
        private val LIVE_GENRES = listOf(
            "ENTERTAINMENT" to 2.0, "GENERAL" to 1.5, "NEWS" to 1.2, "SPORTS" to 2.5, "MOVIES" to 1.5, "LOCAL" to 1.5, "24/7" to 1.5,
            "KIDS" to 0.8, "DOCUMENTARY" to 0.8, "PPV" to 0.6, "MUSIC" to 0.5, "RELIGION" to 0.3,
        )
        private val LIVE_STEMS = mapOf(
            "SPORTS" to listOf("SKY SPORTS", "ESPN", "BEIN SPORTS", "FOX SPORTS", "EUROSPORT", "TNT SPORTS", "DAZN", "SPORT TV", "ARENA SPORT", "SUPERSPORT", "NBA TV", "GOLF CHANNEL"),
            "NEWS" to listOf("CNN", "BBC NEWS", "SKY NEWS", "FOX NEWS", "EURONEWS", "AL JAZEERA", "NEWS 24", "BLOOMBERG", "CNBC", "FRANCE 24"),
            "MOVIES" to listOf("SKY CINEMA ACTION", "SKY CINEMA COMEDY", "HBO", "CINEMAX", "FILM4", "MOVIE STAR", "CINE PREMIERE", "STARZ", "TCM", "AMC"),
            "KIDS" to listOf("CARTOON NETWORK", "NICKELODEON", "DISNEY CHANNEL", "BOOMERANG", "BABY TV", "NICK JR", "CARTOONITO", "DISNEY JUNIOR"),
            "DOCUMENTARY" to listOf("DISCOVERY", "NATIONAL GEOGRAPHIC", "HISTORY", "ANIMAL PLANET", "NAT GEO WILD", "BBC EARTH", "SCIENCE", "CRIME INVESTIGATION"),
            "MUSIC" to listOf("MTV", "VH1", "MTV HITS", "KISS TV", "STINGRAY", "TRACE URBAN", "CLUBLAND"),
            "ENTERTAINMENT" to listOf("BBC ONE", "BBC TWO", "ITV", "CHANNEL 4", "SKY ATLANTIC", "COMEDY CENTRAL", "FX", "TLC", "E!", "BRAVO", "USA NETWORK", "SYFY", "GOLD", "DAVE"),
            "GENERAL" to listOf("ONE", "TWO", "TV 3", "CHANNEL 5", "STAR", "PRIME", "NOVA", "RTL", "TV 2", "KANAL 7"),
            "LOCAL" to listOf("ABC", "NBC", "CBS", "FOX", "PBS", "CW", "ION", "MY TV"),
            "RELIGION" to listOf("GOD TV", "DAYSTAR", "TBN", "EWTN", "HOPE CHANNEL"),
            "24/7" to listOf("24/7 FRIENDS", "24/7 THE OFFICE", "24/7 SOUTH PARK", "24/7 TOP GEAR", "24/7 THE SIMPSONS", "24/7 SEINFELD", "24/7 HOUSE", "24/7 FAMILY GUY", "24/7 MR BEAN", "24/7 CSI"),
            "PPV" to listOf("PPV EVENT", "UFC PPV", "BOXING PPV", "WWE NETWORK", "MATCHROOM"),
        )
    }
}

/** What a generated library holds, read back from the cache and the store. */
class LibraryFacts(
    val sources: List<SourceFacts>,
    val storeLists: Map<String, Int>,
    val cacheMb: Double,
    val answersMb: Map<String, Double>,
)

class SourceFacts(val id: String, val type: String, val kinds: Map<String, KindFacts>, val searchLines: Int, val searchMb: Double)

class KindFacts(val groups: Int, val items: Int, val shownGroups: Int, val serviceGroups: Int, val serviceItems: Int, val largestGroup: Int)

/**
 * The folders of one benchmark library:
 *   store/, tsr/   what the app keeps under filesDir
 *   answers/       the playlist, the panel's list answers and the guide that BenchHttp serves
 *   scratch/       a second store and cache for the sync benchmarks
 */
class BenchLibrary private constructor(val dir: File, val sizes: BenchSizes) {
    internal val layout = BenchLayout(sizes)
    val storeDir = File(dir, "store")
    val cacheDir = File(dir, "tsr")
    val answers = File(dir, "answers")
    val scratch = File(dir, "scratch")
    val playlist = File(answers, "playlist.m3u")
    val guide = File(answers, "guide.xml")

    /** A client that answers the panel, the playlist and the guide from [answers]. */
    fun http(): BenchHttp = BenchHttp(this)

    /** The Xtream source of the sync benchmarks (a scratch store only). */
    fun scratchXtream(): Source = xtreamSource(SCRATCH_XT, "Scratch panel")

    /** The playlist source of the sync benchmarks (a scratch store only). */
    fun scratchM3u(): Source = Source(id = SCRATCH_M3U, type = "m3u", name = "Scratch playlist", url = PLAYLIST_URL)

    // ---- writing ---------------------------------------------------------------------------------

    private fun generate() {
        // Only what a library holds: `dir` is whatever folder the caller named.
        for (child in listOf(storeDir, cacheDir, answers, scratch, File(dir, MARKER))) child.deleteRecursively()
        check(answers.mkdirs()) { "the library folder could not be made" }
        writeAnswers()
        val store = Store(storeDir, async = false)
        val cache = Cache(cacheDir)
        writeXtream(store, cache)
        importPlaylist(store, cache)
        writeDetails(cache)
        fillStore(store, cache)
        check(store.persisted(*Store.sections.toTypedArray())) { "the store could not be written" }
        File(dir, MARKER).writeText(marker(sizes))
    }

    /** Source bx1: every category written as the background index leaves it. */
    private fun writeXtream(store: Store, cache: Cache) {
        store.saveSource(xtreamSource(XT, "Panel One"))
        val w = cache.beginSync(XT)
        check(w.ok)
        var counts = Counts()
        val live = layout.xtLive
        w.putGroups(Kind.LIVE, live.map { Group(it.id, it.name, it.size, Kind.LIVE, lazy = true) })
        for ((gi, g) in live.withIndex()) {
            w.putItems(Kind.LIVE, gi, List(g.size) { k -> channel(layout.live(1, live, gi, k), g.id) })
        }
        counts = counts.with(Kind.LIVE, live.sumOf { it.size })
        for (kind in listOf(Kind.MOVIE, Kind.SERIES)) {
            val groups = layout.xt(kind)
            val seconds = layout.seconds(kind)
            w.putGroups(kind, groups.mapIndexed { gi, g -> Group(g.id, g.name, g.size + (seconds[gi]?.size ?: 0), kind, lazy = true) })
            var total = 0
            for ((gi, g) in groups.withIndex()) {
                val items = ArrayList<CatalogItem>(g.size)
                for (i in g.start until g.start + g.size) items += vodItem(kind, layout.vod(1, kind, groups, gi, i), g.id)
                for (i in seconds[gi] ?: emptyList()) items += vodItem(kind, layout.vod(1, kind, groups, layout.groupOf(groups, i), i), g.id)
                w.putItems(kind, gi, items)
                total += items.size
            }
            counts = counts.with(kind, total)
        }
        val committed = w.commit(counts) {
            it.copy(lazy = true, liveIndexed = true, seriesIndexed = "english", wholeIndexed = listOf(Kind.SERIES, Kind.MOVIE))
        }
        check(committed) { "the Xtream catalog could not be written" }
        // What the account check of a sync leaves beside the catalog (the server clock, the stream formats).
        check(cache.writeText(XT, "xt-meta.json", Model.json.encodeToString(XtMeta.serializer(), XtMeta(0, listOf("m3u8", "ts")))))
        store.updateSource(XT) { it.copy(lastSync = nowSec(), counts = counts) }
    }

    /** Source bm2: the generated playlist through the app's importer. */
    private fun importPlaylist(store: Store, cache: Cache) {
        store.saveSource(Source(id = M3U, type = "m3u", name = "Playlist Two", url = PLAYLIST_URL))
        val catalog = Catalog(store, cache, http(), Parental(store))
        val out = runBlocking { catalog.sync(M3U, force = true) }
        check(out is Outcome.Ok) { "the playlist import failed: ${(out as? Outcome.Err)?.code}" }
    }

    private fun channel(r: LiveRec, groupId: String): Channel =
        Channel(id = r.id, name = r.name, num = r.num, logo = r.logo, groupId = groupId, epgId = r.epgId, archive = r.archiveDays > 0, archiveDays = r.archiveDays).withQuality()

    private fun vodItem(kind: String, r: VodRec, groupId: String): CatalogItem {
        val year = if (r.year > 0) r.year.toString() else ""
        return if (kind == Kind.SERIES) {
            Series(r.id, r.name, r.poster, groupId, year, r.ratingText, r.added)
        } else {
            Movie(r.id, r.name, r.poster, groupId, year, r.ratingText, r.added, r.ext)
        }
    }

    // ---- the provider answers --------------------------------------------------------------------

    private fun writeAnswers() {
        writePlaylist()
        for (kind in Kind.catalog) {
            File(answers, "xt-$kind-categories.json").bufferedWriter().use { out ->
                out.append('[')
                for ((i, g) in layout.xt(kind).withIndex()) {
                    if (i > 0) out.append(',')
                    out.append("{\"category_id\":\"").append(g.id).append("\",\"category_name\":").jstr(g.name).append(",\"parent_id\":0}")
                }
                out.append(']')
            }
            File(answers, "xt-$kind.json").bufferedWriter().use { out -> writeRows(kind, null, out) }
        }
    }

    /**
     * The panel's list answer for a kind: every row, in an order that mixes the categories as a
     * panel's does, or the rows of one category.
     */
    internal fun writeRows(kind: String, categoryId: String?, out: Appendable) {
        val groups = layout.xt(kind)
        out.append('[')
        var first = true
        fun row(gi: Int, i: Int) {
            if (!first) out.append(',')
            first = false
            if (kind == Kind.LIVE) liveRow(out, layout.live(1, groups, gi, i - groups[gi].start), groups) else vodRow(out, kind, layout.vod(1, kind, groups, gi, i), groups, i)
        }
        if (categoryId != null) {
            val gi = groups.indexOfFirst { it.id == categoryId }
            if (gi >= 0) for (i in groups[gi].start until groups[gi].start + groups[gi].size) row(gi, i)
        } else {
            val total = groups.last().start + groups.last().size
            var stride = 7919 % total
            while (stride < 2 || gcd(stride, total) != 1) stride++
            for (k in 0 until total) {
                val i = ((k.toLong() * stride) % total).toInt()
                row(layout.groupOf(groups, i), i)
            }
        }
        out.append(']')
    }

    private fun gcd(a: Int, b: Int): Int = if (b == 0) a else gcd(b, a % b)

    private fun liveRow(out: Appendable, r: LiveRec, groups: List<BenchGroup>) {
        val cat = groups[r.group].id
        out.append("{\"num\":").append(r.num.toString()).append(",\"name\":").jstr(r.name)
            .append(",\"stream_type\":\"live\",\"stream_id\":").append(r.id)
            .append(",\"stream_icon\":").jstr(r.logo).append(",\"epg_channel_id\":").jstr(r.epgId)
            .append(",\"added\":\"1700000000\",\"is_adult\":0,\"category_id\":\"").append(cat).append("\",\"category_ids\":[").append(cat)
            .append("],\"custom_sid\":\"\",\"tv_archive\":").append(if (r.archiveDays > 0) "1" else "0")
            .append(",\"direct_source\":\"\",\"tv_archive_duration\":").append(r.archiveDays.toString()).append('}')
    }

    private fun vodRow(out: Appendable, kind: String, r: VodRec, groups: List<BenchGroup>, i: Int) {
        val cat = groups[r.group].id
        val cats = if (r.second >= 0) "$cat,${groups[r.second].id}" else cat
        val five = if (r.rating > 0) (r.rating / 2 / 10.0).toString() else "0"
        if (kind == Kind.MOVIE) {
            out.append("{\"num\":").append((i + 1).toString()).append(",\"name\":").jstr(r.name)
                .append(",\"stream_type\":\"movie\",\"stream_id\":").append(r.id).append(",\"stream_icon\":").jstr(r.poster)
                .append(",\"rating\":").jstr(r.ratingText).append(",\"rating_5based\":").append(five)
                .append(",\"tmdb\":\"").append((r.work % 900_000).toString()).append("\",\"trailer\":\"\",\"added\":\"").append(r.added.toString())
                .append("\",\"is_adult\":0,\"category_id\":\"").append(cat).append("\",\"category_ids\":[").append(cats)
                .append("],\"container_extension\":\"").append(r.ext).append("\",\"custom_sid\":null,\"direct_source\":\"\"")
            if (r.year > 0) out.append(",\"year\":\"").append(r.year.toString()).append('"')
            out.append('}')
        } else {
            out.append("{\"num\":").append((i + 1).toString()).append(",\"name\":").jstr(r.name)
                .append(",\"series_id\":").append(r.id).append(",\"cover\":").jstr(r.poster)
                .append(",\"plot\":").jstr(Names.sentence(16, r.work, 32)).append(",\"cast\":").jstr(Names.sentence(17, r.work, 8))
                .append(",\"director\":\"\",\"genre\":\"Drama, Crime\",\"releaseDate\":\"").append(if (r.year > 0) "${r.year}-03-01" else "")
                .append("\",\"last_modified\":\"").append(r.added.toString()).append("\",\"rating\":").jstr(r.ratingText)
                .append(",\"rating_5based\":").append(five).append(",\"backdrop_path\":[").jstr(r.poster.replace("w600_and_h900_bestv2", "w1280"))
                .append("],\"youtube_trailer\":\"\",\"tmdb\":\"").append((r.work % 900_000).toString())
                .append("\",\"episode_run_time\":\"45\",\"category_id\":\"").append(cat).append("\",\"category_ids\":[").append(cats).append("]")
            if (r.year > 0) out.append(",\"year\":\"").append(r.year.toString()).append('"')
            out.append('}')
        }
    }

    /** The playlist of source bm2: channels, then movies, then every episode of every series. */
    private fun writePlaylist() {
        playlist.bufferedWriter().use { out ->
            out.append("#EXTM3U url-tvg=\"").append(GUIDE_URL).append("\"\n")
            fun entry(tvgId: String, name: String, logo: String, group: String, url: String) {
                out.append("#EXTINF:-1 tvg-id=\"").append(tvgId).append("\" tvg-name=\"").append(name).append("\" tvg-logo=\"").append(logo)
                    .append("\" group-title=\"").append(group).append("\",").append(name).append('\n').append(url).append('\n')
            }
            val base = "http://line.bench.invalid:8080"
            for ((gi, g) in layout.m3uLive.withIndex()) {
                for (k in 0 until g.size) {
                    val r = layout.live(2, layout.m3uLive, gi, k)
                    entry(r.epgId, r.name, r.logo, g.name, "$base/benchuser/benchpass/${r.id}")
                }
            }
            for ((gi, g) in layout.m3uMovies.withIndex()) {
                for (i in g.start until g.start + g.size) {
                    val r = layout.vod(2, Kind.MOVIE, layout.m3uMovies, gi, i)
                    entry("", r.name, r.poster, g.name, "$base/movie/benchuser/benchpass/${r.id}.${r.ext}")
                }
            }
            var episodeId = 2_000_000
            for ((gi, g) in layout.m3uSeries.withIndex()) {
                for (i in g.start until g.start + g.size) {
                    val r = layout.vod(2, Kind.SERIES, layout.m3uSeries, gi, i)
                    val h = Rng.h(60, i.toLong(), 0)
                    val seasons = if (Rng.pick(h, 100) < 40) 2 else 1
                    for (s in 1..seasons) {
                        val episodes = 4 + Rng.pick(Rng.h(60, i.toLong(), s), 5)
                        for (e in 1..episodes) {
                            val name = "${r.name} S${s.toString().padStart(2, '0')} E${e.toString().padStart(2, '0')}"
                            entry("", name, r.poster, g.name, "$base/series/benchuser/benchpass/${episodeId++}.mkv")
                        }
                    }
                }
            }
        }
    }

    /**
     * Writes the XMLTV guide for `now`: the playlist's channels that carry a guide id, a fifth more
     * that no channel names, and programmes from eight hours back for [BenchSizes.guideHours].
     * The guide's times follow the clock (the app keeps only now - 1 day to now + 3 days), so this
     * is written before every run; everything else in it is derived from the seed.
     */
    fun writeGuide(cache: Cache, now: Long): Int {
        val ids = LinkedHashSet<String>()
        val wanted = sizes.guideChannels * 4 / 5
        val groups = cache.groups(M3U, Kind.LIVE) ?: emptyList()
        for (g in groups) {
            if (ids.size >= wanted) break
            for (item in cache.items(M3U, Kind.LIVE, g.index) ?: emptyList()) {
                val id = (item as? Channel)?.epgId ?: ""
                if (id.isNotEmpty() && ids.size < wanted) ids.add(id)
            }
        }
        var n = 0
        while (ids.size < sizes.guideChannels) ids.add("unlisted${n++}.zz")
        val start = now - now % 3600 - 8 * 3600
        val end = start + sizes.guideHours * 3600L
        var programmes = 0
        guide.bufferedWriter().use { out ->
            out.append("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<tv generator-info-name=\"bench\">\n")
            for (id in ids) {
                out.append("  <channel id=\"").append(id).append("\"><display-name>").append(id.substringBefore('.').uppercase())
                    .append("</display-name><icon src=\"http://logos.bench.invalid/guide/").append(id).append(".png\"/></channel>\n")
            }
            for ((c, id) in ids.withIndex()) {
                var t = start
                var k = 0
                while (t < end) {
                    val h = Rng.h(70, c * 10_000L + k, 0)
                    val length = listOf(1800, 3600, 3600, 5400, 7200)[Rng.pick(h, 5)]
                    out.append("  <programme start=\"").append(stamp(t)).append("\" stop=\"").append(stamp(t + length)).append("\" channel=\"").append(id)
                        .append("\">\n    <title lang=\"en\">").append(xml(Names.series(h ushr 3))).append("</title>\n    <desc lang=\"en\">")
                        .append(xml(Names.sentence(71, c * 10_000L + k, 14))).append("</desc>\n    <category lang=\"en\">Series</category>\n  </programme>\n")
                    t += length
                    k++
                    programmes++
                }
            }
            out.append("</tv>\n")
        }
        return programmes
    }

    private fun stamp(sec: Long): String {
        val c = Calendar.getInstance(TimeZone.getTimeZone("UTC")).apply { timeInMillis = sec * 1000 }
        fun two(v: Int) = v.toString().padStart(2, '0')
        return "${c.get(Calendar.YEAR)}${two(c.get(Calendar.MONTH) + 1)}${two(c.get(Calendar.DAY_OF_MONTH))}" +
            "${two(c.get(Calendar.HOUR_OF_DAY))}${two(c.get(Calendar.MINUTE))}${two(c.get(Calendar.SECOND))} +0000"
    }

    private fun xml(s: String): String = s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")

    // ---- details and the user's lists ------------------------------------------------------------

    /** A cached item with the group it sits in. */
    class Picked(val sourceId: String, val kind: String, val groupIndex: Int, val group: Group, val item: CatalogItem) {
        val ref: String get() = ref(sourceId, kind, item.id)
    }

    /**
     * `count` items of a kind of a source, the same ones every time: from a dozen of its English
     * categories, the largest among them.
     */
    fun pick(cache: Cache, sourceId: String, kind: String, count: Int, salt: Int): List<Picked> {
        val groups = (cache.groups(sourceId, kind) ?: emptyList()).filter { it.count > 3 && isEnglishGroup(it.name) }
        if (groups.isEmpty()) return emptyList()
        val largest = groups.maxByOrNull { it.count }!!
        val chosen = LinkedHashSet<Group>()
        chosen += largest
        var k = 0
        while (chosen.size < minOf(12, groups.size)) chosen += groups[Rng.pick(Rng.h(80 + salt, k++.toLong(), 0), groups.size)]
        val loaded = chosen.map { g -> g to (cache.items(sourceId, kind, g.index) ?: emptyList()).filter { !it.name.startsWith("#") } }.filter { it.second.isNotEmpty() }
        if (loaded.isEmpty()) return emptyList()
        val out = LinkedHashMap<String, Picked>()
        var n = 0L
        while (out.size < count && n < count * 20L) {
            val (g, items) = loaded[(n % loaded.size).toInt()]
            val item = items[Rng.pick(Rng.h(81 + salt, n, 0), items.size)]
            out.putIfAbsent(item.id, Picked(sourceId, kind, g.index, g, item))
            n++
        }
        return out.values.toList()
    }

    /** The series whose details [writeDetails] cached: a position on one of their episodes resolves. */
    fun detailedSeries(cache: Cache): List<Picked> = pick(cache, XT, Kind.SERIES, 18, 3).take(14)

    /** The movies whose details [writeDetails] cached. */
    fun detailedMovies(cache: Cache): List<Picked> = pick(cache, XT, Kind.MOVIE, 60, 2).take(40)

    private fun writeDetails(cache: Cache) {
        for ((n, p) in detailedMovies(cache).withIndex()) {
            val movie = p.item as Movie
            val info = MovieInfo(
                plot = Names.sentence(90, n.toLong(), 60), cast = Names.sentence(91, n.toLong(), 10), director = "Invented Director",
                genre = "Drama, Thriller", backdrop = movie.poster.replace("w600_and_h900_bestv2", "w1280"), duration = 5400 + n * 37,
                rating = movie.rating, year = movie.year, ext = movie.ext, poster = movie.poster, name = movie.name,
            )
            check(cache.writeMovieInfo(XT, movie.id, info))
        }
        for ((n, p) in detailedSeries(cache).withIndex()) {
            check(cache.writeSeriesInfo(XT, p.item.id, seriesInfo(p.item as Series, n)))
        }
    }

    /** Invented details of a series: the first is a long-runner of nine seasons of 24 episodes. */
    fun seriesInfo(series: Series, n: Int): SeriesInfo {
        val seasonCount = if (n == 0) 9 else 2 + n % 4
        val perSeason = if (n == 0) 24 else 8 + n % 5
        val seasons = (1..seasonCount).map { s ->
            Season(
                num = s, name = "Season $s",
                episodes = (1..perSeason).map { e ->
                    Episode(
                        id = "${series.id}${s.toString().padStart(2, '0')}${e.toString().padStart(2, '0')}", num = e,
                        title = "${series.name} - S${s.toString().padStart(2, '0')}E${e.toString().padStart(2, '0')} - Episode $e",
                        plot = Names.sentence(92, series.id.hashCode() * 1000L + s * 100 + e, 40),
                        still = "http://img.bench.invalid/t/p/w500/still-${series.id}-$s-$e.jpg", duration = 2400 + e * 13, ext = "mkv",
                    )
                },
            )
        }
        return SeriesInfo(
            plot = Names.sentence(93, n.toLong(), 70), cast = Names.sentence(94, n.toLong(), 12), genre = "Drama, Crime",
            backdrop = series.poster.replace("w600_and_h900_bestv2", "w1280"), year = series.year, rating = series.rating,
            seasons = seasons, name = series.name, poster = series.poster, v = 1,
        )
    }

    /**
     * A long-time user's lists, written as the app writes them: favourites and history with the
     * group they were saved from, My List and resume points without one.
     */
    private fun fillStore(store: Store, cache: Cache) {
        store.setSetting("recentSearches", JsonArray(listOf("harbor", "sky sports", "the last", "dragon", "bbc", "winter").map { JsonPrimitive(it) }))

        val favourites = ArrayList<Pair<Picked, Boolean>>()
        for ((n, p) in pick(cache, XT, Kind.LIVE, 120, 10).withIndex()) favourites += p to (n % 7 != 0)
        for ((n, p) in pick(cache, M3U, Kind.LIVE, 60, 11).withIndex()) favourites += p to (n % 7 != 0)
        for ((n, p) in pick(cache, XT, Kind.MOVIE, 40, 12).withIndex()) favourites += p to (n % 2 == 0)
        for ((n, p) in pick(cache, XT, Kind.SERIES, 20, 13).withIndex()) favourites += p to (n % 2 == 0)
        for ((n, p) in pick(cache, M3U, Kind.MOVIE, 10, 14).withIndex()) favourites += p to (n % 2 == 0)
        for ((p, hint) in shuffled(favourites, 1)) store.toggleFavorite(p.ref, p.item.name, if (hint) p.groupIndex else null)

        val history = pick(cache, XT, Kind.LIVE, 35, 20) + pick(cache, M3U, Kind.LIVE, 15, 21)
        for (p in shuffled(history, 2)) store.addHistory(p.ref, p.item.name, p.groupIndex)
        history.firstOrNull { it.sourceId == XT }?.let { last ->
            store.setSetting("liveLast", com.philly.tsrustiptv.core.LivePlace(XT, last.group.id, last.item.id).toJson())
        }

        val myList = pick(cache, XT, Kind.MOVIE, 90, 30) + pick(cache, XT, Kind.SERIES, 50, 31) + pick(cache, M3U, Kind.MOVIE, 20, 32)
        for (p in shuffled(myList, 3)) store.toggleMyList(p.ref, p.item.name)

        // Resume points: movies (the ones with cached details among them), episodes of series with
        // and without cached details, a few of the playlist's movies.
        class Position(val ref: String, val name: String, val p: Int, val d: Int, val s: String? = null, val e: String? = null)
        val positions = ArrayList<Position>()
        val movies = (detailedMovies(cache) + pick(cache, XT, Kind.MOVIE, 20, 40)).distinctBy { it.ref }
        for ((n, p) in movies.withIndex()) positions += Position(p.ref, p.item.name, 300 + n * 97, 5400 + n * 37)
        for ((n, p) in pick(cache, M3U, Kind.MOVIE, 10, 41).withIndex()) positions += Position(p.ref, p.item.name, 600 + n * 131, 6000)
        for ((n, p) in pick(cache, XT, Kind.SERIES, 18, 3).withIndex()) {
            val series = p.item as Series
            val info = seriesInfo(series, n)
            for (k in 0 until 2 + n % 2) {
                val season = info.seasons[k % info.seasons.size]
                val episode = season.episodes[(n + k * 3) % season.episodes.size]
                val label = episodeLabel(season.num, episode.num)
                positions += Position(ref(XT, Kind.EPISODE, episode.id), "${series.name} $label", 200 + k * 301, 2400, ref(XT, Kind.SERIES, series.id), label)
            }
        }
        for (p in shuffled(positions, 4)) store.setPosition(p.ref, p.name, p.p, p.d, p.s, p.e)

        val watched = pick(cache, XT, Kind.MOVIE, 1_200, 50).map { it.ref } + pick(cache, M3U, Kind.MOVIE, 200, 51).map { it.ref } +
            pick(cache, XT, Kind.SERIES, 18, 3).flatMapIndexed { n, p -> seriesInfo(p.item as Series, n).seasons.first().episodes.take(6).map { ref(XT, Kind.EPISODE, it.id) } } +
            positions.take(3).map { it.ref }
        store.setWatchedMany(watched, true)
    }

    private fun <T> shuffled(list: List<T>, salt: Int): List<T> = list.withIndex().sortedBy { Rng.h(85 + salt, it.index.toLong(), 0) }.map { it.value }

    // ---- facts -----------------------------------------------------------------------------------

    /** Counts read back from the library on disk. */
    fun facts(store: Store, cache: Cache): LibraryFacts {
        val sources = store.sources().map { s ->
            val kinds = LinkedHashMap<String, KindFacts>()
            for (kind in Kind.catalog) {
                val groups = cache.groups(s.id, kind) ?: emptyList()
                val service = groups.filter { ServiceDetect.category(it.raw, it.name, it.is4k, kind) != null }
                kinds[kind] = KindFacts(
                    groups.size, groups.sumOf { maxOf(it.count, 0) }, groups.count { isEnglishGroup(it.name) }, service.size,
                    service.sumOf { maxOf(it.count, 0) }, groups.maxOfOrNull { it.count } ?: 0,
                )
            }
            val search = cache.file(s.id, "search.txt")
            var lines = 0
            if (search.isFile) search.bufferedReader().use { r -> while (r.readLine() != null) lines++ }
            SourceFacts(s.id, s.type, kinds, lines, mb(search.length()))
        }
        val lists = LinkedHashMap<String, Int>()
        for (section in listOf(Store.FAVORITES, Store.HISTORY, Store.POSITIONS, Store.MYLIST)) lists[section] = store.list(section).size
        lists[Store.WATCHED] = store.watched().size
        val files = LinkedHashMap<String, Double>()
        for (f in (answers.listFiles() ?: emptyArray()).sortedBy { it.name }) files[f.name] = mb(f.length())
        return LibraryFacts(sources, lists, mb(cacheDir.walkTopDown().filter { it.isFile }.sumOf { it.length() }), files)
    }

    private fun mb(bytes: Long): Double = Math.round(bytes / 1024.0 / 1024.0 * 10) / 10.0

    companion object {
        /** Goes up when a change alters what [generate] writes: an older library is written again. */
        const val VERSION = 1

        const val XT = "bx1"
        const val M3U = "bm2"
        const val SCRATCH_XT = "sx1"
        const val SCRATCH_M3U = "sm2"
        const val PLAYLIST_URL = "http://line.bench.invalid:8080/get.php?username=benchuser&password=benchpass&type=m3u_plus&output=ts"
        const val GUIDE_URL = "http://epg.bench.invalid/guide.xml"
        private const val MARKER = "library.txt"

        private fun marker(sizes: BenchSizes): String = "bench library v$VERSION seed ${Rng.SEED} $sizes"

        private fun xtreamSource(id: String, name: String): Source =
            Source(id = id, type = "xtream", name = name, server = "http://panel.bench.invalid:8080", username = "benchuser", password = "benchpass")

        /** The library in `dir`, written first when it is not there or was made for other sizes. */
        fun ensure(dir: File, sizes: BenchSizes): BenchLibrary {
            val lib = BenchLibrary(dir, sizes)
            val marker = File(dir, MARKER)
            if (!marker.isFile || marker.readText() != marker(sizes)) lib.generate()
            return lib
        }
    }
}

/** JSON text of a string. */
internal fun Appendable.jstr(s: String): Appendable {
    append('"')
    for (c in s) {
        when {
            c == '"' -> append("\\\"")
            c == '\\' -> append("\\\\")
            c < ' ' -> append("\\u").append(c.code.toString(16).padStart(4, '0'))
            else -> append(c)
        }
    }
    return append('"')
}

/**
 * The benchmark's HTTP client: the Xtream panel's player_api.php, the playlist and the guide of a
 * [BenchLibrary], answered from its files. Downloads are file copies, so a sync's time here is the
 * app's own work on the answer, not a network's.
 */
class BenchHttp(private val lib: BenchLibrary) : Http {
    val calls = AtomicInteger()

    override fun request(url: String, opts: HttpOptions): HttpResult {
        calls.incrementAndGet()
        if (!url.contains("/player_api.php?")) return noRoute()
        val action = ProviderFakes.queryParam(url, "action")
        val kind = kindOf(action)
        return when {
            action.isEmpty() -> HttpResult(200, ACCOUNT, null)
            action.endsWith("_categories") && kind != null -> HttpResult(200, File(lib.answers, "xt-$kind-categories.json").readText(), null)
            kind != null -> HttpResult(200, StringBuilder().also { lib.writeRows(kind, ProviderFakes.queryParam(url, "category_id").ifEmpty { null }, it) }.toString(), null)
            else -> HttpResult(200, "[]", null)
        }
    }

    override fun download(url: String, dest: File, opts: HttpOptions, onProgress: ((read: Long, total: Long) -> Unit)?): HttpResult {
        calls.incrementAndGet()
        dest.parentFile?.mkdirs()
        val file = when {
            url.contains("/get.php?") -> lib.playlist
            url.contains("/guide.xml") -> lib.guide
            url.contains("/player_api.php?") -> {
                val kind = kindOf(ProviderFakes.queryParam(url, "action")) ?: return noRoute()
                val category = ProviderFakes.queryParam(url, "category_id")
                if (category.isNotEmpty()) {
                    dest.bufferedWriter().use { lib.writeRows(kind, category, it) }
                    return HttpResult(200, "", null)
                }
                File(lib.answers, "xt-$kind.json")
            }
            else -> return noRoute()
        }
        if (!file.isFile) return noRoute()
        Files.copy(file.toPath(), dest.toPath(), StandardCopyOption.REPLACE_EXISTING)
        onProgress?.invoke(file.length(), file.length())
        return HttpResult(200, "", null)
    }

    private fun kindOf(action: String): String? = when (action) {
        "get_live_categories", "get_live_streams" -> Kind.LIVE
        "get_vod_categories", "get_vod_streams" -> Kind.MOVIE
        "get_series_categories", "get_series" -> Kind.SERIES
        else -> null
    }

    private fun noRoute(): HttpResult = HttpResult(0, "", httpErrorFor(0, "no route"))

    private companion object {
        const val ACCOUNT = "{\"user_info\":{\"username\":\"benchuser\",\"password\":\"benchpass\",\"message\":\"\",\"auth\":1,\"status\":\"Active\"," +
            "\"exp_date\":\"1999999999\",\"is_trial\":\"0\",\"active_cons\":\"0\",\"created_at\":\"1600000000\",\"max_connections\":\"2\"," +
            "\"allowed_output_formats\":[\"m3u8\",\"ts\"]},\"server_info\":{\"url\":\"panel.bench.invalid\",\"port\":\"8080\"," +
            "\"https_port\":\"8443\",\"server_protocol\":\"http\",\"timezone\":\"UTC\",\"timestamp_now\":1700000000,\"time_now\":\"2023-11-14 22:13:20\"}}"
    }
}
