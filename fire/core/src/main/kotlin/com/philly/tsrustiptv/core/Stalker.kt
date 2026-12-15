// Stalker / Ministra portals (providers area), a port of roku/app/components/lib/Stalker.brs:
// endpoint discovery, MAG headers, the handshake (prehash = SHA-1 of the MAC), get_profile, a
// session kept per source with one re-handshake on an auth failure, genres and channels, movie
// and series categories and items, create_link, the guide listings and the account.
//
// Items keep what playback needs: channels `cmd` (and `direct` when the portal says the command
// is a plain link), radio stations also `radio`, movies `cmd` / `hasFiles` (and `url` when the
// command is a plain link). Stations get ids "radio:{id}" and movies listed as series "vod:{id}",
// so they never clash with other ids.
//
// Side files in the source's cache folder: stk-session.json (endpoint, token, random, so a
// restart reuses the login), the detail shards stk-{kind}-{n}.txt, and stk-channels.tmp while a
// sync reads get_all_channels (that answer can be tens of MB, so it is read a row at a time).
//
// The MAC (in the cookie), the token and stream links are secrets: never logged, never put in an
// error message.
package com.philly.tsrustiptv.core

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.put
import java.io.File
import java.io.IOException
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap
import kotlin.math.abs
import kotlin.random.Random

/** What a detail page needs of a portal row, one line per title in the shards. */
@Serializable
internal data class StkDetail(
    val plot: String = "",
    val cast: String = "",
    val director: String = "",
    val genre: String = "",
    val duration: Int = 0,
    val rating: String = "",
    val year: String = "",
    val poster: String = "",
    /** A series row's own episode numbers, with the command that plays them. */
    val eps: List<Int>? = null,
    val cmd: String? = null,
)

@Serializable
private data class StkSavedSession(val endpoint: String = "", val token: String = "", val random: String = "", val identity: String = "")

object StalkerProvider : Provider {
    const val MAG_USER_AGENT =
        "Mozilla/5.0 (QtEmbedded; U; Linux; C) AppleWebKit/533.3 (KHTML, like Gecko) MAG200 stbapp ver: 2 rev: 250 Safari/533.3"

    /** The fixed MAG250 profile parameters of get_profile. */
    private val profileParams = listOf(
        "hd" to "1",
        "ver" to "ImageDescription: 0.2.18-r14-pub-250; ImageDate: Fri Jan 15 15:20:44 EET 2016; PORTAL version: 5.6.0; " +
            "API Version: JS API version: 328; STB API version: 134; Player Engine version: 0x566",
        "num_banks" to "2",
        "stb_type" to "MAG250",
        "client_type" to "STB",
        "image_version" to "218",
        "video_out" to "hdmi",
        "hw_version" to "1.7-BD-00",
    )

    /** Most rows read from one paged listing (each page is one request). */
    private const val MAX_WALK_ITEMS = 100000

    private val posterKeys = listOf("screenshot_uri", "cover_big", "cover", "pic", "logo")

    // ---- portal addresses ------------------------------------------------------------------------

    internal class UrlParts(val origin: String, val scheme: String, val host: String, val path: String)

    /** The parts of a URL (path without query, fragment and trailing slashes), or null. */
    internal fun urlParts(raw: String): UrlParts? {
        val origin = parseOrigin(raw) ?: return null
        val text = raw.trim()
        val sep = text.indexOf("://")
        if (sep < 0) return null
        var rest = text.substring(sep + 3)
        for (mark in listOf("?", "#")) {
            val at = rest.indexOf(mark)
            if (at >= 0) rest = rest.substring(0, at)
        }
        val slash = rest.indexOf('/')
        val path = if (slash >= 0) rest.substring(slash).trimEnd('/') else ""
        return UrlParts(origin.toString(), origin.scheme, origin.host, path)
    }

    private fun re(pattern: String) = Regex(pattern, RegexOption.IGNORE_CASE)

    private val portalPhp = re("/portal\\.php$")
    private val loadPhp = re("/server/load\\.php$")
    private val anyPhp = re("/[^/]*\\.php$")
    private val cFolder = re("/c$")
    private val stalkerFolder = re("/stalker_portal(/|$)")
    private val apiFile = re("/(?:portal\\.php|server/load\\.php|[^/]*\\.php)$")

    /**
     * The API endpoints to try for a typed portal, in order: a pasted .php endpoint first, then
     * portal.php, server/load.php, stalker_portal/server/load.php (never nested twice) and
     * c/portal.php.
     */
    internal fun endpointCandidates(raw: String): List<String> {
        val parts = urlParts(raw) ?: return emptyList()
        val path = parts.path
        val out = LinkedHashSet<String>()
        val base = if (path.endsWith(".php", ignoreCase = true)) {
            out.add(parts.origin + path)
            path.replaceFirst(portalPhp, "").replaceFirst(loadPhp, "").replaceFirst(anyPhp, "")
        } else {
            path.replaceFirst(cFolder, "")
        }
        out.add(parts.origin + base + "/portal.php")
        out.add(parts.origin + base + "/server/load.php")
        if (!stalkerFolder.containsMatchIn(base)) out.add(parts.origin + base + "/stalker_portal/server/load.php")
        out.add(parts.origin + base + "/c/portal.php")
        return out.toList()
    }

    /** The installation path of an endpoint: "/stalker_portal" for .../stalker_portal/server/load.php, "" for /portal.php. */
    internal fun installBase(endpoint: String): String {
        val path = urlParts(endpoint)?.path ?: return ""
        if (apiFile.containsMatchIn(path)) return path.replaceFirst(apiFile, "")
        val segs = path.split("/")
        for (i in 1 until segs.size) {
            if (segs[i] == "stalker_portal" || segs[i] == "c" || segs[i] == "portal") return segs.subList(1, i + 1).joinToString("") { "/$it" }
        }
        return ""
    }

    /** A portal-relative logo or poster made absolute; "" for none ("0", "null", other schemes). */
    internal fun absolutize(endpoint: String, raw: JsonElement?): String = absolutize(endpoint, Xt.s(raw))

    internal fun absolutize(endpoint: String, value: String): String {
        if (value.isEmpty() || value == "0" || value.equals("null", ignoreCase = true)) return ""
        if (Xt.isHttp(value)) return value
        val info = endpointInfo(endpoint)
        val parts = info.parts
        if (value.startsWith("//")) return (parts?.scheme ?: "http") + ":" + value
        if (parts == null) return ""
        if (value.startsWith("/")) return parts.origin + value
        if (value.contains("://")) return ""
        return parts.origin + info.base + "/" + value
    }

    private class EndpointInfo(val endpoint: String, val parts: UrlParts?, val base: String)

    @Volatile private var lastEndpoint: EndpointInfo? = null

    /** Remembered for the last endpoint asked: a sync makes every logo and poster absolute against the same one. */
    private fun endpointInfo(endpoint: String): EndpointInfo {
        lastEndpoint?.let { if (it.endpoint == endpoint) return it }
        return EndpointInfo(endpoint, urlParts(endpoint), installBase(endpoint)).also { lastEndpoint = it }
    }

    /** The lowercased host of an http(s) URL ("" when there is none), without parsing the whole URL. */
    internal fun hostOf(url: String): String {
        val sep = url.indexOf("://")
        if (sep < 0) return ""
        var rest = url.substring(sep + 3)
        for (mark in listOf("/", "?", "#")) {
            val at = rest.indexOf(mark)
            if (at >= 0) rest = rest.substring(0, at)
        }
        val user = rest.indexOf('@')
        if (user >= 0) rest = rest.substring(user + 1)
        if (rest.startsWith("[")) {
            val close = rest.indexOf(']')
            return (if (close >= 0) rest.substring(0, close + 1) else rest).lowercase()
        }
        val port = rest.indexOf(':')
        if (port >= 0) rest = rest.substring(0, port)
        return rest.lowercase()
    }

    /** An http(s) URL with a host. */
    internal fun isPlayableHttp(v: String): Boolean {
        if (!Xt.isHttp(v)) return false
        val rest = v.substring(v.indexOf("://") + 3)
        return rest.isNotEmpty() && !rest.startsWith("/")
    }

    // ---- requests --------------------------------------------------------------------------------

    /** encodeURIComponent: every byte but A-Z a-z 0-9 - _ . ! ~ * ' ( ) as %XX. */
    internal fun encodeComponent(value: String): String = encodeKeeping(value, "-_.!~*'()")

    /** A cmd value, nearly raw as a MAG sends it: %XX sequences pass, & # ; spaces and non-ASCII don't. */
    internal fun encodeCmd(value: String): String = encodeKeeping(value, "-_.~!*()/:?@\$,+=[]%")

    private fun encodeKeeping(value: String, marks: String): String {
        val sb = StringBuilder()
        for (byte in value.toByteArray(Charsets.UTF_8)) {
            val b = byte.toInt() and 0xFF
            val c = b.toChar()
            val keep = c in 'a'..'z' || c in 'A'..'Z' || c in '0'..'9' || (b < 128 && c in marks)
            if (keep) sb.append(c) else sb.append('%').append("%02X".format(b))
        }
        return sb.toString()
    }

