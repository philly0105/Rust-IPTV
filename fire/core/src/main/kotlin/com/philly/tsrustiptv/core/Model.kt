// The data model (docs/design.md, Data model): one class per Roku item with the same field names,
// refs, and a port of roku/app/components/lib/Model.brs (quality detection, tag split, English
// groups, episode labels, the watched threshold, the stale check, the demo source).
package com.philly.tsrustiptv.core

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/** Item kinds as they appear in refs, cache file names and catalog calls. */
object Kind {
    const val LIVE = "live"
    const val MOVIE = "movie"
    const val SERIES = "series"
    const val EPISODE = "episode"

    /** The kinds a catalog holds, in sync order. */
    val catalog = listOf(LIVE, MOVIE, SERIES)
}

/** The JSON codecs every file and provider answer goes through. */
object Model {
    /** Unknown keys are skipped, nulls and default values are not written. */
    val json = Json {
        ignoreUnknownKeys = true
        explicitNulls = false
        encodeDefaults = false
    }

    /** Source types the app knows. */
    val sourceTypes = listOf("m3u", "xtream", "stalker", "demo")

    /** How old a catalog may get before it is refreshed in the background (12 hours). */
    const val SYNC_MAX_AGE = 43200L

    /** The share of a movie or episode past which it counts as watched. */
    const val WATCHED_AT = 0.92
}

// ---- refs ----------------------------------------------------------------------------------------

/** The parts of a ref. */
data class ItemRef(val sourceId: String, val kind: String, val id: String) {
    override fun toString(): String = ref(sourceId, kind, id)
}

/** "sourceId|kind|id"; kind is live, movie, series or episode. */
fun ref(sourceId: String, kind: String, id: String): String = "$sourceId|$kind|$id"

/** The parts of a ref, or null when it isn't one. The id may itself hold "|". */
fun parseRef(ref: String?): ItemRef? {
    val s = ref ?: return null
    val a = s.indexOf('|')
    if (a <= 0) return null
    val b = s.indexOf('|', a + 1)
    if (b < 0 || b == a + 1 || b == s.length - 1) return null
    return ItemRef(s.substring(0, a), s.substring(a + 1, b), s.substring(b + 1))
}

// ---- sources -------------------------------------------------------------------------------------

/** Item counts of a catalog. */
@Serializable
data class Counts(val live: Int = 0, val movie: Int = 0, val series: Int = 0) {
    /** The count of one kind. */
    operator fun get(kind: String): Int = when (kind) {
        Kind.LIVE -> live
        Kind.MOVIE -> movie
        Kind.SERIES -> series
        else -> 0
    }

    /** A copy with one kind's count replaced. */
    fun with(kind: String, n: Int): Counts = when (kind) {
        Kind.LIVE -> copy(live = n)
        Kind.MOVIE -> copy(movie = n)
        Kind.SERIES -> copy(series = n)
        else -> this
    }
}

/**
 * A saved source. `type` is m3u, xtream, stalker or demo. `epgUrl` may hold several addresses
 * separated by commas; `epgAuto` is the hash of a guide address the playlist itself supplied.
 */
@Serializable
data class Source(
    val id: String,
    val type: String,
    val name: String = "",
    val url: String = "",
    val epgUrl: String = "",
    val epgAuto: String = "",
    val server: String = "",
    val username: String = "",
    val password: String = "",
    val portal: String = "",
    val mac: String = "",
    val userAgent: String = "",
    val lastSync: Long = 0,
    val counts: Counts = Counts(),
    /**
     * Xtream: since when (Unix seconds) every title list is as the provider had it, 0 while that
     * is not known. `lastSync` speaks of the categories only.
     */
    val titlesAt: Long = 0,
)

/** A new source of a type with a fresh id. */
fun newSource(type: String): Source = Source(id = uid("s"), type = type)

/** The built-in demo source (fixture data from Demo.kt, public test streams). Its id is "demo". */
fun demoSource(): Source = Source(id = "demo", type = "demo", name = "Demo")

