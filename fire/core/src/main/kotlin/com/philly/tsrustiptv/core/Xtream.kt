// Xtream Codes accounts (providers area): the player_api.php client and its normalisation, a port
// of roku/app/components/lib/Xtream.brs. Stalker.kt uses the lenient readers and date helpers of
// `Xt` too.
//
// What differs from the Roku channel (docs/design.md): live streams are asked for as .ts (catch-up
// keeps the Roku order, .m3u8 first), and gzipped answers are read (OkHttp inflates them).
//
// A sync fetches the three category lists only; a category's items are fetched the first time it
// is opened (`loadGroup`). Counts are -1 while unknown. XtreamIndexer.kt fetches the rest in the
// background. A sync that finds the lists as the catalog has them writes nothing.
//
// Item lists (get_live_streams, get_vod_streams, get_series) can hold tens of thousands of rows:
// they are saved to a file and read back a row at a time (`JsonScanner`), never held as one String
// or one tree. Stalker.kt reads get_all_channels the same way.
//
// What a sync remembers besides the catalog: xt-meta.json in the source's cache folder (the server
// clock offset for catch-up and guide times, the account's allowed output formats). The whole-list
// pass keeps its own files there while it is under way: xt-whole-{kind}.json (the downloaded list)
// and xt-spill-{kind}/ (its rows sorted by category).
//
// Never logs or returns addresses, user names or passwords in messages.
package com.philly.tsrustiptv.core

import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStreamReader
import java.io.Reader
import java.util.Calendar
import java.util.TimeZone
import kotlin.math.abs
import kotlin.math.floor

/** The data of an Ok outcome; an error leaves through `onErr`: `val x = call().orElse { return it }`. */
internal inline fun <T> Outcome<T>.orElse(onErr: (Outcome.Err) -> Nothing): T = when (this) {
    is Outcome.Ok -> data
    is Outcome.Err -> onErr(this)
}

/**
 * Lenient readers and text helpers for panel answers: panels send ids and numbers as numbers or
 * strings, "N/A" for nothing and [] for {}.
 */
internal object Xt {
    private fun prim(v: JsonElement?): JsonPrimitive? = (v as? JsonPrimitive)?.takeIf { it !is JsonNull }

    /** Text of a string, number or boolean, trimmed; "" for null, arrays and objects. Booleans are "1" / "0". */
    fun s(v: JsonElement?): String {
        val p = prim(v) ?: return ""
        if (!p.isString) p.booleanOrNull?.let { return if (it) "1" else "0" }
        return p.text().trim()
    }

    /** An integer from a number or numeric string ("12", "12.0", " 7 "); 0 for anything else. */
    fun i(v: JsonElement?): Int {
        val p = prim(v) ?: return 0
        if (p.isString) {
            val s = p.content.trim()
            if (s.isEmpty()) return 0
            if (isDigits(s) && s.length <= 9) return s.toInt()
            return whole(f(s))
        }
        p.booleanOrNull?.let { return if (it) 1 else 0 }
        return whole(p.doubleOrNull ?: 0.0)
    }

    private fun whole(d: Double): Int =
        if (d.isNaN() || d >= 2147483647.0 || d <= -2147483647.0) 0 else floor(d).toInt()

    /** A number as text. [isFloatText] is what reads it; the tests hold the two together. */
    internal val floatText = Regex("^[+-]?([0-9]+\\.?[0-9]*|\\.[0-9]+)([eE][+-]?[0-9]+)?$")

    /**
     * What [floatText] matches, read by hand: every row of a list asks it twice (its ratings),
     * and a pattern costs a call into native code on the device each time.
     */
    internal fun isFloatText(s: String): Boolean {
        val n = s.length
        var i = 0
        if (i < n && (s[i] == '+' || s[i] == '-')) i++
        val whole = i
        while (i < n && s[i] in '0'..'9') i++
        val hasWhole = i > whole
        if (i < n && s[i] == '.') {
            i++
            val fraction = i
            while (i < n && s[i] in '0'..'9') i++
            if (!hasWhole && i == fraction) return false
        } else if (!hasWhole) {
            return false
        }
        if (i < n && (s[i] == 'e' || s[i] == 'E')) {
            i++
            if (i < n && (s[i] == '+' || s[i] == '-')) i++
            val exponent = i
            while (i < n && s[i] in '0'..'9') i++
            if (i == exponent) return false
        }
        return i == n
    }

    /** A float from a numeric string ("7.5", "7,5"); 0 for "N/A", "" and anything else. */
    fun f(text: String): Double {
        val s = text.trim().replace(',', '.')
        if (s.isEmpty() || !isFloatText(s)) return 0.0
        return s.toDoubleOrNull() ?: 0.0
    }

    /** A float from a number or numeric string; 0 for anything else. */
    fun f(v: JsonElement?): Double {
        val p = prim(v) ?: return 0.0
        if (p.isString) return f(p.content)
        if (p.booleanOrNull != null) return 0.0
        return p.doubleOrNull ?: 0.0
    }

    /** A provider flag: true for true, non-zero numbers and "1", "true", "yes" (any case). */
    fun b(v: JsonElement?): Boolean {
        val p = prim(v) ?: return false
        if (p.isString) {
            return when (val s = p.content.trim().lowercase()) {
                "1", "true", "yes" -> true
                "", "0", "false", "no" -> false
                else -> f(s) != 0.0
            }
        }
        p.booleanOrNull?.let { return it }
        return whole(p.doubleOrNull ?: 0.0) != 0
    }

    fun isDigits(s: String): Boolean = s.isNotEmpty() && s.all { it in '0'..'9' }

    /** A list from an array, an object keyed by index ({"0": {...}}), or nothing for null, false and junk. */
    fun list(v: JsonElement?): List<JsonElement> = when (v) {
        is JsonArray -> v
        is JsonObject -> v.values.toList()
        else -> emptyList()
    }

    /** The strings of a string, a number, or an array of either. */
    fun strings(v: JsonElement?): List<String> =
        (if (v is JsonArray) v.map { s(it) } else listOf(s(v))).filter { it.isNotEmpty() }

    fun isHttp(s: String): Boolean = s.startsWith("http://", ignoreCase = true) || s.startsWith("https://", ignoreCase = true)

    /** The first http(s) address of a string or list, "" when none. */
    fun firstHttp(v: JsonElement?): String = strings(v).firstOrNull { isHttp(it) } ?: ""

    /** The first non-empty text among values. */
    fun first(vararg values: JsonElement?): String {
        for (v in values) s(v).let { if (it.isNotEmpty()) return it }
        return ""
    }

    // ---- times -----------------------------------------------------------------------------------

    /**
     * Unix seconds from a number or digit string; milliseconds are divided down; 0 for 0,
     * negatives and anything that isn't a number.
     */
    fun secs(v: JsonElement?): Long {
        val p = prim(v) ?: return 0
        if (p.isString) return secs(p.content)
        if (p.booleanOrNull != null) return 0
        return secs(p.doubleOrNull ?: 0.0)
    }

    fun secs(text: String): Long {
        var s = text.trim()
        if (!isDigits(s)) {
            val d = f(s)
            return if (d <= 0) 0 else secs(d)
        }
        s = s.trimStart('0').ifEmpty { "0" }
        if (s.length > 11) s = s.dropLast(3)
        if (s.length > 10 || (s.length == 10 && s > "2147483647")) return 0
        return s.toLong()
    }

    fun secs(number: Double): Long {
        if (number.isNaN() || number <= 0) return 0
        val d = if (number > 100000000000.0) number / 1000 else number
        return if (d >= 2147483647.0) 0 else floor(d).toLong()
    }

    /** Unix seconds from a number, digit string or date text ([parseDate]); 0 when none. */
    fun whenSecs(v: JsonElement?): Long {
        val p = prim(v)
        if (p != null && p.isString && !isDigits(p.content.trim())) return parseDate(p.content)
        return secs(v)
    }

    private val isoDate = Regex(
        "^(\\d{4})-(\\d{1,2})-(\\d{1,2})(?:[ T](\\d{1,2}):(\\d{2})(?::(\\d{2})(?:\\.\\d+)?)?)?\\s*(Z|[+-]\\d{2}:?\\d{2})?$",
        RegexOption.IGNORE_CASE,
    )
    private val dottedDate = Regex("^(\\d{1,2})\\.(\\d{1,2})\\.(\\d{4})(?: (\\d{1,2}):(\\d{2})(?::(\\d{2}))?)?$")

    /**
     * A date as Unix seconds (UTC unless the text names an offset), 0 when it doesn't read:
     * "2023-11-14 22:13:20", "2023-11-14T22:13:20Z", "2023-11-14T23:13:20+01:00", "2023-11-14 22:13",
     * "2023-11-14", "14.11.2023 22:13[:20]", "14.11.2023". Years before 1970 or starting "0000" give 0.
     */
    fun parseDate(text: String): Long {
        val s = text.trim()
        if (s.isEmpty() || s.startsWith("0000")) return 0
        fun n(g: String): Int = g.toIntOrNull() ?: 0
        isoDate.find(s)?.groupValues?.let { g ->
            return epoch(n(g[1]), n(g[2]), n(g[3]), n(g[4]), n(g[5]), n(g[6]), g[7])
        }
        dottedDate.find(s)?.groupValues?.let { g ->
            return epoch(n(g[3]), n(g[2]), n(g[1]), n(g[4]), n(g[5]), n(g[6]), "")
        }
        return 0
    }

    fun parseDate(v: JsonElement?): Long = parseDate(s(v))

    /** Unix seconds of a UTC calendar time (zone "Z", "+02:00" or "-0530" moves it), 0 when out of range. */
    fun epoch(y: Int, mo: Int, d: Int, h: Int, mi: Int, sec: Int, zone: String): Long {
        if (y < 1970 || y > 2037 || mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || sec > 60) return 0
        val yy = if (mo <= 2) y - 1 else y
        val era = yy / 400
        val yoe = yy - era * 400
        val mp = if (mo > 2) mo - 3 else mo + 9
        val doy = (153 * mp + 2) / 5 + d - 1
        val doe = yoe * 365 + yoe / 4 - yoe / 100 + doy
        val days = era * 146097L + doe - 719468
        var out = days * 86400 + h * 3600 + mi * 60 + sec
        if (zone.isNotEmpty() && !zone.equals("Z", ignoreCase = true)) {
            val digits = zone.replace(":", "")
            val offset = (digits.substring(1, 3).toIntOrNull() ?: 0) * 3600 + (digits.substring(3, 5).toIntOrNull() ?: 0) * 60
            out -= if (digits.startsWith("-")) -offset else offset
        }
        return if (out < 0) 0 else out
    }

    /** A Unix time in UTC as a calendar. */
    fun utc(sec: Long): Calendar = Calendar.getInstance(TimeZone.getTimeZone("UTC")).apply { timeInMillis = sec * 1000 }

    /** "2026-10-11" for a Unix time, in UTC. */
    fun utcDate(sec: Long): String {
        val c = utc(sec)
        return "${c.get(Calendar.YEAR)}-${pad2(c.get(Calendar.MONTH) + 1)}-${pad2(c.get(Calendar.DAY_OF_MONTH))}"
    }

    private val yearInText = Regex("(?:^|[^0-9])((?:19|20)[0-9]{2}|2100)(?=[^0-9]|$)")

