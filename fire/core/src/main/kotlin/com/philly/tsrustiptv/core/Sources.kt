// The pure logic behind the Sources, Source editor, Add from phone and Welcome screens (sources
// area), a port of roku/app/components/lib/Sources.brs: field lists, checks and normalisation,
// what those screens show (counts, last update, account, sync progress, what to fix after an
// error) and the save-and-sync step the editor and the phone screen share.
//
// Nothing here words a sentence. What a screen shows comes back as a [Phrase]: a key of the
// sources string table (the Roku `src_strings` keys) and its values, which the app words from
// `strings_sources.xml`. Field errors and warnings are keys too ("required", "macOui").
//
// Never log what these functions handle: addresses, user names, passwords and MACs.
package com.philly.tsrustiptv.core

import java.util.Calendar
import java.util.TimeZone
import java.util.UUID

/** A line of text as a key of the sources string table and the values that go into it. */
data class Phrase(val key: String, val args: List<String>) {
    constructor(key: String, vararg args: String) : this(key, args.toList())
}

/** One field of the editor and the phone form. `kind` is url, mac or text. */
data class SourceField(val id: String, val secure: Boolean, val optional: Boolean, val kind: String)

/** What an empty field shows instead of a value. */
enum class EmptyValue { AUTO, OPTIONAL, REQUIRED }

/** A checked address: `url` when it is one, else `error` (required, urlSpaces, urlInvalid, urlScheme). */
data class UrlCheck(val url: String? = null, val error: String? = null) {
    val ok: Boolean get() = url != null
}

/** An address taken apart as typed (`Sources.splitUrl`). `rest` is path, query and fragment. */
data class UrlParts(
    val scheme: String,
    val authority: String,
    val userinfo: String,
    val hostport: String,
    val rest: String,
    val path: String,
    val query: String,
    val fragment: String,
)

/** The three values of a pasted Xtream playlist or API link. */
data class XtreamLink(val server: String, val username: String, val password: String)

/**
 * A source's fields after the check: `values` normalised (only the fields that passed), `errors`
 * and `warnings` as field id to key.
 */
data class SourceCheck(
    val ok: Boolean,
    val values: Map<String, String>,
    val errors: Map<String, String>,
    val warnings: Map<String, String>,
)

/** What the editor does with a typed value before it is checked (`Sources.smartInput`). */
sealed interface SmartInput {
    /** An Xtream link: fill all three fields, or offer to switch an M3U source to Xtream. */
    data class Xtream(val link: XtreamLink) : SmartInput

    data class Value(val value: String) : SmartInput
}

/** An account's lines and how to colour them: ok, warn, bad or muted. */
data class AccountInfo(val lines: List<Phrase>, val tone: String)

/** How a save-and-sync ended (`Sources.saveAndSync`). */
sealed interface SaveResult {
    /** Not saved: the TV already keeps as many sources as it can. */
    data object Full : SaveResult

    data class Ok(val counts: Counts) : SaveResult

    /** The sync failed. `kept` tells whether the source stayed saved. */
    data class Failed(val code: ErrorCode, val kept: Boolean) : SaveResult
}

object Sources {
    const val MAX_NAME = 120

    /** How many sources the TV keeps. */
    val maxSources: Int get() = Store.caps.getValue(Store.SOURCES)

    // ---- types and fields ------------------------------------------------------------------------

    /** The types a person can add (the demo comes from its own button). */
    val addableTypes = listOf("m3u", "xtream", "stalker")

    /** The ids of every field a source can have. */
    val fieldIds = listOf("name", "url", "epgUrl", "userAgent", "server", "username", "password", "portal", "mac")

    /** The editor's fields for a type, in order. The name comes last: it fills itself from the address. */
    fun fields(type: String): List<SourceField> {
        val ids = when (type) {
            "m3u" -> listOf("url", "epgUrl", "userAgent")
            "xtream" -> listOf("server", "username", "password")
            "stalker" -> listOf("portal", "mac")
            else -> emptyList()
        } + "name"
        return ids.map { id ->
            SourceField(
                id = id,
                secure = id == "password",
                optional = id == "epgUrl" || id == "userAgent" || id == "name",
                kind = when (id) {
                    "url", "epgUrl", "server", "portal" -> "url"
                    "mac" -> "mac"
                    else -> "text"
                },
            )
        }
    }

