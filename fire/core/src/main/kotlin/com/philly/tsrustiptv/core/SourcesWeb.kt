// The "Add from phone" web form (sources area), a port of roku/app/components/lib/SourcesWeb.brs
// and of the request handling of tasks/PhoneAddTask.brs: HTTP request parsing, routing, form
// decoding and checking (`Sources.validate`), the pages, and what a connection's bytes become
// (`PhoneSession`, `PhoneRequest`). Pure: the app's PhoneServer owns the sockets.
//
// Every page lives under /{code}, a random six-digit code that is part of the address the TV
// shows, so a phone needs the TV's screen to reach the form:
//   GET  /{code}         the form            POST /{code}   a submission (303 to /{code}/sent,
//   GET  /{code}/sent    "Sent to your TV"                  or the form again with its errors)
//   GET  /{code}/status  JSON { state, text }: what the TV is doing with the submission
// Anything else is a 404 that counts as a wrong guess; the server closes after MAX_WRONG_CODES.
//
// The pages' words come from the app through `text(key)`: the sources string table's keys
// (type.m3u, field.url, err.mac, editor.checkFields...) plus web.* for the pages' own and
// app.name. Nothing here logs or keeps what was typed.
package com.philly.tsrustiptv.core

import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.io.ByteArrayOutputStream

/** A request head: the method in capitals, header names lowercase. */
data class WebHead(val method: String, val path: String, val query: String, val headers: Map<String, String>, val contentLength: Int)

/** A phone submission after the check; `converted` when an M3U "playlist" became an Xtream account. */
data class WebCheck(
    val ok: Boolean,
    val type: String,
    val values: Map<String, String>,
    val errors: Map<String, String>,
    val warnings: Map<String, String>,
    val converted: Boolean,
)

/** A valid submission on its way to the screen: `sid` counts them, `values` are normalised. */
data class PhoneSubmission(val sid: Int, val type: String, val values: Map<String, String>, val converted: Boolean)

/** What the TV says about submission `sid`: `state` is received, syncing, done or error. */
data class PhoneStatus(val sid: Int, val state: String, val text: String)

object SourcesWeb {
    const val PORT = 8888
    const val MAX_WRONG_CODES = 10

    /** Bytes the server reads before it answers 413 / 431. */
    const val MAX_BODY = 16384
    const val MAX_HEAD = 8192

    /** The fields the phone form sends. */
    val formFields = listOf("type", "name", "url", "epgUrl", "userAgent", "server", "username", "password", "portal", "mac")

    private const val PLAIN = "text/plain; charset=utf-8"

    // ---- HTTP ------------------------------------------------------------------------------------

    /** The byte index just past the "\r\n\r\n" that ends a request's head, or -1 while it hasn't come. */
    fun headEnd(bytes: ByteArray, length: Int = bytes.size): Int {
        for (i in 3 until length) {
            if (bytes[i].toInt() == 10 && bytes[i - 1].toInt() == 13 && bytes[i - 2].toInt() == 10 && bytes[i - 3].toInt() == 13) return i + 1
        }
        return -1
    }

    /** A request head ("POST /123456 HTTP/1.1\r\nHost: ...\r\n\r\n"), or null when it isn't HTTP/1.x or its Content-Length is bad. */
    fun parseHead(text: String): WebHead? {
        val lines = text.split("\r\n")
        val first = lines[0].split(" ")
        if (first.size != 3 || !first[2].startsWith("HTTP/1.")) return null
        val target = first[1]
        if (!target.startsWith("/")) return null
        val q = target.indexOf('?')
        val path = if (q >= 0) target.substring(0, q) else target
        val query = if (q >= 0) target.substring(q + 1) else ""
        val headers = HashMap<String, String>()
        for (line in lines.drop(1)) {
            val c = line.indexOf(':')
            if (c > 0) headers[line.substring(0, c).trim().lowercase()] = line.substring(c + 1).trim()
        }
        var length = 0
        val cl = headers["content-length"]
        if (cl != null) {
            if (cl.isEmpty() || cl.length > 9 || cl.any { it !in '0'..'9' }) return null
            length = cl.toInt()
        }
        return WebHead(first[0].uppercase(), path, query, headers, length)
    }