    /** endpoint?k=v&...&JsHttpRequest=1-xml, parameters in order. */
    internal fun requestUrl(endpoint: String, params: List<Pair<String, String>>): String {
        var base = endpoint
        for (mark in listOf("?", "#")) {
            val at = base.indexOf(mark)
            if (at >= 0) base = base.substring(0, at)
        }
        val query = params.map { (k, v) -> k + "=" + if (k == "cmd") encodeCmd(v) else encodeComponent(v) }.toMutableList()
        if (params.none { it.first == "JsHttpRequest" }) query.add("JsHttpRequest=1-xml")
        return base + "?" + query.joinToString("&")
    }

    /** The SHA-1 of a text as uppercase hex. */
    internal fun sha1Upper(text: String): String =
        MessageDigest.getInstance("SHA-1").digest(text.toByteArray(Charsets.UTF_8)).joinToString("") { "%02X".format(it.toInt() and 0xFF) }

    /** The handshake prehash: SHA-1 of the uppercase MAC. */
    internal fun prehash(mac: String): String = sha1Upper(mac.trim().uppercase())

    internal fun randomHex40(): String = buildString { repeat(40) { append("abcdef0123456789"[Random.nextInt(16)]) } }

    /** The headers a MAG sends with every portal request. */
    internal fun headers(mac: String, token: String): Map<String, String> {
        val h = LinkedHashMap<String, String>()
        h["X-User-Agent"] = "Model: MAG250; Link: WiFi"
        h["Accept"] = "*/*"
        h["Cookie"] = "mac=$mac; stb_lang=en; timezone=Europe/Paris"
        if (token.isNotEmpty()) h["Authorization"] = "Bearer $token"
        return h
    }

    /**
     * What a portal answer is: `js` (the `js` member), `auth` (one of the middleware's refusals, in
     * any envelope, with its text in `message`), `empty`, `html` or `other`.
     */
    internal class Classified(val kind: String, val js: JsonElement? = null, val message: String = "")

    internal fun classify(body: String): Classified {
        val text = Xt.stripBom(body).trim()
        if (text.isEmpty()) return Classified("empty")
        if (isAuthBody(text)) return Classified("auth", message = text)
        if (text.startsWith("<")) return Classified("html")
        val v = Xt.parseJson(text)
        if (v is JsonPrimitive && v.isString) return if (isAuthBody(v.content)) Classified("auth", message = v.content) else Classified("other")
        if (v !is JsonObject || "js" !in v) return Classified("other")
        val js = v["js"]
        if (js is JsonPrimitive && js.isString && isAuthPhrase(js.content)) return Classified("auth", message = js.content)
        if (js is JsonObject) {
            for (key in listOf("error", "msg")) {
                val t = js[key]
                if (t is JsonPrimitive && t.isString && isAuthPhrase(t.content)) return Classified("auth", message = t.content)
            }
        }
        return Classified("js", js)
    }

    /**
     * [classify] for an answer saved to a file, read as a stream: the rows of `js` stay in the
     * file for [forEachRow], so a "js" answer has no `js` here. A short head is read for the
     * plain-text refusals and web pages; the JSON is then walked without building it.
     */
    internal fun classifyFile(file: File): Classified {
        val head = StringBuilder()
        file.reader(Charsets.UTF_8).use { r ->
            val buf = CharArray(HEAD)
            while (head.length < HEAD) {
                val n = r.read(buf, 0, HEAD - head.length)
                if (n < 0) break
                head.append(buf, 0, n)
            }
        }
        val text = Xt.stripBom(head.toString()).trim()
        if (head.length < HEAD) {
            if (text.isEmpty()) return Classified("empty")
            if (isAuthBody(text)) return Classified("auth", message = text)
        }
        if (text.startsWith("<")) return Classified("html")
        return try {
            file.scanJson { js ->
                when (js.peek()) {
                    '"'.code -> {
                        val v = js.element() as JsonPrimitive
                        js.end()
                        if (isAuthBody(v.content)) Classified("auth", message = v.content) else Classified("other")
                    }
                    '{'.code -> envelope(js)
                    else -> Classified("other")
                }
            }
        } catch (e: JsonScanner.NotJson) {
            Classified("other")
        }
    }

    private const val HEAD = 4096

    /** The top-level object of a streamed answer: whether it has `js`, and the refusal `js` may hold. */
    private fun envelope(js: JsonScanner): Classified {
        var hasJs = false
        var auth: String? = null
        js.members { key ->
            if (key != "js" || hasJs) {
                js.skip()
            } else {
                hasJs = true
                when (js.peek()) {
                    '"'.code -> (js.element() as JsonPrimitive).content.let { if (isAuthPhrase(it)) auth = it }
                    '{'.code -> js.members { k ->
                        if (auth == null && (k == "error" || k == "msg") && js.peek() == '"'.code) {
                            (js.element() as JsonPrimitive).content.let { if (isAuthPhrase(it)) auth = it }
                        } else {
                            js.skip()
                        }
                    }
                    else -> js.skip()
                }
            }
        }
        js.end()
        val refusal = auth
        return when {
            !hasJs -> Classified("other")
            refusal != null -> Classified("auth", message = refusal)
            else -> Classified("js")
        }
    }

    /**
     * Each row of a saved answer [classifyFile] took for "js", read one at a time: `js` itself when
     * it is a list, else js.data (a list or an object keyed by id), as [rows] reads a tree. FORMAT
     * when a row isn't JSON. Answers how many rows were read.
     */
    private inline fun forEachRow(file: File, label: String, each: (JsonElement) -> Unit): Outcome<Int> {
        var n = 0
        try {
            file.scanJson { js ->
                var found = false
                js.members { key ->
                    if (key != "js" || found) {
                        js.skip()
                    } else {
                        found = true
                        when (js.peek()) {
                            '['.code -> js.rows {
                                n++
                                each(it)
                            }
                            '{'.code -> js.members { k ->
                                if (k == "data") {
                                    js.rows {
                                        n++
                                        each(it)
                                    }
                                } else {
                                    js.skip()
                                }
                            }
                            else -> js.skip()
                        }
                    }
                }
            }
        } catch (e: JsonScanner.NotJson) {
            return err(ErrorCode.FORMAT, "$label: not a Stalker answer")
        } catch (e: IOException) {
            return err(ErrorCode.STORAGE, "$label: the answer could not be read back")
        }
        return Outcome.Ok(n)
    }

    private val authBodies = listOf(re("^authorization\\s+failed[.!]*(?:\\s+\\d+)?$"), re("^access\\s+denied[.!]*$"), re("^unauthorized\\s+request[.!]*$"))
    private val authPhrase = re("authorization|access\\s+denied|unauthorized|auth\\s+failed|invalid\\s+token")

    /** One of the three plain-text refusals, as the whole body (64 characters at most). */
    internal fun isAuthBody(text: String): Boolean {
        val body = text.trim()
        return body.isNotEmpty() && body.length <= 64 && authBodies.any { it.matches(body) }
    }

    /** The wider phrase check for js.error / js.msg. */
    internal fun isAuthPhrase(text: String): Boolean {
        val phrase = text.trim()
        return phrase.isNotEmpty() && phrase.length <= 200 && authPhrase.containsMatchIn(phrase)
    }

    /**
     * One exchange with the portal: `js` when it answered, `auth` (the refusal's text) when it
     * refused, else `error`; `noAnswer` when the host said nothing at all.
     */
    internal class Reply(val js: JsonElement? = null, val auth: String? = null, val error: Outcome.Err? = null, val noAnswer: Boolean = false) {
        val ok: Boolean get() = error == null
    }

    private fun fail(code: ErrorCode, message: String): Reply = Reply(error = err(code, message))

    private fun stops(code: ErrorCode): Boolean = code == ErrorCode.AUTH || code == ErrorCode.CANCELLED

    /**
     * 401 and 403 count as auth refusals; an empty answer is NETWORK, a page or garbage FORMAT.
     * With `saveTo`, the body goes to that file instead of memory (for answers with thousands of
     * rows) and a "js" reply carries no `js`: read the rows with [forEachRow].
     */
    private fun raw(
        env: ProviderEnv,
        sess: Session,
        endpoint: String,
        params: List<Pair<String, String>>,
        token: String,
        timeoutMs: Int,
        attempts: Int,
        saveTo: File? = null,
    ): Reply {
        val url = requestUrl(endpoint, params)
        val opts = HttpOptions(headers = headers(sess.mac, token), userAgent = sess.ua, timeoutMs = timeoutMs)
        fun fetch() = if (saveTo == null) env.http.get(url, opts) else env.http.download(url, saveTo, opts)
        var res = fetch()
        if (!res.ok && attempts > 1 && XtreamProvider.retryable(res)) {
            Thread.sleep(XtreamProvider.retryDelayMs)
            res = fetch()
        }
        if (res.status == 401 || res.status == 403) return Reply(auth = "HTTP ${res.status}")
        if (!res.ok) return Reply(error = res.error, noAnswer = res.status <= 0)
        val label = params.firstOrNull { it.first == "type" }?.second.orEmpty() + "/" + params.firstOrNull { it.first == "action" }?.second.orEmpty()
        val c = if (saveTo == null) classify(res.body) else classifyFile(saveTo)
        return when (c.kind) {
            "js" -> Reply(js = c.js)
            "auth" -> Reply(auth = c.message)
            "empty" -> fail(ErrorCode.NETWORK, "$label: the portal sent an empty answer")
            "html" -> fail(ErrorCode.FORMAT, "$label: the portal answered with a web page")
            else -> fail(ErrorCode.FORMAT, "$label: not a Stalker answer")
        }
    }