/** True when a source has never synced or its last sync is older than `maxAgeSec`. */
fun isStale(source: Source, nowSec: Long, maxAgeSec: Long = Model.SYNC_MAX_AGE): Boolean =
    source.lastSync <= 0 || nowSec - source.lastSync > maxAgeSec

/**
 * True when an answer lists so much less than what is kept that it is taken for a server in trouble
 * and not for news: nothing at all, or under half with more than ten gone.
 */
fun looksCut(kept: Int, now: Int): Boolean = kept > 0 && (now == 0 || (kept - now > 10 && now * 2 < kept))

// ---- items ---------------------------------------------------------------------------------------

/** Request headers a provider or playlist asks for. */
@Serializable
data class StreamHeaders(
    val userAgent: String? = null,
    val referrer: String? = null,
    val origin: String? = null,
)

/** M3U catch-up attributes of a channel. */
@Serializable
data class Catchup(val type: String = "", val source: String = "")

/** A provider category. `index` is its position in the cache: item files are named by it. */
@Serializable
data class Group(
    val id: String,
    val name: String,
    val count: Int = 0,
    val kind: String = "",
    val index: Int = 0,
    /** The name carried a superscript 4K tag (kept apart so locks still use the cleaned name). */
    val is4k: Boolean? = null,
    /**
     * The category name as the provider sent it, kept only when cleanLabel changed it. Streaming
     * reads service facets from it (Dolby Vision, 3840P), which the cleaned name has lost.
     */
    val raw: String? = null,
    /** Items are fetched the first time the group is opened (Xtream on-demand categories). */
    val lazy: Boolean? = null,
    /** The whole-list pass listed no title for this on-demand group (no items file; opening it still fetches it). */
    val wholeEmpty: Boolean? = null,
)

/** What a group lists and mixed lists hold: a Channel, a Movie or a Series. */
sealed interface CatalogItem {
    val id: String
    val name: String
    val groupId: String
}

/** What `Catalog.streamUrl` takes: a Channel, a Movie or an Episode, passed back unchanged. */
sealed interface Playable {
    val id: String
}

/**
 * A live channel. Provider keys: Stalker `cmd`, `direct`, `radio`; M3U `catchup`, `radio`,
 * `tvgShift`, `fmt`, `headers`; Xtream `ext`.
 */
@Serializable
data class Channel(
    override val id: String,
    override val name: String = "",
    val num: Int = 0,
    val logo: String = "",
    override val groupId: String = "",
    val epgId: String = "",
    val archive: Boolean = false,
    val archiveDays: Int = 0,
    val archiveHours: Int? = null,
    val quality: String = "",
    val url: String? = null,
    val ext: String? = null,
    val headers: StreamHeaders? = null,
    val cmd: String? = null,
    val direct: Boolean? = null,
    val radio: Boolean? = null,
    val catchup: Catchup? = null,
    val tvgShift: String? = null,
    val fmt: String? = null,
) : CatalogItem, Playable {
    /** The same channel with `quality` read from its name when the provider gave none. */
    fun withQuality(): Channel = if (quality.isEmpty()) copy(quality = quality(name)) else this

    /** The archive window in seconds: `archiveHours` when given (Stalker), else `archiveDays`. */
    val archiveSecs: Long
        get() = if ((archiveHours ?: 0) > 0) archiveHours!! * 3600L else archiveDays * 86400L
}

/** A movie. Provider keys: Stalker `cmd`, `hasFiles`; M3U `headers`, `fmt`. */
@Serializable
data class Movie(
    override val id: String,
    override val name: String = "",
    val poster: String = "",
    override val groupId: String = "",
    val year: String = "",
    val rating: String = "",
    val added: Long = 0,
    val ext: String = "",
    val url: String? = null,
    val headers: StreamHeaders? = null,
    val fmt: String? = null,
    val cmd: String? = null,
    val hasFiles: Boolean? = null,
    /** A title rebuilt from a saved ref: its extension must be read from MovieInfo before play. */
    val needsInfo: Boolean? = null,
) : CatalogItem, Playable