    /** The first standalone 4-digit year 1900..2100 in a date text ("2019-05-01", "01/05/1999"), or 0. */
    fun year(text: String): Int = if (text.length < 4) 0 else yearInText.find(text.trim())?.groupValues?.get(1)?.toIntOrNull() ?: 0

    /** A year field: the number when it is 1900..2100, else the year in the text. */
    fun yearOf(v: JsonElement?): Int {
        val n = i(v)
        return if (n in 1900..2100) n else year(s(v))
    }

    /**
     * A duration as seconds: "01:30:05", "1:30" (minutes:seconds), "95", "95 min" (minutes); 0 when
     * it doesn't read.
     */
    fun duration(text: String): Int {
        val s = text.trim()
        if (s.isEmpty()) return 0
        if (s.contains(':')) {
            var total = 0
            for (raw in s.split(':')) {
                val part = raw.trim()
                if (!isDigits(part) || part.length > 6) return 0
                total = total * 60 + part.toInt()
                if (total > 2000000000 / 60) return 0
            }
            return total
        }
        val digits = s.takeWhile { it in '0'..'9' }
        if (digits.isEmpty() || digits.length > 6) return 0
        return digits.toInt() * 60
    }

    // ---- text ------------------------------------------------------------------------------------

    /** A 0..10 rating as text ("7.5", "8"): `r` when positive, else `r5` doubled; "" when neither. */
    fun ratingText(r: Double, r5: Double = 0.0): String {
        var v = r
        if (v <= 0) v = r5 * 2
        if (v.isNaN() || v <= 0) return ""
        if (v > 10) v = 10.0
        val tenths = floor(v * 10 + 0.5).toInt()
        return if (tenths % 10 == 0) (tenths / 10).toString() else "${tenths / 10}.${tenths % 10}"
    }

    fun ratingText(r: JsonElement?, r5: JsonElement? = null): String = ratingText(f(r), f(r5))

    private val nameSplit = Regex("[,;]")
    private val genreSplit = Regex("[,/|]")

    /** Comma-separated names without duplicates (any case), at most `cap`, joined with ", ". */
    fun nameList(text: String, cap: Int): String =
        text.split(nameSplit).map { it.trim() }.filter { it.isNotEmpty() }.distinctBy { it.lowercase() }.take(cap).joinToString(", ")

    /** Genres "Action / Drama|Crime" as "Action, Drama, Crime". */
    fun genres(text: String): String = text.split(genreSplit).map { it.trim() }.filter { it.isNotEmpty() }.joinToString(", ")

    /** A container extension: ".MKV " gives "mkv"; "" when empty, longer than 8 or not alphanumeric. */
    fun cleanExt(text: String): String {
        val e = text.trim().lowercase().trimStart('.')
        if (e.isEmpty() || e.length > 8 || e.any { it !in 'a'..'z' && it !in '0'..'9' }) return ""
        return e
    }

    fun cleanExt(v: JsonElement?): String = cleanExt(s(v))

    fun stripBom(text: String): String = text.removePrefix("﻿")

    /** Text as JSON, or null for blank text, text that isn't JSON, and the JSON null. */
    fun parseJson(text: String): JsonElement? {
        val t = text.trim()
        if (t.isEmpty() || t[0] !in "{[\"-0123456789tfn") return null
        val data = try {
            Model.json.parseToJsonElement(t)
        } catch (e: Exception) {
            return null
        }
        if (data is JsonNull) return null
        // The parser takes any bare word as a literal: only numbers, true and false are JSON.
        if (data is JsonPrimitive && !data.isString && data.booleanOrNull == null && data.doubleOrNull == null) return null
        return data
    }

    // ---- base64 guide text -----------------------------------------------------------------------

    private const val B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"

    /**
     * A base64 guide field decoded, or the input (trimmed) when it isn't base64 text. Line breaks
     * inside are ignored (panels wrap at 76 columns); spaces are not, so a plain title never reads
     * as base64. Decoded bytes must be UTF-8 without control characters, else the input is kept.
     * "TW9ybmluZyBOZXdz" gives "Morning News", "Q2Fmw6k" gives "Café", "AAEC" stays "AAEC".
     */
    fun b64Text(text: String): String {
        val t = text.trim()
        var compact = t.replace("\n", "").replace("\r", "").replace("\t", "")
        if (compact.isEmpty()) return t
        var pad = 0
        while (compact.endsWith("=") && pad < 2) {
            compact = compact.dropLast(1)
            pad++
        }
        val n = compact.length
        if (n == 0 || n % 4 == 1) return t
        if (pad > 0 && (n + pad) % 4 != 0) return t
        if (compact.any { B64.indexOf(it) < 0 }) return t
        val last = B64.indexOf(compact.last())
        if (n % 4 == 2 && last % 16 != 0) return t
        if (n % 4 == 3 && last % 4 != 0) return t
        // java.util.Base64 is missing on Fire OS 6.
        val bytes = ByteArrayOutputStream()
        var acc = 0
        var bits = 0
        for (c in compact) {
            acc = ((acc shl 6) or B64.indexOf(c)) and 0xFFFF
            bits += 6
            if (bits >= 8) {
                bits -= 8
                bytes.write((acc shr bits) and 0xFF)
            }
        }
        val decoded = bytes.toByteArray()
        if (decoded.isEmpty() || !isCleanUtf8(decoded)) return t
        return String(decoded, Charsets.UTF_8).trim().ifEmpty { t }
    }

    fun b64Text(v: JsonElement?): String = b64Text(s(v))

    // ---- big answers -----------------------------------------------------------------------------

    /**
     * Reads a list answer saved to `file` one row at a time: an array, an object keyed by index
     * ({"0": {...}}), or nothing (empty, false, a number or a string). A web page, the JSON null
     * or text that isn't JSON is a FORMAT error, as [XtreamProvider.decode] answers. Answers how
     * many rows were read, the first `skip` rows, which are passed over, aside.
     */
    internal inline fun forEachRow(file: File, label: String, skip: Int = 0, each: (JsonElement) -> Unit): Outcome<Int> {
        var n = 0
        try {
            file.scanJson { js ->
                when (js.peek()) {
                    -1 -> {}
                    '<'.code -> return err(ErrorCode.FORMAT, "$label: the server answered with a web page")
                    '['.code, '{'.code -> js.rows(skip) {
                        n++
                        each(it)
                    }
                    else -> js.scalar(nullOk = false)
                }
                js.end()
            }
        } catch (e: JsonScanner.NotJson) {
            return err(ErrorCode.FORMAT, "$label: the answer is not JSON")
        } catch (e: IOException) {
            return err(ErrorCode.STORAGE, "$label: the answer could not be read back")
        }
        return Outcome.Ok(n)
    }

    /** True when the bytes are valid UTF-8 without control characters (tab and line breaks allowed). */
    fun isCleanUtf8(bytes: ByteArray): Boolean {
        val n = bytes.size
        var i = 0
        while (i < n) {
            val b = bytes[i].toInt() and 0xFF
            if (b < 128) {
                if ((b < 32 && b != 9 && b != 10 && b != 13) || b == 127) return false
                i++
                continue
            }
            var lo = 128
            var hi = 191
            val need = when (b) {
                in 194..223 -> {
                    if (b == 194) lo = 160 // U+0080..U+009F are control characters
                    1
                }
                in 224..239 -> {
                    if (b == 224) lo = 160
                    if (b == 237) hi = 159
                    2
                }
                in 240..244 -> {
                    if (b == 240) lo = 144
                    if (b == 244) hi = 143
                    3
                }
                else -> return false
            }
            if (i + need > n - 1) return false
            for (j in 1..need) {
                val c = bytes[i + j].toInt() and 0xFF
                if (j == 1) {
                    if (c < lo || c > hi) return false
                } else if (c < 128 || c > 191) {
                    return false
                }
            }
            i += need + 1
        }
        return true
    }
}

/** Runs `block` with a [JsonScanner] over a saved answer (UTF-8, past a byte order mark). */
internal inline fun <T> File.scanJson(block: (JsonScanner) -> T): T =
    InputStreamReader(FileInputStream(this), Charsets.UTF_8).use { r ->
        val js = JsonScanner(r)
        js.skipBom()
        block(js)
    }

/**
 * Reads JSON text one value at a time, for provider answers too big to hold whole: a 50,000-title
 * list is a 20 MB body and well over 100 MB as one tree. The scanner only finds where each value
 * ends; a row is then parsed on its own by [Model.json], so rows read exactly as they would in a
 * whole answer. Text that isn't JSON throws [NotJson].
 *
 * It reads `input` into a buffer of its own, 16,000 characters at a time, and walks that by index:
 * a reader takes a lock for every call, which was once per character of the answer. A row that
 * lies whole in the buffer becomes its text in one copy.
 */
internal class JsonScanner(private val input: Reader) {
    class NotJson : Exception("not JSON")

    /** Read from `input` and not taken yet: buf[at, end). */
    private val buf = CharArray(BUFFER)
    private var at = 0
    private var end = 0
    private var ended = false

    /** Where the value being kept starts in the buffer, -1 while none is; [kept] holds what came before the buffer. */
    private var from = -1
    private val kept = StringBuilder()
    private var rowsRead = 0

    /** Reads on once buf[at, end) is used up; false at the end of the input. */
    private fun fill(): Boolean {
        if (ended) return false
        if (from >= 0) {
            kept.append(buf, from, end - from)
            from = 0
        }
        var n = 0
        while (n == 0) n = input.read(buf, 0, buf.size)
        at = 0
        end = maxOf(n, 0)
        ended = n < 0
        return !ended
    }

    /** The next character that isn't white space, left unread; -1 at the end. */
    fun peek(): Int {
        while (true) {
            if (at == end && !fill()) return -1
            val c = buf[at]
            if (c != ' ' && c != '\n' && c != '\r' && c != '\t') return c.code
            at++
        }
    }

    fun skipBom() {
        if (peek() == 0xFEFF) at++
    }

    /** Takes `mark` (after white space), else throws. */
    fun take(mark: Char) {
        if (peek() != mark.code) throw NotJson()
        at++
    }

    /**
     * True when another member follows in the object or array `close` ends, with its comma taken;
     * false with `close` taken. `first` is true before the first member.
     */
    fun more(close: Char, first: Boolean): Boolean {
        if (peek() == close.code) {
            at++
            return false
        }
        if (!first) take(',')
        return true
    }

    /** Throws unless only white space is left. */
    fun end() {
        if (peek() >= 0) throw NotJson()
    }

    /** Skips the next value. */
    fun skip() {
        scan(keep = false)
    }

    /** The next value as a tree: one row. */
    fun element(): JsonElement {
        val text = scan(keep = true)
        return try {
            Model.json.parseToJsonElement(text)
        } catch (e: Exception) {
            throw NotJson()
        }
    }

    /** A member name and its colon. */
    fun key(): String {
        if (peek() != '"'.code) throw NotJson()
        val name = (element() as? JsonPrimitive)?.content ?: throw NotJson()
        take(':')
        return name
    }

    /** Runs `each` with the name of every member of the object that comes next; `each` reads or skips the value. */
    inline fun members(each: (String) -> Unit) {
        take('{')
        var first = true
        while (more('}', first)) {
            first = false
            each(key())
        }
    }

    /** Runs `each` for every element of the array that comes next; `each` reads or skips it. */
    inline fun elements(each: () -> Unit) {
        take('[')
        var first = true
        while (more(']', first)) {
            first = false
            each()
        }
    }