    // ---- session ---------------------------------------------------------------------------------

    internal class Session(val sourceId: String, val portal: String, val mac: String, var ua: String, val identity: String) {
        var endpoint = ""
        var token = ""
        var random = ""
        var profile: JsonObject? = null
    }

    private val sessions = ConcurrentHashMap<String, Session>()

    /** Drops the sessions kept in memory (a test's fresh start); the saved logins stay. */
    internal fun forgetSessions() = sessions.clear()

    /**
     * The session of a source, kept for the app's life and in stk-session.json (endpoint, token,
     * random), so a restart reuses the login. A changed portal or MAC starts over.
     */
    internal fun session(source: Source, cache: Cache): Session {
        val portal = source.portal.trim()
        val mac = source.mac.trim()
        val identity = sha1Upper("tsrust|$portal|$mac")
        val ua = source.userAgent.trim().ifEmpty { MAG_USER_AGENT }
        sessions[source.id]?.let {
            if (it.identity == identity) {
                it.ua = ua
                return it
            }
        }
        val sess = Session(source.id, portal, mac, ua, identity)
        val saved = try {
            Model.json.decodeFromString(StkSavedSession.serializer(), cache.readText(source.id, "stk-session.json"))
        } catch (e: Exception) {
            null
        }
        if (saved != null && saved.identity == identity && saved.endpoint.isNotEmpty()) {
            sess.endpoint = saved.endpoint
            sess.token = saved.token
            sess.random = saved.random
        }
        sessions[source.id] = sess
        return sess
    }

    private fun saveSession(cache: Cache, sess: Session) {
        val saved = StkSavedSession(sess.endpoint, sess.token, sess.random, sess.identity)
        cache.writeText(sess.sourceId, "stk-session.json", Model.json.encodeToString(StkSavedSession.serializer(), saved))
    }

    private val badMac = Regex("[\\s;,]")

    /** An endpoint (and token) for the session, discovering and logging in when there is none. */
    internal fun ensure(env: ProviderEnv, sess: Session): Reply {
        // A MAC the portal can take: present, no spaces, ";" or ",".
        if (sess.mac.isEmpty() || badMac.containsMatchIn(sess.mac)) return fail(ErrorCode.AUTH, "the MAC address is missing")
        if (sess.endpoint.isNotEmpty()) return Reply()
        return establish(env, sess)
    }

    /**
     * Tries each candidate endpoint: a token-free probe (itv/get_genres), then a login where the
     * portal wants one. An auth refusal stops at once; a host that doesn't answer at all stops too.
     */
    private fun establish(env: ProviderEnv, sess: Session): Reply {
        val candidates = endpointCandidates(sess.portal)
        if (candidates.isEmpty()) return fail(ErrorCode.FORMAT, "the portal address is not a web address")
        var firstError: Outcome.Err? = null
        for (candidate in candidates) {
            val r = probe(env, sess, candidate)
            if (r.ok) {
                sess.endpoint = candidate
                saveSession(env.cache, sess)
                return Reply()
            }
            val error = r.error!!
            if (stops(error.code)) return r
            val first = firstError
            if (first == null || (first.code == ErrorCode.NOT_FOUND && error.code != ErrorCode.NOT_FOUND) || r.noAnswer) firstError = error
            if (r.noAnswer) break
        }
        val first = firstError
        if (first == null || first.code == ErrorCode.NOT_FOUND || first.code == ErrorCode.FORMAT) {
            return fail(ErrorCode.NOT_FOUND, "no Stalker portal answered at this address")
        }
        return Reply(error = first)
    }

    private fun probe(env: ProviderEnv, sess: Session, endpoint: String): Reply {
        val r = raw(env, sess, endpoint, listOf("type" to "itv", "action" to "get_genres"), "", 15000, 1)
        if (!r.ok) return r
        if (r.auth != null) return login(env, sess, endpoint)
        val js = r.js
        val isData = js is JsonArray || (js is JsonObject && js["data"] is JsonArray && "error" !in js)
        if (!isData) return fail(ErrorCode.FORMAT, "not a Stalker portal endpoint")
        sess.token = ""
        return Reply()
    }

    /** Handshake, then get_profile, then the profile check. */
    private fun login(env: ProviderEnv, sess: Session, endpoint: String): Reply {
        val params = listOf("type" to "stb", "action" to "handshake", "token" to "", "prehash" to prehash(sess.mac))
        val hs = raw(env, sess, endpoint, params, "", 15000, 1)
        if (!hs.ok) return hs
        if (hs.auth != null) {
            if (hs.auth.startsWith("HTTP ")) return fail(ErrorCode.FORMAT, "not a Stalker portal endpoint (HTTP refusal)")
            return fail(ErrorCode.AUTH, "the portal refused the handshake for this MAC address")
        }
        val js = hs.js.obj()
        val token = Xt.s(js["token"])
        if (token.isEmpty()) return fail(ErrorCode.FORMAT, "the handshake returned no token")
        sess.token = token
        sess.random = Xt.s(js["random"]).ifEmpty { randomHex40() }
        val got = getProfile(env, sess, endpoint, flag(js["not_valid"]))
        if (!got.ok) return got
        val profile = got.js.obj()
        if (Xt.s(profile["status"]) == "2") {
            return fail(ErrorCode.AUTH, "this portal wants a user name and password, which sources here don't have")
        }
        checkProfile(profile, sess.mac)?.let { return Reply(error = it) }
        sess.profile = profile
        return Reply()
    }

    private fun getProfile(env: ProviderEnv, sess: Session, endpoint: String, notValid: Boolean): Reply {
        val metrics = buildJsonObject {
            put("mac", sess.mac)
            put("model", "MAG250")
            put("random", sess.random)
            put("type", "STB")
        }
        val params = listOf("type" to "stb", "action" to "get_profile") + profileParams + listOf(
            "not_valid_token" to if (notValid) "1" else "0",
            "auth_second_step" to "0",
            "metrics" to metrics.toString(),
            "prehash" to prehash(sess.mac),
        )
        val r = raw(env, sess, endpoint, params, sess.token, 15000, 1)
        if (!r.ok) return r
        if (r.auth != null) return fail(ErrorCode.AUTH, "the portal refused this device")
        return r
    }

    private val deviceConflict = re("device\\s*conflict|device[\\s_-]?id[^.!?]{0,40}?(mismatch|conflict|does\\s*not\\s*match|not\\s*match)")

    /**
     * An auth error for a refusing profile (status 1, or a message with a status other than 0), or
     * null. Portal sentences naming the MAC are left out of the message.
     */
    internal fun checkProfile(profile: JsonObject, mac: String): Outcome.Err? {
        val status = Xt.s(profile["status"])
        val message = combineMessages(profile["msg"], profile["block_msg"], "")
        if (status != "1" && (message.isEmpty() || status == "0")) return null
        val portalText = combineMessages(profile["msg"], profile["block_msg"], mac)
        if (deviceConflict.containsMatchIn(message)) return err(ErrorCode.AUTH, "the portal has this MAC bound to other device ids")
        if (status == "1") {
            val text = "this MAC address is not registered on the portal"
            return err(ErrorCode.AUTH, if (portalText.isEmpty()) text else "$text. Portal message: $portalText")
        }
        return err(ErrorCode.AUTH, portalText.ifEmpty { "the portal blocked this device" })
    }

    /**
     * msg and block_msg as one plain line (markup stripped, duplicates dropped, " - " between).
     * With a `mac`, texts that spell it out are left out.
     */
    internal fun combineMessages(msg: JsonElement?, blockMsg: JsonElement?, mac: String): String {
        val parts = LinkedHashSet<String>()
        for (v in listOf(msg, blockMsg)) {
            val p = v as? JsonPrimitive ?: continue
            if (!p.isString) continue
            val text = stripMarkup(p.content)
            if (text.isNotEmpty() && (mac.isEmpty() || !mentionsMac(text, mac))) parts.add(text)
        }
        return parts.joinToString(" - ")
    }

    private val markup = Regex("<[^>]*>")
    private val spaces = Regex("\\s+")
    private val notHex = Regex("[^0-9A-Fa-f]")

