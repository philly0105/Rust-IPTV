package com.philly.tsrustiptv.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayInputStream

/**
 * Port of roku/tests/m3u-parser.test.brs: lines, attributes, directives, name fallbacks, and the
 * line reader on the fixture playlist with CRLF, CR-only and BOM variants and a generated one.
 */
class M3uParserTest {
    private fun qt(s: String) = "\"$s\""

    /** One comparable line per entry. */
    private fun sig(e: M3uEntry): String =
        listOf(
            e.name, e.url, e.group, e.tvgId, e.tvgName, e.logo, e.chno, e.shift, e.catchup, e.catchupDays, e.catchupSource,
            e.userAgent, e.referrer, e.origin, e.kodi ?: "",
        ).joinToString("|") + if (e.radio) "|radio" else ""

    private class Read(val sigs: List<String>, val names: List<String>, val skipped: Int, val sawHeader: Boolean)

    /** Parses bytes through the line reader. */
    private fun readAll(bytes: ByteArray, maxLine: Int, buffer: Int): Read {
        val entries = ArrayList<M3uEntry>()
        val p = M3uParser { entries.add(it) }
        M3uLines(ByteArrayInputStream(bytes), maxLine, buffer).forEach { if (it == null) p.longLine() else p.line(it) }
        p.end()
        return Read(entries.map(::sig), entries.map { it.name }, p.skipped, p.sawHeader)
    }

    private fun fixture(): String = Fixtures.text("m3u/sample.m3u").replace("\r\n", "\n")

    @Test fun basicEntriesAndHeader() {
        val text = "﻿#EXTM3U url-tvg=" + qt("http://a/epg.xml,http://b/epg.xml.gz") + " x-tvg-url='http://c/x.xml'\r\n" +
            "#EXTINF:-1 tvg-id=" + qt("bbc1.uk") + " tvg-name=" + qt("BBC One") + " tvg-logo=" + qt("http://l/bbc.png") +
            " group-title=" + qt("News, UK") + " tvg-chno=" + qt("101") + ",BBC One, HD\r\n" +
            "http://s/1.m3u8\r\n#EXTINF:0,Plain\r\nhttp://s/2.ts\r\n"
        val r = M3uParser.parseText(text)
        assertEquals(listOf("http://a/epg.xml", "http://b/epg.xml.gz", "http://c/x.xml"), r.epgUrls)
        assertEquals(2, r.entries.size)
        val e = r.entries[0]
        assertEquals("name keeps its comma", "BBC One, HD", e.name)
        assertEquals("quoted group keeps its comma", "News, UK", e.group)
        assertEquals(101, e.chno)
        assertTrue(e.hasChno)
        assertEquals("bbc1.uk", e.tvgId)
        assertEquals("BBC One", e.tvgName)
        assertEquals("http://l/bbc.png", e.logo)
        assertEquals(-1.0, e.duration, 0.0)
        assertEquals("Plain", r.entries[1].name)
        assertEquals(0.0, r.entries[1].duration, 0.0)
        assertTrue(r.sawHeader)
        assertEquals(0, r.skipped)
    }

    @Test fun optionsPipesAndFallbackNames() {
        val text = "#EXTM3U\n#KODIPROP:inputstream.adaptive.license_type=clearkey\n" +
            "#EXTINF:-1 tvg-name=" + qt("Fallback") + " radio=" + qt("true") + ",\n" +
            "#EXTVLCOPT:http-user-agent=VLC/3\n#EXTVLCOPT:http-referrer=http://ref/\n#EXTGRP:Radio Group\n" +
            "http://r/stream.mp3|User-Agent=Foo%20Bar&Referer=http://x/\n" +
            "#EXTINF:-1,\nhttp://s/path/My%20Movie.mkv?token=1\n"
        val r = M3uParser.parseText(text)
        assertEquals(2, r.entries.size)
        val e = r.entries[0]
        assertEquals("tvg-name fallback", "Fallback", e.name)
        assertTrue(e.radio)
        assertEquals("EXTGRP wins", "Radio Group", e.group)
        assertEquals("url cut at pipe", "http://r/stream.mp3", e.url)
        assertEquals("pipe user agent over vlcopt", "Foo Bar", e.userAgent)
        assertEquals("pipe referrer over vlcopt", "http://x/", e.referrer)
        assertEquals("kodiprop before extinf", "clearkey", e.kodi?.get("inputstream.adaptive.license_type"))
        assertEquals("url segment name", "My Movie.mkv", r.entries[1].name)
    }

