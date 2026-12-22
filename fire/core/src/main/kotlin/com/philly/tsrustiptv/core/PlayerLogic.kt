// Playback decisions (docs/design.md, Playback): a port of the player parts of
// roku/app/components/lib/Live.brs and the decisions inside PlayerView.brs, plus what differs on
// Fire TV: playback is direct first and the relay is the fallback. Everything here is pure, so it
// is tested on the JVM (PlayerLogicTest).
//
// `PlayerLogic` holds the small rules (resume, Up next, seeking, the banner's guide data, tracks,
// stream info). `PlaybackPlan` is the state machine that answers what to do next when a stream
// starts, fails, stalls or is sought: a list of `PlayerAction`s the player carries out in order.
// A stop always comes before a start, so a provider never sees two connections.
package com.philly.tsrustiptv.core

/** Why a stream failed, as the player words it (the Roku `live_streamError` codes). */
enum class StreamError(val id: String) {
    /** 401. */
    AUTH("auth"),

    /** 403: the account is in use elsewhere, or the channel isn't in the package. */
    REFUSED("refused"),

    /** 404, 410. */
    NOT_FOUND("notFound"),

    /** 429, 458, 509: too many connections. */
    LIMIT("limit"),

    /** The container or codec can't be read or decoded. */
    UNSUPPORTED("unsupported"),
    DRM("drm"),
    NETWORK("network"),
    UNKNOWN("unknown"),
}

/** What kind of failure the platform player reported, before the HTTP status is looked at. */
enum class PlayerFault { NETWORK, PARSE, DECODER, DRM, OTHER }

/** What the player knows about one audio or subtitle track. */
data class TrackInfo(val language: String = "", val label: String = "", val codec: String = "", val channels: Int = 0)

/** What the player reports about the stream; unknown values are 0 or "". Never an address. */
data class StreamFacts(
    val width: Int = 0,
    val height: Int = 0,
    val videoCodec: String = "",
    val audioCodec: String = "",
    val streamBitrate: Long = 0,
    val measuredBitrate: Long = 0,
    val format: String = "",
)

object PlayerLogic {
    /** Buffering this long without the buffer growing counts as a stall. */
    const val STALL_MS = 18_000L

    /** A relay session is pinged this often, so the relay doesn't end it as idle. */
    const val PING_MS = 15_000L

    /**
     * A zap waits this long, so a burst of presses tunes only the channel it stops on. Presses in a
     * burst come 150 to 300 ms apart; a single press pays the whole pause, so it is no longer.
     */
    const val ZAP_PAUSE_MS = 250L

    /** One seek follows this long after the last seek key. */
    const val SEEK_COMMIT_MS = 600L

    /** The live banner and the VOD bar hide after this long without keys. */
    const val HIDE_MS = 5_000L

    /** Now and next are asked again after this many seconds. */
    const val GUIDE_MAX_AGE = 600L

    /** Seconds a D-pad seek and a Rewind or Fast forward seek move. */
    const val SEEK_STEP = 10
    const val SEEK_STEP_FAST = 30

    /** A held seek key steps at most this often. */
    const val SEEK_REPEAT_MS = 200L

    // ---- items ---------------------------------------------------------------------------------

    /** A display name for an item: a channel's or movie's name, an episode's title. */
    fun itemName(item: Playable?): String = when (item) {
        is Channel -> item.name
        is Movie -> item.name
        is Episode -> item.title
        null -> ""
    }

    /** The position of an item id in a list, or -1. */
    fun indexOfId(items: List<Playable>, id: String): Int = items.indexOfFirst { it.id == id }

    /**
     * The list and index a request plays: the index should point at the item; when it doesn't the
     * item is looked up, and plays on its own when the list doesn't hold it.
     */
    fun locate(list: List<Playable>, index: Int, item: Playable): Pair<List<Playable>, Int> {
        if (list.isEmpty()) return listOf(item) to 0
        if (index in list.indices && list[index].id == item.id) return list to index
        val found = indexOfId(list, item.id)
        return if (found < 0) listOf(item) to 0 else list to found
    }

    /** The next index in a list, or -1 at its end. */
    fun nextIndex(count: Int, index: Int): Int = if (index < 0 || index + 1 >= count) -1 else index + 1

    // ---- resume, saving, Up next ---------------------------------------------------------------