    /**
     * Each row of the list that comes next, as `Xt.list` reads one: an array's elements, an
     * object's values ({"0": {...}}), none for null, false, a number or a string. The first `skip`
     * rows are passed over unparsed (a pass that picks up where it stopped). A worker that is
     * interrupted stops between rows.
     */
    inline fun rows(skip: Int = 0, each: (JsonElement) -> Unit) {
        var left = skip
        when (peek()) {
            '['.code -> elements { if (left > 0) left -= passRow() else each(row()) }
            '{'.code -> members { if (left > 0) left -= passRow() else each(row()) }
            else -> scalar()
        }
    }

    fun row(): JsonElement {
        // A cancelled caller interrupts the worker; reading a file does not notice by itself.
        if (++rowsRead % 256 == 0 && Thread.currentThread().isInterrupted) throw InterruptedException()
        return element()
    }

    /** Passes over one row without parsing it; answers 1. */
    fun passRow(): Int {
        if (++rowsRead % 256 == 0 && Thread.currentThread().isInterrupted) throw InterruptedException()
        skip()
        return 1
    }

    /** Reads a value that holds no rows; a bare word is not JSON, nor null unless `nullOk`. */
    fun scalar(nullOk: Boolean = true) {
        val text = scan(keep = true)
        if ((!nullOk || text != "null") && Xt.parseJson(text) == null) throw NotJson()
    }

    /**
     * Reads the next value and answers its text when `keep` asks for it ("" otherwise): a string
     * with its quotes and escapes, a container with everything between its brackets. Containers
     * are only bracket-matched here.
     */
    private fun scan(keep: Boolean): String {
        val first = peek()
        if (first < 0) throw NotJson()
        kept.setLength(0)
        from = if (keep) at else -1
        try {
            if (first == '"'.code) {
                at++
                string()
            } else if (first == '{'.code || first == '['.code) {
                var depth = 0
                while (true) {
                    if (at == end && !fill()) throw NotJson()
                    val c = buf[at++]
                    if (c == '"') {
                        string()
                    } else if (c == '{' || c == '[') {
                        depth++
                    } else if (c == '}' || c == ']') {
                        if (--depth == 0) break
                    }
                }
            } else {
                // A number, true, false or null: up to the next mark or white space.
                var n = 0
                while (at < end || fill()) {
                    val c = buf[at]
                    if (c <= ' ' || c == ',' || c == ':' || c == '}' || c == ']') break
                    at++
                    n++
                }
                if (n == 0) throw NotJson()
            }
            if (!keep) return ""
            return if (kept.isEmpty()) String(buf, from, at - from) else kept.append(buf, from, at - from).toString()
        } finally {
            from = -1
        }
    }

    /** The rest of a string after its opening quote. */
    private fun string() {
        while (true) {
            if (at == end && !fill()) throw NotJson()
            val c = buf[at++]
            if (c == '\\') {
                if (at == end && !fill()) throw NotJson()
                at++
            } else if (c == '"') {
                return
            }
        }
    }

    private companion object {
        const val BUFFER = 16_000
    }
}

/** What the last account call remembered (xt-meta.json). */
@Serializable
internal data class XtMeta(val offset: Long = 0, val formats: List<String> = emptyList())

object XtreamProvider : Provider {
    /**
     * The User-Agent sent to panels when the source names none: some panels refuse generic clients
     * but allow IPTV players.
     */
    const val USER_AGENT = "VLC/3.0.18 LibVLC/3.0.18"

    /** The pause before the one retry of a failed request. Tests set it to 0. */
    internal var retryDelayMs = 1000L

    override val streamUrlIsLocal: Boolean get() = true

    internal class Config(val server: String, val user: String, val pass: String, val ua: String = USER_AGENT)

    internal data class Category(val id: String, val name: String)

    // ---- configuration and addresses -------------------------------------------------------------

    /**
     * A typed server as "scheme://host[:port][/base]", or "" when it isn't a web address: query,
     * fragment and trailing slashes go, and so does a trailing /player_api.php or /get.php.
     * "h:8080/get.php" gives "http://h:8080".
     */
    fun normalizeServer(raw: String): String {
        val origin = parseOrigin(raw) ?: return ""
        val text = raw.trim()
        val sep = text.indexOf("://")
        var rest = if (sep >= 0) text.substring(sep + 3) else text
        for (mark in listOf("?", "#")) {
            val at = rest.indexOf(mark)
            if (at >= 0) rest = rest.substring(0, at)
        }
        val slash = rest.indexOf('/')
        var path = if (slash >= 0) rest.substring(slash).trimEnd('/') else ""
        for (endpoint in listOf("/player_api.php", "/get.php")) {
            if (path.endsWith(endpoint, ignoreCase = true)) {
                path = path.dropLast(endpoint.length).trimEnd('/')
                break
            }
        }
        return origin.toString() + path
    }

    /**
     * The connection settings of a source. The user name is trimmed; the password is sent as typed
     * (providers issue passwords with spaces).
     */
    internal fun config(source: Source): Outcome<Config> {
        val server = normalizeServer(source.server)
        if (server.isEmpty()) return err(ErrorCode.FORMAT, "the server address is not a web address")
        val user = source.username.trim()
        if (user.isEmpty() || source.password.isBlank()) return err(ErrorCode.AUTH, "user name or password missing")
        return Outcome.Ok(Config(server, user, source.password, source.userAgent.trim().ifEmpty { USER_AGENT }))
    }

    /** One credential as a path segment: every byte but A-Z a-z 0-9 ! $ ' ( ) * - . _ ~ as %XX. */
    internal fun encodeSegment(value: String): String {
        val sb = StringBuilder()
        for (byte in value.toByteArray(Charsets.UTF_8)) {
            val b = byte.toInt() and 0xFF
            val c = b.toChar()
            if (c in 'a'..'z' || c in 'A'..'Z' || c in '0'..'9' || c in "!$'()*-._~") sb.append(c) else sb.append('%').append("%02X".format(b))
        }
        return sb.toString()
    }

    /** {server}/player_api.php?username&password[&action][&extra...]. */
    internal fun apiUrl(cfg: Config, action: String, extra: List<Pair<String, String>> = emptyList()): String {
        val params = ArrayList<Pair<String, String>>()
        params.add("username" to cfg.user)
        params.add("password" to cfg.pass)
        if (action.isNotEmpty()) params.add("action" to action)
        params.addAll(extra)
        return cfg.server + "/player_api.php?" + params.joinToString("&") { it.first + "=" + urlEncode(it.second) }
    }

    /** {server}/{path}/{user}/{pass}/{id}.{ext}, path "live", "movie" or "series". */
    internal fun streamPath(cfg: Config, path: String, id: String, ext: String): String =
        "${cfg.server}/$path/${encodeSegment(cfg.user)}/${encodeSegment(cfg.pass)}/${encodeSegment(id)}.$ext"

    /** Catch-up: {server}/timeshift/{user}/{pass}/{minutes}/{YYYY-MM-DD:HH-MM}/{id}.{ext}. */
    internal fun timeshiftUrl(cfg: Config, minutes: Int, stamp: String, id: String, ext: String): String =
        "${cfg.server}/timeshift/${encodeSegment(cfg.user)}/${encodeSegment(cfg.pass)}/${minutes.coerceAtLeast(1)}/$stamp/${encodeSegment(id)}.$ext"

    /**
     * A catch-up start as YYYY-MM-DD:HH-MM on the server's clock (`offsetSec` east of UTC; offsets
     * past 14 hours are treated as 0).
     */
    internal fun catchupStamp(startSec: Long, offsetSec: Long): String {
        val c = Xt.utc(startSec + if (abs(offsetSec) > 14 * 3600) 0 else offsetSec)
        return Xt.utcDate(c.timeInMillis / 1000) + ":" + pad2(c.get(Calendar.HOUR_OF_DAY)) + "-" + pad2(c.get(Calendar.MINUTE))
    }

    /**
     * {server}/xmltv.php?username&password, for the guide when the user turns the account guide on;
     * "" when the source is incomplete.
     */
    fun xmltvUrl(source: Source): String {
        val cfg = config(source).getOrNull() ?: return ""
        return cfg.server + "/xmltv.php?username=" + urlEncode(cfg.user) + "&password=" + urlEncode(cfg.pass)
    }

    /**
     * The extension to ask for: the first of `prefer` the account allows (or `prefer`'s first when
     * it says nothing), else the first format it lists.
     */
    internal fun streamExtension(allowed: List<String>, prefer: List<String>): String {
        val formats = allowed.map { Xt.cleanExt(it) }.filter { it.isNotEmpty() }
        if (formats.isEmpty()) return prefer[0]
        return prefer.firstOrNull { it in formats } ?: formats[0]
    }

    /** Live is asked for as MPEG-TS: ExoPlayer plays it and it is the panel's cheapest output. */
    internal fun liveExtension(allowed: List<String>): String = streamExtension(allowed, listOf("ts", "m3u8"))

    /** Catch-up as on Roku: HLS unless the account allows only other formats. */
    internal fun catchupExtension(allowed: List<String>): String = streamExtension(allowed, listOf("m3u8", "ts"))

    // ---- requests --------------------------------------------------------------------------------

    /**
     * player_api.php with an action ("" is the account) as JSON; null for an empty body. A web page
     * or garbage is a FORMAT error.
     */
    internal fun get(
        env: ProviderEnv,
        cfg: Config,
        action: String,
        extra: List<Pair<String, String>> = emptyList(),
        timeoutMs: Int = 30000,
    ): Outcome<JsonElement?> {
        val opts = HttpOptions(headers = mapOf("Accept" to "application/json, */*"), userAgent = cfg.ua, timeoutMs = timeoutMs)
        val res = request(env.http, apiUrl(cfg, action, extra), opts)
        if (!res.ok) return res.error!!
        return decode(res.body, action.ifEmpty { "account" })
    }

    /** A JSON body: empty is null, a web page or anything unreadable is a FORMAT error. */
    internal fun decode(body: String, label: String): Outcome<JsonElement?> {
        val text = Xt.stripBom(body).trim()
        if (text.isEmpty()) return Outcome.Ok(null)
        if (text.startsWith("<")) return err(ErrorCode.FORMAT, "$label: the server answered with a web page")
        val data = Xt.parseJson(text) ?: return err(ErrorCode.FORMAT, "$label: the answer is not JSON")
        return Outcome.Ok(data)
    }

    /**
     * A GET with one retry after a second for a busy server (5xx) or a dropped connection. A
     * timeout or an unknown host is not retried: it would only wait again.
     */
    internal fun request(http: Http, url: String, opts: HttpOptions): HttpResult = retried { http.get(url, opts) }

    private inline fun retried(fetch: () -> HttpResult): HttpResult {
        val res = fetch()
        if (res.ok || !retryable(res)) return res
        Thread.sleep(retryDelayMs)
        return fetch()
    }

    /**
     * A list answer (get_live_streams, get_vod_streams, get_series) saved to `file`, retried as
     * [request] is. These can hold tens of thousands of rows, so the body is never read as one
     * String; [Xt.forEachRow] reads it back a row at a time.
     */
    private fun fetchList(env: ProviderEnv, cfg: Config, action: String, extra: List<Pair<String, String>>, timeoutMs: Int, file: File): Outcome<Unit> {
        val opts = HttpOptions(headers = mapOf("Accept" to "application/json, */*"), userAgent = cfg.ua, timeoutMs = timeoutMs)
        val url = apiUrl(cfg, action, extra)
        val res = retried { env.http.download(url, file, opts) }
        return if (res.ok) Outcome.Ok(Unit) else res.error!!
    }