    /** What an empty field's row says. */
    fun emptyValue(field: SourceField): EmptyValue = when {
        field.id == "name" -> EmptyValue.AUTO
        field.optional -> EmptyValue.OPTIONAL
        else -> EmptyValue.REQUIRED
    }

    /** What a field row shows for a typed value: the password as dots, secrets in an address masked. */
    fun fieldDisplay(field: SourceField, value: String): String = when {
        field.secure -> "•".repeat(value.length.coerceIn(6, 16))
        field.kind == "url" -> maskUrl(value)
        else -> value
    }

    /**
     * An address with the values of password-like query parameters and any user info replaced by
     * dots, for showing on screen ("http://h/get.php?username=me&password=•••").
     */
    fun maskUrl(url: String): String {
        var out = url
        val sep = out.indexOf("://")
        if (sep >= 0) {
            val rest = out.substring(sep + 3)
            val cut = authorityEnd(rest)
            val authority = rest.substring(0, cut)
            val at = authority.lastIndexOf('@')
            if (at >= 0) out = out.substring(0, sep + 3) + "•••@" + authority.substring(at + 1) + rest.substring(cut)
        }
        val q = out.indexOf('?')
        if (q < 0) return out
        val head = out.substring(0, q + 1)
        var tail = out.substring(q + 1)
        var frag = ""
        val h = tail.indexOf('#')
        if (h >= 0) {
            frag = tail.substring(h)
            tail = tail.substring(0, h)
        }
        val secret = setOf("password", "pass", "pwd", "token", "key", "mac")
        val parts = tail.split("&").map { p ->
            val eq = p.indexOf('=')
            if (eq >= 0 && urlDecode(p.substring(0, eq)).lowercase() in secret) p.substring(0, eq + 1) + "•••" else p
        }
        return head + parts.joinToString("&") + frag
    }

    /** Where the authority of "authority/path?query#fragment" ends. */
    private fun authorityEnd(rest: String): Int {
        var cut = rest.length
        for (mark in "/?#") {
            val at = rest.indexOf(mark)
            if (at in 0 until cut) cut = at
        }
        return cut
    }

    // ---- addresses -------------------------------------------------------------------------------

    private val schemeStart = Regex("^[a-z][a-z0-9+.-]*:/", RegexOption.IGNORE_CASE)
    private val schemeFull = Regex("^[a-z][a-z0-9+.-]*://", RegexOption.IGNORE_CASE)

    /**
     * An address as typed: trimmed, http:// added when there's no scheme ("http:/host" counts as
     * one and is repaired), http or https only, no spaces in the host part, a valid host and port.
     */
    fun checkUrl(raw: String): UrlCheck {
        var text = raw.trim()
        if (text.isEmpty()) return UrlCheck(error = "required")
        if (text.contains('\n') || text.contains('\r')) return UrlCheck(error = "urlSpaces")
        if (!schemeStart.containsMatchIn(text)) text = "http://$text"
        val parts = splitUrl(text) ?: return UrlCheck(error = "urlInvalid")
        if (parts.authority.any { it.code <= 32 || it.code == 127 }) return UrlCheck(error = "urlSpaces")
        if (parts.scheme != "http" && parts.scheme != "https") return UrlCheck(error = "urlScheme")
        if (origin(parts) == null) return UrlCheck(error = "urlInvalid")
        return UrlCheck(url = parts.scheme + "://" + parts.authority + parts.rest)
    }

    /** "scheme:[//]authority/rest" taken apart (the scheme lowercase), or null. */
    fun splitUrl(url: String): UrlParts? {
        val colon = url.indexOf(':')
        if (colon < 1) return null
        val scheme = url.substring(0, colon).lowercase()
        val rest = url.substring(colon + 1).trimStart('/')
        val cut = authorityEnd(rest)
        val authority = rest.substring(0, cut)
        var tail = rest.substring(cut)
        val restOut = tail
        var userinfo = ""
        var hostport = authority
        val at = authority.lastIndexOf('@')
        if (at >= 0) {
            userinfo = authority.substring(0, at)
            hostport = authority.substring(at + 1)
        }
        var fragment = ""
        val h = tail.indexOf('#')
        if (h >= 0) {
            fragment = tail.substring(h + 1)
            tail = tail.substring(0, h)
        }
        var query = ""
        var path = tail
        val q = tail.indexOf('?')
        if (q >= 0) {
            query = tail.substring(q + 1)
            path = tail.substring(0, q)
        }
        return UrlParts(scheme, authority, userinfo, hostport, restOut, path, query, fragment)
    }