    /**
     * Where a movie or episode starts, in seconds: the request's `startPosition` when given, else a
     * saved position that isn't past the watched mark, else 0. `fromStart` (the user asked for the
     * beginning) and `watched` (the title is marked watched, by hand too) skip the saved position.
     */
    fun resumeFrom(startPosition: Int, saved: Entry?, fromStart: Boolean = false, watched: Boolean = false): Int {
        if (startPosition > 0 || fromStart || watched) return startPosition.coerceAtLeast(0)
        val p = saved?.p ?: 0
        val d = saved?.d ?: 0
        if (p <= 0) return 0
        if (d > 0 && isWatchedAt(p, d)) return 0
        return p
    }

    /** Saves are due every 10 s of wall time while a title plays. */
    fun saveDue(lastSaveSec: Long, nowSec: Long): Boolean = nowSec - lastSaveSec >= 10

    /** The Up next card shows during the last 20 s of an episode that has a next one. */
    fun upNextDue(position: Int, duration: Int): Boolean = duration > 0 && position > 0 && duration - position <= 20

    /** Seconds left on the Up next countdown (10 s from when the card showed), never below 0. */
    fun countdown(shownAtSec: Long, nowSec: Long): Int = (10 - (nowSec - shownAtSec)).coerceAtLeast(0).toInt()

    /**
     * The series ref and the label ("S1 E2") an episode's position is saved with: the request's
     * `seriesRef`, else built from its `series` or `seriesId`.
     */
    fun episodeKeys(sourceId: String, episode: Episode, seriesRef: String?, series: Series?, seriesId: String?, season: Int?): Pair<String?, String> {
        var s = seriesRef.orEmpty()
        if (s.isEmpty()) {
            val id = series?.id.orEmpty().ifEmpty { seriesId.orEmpty() }
            if (id.isNotEmpty()) s = ref(sourceId, Kind.SERIES, id)
        }
        return s.ifEmpty { null } to episodeLabel(season ?: 0, episode.num)
    }

    /**
     * The name a resume point is saved under. A request that names the show (it carries the series)
     * saves an episode as "Show S1 E2"; every other request saves its title.
     */
    fun savedName(title: String, item: Playable, namesShow: Boolean, label: String): String {
        val base = title.ifEmpty { itemName(item) }
        return if (item is Episode && namesShow && base.isNotEmpty()) "$base $label" else base
    }

    /** "S1 E2 · Title" (the player's second line for an episode), or the code alone. */
    fun episodeSubtitle(season: Int, episode: Episode): String {
        val code = episodeLabel(season, episode.num)
        return if (episode.title.isEmpty()) code else "$code · ${episode.title}"
    }

    // ---- seeking -------------------------------------------------------------------------------

    /**
     * Where a seek of `delta` seconds from `base` lands: not before 0, and when the duration is
     * known not within the last 5 s (a seek to the very end would finish the title).
     */
    fun seekTarget(base: Int, delta: Int, duration: Int): Int {
        var t = base + delta
        if (duration > 0 && t > duration - 5) t = duration - 5
        return t.coerceAtLeast(0)
    }

    /**
     * How far one step of a held seek key moves: the key's own step at first, three times that
     * once it has been held 1.5 s, six times after 4 s.
     */
    fun seekStep(baseSec: Int, heldMs: Long): Int = when {
        heldMs < 1500 -> baseSec
        heldMs < 4000 -> baseSec * 3
        else -> baseSec * 6
    }

    // ---- zapping -------------------------------------------------------------------------------

    /** Up goes to the channel above in the list, Down to the one below. */
    const val ZAP_UP = -1
    const val ZAP_DOWN = 1

    /** Channel Up tunes the next channel of the list, Channel Down the one before. */
    const val CHANNEL_UP = 1
    const val CHANNEL_DOWN = -1

    // ---- guide data for the banner and the overlays ---------------------------------------------

    /** How far through a programme `nowSec` is, 0..1 (0 before it starts or without times). */
    fun progressOf(programme: Programme?, nowSec: Long): Float {
        if (programme == null || programme.stop <= programme.start) return 0f
        return fraction(nowSec - programme.start, programme.stop - programme.start).toFloat()
    }

    /** "9:00 PM - 9:30 PM" ("21:00 - 21:30" with `use24h`); "" without times. */
    fun timeRange(programme: Programme?, use24h: Boolean): String {
        if (programme == null || programme.start <= 0 || programme.stop <= 0) return ""
        return clockText(programme.start, use24h) + " - " + clockText(programme.stop, use24h)
    }

    /** Whole minutes left of a programme on now (rounded up), 0 otherwise. */
    fun minutesLeft(programme: Programme?, nowSec: Long): Int {
        if (programme == null) return 0
        val remain = programme.stop - nowSec
        if (remain <= 0 || nowSec < programme.start) return 0
        return ((remain + 59) / 60).toInt()
    }