/** A series. `ef` (M3U) is the n of the `episode-g-{n}.json` file holding its seasons. */
@Serializable
data class Series(
    override val id: String,
    override val name: String = "",
    val poster: String = "",
    override val groupId: String = "",
    val year: String = "",
    val rating: String = "",
    val added: Long = 0,
    val ef: Int? = null,
) : CatalogItem

/** An episode. Provider keys: Stalker `cmd`, `series`, `mediaId`, `hasFiles`; M3U `headers`. */
@Serializable
data class Episode(
    override val id: String,
    val num: Int = 0,
    val title: String = "",
    val plot: String = "",
    val still: String = "",
    val duration: Int = 0,
    val ext: String = "",
    val url: String? = null,
    val headers: StreamHeaders? = null,
    val cmd: String? = null,
    val series: String? = null,
    val mediaId: String? = null,
    val hasFiles: Boolean? = null,
) : Playable

@Serializable
data class Season(val num: Int = 0, val name: String = "", val episodes: List<Episode> = emptyList())

@Serializable
data class SeriesInfo(
    val plot: String = "",
    val cast: String = "",
    val genre: String = "",
    val backdrop: String = "",
    val year: String = "",
    val rating: String = "",
    val seasons: List<Season> = emptyList(),
    val name: String = "",
    val poster: String = "",
    /**
     * The format of Xtream details: 1 once they carry `name` and `poster`. A file cached before
     * reads 0, and [Catalog.seriesInfo] fetches it again once.
     */
    val v: Int = 0,
)

/** Movie details. Xtream adds `ext`, `poster` and `name`. */
@Serializable
data class MovieInfo(
    val plot: String = "",
    val cast: String = "",
    val director: String = "",
    val genre: String = "",
    val backdrop: String = "",
    val duration: Int = 0,
    val rating: String = "",
    val year: String = "",
    val ext: String? = null,
    val poster: String? = null,
    val name: String? = null,
)

/** A guide entry; `start` and `stop` are Unix seconds, UTC. */
@Serializable
data class Programme(val start: Long, val stop: Long, val title: String = "", val desc: String = "")

/** What a provider says about the account. */
@Serializable
data class Account(
    val status: String = "",
    val expires: Long = 0,
    val maxConnections: Int = 0,
    val activeConnections: Int = 0,
)

/** A playable address: `format` is hls, dash, mp4, mkv, mp3, ts or "" (see [streamFormat]). */
@Serializable
data class StreamAddress(val url: String, val format: String = "", val headers: StreamHeaders? = null)

/** An item found through the search index, with the group it sits in. */
data class ItemHit(
    val ref: String,
    val kind: String,
    val name: String,
    val sourceId: String,
    val groupIndex: Int,
    val group: String,
    val item: CatalogItem,
)

/** "S1 E2" ("E2" with no season). */
fun episodeLabel(season: Int, episode: Int): String =
    if (season <= 0) "E$episode" else "S$season E$episode"

/** True once `position` is past the watched share of `duration`. */
fun isWatchedAt(position: Number, duration: Number): Boolean =
    fraction(position, duration) >= Model.WATCHED_AT

// ---- English groups ------------------------------------------------------------------------------

private val tokenSplit = Regex("[^A-Z0-9+]+")
private val wordSplit = Regex("[\\s|:/\\-\\[\\]()]+")

private val foreignWords = setOf(
    "ARAB", "ARABIA", "ARABIC", "MENA", "TURKISH", "TURKSIH", "RUSSIAN", "RUSSAIN", "HINDI",
    "PERSIAN", "AFRICA", "AFRICAN", "LATINO", "VOSTFR", "DUBLADO", "LEGENDADO", "DEUTSCH",
)