    internal fun stripMarkup(text: String): String = text.replace(markup, " ").replace(spaces, " ").trim()

    /** True when a text spells out the MAC, verbatim or with any separators. */
    internal fun mentionsMac(text: String, mac: String): Boolean {
        if (text.contains(mac, ignoreCase = true)) return true
        val digits = mac.replace(notHex, "")
        if (digits.length != 12) return false
        return re(digits.chunked(2).joinToString("[:.-]?")).containsMatchIn(text)
    }

    /** An authenticated call. An auth refusal re-handshakes once and asks again. `saveTo` as in [raw]. */
    private fun call(env: ProviderEnv, sess: Session, params: List<Pair<String, String>>, timeoutMs: Int, saveTo: File? = null): Reply {
        val e = ensure(env, sess)
        if (!e.ok) return e
        var r = raw(env, sess, sess.endpoint, params, sess.token, timeoutMs, 2, saveTo)
        if (!r.ok || r.auth == null) return r
        val again = reauth(env, sess)
        if (!again.ok) return again
        r = raw(env, sess, sess.endpoint, params, sess.token, timeoutMs, 2, saveTo)
        if (!r.ok || r.auth == null) return r
        return fail(ErrorCode.AUTH, "the portal refused the request after a fresh login")
    }

    /**
     * A fresh login at the known endpoint; when that endpoint no longer answers like a portal, the
     * discovery runs again.
     */
    private fun reauth(env: ProviderEnv, sess: Session): Reply {
        sess.profile = null
        if (sess.endpoint.isNotEmpty()) {
            val r = login(env, sess, sess.endpoint)
            if (r.ok) {
                saveSession(env.cache, sess)
                return r
            }
            if (stops(r.error!!.code)) return r
            sess.endpoint = ""
        }
        sess.token = ""
        return establish(env, sess)
    }

    // ---- lists and items -------------------------------------------------------------------------

    /** A portal flag: false for null, false, 0, "", "0" and "false"; true for anything else. */
    internal fun flag(v: JsonElement?): Boolean = when (v) {
        null, is JsonNull -> false
        is JsonPrimitive -> when {
            v.isString -> v.content.trim().lowercase() !in setOf("", "0", "false")
            v.booleanOrNull != null -> v.booleanOrNull!!
            else -> (v.doubleOrNull ?: 0.0) != 0.0
        }
        else -> true
    }

    private fun given(v: JsonElement?): Boolean = v != null && v !is JsonNull

    /** The rows of a js value: js itself when it is a list, else js.data (a list or an object keyed by id). */
    internal fun rows(js: JsonElement?): List<JsonElement> = when (js) {
        is JsonArray -> js
        is JsonObject -> Xt.list(js["data"])
        else -> emptyList()
    }

    /** Categories from get_genres / get_categories, "*" (All) and duplicates dropped. */
    internal fun categories(list: List<JsonElement>): List<XtreamProvider.Category> {
        val out = LinkedHashMap<String, XtreamProvider.Category>()
        for (v in list) {
            if (v !is JsonObject) continue
            val id = Xt.s(v["id"])
            if (id.isEmpty() || id == "*" || id in out) continue
            out[id] = XtreamProvider.Category(id, Xt.first(v["title"], v["name"]).ifEmpty { id })
        }
        return out.values.toList()
    }

    /** A Channel from a portal row, or null without an id. */
    internal fun channelItem(endpoint: String, v: JsonElement?, groupId: String): Channel? {
        if (v !is JsonObject) return null
        val id = Xt.s(v["id"])
        if (id.isEmpty()) return null
        val archive = flag(v["tv_archive"]) || flag(v["enable_tv_archive"])
        // tv_archive_duration is in hours on Ministra; a day when it is missing.
        val hours = if (archive) Xt.i(v["tv_archive_duration"]).let { if (it <= 0) 24 else it.coerceAtMost(366 * 24) } else 0
        val cmd = Xt.s(v["cmd"])
        return Channel(
            id = id,
            name = Xt.s(v["name"]).ifEmpty { "Channel $id" },
            num = Xt.i(v["number"]).coerceAtLeast(0),
            logo = absolutize(endpoint, v["logo"]),
            groupId = groupId,
            epgId = Xt.s(v["xmltv_id"]),
            archive = archive,
            archiveDays = (hours + 23) / 24,
            // The exact window; archiveDays is for display.
            archiveHours = if (archive) hours else null,
            cmd = cmd.ifEmpty { null },
            direct = if (staticUrl(v, cmd).isNotEmpty()) true else null,
        ).withQuality()
    }

    /**
     * A command playable without create_link: the portal sent link flags, neither
     * use_http_tmp_link nor use_load_balancing is on, and the command is an http link to another
     * machine.
     */
    internal fun staticUrl(v: JsonObject, cmd: String): String {
        val tmp = v["use_http_tmp_link"]
        val lb = v["use_load_balancing"]
        if (!given(tmp) && !given(lb)) return ""
        if (flag(tmp) || flag(lb)) return ""
        val url = normalizeCmd(cmd)
        if (!isPlayableHttp(url)) return ""
        val host = hostOf(url).removeSuffix(".")
        val local = host.isEmpty() || host == "localhost" || host == "0.0.0.0" || host == "[::1]" || host == "[::]" ||
            host.startsWith("127.") || host.endsWith(".localhost")
        return if (local) "" else url
    }

    /**
     * A command without its solution prefix ("ffmpeg http://...", "auto /media/1.mpg") when what
     * follows is a URL, a path or a query.
     */
    internal fun normalizeCmd(value: String): String {
        val trimmed = value.trim()
        val sp = trimmed.indexOf(' ')
        if (sp > 0) {
            val candidate = trimmed.substring(sp + 1).trim()
            if (Xt.isHttp(candidate) || candidate.startsWith("/") || candidate.startsWith("?")) return candidate
        }
        return trimmed
    }

    /**
     * The link create_link answered, made playable: absolute links pass, "/path" resolves against
     * the installation, "?query" goes onto the original command.
     */
    internal fun resolvePlayback(endpoint: String, originalCmd: String, reply: String): String {
        val url = normalizeCmd(reply)
        if (url.isEmpty() || Xt.isHttp(url)) return url
        val parts = urlParts(endpoint) ?: return url
        val base = installBase(endpoint)
        if (url.startsWith("?")) {
            val normalized = normalizeCmd(originalCmd)
            return if (Xt.isHttp(normalized)) normalized + url else parts.origin + base + normalized + url
        }
        return if (url.startsWith("/")) parts.origin + base + url else url
    }

    /** The id of a movie or series row: id, video_id or movie_id. */
    internal fun vodId(v: JsonObject): String = Xt.first(v["id"], v["video_id"], v["movie_id"])

    private fun title(v: JsonObject): String = Xt.first(v["name"], v["o_name"], v["title"]).ifEmpty { "Untitled" }

    private fun poster(endpoint: String, v: JsonObject, keys: List<String>): String {
        for (k in keys) absolutize(endpoint, v[k]).let { if (it.isNotEmpty()) return it }
        return ""
    }

    /** rating_imdb, rating_kinopoisk or rating as text ("8.3"), "" when none is in 0..10. */
    internal fun rating(v: JsonObject): String {
        for (k in listOf("rating_imdb", "rating_kinopoisk", "rating")) {
            val f = Xt.f(v[k])
            if (f > 0) return if (f > 10) "" else Xt.ratingText(f)
        }
        return ""
    }

    private val yearRun = Regex("(19[0-9]{2}|20[0-9]{2}|2100)")

    /** The first 4-digit run 1900..2100 in year, else in releasedate ("1995-12-15", "20190501"). */
    internal fun year(v: JsonObject): String {
        for (k in listOf("year", "releasedate")) yearRun.find(Xt.s(v[k]))?.let { return it.value }
        return ""
    }

    /** The episode numbers of a row's `series` list. */
    internal fun seriesNumbers(v: JsonObject): List<Int> =
        (v["series"] as? JsonArray)?.filter { Xt.s(it).isNotEmpty() }?.map { Xt.i(it) } ?: emptyList()

    internal fun movieItem(endpoint: String, v: JsonObject, id: String, groupId: String): Movie {
        val cmd = Xt.s(v["cmd"])
        return Movie(
            id = id,
            name = title(v),
            poster = poster(endpoint, v, posterKeys),
            groupId = groupId,
            year = year(v),
            rating = rating(v),
            added = Xt.whenSecs(v["added"]),
            // A plain link plays as it is, without create_link.
            url = staticUrl(v, cmd).ifEmpty { null },
            cmd = cmd.ifEmpty { null },
            hasFiles = if (given(v["has_files"])) true else null,
        )
    }

    internal fun seriesItem(endpoint: String, v: JsonObject, id: String, groupId: String): Series = Series(
        id = id,
        name = title(v),
        poster = poster(endpoint, v, posterKeys),
        groupId = groupId,
        year = year(v),
        rating = rating(v),
        added = Xt.whenSecs(v["added"]),
    )