    /** Which page a request is for: form, submit, sent, status, favicon, badMethod or notFound (a wrong code or an unknown path). */
    fun route(method: String, path: String, code: String): String {
        if (path == "/favicon.ico" || path == "/apple-touch-icon.png" || path == "/apple-touch-icon-precomposed.png") return "favicon"
        val base = "/$code"
        val read = method == "GET" || method == "HEAD"
        return when (path) {
            base, "$base/" -> if (read) "form" else if (method == "POST") "submit" else "badMethod"
            "$base/sent" -> if (read) "sent" else "badMethod"
            "$base/status" -> if (read) "status" else "badMethod"
            else -> "notFound"
        }
    }

    /** An application/x-www-form-urlencoded body as the form's fields (others are ignored; the first value of a field wins). */
    fun parseForm(body: String): Map<String, String> {
        val known = formFields.associateBy { it.lowercase() }
        val out = LinkedHashMap<String, String>()
        for (p in body.split("&")) {
            if (p.isEmpty()) continue
            val eq = p.indexOf('=')
            val k = urlDecode(if (eq >= 0) p.substring(0, eq) else p)
            val name = known[k.lowercase()] ?: continue
            if (name !in out) out[name] = if (eq >= 0) urlDecode(p.substring(eq + 1)) else ""
        }
        return out
    }

    /** A phone submission checked like the editor's Save. An M3U "playlist" that is really an Xtream link becomes an Xtream account. */
    fun checkSubmission(fields: Map<String, String>): WebCheck {
        var type = (fields["type"] ?: "").lowercase()
        if (type !in Sources.addableTypes) type = "m3u"
        val input = HashMap(fields)
        var converted = false
        if (type == "m3u") {
            Sources.parseXtreamLink(input["url"] ?: "")?.let { link ->
                type = "xtream"
                input["server"] = link.server
                input["username"] = link.username
                input["password"] = link.password
                converted = true
            }
        } else if (type == "xtream") {
            Sources.parseXtreamLink(input["server"] ?: "")?.let { link ->
                input["server"] = link.server
                if ((input["username"] ?: "").trim().isEmpty()) input["username"] = link.username
                if ((input["password"] ?: "").isEmpty()) input["password"] = link.password
            }
        }
        val r = Sources.validate(type, input)
        return WebCheck(r.ok, type, r.values, r.errors, r.warnings, converted)
    }

    /**
     * A complete HTTP/1.1 response with the headers every page gets: no caching, no sniffing, no
     * framing, no referrer, and the connection closed after it. Send it as UTF-8.
     */
    fun response(status: Int, contentType: String, body: String, extra: Map<String, String> = emptyMap()): String {
        val crlf = "\r\n"
        val out = StringBuilder("HTTP/1.1 $status ${reason(status)}$crlf")
        if (contentType.isNotEmpty()) out.append("Content-Type: $contentType$crlf")
        out.append("Content-Length: ${byteLen(body)}$crlf")
        out.append("Cache-Control: no-store$crlf")
        out.append("X-Content-Type-Options: nosniff$crlf")
        out.append("X-Frame-Options: DENY$crlf")
        out.append("Referrer-Policy: no-referrer$crlf")
        for ((k, v) in extra) out.append("$k: $v$crlf")
        out.append("Connection: close$crlf$crlf")
        return out.append(body).toString()
    }

    private fun reason(status: Int): String = when (status) {
        200 -> "OK"
        204 -> "No Content"
        303 -> "See Other"
        400 -> "Bad Request"
        404 -> "Not Found"
        405 -> "Method Not Allowed"
        413 -> "Payload Too Large"
        431 -> "Request Header Fields Too Large"
        503 -> "Service Unavailable"
        else -> "Error"
    }

    fun html(status: Int, body: String): String = response(status, "text/html; charset=utf-8", body)

    fun redirect(location: String): String = response(303, PLAIN, "", mapOf("Location" to location))

    /** An answer with no body (400, 413, 431). */
    fun empty(status: Int): String = response(status, PLAIN, "")

    /** The /status answer: { state: waiting | received | syncing | done | error, text }. */
    fun statusJson(state: String, text: String): String = response(
        200, "application/json; charset=utf-8",
        buildJsonObject {
            put("state", state)
            put("text", text)
        }.toString(),
    )

    // ---- pages -----------------------------------------------------------------------------------

    /** Text for HTML: & < > " ' escaped. */
    fun esc(text: String): String =
        text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;").replace("'", "&#39;")