    /**
     * Whether a programme of an archiving channel can be watched from the archive: it has started,
     * and it started within the channel's archive window (a day when the provider names none).
     */
    fun canCatchUp(channel: Channel, programme: Programme?, nowSec: Long): Boolean {
        if (programme == null || !channel.archive) return false
        val window = channel.archiveSecs.takeIf { it > 0 } ?: 86400L
        if (programme.start <= 0 || programme.start >= nowSec) return false
        return programme.start >= nowSec - window
    }

    /** The index of the programme on at `nowSec` in a sorted list, or -1. */
    fun nowIndex(programmes: List<Programme>, nowSec: Long): Int =
        programmes.indexOfFirst { it.start <= nowSec && nowSec < it.stop }

    /** The rows to ask the guide about around the focused one, clamped; empty for an empty list. */
    fun window(focus: Int, total: Int, before: Int, after: Int): IntRange {
        if (total <= 0) return IntRange.EMPTY
        return (focus - before).coerceIn(0, total - 1)..(focus + after).coerceIn(0, total - 1)
    }

    /**
     * Channels of `items[rows]` whose now and next are missing, older than `maxAge` seconds, or
     * whose programme on now has ended.
     */
    fun staleChannels(items: List<Channel>, rows: IntRange, cache: Map<String, NowEntry>, nowSec: Long, maxAge: Long = GUIDE_MAX_AGE): List<Channel> {
        val out = ArrayList<Channel>()
        for (i in rows) {
            val item = items.getOrNull(i) ?: continue
            val entry = cache[item.id]
            val stale = entry == null || nowSec - entry.at > maxAge || (entry.now != null && entry.now.stop <= nowSec)
            if (stale) out.add(item)
        }
        return out
    }

    /** The programme on now from a cache entry; past its end, the cached next one once it started. */
    fun cachedNow(entry: NowEntry?, nowSec: Long): Programme? {
        if (entry == null) return null
        fun on(p: Programme?) = p != null && p.start <= nowSec && nowSec < p.stop
        return entry.now.takeIf { on(it) } ?: entry.next.takeIf { on(it) }
    }

    /** The programme after the one on now from a cache entry, or null once it has started. */
    fun cachedNext(entry: NowEntry?, nowSec: Long): Programme? = entry?.next?.takeIf { it.start > nowSec }

    /** The catch-up window: the request's start and duration, else its programme's. */
    fun catchupSpan(start: Long?, duration: Int?, programme: Programme?): Pair<Long, Int> {
        val s = (start ?: 0).takeIf { it > 0 } ?: (programme?.start ?: 0)
        val d = (duration ?: 0).takeIf { it > 0 } ?: ((programme?.stop ?: 0) - (programme?.start ?: 0)).toInt()
        return s to d.coerceAtLeast(0)
    }

    // ---- sleep timer ---------------------------------------------------------------------------

    /** The sleep timer choices in minutes (0 is off). */
    val sleepChoices = listOf(0, 15, 30, 60, 90)

    /** The fade length at the end of a sleep timer, in seconds. */
    const val SLEEP_FADE_SEC = 30

    /** How dark the curtain is with `remaining` seconds left: 0 until the last 30 s, 1 at zero. */
    fun sleepFade(remaining: Long): Float = when {
        remaining >= SLEEP_FADE_SEC -> 0f
        remaining <= 0 -> 1f
        else -> 1f - remaining.toFloat() / SLEEP_FADE_SEC
    }

    /** Minutes left on the sleep timer, rounded up; 0 in the last minute (show seconds then). */
    fun sleepMinutes(remaining: Long): Int = if (remaining < 60) 0 else ((remaining + 59) / 60).toInt()

    // ---- playback speed ------------------------------------------------------------------------

    /** The playback speeds of a movie, episode or catch-up; 1 is Normal. Live always plays at 1. */
    val speedChoices = listOf(0.5f, 0.75f, 1f, 1.25f, 1.5f, 2f)

    /** "0.5x", "1.25x", "2x". */
    fun speedText(speed: Float): String {
        val hundredths = Math.round(speed * 100)
        val whole = hundredths / 100
        val frac = (hundredths % 100).toString().padStart(2, '0').trimEnd('0')
        return if (frac.isEmpty()) "${whole}x" else "$whole.${frac}x"
    }

    // ---- stream errors -------------------------------------------------------------------------

