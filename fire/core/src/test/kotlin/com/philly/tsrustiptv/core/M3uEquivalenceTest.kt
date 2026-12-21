package com.philly.tsrustiptv.core

import com.philly.tsrustiptv.core.bench.BenchLibrary
import com.philly.tsrustiptv.core.bench.BenchSizes
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.Random
import java.util.zip.GZIPOutputStream

/**
 * The fast M3U import against the import as it was (M3uReference.kt): the same entries from the
 * parser, the same episode markers, years and kinds from the rules, and the same catalog files,
 * byte for byte, from a whole import. The playlists are the Roku channel's fixture, the benchmark's
 * generated library, one written here that uses every attribute and directive, and thousands of
 * damaged copies of them: bytes changed to the characters the rules turn on, pieces cut out, moved
 * and repeated, lines cut short.
 */
class M3uEquivalenceTest {
    private val fixture: ByteArray = Fixtures.bytes("m3u/sample.m3u")

    /** The playlist of the benchmark's small library, as BenchLibrary writes it. */
    private val generated: ByteArray by lazy { BenchLibrary.ensure(Fixtures.tempDir("m3u-bench"), BenchSizes.small()).playlist.readBytes() }

    /** A playlist that uses what the fixture and the benchmark's leave out, the same on every run. */
    private fun rich(entries: Int, seed: Long): ByteArray {
        val r = Random(seed)
        fun pick(vararg options: String): String = options[r.nextInt(options.size)]
        val out = StringBuilder("#EXTM3U url-tvg=\"http://epg.example/a.xml,http://epg.example/b.xml.gz\" tvg-shift=${pick("1", "\"-2\"", "'+3'")}\n")
        for (i in 0 until entries) {
            val quote = pick("\"", "\"", "\"", "'")
            fun attr(name: String, value: String): String = when (r.nextInt(12)) {
                0 -> " ${name.uppercase()}=$quote$value$quote"
                1 -> " $name = $quote$value$quote"
                2 -> " $name=${value.replace(' ', '_')}"
                3 -> " $name=$quote $value $quote"
                else -> " $name=$quote$value$quote"
            }
            val group = pick("News, UK", "Sports", "VOD | Movies", "Series | Drama", "Films 4K", "Kids' TV", "", "⁴ᴷ Cinema", "DE | Serien")
            val line = StringBuilder("#EXTINF:").append(pick("-1", "0", "-1.000", "3600", "+12.5", "", ".5", "7.", "-", "1e3", "-0"))
            if (r.nextInt(8) != 0) line.append(attr("tvg-id", "ch$i.tv"))
            if (r.nextInt(3) == 0) line.append(attr("tvg-name", pick("Name $i", "Dark S01E0${i % 9}", "Secrets", "")))
            if (r.nextInt(2) == 0) line.append(attr(pick("tvg-logo", "logo"), pick("http://img.example/$i.png", "")))
            if (r.nextInt(4) == 0) line.append(attr(pick("tvg-chno", "channel-number", "tvg-num"), pick("$i", "+$i", "12.7", "abc", "3000000000", "-4", "1.", ".5")))
            if (r.nextInt(9) == 0) line.append(attr("tvg-shift", pick("1", "-1.5", "")))
            if (r.nextInt(6) == 0) line.append(attr("radio", pick("true", "TRUE", "1", "false", "yes")))
            if (r.nextInt(4) == 0) line.append(attr(pick("catchup", "catchup-type"), pick("xc", "default", "append", "shift", "flussonic", "fs", "timeshift", "vod", "")))
            if (r.nextInt(5) == 0) line.append(attr(pick("catchup-days", "timeshift", "tvg-rec"), pick("3", "+7", "0", "-2", "12345678", "x")))
            if (r.nextInt(7) == 0) line.append(attr("catchup-source", pick("http://arc.example/{utc}/{duration}", "?utc={utc}&lutc={lutc}", "")))
            if (r.nextInt(9) == 0) line.append(attr(pick("user-agent", "http-user-agent"), "Agent/$i"))
            if (r.nextInt(11) == 0) line.append(attr(pick("referrer", "referer", "http-referrer", "http-referer"), "http://ref.example/$i"))
            if (r.nextInt(13) == 0) line.append(attr(pick("origin", "http-origin"), "http://origin.example"))
            if (r.nextInt(10) == 0) line.append(attr(pick("tvg-country", "x", "group_title", "tvg-id2"), "other"))
            if (r.nextInt(8) != 0) line.append(attr("group-title", group))
            val title = pick("Channel $i HD", "Movie $i (${1950 + i % 90})", "EN - Film $i [4K] - ${1990 + i % 40}", "|FR| Titre $i (1999) FHD", "Dark (2017)", "Show ${i % 40}", "The Office [US]", "[DE] Serie ${i % 7}", "EN: Up $i", "4K-EN - Opp $i (2023)")
            val marker = pick("", "", " S01E0${i % 9}", " s2.e${i % 30}", " S01 Ep ${i % 12} - Part", " 1x${10 + i % 80}", " Season ${i % 4} Episode ${i % 20}", " - S03-E100 - Fin")
            if (r.nextInt(15) != 0) line.append(',').append(title).append(marker)
            if (r.nextInt(40) == 0) line.append("\r")
            out.append(line).append('\n')
            if (r.nextInt(12) == 0) out.append("#EXTVLCOPT:http-user-agent=VLC/$i\n")
            if (r.nextInt(14) == 0) out.append("#EXTVLCOPT:http-referrer=\"http://vlc.example/\"\n")
            if (r.nextInt(14) == 0) out.append("#EXTGRP:").append(pick("Grp A", "\"Grp B\"", "")).append('\n')
            if (r.nextInt(14) == 0) out.append("#KODIPROP:inputstream.adaptive.manifest_type=").append(pick("mpd", "hls", "dash", "ism")).append('\n')
            if (r.nextInt(30) == 0) out.append("#EXTBYT:ignored\n")
            val path = pick("live/u/p/$i.ts", "live/u/p/$i.m3u8", "movie/u/p/$i.mkv", "movie/u/p/$i.mp4", "series/u/p/$i.mkv", "series/u/p/$i.mp4", "files/Film%20$i.MKV?t=1", "a/b/$i.mp4", "$i", "x/My%0AName.avi#frag")
            val scheme = pick("http://", "http://", "https://", "rtmp://", "udp://@")
            out.append(scheme).append("host.example:8080/").append(path)
            if (r.nextInt(16) == 0) out.append("|User-Agent=Pipe%20$i&Referer=http://pipe.example/&origin=o")
            out.append('\n')
            if (r.nextInt(50) == 0) out.append("#EXTINF:-1,No address $i\n")
            if (r.nextInt(50) == 0) out.append("just some text\n")
            if (r.nextInt(50) == 0) out.append("http://host.example:8080/bare/$i.ts\n")
        }
        return out.toString().toByteArray()
    }

    /** What damage is made of: the characters the parser and the title rules turn on, valid UTF-8 or not. */
    private val splinters: List<ByteArray> = (
        listOf(
            "\"", "'", "=", ",", " ", "  ", "\t", "\u000B", "\u000C", "\u001C", "\u001F", "\u007F", "#", ":", "|", "&", "%", "?", "/", "+", "-", ".", "–", "_",
            "(", ")", "[", "]", "0", "1", "9", "19", "20", "x", "X", "s", "S", "e", "E", "p", "\r", "\n", "\r\n", "\u00A0", "\u0085", "\u2028", "\u2029",
            "\uFEFF", "\u212A", "ı", "ſ", "ß", "İ", "é", "日", "😀", "ﬁ", " tvg-id=", "=\"", "='", " = ", " catchup=\"xc\"", " TVG-NAME=\"N\"", " radio=TRUE",
            " tvg-chno=+12.", " group-title=", "#EXTINF:", "#extinf:-1 ", "#EXTM3U url-tvg=", "#EXTM3U tvg-shift=2 x-tvg-url='http://e/x.xml'",
            "#EXTVLCOPT:http-user-agent=", "#KODIPROP:inputstream.adaptive.manifest_type=mpd", "#EXTGRP:", "#ınf", "|User-Agent=a%20b&referer=x",
            "S01E02", "s1 ep 3", "1x02", "Season 1 Episode 2", "season2,:episode 11", " (1999)", " [2024] ", " - 2001", " – 1987", "[US]", "|EN| ", "EN - ",
            "EN: ", "(de) ", "4K-EN | ", "/series/", "/movie/", ".mkv", ".mp4", "?x=1#f", "%0A", "://", "http://h/", " HD", " multi-sub",
        ).map { it.toByteArray() } + listOf(
            byteArrayOf(0xFF.toByte()), byteArrayOf(0xC3.toByte()), byteArrayOf(0xE2.toByte(), 0x82.toByte()), byteArrayOf(0xED.toByte(), 0xA0.toByte(), 0x80.toByte()),
            byteArrayOf(0xF0.toByte(), 0x9F.toByte()), byteArrayOf(0), byteArrayOf(0x80.toByte()),
        )
        )

    /** A copy of `base` with a few of its bytes changed, cut, repeated or moved. */
    private fun damaged(base: ByteArray, r: Random): ByteArray {
        var b = base
        repeat(1 + r.nextInt(8)) {
            if (b.isEmpty()) return b
            val at = r.nextInt(b.size)
            val len = minOf(b.size - at, 1 + r.nextInt(if (r.nextInt(6) == 0) 200 else 12))
            val splinter = splinters[r.nextInt(splinters.size)]
            b = when (r.nextInt(10)) {
                0, 1, 2 -> b.copyOfRange(0, at) + splinter + b.copyOfRange(at, b.size)
                3, 4 -> b.copyOfRange(0, at) + splinter + b.copyOfRange(at + len, b.size)
                5 -> b.copyOfRange(0, at) + b.copyOfRange(at + len, b.size)
                6 -> b.copyOfRange(0, at + len) + b.copyOfRange(at, b.size)
                7 -> {
                    // A piece moved to another place.
                    val piece = b.copyOfRange(at, at + len)
                    val rest = b.copyOfRange(0, at) + b.copyOfRange(at + len, b.size)
                    val to = r.nextInt(rest.size + 1)
                    rest.copyOfRange(0, to) + piece + rest.copyOfRange(to, rest.size)
                }
                8 -> b.copyOf().also { it[at] = r.nextInt(256).toByte() }
                else -> if (r.nextInt(4) == 0) b.copyOfRange(0, at) else b.copyOf().also { it[at] = '\n'.code.toByte() }
            }
        }
        return b
    }

    /** A run of whole lines out of a playlist, with its header line in front. */
    private fun window(playlist: ByteArray, r: Random, bytes: Int): ByteArray {
        if (playlist.size <= bytes) return playlist
        var from = r.nextInt(playlist.size - bytes)
        while (from > 0 && playlist[from - 1] != '\n'.code.toByte()) from--
        val header = playlist.copyOfRange(0, playlist.indexOf('\n'.code.toByte()) + 1)
        return header + playlist.copyOfRange(from, from + bytes)
    }

    private fun dump(e: M3uEntry): String = listOf(
        e.name, e.url, e.tvgId, e.tvgName, e.logo, e.group, e.chno, e.hasChno, e.duration, e.hasDuration, e.shift, e.radio, e.catchup, e.catchupDays,
        e.catchupSource, e.userAgent, e.referrer, e.origin, e.kodi,
    ).joinToString("\u0001")

    /** Everything a parse answers, as text: the entries, the header's guide addresses and the counters, or what it threw. */
    private fun parsed(bytes: ByteArray, maxLine: Int, buffer: Int, reference: Boolean): String {
        val entries = ArrayList<String>()
        return try {
            val tail: String
            if (reference) {
                val p = RefM3uParser { entries.add(dump(it)) }
                RefM3uLines(ByteArrayInputStream(bytes), maxLine, buffer).forEach { if (it == null) p.longLine() else p.line(it) }
                p.end()
                tail = "${p.epgUrls} ${p.sawHeader} ${p.skipped} ${p.entries}"
            } else {
                val p = M3uParser { entries.add(dump(it)) }
                M3uLines(ByteArrayInputStream(bytes), maxLine, buffer).forEach { if (it == null) p.longLine() else p.line(it) }
                p.end()
                tail = "${p.epgUrls} ${p.sawHeader} ${p.skipped} ${p.entries}"
            }
            entries.joinToString("\n") + "\n" + tail
        } catch (e: RuntimeException) {
            entries.joinToString("\n") + "\nthrew " + e.javaClass.simpleName
        }
    }

    private fun assertSameParse(what: String, bytes: ByteArray, maxLine: Int = M3uLines.MAX_LINE, buffer: Int = 65536) {
        val want = parsed(bytes, maxLine, buffer, reference = true)
        val got = parsed(bytes, maxLine, buffer, reference = false)
        if (want != got) {
            val w = want.split('\n')
            val g = got.split('\n')
            val at = (0 until minOf(w.size, g.size)).firstOrNull { w[it] != g[it] } ?: minOf(w.size, g.size)
            assertEquals("$what: entry $at of ${w.size - 1}", w.getOrNull(at)?.replace('\u0001', '¦'), g.getOrNull(at)?.replace('\u0001', '¦'))
        }
    }

    @Test fun theParserReadsWhatThePatternsRead() {
        val rich = rich(3000, 11)
        var entries = 0
        M3uLines(ByteArrayInputStream(rich)).forEach { if (it != null && !it.startsWith("#")) entries++ }
        assertTrue("the written playlist has entries", entries > 2500)
        for ((name, bytes) in listOf("fixture" to fixture, "generated" to generated, "rich" to rich)) {
            assertSameParse(name, bytes)
            assertSameParse("$name, CR LF", String(bytes).replace("\n", "\r\n").toByteArray())
            assertSameParse("$name, short reads and lines", bytes, maxLine = 200, buffer = 61)
        }
        // What only a rare line holds: a directive or an attribute name written with a letter beyond
        // ASCII that changes case into an ASCII one, a name behind a control character, numbers at their limits.
        val rare = "#EXTM3U\n#EXT\u0131NF:-1 tvg-id=\"a\",Dotless\n#KOD\u0131PROP:inputstream.adaptive.manifest_type=mpd\nhttp://h/1.ts\n" +
            "#ext\u0131nf:0,Small dotless\nhttp://h/2.ts\n#EXT\u0130NF:0,Dotted\nhttp://h/3.ts\n#EXTINF\uFF1A0,Wide colon\nhttp://h/4.ts\n" +
            "#EXTINF:-1 catchup-days=\"123456\" tvg-chno=\"0000012\",Six digits\nhttp://h/5\n#EXTINF:-1 catchup-days=+999999 tvg-chno=1999999999,At the cap\nhttp://h/6\n" +
            "#EXTINF:-1 catchup-days=1234567 tvg-chno=2000000000,Over it\nhttp://h/7\n#EXTINF:-1 \u00A0tvg-id=\"n\" \u001Ctvg-name=\"c\" TVG-\u0130D=\"i\" \u212Aey=1,Odd names\nhttp://h/8\n" +
            "#EXTINF:-0 radio=TRUE,Minus zero\nhttp://h/9\n#EXTINF:+7. radio=\u0054rue,Dot\nhttp://h/10\n#EXTVLCOPT\u00DF:http-user-agent=x\n#EXTGRP\u0131:g\nhttp://h/11\n"
        assertSameParse("rare", rare.toByteArray())
        // Every character below U+0100 around a value, a name and a line: what is trimmed is what String.trim trims.
        val edges = StringBuilder("#EXTM3U\n")
        for (c in 0 until 256) {
            if (c == 10 || c == 13) continue
            val ch = c.toChar()
            edges.append("#EXTINF:").append(ch).append("-1 tvg-id=\"").append(ch).append("id").append(c).append(ch).append("\" group-title=").append(ch).append("g").append(ch)
                .append(',').append(ch).append("Name ").append(c).append(ch).append('\n').append(ch).append("http://h/").append(c).append(ch).append('\n')
        }
        assertSameParse("edges", edges.toString().toByteArray())
        assertSameParse("edges, one byte a character", edges.toString().toByteArray(Charsets.ISO_8859_1))
        assertEquals("the dotless i is read as the patterns read it", 11, M3uParser.parseText(rare).entries.size)
        assertEquals(listOf("Dotless", "Small dotless"), M3uParser.parseText(rare).entries.take(2).map { it.name })
        val r = Random(20261220)
        repeat(6000) { n ->
            val base = when (n % 4) {
                0 -> fixture
                1 -> window(generated, r, 2500)
                else -> window(rich, r, 2500)
            }
            val bytes = damaged(base, r)
            if (n % 7 == 0) assertSameParse("damaged $n", bytes, maxLine = 120 + r.nextInt(400), buffer = 1 + r.nextInt(300)) else assertSameParse("damaged $n", bytes)
        }
    }

    /** Titles made of the pieces the marker and title rules turn on. */
    private fun titles(count: Int, seed: Long): Sequence<String> {
        val year = M3u.thisYear
        val pieces = listOf(
            "S", "s", "E", "e", "p", "P", "x", "X", "season", "Season", "SEASON", "episode", "Episode", "ep", "Ep.", "0", "1", "2", "7", "01", "02", "10", "115",
            "1234", "12345", "1999", "2024", "2099", "$year", "${year + 2}", "${year + 3}", "19", "20", " ", " ", " ", "  ", "\t", "\u000B", ".", "_", "-", "–", "—",
            ":", ",", "|", "[", "]", "(", ")", "EN", "FR", "DE", "4K", "US", "UK", "VOD", "LAT", "A", "b", "Dark", "The", "of", "\n", "\r", "\u0085", "\u2028",
            "\u2029", "\u00A0", "\u212A", "ſ", "ı", "İ", "ß", "😀", "é", "日", "#", "=", "*", "HD", "x264", "multi-sub", "'", "\"", "ABCDE", "AB", "A1", "1A", "en",
            "4k", "UHD", "fhd", "sd", "hdr", "HDR10", "1080p", "720P", "hevc", "h.265", "H264", "multi", "sub", "vostfr", "VOST", "dual", "IMAX", "3d", "(VF)",
            "(dual audio)", "(subbed)", "[4K]", "[uk]", "[US]", "[ au ]", "[x", "(", "vo", "dv",
        )
        val shapes = listOf<(Random, () -> String) -> String>(
            { r, p -> "${p()}${p()} S0${r.nextInt(10)}E${r.nextInt(120)}${p()}" },
            { r, p -> "${p()} ${r.nextInt(12)}x${r.nextInt(1200)}${p()}${p()}" },
            { r, p -> "${p()} Season ${r.nextInt(5)}${p()}Episode ${r.nextInt(30)}${p()}" },
            { r, p -> "${p()}${p()} (${1890 + r.nextInt(150)})${p()}" },
            { r, p -> "${p()}${p()} - ${1890 + r.nextInt(150)}${p()}" },
            { _, p -> "|${p()}| ${p()}${p()}" },
            { _, p -> "[${p()}] ${p()} ${p()}" },
            { _, p -> "(${p()}) ${p()}${p()}" },
            { _, p -> "${p()} - ${p()}${p()}${p()}" },
            { _, p -> "${p()}-${p()} | ${p()}${p()}" },
            { _, p -> "${p()}: ${p()}${p()}" },
            { _, p -> "${p()}${p()}:${p()} ${p()}" },
            { r, p -> "${p()} ${r.nextInt(9)}x${10 + r.nextInt(80)} ${p()} ${r.nextInt(9)}x${10 + r.nextInt(80)} Season ${r.nextInt(5)} Episode ${r.nextInt(30)}" },
        )
        val r = Random(seed)
        fun piece(): String = pieces[r.nextInt(pieces.size)]
        return generateSequence {
            if (r.nextInt(3) == 0) shapes[r.nextInt(shapes.size)](r, ::piece) else (0..r.nextInt(14)).joinToString("") { piece() }
        }.take(count)
    }

    private fun show(m: M3u.Marker?): String = if (m == null) "none" else "${m.start}-${m.finish} S${m.season}E${m.episode}"

    private fun show(m: RefM3u.Marker?): String = if (m == null) "none" else "${m.start}-${m.finish} S${m.season}E${m.episode}"

    private fun show(d: M3u.Detected?): String = if (d == null) "none" else "${d.show}¦${d.numbered}¦${d.season}¦${d.episode}¦${d.title}"

    private fun show(d: RefM3u.Detected?): String = if (d == null) "none" else "${d.show}¦${d.numbered}¦${d.season}¦${d.episode}¦${d.title}"

    @Test fun markersAndYearsAreReadAsThePatternsReadThem() {
        val year = M3u.thisYear
        var markers = 0
        var years = 0
        var bases = 0
        val fixed = listOf(
            "", " ", "S1E1", "s001e0001", "S1234E1", "S1E12345", "S01E02x", "S01Ep.03", "S01 Ep  03", "aS01E02", "1x02", "12x345", "123x45", "1x2345", "1x02a",
            "Season1Episode2", "season 1 ,.:episode 2", "season 1 ,.:-episode 2", "ſeason 1 episode 2", "Seaſon 1 Epıſode 2", "A\nS01E02", "A\n S01E02", "\nS01E02",
            "\u0085S01E02", "A\u2028 1x02", "Movie (1999)", "Movie ( 1999 )", "Movie [1999]", "Movie (${year + 2})", "Movie (${year + 3}) (1999)", "Movie (${year + 3}) - 1999",
            "Movie - 1999", "Movie – 1999", "Movie -1999", "Movie - 1999\u0085", "Movie - 1999 \u0085", "Movie - 1999\u0085\u0085", "Movie - 11999", "- 1999", " - 1999",
            "EN - 1999", "[2019] Movie", "[2019]", "|EN| (1999)", "|EN|", "EN - ", "EN - x", "EN -x", "EN | x", "EN |x", "EN-US - x", "EN_USA | x", "EN-U - x", "ENGLI - x",
            "4K-EN - Opp (2023)", "1A - x", "A1 - x", "EN: x", "ZZ: x", "VOSE: x (2001)", "EN : x", "EN:x", "(de) x", "(d) x", "(deut) x", "|😀😀😀😀😀😀😀😀| x", "|😀😀😀😀😀😀😀😀😀| x",
            "[a b] x", "|a|b| x", "[FR] - [DE] : EN - x (1987)", "EN - FR - DE - IT - x (1987)", "Inception 1080p HEVC", "Dune (2024) [MULTI-SUB] FHD", "HD", " - HD",
            "A.4\u212A", "A multi\u0131", "A VO\u017fT", "A - hdr10 \u0085", "A  B\tC", "A\u000BB", "- A -", "..A..\u0085", "A (VF) (dual audio) (x)", "A [x] [", "A 3D\u2028",
            "The Office [us] [4K] [UK]", "[US] The Office", "A h.265", "A.x264", "A|sd", "A_multi sub", "A-multisub", "A hd hd hd", "hd hd", "A HDR", "A fhd ", "A dual", "A imax",
            "EN-US- x", "EN-US-x", "EN-US | x", "EN-US  - x", "EN_USA- x (1999)", "EN- x", "EN -- x", "EN|x", "EN| x",
            // Two markers: the first of a form, and the form that counts before the other wherever it stands.
            "A 1x02 B 3x04", "A S01E02 B S03E04", "Season 1 Episode 2 then Season 3 Episode 4", "A 1x02 S03E04", "Season 1 Episode 2 - 3x04",
            "A 1x02 Season 3 Episode 4", "Season 1 Episode 2 S03E04 5x06",
        )
        for (t in fixed.asSequence() + titles(400_000, 7)) {
            val want = RefM3u.marker(t)
            if (want != null) markers++
            assertEquals("marker of ${t.toList()}", show(want), show(M3u.marker(t)))
            val wantBase = RefM3u.titleBase(t)
            if (wantBase.year != 0) years++
            assertEquals("year of ${t.toList()}", wantBase.year, M3u.titleYear(t, year))
            val base = M3u.titleBase(t)
            if (base.base != t.trim()) bases++
            assertEquals("base of ${t.toList()}", wantBase.base.toList().toString() + wantBase.year, base.base.toList().toString() + base.year)
            assertEquals("country tags of ${t.toList()}", RefM3u.countryTags(t), M3u.countryTags(t))
            val wantShow = RefM3u.showTitle(t)
            val show = M3u.showTitle(t)
            assertEquals("show title of ${t.toList()}", wantShow.norm.toList().toString() + wantShow.year, show.norm.toList().toString() + show.year)
        }
        assertTrue("$bases titles with something to strip", bases > 100_000)
        assertTrue("$markers markers", markers > 10_000)
        assertTrue("$years years", years > 5_000)
    }

    @Test fun kindsExtensionsAndEpisodesAreToldAsBefore() {
        val r = Random(99)
        val parts = listOf(
            "http://", "HTTPS://", "rtmp://", "://", "host", "h.example:80", "/", "/", "//", "movie", "MOVIE", "series", "Series", "live", ".mkv", ".MKV", ".mp4",
            ".avi", ".mov", ".m4v", ".ts", ".m3u8", ".toolong", ".", "?", "#", "?t=1", "#f", "a", "b1", "\u212A", "İ", "é", "%20", "x.y", "m\u212Av", " ",
        )
        val groups = listOf("", "Movies", "VOD | Action", "films", "Kids", "FİLM", "Serien", "vod")
        val names = titles(40_000, 3).toList()
        var episodes = 0
        for (n in 0 until 40_000) {
            val url = (0..r.nextInt(9)).joinToString("") { parts[r.nextInt(parts.size)] }
            assertEquals("path of $url", RefM3u.urlPathLower(url), M3u.urlPathLower(url))
            assertEquals("extension of $url", RefM3u.urlExt(url), M3u.urlExt(url))
            val e = M3uEntry()
            e.url = url
            e.name = names[n]
            e.group = groups[r.nextInt(groups.size)]
            e.radio = r.nextInt(20) == 0
            e.tvgName = if (r.nextInt(3) == 0) names[r.nextInt(names.size)] else ""
            assertEquals("kind of $url in ${e.group}", RefM3u.classify(e), M3u.classify(e))
            val want = RefM3u.detect(e)
            if (want != null) episodes++
            assertEquals("episode of ${e.name.toList()} at $url", show(want), show(M3u.detect(e)))
            assertEquals(show(want), show(M3u.detect(e, M3u.urlPathLower(url))))
        }
        assertTrue("$episodes episodes", episodes > 1_000)
    }

    private fun gzip(bytes: ByteArray): ByteArray = ByteArrayOutputStream().also { out -> GZIPOutputStream(out).use { it.write(bytes) } }.toByteArray()

    /** Two installs, one importing with the reference and one with the import in main, into a source of the same id. */
    private class Pair {
        val old = TestApp()
        val new = TestApp()
        private val oldWork = Fixtures.tempDir("m3u-old")
        private val newWork = Fixtures.tempDir("m3u-new")

        init {
            for (app in listOf(old, new)) app.store.saveSource(Source(id = "m", type = "m3u", name = "m", url = "http://playlist.example/get.php"))
        }

        private fun text(o: Outcome<Counts>): String = o.getOrNull()?.toString() ?: o.errOrNull().let { "${it?.code} ${it?.message}" }

        private fun files(app: TestApp): Map<String, File> = (app.cache.dir("m").listFiles() ?: emptyArray()).filter { it.isFile }.associateBy { it.name }

        /** Imports the playlist on both sides and wants the same answer, the same files and the same guide address. */
        fun check(what: String, playlist: ByteArray, maxLine: Int = M3uLines.MAX_LINE, spoolBytes: Int = M3uSpool.FLUSH_BYTES) {
            // The reference adds to the spool files it finds, as it did: its folder is emptied as a sync empties it.
            oldWork.deleteRecursively()
            oldWork.mkdirs()
            val oldFile = File(oldWork, "playlist.m3u").apply { writeBytes(playlist) }
            val newFile = File(newWork, "playlist.m3u").apply { writeBytes(playlist) }
            val want = RefM3u.importFile(old.store.source("m")!!, oldFile, oldWork, old.env, null, maxLine)
            val got = M3u.importFile(new.store.source("m")!!, newFile, newWork, new.env, null, maxLine, spoolBytes = spoolBytes)
            assertEquals("$what: the answer", text(want), text(got))
            val wantFiles = files(old)
            val gotFiles = files(new)
            assertEquals("$what: the catalog's files", wantFiles.keys.sorted(), gotFiles.keys.sorted())
            for ((name, file) in wantFiles) {
                if (name == "meta.json") {
                    assertEquals("$what: meta", old.cache.meta("m")?.copy(syncedAt = 0), new.cache.meta("m")?.copy(syncedAt = 0))
                } else {
                    assertArrayEquals("$what: $name", file.readBytes(), gotFiles.getValue(name).readBytes())
                }
            }
            assertEquals("$what: the guide address", old.store.source("m")!!.epgUrl, new.store.source("m")!!.epgUrl)
            assertEquals(old.store.source("m")!!.epgAuto, new.store.source("m")!!.epgAuto)
        }
    }

    @Test fun anImportWritesTheSameCatalogFiles() {
        val pair = Pair()
        val rich = rich(4000, 5)
        pair.check("fixture", fixture)
        pair.check("fixture, gzipped", gzip(fixture))
        pair.check("generated", generated)
        pair.check("rich", rich)
        pair.check("rich, short lines", rich, maxLine = 180)
        // These fit in the spool's memory whole. With little of it, rows go to the work files as
        // they come and are read back from there, the last of some from memory.
        pair.check("generated, spooled to files", generated, spoolBytes = 50_000)
        pair.check("rich, spooled to files", rich, spoolBytes = 3_000)
        pair.check("fixture, spooled to files", fixture, spoolBytes = 1)
        pair.check("empty", "#EXTM3U\n".toByteArray())
        pair.check("not a playlist", "<html></html>".toByteArray())
        pair.check("one entry", "#EXTM3U\n#EXTINF:-1,A\nhttp://h/a.m3u8\n".toByteArray())
        val r = Random(4)
        repeat(400) { n ->
            val base = when (n % 3) {
                0 -> fixture
                1 -> window(generated, r, 6000)
                else -> window(rich, r, 6000)
            }
            pair.check("damaged $n", damaged(base, r), if (n % 9 == 0) 150 + r.nextInt(300) else M3uLines.MAX_LINE, if (n % 4 == 0) 1 + r.nextInt(2000) else M3uSpool.FLUSH_BYTES)
        }
    }
}