    private fun hex(argb: Int): String = "#%06X".format(argb and 0xFFFFFF)

    /** The app's look on the phone: the dark room before any picture has lent it a colour. */
    private val pageStyle = with(Room.colors(Room.DEFAULT, RoomTheme.DARK)) {
        listOf(
            "<style>:root{color-scheme:dark}*{box-sizing:border-box}body{margin:0;background:${hex(bg)};color:#fff;font:16px/1.45 system-ui,-apple-system,'Segoe UI',Roboto,sans-serif}",
            "main{max-width:520px;margin:0 auto;padding:24px 16px 48px}h1{font-size:28px;line-height:1.15;letter-spacing:-.03em;margin:8px 0 6px}p{color:${hex(fgMuted)};margin:0 0 20px}",
            ".brand{display:inline-block;color:${hex(ink)};background:${hex(pale)};border-radius:999px;padding:3px 12px;font-weight:600;font-size:14px}",
            "fieldset{border:0;padding:0;margin:0 0 20px;display:grid;gap:8px}legend{font-weight:600;margin-bottom:8px;padding:0}",
            ".t{display:flex;gap:12px;align-items:flex-start;padding:12px 14px;border:2px solid ${hex(surface3)};border-radius:16px;background:${hex(surface)}}",
            ".t:has(input:checked){border-color:#fff;background:${hex(surface2)}}.t input{margin:4px 0 0;width:20px;height:20px;accent-color:${hex(light)}}",
            ".t b{display:block}.t span{color:${hex(fgMuted)};font-size:14px}",
            ".sec{display:none}form:has(#t-m3u:checked) .s-m3u,form:has(#t-xtream:checked) .s-xtream,form:has(#t-stalker:checked) .s-stalker{display:block}",
            "@supports not selector(:has(a)){.sec{display:block}}",
            "label.f{display:block;margin:0 0 16px}label.f span{display:block;font-weight:600;margin-bottom:6px}label.f em{font-style:normal;font-weight:400;color:${hex(fgSubtle)}}",
            "input.i{width:100%;font:inherit;color:inherit;background:${hex(surface2)};border:2px solid ${hex(surface3)};border-radius:14px;padding:12px 14px}input.i:focus{outline:none;border-color:#fff}",
            ".bad input.i{border-color:#FFC0B8}.m{display:block;font-size:14px;margin-top:6px;color:#FFC0B8}.w{color:#FFD88A}",
            ".note{background:${hex(surface2)};border-left:4px solid #FFC0B8;border-radius:8px;padding:12px 14px;margin:0 0 20px}",
            "button,.b{display:block;width:100%;text-align:center;text-decoration:none;font:inherit;font-weight:600;padding:14px;border:0;border-radius:999px;background:#fff;color:#0C0D0B;margin-top:8px}",
            ".b2{background:${hex(deep)};color:#fff}small{display:block;color:${hex(fgSubtle)};margin-top:20px}",
            ".st{background:${hex(surface)};border:2px solid ${hex(surface3)};border-radius:16px;padding:16px;margin:0 0 16px;font-weight:600}.st.done{border-color:#A5EBBE}.st.error{border-color:#FFC0B8}",
            "</style>",
        ).joinToString("")
    }

    private fun pageShell(title: String, body: String, text: (String) -> String): String =
        "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">" +
            "<meta name=\"robots\" content=\"noindex\"><title>${esc(title)}</title>$pageStyle</head><body><main>" +
            "<span class=\"brand\">${esc(text("app.name"))}</span>$body</main></body></html>"