    /**
     * A stream failure as one of the player's error codes. `status` is the HTTP status the provider
     * answered (0 when the failure wasn't one); it wins over what the player made of it.
     */
    fun streamError(status: Int, fault: PlayerFault): StreamError = when {
        status == 401 -> StreamError.AUTH
        status == 403 -> StreamError.REFUSED
        status == 404 || status == 410 -> StreamError.NOT_FOUND
        status == 429 || status == 458 || status == 509 -> StreamError.LIMIT
        fault == PlayerFault.PARSE || fault == PlayerFault.DECODER -> StreamError.UNSUPPORTED
        fault == PlayerFault.DRM -> StreamError.DRM
        fault == PlayerFault.NETWORK || status >= 500 -> StreamError.NETWORK
        else -> StreamError.UNKNOWN
    }

    /** True when the provider itself said no: another try through the relay gets the same answer. */
    fun isRefusal(error: StreamError): Boolean =
        error == StreamError.AUTH || error == StreamError.REFUSED || error == StreamError.NOT_FOUND || error == StreamError.LIMIT

    /**
     * True when the platform player must not ask again after a load failed with HTTP `status` (0
     * when it failed without an answer: no connection). A 4xx or a connection limit code is the
     * provider refusing, whenever it comes: asking again at once only counts more connections
     * against the account. Any other failure is final too for a progressive stream that has not
     * played yet, because [StreamRetries] spaces the retries of that; one that has played
     * reconnects as the platform player does, and HLS and DASH keep their own handling.
     */
    fun answerIsFinal(status: Int, progressive: Boolean, played: Boolean): Boolean =
        status in 400..499 || isRefusal(streamError(status, PlayerFault.OTHER)) || (progressive && !played)

    /**
     * How many failed loads in a row the platform player rides out before it reports the error.
     * Before the stream has played: one (HLS and DASH ask once more, at once; for a progressive
     * stream see [answerIsFinal]), then [StreamRetries] decides. Once it has played: `own`, the
     * platform player's count, so a drop mid-stream reconnects as before.
     */
    fun loadRetries(played: Boolean, own: Int): Int = if (played) own else 1

    /** The player's code for a catalog or relay call that failed. */
    fun streamError(code: ErrorCode): StreamError = when (code) {
        ErrorCode.AUTH, ErrorCode.EXPIRED -> StreamError.AUTH
        ErrorCode.NOT_FOUND -> StreamError.NOT_FOUND
        ErrorCode.LIMIT -> StreamError.LIMIT
        ErrorCode.UNSUPPORTED, ErrorCode.FORMAT, ErrorCode.PARSE -> StreamError.UNSUPPORTED
        ErrorCode.NETWORK -> StreamError.NETWORK
        else -> StreamError.UNKNOWN
    }

    /**
     * A title to search other versions of a movie by: the provider's "EN - " style prefix and a
     * trailing "(2025)" are dropped.
     */
    fun searchTitle(name: String): String =
        name.trim().replace(searchPrefix, "").replace(searchYear, "").trim()

    private val searchPrefix = Regex("^[A-Za-z0-9+/\\-]{2,8}\\s*[-|:]\\s+")
    private val searchYear = Regex("\\s*[(\\[]\\d{4}[)\\]]\\s*$")

    // ---- relay ---------------------------------------------------------------------------------

    /**
     * Whether the relay may take over a stream: it is set up for this source, and the stream is a
     * movie, an episode or a live channel. Catch-up, other sources and installs without relay
     * settings only ever play direct.
     */
    fun relayApplies(relay: RelaySettings?, sourceId: String, mode: String, kind: String): Boolean {
        if (!Relay.isOn(relay, sourceId)) return false
        return when (mode) {
            "vod" -> kind == Kind.MOVIE || kind == Kind.EPISODE
            "live" -> kind == Kind.LIVE
            else -> false
        }
    }

    /**
     * True when a relayed title "finished" more than a minute before its full length: the relay
     * stopped, not the movie.
     */
    fun relayEndedEarly(position: Int, duration: Int): Boolean = duration > 0 && duration - position > 60

    /**
     * True when the relay itself answered a failed start (it couldn't convert the file); false when
     * it couldn't be reached, which a second try doesn't change.
     */
    fun relayAnswered(error: Outcome.Err): Boolean = error.message.contains("HTTP ")

    // ---- tracks --------------------------------------------------------------------------------