    @Test fun danglingJunkAndBareUrls() {
        var r = M3uParser.parseText(
            "junk before\n#EXTINF:-1,No URL\n#EXTINF:-1,Has URL\nhttp://h/a.m3u8\nnot a url\nhttp://h/bare/path/\n#EXTINF:-1,Last without URL",
        )
        assertEquals(2, r.entries.size)
        assertEquals("Has URL", r.entries[0].name)
        assertEquals("bare url named by path", "path", r.entries[1].name)
        assertEquals(4, r.skipped)
        assertFalse(r.sawHeader)
        r = M3uParser.parseText("#EXTINF:-1,\nhttp://host.example\n")
        assertEquals("url without path names itself", "host.example", r.entries[0].name)
        r = M3uParser.parseText("#EXTINF:-1,\nudp://@239.0.0.1:1234\n")
        assertEquals("url with colon in segment names itself", "udp://@239.0.0.1:1234", r.entries[0].name)
    }

    @Test fun attributeEdgeCases() {
        var e = M3uParser.parseExtinf(
            "-1.000 tvg-chno=5 group-title='Single, quoted' tvg-logo=" + qt("") + " logo=" + qt("http://l/2.png") +
                " CATCHUP-DAYS=" + qt("3") + " timeshift=" + qt("9") + ",Name",
        )
        assertEquals("float duration", -1.0, e.duration, 0.0)
        assertEquals("unquoted chno", 5, e.chno)
        assertEquals("single-quoted value with comma", "Single, quoted", e.group)
        assertEquals("empty tvg-logo lets logo in", "http://l/2.png", e.logo)
        assertEquals("keys are case-insensitive, first days win", 3, e.catchupDays)
        assertEquals("name after quoted comma", "Name", e.name)
        e = M3uParser.parseExtinf("-1 tvg-chno=" + qt("abc") + " tvg-num=" + qt("12.7") + " tvg-rec=" + qt("2") + " catchup-type=" + qt("flussonic") + ",X")
        assertEquals("float chno truncates", 12, e.chno)
        assertEquals("tvg-rec as days", 2, e.catchupDays)
        assertEquals("flussonic", e.catchup)
        e = M3uParser.parseExtinf("-1 tvg-name=" + qt("No comma at all"))
        assertEquals("no name without comma", "", e.name)
        assertEquals("attrs without comma", "No comma at all", e.tvgName)
        e = M3uParser.parseExtinf("-1 tvg-name=" + qt("Unclosed, quote") + " group-title=" + qt("G"))
        assertEquals("missing name", "", e.name)
        e = M3uParser.parseExtinf(",Only a name")
        assertFalse(e.hasDuration)
        assertEquals("Only a name", e.name)
        e = M3uParser.parseExtinf("-1 user-agent=" + qt("UA1") + " http-referer=" + qt("R1") + " origin=" + qt("O1") + " catchup-days=" + qt("-4") + ",H")
        assertEquals("UA1", e.userAgent)
        assertEquals("R1", e.referrer)
        assertEquals("O1", e.origin)
        assertEquals("negative days ignored", 0, e.catchupDays)

        var r = M3uParser.parseText(
            "#extm3u tvg-shift=" + qt("+2") + "\n#extinf:-1,lower case\nhttp://h/1\n#EXTINF:-1 tvg-shift=" + qt("0") + ",own shift\nhttp://h/2\n",
        )
        assertTrue("lower-case directives", r.sawHeader && r.entries.size == 2)
        assertEquals("header shift is the default", "+2", r.entries[0].shift)
        assertEquals("own shift wins", "0", r.entries[1].shift)
        r = M3uParser.parseText("#EXTM3U url-tvg=http://a/1.xml,http://b/2.xml x-tvg-url=" + qt("http://a/1.xml ftp://no https://c/3.xml") + "\n")
        assertEquals(
            "unquoted header urls run to a space; duplicates dropped",
            listOf("http://a/1.xml", "http://b/2.xml", "https://c/3.xml"), r.epgUrls,
        )
    }

    @Test fun helpers() {
        assertEquals("name comma", 11, M3uParser.nameComma("a=" + qt("x,y") + " b=1,Name"))
        assertEquals("no name comma", -1, M3uParser.nameComma("a=" + qt("x,y")))
        assertEquals("v", M3uParser.stripQuotes(qt(qt("v"))))
        assertEquals("pct decode keeps plus", "a+b c", M3uParser.pctDecode("a+b%20c"))
        assertEquals("http-user-agent" to "x=y", M3uParser.splitKv(" HTTP-User-Agent = " + qt("x=y") + " "))
        assertNull(M3uParser.splitKv("novalue"))
    }