    /** What a detail page needs of a row, as the shards store it. */
    internal fun detailOf(endpoint: String, v: JsonObject): StkDetail {
        val duration = Xt.i(v["time"]).toLong() * 60
        val eps = seriesNumbers(v)
        return StkDetail(
            plot = Xt.s(v["description"]),
            cast = Xt.nameList(Xt.s(v["actors"]), 40),
            director = Xt.s(v["director"]),
            genre = Xt.genres(Xt.first(v["genres_str"], v["genre"]).replace(";", ",")),
            duration = if (duration < 0 || duration > 2000000000) 0 else duration.toInt(),
            rating = rating(v),
            year = year(v),
            poster = poster(endpoint, v, posterKeys),
            eps = eps.ifEmpty { null },
            cmd = if (eps.isEmpty()) null else Xt.s(v["cmd"]),
        )
    }

    /** A Programme from a short EPG, epg_info or day table row, or null without a start. */
    internal fun programme(v: JsonElement?): Programme? {
        if (v !is JsonObject) return null
        val start = listOf("start_timestamp", "time", "start").firstNotNullOfOrNull { k -> Xt.whenSecs(v[k]).takeIf { it > 0 } } ?: return null
        var stop = listOf("stop_timestamp", "time_to", "stop", "end").firstNotNullOfOrNull { k -> Xt.whenSecs(v[k]).takeIf { it > 0 } } ?: 0
        if (stop <= 0) {
            val d = Xt.i(v["duration"])
            if (d > 0 && d < 2000000000 - start) stop = start + d
        }
        if (stop < start) stop = start
        return Programme(start, stop, Xt.first(v["name"], v["title"]).ifEmpty { "Untitled" }, stripMarkup(Xt.first(v["descr"], v["description"])))
    }

    // ---- detail shards ---------------------------------------------------------------------------
    // The info calls get only an id, and the details of 50,000 titles would not fit in one file
    // that reads quickly, so a sync appends "id \t json" lines to 16 shard files per kind
    // (stk-{kind}-{n}.part), swapped in as .txt once the catalog commits.

    internal fun shard(id: String): Int {
        var h = 0
        for (c in id) h = (h * 31 + c.code) % 1000003
        return h % 16
    }

    private fun shardFile(cache: Cache, sourceId: String, kind: String, n: Int, ext: String) = cache.file(sourceId, "stk-$kind-$n.$ext")

    private fun addDetail(lines: HashMap<Int, StringBuilder>, id: String, detail: StkDetail) {
        if (id.any { it == '\t' || it == '\n' || it == '\r' }) return
        lines.getOrPut(shard(id)) { StringBuilder() }.append(id).append('\t').append(Model.json.encodeToString(StkDetail.serializer(), detail)).append('\n')
    }

    /** Appends a category's detail lines to the .part files. */
    private fun appendShards(cache: Cache, sourceId: String, kind: String, lines: Map<Int, StringBuilder>) {
        for ((n, text) in lines) {
            try {
                val f = shardFile(cache, sourceId, kind, n, "part")
                f.parentFile?.mkdirs()
                f.appendText(text.toString())
            } catch (e: Exception) {
                // The title then has no details; its catalog row is unaffected.
            }
        }
    }

    /** Drops the .part files of a kind (a failed or interrupted sync). */
    private fun dropParts(cache: Cache, sourceId: String, kind: String) {
        for (n in 0..15) shardFile(cache, sourceId, kind, n, "part").delete()
    }

    /** Swaps a kind's .part files in for its .txt files. */
    private fun swapShards(cache: Cache, sourceId: String, kind: String) {
        for (n in 0..15) {
            val txt = shardFile(cache, sourceId, kind, n, "txt")
            val part = shardFile(cache, sourceId, kind, n, "part")
            txt.delete()
            if (part.isFile && !part.renameTo(txt)) {
                try {
                    part.copyTo(txt, overwrite = true)
                } catch (e: Exception) {
                    // Those titles then have no details.
                }
                part.delete()
            }
        }
    }

    /** The stored details of a title, or null. */
    internal fun detail(cache: Cache, sourceId: String, kind: String, id: String): StkDetail? = try {
        val f = shardFile(cache, sourceId, kind, shard(id), "txt")
        val prefix = id + "\t"
        val line = if (f.isFile) f.useLines { lines -> lines.firstOrNull { it.startsWith(prefix) } } else null
        line?.let { Model.json.decodeFromString(StkDetail.serializer(), it.substring(prefix.length)) }
    } catch (e: Exception) {
        null
    }

    // ---- sync ------------------------------------------------------------------------------------

    /**
     * Two commits. First the channels (get_all_channels, or paging get_ordered_list when the portal
     * refuses it) and the radio stations (a "Radio" group) with the last sync's movies and series,
     * so Live TV opens at once. Then movies and series, paged one category at a time, committed
     * with the channels. A section that fails keeps its previous rows; an auth error stops the sync.
     */
    override fun sync(source: Source, env: ProviderEnv, progress: SyncReporter): Outcome<Counts> {
        val cache = env.cache
        val sess = session(source, cache)
        progress.report("connect", 0, 0)
        ensure(env, sess).let { if (!it.ok) return it.error!! }
        val endpoint = sess.endpoint

        val genresRes = call(env, sess, listOf("type" to "itv", "action" to "get_genres"), 30000)
        if (!genresRes.ok) return genresRes.error!!
        val genres = categories(rows(genresRes.js))
        progress.report(Kind.LIVE, 0, 0)
        // The whole channel list in one answer can be tens of MB: it goes to a file and each row
        // becomes a Channel as it is read.
        var live = LiveRows(endpoint, genres, progress)
        val listFile = cache.file(source.id, "stk-channels.tmp")
        try {
            val action = "itv/get_all_channels"
            val allRes = call(env, sess, listOf("type" to "itv", "action" to "get_all_channels"), 120000, listFile)
            allRes.error?.let { if (it.code != ErrorCode.FORMAT && it.code != ErrorCode.NOT_FOUND) return it }
            // Rows that aren't JSON count as no answer, as an unreadable reply does.
            if (allRes.ok && !forEachRow(listFile, action, live::add).isOk) live = LiveRows(endpoint, genres, progress)
        } finally {
            listFile.delete()
        }
        if (live.rows == 0) {
            // Some portals turn get_all_channels off: page through the list instead.
            val params = listOf("type" to "itv", "action" to "get_ordered_list", "genre" to "*", "sortby" to "number")
            walk(env, sess, params, MAX_WALK_ITEMS, progress, Kind.LIVE, 0, 0) { page -> page.forEach(live::add) }.orElse { return it }
        }
        // Radio stations go in a "Radio" group; a portal without radio just has none.
        val radioParams = listOf("type" to "radio", "action" to "get_ordered_list", "sortby" to "number")
        when (val radio = walk(env, sess, radioParams, MAX_WALK_ITEMS, progress, Kind.LIVE, 0, 0) { page -> page.forEach(live::addStation) }) {
            is Outcome.Ok -> {}
            is Outcome.Err -> if (stops(radio.code)) return radio else live.dropStations()
        }

        // Phase 1: the channels, with the last sync's movies and series. Not the sync's last
        // commit: a kind with nothing kept stays missing until phase 2 writes it.
        var w = cache.beginSync(source.id)
        if (!w.ok) return err(ErrorCode.STORAGE, "the cache folder could not be made")
        var counts = Counts(live = live.write(w))
        counts = counts.copy(movie = XtreamProvider.keepKind(w, Kind.MOVIE), series = XtreamProvider.keepKind(w, Kind.SERIES))
        if (!w.commit(counts, complete = false)) return err(ErrorCode.STORAGE, "the catalog could not be saved")

        // Phase 2: movies and series, a category at a time, committed with the channels.
        w = cache.beginSync(source.id)
        if (!w.ok) return err(ErrorCode.STORAGE, "the cache folder could not be made")
        fun dropAllParts() {
            dropParts(cache, source.id, Kind.MOVIE)
            dropParts(cache, source.id, Kind.SERIES)
        }
        counts = counts.copy(live = XtreamProvider.keepKind(w, Kind.LIVE))
        dropAllParts()
        val vod = syncSection(env, sess, w, "vod", emptyList(), progress)
        var extraSeries = emptyList<Pair<Group, List<Series>>>()
        when (vod) {
            is Outcome.Ok -> {
                counts = counts.copy(movie = vod.data.count)
                extraSeries = vod.data.vodSeries
            }
            is Outcome.Err -> {
                dropAllParts()
                if (stops(vod.code)) {
                    w.abort()
                    return vod
                }
                // The categories read before the failure are taken back, index lines included.
                w.dropKind(Kind.MOVIE)
                counts = counts.copy(movie = XtreamProvider.keepKind(w, Kind.MOVIE))
            }
        }
        val series = syncSection(env, sess, w, "series", extraSeries, progress)
        when (series) {
            is Outcome.Ok -> counts = counts.copy(series = series.data.count)
            is Outcome.Err -> {
                if (stops(series.code)) {
                    w.abort()
                    dropAllParts()
                    return series
                }
                dropParts(cache, source.id, Kind.SERIES)
                w.dropKind(Kind.SERIES)
                counts = counts.copy(series = XtreamProvider.keepKind(w, Kind.SERIES))
            }
        }
        if (!w.commit(counts)) {
            dropAllParts()
            return err(ErrorCode.STORAGE, "the catalog could not be saved")
        }
        if (vod.isOk) swapShards(cache, source.id, Kind.MOVIE)
        if (series.isOk) swapShards(cache, source.id, Kind.SERIES)
        return Outcome.Ok(counts)
    }