    private val languages = mapOf(
        "en" to "English", "eng" to "English", "es" to "Spanish", "spa" to "Spanish", "fr" to "French", "fre" to "French", "fra" to "French",
        "de" to "German", "ger" to "German", "deu" to "German", "it" to "Italian", "ita" to "Italian", "pt" to "Portuguese", "por" to "Portuguese",
        "nl" to "Dutch", "dut" to "Dutch", "nld" to "Dutch", "ru" to "Russian", "rus" to "Russian", "ar" to "Arabic", "ara" to "Arabic",
        "tr" to "Turkish", "tur" to "Turkish", "pl" to "Polish", "pol" to "Polish", "sv" to "Swedish", "swe" to "Swedish",
        "no" to "Norwegian", "nor" to "Norwegian", "da" to "Danish", "dan" to "Danish", "fi" to "Finnish", "fin" to "Finnish",
        "el" to "Greek", "gre" to "Greek", "ell" to "Greek", "hi" to "Hindi", "hin" to "Hindi", "ja" to "Japanese", "jpn" to "Japanese",
        "zh" to "Chinese", "chi" to "Chinese", "zho" to "Chinese", "ko" to "Korean", "kor" to "Korean", "ro" to "Romanian", "rum" to "Romanian", "ron" to "Romanian",
        "hu" to "Hungarian", "hun" to "Hungarian", "cs" to "Czech", "cze" to "Czech", "ces" to "Czech", "he" to "Hebrew", "heb" to "Hebrew",
        "fa" to "Persian", "per" to "Persian", "fas" to "Persian", "ur" to "Urdu", "urd" to "Urdu", "sq" to "Albanian", "alb" to "Albanian", "sqi" to "Albanian",
    )

    /** A language code as a name ("eng" is "English"); the code in capitals when unknown, "" for none. */
    fun languageName(code: String?): String {
        val c = code.orEmpty().trim().lowercase()
        if (c.isEmpty() || c == "und") return ""
        return languages[c] ?: languages[c.substringBefore('-')] ?: c.uppercase()
    }

    /**
     * What a track is called in the menu: its language, its own label when that says more, and its
     * codec ("English, AAC"). "" when the stream says nothing; the menu then numbers it.
     */
    fun trackLabel(track: TrackInfo): String {
        val parts = ArrayList<String>()
        val language = languageName(track.language)
        if (language.isNotEmpty()) parts.add(language)
        if (track.label.isNotEmpty() && track.label != language) parts.add(track.label)
        val codec = codecName(track.codec)
        if (codec.isNotEmpty()) parts.add(codec)
        if (track.channels == 6) parts.add("5.1") else if (track.channels == 8) parts.add("7.1")
        return parts.joinToString(", ")
    }

    // ---- stream info ---------------------------------------------------------------------------

    /** A codec name from a MIME type or codec string ("video/avc" is "H.264"); "" for none. */
    fun codecName(format: String): String {
        val f = format.trim().lowercase()
        if (f.isEmpty() || f == "none") return ""
        fun has(vararg marks: String) = marks.any { f.contains(it) }
        return when {
            has("avc", "h264", "h.264") -> "H.264"
            has("hevc", "h265", "hvc", "hev1") -> "HEVC"
            has("dolby-vision", "dvhe", "dvh1") -> "Dolby Vision"
            has("vp9", "vp09") -> "VP9"
            has("av1", "av01") -> "AV1"
            has("mpeg2", "mp2v") -> "MPEG-2"
            has("eac3", "ec-3", "dd+") -> "E-AC-3"
            has("ac3", "ac-3") -> "AC-3"
            has("truehd") -> "TrueHD"
            has("dts") -> "DTS"
            has("aac", "mp4a") -> "AAC"
            has("opus") -> "Opus"
            has("flac") -> "FLAC"
            has("vorbis") -> "Vorbis"
            has("mp3", "mpeg-l3", "audio/mpeg") -> "MP3"
            has("mpeg-l2") -> "MP2"
            has("subrip") -> "SRT"
            has("vtt") -> "WebVTT"
            has("ssa", "ass") -> "SSA"
            has("pgs") -> "PGS"
            has("dvbsubs", "dvb") -> "DVB"
            has("cea-608", "cea-708") -> "CC"
            else -> format.trim().substringAfter('/').uppercase()
        }
    }

    /** "4.2 Mbps", "850 kbps", "" for 0 or less. */
    fun bitrateText(bps: Long): String {
        if (bps <= 0) return ""
        if (bps >= 1_000_000) {
            val tenths = (bps + 50_000) / 100_000
            return "${tenths / 10}.${tenths % 10} Mbps"
        }
        return "${(bps + 500) / 1000} kbps"
    }

    /**
     * The values of the stream info rows, in order: resolution, video, audio, stream bitrate,
     * connection, format. "" where the player doesn't report one. Never an address.
     */
    fun streamInfo(facts: StreamFacts): List<String> = listOf(
        if (facts.width > 0 && facts.height > 0) "${facts.width} x ${facts.height}" else "",
        codecName(facts.videoCodec),
        codecName(facts.audioCodec),
        bitrateText(facts.streamBitrate),
        bitrateText(facts.measuredBitrate),
        facts.format.uppercase(),
    )
}