    private fun origin(parts: UrlParts): Origin? =
        if (parts.hostport.isEmpty()) null else parseOrigin(parts.scheme + "://" + parts.hostport)

    /** A query string's value for a key (the first one, decoded), or null when it isn't there. */
    fun queryValue(query: String, key: String): String? {
        if (query.isEmpty()) return null
        for (p in query.split("&")) {
            val eq = p.indexOf('=')
            val k = urlDecode(if (eq >= 0) p.substring(0, eq) else p)
            if (k == key) return if (eq >= 0) urlDecode(p.substring(eq + 1)) else ""
        }
        return null
    }

    private val xtreamEndpoint = Regex("/(player_api|get|xmltv)\\.php$", RegexOption.IGNORE_CASE)
    private val xtreamLinkEndpoint = Regex("/(get|player_api)\\.php$", RegexOption.IGNORE_CASE)

    /**
     * An Xtream server: scheme, host, port and path prefix, with player_api.php / get.php /
     * xmltv.php, the query and trailing slashes removed.
     */
    fun normalizeXtreamServer(raw: String): UrlCheck {
        val check = checkUrl(raw)
        val parts = check.url?.let { splitUrl(it) } ?: return check
        val origin = origin(parts) ?: return UrlCheck(error = "urlInvalid")
        return UrlCheck(url = origin.toString() + xtreamEndpoint.replace(parts.path, "").trimEnd('/'))
    }

    /**
     * A pasted Xtream playlist or API link ("http://h:8080/get.php?username=u&password=p&type=m3u")
     * as its server, user name and password, or null when it isn't one.
     */
    fun parseXtreamLink(raw: String): XtreamLink? {
        val url = checkUrl(raw).url ?: return null
        val parts = splitUrl(url) ?: return null
        if (!xtreamLinkEndpoint.containsMatchIn(parts.path)) return null
        val username = queryValue(parts.query, "username")
        val password = queryValue(parts.query, "password")
        if (username.isNullOrEmpty() || password.isNullOrEmpty()) return null
        val server = normalizeXtreamServer(url).url ?: return null
        return XtreamLink(server, username, password)
    }

    /** A Stalker portal address: checked, without query or fragment, trailing slashes removed. */
    fun normalizePortal(raw: String): UrlCheck {
        val check = checkUrl(raw)
        val parts = check.url?.let { splitUrl(it) } ?: return check
        return UrlCheck(url = parts.scheme + "://" + parts.authority + parts.path.trimEnd('/'))
    }

    /**
     * "00:1A:79:12:34:56" from a MAC typed with colons, hyphens, dots, spaces or nothing between
     * the pairs (any case); "" when it isn't 12 hex digits.
     */
    fun normalizeMac(raw: String): String {
        val digits = raw.filter { it !in ":-. \t" }.uppercase()
        if (digits.length != 12 || digits.any { it !in "0123456789ABCDEF" }) return ""
        return digits.chunked(2).joinToString(":")
    }

    /** True when the MAC is in Infomir's range (00:1A:79), which stock portals require. A hint only. */
    fun hasInfomirOui(mac: String): Boolean = normalizeMac(mac).startsWith("00:1A:79:")

    private val nameSuffix = Regex("\\.(m3u8?|php|txt)$", RegexOption.IGNORE_CASE)
    private val genericStem = Regex("^(get|playlist|index|player_api|c|stalker_portal|portal|server|load|panel)$", RegexOption.IGNORE_CASE)

