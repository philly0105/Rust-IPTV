package com.philly.tsrustiptv.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayInputStream
import java.util.Calendar
import java.util.TimeZone
import kotlin.random.Random

/**
 * Port of roku/tests/xmltv.test.brs: time parsing with offsets, entity and CDATA handling, channel
 * and window filtering, stop inference, name matching, and the same result whatever the chunk
 * size.
 */
class XmltvTest {
    /** 2024-01-01 11:00:00 UTC (the desktop parser's test value). */
    private val want = 1704106800L

    @Test fun times() {
        fun t(text: String) = Xmltv.parseTime(text)
        assertEquals("epoch", 0, t("19700101000000 +0000"))
        assertEquals("+0100", want, t("20240101120000 +0100"))
        assertEquals("+01:00", want, t("20240101120000 +01:00"))
        assertEquals("no space", want, t("20240101120000+0100"))
        assertEquals("no offset is UTC", want, t("20240101110000"))
        assertEquals("minutes only", want, t("202401011100"))
        assertEquals("hours only", want, t("2024010111"))
        assertEquals("date only", 1704067200, t("20240101"))
        assertEquals("-0500", want, t("20240101060000 -0500"))
        assertEquals("+0030", want, t("20240101113000 +0030"))
        assertEquals("+05:45", want, t("20240101164500 +05:45"))
        assertEquals("Z", want, t("20240101110000 Z"))
        assertEquals("UTC", want, t("20240101110000 UTC"))
        assertEquals("GMT", want, t("20240101110000 GMT"))
        assertEquals("+01", want, t("20240101120000 +01"))
        assertEquals("one-digit hour", want, t("20240101120000 +1"))
        assertEquals("utc prefix", want, t("20240101120000 utc+1"))
        assertEquals("number and zone name", want, t("20240101120000 +0100 CET"))
        assertEquals("number and zone in brackets", want, t("20240101163000 +0530 (IST)"))
        assertEquals("zone name alone", want, t("20240101060000 EST"))
        assertEquals("IST is India", want, t("20240101163000 IST"))
        assertEquals("fraction", want, t("20240101110000.000 +0000"))
        assertEquals("surrounding spaces", want, t("  20240101120000 +0100  "))
        assertEquals("rfc3339 offset", want, t("2024-01-01T12:00:00+01:00"))
        assertEquals("rfc3339 Z", want, t("2024-01-01T11:00:00Z"))
        assertEquals("rfc3339 fraction", want, t("2024-01-01T11:00:00.250Z"))
        assertEquals("leap day", 1709164800, t("20240229000000 +0000"))
        assertEquals("end of 2038 range", 2147483647, t("20380119031407 +0000"))
        assertEquals("seconds 60 clamp", want - 1, t("20240101105960 +0000"))
        assertEquals("garbage", 0, t("tomorrow"))
        assertEquals("empty", 0, t(""))
        assertEquals("month 13", 0, t("20241301000000 +0000"))
        assertEquals("february 30", 0, t("20240230000000 +0000"))
        assertEquals("not a leap year", 0, t("20230229000000 +0000"))
        assertEquals("minute 61", 0, t("20240101116100 +0000"))
        assertEquals("offset too big", 0, t("20240101110000 +2500"))
        assertEquals("unknown zone", 0, t("20240101110000 XYZ"))
        assertEquals("odd digit count", 0, t("2024010111000 +0000"))
    }