    /**
     * The form, with `values` filled back in and `errors` (field id to error key) shown under
     * their fields after a failed submission.
     */
    fun pageForm(values: Map<String, String>, errors: Map<String, String>, warnings: Map<String, String>, text: (String) -> String): String {
        var t = (values["type"] ?: "").lowercase()
        if (t != "xtream" && t != "stalker") t = "m3u"
        val body = StringBuilder("<h1>${esc(text("web.title"))}</h1><p>${esc(text("web.lead"))}</p>")
        if (errors.isNotEmpty()) body.append("<div class=\"note\" role=\"alert\">${esc(text("web.fix"))} ${esc(text("editor.checkFields"))}</div>")
        body.append("<form method=\"post\" autocomplete=\"off\"><fieldset><legend>${esc(text("web.type"))}</legend>")
        for (a in Sources.addableTypes) {
            val checked = if (a == t) " checked" else ""
            body.append("<label class=\"t\"><input type=\"radio\" name=\"type\" id=\"t-$a\" value=\"$a\"$checked><div><b>${esc(text("type.$a"))}</b><span>${esc(text("typeHint.$a"))}</span></div></label>")
        }
        body.append("</fieldset>")
        for (a in Sources.addableTypes) {
            body.append("<div class=\"sec s-$a\">")
            for (f in Sources.fields(a)) {
                if (f.id != "name") body.append(formField(f, values, errors, warnings, text))
            }
            body.append("</div>")
        }
        body.append(formField(Sources.fields("m3u").last(), values, errors, warnings, text))
        body.append("<button type=\"submit\">${esc(text("web.send"))}</button></form><small>${esc(text("web.privacy"))}</small>")
        return pageShell(text("web.title"), body.toString(), text)
    }

    private fun formField(f: SourceField, values: Map<String, String>, errors: Map<String, String>, warnings: Map<String, String>, text: (String) -> String): String {
        val inputType = if (f.kind == "url") "url" else if (f.secure) "password" else "text"
        val mode = if (f.kind == "url") " inputmode=\"url\"" else ""
        val err = errors[f.id]
        val warn = warnings[f.id]
        val cls = if (err != null) "f bad" else "f"
        var label = esc(text("field.${f.id}"))
        if (f.optional) label += " <em>${esc(text("web.optional"))}</em>"
        val out = StringBuilder("<label class=\"$cls\"><span>$label</span><input class=\"i\" type=\"$inputType\" name=\"${f.id}\"$mode")
        out.append(" value=\"${esc(values[f.id] ?: "")}\"")
        out.append(" autocapitalize=\"off\" autocorrect=\"off\" spellcheck=\"false\"")
        if (f.id == "name") out.append(" maxlength=\"${Sources.MAX_NAME}\"")
        out.append(" placeholder=\"${esc(fieldPlaceholder(f.id))}\">")
        if (err != null) {
            out.append("<span class=\"m\">${esc(text("err.$err"))}</span>")
        } else if (warn != null) {
            out.append("<span class=\"m w\">${esc(text("warn.$warn"))}</span>")
        }
        return out.append("</label>").toString()
    }

    private fun fieldPlaceholder(id: String): String = when (id) {
        "url" -> "http://example.com/playlist.m3u"
        "epgUrl" -> "http://example.com/guide.xml"
        "server" -> "http://example.com:8080"
        "portal" -> "http://example.com/c/"
        "mac" -> "00:1A:79:12:34:56"
        else -> ""
    }

    /** "Sent to your TV": follows /status until the TV says done or error. */
    fun pageSent(text: (String) -> String): String {
        // A JSON string is a JavaScript string; "<" is escaped so the text can't close the script.
        val lost = JsonPrimitive(text("web.lost")).toString().replace("<", "\\u003c")
        val body = "<h1>${esc(text("web.sentTitle"))}</h1><p>${esc(text("web.sentLead"))}</p>" +
            "<div id=\"st\" class=\"st\" role=\"status\" aria-live=\"polite\">${esc(text("web.waiting"))}</div>" +
            "<noscript><p>${esc(text("web.noscript"))}</p></noscript>" +
            "<a class=\"b b2\" id=\"fx\" href=\"javascript:history.back()\" hidden>${esc(text("web.fixAgain"))}</a>" +
            "<a class=\"b b2\" id=\"an\" href=\"./\" hidden>${esc(text("web.another"))}</a>" +
            "<script>(function(){var s=document.getElementById('st'),fx=document.getElementById('fx'),an=document.getElementById('an');" +
            "function tick(){fetch('status',{cache:'no-store'}).then(function(r){if(!r.ok)throw 0;return r.json()}).then(function(j){s.textContent=j.text;s.className='st '+j.state;" +
            "if(j.state==='done'){an.hidden=false;an.setAttribute('href',location.pathname.replace(/\\/sent\$/,''));return}" +
            "if(j.state==='error'){fx.hidden=false;return}setTimeout(tick,1500)}).catch(function(){s.textContent=$lost;s.className='st error'})}tick()})()</script>"
        return pageShell(text("web.sentTitle"), body, text)
    }