// ---- retries -------------------------------------------------------------------------------------

/**
 * When a stream that failed is asked for again, by the full-screen player's plan and by Live TV's
 * preview. An outage (a 5xx, no connection) and a refusal that may be the provider still counting
 * the stream just closed (403, 429, 458, 509) are asked again after 1 s and after 2 s more, so
 * two seconds of either pass without a message and a dead channel is reported after about three.
 * What waiting doesn't heal gets one more ask, at once (the address may have expired), a format
 * the device can't play none. The retries belong to one failure: they end 5 s after it, so a
 * host that takes long to fail isn't waited for three times, until [reset].
 */
class StreamRetries(private val clock: () -> Long = System::currentTimeMillis) {
    private val waits = longArrayOf(0, 1_000, 2_000)

    /** The next of `waits`. */
    private var step = 0
    private var failedAt = 0L

    /** Every retry is allowed again. */
    fun reset() {
        step = 0
    }

    /**
     * How long to wait before the stream is asked for again after `error`, in milliseconds; null
     * when it isn't and the error is reported. `dropped`: the stream had played, so an outage is
     * first asked past at once.
     */
    fun next(error: StreamError, dropped: Boolean = false): Long? {
        val now = clock()
        if (step == 0) failedAt = now
        if (now - failedAt >= 5_000) return null
        val at = when (error) {
            StreamError.UNSUPPORTED, StreamError.DRM -> return null
            StreamError.NETWORK -> if (dropped) step else step.coerceAtLeast(1)
            StreamError.REFUSED, StreamError.LIMIT -> step.coerceAtLeast(1)
            StreamError.AUTH, StreamError.NOT_FOUND, StreamError.UNKNOWN -> if (step == 0) 0 else return null
        }
        if (at >= waits.size) return null
        step = at + 1
        return waits[at]
    }
}

// ---- the playback plan ---------------------------------------------------------------------------

/** One step the player carries out; a plan answers them in the order they must happen. */
sealed interface PlayerAction {
    /** Release the stream that plays (or loads), closing its provider connection. */
    data object StopPlayer : PlayerAction

    /** End the relay session `sid`; "" ends whichever runs (a start that never answered). */
    data class RelayStop(val sid: String) : PlayerAction

    /**
     * Ask the catalog for the address and play it from `startSec`. With `otherType` the address is
     * read as the other stream type (the first guess failed to parse).
     */
    data class Direct(val startSec: Int, val otherType: Boolean = false) : PlayerAction

    /** Ask the relay for the title from `ss` seconds in; `mode` is copy, compat or live. */
    data class RelayStart(val ss: Int, val mode: String) : PlayerAction

    /** Play the relay's playlist from its beginning. */
    data class PlayRelay(val stream: RelayStream) : PlayerAction

    /** Seek the stream that plays to `sec` of its own timeline. */
    data class Seek(val sec: Int) : PlayerAction

    /** Let `ms` pass before the next step; whatever replaces or ends the plan's steps ends the wait. */
    data class Wait(val ms: Long) : PlayerAction

    /** What the spinner says while the next step runs. */
    data class Status(val note: PlayerNote) : PlayerAction

    /** Give up and say why: a playback failure, or a catalog or relay call that failed. */
    data class Fail(val error: StreamError) : PlayerAction

    /** Nothing can decode this file and no relay can convert it: offer other versions. */
    data object OfferOthers : PlayerAction
}

enum class PlayerNote { RETRYING, COMPAT }

/**
 * What to do when a stream starts, fails, stalls, ends or is sought (docs/design.md, Playback).
 *
 * Direct first, asked for again with a fresh address as [StreamRetries] says. For the relay's
 * source: a movie or episode that errors, stalls for 18 s or has nothing decodable goes to the
 * relay in copy mode from where it was, then once to compat (one that never started for want of a
 * connection or a 5xx has its direct retries first); a live channel has its direct retries, then
 * goes to the relay. Every list of actions stops what runs before it starts anything.
 *
 * `mode` is live, vod or catchup. `relay`: [PlayerLogic.relayApplies]. `startCompat`: compat was
 * what worked for this title earlier in the session, so the fallback skips copy.
 */