private val foreignMarks = setOf(
    "AR", "ARAB", "ARABIC", "DE", "GER", "GERMAN", "GERMANY", "DEUTSCH", "DEUTSCHLAND", "ES", "ESP",
    "SPAIN", "SPANISH", "FR", "FRA", "FRANCE", "FRENCH", "VOSTFR", "IT", "ITA", "ITALY", "ITALIA",
    "ITALIAN", "TR", "TURK", "TURKISH", "TURKEY", "NL", "NETHERLANDS", "DUTCH", "HOLLAND", "BE",
    "BELGIUM", "PT", "BR", "PORTUGAL", "BRASIL", "BRAZIL", "PL", "POLSKA", "POLAND", "POLISH", "GR",
    "GREECE", "GREEK", "SE", "SVENSK", "SVENSKA", "SWEDEN", "NO", "NORSK", "NORGE", "NORWAY", "DK",
    "DANSK", "DANSKE", "DENMARK", "FI", "SUOMI", "SUOMEN", "FINLAND", "NORDIC", "IS", "IN", "INDIA",
    "INDIAN", "HINDI", "PUNJABI", "TAMIL", "TELUGU", "MALAYALAM", "PK", "PAKISTAN", "URDU", "BN",
    "BANGLA", "BANGLADESH", "IR", "IRAN", "PERSIAN", "FARSI", "KU", "KURD", "KURDISH", "IL",
    "ISRAEL", "HEBREW", "PH", "PHILIPPINES", "FILIPINO", "TAGALOG", "AF", "AFR", "AFRICA",
    "AFRICAN", "SO", "SOMALI", "SOMALIA", "AL", "ALB", "ALBANIA", "ALBANIAN", "RU", "RUS", "RUSSIA",
    "RUSSIAN", "BG", "BULGARIA", "BULGARIYA", "RO", "ROMANIA", "ROMANIAN", "HU", "HUNGARY", "CZ",
    "CZECH", "SK", "HR", "CROATIA", "RS", "SR", "SERBIA", "EXYU", "EX", "BA", "BH", "MK", "SI", "ME",
    "CG", "LA", "LATINO", "LATIN", "MX", "MEXICO", "CL", "CO", "PE", "VE", "QC", "CH", "SWISS", "AT",
    "AUSTRIA", "CY", "CYPRUS", "MT", "MALTA", "JP", "JAPAN", "JAPANESE", "KR", "KOREA", "KOREAN",
    "CN", "CHINA", "CHINESE", "TW", "HK", "VN", "VIETNAM", "TH", "THAI", "ID", "INDONESIA", "MY",
    "MALAY", "MA", "MAROC", "MOROCCO", "TN", "TUNISIA", "DZ", "ALGERIA", "EG", "EGYPT", "LB",
    "LEBANON", "SY", "IQ", "KW", "SA", "AE", "QA", "OSN", "OSN+", "JOYN", "VIAPLAY", "VIDEOLAND",
    "ASIA", "ASIAN", "LV", "LT", "EE", "UA", "UKRAINE", "BY", "GE", "AM", "AZ", "KZ", "UZ", "CR",
)

/**
 * True unless a provider category is plainly in another language: letters of another script, an
 * accented first word ("ESPAÑA"), or a first word that is another country's or language's prefix
 * ("DE", "FR |", "TURKISH", "PT/BR"). The word ENGLISH or ENG anywhere keeps it.
 */
fun isEnglishGroup(name: String): Boolean {
    val clean = cleanLabel(name)
    var i = 0
    while (i < clean.length) {
        val c = clean.codePointAt(i)
        if (c in 0x0370 until 0x1E00) return false
        if (c in 0x2E80 until 0xFB00) return false
        if (c in 0xFB1D..0xFEFF) return false
        i += Character.charCount(c)
    }
    val upper = clean.uppercase()
    val tokens = upper.split(tokenSplit).filter { it.isNotEmpty() }
    if (tokens.any { it == "ENGLISH" || it == "ENG" }) return true
    if (tokens.any { it in foreignWords }) return false
    val first = upper.split(wordSplit).firstOrNull { it.isNotEmpty() } ?: ""
    if (first.any { it.code > 127 }) return false
    if (tokens.isEmpty()) return true
    return tokens[0] !in foreignMarks
}