    /**
     * The channels sorted into genre groups as their rows arrive, so no raw row outlives its
     * conversion (genres in portal order, channels of unknown genres under "Uncategorized", then
     * the radio stations under "Radio"). Station ids are "radio:{id}" (a station and a channel may
     * share a portal id) and carry `radio`, which create_link needs.
     */
    private class LiveRows(private val endpoint: String, genres: List<XtreamProvider.Category>, private val progress: SyncReporter) {
        private val buckets = LinkedHashMap<String, Pair<String, ArrayList<Channel>>>()
        private val seen = HashSet<String>()
        private val stations = ArrayList<Channel>()

        /** Channel rows read so far, usable or not. */
        var rows = 0
            private set

        init {
            for (g in genres) buckets[g.id] = g.name to ArrayList()
        }

        fun add(v: JsonElement) {
            if (v is JsonObject) {
                val genre = Xt.s(v["tv_genre_id"]).takeIf { it in buckets } ?: "uncategorized"
                val bucket = buckets.getOrPut(genre) { "Uncategorized" to ArrayList() }
                val ch = channelItem(endpoint, v, genre)
                if (ch != null && seen.add(ch.id)) bucket.second.add(ch)
            }
            rows++
            // The total is not known while the list streams in.
            if (rows % 500 == 0) progress.report(Kind.LIVE, rows, 0)
        }

        fun addStation(v: JsonElement) {
            val st = channelItem(endpoint, v, "radio") ?: return
            stations.add(st.copy(id = "radio:" + st.id, archive = false, archiveDays = 0, archiveHours = null, radio = true))
        }

        /** A radio list that failed part way leaves no stations, as one that failed at once. */
        fun dropStations() = stations.clear()

        /** Writes the groups and their items. Answers the channels and stations written. */
        fun write(w: Cache.SyncWriter): Int {
            val radio = buckets.getOrPut("radio") { "Radio" to ArrayList() }.second
            // A genre named "radio" shares the stations' group.
            for (st in stations) if (seen.add(st.id)) radio.add(st)
            val groups = ArrayList<Group>()
            var total = 0
            for ((id, bucket) in buckets) {
                val (name, items) = bucket
                if (items.isEmpty()) continue
                groups.add(Group(id, name, items.size, Kind.LIVE))
                w.putItems(Kind.LIVE, groups.size - 1, items)
                total += items.size
            }
            w.putGroups(Kind.LIVE, groups)
            progress.report(Kind.LIVE, rows, rows)
            return total
        }
    }

    private class Section(val count: Int, val vodSeries: List<Pair<Group, List<Series>>>)

    /**
     * Movies ("vod") or series, one category at a time: every page of a category is read, its items
     * written and its details appended before the next category. For "vod", rows flagged is_series
     * come back in `vodSeries` for the series section, with ids "vod:{id}".
     */
    private fun syncSection(
        env: ProviderEnv,
        sess: Session,
        w: Cache.SyncWriter,
        section: String,
        extraSeries: List<Pair<Group, List<Series>>>,
        progress: SyncReporter,
    ): Outcome<Section> {
        val isVod = section == "vod"
        val kind = if (isVod) Kind.MOVIE else Kind.SERIES
        progress.report(kind, 0, 0)
        val catsRes = call(env, sess, listOf("type" to section, "action" to "get_categories"), 30000)
        if (!catsRes.ok) return catsRes.error!!
        val cats = categories(rows(catsRes.js))
        val groups = ArrayList<Group>()
        val vodSeries = ArrayList<Pair<Group, List<Series>>>()
        val seen = HashSet<String>()
        var total = 0
        var failedInRow = 0
        for ((i, cat) in cats.withIndex()) {
            val params = ArrayList<Pair<String, String>>()
            params.add("type" to section)
            params.add("action" to "get_ordered_list")
            params.add("category" to cat.id)
            if (isVod) params.add("genre" to "0")
            params.add("sortby" to "added")
            // Each page is converted as it arrives; the category is written once all its pages
            // are in. Ids count as seen only then, as a category that fails adds nothing.
            val items = ArrayList<CatalogItem>()
            val asSeries = ArrayList<Series>()
            val movieLines = HashMap<Int, StringBuilder>()
            val seriesLines = HashMap<Int, StringBuilder>()
            val catSeen = HashSet<String>()
            val walked = walk(env, sess, params, MAX_WALK_ITEMS, progress, kind, i, cats.size) { page ->
                for (v in page) {
                    if (v !is JsonObject) continue
                    val id = vodId(v)
                    if (id.isEmpty()) continue
                    if (isVod && flag(v["is_series"])) {
                        val sid = "vod:$id"
                        if ("s$sid" !in seen && catSeen.add("s$sid")) {
                            asSeries.add(seriesItem(sess.endpoint, v, sid, "vod-" + cat.id))
                            addDetail(seriesLines, sid, detailOf(sess.endpoint, v))
                        }
                    } else if ("i$id" !in seen && catSeen.add("i$id")) {
                        items.add(if (isVod) movieItem(sess.endpoint, v, id, cat.id) else seriesItem(sess.endpoint, v, id, cat.id))
                        addDetail(if (isVod) movieLines else seriesLines, id, detailOf(sess.endpoint, v))
                    }
                }
            }
            when (walked) {
                is Outcome.Err -> {
                    if (stops(walked.code)) return walked
                    failedInRow++
                    if (failedInRow >= 3) return walked
                }
                is Outcome.Ok -> {
                    failedInRow = 0
                    seen.addAll(catSeen)
                    if (items.isNotEmpty()) {
                        groups.add(Group(cat.id, cat.name, items.size, kind))
                        w.putItems(kind, groups.size - 1, items)
                        total += items.size
                    }
                    if (asSeries.isNotEmpty()) vodSeries.add(Group("vod-" + cat.id, cat.name, asSeries.size, Kind.SERIES) to asSeries)
                    appendShards(env.cache, w.sourceId, Kind.MOVIE, movieLines)
                    appendShards(env.cache, w.sourceId, Kind.SERIES, seriesLines)
                }
            }
            progress.report(kind, i + 1, cats.size)
        }
        for ((group, items) in extraSeries) {
            groups.add(group)
            w.putItems(kind, groups.size - 1, items)
            total += items.size
        }
        w.putGroups(kind, groups)
        return Outcome.Ok(Section(total, vodSeries))
    }

    /**
     * Every page of a get_ordered_list style call (at most `maxItems` rows), each handed to
     * `onPage` as it arrives so the rows of a long list are never all held: page 1 gives the total
     * and the page size, an empty page ends the list. Reports progress before each further page.
     * Answers the rows read; on an error, pages already handed over are the caller's to drop.
     */
    private fun walk(
        env: ProviderEnv,
        sess: Session,
        params: List<Pair<String, String>>,
        maxItems: Int,
        progress: SyncReporter?,
        stage: String,
        done: Int,
        total: Int,
        onPage: (List<JsonElement>) -> Unit,
    ): Outcome<Int> {
        val first = call(env, sess, params + ("p" to "1"), 60000)
        if (!first.ok) return first.error!!
        val firstRows = rows(first.js)
        val perPage = firstRows.size
        val count = Xt.i(first.js.obj()["total_items"]).coerceAtMost(maxItems)
        onPage(firstRows)
        var read = perPage
        if (perPage == 0 || count <= perPage) return Outcome.Ok(read)
        val pages = (count + perPage - 1) / perPage
        for (p in 2..pages) {
            progress?.report(stage, done, total)
            val r = call(env, sess, params + ("p" to p.toString()), 60000)
            if (!r.ok) return r.error!!
            val more = rows(r.js)
            if (more.isEmpty()) break
            onPage(more)
            read += more.size
        }
        return Outcome.Ok(read)
    }

    /** [walk] for short lists (a series' seasons and episodes), as one list. */
    private fun walkAll(env: ProviderEnv, sess: Session, params: List<Pair<String, String>>, maxItems: Int): Outcome<List<JsonElement>> {
        val out = ArrayList<JsonElement>()
        return walk(env, sess, params, maxItems, null, "", 0, 0) { out.addAll(it) }.map { out }
    }

    // ---- details ---------------------------------------------------------------------------------