    @Test fun text() {
        assertEquals("xml entities", "Tom & Jerry <3> \"q\" 'a'", Xmltv.unescape("Tom &amp; Jerry &lt;3&gt; &quot;q&quot; &apos;a&apos;"))
        assertEquals("numeric entity", "café A", Xmltv.unescape("caf&#233; &#x41;"))
        assertEquals("html entity", "Pokémon", Xmltv.unescape("Pok&eacute;mon"))
        assertEquals("bare ampersand kept", "R&B & more", Xmltv.unescape("R&B & more"))
        assertEquals("unknown entity kept", "a &zzz; b", Xmltv.unescape("a &zzz; b"))
        assertEquals("case-sensitive names", "Été", Xmltv.unescape("&Eacute;t&eacute;"))
        assertEquals("a number too big for a character stays", "&#xFFFFFFFF;", Xmltv.unescape("&#xFFFFFFFF;"))
        assertEquals("cdata literal", "Fish & Chips", Xmltv.clean("<![CDATA[Fish & Chips]]>", 100))
        assertEquals("whitespace collapsed", "One two three", Xmltv.clean("  One\n   two\tthree  ", 100))
        assertEquals("cut to length", "abc...", Xmltv.clean("abcdefghij", 6))
        assertEquals("attr double quotes", "a.b", Xmltv.attr("<programme start=\"1\" channel=\"a.b\">", "channel"))
        assertEquals("attr single quotes", "x&y", Xmltv.attr("<programme channel='x&amp;y'>", "channel"))
        assertEquals("attr needs a space before", "2", Xmltv.attr("<programme xstart=\"1\" start=\"2\">", "start"))
        assertEquals("attr missing", "", Xmltv.attr("<programme start=\"1\">", "stop"))
        assertEquals("child", "Hi", Xmltv.child("<title lang=\"en\">Hi</title><desc>D</desc>", "title"))
        assertEquals("child not sub-title", "T", Xmltv.child("<sub-title>S</sub-title><title>T</title>", "title"))
        assertEquals("child empty element", "", Xmltv.child("<title/>", "title"))
    }

    @Test fun nameKeys() {
        assertEquals("bbcone", Xmltv.nameKey("BBC One"))
        assertEquals("tag and quality", "bbcone", Xmltv.nameKey("UK: BBC One HD"))
        assertEquals("pipe tag", "espn", Xmltv.nameKey("US| ESPN FHD"))
        assertEquals("bracket tag", "tf1", Xmltv.nameKey("[FR] TF1 1080p"))
        assertEquals("ampersand", "atandtsportsnet", Xmltv.nameKey("AT&T SportsNet"))
        assertEquals("plus", "canalplussport", Xmltv.nameKey("Canal+ Sport"))
        assertEquals("keeps channel numbers", "skysports1", Xmltv.nameKey("Sky Sports 1 HD"))
        assertEquals("keeps a lone quality word", "hd", Xmltv.nameKey("HD"))
        assertEquals("accents folded", "telequebec", Xmltv.nameKey("Télé Québec"))
        assertEquals("empty", "", Xmltv.nameKey(""))
    }

    private fun parse(p: XmltvParser, doc: String): Map<String, List<Programme>> {
        p.feed(doc)
        return p.finish().getOrNull()!!
    }

    @Test fun parse() {
        val p = sampleParser()
        val data = parse(p, sample)
        assertEquals("channels seen", 3, p.channels)
        assertEquals("sky1 matched by name", "skysports1", p.byName["sky1"])
        val bbc = data["bbc1.uk"]!!
        assertEquals(4, bbc.size)
        assertEquals("title entity", "News & Weather", bbc[0].title)
        assertEquals("desc collapsed", "The latest headlines.", bbc[0].desc)
        assertEquals("first start", 1704103200, bbc[0].start)
        assertEquals("first stop", 1704106800, bbc[0].stop)
        assertEquals("cdata title", "Fish & Chips", bbc[1].title)
        assertEquals("inferred stop", 1704112200, bbc[1].stop)
        assertEquals("offset start", 1704112200, bbc[2].start)
        assertEquals("last gets an hour", 3600, bbc[3].stop - bbc[3].start)
        val sky = data["sky1"]!!
        assertEquals(2, sky.size)
        assertEquals("sky utc", 1704106800, sky[0].start)
        assertEquals("self-closing has empty title", "", sky[1].title)
        assertNull("other channel dropped", data["nope"])
        assertEquals("skipped bad times", 2, p.skipped)

        // Without name keys only ids count.
        assertNull("no name match without keys", parse(XmltvParser(listOf("bbc1.uk"), 1704060000, 1704200000), sample)["sky1"])

        // A narrow window keeps only overlapping programmes.
        val narrow = parse(XmltvParser(listOf("bbc1.uk"), 1704106800, 1704110400), sample)["bbc1.uk"]!!
        assertEquals("window keeps overlap only", 1, narrow.size)
        assertEquals("Fish & Chips", narrow[0].title)

        // take() hands out batches; finish returns the rest.
        val p4 = sampleParser()
        p4.feed(sample)
        assertEquals("count before take", 5, p4.count)
        assertEquals("taken bbc", 3, p4.take()["bbc1.uk"]!!.size)
        assertEquals("count after take", 0, p4.count)
        assertEquals("finish has the held one", 1, p4.finish().getOrNull()!!["bbc1.uk"]!!.size)
    }