    /**
     * A readable default name from an address: the last path part without .m3u/.m3u8/.php/.txt
     * unless it says nothing ("get", "playlist", "c"...), else the host without "www.".
     */
    fun suggestName(input: String): String {
        var v = input.trim()
        if (v.isEmpty()) return ""
        if (!schemeFull.containsMatchIn(v)) v = "http://$v"
        val parts = splitUrl(v) ?: return ""
        val last = parts.path.split("/").lastOrNull { it.isNotEmpty() } ?: ""
        // Decoded like decodeURIComponent: %XX only, "+" stays a plus.
        val stem = nameSuffix.replace(urlDecode(last.replace("+", "%2B")), "")
        if (stem.isNotEmpty() && !genericStem.matches(stem)) return stem
        var host = parts.hostport.lowercase()
        val colon = host.indexOf(':')
        if (!host.startsWith("[") && colon >= 0) host = host.substring(0, colon)
        return host.removePrefix("www.")
    }

    /**
     * "host" or "host:port" of an address, without user info, for showing which server a source
     * uses; "" when it isn't an address.
     */
    fun displayHost(url: String): String = splitUrl(url.trim())?.hostport?.lowercase() ?: ""

    /** The address of a source as it is shown (the host only). */
    fun sourceHost(source: Source): String = when (source.type) {
        "xtream" -> displayHost(source.server)
        "stalker" -> displayHost(source.portal)
        "m3u" -> displayHost(source.url)
        else -> ""
    }

    // ---- validation ------------------------------------------------------------------------------

    /**
     * The editor's and the phone form's check of a source's fields. `values` holds the fields as
     * typed, by field id. The name, when empty, comes from the address.
     */
    fun validate(type: String, values: Map<String, String>): SourceCheck {
        val errors = LinkedHashMap<String, String>()
        val warnings = LinkedHashMap<String, String>()
        val out = LinkedHashMap<String, String>()
        fun v(id: String) = values[id] ?: ""
        fun address(id: String, check: UrlCheck) {
            if (check.url != null) out[id] = check.url else errors[id] = check.error ?: "urlInvalid"
        }
        when (type) {
            "m3u" -> {
                address("url", checkUrl(v("url")))
                val epg = clean(v("epgUrl"))
                out["epgUrl"] = ""
                if (epg.isNotEmpty()) address("epgUrl", checkUrl(epg))
                val ua = v("userAgent").trim()
                if (hasControl(ua)) errors["userAgent"] = "headerValue" else out["userAgent"] = ua
            }
            "xtream" -> {
                address("server", normalizeXtreamServer(v("server")))
                out["username"] = clean(v("username"))
                if (out["username"] == "") errors["username"] = "required"
                out["password"] = cleanSecret(v("password"))
                if (out["password"] == "") errors["password"] = "required"
            }
            "stalker" -> {
                address("portal", normalizePortal(v("portal")))
                val mac = v("mac")
                if (mac.trim().isEmpty()) {
                    errors["mac"] = "required"
                } else {
                    val n = normalizeMac(mac)
                    out["mac"] = n
                    if (n.isEmpty()) errors["mac"] = "mac" else if (!hasInfomirOui(n)) warnings["mac"] = "macOui"
                }
            }
        }

        // Long values are refused here, not cut short later.
        for (field in listOf("url", "epgUrl", "server", "portal", "username", "password", "userAgent")) {
            val value = out[field]
            if (value != null && value.length > maxLength(field)) errors[field] = "tooLong"
        }

        var name = clean(v("name"))
        if (name.length > MAX_NAME) {
            errors["name"] = "nameLong"
        } else {
            if (name.isEmpty()) name = suggestName(out[addressField(type)] ?: "")
            // Only the demo has no address to be named after.
            if (name.isEmpty()) name = if (type == "demo") demoSource().name else type
            out["name"] = name
        }
        return SourceCheck(errors.isEmpty(), out, errors, warnings)
    }

    /** The longest value the TV keeps for a source field. */
    fun maxLength(field: String): Int = when (field) {
        "userAgent" -> 200
        "username", "password" -> 256
        "name" -> MAX_NAME
        else -> 1024
    }

    /** The field that holds a type's address. */
    fun addressField(type: String): String = when (type) {
        "xtream" -> "server"
        "stalker" -> "portal"
        "m3u" -> "url"
        else -> ""
    }

    /** Text without line breaks, trimmed (a paste can carry them). */
    fun clean(v: String): String = v.replace("\r", "").replace("\n", "").trim()