    /** What a wrong code or an old link gets. */
    fun pageGone(text: (String) -> String): String =
        pageShell(text("web.goneTitle"), "<h1>${esc(text("web.goneTitle"))}</h1><p>${esc(text("web.goneLead"))}</p>", text)

    /** True for a usable IPv4 address in dotted form. */
    fun isIpv4(ip: String): Boolean = ip != "0.0.0.0" && Regex("^[0-9]{1,3}\\.[0-9]{1,3}\\.[0-9]{1,3}\\.[0-9]{1,3}$").matches(ip)
}

/**
 * One run of the phone form: its code, how many wrong addresses were tried, and the latest
 * submission. `onSubmitted` gets each valid submission (on the thread that answered it); the
 * screen answers through [status]. Safe to use from several connections at once.
 */
class PhoneSession(val code: String, private val text: (String) -> String, private val onSubmitted: (PhoneSubmission) -> Unit) {
    /** Requests outside /{code} so far. */
    var wrong = 0
        private set
    private var sid = 0

    /** What the TV said about a submission; it counts only for the latest one. */
    @Volatile
    var status: PhoneStatus? = null

    /** True once too many wrong addresses were tried: the server closes. */
    val locked: Boolean get() = synchronized(this) { wrong >= SourcesWeb.MAX_WRONG_CODES }

    /** A new connection's request. */
    fun request(): PhoneRequest = PhoneRequest(this)

    /** The response to a complete request. */
    @Synchronized
    fun answer(head: WebHead, body: String): String = when (SourcesWeb.route(head.method, head.path, code)) {
        "form" -> SourcesWeb.html(200, SourcesWeb.pageForm(emptyMap(), emptyMap(), emptyMap(), text))
        "sent" -> SourcesWeb.html(200, SourcesWeb.pageSent(text))
        "status" -> currentStatus().let { SourcesWeb.statusJson(it.state, it.text) }
        "submit" -> submit(body)
        "favicon" -> SourcesWeb.response(404, "", "")
        "badMethod" -> SourcesWeb.response(405, "text/plain; charset=utf-8", "", mapOf("Allow" to "GET, POST"))
        else -> {
            wrong++
            SourcesWeb.html(404, SourcesWeb.pageGone(text))
        }
    }

    /**
     * A form post: a valid one goes to the screen and the phone to the Sent page; an invalid one
     * gets the form back with what to fix.
     */
    private fun submit(body: String): String {
        val fields = SourcesWeb.parseForm(body)
        val r = SourcesWeb.checkSubmission(fields)
        if (!r.ok) return SourcesWeb.html(200, SourcesWeb.pageForm(fields + ("type" to r.type), r.errors, r.warnings, text))
        sid++
        onSubmitted(PhoneSubmission(sid, r.type, r.values, r.converted))
        return SourcesWeb.redirect("/$code/sent")
    }

    /** What the TV said about the latest submission; "received" until the screen answers for it. */
    private fun currentStatus(): PhoneStatus {
        val s = status
        if (s != null && sid > 0 && s.sid == sid) return s
        return PhoneStatus(sid, if (sid == 0) "waiting" else "received", text("web.waiting"))
    }
}

/** One connection's request, fed the bytes as they arrive. */
class PhoneRequest internal constructor(private val session: PhoneSession) {
    private val buf = ByteArrayOutputStream()
    private var headEnd = -1
    private var head: WebHead? = null

    /**
     * Takes the bytes that arrived. Answers the response to send once the request is complete (or
     * refused: 400, 413, 431), null while more must come. After a response the connection is done.
     */
    fun feed(bytes: ByteArray, length: Int = bytes.size): String? {
        buf.write(bytes, 0, length)
        val all = buf.toByteArray()
        if (headEnd < 0) {
            headEnd = SourcesWeb.headEnd(all)
            if (headEnd < 0) return if (all.size > SourcesWeb.MAX_HEAD) SourcesWeb.empty(431) else null
            val parsed = SourcesWeb.parseHead(String(all, 0, headEnd, Charsets.UTF_8)) ?: return SourcesWeb.empty(400)
            if (parsed.contentLength > SourcesWeb.MAX_BODY) return SourcesWeb.empty(413)
            head = parsed
        }
        val h = head ?: return SourcesWeb.empty(400)
        if (all.size - headEnd < h.contentLength) return null
        return session.answer(h, String(all, headEnd, h.contentLength, Charsets.UTF_8))
    }
}