    /** Every split point gives the same result as one feed. */
    @Test fun chunks() {
        val wanted = parse(sampleParser(), sample)
        for (size in listOf(1, 2, 3, 7, 16, 61, 500)) {
            val p = sampleParser()
            sample.chunked(size).forEach { p.feed(it) }
            assertEquals("chunk $size", wanted, p.finish().getOrNull())
        }
    }

    /** The file's bytes read through a stream that hands out pieces of any size, as a gzip stream does. */
    @Test fun streams() {
        val doc = sample.replace("Film", "Fílm 日本 📺")
        val wanted = parse(sampleParser(), doc)
        assertEquals("Fílm 日本 📺", wanted["bbc1.uk"]!![2].title)
        val bytes = doc.toByteArray(Charsets.UTF_8)
        for (size in listOf(1, 2, 3, 5, 64, 100_000)) {
            // A buffer smaller than an element has to grow.
            val p = XmltvParser(listOf("BBC1.UK"), 1704060000, 1704200000, bufferSize = 16).apply { nameKeys = setOf(Xmltv.nameKey("UK: Sky Sports 1")) }
            val input = object : ByteArrayInputStream(bytes) {
                override fun read(b: ByteArray, off: Int, len: Int): Int = super.read(b, off, minOf(len, size))
            }
            var reads = 0
            while (p.feed(input)) reads++
            assertTrue("pieces of $size", reads >= bytes.size / size)
            assertEquals("pieces of $size", wanted, p.finish().getOrNull())
        }
    }

    /**
     * A channel element that never closes is passed once it is longer than any element is, and
     * the programmes after it are read: the parser does not gather the rest of the file for it.
     */
    @Test fun anElementWithoutEnd() {
        val programme = "<programme start=\"20240101100000\" stop=\"20240101110000\" channel=\"a\"><title>T</title></programme>\n"
        val doc = "<tv><channel id=\"a\"><display-name>A</display-name>\n" + programme.repeat(60_000) + "</tv>"
        assertTrue(doc.length > 5 * 1024 * 1024)
        val p = XmltvParser(listOf("a"), 0, Int.MAX_VALUE.toLong())
        val input = ByteArrayInputStream(doc.toByteArray(Charsets.UTF_8))
        var early = false
        while (p.feed(input)) {
            if (p.seen > 0 && input.available() > 1024 * 1024) early = true
            p.take()
        }
        assertTrue("programmes were read while most of the file was still to come", early)
        assertTrue(p.finish().isOk)
        assertEquals("the channel element is not counted", 0, p.channels)
        assertEquals("every programme is read", 60_000, p.programmes)
    }

    /** The search that starts at an end tag's last byte finds what the plain search finds. */
    @Test fun endTags() {
        val hay = "a</programme>b</programm></programme </programmee>e></programme>".toByteArray()
        val end = "</programme>".toByteArray()
        for (from in hay.indices) for (to in from..hay.size) {
            assertEquals("$from..$to", Xmltv.find(hay, end, from, to), Xmltv.findFar(hay, end, Xmltv.skips(end), from, to))
        }
    }

    /** The times the parser reads from bytes are the times the text rules give. */
    @Test fun timesFromBytes() {
        val forms = listOf(
            "20240101120000", "20240101120000 +0100", "20240101120000 -0530", "20240101120000 +1800", "20240101120000 +1900",
            "20240101120000 +0060", "20240101120000 -0000", "20240101246000 +0000", "20240101105960 +0000", "20241301000000 +0000",
            "20240230000000", "20230229000000 +0000", "00000101000000", "19700101000000 +0000", "20240101120000+0100", "20240101120000 +01:00",
            "20240101120000  +0100", "202401011200", "2024-01-01T12:00:00+01:00", "20240101120000 UTC", "20240101120000 +01x0", "2024010112000a +0100",
            "20240101120000 *0100", "2024010112000０", "20240101120000 &#43;0100", "", " ", "tomorrow", "20240101120000 +0100 CET",
        )
        val rng = Random(7)
        val random = List(2000) {
            val digits = (1..14).joinToString("") { rng.nextInt(10).toString() }
            // Mostly plausible dates, so the rules past the digits are reached.
            val stamp = if (rng.nextInt(4) == 0) digits else "20%02d%02d%02d%02d%02d%02d".format(rng.nextInt(40), rng.nextInt(14), rng.nextInt(33), rng.nextInt(26), rng.nextInt(62), rng.nextInt(62))
            stamp + listOf("", " +0000", " -0800", " +0545", " +2000", " +0075", "+0100", " Z")[rng.nextInt(8)]
        }
        for (text in forms + random) {
            val b = "\"$text\"".toByteArray(Charsets.UTF_8)
            assertEquals(text, Xmltv.parseTime(Xmltv.unescape(text)), Xmltv.parseTime(b, 1, b.size - 1))
        }
    }