    /** A secret keeps its spaces (they can be real); only line breaks go. */
    fun cleanSecret(v: String): String = v.replace("\r", "").replace("\n", "")

    private fun hasControl(v: String): Boolean = v.any { it.code < 32 || it.code == 127 }

    /** A source field's value by field id. */
    fun fieldValue(source: Source, id: String): String = when (id) {
        "name" -> source.name
        "url" -> source.url
        "epgUrl" -> source.epgUrl
        "userAgent" -> source.userAgent
        "server" -> source.server
        "username" -> source.username
        "password" -> source.password
        "portal" -> source.portal
        "mac" -> source.mac
        else -> ""
    }

    /** The source to save: `base` (an existing source or `newSource`) with the validated values. */
    fun applyValues(base: Source, values: Map<String, String>): Source = base.copy(
        name = values["name"] ?: base.name,
        url = values["url"] ?: base.url,
        epgUrl = values["epgUrl"] ?: base.epgUrl,
        userAgent = values["userAgent"] ?: base.userAgent,
        server = values["server"] ?: base.server,
        username = values["username"] ?: base.username,
        password = values["password"] ?: base.password,
        portal = values["portal"] ?: base.portal,
        mac = values["mac"] ?: base.mac,
    )

    /**
     * True when an edit changes how the catalog is fetched, so saving it needs a sync: the address
     * and credentials, or an M3U's user agent. A new name or guide address doesn't.
     */
    fun needsSync(before: Source?, after: Source): Boolean {
        if (before == null || before.type != after.type) return true
        val keys = when (after.type) {
            "m3u" -> listOf("url", "userAgent")
            "xtream" -> listOf("server", "username", "password")
            "stalker" -> listOf("portal", "mac")
            else -> emptyList()
        }
        return keys.any { fieldValue(before, it) != fieldValue(after, it) }
    }

    /**
     * What the editor does with a value typed into a field before it is checked: an Xtream link
     * that went into the server field (fill all three) or the M3U playlist field (offer to switch
     * type), a MAC in the colon form, or the cleaned value.
     */
    fun smartInput(type: String, fieldId: String, typed: String): SmartInput {
        if (fieldId == "server" || (type == "m3u" && fieldId == "url")) {
            parseXtreamLink(typed)?.let { return SmartInput.Xtream(it) }
        }
        return SmartInput.Value(
            when (fieldId) {
                "mac" -> normalizeMac(typed).ifEmpty { typed.trim().uppercase() }
                "password" -> cleanSecret(typed)
                else -> clean(typed)
            },
        )
    }

    /**
     * The value a field starts with when its keyboard opens: a new Stalker MAC starts with
     * Infomir's prefix, so only six pairs are left to type.
     */
    fun keyboardStart(fieldId: String, value: String): String =
        if (fieldId == "mac" && value.isEmpty()) "00:1A:79:" else value

    // ---- what the screens show -------------------------------------------------------------------

    /** 12345 -> "12,345". */
    fun formatCount(n: Long): String {
        var s = kotlin.math.abs(n).toString()
        var out = ""
        while (s.length > 3) {
            out = "," + s.takeLast(3) + out
            s = s.dropLast(3)
        }
        return (if (n < 0) "-" else "") + s + out
    }

    fun formatCount(n: Int): String = formatCount(n.toLong())

    /**
     * "1,204 channels", "1 movie", "210 series" as phrases, leaving out kinds with none; one
     * `count.none` when there's nothing. The screen joins them with " · ".
     */
    fun countsText(counts: Counts): List<Phrase> {
        val parts = ArrayList<Phrase>()
        for (kind in listOf(Kind.LIVE, Kind.MOVIE, Kind.SERIES)) {
            val n = counts[kind]
            if (n == 1) parts.add(Phrase("count.${kind}1")) else if (n > 1) parts.add(Phrase("count.$kind", formatCount(n)))
        }
        return parts.ifEmpty { listOf(Phrase("count.none")) }
    }

    /**
     * How fresh a source's titles are. An Xtream sync asks for the categories only, so such a
     * source goes by its title lists, and says so while those have not all come in.
     */
    fun updatedText(source: Source, nowSec: Long): Phrase = when {
        source.type != "xtream" || source.lastSync <= 0 -> ageText(source.lastSync, nowSec)
        source.titlesAt > 0 -> ageText(source.titlesAt, nowSec)
        else -> Phrase("age.categories")
    }