    /** Where a list answer waits while it is read; provider calls run one at a time. */
    private fun listFile(cache: Cache, sourceId: String): File = cache.file(sourceId, "xt-list.tmp")

    internal fun retryable(res: HttpResult): Boolean {
        if (res.status >= 500) return true
        val error = res.error ?: return false
        if (res.status > 0 || error.code != ErrorCode.NETWORK) return false
        val message = error.message.lowercase()
        return !message.contains("timed out") && !message.contains("unknownhost")
    }

    /** Errors that stop a whole sync (nothing else would load either). */
    internal fun isFatal(code: ErrorCode): Boolean =
        code == ErrorCode.AUTH || code == ErrorCode.NETWORK || code == ErrorCode.LIMIT || code == ErrorCode.EXPIRED ||
            code == ErrorCode.STORAGE || code == ErrorCode.CANCELLED

    // ---- normalisation ---------------------------------------------------------------------------

    /** The category an entry belongs to: category_id, else the first of category_ids, else "0". */
    internal fun itemCategory(r: JsonObject): String =
        Xt.s(r["category_id"]).ifEmpty { Xt.strings(r["category_ids"]).firstOrNull() ?: "0" }

    /** True when the entry names a category at all. */
    internal fun hasCategory(r: JsonObject): Boolean = Xt.s(r["category_id"]).isNotEmpty() || Xt.strings(r["category_ids"]).isNotEmpty()

    /** True when `categoryId` is the entry's category or one of its category_ids. */
    internal fun inCategory(r: JsonObject, categoryId: String): Boolean =
        Xt.s(r["category_id"]) == categoryId || categoryId in Xt.strings(r["category_ids"])

    /**
     * Categories from get_*_categories in panel order, duplicates and id-less ones dropped, a
     * missing name as "Category {id}".
     */
    internal fun categories(data: JsonElement?): List<Category> {
        val out = LinkedHashMap<String, Category>()
        for (c in Xt.list(data)) {
            if (c !is JsonObject) continue
            val id = Xt.s(c["category_id"])
            if (id.isEmpty() || id in out) continue
            out[id] = Category(id, Xt.s(c["category_name"]).ifEmpty { "Category $id" })
        }
        return out.values.toList()
    }

    /**
     * A Channel from a get_live_streams entry, or null without a stream_id. Archive days are
     * clamped to 366; an archive with no depth counts as one day.
     */
    internal fun liveItem(r: JsonElement?, groupId: String): Channel? {
        if (r !is JsonObject) return null
        val id = Xt.s(r["stream_id"])
        if (id.isEmpty()) return null
        val archive = Xt.b(r["tv_archive"])
        val days = if (archive) Xt.i(r["tv_archive_duration"]).let { if (it <= 0) 1 else it.coerceAtMost(366) } else 0
        return Channel(
            id = id,
            name = Xt.s(r["name"]).ifEmpty { "Channel $id" },
            num = Xt.i(r["num"]).coerceAtLeast(0),
            logo = Xt.firstHttp(r["stream_icon"]),
            groupId = groupId,
            epgId = Xt.s(r["epg_channel_id"]),
            archive = archive,
            archiveDays = days,
        ).withQuality()
    }

    /** A Movie from a get_vod_streams entry, or null without a stream_id. */
    internal fun movieItem(r: JsonElement?, groupId: String): Movie? {
        if (r !is JsonObject) return null
        val id = Xt.s(r["stream_id"])
        if (id.isEmpty()) return null
        val year = Xt.i(r["year"])
        return Movie(
            id = id,
            name = Xt.first(r["name"], r["title"]).ifEmpty { "Movie $id" },
            poster = Xt.firstHttp(r["stream_icon"]).ifEmpty { Xt.firstHttp(r["cover"]) },
            groupId = groupId,
            year = if (year in 1900..2100) year.toString() else "",
            rating = Xt.ratingText(r["rating"], r["rating_5based"]),
            added = Xt.whenSecs(r["added"]),
            ext = Xt.cleanExt(r["container_extension"]),
        )
    }

    /** A Series from a get_series entry, or null without a series_id. */
    internal fun seriesItem(r: JsonElement?, groupId: String): Series? {
        if (r !is JsonObject) return null
        val id = Xt.s(r["series_id"])
        if (id.isEmpty()) return null
        var year = Xt.i(r["year"])
        if (year !in 1900..2100) year = Xt.year(Xt.first(r["releaseDate"], r["release_date"]))
        return Series(
            id = id,
            name = Xt.first(r["name"], r["title"]).ifEmpty { "Series $id" },
            poster = Xt.firstHttp(r["cover"]),
            groupId = groupId,
            year = if (year > 0) year.toString() else "",
            rating = Xt.ratingText(r["rating"], r["rating_5based"]),
            added = Xt.whenSecs(r["last_modified"]),
        )
    }

    private fun item(kind: String, r: JsonElement?, groupId: String): CatalogItem? = when (kind) {
        Kind.LIVE -> liveItem(r, groupId)
        Kind.MOVIE -> movieItem(r, groupId)
        else -> seriesItem(r, groupId)
    }

    private fun categoriesAction(kind: String): String = when (kind) {
        Kind.LIVE -> "get_live_categories"
        Kind.MOVIE -> "get_vod_categories"
        else -> "get_series_categories"
    }

    private fun listAction(kind: String): String = when (kind) {
        Kind.LIVE -> "get_live_streams"
        Kind.MOVIE -> "get_vod_streams"
        else -> "get_series"
    }

    // ---- sync ------------------------------------------------------------------------------------

    /** What the panel answered for one kind, before anything is written. */
    private sealed class Found {
        /** Its categories, as on-demand groups. */
        class Categories(val groups: List<Group>) : Found()

        /** No categories: the kind's whole list, every title under "Uncategorized" (none: an empty kind). */
        class Whole(val items: List<CatalogItem>) : Found()

        /** No answer this time: the kind keeps the rows of the last sync. */
        class Kept(val error: Outcome.Err) : Found()
    }

    /** A kind whose staging waits until every request is made. */
    private class Pending(val kind: String, val found: Found, val lazy: LazyGroups?, val same: Boolean)

    /**
     * The groups a re-sync writes for a kind's categories, and for each the index of the group
     * of the committed catalog whose items it keeps (-1: none).
     */
    private class LazyGroups(val groups: List<Group>, val from: IntArray)

    /**
     * The account check, then the category lists of live, movies and series. A kind the panel
     * doesn't serve keeps its previous rows; auth, network, limit and expired errors stop the sync
     * and keep the old catalog.
     *
     * Nothing is written before the answers are in. When they describe the catalog on disk (the
     * same categories in the same order under the same names, which is most days), the sync ends
     * there: no file is written, the catalog keeps its time, and nothing that watches it (the
     * Streaming index, the background index, the lists on screen) has anything to do again.
     * Otherwise the categories kept keep their items as files (`SyncWriter.carry`), not decoded.
     */
    override fun sync(source: Source, env: ProviderEnv, progress: SyncReporter): Outcome<Counts> {
        val cfg = config(source).orElse { return it }
        progress.report("connect", 0, 0)
        val account = fetchAccount(env, cfg, source.id).orElse { return it }
        if (account.expired) return err(ErrorCode.EXPIRED, "the account has expired")

        val cache = env.cache
        var w: Cache.SyncWriter? = null
        var counts = Counts()
        val pending = ArrayList<Pending>()
        try {
            for (kind in Kind.catalog) {
                val found = find(env, cfg, source.id, kind, progress).orElse {
                    w?.abort()
                    return it
                }
                if (found is Found.Whole && found.items.isNotEmpty()) {
                    // A whole list is too much to hold beside the next kind's: it is staged now.
                    val writer = w ?: cache.beginSync(source.id).also { w = it }
                    writer.putItems(kind, 0, found.items)
                    writer.putGroups(kind, listOf(Group("0", "Uncategorized", found.items.size, kind)))
                    counts = counts.with(kind, found.items.size)
                    continue
                }
                val lazy = (found as? Found.Categories)?.let { keepLazy(cache, source.id, kind, it.groups) }
                val same = when (found) {
                    // Its groups file is what a sync writes when it keeps a kind; one that is missing is written.
                    is Found.Kept -> cache.groups(source.id, kind) != null
                    is Found.Whole -> cache.groups(source.id, kind)?.isEmpty() == true
                    is Found.Categories -> Cache.indexed(kind, lazy!!.groups) == cache.groups(source.id, kind)
                }
                pending.add(Pending(kind, found, lazy, same))
            }
            val kept = pending.mapNotNull { (it.found as? Found.Kept)?.error }
            if (kept.size == Kind.catalog.size) return kept[0]

            val old = cache.meta(source.id)
            for (p in pending) counts = counts.with(p.kind, count(cache, source.id, p, old))
            // The categories kept keep their items, so a kind whose categories are as they were
            // does not need its category pass again. The live pass has no language on its record:
            // it stays done only while every live category shown has its file.
            val sameKinds = pending.filter { it.same }.map { it.kind }
            val liveIndexed = if (old?.liveIndexed == true && Kind.LIVE in sameKinds && liveFetched(env, source.id)) true else null
            val wholeIndexed = old?.wholeIndexed?.filter { kind -> pending.firstOrNull { it.kind == kind }?.let { wholeStands(env, source.id, it) } != false }
            // A catalog that lost its index or its Recently added is written again, which makes them.
            val whole = cache.file(source.id, "search.txt").isFile && cache.file(source.id, "recent.json").isFile
            if (w == null && old?.lazy == true && whole && pending.all { it.same }) {
                // The catalog is as the panel has it. Only its counts can have moved, when the
                // background index has filled categories since the last sync, and the records of
                // the live pass and the whole lists, when they have a category to fetch.
                if (counts != old.counts || liveIndexed != old.liveIndexed || wholeIndexed != old.wholeIndexed) {
                    cache.updateMeta(source.id) { it.copy(counts = counts, liveIndexed = liveIndexed, wholeIndexed = wholeIndexed) }
                }
                return Outcome.Ok(counts)
            }

            val writer = w ?: cache.beginSync(source.id).also { w = it }
            for (p in pending) {
                when (p.found) {
                    is Found.Kept -> writer.keepKind(p.kind)
                    is Found.Whole -> writer.putGroups(p.kind, emptyList())
                    is Found.Categories -> {
                        val lazy = p.lazy!!
                        for (i in lazy.from.indices) if (lazy.from[i] >= 0) writer.carry(p.kind, lazy.from[i], i)
                        writer.putGroups(p.kind, lazy.groups)
                    }
                }
            }
            // The categories kept keep their items, so the whole-list index stays done where that
            // left nothing out, and so does the relay source's matched-category pass: a re-sync
            // does not ask for them again.
            val committed = writer.commit(counts) {
                it.copy(
                    lazy = true,
                    wholeIndexed = wholeIndexed,
                    wholeAt = old?.wholeAt,
                    wholeUnsure = old?.wholeUnsure,
                    matchedIndexed = old?.matchedIndexed,
                    liveIndexed = liveIndexed,
                    seriesIndexed = old?.seriesIndexed.takeIf { Kind.SERIES in sameKinds },
                )
            }
            if (!committed) return err(ErrorCode.STORAGE, "the catalog could not be saved")
            return Outcome.Ok(counts)
        } catch (e: Exception) {
            // A cancel interrupts the row reader: drop what was staged, then let the caller see it.
            w?.abort()
            throw e
        }
    }