    /**
     * Guides of every odd kind, cut into pieces at random: the parser gives what the parser it
     * replaced gives (XmltvReference.kt), the programmes, every counter and the error.
     */
    @Test fun sameAsTheTextParser() {
        val rng = Random(20261220)
        val ids = listOf("bbc1.uk", "BBC2.UK", "sky&amp;one", "Żółć.pl", "a", "tv5", "x".repeat(80), "nope", "other.id", "")
        val keep = listOf("BBC1.uk", "bbc2.uk", "sky&one", "żółć.pl", "A", "X".repeat(80))
        val names = listOf("Sky Sports 1 HD", "TV 5", "Not Ours", "<![CDATA[Canal+ Sport]]>", "T&eacute;l&eacute; Qu&eacute;bec", "", "  UK: BBC Two\n")
        val keys = setOf("skysports1", "tv5", "canalplussport", "telequebec", "bbctwo")
        val base = 1704106800L
        val texts = listOf(
            "News", "News &amp; Weather", "<![CDATA[Fish & Chips]]>", "  two\n   lines\there ", "Pok&eacute;mon &#233; &#x41; &zzz; R&B", "日本のニュース",
            "", "d".repeat(400), "a  b   c", "café  ", "x &lt;b&gt; y", "<![CDATA[open",
        )

        fun stamp(sec: Long): String {
            val c = Calendar.getInstance(TimeZone.getTimeZone("UTC")).apply { timeInMillis = sec * 1000 }
            val plain = "%04d%02d%02d%02d%02d%02d".format(
                c.get(Calendar.YEAR), c.get(Calendar.MONTH) + 1, c.get(Calendar.DAY_OF_MONTH),
                c.get(Calendar.HOUR_OF_DAY), c.get(Calendar.MINUTE), c.get(Calendar.SECOND),
            )
            return when (rng.nextInt(12)) {
                0 -> plain
                1 -> plain.take(12)
                2 -> "$plain +0100"
                3 -> "$plain -0500"
                4 -> "$plain+0000"
                5 -> "$plain +00:00"
                6 -> "$plain UTC"
                7 -> "soon"
                8 -> " $plain +0000 "
                9 -> "${plain.take(4)}-${plain.substring(4, 6)}-${plain.substring(6, 8)}T${plain.substring(8, 10)}:${plain.substring(10, 12)}:${plain.substring(12)}Z"
                else -> "$plain +0000"
            }
        }

        fun element(name: String): String {
            val text = texts[rng.nextInt(texts.size)]
            return when (rng.nextInt(8)) {
                0 -> "<$name/>"
                1 -> "<$name lang=\"en\">$text</$name>"
                2 -> "\n    <$name>$text</$name>\n  "
                3 -> "<sub-$name>no</sub-$name><$name>$text</$name>"
                4 -> "<${name}s>no</${name}s><$name>$text</$name>"
                5 -> "<$name>$text"
                else -> "<$name>$text</$name>"
            }
        }

        fun document(): String = buildString {
            if (rng.nextInt(8) != 0) append("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n")
            val tv = rng.nextInt(10) != 0
            if (tv) append(listOf("<tv>", "<tv generator-info-name=\"t\">\n", "<tv\n>", "<tvs><tv>")[rng.nextInt(4)])
            repeat(rng.nextInt(12)) {
                val id = ids[rng.nextInt(ids.size)]
                val q = if (rng.nextInt(5) == 0) '\'' else '"'
                when (rng.nextInt(10)) {
                    0 -> append("<channel id=$q$id$q/>")
                    1 -> append("<channel xid=\"no\" id=$q$id$q>").append(element("display-name")).append("</channel>\n")
                    2 -> append("<channels id=\"bbc1.uk\"><display-name>TV 5</display-name></channels>")
                    3 -> append("<channel>").append(element("display-name")).append("</channel>")
                    else -> append("  <channel id=$q$id$q>").append("<display-name>").append(names[rng.nextInt(names.size)]).append("</display-name>")
                        .append("<icon src=\"http://logo/a.png\"/></channel>\n")
                }
            }
            var t = base - 30 * 3600
            repeat(rng.nextInt(60)) {
                val id = ids[rng.nextInt(if (rng.nextInt(3) == 0) ids.size else 3)]
                val q = if (rng.nextInt(6) == 0) '\'' else '"'
                val length = listOf(1800L, 3600L, 7200L, 0L, -600L, 30 * 3600L)[rng.nextInt(6)]
                val attrs = ArrayList<String>()
                if (rng.nextInt(15) != 0) attrs.add("start=$q${stamp(t)}$q")
                if (rng.nextInt(4) != 0) attrs.add("stop=$q${stamp(t + length)}$q")
                if (rng.nextInt(15) != 0) attrs.add("channel=$q$id$q")
                if (rng.nextInt(10) == 0) attrs.add("xchannel=\"bbc1.uk\" showview=\"1>2\"")
                attrs.shuffle(rng)
                append(if (rng.nextInt(20) == 0) "<programmes " else "  <programme ").append(attrs.joinToString(if (rng.nextInt(8) == 0) "\n\t" else " "))
                when (rng.nextInt(8)) {
                    0 -> append("/>\n")
                    1 -> append(">").append("</programme>")
                    2 -> append("><!-- <title>no</title> -->").append(element("title")).append("</programme>\n")
                    else -> append(">").append(element("title")).append(element("desc")).append("<category>Series</category></programme>\n")
                }
                t += listOf(1800L, 3600L, 3600L, 12 * 3600L, -3600L)[rng.nextInt(5)]
            }
            when (rng.nextInt(10)) {
                0 -> {}
                1 -> append("<programme start=\"20240101100000\" channel=\"bbc1.uk\"><title>cut")
                2 -> append("</tv")
                else -> if (tv) append("</tv>\n")
            }
        }

        var kept = 0
        var named = 0
        var bad = 0
        val errors = HashSet<ErrorCode?>()
        repeat(400) { round ->
            val doc = when {
                round == 0 -> sample
                round % 50 == 1 -> "<html><body>Not found: <tvguide> " + texts[rng.nextInt(texts.size)] + "</body></html>"
                else -> document()
            }
            val from = base - 24 * 3600
            val to = base + 24 * 3600
            val old = ReferenceXmltvParser(keep, from, to)
            val new = XmltvParser(keep, from, to, bufferSize = listOf(16, 100, 256 * 1024)[rng.nextInt(3)])
            if (rng.nextInt(4) != 0) {
                old.nameKeys = keys
                new.nameKeys = keys
            }
            // Pieces of a size that changes, cut between characters.
            val max = listOf(1, 7, 40, 300, 100_000)[rng.nextInt(5)]
            var at = 0
            val taken = ArrayList<Pair<Map<String, List<Programme>>, Map<String, List<Programme>>>>()
            while (at < doc.length) {
                val next = minOf(doc.length, at + 1 + rng.nextInt(max))
                old.feed(doc.substring(at, next))
                new.feed(doc.substring(at, next))
                at = next
                assertEquals("round $round: waiting at $at", old.count, new.count)
                if (old.count >= 5) taken.add(old.take() to new.take())
            }
            for ((a, b) in taken) assertEquals("round $round: a batch", a, b)
            val wanted = old.finish()
            val got = new.finish()
            assertEquals("round $round: error", wanted.errOrNull()?.code, got.errOrNull()?.code)
            assertEquals("round $round: programmes", wanted.getOrNull(), got.getOrNull())
            assertEquals("round $round: matched by name", old.byName, new.byName)
            assertEquals("round $round: counters", listOf(old.channels, old.programmes, old.seen, old.skipped), listOf(new.channels, new.programmes, new.seen, new.skipped))
            kept += old.programmes
            named += old.byName.size
            bad += old.skipped
            errors.add(wanted.errOrNull()?.code)
        }
        // The guides were worth reading: programmes kept, channels matched by name, bad times, every ending.
        assertTrue("kept $kept, named $named, bad $bad", kept > 1000 && named > 100 && bad > 500)
        assertEquals(setOf(null, ErrorCode.FORMAT, ErrorCode.PARSE), errors)
    }

