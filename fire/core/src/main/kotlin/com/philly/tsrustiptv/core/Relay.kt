// The optional home relay (docs/design.md, Playback; server in roku/relay/relay.py): a port of
// roku/app/components/lib/Relay.brs plus the client calls. A private install names a relay that
// remuxes one Xtream source's streams to HLS and searches that source's whole catalog
// (roku/relay/catalog.py). Never logs: its addresses hold the key and the provider address.
//
// Relay API: GET /start?key&u&ss&mode -> { playlist: "/s/<sid>/index.m3u8", offset, duration,
// mode, sid, audio }; GET /stop?key&sid and GET /ping?key&sid -> { ok: true }; GET /index?key&u
// (u: the source's player_api.php address with its login) -> { state: ready | building | failed };
// GET /search?key&u&q&limit -> the same plus results { live, movie, series: [list entry] } when
// ready, best first.
package com.philly.tsrustiptv.core

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonNull

/** The `relay` object of the import file. */
@Serializable
data class RelayRaw(
    val url: String = "",
    val key: String = "",
    val sourceId: String = "",
    val sourceName: String = "",
)

/** A working relay: `url` has no trailing slash, `sourceId` is a saved Xtream source. */
data class RelaySettings(val url: String, val key: String, val sourceId: String)

/** What the player gets from the relay; `offset` + the playlist's own time is the title position. */
data class RelayStream(
    val url: String,
    val format: String,
    val offset: Int,
    val duration: Int,
    /** copy, compat or live. */
    val mode: String,
    val sid: String,
)

object Relay {
    const val START_TIMEOUT_MS = 80000
    const val CALL_TIMEOUT_MS = 10000
    const val SEARCH_TIMEOUT_MS = 8000

    /**
     * Rows asked of /search per kind: deeper than a page, as the Categories setting and parental
     * Hide leave many out.
     */
    const val SEARCH_DEPTH = 150

    /**
     * The relay settings from the import file's `relay`, the source resolved among `sources`
     * (Xtream only, `sourceName` matched without case). Null when any part is missing or wrong.
     */
    fun config(raw: RelayRaw?, sources: List<Source>): RelaySettings? {
        if (raw == null) return null
        val url = raw.url.trim().trimEnd('/')
        val lower = url.lowercase()
        if (!(lower.startsWith("http://") || lower.startsWith("https://")) || url.length < 9) return null
        val key = raw.key.trim()
        if (key.isEmpty()) return null
        val id = raw.sourceId.trim()
        val name = raw.sourceName.trim().lowercase()
        val found = sources.firstOrNull { s ->
            s.type == "xtream" && ((id.isNotEmpty() && s.id == id) || (id.isEmpty() && name.isNotEmpty() && s.name.trim().lowercase() == name))
        } ?: return null
        return RelaySettings(url, key, found.id)
    }

    /** True when the relay is set up for this source. */
    fun isOn(relay: RelaySettings?, sourceId: String): Boolean =
        relay != null && sourceId.isNotEmpty() && relay.sourceId == sourceId && relay.url.isNotEmpty() && relay.key.isNotEmpty()

    /** "compat" (re-encode to 1080p) or "copy" (the default: remux only). */
    fun mode(mode: String?): String = if (mode == "compat") "compat" else "copy"

    /** GET <relay>/start: the relay opens `streamUrl` from `ss` seconds in. `mode` may be "live". */
    fun startUrl(relay: RelaySettings, streamUrl: String, ss: Int, mode: String): String {
        val m = if (mode == "live") mode else mode(mode)
        return relay.url + "/start?key=" + urlEncode(relay.key) + "&u=" + urlEncode(streamUrl) + "&ss=" + ss.coerceAtLeast(0) + "&mode=" + m
    }

    /** GET <relay>/stop or /ping (`path` "/stop" or "/ping") for session `sid` ("" allowed). */
    fun callUrl(relay: RelaySettings, path: String, sid: String): String =
        relay.url + path + "?key=" + urlEncode(relay.key) + "&sid=" + urlEncode(sid)

    /**
     * The player's stream from /start's answer. `ss` and `mode` are what was asked, used when the
     * answer leaves them out.
     */
    fun streamData(relay: RelaySettings, reply: JsonElement?, ss: Int, mode: String): Outcome<RelayStream> {
        val r = reply.obj()
        val playlist = r["playlist"].text()
        if (!playlist.startsWith("/") || playlist.startsWith("//")) return err(ErrorCode.FORMAT, "relay: no playlist")
        var sid = r["sid"].text()
        if (sid.isEmpty() && playlist.startsWith("/s/")) {
            val rest = playlist.substring(3)
            val cut = rest.indexOf('/')
            if (cut > 0) sid = rest.substring(0, cut)
        }
        val offset = r["offset"]?.takeIf { it !is JsonNull }?.int() ?: ss
        var answered = r["mode"].text()
        if (answered != "copy" && answered != "compat") answered = mode(mode)
        if (mode == "live") answered = "live"
        return Outcome.Ok(RelayStream(relay.url + playlist, "hls", offset, r["duration"].int(), answered, sid))
    }

    /** Asks the relay to open `streamUrl`; up to 80 s, the relay probes the file first. */
    fun start(http: Http, relay: RelaySettings, streamUrl: String, ss: Int, mode: String): Outcome<RelayStream> {
        val res = http.getJson(startUrl(relay, streamUrl, ss, mode), HttpOptions(timeoutMs = START_TIMEOUT_MS))
        if (!res.ok) return fail(res.error)
        return streamData(relay, res.data, ss.coerceAtLeast(0), mode)
    }

    /** /ping (keeps the session alive) or /stop. NOT_FOUND when the relay has no such session. */
    fun call(http: Http, relay: RelaySettings, path: String, sid: String): Outcome<Unit> {
        val res = http.getJson(callUrl(relay, path, sid), HttpOptions(timeoutMs = CALL_TIMEOUT_MS))
        if (!res.ok) return fail(res.error)
        if (!(res.data as? JsonObject)?.get("ok").bool()) return err(ErrorCode.NOT_FOUND, "relay: no such session")
        return Outcome.Ok(Unit)
    }

    /**
     * GET <relay>/index (`path` "/index") or /search for the account at `apiBase`: /index starts
     * the relay's catalog index, /search asks it for `query`, at most `limit` rows of each kind.
     */
    fun searchUrl(relay: RelaySettings, path: String, apiBase: String, query: String = "", limit: Int = 0): String {
        val url = relay.url + path + "?key=" + urlEncode(relay.key) + "&u=" + urlEncode(apiBase)
        return if (path == "/search") url + "&q=" + urlEncode(query) + "&limit=" + limit else url
    }

    private fun fail(e: Outcome.Err?): Outcome.Err = err(e?.code ?: ErrorCode.NETWORK, "relay: " + (e?.message ?: ""))
}