    /**
     * The items a kind staged after the requests holds, -1 while unknown. A kept kind counts the
     * items kept, -1 when there were none: a failed refresh with no rows says nothing about what
     * the panel has, and the tab must stay reachable to try again.
     */
    private fun count(cache: Cache, sourceId: String, p: Pending, old: Meta?): Int {
        // Live channels that are as they were keep the count the background index worked out
        // (XtreamIndexer.finishLive): it does not come by again to work it out once more.
        if (p.kind == Kind.LIVE && p.same && old?.liveIndexed == true) return old.counts.live
        return when (p.found) {
            is Found.Kept -> (cache.groups(sourceId, p.kind) ?: emptyList()).sumOf { maxOf(it.count, 0) }.let { if (it == 0) -1 else it }
            is Found.Whole -> 0
            is Found.Categories -> p.lazy!!.groups.let { groups -> if (groups.all { it.count >= 0 }) groups.sumOf { it.count } else -1 }
        }
    }

    /**
     * True when every live category of the committed catalog that the Categories setting shows has
     * its file: the live category pass (XtreamIndexer) would find nothing to ask for. False sends
     * it round again after this sync, as every sync did before one could leave the catalog as it
     * was: for a category whose request failed, and for those the setting shows since the pass.
     */
    private fun liveFetched(env: ProviderEnv, sourceId: String): Boolean {
        val groups = env.cache.groups(sourceId, Kind.LIVE) ?: return true
        val every = env.store.str("groupLanguage") == "all"
        return groups.indices.all { i -> (!every && !isEnglishGroup(groups[i].name)) || env.cache.hasItems(sourceId, Kind.LIVE, i) }
    }

    /**
     * True while a kind's whole list has nothing to bring that the catalog lacks. False once
     * categories are without titles that the list was not found empty for: the panel numbered them
     * anew, or listed none for a day, or the group list on disk did not read. For series and live
     * a few such categories stay with their category pass; movies have none, so one is enough.
     */
    private fun wholeStands(env: ProviderEnv, sourceId: String, p: Pending): Boolean {
        val lazy = p.lazy ?: return p.found !is Found.Kept || env.cache.groups(sourceId, p.kind) != null
        val every = p.kind != Kind.LIVE || env.store.str("groupLanguage") == "all"
        val missing = lazy.groups.indices.count { i -> lazy.from[i] < 0 && lazy.groups[i].wholeEmpty != true && (every || isEnglishGroup(lazy.groups[i].name)) }
        return missing <= if (p.kind == Kind.MOVIE) 0 else PASS_CATEGORIES
    }

    /** Categories without titles that the series and live category passes fetch one by one; past them, the whole list is asked for. */
    private const val PASS_CATEGORIES = 10

    /**
     * Asks the panel for one kind: its categories, or its whole list when it has none. Only an
     * error that stops the whole sync is answered as one.
     */
    private fun find(env: ProviderEnv, cfg: Config, sourceId: String, kind: String, progress: SyncReporter): Outcome<Found> {
        progress.report(kind, 0, 0)
        val cats = when (val res = get(env, cfg, categoriesAction(kind))) {
            is Outcome.Ok -> categories(res.data)
            is Outcome.Err -> {
                if (isFatal(res.code)) return res
                if (!env.cache.groups(sourceId, kind).isNullOrEmpty()) return Outcome.Ok(Found.Kept(res))
                emptyList()
            }
        }
        if (cats.isNotEmpty()) {
            progress.report(kind, 1, 1)
            return Outcome.Ok(Found.Categories(cats.map { Group(it.id, it.name, -1, kind, lazy = true) }))
        }
        return when (val res = wholeItems(env, cfg, sourceId, kind, progress)) {
            is Outcome.Ok -> Outcome.Ok(Found.Whole(res.data))
            is Outcome.Err -> if (isFatal(res.code)) res else Outcome.Ok(Found.Kept(res))
        }
    }

    /**
     * A re-sync keeps the groups already fetched: each new group whose id the committed catalog
     * has items for gets them (and their count) at its new index. A new group whose old one the
     * whole-list pass found empty keeps that mark, so Streaming still tells it from one never
     * fetched. The "Uncategorized" group that [spreadWhole] made for titles outside the panel's
     * categories is kept too. Nothing is read but the groups file and which groups have a file.
     */
    private fun keepLazy(cache: Cache, sourceId: String, kind: String, wanted: List<Group>): LazyGroups {
        val old = cache.groups(sourceId, kind) ?: return LazyGroups(wanted, IntArray(wanted.size) { -1 })
        val byId = HashMap<String, Int>()
        old.forEachIndexed { i, g -> byId[g.id] = i }
        val groups = wanted.toMutableList()
        byId["0"]?.let { at ->
            val g = old[at]
            if (g.name == "Uncategorized" && g.lazy == true && wanted.none { it.id == "0" } && cache.hasItems(sourceId, kind, at)) groups.add(g)
        }
        val from = IntArray(groups.size) { -1 }
        for (i in groups.indices) {
            val j = byId[groups[i].id] ?: continue
            if (!cache.hasItems(sourceId, kind, j)) {
                if (old[j].wholeEmpty == true) groups[i] = groups[i].copy(wholeEmpty = true)
                continue
            }
            from[i] = j
            groups[i] = groups[i].copy(count = old[j].count)
        }
        return LazyGroups(groups, from)
    }

    /**
     * Fetches the items of one on-demand group and writes them into the committed catalog. A panel
     * that ignores category_id sends every entry: they are sorted into all of the kind's groups at
     * once.
     */
    override fun loadGroup(source: Source, kind: String, groupIndex: Int, env: ProviderEnv): Outcome<List<CatalogItem>> {
        val cfg = config(source).orElse { return it }
        val groups = env.cache.groups(source.id, kind)
        if (groups == null || groupIndex !in groups.indices) return err(ErrorCode.NOT_FOUND, "no such group")
        val catId = groups[groupIndex].id
        val action = listAction(kind)
        val file = listFile(env.cache, source.id)
        try {
            fetchList(env, cfg, action, listOf("category_id" to catId), 120000, file).orElse { return it }
            // Mostly entries of other categories: the panel ignored category_id, and the answer
            // is read once more, into every category.
            val items = ownItems(file, kind, catId, action).orElse { return it }
                ?: return spreadWhole(env.cache, source.id, kind, groups, groupIndex, file, action)
            // A category with a count was fetched before and lost its file: search.txt has its lines.
            val saved = if (groups[groupIndex].count >= 0) {
                env.cache.replaceGroups(source.id, kind, listOf(groupIndex)) { items }
            } else {
                env.cache.writeLazyItems(source.id, kind, groupIndex, items)
            }
            if (!saved) return err(ErrorCode.STORAGE, "the category could not be saved")
            return Outcome.Ok(items)
        } finally {
            file.delete()
        }
    }

    /**
     * A category's items from the answer to a request for it, or null when that is mostly entries
     * of other categories. One read: the items are built while the rows are counted. Entries
     * without a category count as its own; duplicate ids keep the first.
     */
    private fun ownItems(file: File, kind: String, catId: String, action: String): Outcome<List<CatalogItem>?> {
        var matching = 0
        var foreign = 0
        val byId = LinkedHashMap<String, CatalogItem>()
        Xt.forEachRow(file, action) { r ->
            if (r is JsonObject) {
                val named = hasCategory(r)
                val own = named && inCategory(r, catId)
                if (own) matching++ else if (named) foreign++
                if (own || !named) {
                    val item = item(kind, r, catId)
                    if (item != null && item.id !in byId) byId[item.id] = item
                }
            }
        }.orElse { return it }
        return Outcome.Ok(if (foreign > matching) null else byId.values.toList())
    }

    /** A category's own answer as items, null when the panel ignores category_id. */
    private fun askCategory(env: ProviderEnv, cfg: Config, sourceId: String, kind: String, catId: String): Outcome<List<CatalogItem>?> {
        val file = listFile(env.cache, sourceId)
        try {
            fetchList(env, cfg, listAction(kind), listOf("category_id" to catId), 120000, file).orElse { return it }
            return ownItems(file, kind, catId, listAction(kind))
        } finally {
            file.delete()
        }
    }

    /**
     * An opened category whose items are old: one request, and the new items in their place when
     * they differ. An answer that is empty or lost most of the category ([looksCut]) leaves it as
     * it is: with nothing else to go by it is as likely a server in trouble. The daily whole list
     * ([indexWhole]) is what a category that really shrank waits for.
     */
    override fun loadAgain(source: Source, kind: String, groupIndex: Int, env: ProviderEnv): Outcome<Int?> {
        val cfg = config(source).orElse { return it }
        val group = env.cache.groups(source.id, kind)?.getOrNull(groupIndex) ?: return err(ErrorCode.NOT_FOUND, "no such group")
        val items = askCategory(env, cfg, source.id, kind, group.id).orElse { return it } ?: return Outcome.Ok(null)
        val kept = if (group.count >= 0) group.count else env.cache.items(source.id, kind, groupIndex)?.size ?: 0
        if (looksCut(kept, items.size) || env.cache.holdsItems(source.id, kind, groupIndex, items)) return Outcome.Ok(null)
        if (!env.cache.replaceGroups(source.id, kind, listOf(groupIndex)) { items }) return err(ErrorCode.STORAGE, "the category could not be saved")
        return Outcome.Ok(items.size)
    }

    /**
     * Refresh: every whole list is due again, and none downloaded before is sorted from. Pressed
     * once more before the first came in, it leaves what is under way alone.
     */
    override fun askListsAgain(source: Source, env: ProviderEnv) {
        val due = Kind.catalog.associateWith { 0L }
        if (env.cache.meta(source.id).let { it == null || it.wholeAt == due }) return
        env.cache.updateMeta(source.id) { it.copy(wholeAt = due) }
        for (kind in Kind.catalog) {
            env.cache.file(source.id, "xt-whole-$kind.json").delete()
            val spill = env.cache.file(source.id, "xt-spill-$kind")
            sortings.remove(spill.path)
            spill.deleteRecursively()
        }
    }

    /**
     * Sorts a whole-list answer into every group of the kind and writes them all. Entries of
     * categories the panel didn't list go to an "Uncategorized" group added at the end, as in a
     * whole-list sync.
     */
    private fun spreadWhole(
        cache: Cache,
        sourceId: String,
        kind: String,
        known: List<Group>,
        groupIndex: Int,
        file: File,
        label: String,
    ): Outcome<List<CatalogItem>> {
        val groups = known.toMutableList()
        val slot = HashMap<String, Int>()
        groups.forEachIndexed { i, g -> slot[g.id] = i }
        val buckets = ArrayList<ArrayList<CatalogItem>>()
        repeat(groups.size) { buckets.add(ArrayList()) }
        val seen = HashSet<String>()
        Xt.forEachRow(file, label) { r ->
            if (r is JsonObject) {
                val gi = slot[itemCategory(r)] ?: slot.getOrPut("0") {
                    groups.add(Group("0", "Uncategorized", -1, kind, index = groups.size, lazy = true))
                    buckets.add(ArrayList())
                    if (!cache.writeText(sourceId, "$kind-groups.json", Model.json.encodeToString(ListSerializer(Group.serializer()), groups))) {
                        return err(ErrorCode.STORAGE, "the categories could not be saved")
                    }
                    groups.size - 1
                }
                val item = item(kind, r, groups[gi].id)
                if (item != null && seen.add(item.id)) buckets[gi].add(item)
            }
        }.orElse { return it }
        // One run: the groups file and Recently added are written once for all of them.
        val writer = cache.lazyWriter(sourceId, kind)
        var saved = true
        for (i in buckets.indices) {
            if (!writer.put(i, buckets[i]) && i == groupIndex) saved = false
        }
        if (!writer.close() || !saved) return err(ErrorCode.STORAGE, "the category could not be saved")
        return Outcome.Ok(buckets[groupIndex])
    }