    /** "Updated 5 min ago" and friends for a source's lastSync. */
    fun ageText(lastSync: Long, nowSec: Long): Phrase {
        if (lastSync <= 0) return Phrase("age.never")
        val diff = nowSec - lastSync
        return when {
            diff < 60 -> Phrase("age.now")
            diff < 3600 -> Phrase("age.min", (diff / 60).toString())
            diff < 86400 -> Phrase("age.hours", (diff / 3600).toString())
            diff < 172800 -> Phrase("age.yesterday")
            else -> Phrase("age.days", (diff / 86400).toString())
        }
    }

    private val months = listOf("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")

    /** A Unix time as a local date: "14 Mar 2027". */
    fun dateText(sec: Long, zone: TimeZone = TimeZone.getDefault()): String {
        val c = Calendar.getInstance(zone).apply { timeInMillis = sec * 1000 }
        return "${c.get(Calendar.DAY_OF_MONTH)} ${months[c.get(Calendar.MONTH)]} ${c.get(Calendar.YEAR)}"
    }

    /** The account call's answer as lines and a tone. The first line of an account is its status as sent. */
    fun accountInfo(account: Account?, nowSec: Long, zone: TimeZone = TimeZone.getDefault()): AccountInfo {
        val none = AccountInfo(listOf(Phrase("acct.none")), "muted")
        if (account == null) return none
        val lines = ArrayList<Phrase>()
        var tone = "ok"
        val status = account.status.trim()
        if (status.isNotEmpty()) {
            lines.add(Phrase("acct.status", status.substring(0, 1).uppercase() + status.substring(1)))
            val s = status.lowercase()
            if (s != "active" && s != "ok") tone = "bad"
        }
        val expires = account.expires
        if (expires <= 0) {
            lines.add(Phrase("acct.never"))
        } else if (expires < nowSec) {
            lines.add(Phrase("acct.expired", dateText(expires, zone)))
            tone = "bad"
        } else {
            val days = (expires - nowSec) / 86400
            if (days == 0L) {
                lines.add(Phrase("acct.expiresToday"))
                if (tone == "ok") tone = "warn"
            } else if (days <= 7) {
                lines.add(Phrase("acct.expiresSoon", dateText(expires, zone), days.toString()))
                if (tone == "ok") tone = "warn"
            } else {
                lines.add(Phrase("acct.expires", dateText(expires, zone)))
            }
        }
        if (account.maxConnections > 0) {
            lines.add(Phrase("acct.connections", account.activeConnections.toString(), account.maxConnections.toString()))
        }
        return AccountInfo(lines, tone)
    }

    /** Whether a source type answers the account call with something to show. */
    fun hasAccount(type: String): Boolean = type == "xtream" || type == "stalker" || type == "demo"

    private val stages = listOf("connect", "live", "movie", "series", "index", "done")

    /**
     * A sync's progress as one line: `progress.of` (stage, done, total), `progress.count` (stage,
     * done), `progress.stage` (stage) or `progress.done`. The first value is the stage's id, which
     * the screen words; an unknown stage counts as connect.
     */
    fun progressText(stage: String, done: Int = 0, total: Int = 0): Phrase {
        val s = if (stage in stages) stage else "connect"
        return when {
            s == "done" -> Phrase("progress.done", s)
            total > 0 -> Phrase("progress.of", s, formatCount(done), formatCount(total))
            done > 0 -> Phrase("progress.count", s, formatCount(done))
            else -> Phrase("progress.stage", s)
        }
    }

    fun progressText(p: SyncProgress?): Phrase = progressText(p?.stage ?: "connect", p?.done ?: 0, p?.total ?: 0)