class PlaybackPlan(
    val mode: String,
    private val relay: Boolean,
    private val startCompat: Boolean = false,
    private val clock: () -> Long = System::currentTimeMillis,
) {
    /**
     * The relay session: `sid` "" while its start is pending, `loading` until it plays, `ended`
     * once it was stopped (it stays for its offset: positions read after the end stay right).
     */
    data class Session(val sid: String, val offset: Int, val duration: Int, val mode: String, val loading: Boolean, val ended: Boolean = false)

    /** Null while the stream plays direct. */
    var session: Session? = null
        private set

    /** True once compat was started for this title; the player remembers it when it then plays. */
    var compatTried = startCompat
        private set

    private val retries = StreamRetries(clock)
    private var typeRetried = false
    private var relayRetried = false
    private var playingSince: Long? = null

    val isLive: Boolean get() = mode == "live"

    /** True once the relay has been asked for this stream. */
    val onRelay: Boolean get() = session != null

    /** The title position in seconds for a player position: the relay's offset comes on top. */
    fun position(playerSec: Int): Int {
        val s = session ?: return playerSec
        return if (s.loading) s.offset else s.offset + playerSec
    }

    /** The title's length: the relay reports it (its playlist only covers what follows the offset). */
    fun duration(playerSec: Int): Int = session?.duration ?: playerSec

    /** Starts the stream direct from `at` seconds (also Try again: every retry is allowed again). */
    fun start(at: Int): List<PlayerAction> {
        val actions = stopActions()
        session = null
        retries.reset()
        typeRetried = false
        relayRetried = false
        compatTried = startCompat
        playingSince = null
        return actions + PlayerAction.Direct(at.coerceAtLeast(0))
    }

    /** The stream plays. */
    fun playing() {
        if (playingSince == null) playingSince = clock()
        session = session?.copy(loading = false)
    }

    /** True when a relayed title plays in compat mode after copy didn't do. */
    val compatWorked: Boolean get() = session?.let { !it.loading && it.mode == "compat" } == true

    /**
     * The player reported an error at `at` seconds of the title. `parse`: the stream couldn't be
     * read as the type its address suggested.
     */
    fun error(error: StreamError, at: Int, parse: Boolean = false): List<PlayerAction> {
        val dropped = playingSince != null
        settle()
        val s = session
        if (s != null) return relayTrouble(s, error, at)
        if (parse && !typeRetried) {
            typeRetried = true
            return listOf(PlayerAction.StopPlayer, PlayerAction.Direct(at, otherType = true))
        }
        if (error == StreamError.DRM) return fail(error)
        val relayCan = relay && !PlayerLogic.isRefusal(error)
        // A file falls back at once, unless it never started for an outage: the relay would meet
        // the same one. (Once it has played, the platform player has ridden out what it could.)
        val fallBack = relayCan && !isLive && (dropped || error != StreamError.NETWORK)
        val wait = if (fallBack) null else retries.next(error, dropped)
        if (wait != null) return retryDirect(at, wait)
        if (!relayCan) return fail(error)
        return if (isLive) toRelay(0, "live") else toRelay(at, if (compatTried) "compat" else "copy")
    }

    /** The stream has buffered for [PlayerLogic.STALL_MS] without its buffer growing. */
    fun stalled(at: Int): List<PlayerAction> {
        settle()
        val s = session
        if (s != null) return relayTrouble(s, StreamError.NETWORK, at)
        if (isLive) {
            // It has waited long enough: at once, and only when nothing was retried before it.
            if (retries.next(StreamError.NETWORK, dropped = true) == 0L) return retryDirect(at)
            return if (relay) toRelay(0, "live") else emptyList()
        }
        return if (relay) toRelay(at, if (compatTried) "compat" else "copy") else emptyList()
    }

    /** The file has audio (or video) tracks and this device can decode none of them. */
    fun undecodable(at: Int): List<PlayerAction> {
        if (mode != "vod") return emptyList()
        val s = session
        if (s == null) return if (relay) toRelay(at, if (compatTried) "compat" else "copy") else listOf(PlayerAction.OfferOthers)
        if (s.mode == "copy" && !compatTried) return toRelay(at, "compat")
        return listOf(PlayerAction.OfferOthers)
    }

    /**
     * The stream ended at `at` seconds. Null when the title is really over; else what to do about a
     * live stream that stopped or a relay that ended before the movie did.
     */
    fun ended(at: Int): List<PlayerAction>? {
        val s = session
        if (isLive) return error(StreamError.NETWORK, at)
        if (s != null && PlayerLogic.relayEndedEarly(at, s.duration)) return error(StreamError.NETWORK, at)
        return null
    }

    /** The relay answered a start. */
    fun relayStarted(stream: RelayStream): List<PlayerAction> {
        session = Session(stream.sid, stream.offset, stream.duration, stream.mode, loading = true)
        return listOf(PlayerAction.PlayRelay(stream))
    }

    /**
     * The relay start failed. `answered`: the relay itself said so (see
     * [PlayerLogic.relayAnswered]). A copy start the relay couldn't do gets its compat attempt.
     */
    fun relayFailed(code: ErrorCode, answered: Boolean): List<PlayerAction> {
        val s = session
        // A start that never answered may still be running on the relay and holding the provider,
        // so it is stopped by wildcard. One the relay answered as failed left nothing of this app
        // there: a wildcard stop could then only end another device's session.
        val relayStop = if (answered) emptyList() else listOf(PlayerAction.RelayStop(""))
        val stop = listOf(PlayerAction.StopPlayer) + relayStop
        if (s != null && s.mode == "copy" && !compatTried && answered && code != ErrorCode.AUTH) {
            compatTried = true
            session = s.copy(sid = "", mode = "compat", loading = true)
            return stop + PlayerAction.Status(PlayerNote.COMPAT) + PlayerAction.RelayStart(s.offset, "compat")
        }
        session = s?.copy(sid = "", loading = true, ended = true)
        // The message first: a relay that can't be reached takes as long to refuse the stop.
        return listOf(PlayerAction.StopPlayer, PlayerAction.Fail(PlayerLogic.streamError(code))) + relayStop
    }

    /**
     * A seek to `target` seconds of the title. `playlistSec` is how much the player has of the
     * stream that plays. Inside the relay's playlist the seek is local; elsewhere the relay starts
     * again at the target (the growing end of the playlist is left alone: 45 s).
     */
    fun seek(target: Int, playlistSec: Int): List<PlayerAction> {
        val s = session ?: return listOf(PlayerAction.Seek(target))
        val relative = target - s.offset
        if (!s.loading && relative >= 0 && relative + 45 < playlistSec) return listOf(PlayerAction.Seek(relative))
        relayRetried = false
        return toRelay(target, s.mode)
    }

    /** Ends everything: the stream, and the relay session or its pending start. */
    fun stop(at: Int = 0): List<PlayerAction> {
        val actions = stopActions()
        // The offset becomes where the title was, so positions read after the end stay right.
        session = session?.let { it.copy(sid = "", offset = if (it.loading) it.offset else at, loading = true, ended = true) }
        return actions
    }

    // A stream that has played for 30 s earned a new retry, direct or relayed: each drop of a live
    // stream gets its reconnect, while a stream that dies at once doesn't loop.
    private fun settle() {
        val since = playingSince
        if (since != null && clock() - since >= 30_000) {
            retries.reset()
            relayRetried = false
        }
        playingSince = null
    }

    private fun stopActions(): List<PlayerAction> {
        val s = session
        if (s == null || s.ended) return listOf(PlayerAction.StopPlayer)
        return listOf(PlayerAction.StopPlayer, PlayerAction.RelayStop(s.sid))
    }

    /** The stream is released before the wait, so the provider's slot is free while it passes. */
    private fun retryDirect(at: Int, wait: Long = 0): List<PlayerAction> = listOfNotNull(
        PlayerAction.StopPlayer,
        PlayerAction.Status(PlayerNote.RETRYING),
        if (wait > 0) PlayerAction.Wait(wait) else null,
        PlayerAction.Direct(at),
    )

    /** Stop what runs, then ask the relay. */
    private fun toRelay(ss: Int, relayMode: String): List<PlayerAction> {
        val actions = ArrayList(stopActions())
        if (relayMode == "compat") {
            if (session?.mode == "copy") actions.add(PlayerAction.Status(PlayerNote.COMPAT))
            compatTried = true
        }
        session = Session("", ss.coerceAtLeast(0), session?.duration ?: 0, relayMode, loading = true)
        actions.add(PlayerAction.RelayStart(ss.coerceAtLeast(0), relayMode))
        return actions
    }

    /**
     * A relayed stream errored or stalled: compat once, then one restart in the same mode, earned
     * again after 30 s of playing.
     */
    private fun relayTrouble(s: Session, error: StreamError, at: Int): List<PlayerAction> {
        val from = if (s.loading) s.offset else at
        if (s.mode == "copy" && !compatTried && !PlayerLogic.isRefusal(error)) return toRelay(from, "compat")
        if (!relayRetried) {
            relayRetried = true
            val actions = stopActions() + PlayerAction.Status(PlayerNote.RETRYING) + PlayerAction.RelayStart(from, s.mode)
            session = s.copy(sid = "", offset = from, loading = true)
            return actions
        }
        return fail(error, from)
    }

    private fun fail(error: StreamError, at: Int = 0): List<PlayerAction> = stop(at) + PlayerAction.Fail(error)
}