    /** Details come from what the sync stored. */
    override fun movieInfo(source: Source, id: String, env: ProviderEnv): Outcome<MovieInfo> {
        val d = detail(env.cache, source.id, Kind.MOVIE, id) ?: return err(ErrorCode.NOT_FOUND, "no details stored for this movie")
        return Outcome.Ok(
            MovieInfo(plot = d.plot, cast = d.cast, director = d.director, genre = d.genre, duration = d.duration, rating = d.rating, year = d.year, poster = d.poster),
        )
    }

    /**
     * Details from the shards, seasons from the portal. A row with its own episode numbers is one
     * season; "vod:" ids are series listed with the movies (seasons and episodes from
     * vod/get_ordered_list); other ids ask series/get_ordered_list for their seasons. Episodes carry
     * `cmd`, `series` (the episode number create_link wants, "0" for episodes listed with the
     * movies), and for those `mediaId` / `hasFiles`, which streamUrl needs back.
     */
    override fun seriesInfo(source: Source, id: String, env: ProviderEnv): Outcome<SeriesInfo> {
        val sess = session(source, env.cache)
        ensure(env, sess).let { if (!it.ok) return it.error!! }
        val d = detail(env.cache, source.id, Kind.SERIES, id)
        val isVod = id.startsWith("vod:")
        val portalId = if (isVod) id.substring(4) else id
        val eps = d?.eps
        val plans: List<Season> = when {
            !eps.isNullOrEmpty() -> listOfNotNull(season(portalId, d.cmd.orEmpty(), "", 0, eps, 0))
            isVod -> vodSeriesPlan(env, sess, portalId).orElse { return it }
            else -> {
                val params = listOf("type" to "series", "action" to "get_ordered_list", "movie_id" to portalId, "p" to "1")
                val r = call(env, sess, params, 30000)
                if (!r.ok) return r.error!!
                val found = rows(r.js).mapIndexedNotNull { i, v -> regularSeason(v, i, portalId) }
                if (found.isEmpty() && d == null) vodSeriesPlan(env, sess, portalId).getOrNull() ?: found else found
            }
        }
        return Outcome.Ok(
            SeriesInfo(
                plot = d?.plot.orEmpty(), cast = d?.cast.orEmpty(), genre = d?.genre.orEmpty(), year = d?.year.orEmpty(),
                rating = d?.rating.orEmpty(), seasons = plans.sortedBy { it.num },
            ),
        )
    }

    /** A season whose row lists its episode numbers (`series`), played as create_link(cmd, series=n). */
    private fun regularSeason(v: JsonElement?, index: Int, fallbackId: String): Season? {
        if (v !is JsonObject) return null
        return season(Xt.s(v["id"]).ifEmpty { fallbackId }, Xt.s(v["cmd"]), Xt.s(v["name"]), Xt.i(v["season_number"]), seriesNumbers(v), index)
    }

    private fun season(seasonId: String, cmd: String, name: String, seasonNumber: Int, numbers: List<Int>, index: Int): Season? {
        if (cmd.isEmpty()) return null
        val num = seasonNum(seasonNumber, name, index)
        val episodes = numbers.map { n -> Episode(id = "s|$seasonId|$n", num = n, title = "Episode $n", cmd = cmd, series = n.toString()) }
        return Season(num, name.ifEmpty { "Season $num" }, episodes)
    }

    private fun seasonNum(given: Int, name: String, index: Int): Int =
        if (given > 0) given else seasonFromName(name).takeIf { it > 0 } ?: (index + 1)

    private val digitRun = Regex("[0-9]+")

    /** The number in "Season 3", "Сезон 2", "S04"; 0 when there is none (or it is past 999). */
    internal fun seasonFromName(name: String): Int {
        val lower = name.lowercase()
        var tail = lower
        for (word in listOf("season", "сезон")) {
            val at = lower.indexOf(word)
            if (at >= 0) {
                tail = lower.substring(at + word.length)
                break
            }
        }
        val digits = digitRun.find(tail)?.value ?: return 0
        return if (digits.length > 3) 0 else digits.toInt()
    }

    /** Seasons of a series listed with the movies: its season rows (is_season when flagged), then each season's episodes. */
    private fun vodSeriesPlan(env: ProviderEnv, sess: Session, portalId: String): Outcome<List<Season>> {
        val list = listOf("type" to "vod", "action" to "get_ordered_list")
        val seasons = flagged(walkAll(env, sess, list + ("movie_id" to portalId), 30 * 14).orElse { return it }, "is_season")
        val plans = ArrayList<Season>()
        for ((i, season) in seasons.withIndex()) {
            if (season !is JsonObject) continue
            val seasonId = Xt.s(season["id"])
            val videoId = Xt.s(season["video_id"]).ifEmpty { portalId }
            val params = list + ("movie_id" to videoId) + ("season_id" to seasonId)
            val rows = flagged(walkAll(env, sess, params, 30 * 14).orElse { return it }, "is_episode")
            val episodes = ArrayList<Episode>()
            for ((j, e) in rows.withIndex()) {
                if (e !is JsonObject) continue
                val eid = Xt.s(e["id"])
                val cmd = Xt.s(e["cmd"])
                if (eid.isEmpty() || cmd.isEmpty()) continue
                val num = Xt.i(e["series_number"]).takeIf { it > 0 } ?: (j + 1)
                var duration = Xt.i(e["time"]).toLong() * 60
                if (duration <= 0) duration = Xt.i(e["duration"]).toLong()
                if (duration < 0 || duration > 2000000000) duration = 0
                episodes.add(
                    Episode(
                        id = "v|$seasonId|$eid",
                        num = num,
                        title = Xt.s(e["name"]).ifEmpty { "Episode $num" },
                        plot = Xt.s(e["description"]),
                        still = poster(sess.endpoint, e, listOf("cover", "screenshot_uri")),
                        duration = duration.toInt(),
                        cmd = cmd,
                        series = "0",
                        mediaId = eid,
                        hasFiles = if (given(e["has_files"])) true else null,
                    ),
                )
            }
            val name = Xt.s(season["name"])
            val num = seasonNum(Xt.i(season["season_number"]), name, i)
            plans.add(Season(num, name.ifEmpty { "Season $num" }, episodes.sortedBy { it.num }))
        }
        return Outcome.Ok(plans)
    }

    /** The rows with `flag` set, or all rows when none has it. */
    private fun flagged(rows: List<JsonElement>, key: String): List<JsonElement> =
        rows.filter { it is JsonObject && flag(it[key]) }.ifEmpty { rows }

    // ---- playback --------------------------------------------------------------------------------

    /**
     * The address through create_link (a request, so it waits its turn behind a sync). Catch-up
     * finds the archived programme in the day tables and asks tv_archive/create_link.
     */
    override fun streamUrl(source: Source, request: StreamRequest, env: ProviderEnv): Outcome<StreamAddress> {
        val sess = session(source, env.cache)
        ensure(env, sess).let { if (!it.ok) return it.error!! }
        val item = request.item
        val url = when {
            request.kind == Kind.LIVE && item is Channel -> {
                val cmd = item.cmd.orEmpty()
                when {
                    (request.start ?: 0) > 0 -> catchupUrl(env, sess, item, request.start!!, nowSec())
                    cmd.isEmpty() -> err(ErrorCode.NOT_FOUND, "the portal sent no stream command for this channel")
                    item.direct == true -> Outcome.Ok(normalizeCmd(cmd))
                    else -> createLink(env, sess, if (item.radio == true) "radio" else "itv", cmd, "")
                }
            }
            request.kind == Kind.MOVIE && item is Movie -> {
                val direct = item.url.orEmpty()
                if (direct.isNotEmpty()) {
                    Outcome.Ok(direct)
                } else {
                    val cmd = movieCmd(env, sess, item.cmd.orEmpty().ifEmpty { "/media/${item.id}.mpg" }, item.hasFiles == true, item.id).orElse { return it }
                    createLink(env, sess, "vod", cmd, "")
                }
            }
            request.kind == Kind.EPISODE && item is Episode -> {
                var cmd = item.cmd.orEmpty()
                if (cmd.isEmpty()) return err(ErrorCode.NOT_FOUND, "the portal sent no stream command for this episode")
                val series = item.series?.trim()?.toIntOrNull() ?: 0
                val mediaId = item.mediaId.orEmpty()
                if (series <= 0 && mediaId.isNotEmpty()) cmd = movieCmd(env, sess, cmd, item.hasFiles == true, mediaId).orElse { return it }
                createLink(env, sess, "vod", cmd, if (series > 0) series.toString() else "")
            }
            else -> return err(ErrorCode.UNSUPPORTED, "unknown stream kind")
        }.orElse { return it }
        return Outcome.Ok(StreamAddress(url, format(url), playbackHeaders(sess, url)))
    }

    /** The format of a portal link: hls for .m3u8 / .m3u or an extension=m3u8 query. */
    internal fun format(url: String): String = if (url.contains("extension=m3u8", ignoreCase = true)) "hls" else streamFormat(url)