    /**
     * How far a whole sync is, 0..1, from its stage and that stage's done/total, for one bar
     * across the stages: connect 0-5%, live 5-45%, movie 45-75%, series 75-95%, search index
     * 95-100%.
     */
    fun progressFraction(stage: String, done: Int = 0, total: Int = 0): Double {
        val (a, b) = when (stage) {
            "connect" -> 0.0 to 0.05
            "live" -> 0.05 to 0.45
            "movie" -> 0.45 to 0.75
            "series" -> 0.75 to 0.95
            "index" -> 0.95 to 1.0
            "done" -> 1.0 to 1.0
            else -> return 0.0
        }
        return a + (b - a) * fraction(done, total)
    }

    fun progressFraction(p: SyncProgress?): Double = if (p == null) 0.0 else progressFraction(p.stage, p.done, p.total)

    /** True while `p` is a sync of `sourceId` that is still running. */
    fun isSyncing(p: SyncProgress?, sourceId: String): Boolean =
        p != null && p.sourceId == sourceId && p.active && p.stage != "done" && p.stage != "error"

    /**
     * What went wrong with a source and what to fix, for the editor and the phone screen. Some
     * codes get a sentence for the type (`fix.network` takes the host shown); null means the
     * shared sentence for the code.
     */
    fun errorFor(type: String, code: ErrorCode, host: String): Phrase? = when {
        code == ErrorCode.AUTH && (type == "xtream" || type == "stalker") -> Phrase("fix.$type.auth")
        code == ErrorCode.NETWORK && host.isNotEmpty() -> Phrase("fix.network", host)
        type == "m3u" && code == ErrorCode.NOT_FOUND -> Phrase("fix.m3u.notFound")
        (code == ErrorCode.FORMAT || code == ErrorCode.PARSE) && type in addableTypes -> Phrase("fix.$type.format")
        else -> null
    }

    /** The field the editor moves to after a failed check, or "" when no field is to blame. */
    fun fieldForError(type: String, code: ErrorCode): String = when (code) {
        ErrorCode.AUTH -> when (type) {
            "xtream" -> "username"
            "stalker" -> "mac"
            else -> ""
        }
        ErrorCode.NETWORK, ErrorCode.NOT_FOUND, ErrorCode.FORMAT, ErrorCode.PARSE -> addressField(type)
        else -> ""
    }

    // ---- the list --------------------------------------------------------------------------------

    /**
     * The index to focus after the list changed: the same source by id when it's still there, else
     * the same position clamped to the list (`count` includes the Add row).
     */
    fun keepIndex(oldIds: List<String>, oldIndex: Int, newIds: List<String>, count: Int): Int {
        if (oldIndex in oldIds.indices) {
            val at = newIds.indexOf(oldIds[oldIndex])
            if (at >= 0) return at
        }
        return oldIndex.coerceIn(0, (count - 1).coerceAtLeast(0))
    }

    /** A six-digit code from a random UUID ("4493f7e9-..."): its first 12 hex digits mod 1,000,000. */
    fun codeFromUuid(uuid: String): String {
        var n = 0L
        var taken = 0
        for (c in uuid.lowercase()) {
            val h = "0123456789abcdef".indexOf(c)
            if (h >= 0) {
                n = (n * 16 + h) % 1_000_000
                if (++taken >= 12) break
            }
        }
        return n.toString().padStart(6, '0')
    }

    /** A fresh six-digit code for the phone form's address. */
    fun newCode(): String = codeFromUuid(UUID.randomUUID().toString())

    // ---- save and sync ---------------------------------------------------------------------------

    /**
     * Saves `source` and syncs it, which is the editor's and the phone screen's test: the catalog
     * syncs saved sources only. When the sync fails the store goes back the way it was (`original`
     * saved again, a new source deleted with its cache), unless `keep()` says to leave the source
     * saved (the person left the screen; Sources then shows the failed update).
     */
    suspend fun saveAndSync(store: Store, catalog: Catalog, source: Source, original: Source? = null, keep: () -> Boolean = { false }): SaveResult {
        if (!store.saveSource(source)) return SaveResult.Full
        return when (val out = catalog.sync(source.id, force = true)) {
            is Outcome.Ok -> SaveResult.Ok(out.data)
            is Outcome.Err -> {
                val kept = keep()
                if (!kept) {
                    if (original != null) {
                        store.saveSource(original)
                    } else {
                        store.deleteSource(source.id)
                        catalog.forget(source.id)
                    }
                }
                SaveResult.Failed(out.code, kept)
            }
        }
    }
}