    /**
     * Where a whole-list pass that gave way stands, by the path of its spill folder: see
     * [indexWhole]. One pass runs at a time; the next may run on another thread.
     */
    private class Sorting(val groups: Long, val listBytes: Long, val listTime: Long) {
        /** Rows of the list that are in the spill files, or belong in none. */
        @Volatile var rows = 0

        /** True once one of them was a title: a list without any is no answer. */
        @Volatile var titles = false

        /** True while every channel among them had its place in the list as its number: see [numbered]. */
        @Volatile var counted = true

        /** Every row is: the list is gone, and the categories are being written. */
        @Volatile var sorted = false

        // Written and read by the one pass that runs, and handed to the next by the volatile fields.

        /** How many rows each category has in its spill file. */
        val placed = HashMap<Int, Int>()

        /** The categories this pass is through with: written, found as they were, or left as they are. */
        val done = HashSet<Int>()

        /** Whether the list can be believed about titles that are gone ([isFull]), once that is known. */
        var full: Boolean? = null

        /** The categories whose spill file holds their own answer by now ([confirm]). */
        val confirmed = HashSet<Int>()
    }

    private val sortings = java.util.concurrent.ConcurrentHashMap<String, Sorting>()

    /**
     * The background index's whole-list pass (XtreamIndexer): the kind's whole list in one
     * request, sorted into the committed catalog's categories (of live categories, those the
     * Categories setting shows).
     *
     * A category without items is written at once with its search lines, as if it had been
     * opened; one the list holds nothing for stays without a file (opening it still asks the
     * provider) and is marked [Group.wholeEmpty] once every category is through, so Streaming
     * can tell "empty" from "never fetched". An interrupted or failed pass marks nothing.
     *
     * A category that has its items is compared with them, and those that differ are written in
     * one commit at the end ([Cache.replaceGroups]); the others keep their files, so whatever
     * is built from the catalog has only the changed ones to do again. What the provider no
     * longer lists goes, but a list is only believed to say so when it is as full as the catalog:
     * - One with over a tenth fewer titles than the categories held (and more than ten), or with
     *   a round thousand of rows, which is what a cap looks like, takes nothing away: new titles
     *   come in, and those it lacks stay behind them. The kind goes on record as
     *   [Meta.wholeUnsure].
     * - A category that would be emptied or lose most of its titles ([looksCut]) by a list that is
     *   full otherwise, or that has fewer in one that is not, is asked for by itself,
     *   [CONFIRM_MAX] of them at most, and its own answer counts (see [confirm]). So a provider
     *   that really dropped a tenth of its titles is followed within some rounds.
     *
     * The list is read a row at a time. Each row becomes its item once, and the item's JSON is
     * appended to the spill file of each of its categories (`xt-spill-{kind}/{groupIndex}`), so
     * the heap holds one category at a time, never the list.
     *
     * An interrupt (the caller gave way) stops the pass between rows, and the next call picks it
     * up instead of starting over:
     * - the downloaded list stays (`xt-whole-{kind}.json`) and is asked for again only when it is
     *   over a day old, older than the catalog (a sync has written it since) or does not read as
     *   JSON, so giving way costs the provider nothing;
     * - the rows already in the spill files are passed over unparsed (the spill is taken up again
     *   only by the process that wrote it and for the same categories: after a restart, or once
     *   the Categories setting has changed the categories to fill, the kept list is sorted from
     *   its first row, and once a sync has changed them the list is asked for again);
     * - a category the pass is through with is passed over; after a restart it is compared
     *   once more, and found as it is.
     * A pass that fails starts clean the next time.
     */
    override fun indexWhole(source: Source, kind: String, env: ProviderEnv): Outcome<Int> {
        val cfg = config(source).orElse { return it }
        val cache = env.cache
        var groups = cache.groups(source.id, kind) ?: return err(ErrorCode.NOT_FOUND, "no catalog")
        val action = listAction(kind)
        val list = cache.file(source.id, "xt-whole-$kind.json")
        val download = cache.file(source.id, "xt-whole-$kind.tmp")
        val spill = cache.file(source.id, "xt-spill-$kind")
        val writer = cache.lazyWriter(source.id, kind)
        var keep = false
        try {
            // A run that was cut off between two of its flushes left files without their counts.
            groups.forEachIndexed { i, g -> if (g.count < 0 && cache.hasItems(source.id, kind, i)) writer.adopt(i) }
            if (!writer.close()) return err(ErrorCode.STORAGE, "the categories could not be saved")
            groups = cache.groups(source.id, kind) ?: return err(ErrorCode.NOT_FOUND, "no catalog")
            // Live channels come in for the categories the Categories setting shows, which are the
            // ones the category pass fetched before there was a live list: the guide keeps
            // listings for every channel on disk, and would read and keep them for the hidden
            // ones too. A hidden category is still fetched when it is opened.
            val every = kind != Kind.LIVE || env.store.str("groupLanguage") == "all"
            val shown = BooleanArray(groups.size) { every || isEnglishGroup(groups[it].name) }
            val slot = HashMap<String, Int>()
            // Not the group of titles outside the panel's categories ([spreadWhole]), which no row
            // names, nor that of a kind without categories, which every sync writes itself.
            groups.forEachIndexed { i, g -> if (shown[i] && g.lazy == true && !(g.id == "0" && g.name == "Uncategorized")) slot.putIfAbsent(g.id, i) }
            if (slot.isEmpty()) return Outcome.Ok(0)

            // The categories and which of them are filled: a pass is taken up only for those it
            // was sorting into. One that is shown since (the panel renamed it, the setting
            // changed) would get the rest of the list and none of the rows passed over.
            val key = Fnv64().also { h -> groups.forEachIndexed { i, g -> h.field(g.id).field(shown[i]) } }.value
            var state = sortings[spill.path]?.takeIf {
                it.groups == key && spill.isDirectory && (it.sorted || (list.length() == it.listBytes && list.lastModified() == it.listTime))
            }
            if (state == null) {
                sortings.remove(spill.path)
                spill.deleteRecursively()
                // The one folder every kind was sorted into before: a pass of that version that
                // was killed left it behind, and nothing else would take it away.
                cache.file(source.id, "xt-spill").deleteRecursively()
                // A kept list serves while no sync has written the catalog since it came in. One
                // from before that sync knows nothing of a category it brought: the category
                // would be marked as holding nothing, and no later pass comes for it.
                val written = (cache.meta(source.id)?.syncedAt ?: 0) * 1000
                if (!list.isFile || list.lastModified() < written || System.currentTimeMillis() - list.lastModified() !in 0..WHOLE_KEEP_MS) {
                    fetchList(env, cfg, action, emptyList(), WHOLE_TIMEOUT_MS, download).orElse { return it }
                    list.delete()
                    if (!download.renameTo(list)) return err(ErrorCode.STORAGE, "the list could not be kept")
                }
                // From here on what is on disk is worth keeping when the pass gives way.
                keep = true
                if (!spill.mkdirs()) return err(ErrorCode.STORAGE, "no room to sort the list")
                state = Sorting(key, list.length(), list.lastModified())
                sortings[spill.path] = state
            }
            keep = true
            if (!state.sorted) sortWhole(kind, groups, slot, list, spill, state, action).orElse { failed ->
                keep = false
                return failed
            }

            var written = 0
            val empty = ArrayList<Int>()
            val held = ArrayList<Int>()
            for (gi in slot.values.toSortedSet()) {
                if (Thread.currentThread().isInterrupted) throw InterruptedException()
                if (gi in state.done) continue
                val f = File(spill, "$gi")
                if (cache.hasItems(source.id, kind, gi)) {
                    held.add(gi)
                } else if (!f.isFile) {
                    empty.add(gi)
                } else {
                    if (!writer.put(gi, sortedItems(kind, f, state))) {
                        keep = false
                        return err(ErrorCode.STORAGE, "the category could not be saved")
                    }
                    state.done.add(gi)
                    f.delete()
                    written++
                }
            }
            if (!writer.close()) {
                keep = false
                return err(ErrorCode.STORAGE, "the categories could not be saved")
            }

            val full = state.full ?: isFull(state, groups, held).also { state.full = it }
            confirm(env, cfg, source.id, kind, groups, held, full, spill, state)
            fun items(gi: Int): List<CatalogItem> {
                val listed = sortedItems(kind, File(spill, "$gi"), state)
                return if (full || gi in state.confirmed) listed else withLost(cache.items(source.id, kind, gi), listed)
            }
            val changed = ArrayList<Int>()
            for (gi in held) {
                if (Thread.currentThread().isInterrupted) throw InterruptedException()
                if (gi in state.done) continue
                if (cache.holdsItems(source.id, kind, gi, items(gi))) {
                    state.done.add(gi)
                    File(spill, "$gi").delete()
                } else {
                    changed.add(gi)
                }
            }
            if (changed.isNotEmpty()) {
                val saved = cache.replaceGroups(source.id, kind, changed) { gi ->
                    if (Thread.currentThread().isInterrupted) throw InterruptedException()
                    items(gi)
                }
                if (!saved) {
                    keep = false
                    return err(ErrorCode.STORAGE, "the categories could not be saved")
                }
            }
            if (full == (kind in cache.meta(source.id)?.wholeUnsure.orEmpty())) {
                cache.updateMeta(source.id) { it.copy(wholeUnsure = if (full) it.wholeUnsure.orEmpty() - kind else it.wholeUnsure.orEmpty() + kind) }
            }
            keep = false
            // Only a missing groups file makes this fail; those categories then read as never
            // fetched, which is what they looked like before the mark existed.
            if (empty.isNotEmpty()) cache.markWholeEmpty(source.id, kind, empty)
            return Outcome.Ok(written + changed.size)
        } catch (e: InterruptedException) {
            throw e
        } catch (e: Exception) {
            // A spill file that does not read back, a disk that is full: nothing of it is trusted.
            keep = false
            throw e
        } finally {
            writer.close()
            download.delete()
            if (!keep) {
                sortings.remove(spill.path)
                list.delete()
                spill.deleteRecursively()
            }
        }
    }

    /** A category's items as the list has them. Duplicate ids keep the first, as in a category's own answer. */
    private fun sortedItems(kind: String, f: File, state: Sorting): List<CatalogItem> {
        val byId = LinkedHashMap<String, CatalogItem>()
        if (f.isFile) f.forEachLine { line -> spilled(kind, line).let { byId.putIfAbsent(it.id, it) } }
        return numbered(byId.values.toList(), state.counted)
    }

    /** True when the list can be believed about what the provider no longer has: see [indexWhole]. */
    private fun isFull(state: Sorting, groups: List<Group>, held: Collection<Int>): Boolean {
        val had = held.sumOf { groups[it].count.coerceAtLeast(0) }
        val has = held.sumOf { state.placed[it] ?: 0 }
        return state.rows % 1000 != 0 && had - has <= maxOf(10, had / 10)
    }