    /**
     * A movie's /media/{id}.mpg command turned into its first file (/media/file_{n}.mpg) when the
     * portal says it has files.
     */
    private fun movieCmd(env: ProviderEnv, sess: Session, cmd: String, hasFiles: Boolean, movieId: String): Outcome<String> {
        if (hasFiles && !cmd.contains("://") && cmd.contains("/media/") && !cmd.contains("/media/file_")) {
            val r = call(env, sess, listOf("type" to "vod", "action" to "get_ordered_list", "movie_id" to movieId, "p" to "1"), 30000)
            if (!r.ok) return r.error!!
            val fileId = Xt.s((rows(r.js).firstOrNull() as? JsonObject)?.get("id"))
            if (fileId.isNotEmpty()) return Outcome.Ok("/media/file_$fileId.mpg")
        }
        return Outcome.Ok(cmd)
    }

    /** create_link. js.error becomes NOT_FOUND (nothing_to_play), LIMIT (the portal's stream limit) or NETWORK. */
    private fun createLink(env: ProviderEnv, sess: Session, linkType: String, cmd: String, series: String): Outcome<String> {
        val params = listOf("type" to linkType, "action" to "create_link", "cmd" to cmd, "series" to series, "disable_ad" to "0", "download" to "0")
        val r = call(env, sess, params, 30000)
        if (!r.ok) return r.error!!
        val js = r.js
        val reply = if (js is JsonObject) {
            when (Xt.s(js["error"])) {
                "" -> Xt.s(js["cmd"])
                "nothing_to_play" -> return err(ErrorCode.NOT_FOUND, "the portal has nothing to play for this item")
                "limit" -> return err(ErrorCode.LIMIT, "the portal's stream limit is reached")
                else -> return err(ErrorCode.NETWORK, "the portal could not make a stream link")
            }
        } else {
            Xt.s(js)
        }
        val url = resolvePlayback(sess.endpoint, cmd, reply)
        if (url.isEmpty() || !isPlayableHttp(url)) return err(ErrorCode.NETWORK, "the portal returned no playable link")
        return Outcome.Ok(url)
    }

    /**
     * Stream headers: a link on the portal's own host gets the MAG User-Agent and the portal as
     * Referer and Origin; another host gets only a User-Agent the source names.
     */
    private fun playbackHeaders(sess: Session, url: String): StreamHeaders? {
        val portal = urlParts(sess.portal)
        val stream = urlParts(url)
        val same = portal != null && stream != null && portal.host == stream.host && !(portal.scheme == "https" && stream.scheme == "http")
        return when {
            same -> StreamHeaders(userAgent = sess.ua, referrer = portal.origin + "/", origin = portal.origin)
            sess.ua != MAG_USER_AGENT -> StreamHeaders(userAgent = sess.ua)
            else -> null
        }
    }

    /**
     * Catch-up: the archived programme running at `start` (the day table of its UTC date, then the
     * next and the previous day: portals build them in their own timezone), then
     * tv_archive/create_link.
     */
    private fun catchupUrl(env: ProviderEnv, sess: Session, channel: Channel, start: Long, nowSec: Long): Outcome<String> {
        val window = channel.archiveSecs.coerceAtMost(366 * 86400L)
        if (!channel.archive || window <= 0) return err(ErrorCode.UNSUPPORTED, "this channel has no archive on the portal")
        if (start >= nowSec) return err(ErrorCode.NOT_FOUND, "that programme has not started yet")
        if (start < nowSec - window) return err(ErrorCode.NOT_FOUND, "that programme is older than the archive window")
        for (daySec in listOf(start, start + 86400, start - 86400)) {
            for (v in dayTable(env, sess, channel.id, daySec).orElse { return it }) {
                if (v !is JsonObject || !airsAt(v, start)) continue
                val programId = Xt.s(v["id"])
                if (programId.isNotEmpty()) return createLink(env, sess, "tv_archive", "auto /media/$programId.mpg", "")
            }
        }
        return err(ErrorCode.NOT_FOUND, "the portal archive has no programme at that time")
    }

    /** True when a day-table row starts within a minute of `ts` or runs at it. */
    private fun airsAt(v: JsonObject, ts: Long): Boolean {
        val a = Xt.whenSecs(v["start_timestamp"])
        val b = Xt.whenSecs(v["stop_timestamp"])
        if (a <= 0) return false
        return if (b > 0) a <= ts + 60 && ts < b else abs(a - ts) <= 60
    }

    /**
     * The rows of one day's programme table (get_simple_data_table, under epg, else itv), up to ten
     * pages; none when the portal serves none. Auth errors and silence are answered as they are.
     */
    private fun dayTable(env: ProviderEnv, sess: Session, channelId: String, daySec: Long): Outcome<List<JsonElement>> {
        val date = Xt.utcDate(daySec)
        for (tableType in listOf("epg", "itv")) {
            val out = ArrayList<JsonElement>()
            for (page in 1..10) {
                val params = listOf("type" to tableType, "action" to "get_simple_data_table", "ch_id" to channelId, "date" to date, "p" to page.toString())
                val r = call(env, sess, params, 30000)
                if (!r.ok) {
                    if (stops(r.error!!.code) || r.noAnswer) return r.error
                    break
                }
                val got = rows(r.js)
                if (got.isEmpty()) break
                out.addAll(got)
                val count = Xt.i(r.js.obj()["total_items"])
                if (count <= 0 || page * got.size >= count) break
            }
            if (out.isNotEmpty()) return Outcome.Ok(out)
        }
        return Outcome.Ok(emptyList())
    }

    // ---- account and guide -----------------------------------------------------------------------

    override fun account(source: Source, env: ProviderEnv): Outcome<Account?> {
        val sess = session(source, env.cache)
        ensure(env, sess).let { if (!it.ok) return it.error!! }
        val profile = sess.profile ?: run {
            val params = listOf("type" to "stb", "action" to "get_profile") + profileParams +
                listOf("not_valid_token" to "0", "auth_second_step" to "0", "prehash" to prehash(sess.mac))
            call(env, sess, params, 30000).let { if (it.ok) it.js.obj() else JsonObject(emptyMap()) }
        }
        val main = call(env, sess, listOf("type" to "account_info", "action" to "get_main_info"), 30000)
        main.error?.let { if (stops(it.code)) return it }
        return Outcome.Ok(accountOf(if (main.ok) main.js.obj() else JsonObject(emptyMap()), profile))
    }

    /** The account's state from get_main_info and the profile. */
    internal fun accountOf(mainInfo: JsonObject, profile: JsonObject): Account {
        val inner = profile["account_info"].obj()
        var expires = 0L
        for (src in listOf(mainInfo, inner, profile)) {
            for (k in listOf("expire_billing_date", "expire_date", "end_date", "tariff_expired_date")) {
                if (expires == 0L) expires = Xt.whenSecs(src[k])
            }
        }
        var status = Xt.first(mainInfo["status"], inner["status"])
        if (status.isEmpty()) {
            val code = Xt.s(profile["status"])
            status = if (code == "0") "Active" else if (code.isNotEmpty()) "Blocked ($code)" else ""
        }
        return Account(status = status, expires = expires)
    }

    /**
     * What the guide caches for a channel: today's listing from get_simple_data_table (earlier
     * programmes included, for catch-up), else the short EPG. Radio stations have no guide.
     */
    override fun shortEpg(source: Source, channel: Channel, env: ProviderEnv): Outcome<List<Programme>> {
        if (channel.id.isEmpty() || channel.radio == true) return Outcome.Ok(emptyList())
        val table = dataTable(source, channel, nowSec(), env).orElse { return it }
        return if (table.isEmpty()) shortListing(source, channel, env) else Outcome.Ok(table)
    }

    /** The portal's now and next: itv/get_short_epg, programmes that haven't ended, sorted, one per start. */
    fun shortListing(source: Source, channel: Channel, env: ProviderEnv): Outcome<List<Programme>> {
        if (channel.id.isEmpty() || channel.radio == true) return Outcome.Ok(emptyList())
        val params = listOf("type" to "itv", "action" to "get_short_epg", "ch_id" to channel.id, "size" to "10")
        val r = call(env, session(source, env.cache), params, 20000)
        if (!r.ok) return r.error!!
        return Outcome.Ok(programmes(rows(r.js), nowSec(), 10))
    }

    /** The programmes of the day table holding `daySec`, the past included. */
    fun dataTable(source: Source, channel: Channel, daySec: Long, env: ProviderEnv): Outcome<List<Programme>> =
        dayTable(env, session(source, env.cache), channel.id, daySec).map { programmes(it, 0, 5000) }

    /**
     * Programmes from portal rows: ones that ended before `nowSec` dropped (0 keeps all), sorted,
     * one per start, at most `limit`.
     */
    internal fun programmes(rows: List<JsonElement>, nowSec: Long, limit: Int): List<Programme> {
        val out = LinkedHashMap<Long, Programme>()
        for (v in rows) {
            val p = programme(v) ?: continue
            if ((p.stop > nowSec || p.stop == p.start) && p.start !in out) out[p.start] = p
        }
        return out.values.sortedBy { it.start }.take(limit)
    }
}