// ---- quality -------------------------------------------------------------------------------------

/** "SD", "HD", "FHD", "4K" or "". */
fun qualityLabel(q: String): String = when (q) {
    "sd" -> "SD"
    "hd" -> "HD"
    "fhd" -> "FHD"
    "uhd" -> "4K"
    else -> ""
}

/** 1 for SD up to 4 for 4K, 0 for none. */
fun qualityOrder(q: String): Int = when (q) {
    "sd" -> 1
    "hd" -> 2
    "fhd" -> 3
    "uhd" -> 4
    else -> 0
}

/**
 * The highest quality marker in a channel name, its country or group tag included: "sd", "hd",
 * "fhd", "uhd", or "" when it names none ("ESPN HD" is hd, "4K | Sky Cinema" is uhd).
 */
fun quality(name: String): String {
    val split = splitTag(name)
    var best = wordsQuality(split.name)
    if (split.tag.isNotEmpty()) best = higher(best, wordsQuality(split.tag))
    return best
}

private fun higher(a: String, b: String): String =
    if (b.isNotEmpty() && (a.isEmpty() || qualityOrder(b) > qualityOrder(a))) b else a

private val qualityMarkers: Map<String, String> = buildMap {
    for (w in listOf("sd", "lq", "480p", "576p", "576i", "480i")) put(w, "sd")
    for (w in listOf("hd", "hd+", "hq", "720p", "720", "ʜᴅ", "ᴴᴰ", "ʰᵈ")) put(w, "hd")
    for (w in listOf("fhd", "fullhd", "1080p", "1080i", "1080", "ꜰʜᴅ", "ᶠᴴᴰ")) put(w, "fhd")
    for (w in listOf("uhd", "4k", "8k", "2160p", "4320p", "uhd4k", "ᵁᴴᴰ", "ᴜʜᴅ")) put(w, "uhd")
}

private fun wordsQuality(text: String): String {
    var best = ""
    var lead = ""
    var eightK = false
    for (w in words(text)) {
        if (eightK && w != "exclusive") best = higher(best, "uhd")
        eightK = w == "8k"
        val mark = if (eightK) "" else qualityMarkers[w] ?: ""
        best = higher(best, mark)
        if (mark == "hd") best = higher(best, lead)
        lead = when (w) {
            "full" -> "fhd"
            "ultra" -> "uhd"
            else -> ""
        }
    }
    return if (eightK) higher(best, "uhd") else best
}

private val foldTable: Map<Int, String> = buildMap {
    val groups = mapOf(
        "a" to "àáâãäåāăąÀÁÂÃÄÅĀĂĄ", "c" to "çćčÇĆČ", "d" to "ďđĎĐ", "e" to "èéêëēėęěÈÉÊËĒĖĘĚ",
        "g" to "ğĞ", "i" to "ìíîïīıįÌÍÎÏĪİĮ", "l" to "łľŁĽ", "n" to "ñńňÑŃŇ",
        "o" to "òóôõöøōőÒÓÔÕÖØŌŐ", "r" to "řŘ", "s" to "śšşșŚŠŞȘ", "t" to "ťţțŤŢȚ",
        "u" to "ùúûüūůűųÙÚÛÜŪŮŰŲ", "y" to "ýÿÝŸ", "z" to "źżžŹŻŽ", "ss" to "ßẞ", "ae" to "æÆ",
        "oe" to "œŒ",
    )
    for ((target, chars) in groups) for (ch in chars) put(ch.code, target)
}

/**
 * Words as the desktop core splits them: lowercased, Latin accents folded, split on anything but
 * letters, digits and "+"; a lone "+" joins the word before ("HD +" is "hd+").
 */
