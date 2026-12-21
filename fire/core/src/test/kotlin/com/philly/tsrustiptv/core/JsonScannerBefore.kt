// The row scanner of Xtream.kt as it was before it got a buffer of its own, copied line for line
// (it asks its reader for one character per call). JsonScannerTest reads the same answers with
// both and expects the same rows, the same refusals and the same end.
package com.philly.tsrustiptv.core

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive
import java.io.Reader

internal class JsonScannerBefore(private val input: Reader) {
    /** A character read but not taken, -2 when there is none. */
    private var ahead = -2
    private var rowsRead = 0

    private fun read(): Int {
        val c = ahead
        if (c != -2) {
            ahead = -2
            return c
        }
        return input.read()
    }

    /** The next character that isn't white space, left unread; -1 at the end. */
    fun peek(): Int {
        while (true) {
            val c = read()
            if (c == ' '.code || c == '\n'.code || c == '\r'.code || c == '\t'.code) continue
            ahead = c
            return c
        }
    }

    fun skipBom() {
        if (peek() == 0xFEFF) ahead = -2
    }

    /** Takes `mark` (after white space), else throws. */
    fun take(mark: Char) {
        if (peek() != mark.code) throw JsonScanner.NotJson()
        ahead = -2
    }

    /**
     * True when another member follows in the object or array `close` ends, with its comma taken;
     * false with `close` taken. `first` is true before the first member.
     */
    fun more(close: Char, first: Boolean): Boolean {
        if (peek() == close.code) {
            ahead = -2
            return false
        }
        if (!first) take(',')
        return true
    }

    /** Throws unless only white space is left. */
    fun end() {
        if (peek() >= 0) throw JsonScanner.NotJson()
    }

    /** Skips the next value. */
    fun skip() = scan(null)

    /** The next value as a tree: one row. */
    fun element(): JsonElement {
        val text = StringBuilder().also { scan(it) }.toString()
        return try {
            Model.json.parseToJsonElement(text)
        } catch (e: Exception) {
            throw JsonScanner.NotJson()
        }
    }

    /** A member name and its colon. */
    fun key(): String {
        if (peek() != '"'.code) throw JsonScanner.NotJson()
        val name = (element() as? JsonPrimitive)?.content ?: throw JsonScanner.NotJson()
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
     * object's values ({"0": {...}}), none for null, false, a number or a string. A worker that is
     * interrupted stops between rows.
     */
    inline fun rows(each: (JsonElement) -> Unit) {
        when (peek()) {
            '['.code -> elements { each(row()) }
            '{'.code -> members { each(row()) }
            else -> scalar()
        }
    }

    fun row(): JsonElement {
        // A cancelled caller interrupts the worker; reading a file does not notice by itself.
        if (++rowsRead % 256 == 0 && Thread.currentThread().isInterrupted) throw InterruptedException()
        return element()
    }

    /** Reads a value that holds no rows; a bare word is not JSON, nor null unless `nullOk`. */
    fun scalar(nullOk: Boolean = true) {
        val text = StringBuilder().also { scan(it) }.toString()
        if ((!nullOk || text != "null") && Xt.parseJson(text) == null) throw JsonScanner.NotJson()
    }

    /** Reads the next value, into `out` when given. Containers are only bracket-matched here. */
    private fun scan(out: StringBuilder?) {
        val first = peek()
        if (first < 0) throw JsonScanner.NotJson()
        if (first == '"'.code) {
            ahead = -2
            string(out)
            return
        }
        if (first == '{'.code || first == '['.code) {
            var depth = 0
            while (true) {
                val c = read()
                if (c < 0) throw JsonScanner.NotJson()
                if (c == '"'.code) {
                    string(out)
                    continue
                }
                out?.append(c.toChar())
                if (c == '{'.code || c == '['.code) {
                    depth++
                } else if (c == '}'.code || c == ']'.code) {
                    if (--depth == 0) return
                }
            }
        }
        // A number, true, false or null: up to the next mark or white space.
        var n = 0
        while (true) {
            val c = read()
            if (c < 0 || c <= ' '.code || c == ','.code || c == ':'.code || c == '}'.code || c == ']'.code) {
                ahead = c
                break
            }
            out?.append(c.toChar())
            n++
        }
        if (n == 0) throw JsonScanner.NotJson()
    }

    /** The rest of a string after its opening quote; `out` gets it whole, quotes and escapes included. */
    private fun string(out: StringBuilder?) {
        out?.append('"')
        while (true) {
            val c = read()
            if (c < 0) throw JsonScanner.NotJson()
            out?.append(c.toChar())
            if (c == '\\'.code) {
                val e = read()
                if (e < 0) throw JsonScanner.NotJson()
                out?.append(e.toChar())
            } else if (c == '"'.code) {
                return
            }
        }
    }
}