    @Test fun errors() {
        fun code(p: XmltvParser): ErrorCode? = p.finish().errOrNull()?.code
        // The Roku channel refuses gzip here; this app unpacks it before the parser (EpgService),
        // so packed bytes that reach the parser are simply not XMLTV.
        var p = XmltvParser(emptyList(), 0, Int.MAX_VALUE.toLong())
        p.feed("\u001Fgarbage")
        assertEquals("packed bytes", ErrorCode.FORMAT, code(p))

        p = XmltvParser(emptyList(), 0, Int.MAX_VALUE.toLong())
        p.feed("<html><body>Not found</body></html>")
        assertEquals("not xmltv", ErrorCode.FORMAT, code(p))

        p = XmltvParser(listOf("a"), 0, Int.MAX_VALUE.toLong())
        p.feed("<tv><programme start=\"20240101100000\" stop=\"20240101110000\" channel=\"a\"><title>X</title></programme>")
        assertEquals("cut off", ErrorCode.PARSE, code(p))

        p = XmltvParser(listOf("a"), 0, Int.MAX_VALUE.toLong())
        p.feed("<tv>")
        p.feed("</t")
        p.feed("v>")
        assertTrue("empty guide is fine", p.finish().isOk)
    }

    /** Ids match case-insensitively; sky1 is only reachable through its name. */
    private fun sampleParser(): XmltvParser =
        XmltvParser(listOf("BBC1.UK"), 1704060000, 1704200000).apply { nameKeys = setOf(Xmltv.nameKey("UK: Sky Sports 1")) }

