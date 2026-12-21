package com.philly.tsrustiptv.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.Reader
import java.io.StringReader
import java.util.Random

/**
 * The row scanner reads through a buffer of its own; the one before it read a character per call
 * (JsonScannerBefore). Both walk the same generated answers, whole and broken, and must hand out
 * the same rows, refuse the same text and stop at the same place. The new one is fed in pieces of
 * every size, so values straddle the edge of what it has read at every character.
 */
class JsonScannerTest {
    /** A reader that hands out `piece` characters a call at most. */
    private class Pieces(text: String, private val piece: Int) : Reader() {
        private val inner = StringReader(text)
        override fun read(cbuf: CharArray, off: Int, len: Int): Int = inner.read(cbuf, off, minOf(len, piece))
        override fun close() = inner.close()
    }

    private val random = Random(20261220)

    private fun pick(vararg options: String): String = options[random.nextInt(options.size)]

    private fun space(): String = pick("", "", "", " ", "\n", "\r\n", "\t", "  \n ")

    private fun string(): String {
        val sb = StringBuilder("\"")
        repeat(random.nextInt(12)) {
            sb.append(pick("a", "Z", " ", "é", "日本", "]", "}", "[", "{", ",", ":", "\\\"", "\\\\", "\\n", "\\u00e9", "\\/", "'", "😀"))
        }
        return sb.append('"').toString()
    }

    private fun scalar(): String = pick("0", "-12", "7.5", "1e9", "true", "false", "null", "12345678901234", string(), string())

    private fun value(depth: Int): String {
        if (depth <= 0 || random.nextInt(3) == 0) return scalar()
        val n = random.nextInt(4)
        return if (random.nextBoolean()) {
            (0 until n).joinToString(",", "[" + space(), space() + "]") { space() + value(depth - 1) + space() }
        } else {
            (0 until n).joinToString(",", "{" + space(), space() + "}") { space() + string() + space() + ":" + space() + value(depth - 1) + space() }
        }
    }

    /** A list answer: an array or an object of rows, a scalar, or something in a Stalker envelope. */
    private fun answer(): String {
        val rows = (0 until random.nextInt(30)).map { value(3) }
        val list = when (random.nextInt(4)) {
            0 -> rows.withIndex().joinToString(",", "{", "}") { (i, r) -> space() + "\"$i\"" + space() + ":" + space() + r + space() }
            1 -> scalar()
            else -> rows.joinToString(",", "[", "]") { space() + it + space() }
        }
        val body = if (random.nextInt(4) == 0) "{\"type\":\"x\",\"js\":$list,\"text\":${string()}}" else list
        return pick("", "", "﻿", " \n") + body + space()
    }

    /** `text` with something wrong with it: cut short, a character gone, or one put in. */
    private fun broken(text: String): String {
        if (text.isEmpty()) return "x"
        val at = random.nextInt(text.length)
        return when (random.nextInt(3)) {
            0 -> text.substring(0, at)
            1 -> text.removeRange(at, at + 1)
            else -> text.substring(0, at) + pick("]", "}", "\"", ",", "x", "[", "{", ":", "\\") + text.substring(at)
        }
    }

    /** What the scanner made of an answer, as lines: its rows, the keys of an envelope, how it ended. */
    private fun walkNew(text: String, piece: Int): List<String> {
        val out = ArrayList<String>()
        val js = JsonScanner(Pieces(text, piece))
        try {
            js.skipBom()
            when (js.peek()) {
                -1 -> out.add("empty")
                '['.code -> js.rows { out.add(it.toString()) }
                '{'.code -> js.members { key ->
                    out.add("key $key")
                    if (key == "js") js.rows { out.add(it.toString()) } else if (key.length % 2 == 0) js.skip() else out.add(js.element().toString())
                }
                else -> {
                    js.scalar(nullOk = false)
                    out.add("scalar")
                }
            }
            js.end()
            out.add("end")
        } catch (e: JsonScanner.NotJson) {
            out.add("not JSON")
        }
        return out
    }

    private fun walkOld(text: String): List<String> {
        val out = ArrayList<String>()
        val js = JsonScannerBefore(StringReader(text))
        try {
            js.skipBom()
            when (js.peek()) {
                -1 -> out.add("empty")
                '['.code -> js.rows { out.add(it.toString()) }
                '{'.code -> js.members { key ->
                    out.add("key $key")
                    if (key == "js") js.rows { out.add(it.toString()) } else if (key.length % 2 == 0) js.skip() else out.add(js.element().toString())
                }
                else -> {
                    js.scalar(nullOk = false)
                    out.add("scalar")
                }
            }
            js.end()
            out.add("end")
        } catch (e: JsonScanner.NotJson) {
            out.add("not JSON")
        }
        return out
    }

    @Test fun readsWhatTheScannerBeforeItRead() {
        var refused = 0
        var rows = 0
        repeat(1500) { n ->
            val whole = answer()
            val text = if (n % 3 == 2) broken(whole) else whole
            val expected = walkOld(text)
            if (expected.last() == "not JSON") refused++
            rows += expected.size
            for (piece in intArrayOf(1, 2, 3, 7, 64, 100_000)) {
                assertEquals("in pieces of $piece: $text", expected, walkNew(text, piece))
            }
        }
        assertTrue("some answers are refused ($refused)", refused in 200..1300)
        assertTrue("and rows are read ($rows)", rows > 5000)
    }

    /** Rows past the scanner's own buffer: one longer than it, and a list many times its size. */
    @Test fun rowsLongerThanTheBuffer() {
        val long = "\"" + "x\\\"y]".repeat(10_000) + "\""
        val list = (0 until 3000).joinToString(",", "[", "]") { """{"stream_id":$it,"name":"Title $it","plot":$long}""".takeIf { _ -> it % 1000 == 0 } ?: """{"stream_id":$it,"name":"Title $it"}""" }
        for (piece in intArrayOf(5, 4096, 1 shl 20)) assertEquals(walkOld(list), walkNew(list, piece))
    }

    /** A pass that picks up where it stopped passes over the rows it had, and reads the rest as before. */
    @Test fun passesOverTheFirstRows() {
        repeat(200) {
            val rows = (0 until random.nextInt(40)).map { value(3) }
            val text = if (it % 2 == 0) rows.joinToString(",", " [", "] ") else rows.withIndex().joinToString(",", "{", "}") { (i, r) -> "\"$i\": $r" }
            val all = ArrayList<String>()
            JsonScannerBefore(StringReader(text)).let { js ->
                js.rows { row -> all.add(row.toString()) }
                js.end()
            }
            assertEquals(rows.size, all.size)
            for (skip in intArrayOf(0, 1, rows.size / 2, rows.size, rows.size + 3)) {
                val got = ArrayList<String>()
                JsonScanner(Pieces(text, 9)).let { js ->
                    js.rows(skip) { row -> got.add(row.toString()) }
                    js.end()
                }
                assertEquals(all.drop(minOf(skip, all.size)), got)
            }
        }
    }
}