    /** `listed` and behind it what `old` has and it lacks; an old list that does not read has nothing to keep. */
    private fun withLost(old: List<CatalogItem>?, listed: List<CatalogItem>): List<CatalogItem> {
        val ids = listed.mapTo(HashSet()) { it.id }
        return listed + old.orEmpty().filter { it.id !in ids }
    }

    /**
     * Asks for the categories by themselves whose titles the list says are gone: those a full
     * list would empty or cut down, and those with fewer in one that is not full. Each answer
     * takes the place of the list's rows. Without one to go by (it failed, there are too many, it
     * is empty where the list was not, or it is cut down itself and no full list says the same)
     * a category stays as it is under a full list, and loses nothing under another.
     */
    private fun confirm(env: ProviderEnv, cfg: Config, sourceId: String, kind: String, groups: List<Group>, held: List<Int>, full: Boolean, spill: File, state: Sorting) {
        val doubtful = held.filter { gi ->
            val had = groups[gi].count
            val has = state.placed[gi] ?: 0
            gi !in state.done && gi !in state.confirmed && if (full) looksCut(had, has) else has < had
        }
        var answers = true
        for ((n, gi) in doubtful.withIndex()) {
            val out = if (answers && n < CONFIRM_MAX) askCategory(env, cfg, sourceId, kind, groups[gi].id) else null
            if (Thread.currentThread().isInterrupted) throw InterruptedException()
            if (out is Outcome.Err) answers = false
            val own = out?.getOrNull()
            if (own == null || (if (full) own.isEmpty() && (state.placed[gi] ?: 0) > 0 else looksCut(groups[gi].count, own.size))) {
                if (full) state.done.add(gi)
                continue
            }
            File(spill, "$gi").bufferedWriter().use { w -> for (item in own) w.append(encoded(item)).append('\n') }
            state.placed[gi] = own.size
            state.confirmed.add(gi)
        }
    }

    /**
     * Sorts the rows of the kept list from row `state.rows` on into the spill files of their
     * categories. `state.rows` moves only once the rows it counts are in the files, so a pass
     * that is interrupted loses the rows it held in memory (4 MB of them at most) and reads
     * those again, never one too few.
     */
    private fun sortWhole(kind: String, groups: List<Group>, slot: Map<String, Int>, list: File, spill: File, state: Sorting, action: String): Outcome<Unit> {
        val staged = HashMap<Int, StringBuilder>()
        val placed = HashMap<Int, Int>()
        var chars = 0
        var read = state.rows
        var titles = state.titles
        var counted = state.counted
        val id = if (kind == Kind.SERIES) "series_id" else "stream_id"
        fun flush() {
            for ((gi, rows) in staged) FileOutputStream(File(spill, "$gi"), true).bufferedWriter().use { it.append(rows) }
            staged.clear()
            chars = 0
            for ((gi, n) in placed) state.placed.merge(gi, n, Int::plus)
            placed.clear()
            state.titles = titles
            state.counted = counted
            state.rows = read
        }
        Xt.forEachRow(list, action, skip = state.rows) { r ->
            if (Thread.currentThread().isInterrupted) throw InterruptedException()
            read++
            if (r is JsonObject && Xt.s(r[id]).isNotEmpty()) {
                titles = true
                if (kind == Kind.LIVE && Xt.i(r["num"]) != read) counted = false
                for (catId in (listOf(Xt.s(r["category_id"])) + Xt.strings(r["category_ids"])).distinct()) {
                    val gi = slot[catId] ?: continue
                    val item = item(kind, r, groups[gi].id) ?: break
                    val text = encoded(item)
                    staged.getOrPut(gi) { StringBuilder() }.append(text).append('\n')
                    placed.merge(gi, 1, Int::plus)
                    chars += text.length + 1
                }
                if (chars >= SPILL_CHARS) flush()
            }
        }.orElse { return it }
        flush()
        // An account with categories has titles: `[]`, or an object that is no list, is a server
        // in trouble, and must not pass for a list that was sorted in.
        if (!state.titles) return err(ErrorCode.FORMAT, "$action: the list holds no titles")
        state.sorted = true
        list.delete()
        return Outcome.Ok(Unit)
    }

    /** An item as a line of a spill file. */
    private fun encoded(item: CatalogItem): String = when (item) {
        is Channel -> Model.json.encodeToString(Channel.serializer(), item)
        is Movie -> Model.json.encodeToString(Movie.serializer(), item)
        is Series -> Model.json.encodeToString(Series.serializer(), item)
    }

    /** An item as [encoded] wrote it to a spill file. */
    private fun spilled(kind: String, line: String): CatalogItem = when (kind) {
        Kind.LIVE -> Model.json.decodeFromString(Channel.serializer(), line)
        Kind.MOVIE -> Model.json.decodeFromString(Movie.serializer(), line)
        else -> Model.json.decodeFromString(Series.serializer(), line)
    }

    /**
     * A category's channels with the numbers its own answer would give them. Panels number the
     * channels of an answer 1, 2, 3 as they write it, so in the whole list a channel's `num` is
     * its place in the whole list, and in a category's answer its place in the category. Live TV
     * and the guide show that number, and it must not depend on which of the two requests brought
     * the channel in: when every channel of the list had its place as its number (`counted`), a
     * channel's number becomes its place in its category. Otherwise the numbers are the panel's
     * own and all stay, those that happen to match their place too.
     */
    private fun numbered(items: List<CatalogItem>, counted: Boolean): List<CatalogItem> =
        if (!counted) items else items.mapIndexed { i, it -> if (it is Channel) it.copy(num = i + 1) else it }

    /** The whole-list download's time limit: 76 MB of movies at 0.13 MB/s. */
    private const val WHOLE_TIMEOUT_MS = 600000

    /** How long a downloaded whole list is sorted from before it is asked for again: a day. */
    private const val WHOLE_KEEP_MS = 24 * 3600 * 1000L

    /** The most categories a pass asks for by themselves because the whole list would empty them. */
    private const val CONFIRM_MAX = 20

    /** Rows held before they go to the spill files: about 4 MB of heap. */
    private const val SPILL_CHARS = 2 shl 20

    /**
     * The whole list of a kind in one request, for a panel that has no categories for it: every
     * title goes under "Uncategorized". The answer is read a row at a time; the row count is
     * unknown until the end, so progress has no total before it.
     */
    private fun wholeItems(env: ProviderEnv, cfg: Config, sourceId: String, kind: String, progress: SyncReporter): Outcome<List<CatalogItem>> {
        val action = listAction(kind)
        val file = listFile(env.cache, sourceId)
        try {
            fetchList(env, cfg, action, emptyList(), 300000, file).orElse { return it }
            val items = ArrayList<CatalogItem>()
            val seen = HashSet<String>()
            var j = 0
            val rows = Xt.forEachRow(file, action) { r ->
                // No category list to check against: every entry goes under "0".
                val item = item(kind, r, "0")
                if (item != null && seen.add(item.id)) items.add(item)
                if (j % 500 == 499) progress.report(kind, j + 1, 0)
                j++
            }.orElse { return it }
            progress.report(kind, rows, rows)
            return Outcome.Ok(items)
        } finally {
            file.delete()
        }
    }

    /**
     * Carries a kind the panel didn't answer this time over from the last sync. Answers the items
     * kept, -1 when there were none: a failed refresh with no rows says nothing about what the
     * panel has, and the tab must stay reachable to try again.
     */
    internal fun keepKind(w: Cache.SyncWriter, kind: String): Int = w.keepKind(kind).let { if (it == 0) -1 else it }

    // ---- account and server clock ----------------------------------------------------------------

    internal class AccountState(val info: Account, val expired: Boolean)

    /**
     * player_api.php without an action, after the auth check; remembers the server clock offset
     * and the output formats in xt-meta.json.
     */
    internal fun fetchAccount(env: ProviderEnv, cfg: Config, sourceId: String): Outcome<AccountState> {
        val acc = get(env, cfg, "", timeoutMs = 20000).orElse { return it }.obj()
        val ui = acc["user_info"] as? JsonObject ?: return err(ErrorCode.FORMAT, "no Xtream account details")
        val auth = ui["auth"]
        if (auth != null && auth !is JsonNull && !Xt.b(auth)) return err(ErrorCode.AUTH, "the panel refused the user name or password")
        val lowered = Xt.s(ui["status"]).lowercase()
        if (lowered == "banned" || lowered == "disabled") return err(ErrorCode.AUTH, "the account is $lowered")
        val si = acc["server_info"].obj()
        val meta = XtMeta(serverOffset(si["timestamp_now"], si["time_now"]), Xt.strings(ui["allowed_output_formats"]).map { it.lowercase() })
        // Written when it changed: a sync that finds the account as it was writes no file at all.
        val text = Model.json.encodeToString(XtMeta.serializer(), meta)
        if (env.cache.readText(sourceId, "xt-meta.json") != text) env.cache.writeText(sourceId, "xt-meta.json", text)
        val expires = Xt.secs(ui["exp_date"])
        val info = Account(
            status = Xt.s(ui["status"]).ifEmpty { "Active" },
            expires = expires,
            maxConnections = Xt.i(ui["max_connections"]).coerceAtLeast(0),
            activeConnections = Xt.i(ui["active_cons"]).coerceAtLeast(0),
        )
        return Outcome.Ok(AccountState(info, lowered == "expired" || (expires > 0 && expires < nowSec())))
    }

    /**
     * Server local time minus UTC in seconds, rounded to 15 minutes, from server_info.timestamp_now
     * and time_now; 0 when either is missing or the result is past 14 hours.
     */
    internal fun serverOffset(timestampNow: JsonElement?, timeNow: JsonElement?): Long {
        val ts = Xt.secs(timestampNow)
        val wall = Xt.parseDate(timeNow)
        if (ts <= 0 || wall <= 0) return 0
        val diff = wall - ts
        if (abs(diff) > 15 * 3600) return 0
        val quarters = floor(abs(diff) / 900.0 + 0.5).toLong()
        val rounded = (if (diff < 0) -quarters else quarters) * 900
        return if (abs(rounded) > 14 * 3600) 0 else rounded
    }

    /** What the last account call remembered (offset 0 and no formats when unknown). */
    internal fun meta(cache: Cache, sourceId: String): XtMeta = try {
        Model.json.decodeFromString(XtMeta.serializer(), cache.readText(sourceId, "xt-meta.json"))
    } catch (e: Exception) {
        XtMeta()
    }

    override fun account(source: Source, env: ProviderEnv): Outcome<Account?> {
        val cfg = config(source).orElse { return it }
        return fetchAccount(env, cfg, source.id).map { it.info }
    }

    // ---- details ---------------------------------------------------------------------------------

    /**
     * Movie details (get_vod_info), with `ext` and `poster` when the panel names them: a movie item
     * without an extension plays with `info.ext`.
     */
    override fun movieInfo(source: Source, id: String, env: ProviderEnv): Outcome<MovieInfo> {
        val cfg = config(source).orElse { return it }
        return buildMovieInfo(get(env, cfg, "get_vod_info", listOf("vod_id" to id)).orElse { return it })
    }