    /** The document the parse and chunk tests read. */
    private val sample: String = buildString {
        fun prog(start: String, stop: String?, channel: String, inner: String?) {
            append("  <programme start=\"$start\"")
            if (stop != null) append(" stop=\"$stop\"")
            append(" channel=\"$channel\"")
            append(if (inner == null) "/>\n" else ">$inner</programme>\n")
        }
        append("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<!DOCTYPE tv SYSTEM \"xmltv.dtd\">\n<tv generator-info-name=\"test\">\n")
        append("  <channel id=\"bbc1.uk\"><display-name lang=\"en\">BBC One</display-name><icon src=\"http://logo/a.png\"/></channel>\n")
        append("  <channel id=\"sky1\">\n    <display-name>Sky Sports 1 HD</display-name>\n  </channel>\n")
        append("  <channel id=\"nope\"><display-name>Not Ours</display-name></channel>\n")
        // bbc1: an hour with an entity title and a two-line description
        prog("20240101100000 +0000", "20240101110000 +0000", "bbc1.uk", "\n    <title lang=\"en\">News &amp; Weather</title>\n    <desc>The latest\n   headlines.</desc>\n  ")
        // bbc1: no stop (ends when the next one starts), CDATA title
        prog("20240101110000 +0000", null, "bbc1.uk", "<title><![CDATA[Fish & Chips]]></title>")
        // bbc1: given in +0100
        prog("20240101133000 +0100", "20240101143000 +0100", "bbc1.uk", "<title>Film</title>")
        // sky1 matches by display name, self-closing title-less programme
        prog("20240101120000 +0100", "20240101130000 +0100", "sky1", "<title>Match</title>")
        prog("20240101130000 +0100", "20240101140000 +0100", "sky1", null)
        // not kept: another channel, outside the window, stop before start, unreadable start
        prog("20240101100000 +0000", "20240101110000 +0000", "nope", "<title>Skip</title>")
        prog("20231201100000 +0000", "20231201110000 +0000", "bbc1.uk", "<title>Old</title>")
        prog("20240101150000 +0000", "20240101140000 +0000", "bbc1.uk", "<title>Backwards</title>")
        prog("soon", "20240101140000 +0000", "bbc1.uk", "<title>Bad</title>")
        // bbc1: the last programme has no stop: one hour
        prog("20240101150000 +0000", null, "bbc1.uk", "<title>Late</title>")
        append("</tv>\n")
    }
}