    @Test fun fixtureThroughTheLineReader() {
        val fixture = fixture()
        assertTrue(fixture.length > 1000)
        val parsed = M3uParser.parseText(fixture).entries
        val want = parsed.map(::sig)
        assertEquals(23, want.size)
        val names = parsed.map { it.name }
        assertEquals("utf-8 name", "Télé Café 日本 Ünï", names[7])
        assertEquals("tvg-name name", "Only TVG Name", names[8])
        assertEquals("url path name", "My Channel.m3u8", names[9])
        assertEquals("bare url last", "bare-url.m3u8", names[22])

        val variants = mapOf("lf" to fixture, "crlf" to fixture.replace("\n", "\r\n"), "cr" to fixture.replace("\n", "\r"))
        for ((v, text) in variants) {
            for (size in listOf(257, 509, 4096, 65536)) {
                // The buffer is smaller than the file, so lines and UTF-8 characters straddle reads.
                for (buffer in listOf(7, size)) {
                    val got = readAll(text.toByteArray(), size, buffer)
                    assertEquals("$v line $size buffer $buffer", want, got.sigs)
                    assertEquals("$v line $size buffer $buffer skipped", 2, got.skipped)
                }
            }
        }

        // BOM: written as bytes before the text.
        val bom = byteArrayOf(0xEF.toByte(), 0xBB.toByte(), 0xBF.toByte()) + variants.getValue("crlf").toByteArray()
        val got = readAll(bom, 4096, 509)
        assertEquals("bom + crlf", want, got.sigs)
        assertTrue("bom header seen", got.sawHeader)
    }

    @Test fun generatedPlaylistAcrossReadBoundaries() {
        val lines = ArrayList<String>()
        lines.add("#EXTM3U")
        val count = 600
        for (i in 1..count) {
            val pad = "x".repeat(i % 41)
            var line = "#EXTINF:-1 tvg-id=" + qt("c$i") + " group-title=" + qt("Groupe ${i % 7}") + ",Chaîne $i 日本語 $pad"
            if (i % 5 == 0) line += "\r"
            lines.add(line)
            if (i % 9 == 0) lines.add("#EXTVLCOPT:http-user-agent=Agent$i")
            lines.add("http://big.example/live/$i.m3u8?$pad")
        }
        val big = lines.joinToString("\n") + "\n"
        val whole = M3uParser.parseText(big).entries.map(::sig)
        assertEquals(count, whole.size)
        for (buffer in listOf(997, 16384)) {
            assertTrue("read in pieces", big.toByteArray().size > buffer)
            assertEquals("buffer $buffer", whole, readAll(big.toByteArray(), M3uLines.MAX_LINE, buffer).sigs)
        }
    }

    @Test fun overlongLinesAreDropped() {
        // The lines around an overlong line are kept.
        val text = "#EXTM3U\n#EXTINF:-1,Before\nhttp://h/before\n#EXTINF:-1," + "y".repeat(3000) + "\nhttp://h/long\n#EXTINF:-1,After\nhttp://h/after\n"
        for (buffer in listOf(100, 512, 65536)) {
            val got = readAll(text.toByteArray(), 512, buffer)
            assertEquals(listOf("Before", "After"), got.names)
            assertEquals("overlong line and its url skipped", 2, got.skipped)
        }
        val tail = "#EXTM3U\n#EXTINF:-1,Before\nhttp://h/" + "z".repeat(2000)
        assertEquals("overlong last url dropped", 0, readAll(tail.toByteArray(), 512, 512).names.size)
        // A line of exactly the limit is kept.
        val exact = "#EXTINF:-1,Edge\nhttp://h/" + "e".repeat(503) + "\n"
        assertEquals(listOf("Edge"), readAll(exact.toByteArray(), 512, 100).names)
    }

    @Test fun whatTheFirstBytesSay() {
        assertEquals("gzip", M3u.sniff(0x1F, 0x8B))
        assertEquals("utf16", M3u.sniff(0xFF, 0xFE))
        assertEquals("utf16", M3u.sniff(0xFE, 0xFF))
        assertEquals("utf16 without a BOM", "utf16", M3u.sniff(0x23, 0))
        assertEquals("", M3u.sniff('#'.code, 'E'.code))
        assertEquals("an empty stream has no lines", 0, readAll(ByteArray(0), 4096, 4096).sigs.size)
    }
}