    /** MovieInfo from a get_vod_info answer ({ info, movie_data }; either may be [] or missing). */
    internal fun buildMovieInfo(data: JsonElement?): Outcome<MovieInfo> {
        val raw = data.obj()
        val info = raw["info"].obj()
        val md = raw["movie_data"].obj()
        if (info.isEmpty() && md.isEmpty()) return err(ErrorCode.NOT_FOUND, "the panel no longer offers this movie")
        val year = Xt.year(Xt.first(info["releasedate"], info["releaseDate"], info["release_date"]))
        return Outcome.Ok(
            MovieInfo(
                plot = Xt.first(info["plot"], info["description"]),
                cast = Xt.nameList(Xt.first(info["actors"], info["cast"]), 30),
                director = Xt.s(info["director"]),
                genre = Xt.genres(Xt.s(info["genre"])),
                backdrop = Xt.firstHttp(info["backdrop_path"]),
                duration = Xt.i(info["duration_secs"]).takeIf { it > 0 } ?: Xt.duration(Xt.s(info["duration"])),
                rating = Xt.ratingText(info["rating"]),
                year = if (year > 0) year.toString() else "",
                ext = Xt.cleanExt(md["container_extension"]),
                poster = Xt.firstHttp(info["cover_big"]).ifEmpty { Xt.firstHttp(info["movie_image"]) },
                name = Xt.first(md["name"], info["name"]),
            ),
        )
    }

    /** Series details (get_series_info); episodes carry `ext`. */
    override fun seriesInfo(source: Source, id: String, env: ProviderEnv): Outcome<SeriesInfo> {
        val cfg = config(source).orElse { return it }
        return buildSeriesInfo(get(env, cfg, "get_series_info", listOf("series_id" to id)).orElse { return it })
    }

    private class SeasonParts(val key: Int, val episodes: List<JsonElement>)

    /**
     * SeriesInfo from a get_series_info answer. `episodes` is { "1": [...] }, [[...], [...]], a flat
     * list or nothing; an episode without an id is dropped, duplicates keep the first.
     */
    internal fun buildSeriesInfo(data: JsonElement?): Outcome<SeriesInfo> {
        val raw = data.obj()
        val info = raw["info"].obj()
        val episodesBySeason = LinkedHashMap<Int, ArrayList<Episode>>()
        val seen = HashSet<String>()
        for (part in seasonParts(raw["episodes"])) {
            var idx = 0
            for (ep in part.episodes) {
                if (ep !is JsonObject) continue
                val epId = Xt.s(ep["id"])
                if (epId.isNotEmpty() && seen.add(epId)) {
                    // The panel's season key, else the episode's own season, else 1.
                    var seasonNum = part.key
                    if (seasonNum < 0) seasonNum = if (Xt.s(ep["season"]).isNotEmpty()) Xt.i(ep["season"]) else 1
                    if (seasonNum < 0) seasonNum = 0
                    val num = if (Xt.s(ep["episode_num"]).isNotEmpty()) Xt.i(ep["episode_num"]) else idx + 1
                    val epInfo = ep["info"].obj()
                    episodesBySeason.getOrPut(seasonNum) { ArrayList() }.add(
                        Episode(
                            id = epId,
                            num = num,
                            title = Xt.s(ep["title"]).ifEmpty { "Episode $num" },
                            plot = Xt.s(epInfo["plot"]),
                            still = Xt.firstHttp(epInfo["movie_image"]),
                            duration = Xt.i(epInfo["duration_secs"]).takeIf { it > 0 } ?: Xt.duration(Xt.s(epInfo["duration"])),
                            ext = Xt.cleanExt(ep["container_extension"]),
                        ),
                    )
                }
                idx++
            }
        }
        if (info.isEmpty() && episodesBySeason.isEmpty()) return err(ErrorCode.NOT_FOUND, "the panel no longer offers this series")
        val names = HashMap<Int, String>()
        for (s in Xt.list(raw["seasons"])) {
            if (s !is JsonObject) continue
            val name = Xt.s(s["name"])
            if (name.isNotEmpty()) names[Xt.i(s["season_number"])] = name
        }
        val seasons = episodesBySeason.keys.sorted().map { num ->
            Season(num, names[num] ?: "Season $num", episodesBySeason.getValue(num).sortedBy { it.num })
        }
        val year = Xt.year(Xt.first(info["releaseDate"], info["release_date"]))
        return Outcome.Ok(
            SeriesInfo(
                plot = Xt.s(info["plot"]),
                cast = Xt.nameList(Xt.s(info["cast"]), 30),
                genre = Xt.genres(Xt.s(info["genre"])),
                backdrop = Xt.firstHttp(info["backdrop_path"]),
                year = if (year > 0) year.toString() else "",
                rating = Xt.ratingText(info["rating"], info["rating_5based"]),
                seasons = seasons,
                // Kept with the details: a series the catalog no longer lists is rebuilt from them.
                name = Xt.s(info["name"]),
                poster = Xt.firstHttp(info["cover"]),
                v = 1,
            ),
        )
    }

    /** The episode lists of a get_series_info answer; `key` is -1 when the panel didn't key them by season. */
    private fun seasonParts(v: JsonElement?): List<SeasonParts> = when (v) {
        is JsonObject -> v.map { (k, list) -> SeasonParts(if (Xt.isDigits(k.trim())) k.trim().toIntOrNull() ?: -1 else -1, Xt.list(list)) }
        is JsonArray -> v.map { x ->
            val isEpisode = x is JsonObject && (Xt.s(x["id"]).isNotEmpty() || Xt.s(x["episode_num"]).isNotEmpty())
            SeasonParts(-1, if (isEpisode) listOf(x) else Xt.list(x))
        }
        else -> emptyList()
    }

    // ---- playback --------------------------------------------------------------------------------

    /**
     * Built without a request: live asks for .ts, catch-up for .m3u8 (each unless the account
     * allows only other formats), movies and episodes use their container extension (mp4 when
     * unknown).
     */
    override fun streamUrl(source: Source, request: StreamRequest, env: ProviderEnv): Outcome<StreamAddress> {
        val cfg = config(source).orElse { return it }
        val item = request.item
        if (item.id.isEmpty()) return err(ErrorCode.NOT_FOUND, "no stream id")
        val url = when (request.kind) {
            Kind.LIVE -> {
                val meta = meta(env.cache, source.id)
                val start = request.start ?: 0
                if (start > 0) {
                    val minutes = catchupMinutes(item as? Channel, start, request.duration ?: 0, nowSec()).orElse { return it }
                    timeshiftUrl(cfg, minutes, catchupStamp(start, meta.offset), item.id, catchupExtension(meta.formats))
                } else {
                    streamPath(cfg, "live", item.id, liveExtension(meta.formats))
                }
            }
            Kind.MOVIE, Kind.EPISODE -> {
                val ext = Xt.cleanExt((item as? Movie)?.ext ?: (item as? Episode)?.ext ?: "").ifEmpty { "mp4" }
                streamPath(cfg, if (request.kind == Kind.EPISODE) "series" else "movie", item.id, ext)
            }
            else -> return err(ErrorCode.UNSUPPORTED, "unknown stream kind")
        }
        val ua = source.userAgent.trim()
        return Outcome.Ok(StreamAddress(url, streamFormat(url), if (ua.isEmpty()) null else StreamHeaders(userAgent = ua)))
    }

    /**
     * Whether a catch-up can be asked for: the channel archives, the programme has started, it lies
     * inside the archive window and has a length. Answers the length in minutes.
     */
    internal fun catchupMinutes(channel: Channel?, start: Long, duration: Int, nowSec: Long): Outcome<Int> {
        val days = (channel?.archiveDays ?: 0).coerceAtMost(366)
        if (channel == null || !channel.archive || days <= 0) return err(ErrorCode.UNSUPPORTED, "this channel has no catch-up")
        if (start > nowSec + 60) return err(ErrorCode.NOT_FOUND, "that programme has not aired yet")
        if (start < nowSec - days * 86400L) return err(ErrorCode.NOT_FOUND, "that programme is older than the catch-up window")
        if (duration <= 0) return err(ErrorCode.FORMAT, "catch-up needs the programme length")
        return Outcome.Ok(floor(duration / 60.0 + 0.5).toInt().coerceIn(1, 10080))
    }

    // ---- guide -----------------------------------------------------------------------------------

    /**
     * What the guide caches for a channel: the full listing from get_simple_data_table, kept to the
     * guide window (now - 1 day .. now + 3 days), else the short EPG when the table is empty or the
     * panel can't answer it (an HTML page, an unknown action). Account and connection errors are
     * answered as they are: the short EPG would fail the same way.
     */
    override fun shortEpg(source: Source, channel: Channel, env: ProviderEnv): Outcome<List<Programme>> {
        val rows = when (val res = dataTable(source, channel, env)) {
            is Outcome.Ok -> window(res.data, nowSec())
            is Outcome.Err -> if (isFatal(res.code)) return res else emptyList()
        }
        return if (rows.isEmpty()) shortListing(source, channel, env) else Outcome.Ok(rows)
    }

    /** The panel's now and next (get_short_epg, four programmes). */
    fun shortListing(source: Source, channel: Channel, env: ProviderEnv): Outcome<List<Programme>> =
        listings(source, channel, env, "get_short_epg", 4)

    /** The channel's whole listing, its archive included (get_simple_data_table). */
    fun dataTable(source: Source, channel: Channel, env: ProviderEnv): Outcome<List<Programme>> =
        listings(source, channel, env, "get_simple_data_table", 5000)

    /** Programmes that overlap now - 1 day .. now + 3 days (the guide's window). */
    internal fun window(programmes: List<Programme>, nowSec: Long): List<Programme> =
        programmes.filter { it.stop > nowSec - 86400 && it.start < nowSec + 3 * 86400 }

    private fun listings(source: Source, channel: Channel, env: ProviderEnv, action: String, limit: Int): Outcome<List<Programme>> {
        val cfg = config(source).orElse { return it }
        if (channel.id.isEmpty()) return Outcome.Ok(emptyList())
        val extra = ArrayList<Pair<String, String>>()
        extra.add("stream_id" to channel.id)
        if (action == "get_short_epg") extra.add("limit" to limit.toString())
        val data = get(env, cfg, action, extra).orElse { return it }
        return Outcome.Ok(mapEpg(data.obj()["epg_listings"], meta(env.cache, source.id).offset, limit))
    }

    /**
     * Programmes from epg_listings: Unix times (start_timestamp / stop_timestamp, else the server's
     * local start / end text moved by `offsetSec`), base64 titles and descriptions decoded, empty or
     * backwards slots and untitled ones dropped, sorted, one per start, at most `limit`.
     */
    internal fun mapEpg(listings: JsonElement?, offsetSec: Long, limit: Int): List<Programme> {
        val out = LinkedHashMap<Long, Programme>()
        for (l in Xt.list(listings)) {
            if (l !is JsonObject) continue
            val start = epgTime(l["start_timestamp"], l["start"], offsetSec)
            var stop = epgTime(l["stop_timestamp"], null, offsetSec)
            if (stop <= 0) stop = epgTime(l["end_timestamp"], l["end"], offsetSec)
            val title = Xt.b64Text(l["title"])
            if (start > 0 && stop > start && title.isNotEmpty() && start !in out) {
                out[start] = Programme(start, stop, title, Xt.b64Text(l["description"]))
            }
        }
        return out.values.sortedBy { it.start }.take(limit)
    }

    private fun epgTime(stamp: JsonElement?, localText: JsonElement?, offsetSec: Long): Long {
        val t = Xt.secs(stamp)
        if (t > 0) return t
        val wall = Xt.parseDate(localText)
        return if (wall <= 0) 0 else wall - offsetSec
    }
}