fun words(text: String): List<String> {
    val out = ArrayList<String>()
    val cur = StringBuilder()
    fun push() {
        if (cur.isEmpty()) return
        val w = cur.toString()
        cur.setLength(0)
        if (w.all { it == '+' }) {
            if (out.isNotEmpty()) out[out.size - 1] = out[out.size - 1] + w
            return
        }
        out.add(w)
    }
    var i = 0
    while (i < text.length) {
        val cp = text.codePointAt(i)
        i += Character.charCount(cp)
        // Fold the letter as written first, then its lower case, as BrightScript's LCase leaves
        // the small capitals and superscripts alone.
        val lowered = if (cp < 0x250) Character.toLowerCase(cp) else cp
        val folded = foldTable[cp] ?: foldTable[lowered]
        if (folded != null) {
            cur.append(folded)
        } else if (isWordChar(lowered)) {
            cur.appendCodePoint(lowered)
        } else {
            push()
        }
    }
    push()
    return out
}

/** Letters, digits and "+": past ASCII every character but the punctuation and symbol blocks. */
private fun isWordChar(a: Int): Boolean {
    if (a in 97..122 || a in 48..57 || a in 65..90 || a == 43) return true
    if (a < 128) return false
    if (a in 160..191) return a == 170 || a == 181 || a == 186 || a == 178 || a == 179 || a == 185
    if (a == 215 || a == 247) return false
    if (a in 8192..8303) return false
    if (a in 8592..9215) return false
    if (a in 9472..10175) return false
    if (a in 11008..11263) return false
    if (a in 12288..12351) return false
    if (a in 65280..65295) return false
    if (a >= 65504) return false
    return true
}

// ---- tags ----------------------------------------------------------------------------------------

/** A name split into the provider's leading tag and the rest; `tag` is "" when there is none. */
data class TaggedName(val name: String, val tag: String)

private val bracketTag = Regex("^\\[(?=[0-9+]*[A-Z])[A-Z0-9+-]{2,8}]\\s*")
private val dashTag = Regex(
    "^(?:(?=[0-9+]*[A-Z])[A-Z0-9+]{2,5}(?:-(?=[0-9+]*[A-Z])[A-Z0-9+]{2,6}){1,2}|(?=[0-9+]*[A-Z])[A-Z0-9+]{2,3})$",
)
private val colonTag = Regex("^(?=[0-9+]*[A-Z])[A-Z0-9+]{2,3}$")

/**
 * A channel or group name split into its leading tag and the rest: "US| ESPN HD" gives name
 * "ESPN HD" and tag "US", "[FR] TF1" gives "TF1" and "FR". Pipes always separate; " - ", "- " and
 * " -" only after a short code ("UK", "4K-DE"), ": " only after a 2-3 character code.
 */
fun splitTag(name: String): TaggedName {
    val trimmed = name.trim()
    if (trimmed.isEmpty()) return TaggedName(trimmed, "")
    val found = bracketTag.find(trimmed)
    if (found != null) {
        val rest = trimmed.substring(found.value.length).trim()
        if (rest.isEmpty()) return TaggedName(trimmed, "")
        val tag = found.value.trim()
        return TaggedName(rest, tag.substring(1, tag.length - 1))
    }
    val sep = findTagSeparator(trimmed) ?: return TaggedName(trimmed, "")
    val prefix = trimmed.substring(0, sep.first).trim()
    val rest = trimmed.substring(sep.first + sep.second).trim()
    if (rest.isEmpty()) return TaggedName(trimmed, "")
    if (prefix.isEmpty()) return splitTag(rest)
    return TaggedName(rest, prefix)
}

/** The first tag separator in a name as (index, length), or null. */
private fun findTagSeparator(name: String): Pair<Int, Int>? {
    var best: Pair<Int, Int>? = null
    val pipe = name.indexOf('|')
    if (pipe >= 0) best = pipe to 1
    for (sep in listOf(" - ", "- ", " -", ": ")) {
        val index = name.indexOf(sep)
        if (index < 0) continue
        if (best != null && best.first <= index) continue
        val prefix = name.substring(0, index).trim()
        val matches = if (sep == ": ") colonTag.matches(prefix) else dashTag.matches(prefix)
        if (matches) best = index to sep.length
    }
    return best
}
