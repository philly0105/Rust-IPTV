package com.philly.tsrustiptv.core

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

/**
 * TitleRules against the desktop's own cases: the 222 shared title cases, the title.rs and
 * index.rs unit-test literals and the fold table, all exported to roku/tests/fixtures/services
 * (contract A 6). Then the cases ported by hand, with invented titles.
 */
class TitleRulesTest {
    @Serializable
    private data class BaseCase(
        val test: String,
        val raw: String,
        val base: String? = null,
        val year: Int? = null,
        val check: List<String>,
        val line: Int,
    )

    @Serializable
    private data class NameCase(
        val test: String,
        val raw: String,
        val key: String? = null,
        val display: String? = null,
        val year: Int? = null,
        val tag: String? = null,
        val check: List<String>,
        val line: Int,
    )

    @Serializable
    private data class KeyTagCase(val fkey: String, val tag: String? = null, val line: Int)

    @Serializable
    private data class ShownCase(val raw: String, val fkey: String, val shown: String, val line: Int)

    @Serializable
    private data class Rules(
        val base: List<BaseCase>,
        val names: List<NameCase>,
        val keysDiffer: List<List<String>>,
        val keyTag: List<KeyTagCase>,
        val shownName: List<ShownCase>,
        val foldTable: List<List<Int>>,
    )

    private val rules: Rules by lazy {
        // The file also holds the merge cases TitleMergeTest reads; this test skips them.
        val json = kotlinx.serialization.json.Json { ignoreUnknownKeys = true }
        json.decodeFromString(Rules.serializer(), Fixtures.text("services/title-rules-cases.json"))
    }

    /** Collects every miss so one run lists them all, then fails once. */
    private class Misses {
        val list = ArrayList<String>()
        fun check(ok: Boolean, what: () -> String) {
            if (!ok) list += what()
        }
        fun assertNone(of: String) {
            if (list.isNotEmpty()) fail("${list.size} $of failed:\n" + list.joinToString("\n"))
        }
    }

    private fun q(s: String?): String = if (s == null) "null" else "\"" + s.replace("\u0001", "\\u0001") + "\""

    // ---- the desktop's cases ------------------------------------------------------------------------

    @Test
    fun sharedTitleCases() {
        val cases = Fixtures.json("services/title-cases.json").jsonObject["cases"]!!.jsonArray
        assertEquals("title-cases.json holds the desktop's 222 cases", 222, cases.size)
        val misses = Misses()
        cases.forEachIndexed { i, c ->
            val a = c.jsonArray
            val raw = a[0].jsonPrimitive.content
            val want = TitleBase(a[1].jsonPrimitive.content, a[2].jsonPrimitive.intOrNull ?: 0)
            val got = TitleRules.base(raw)
            misses.check(got == want) { "case $i ${q(raw)}: got $got, want $want" }
        }
        misses.assertNone("of 222 shared title cases")
    }

    @Test
    fun baseCases() {
        assertEquals(47, rules.base.size)
        val misses = Misses()
        for (c in rules.base) {
            val got = TitleRules.base(c.raw)
            val at = "${c.test} (title.rs:${c.line}) ${q(c.raw)}"
            if ("base" in c.check) misses.check(got.base == c.base) { "$at: base got ${q(got.base)}, want ${q(c.base)}" }
            if ("year" in c.check) misses.check(got.year == (c.year ?: 0)) { "$at: year got ${got.year}, want ${c.year}" }
        }
        misses.assertNone("base cases")
    }

    @Test
    fun nameCases() {
        assertEquals(31, rules.names.size)
        val misses = Misses()
        for (c in rules.names) {
            val got = TitleRules.name(c.raw)
            val at = "${c.test} (index.rs:${c.line}) ${q(c.raw)}"
            if ("key" in c.check) misses.check(got.key == c.key) { "$at: key got ${q(got.key)}, want ${q(c.key)}" }
            if ("display" in c.check) misses.check(got.display == c.display) { "$at: display got ${q(got.display)}, want ${q(c.display)}" }
            if ("year" in c.check) misses.check(got.year == (c.year ?: 0)) { "$at: year got ${got.year}, want ${c.year}" }
            if ("tag" in c.check) misses.check(got.tag == c.tag) { "$at: tag got ${q(got.tag)}, want ${q(c.tag)}" }
        }
        misses.assertNone("name cases")
    }

    @Test
    fun keysThatMustDiffer() {
        assertEquals(1, rules.keysDiffer.size)
        for ((a, b) in rules.keysDiffer) {
            assertNotEquals("${q(a)} and ${q(b)} share a key", TitleRules.name(a).key, TitleRules.name(b).key)
        }
    }

    @Test
    fun keyTagCases() {
        assertEquals(3, rules.keyTag.size)
        for (c in rules.keyTag) {
            assertEquals("keyTag(${q(c.fkey)}) (index.rs:${c.line})", c.tag, TitleRules.keyTag(c.fkey))
        }
    }

    @Test
    fun shownNameCases() {
        assertEquals(2, rules.shownName.size)
        for (c in rules.shownName) {
            val got = TitleRules.shownName(TitleRules.name(c.raw).display, c.fkey)
            assertEquals("shownName(${q(c.raw)}, ${q(c.fkey)}) (index.rs:${c.line})", c.shown, got)
        }
    }

    @Test
    fun foldTableIsTheDesktopsCopy() {
        assertEquals("normalize.rs FOLD has 858 pairs", 858, rules.foldTable.size)
        assertEquals("the Kotlin copy has 858 pairs", 858, TitleRules.foldPairs)
        val misses = Misses()
        for ((from, to) in rules.foldTable) {
            val got = TitleRules.foldChar(from)
            misses.check(got == to) { "foldChar(U+%04X): got U+%04X, want U+%04X".format(from, got, to) }
        }
        misses.assertNone("fold table entries")
    }

    // ---- ported by hand -------------------------------------------------------------------------------

    @Test
    fun unicodeSpacesCountAsSpaces() {
        // Java's \s would miss NBSP; Rust's does not.
        assertEquals(TitleBase("Quillon Bay", 2019), TitleRules.base("Quillon Bay\u00A0-\u00A02019"))
        assertEquals(TitleBase("Quillon Bay", 2019), TitleRules.base("EN\u00A0-\u00A0Quillon Bay (2019)"))
        assertEquals(TitleBase("Quillon Bay", 0), TitleRules.base("\u3000Quillon Bay\u2009FHD\u202F"))
        // U+001C..U+001F are not White_Space in Rust, although Kotlin's isWhitespace says they are.
        assertEquals(TitleBase("\u001CQuillon Bay", 0), TitleRules.base("\u001CQuillon Bay"))
        assertEquals(TitleBase("", 0), TitleRules.base("  "))
        assertEquals(TitleBase("", 0), TitleRules.base("\u00A0\u2003"))
    }

    @Test
    fun lineBreaksAreSpaces() {
        // Words after the year keep it in the title, and the break collapses to a space.
        assertEquals(TitleBase("Quillon Bay - 2019 Bonus", 0), TitleRules.base("Quillon Bay - 2019\nBonus"))
        assertEquals(TitleBase("Quillon Bay", 2019), TitleRules.base("Quillon Bay\n- 2019"))
    }

    @Test
    fun caseInsensitiveTagsFollowRustsCaseFolding() {
        // Rust's (?i) compares by simple case folding: the Kelvin sign is k and the long s is s, so
        // a quality word written with them is still a quality word.
        assertEquals(TitleBase("Quillon Bay", 0), TitleRules.base("Quillon Bay (4\u212A)"))
        assertEquals(TitleBase("Quillon Bay", 0), TitleRules.base("Quillon Bay 4\u212A"))
        assertEquals(TitleBase("Velmora Drift", 0), TitleRules.base("Velmora Drift (\u017Fd)"))
        assertEquals(TitleBase("Velmora Drift", 0), TitleRules.base("Velmora Drift \u017Fd"))
        assertEquals(TitleBase("Velmora Drift", 0), TitleRules.base("Velmora Drift (\u017Fub\u017F)"))
        assertEquals(TitleBase("Velmora Drift", 0), TitleRules.base("Velmora Drift (multi-\u017Fub)"))
        assertEquals(TitleBase("Quillon Bay", 0), TitleRules.base("Quillon Bay hevc"))
        assertEquals(TitleBase("Quillon Bay", 0), TitleRules.base("Quillon Bay HeVc"))
        assertEquals(TitleBase("Quillon Bay", 0), TitleRules.base("Quillon Bay (DUAL AUDIO)"))
        assertEquals(TitleBase("Quillon Bay", 0), TitleRules.base("Quillon Bay (Dual Audio)"))
        assertEquals(TitleBase("Quillon Bay", 0), TitleRules.base("Quillon Bay IMAX"))
        assertEquals(TitleBase("Quillon Bay", 0), TitleRules.base("Quillon Bay (Multi-Sub)"))
        assertEquals(TitleBase("Quillon Bay", 0), TitleRules.base("Quillon Bay X265 H.264"))
    }

    @Test
    fun theDottedAndDotlessIAreNotI() {
        // Rust's simple case folding has no pair between i and the dotted or dotless i (U+0130,
        // U+0131): those are Turkish mappings it leaves out, and so does Android's engine. The
        // JVM's IGNORE_CASE folded them onto i, so the word vanished on the JVM alone.
        assertEquals(TitleBase("Velmora Drift \u0130MAX", 0), TitleRules.base("Velmora Drift \u0130MAX"))
        assertEquals(TitleBase("Velmora Drift \u0131max", 0), TitleRules.base("Velmora Drift \u0131max"))
        assertEquals(TitleBase("Velmora Drift (MULT\u0130)", 0), TitleRules.base("Velmora Drift (MULT\u0130)"))
        assertEquals(TitleBase("Velmora Drift (mult\u0131-sub)", 0), TitleRules.base("Velmora Drift (mult\u0131-sub)"))
        assertEquals(TitleBase("Velmora Drift (EXTEND\u0130D)", 0), TitleRules.base("Velmora Drift (EXTEND\u0130D)"))
        assertEquals(TitleBase("Velmora Drift (Rema\u0131stered)", 0), TitleRules.base("Velmora Drift (Rema\u0131stered)"))
        assertEquals(TitleBase("USA HBO \u0131MAX", 0), TitleRules.base("AM | USA HBO \u0131MAX"))
        assertEquals(TitleName("velmora drift imax", "Velmora Drift \u0130MAX", 2019, null), TitleRules.name("Velmora Drift \u0130MAX (2019)"))
        // Other look-alikes match no quality word on either side: fullwidth and modifier letters.
        assertEquals(TitleBase("Velmora Drift \uFF28\uFF24", 0), TitleRules.base("Velmora Drift \uFF28\uFF24"))
        assertEquals(TitleBase("Velmora Drift \u1D34\u1D30", 0), TitleRules.base("Velmora Drift \u1D34\u1D30"))
    }

    @Test
    fun theYearBoundsFollowTheClock() {
        // title.rs's max_year: the current UTC year plus two. A later year is part of the title.
        val thisYear = java.util.Calendar.getInstance(java.util.TimeZone.getTimeZone("UTC")).get(java.util.Calendar.YEAR)
        assertEquals(TitleBase("Velmora Drift", thisYear + 2), TitleRules.base("Velmora Drift (${thisYear + 2})"))
        assertEquals(TitleBase("Velmora Drift (${thisYear + 3})", 0), TitleRules.base("Velmora Drift (${thisYear + 3})"))
        assertEquals(TitleBase("Velmora Drift", thisYear + 2), TitleRules.base("Velmora Drift - ${thisYear + 2}"))
        assertEquals(TitleBase("Velmora Drift - ${thisYear + 3}", 0), TitleRules.base("Velmora Drift - ${thisYear + 3}"))
        assertEquals(TitleName("velmora drift", "Velmora Drift", thisYear + 2, "US"), TitleRules.name("Velmora Drift - ${thisYear + 2} (US)"))
        // The lower bound: 1900 is a year, and the patterns read none before it.
        assertEquals(TitleBase("Velmora Drift", 1900), TitleRules.base("Velmora Drift (1900)"))
        assertEquals(TitleBase("Velmora Drift (1899)", 0), TitleRules.base("Velmora Drift (1899)"))
    }

    @Test
    fun nameReadsAYearTheTagHid() {
        // First pass: the dash year with its tags is read at once, and the tag drops.
        assertEquals(TitleName("velmora drift", "Velmora Drift", 2019, "US"), TitleRules.name("Velmora Drift - 2019 (US)"))
        // Second pass: the trailing quality word hid the dash year until the tag went.
        assertEquals(TitleName("velmora drift", "Velmora Drift", 2019, "GB"), TitleRules.name("Velmora Drift - 2019 (GB) HEVC"))
        // No year left after the tag: the display is the tag-less text as it stands, not a second clean.
        assertEquals(TitleName("velmora drift hd", "Velmora Drift HD", 0, "US"), TitleRules.name("Velmora Drift HD (US)"))
    }

    @Test
    fun onlyKnownCountriesDrop() {
        assertEquals(TitleName("velmora drift (ii)", "Velmora Drift (II)", 0, null), TitleRules.name("Velmora Drift (II)"))
        assertEquals(TitleName("velmora drift", "Velmora Drift", 0, "JP"), TitleRules.name("Velmora Drift (JP)"))
        // A lone tag is the whole title.
        assertEquals(TitleName("(us)", "(US)", 0, null), TitleRules.name("(US)"))
    }

    @Test
    fun keysKeepPunctuationAndFoldAccents() {
        val a = TitleRules.name("Quillon: Bay").key
        val b = TitleRules.name("Quillon Bay").key
        assertNotEquals("punctuation keeps keys apart, unlike search", a, b)
        assertEquals(TitleRules.name("Quillón Bay").key, TitleRules.name("QUILLON BAY").key)
        assertEquals("quillon bay", TitleRules.name("Quillón Bay").key)
    }

    @Test
    fun emptyKeysFallBackToTheRawTitle() {
        assertEquals("", TitleRules.name("  ").key)
        // A lone combining mark folds to nothing either way.
        assertEquals("", TitleRules.name("́").key)
    }

    @Test
    fun foldEdges() {
        assertEquals("οδοσ", TitleRules.fold("ΟΔΟΣ"))
        assertEquals("οδοσ", TitleRules.fold("Οδός"))
        assertEquals("k", TitleRules.fold("\u212A"))
        assertEquals(0x004B, TitleRules.foldChar(0x212A))
        // Kana with a voicing mark is left out of the table on purpose: it stays as it is.
        assertEquals("が", TitleRules.fold("が"))
        assertEquals(0x304C, TitleRules.foldChar(0x304C))
        assertEquals(-1, TitleRules.foldChar(0x0300))
        assertEquals(-1, TitleRules.foldChar(0x036F))
        assertEquals(0x0370, TitleRules.foldChar(0x0370))
        assertEquals("e", TitleRules.fold("è"))
        // Letters without a decomposition stay.
        assertEquals("ø æ ß ł", TitleRules.fold("Ø Æ ß Ł"))
        // A letter outside the BMP survives the code point walk.
        assertEquals(0x105D2, TitleRules.foldChar(0x105C9))
        assertEquals(String(Character.toChars(0x105D2)), TitleRules.fold(String(Character.toChars(0x105C9))))
        assertEquals("quillon bay", TitleRules.fold("QUILLON BAY"))
    }

    @Test
    fun foldIgnoresTheDefaultLocale() {
        val saved = java.util.Locale.getDefault()
        try {
            java.util.Locale.setDefault(java.util.Locale.forLanguageTag("tr"))
            assertEquals("quillin", TitleRules.fold("QUILLIN"))
            assertEquals("quıllın", TitleRules.fold("QUıLLıN"))
            assertEquals("velmora drift", TitleRules.name("VELMORA DRIFT (2019)").key)
        } finally {
            java.util.Locale.setDefault(saved)
        }
    }

    @Test
    fun keyTagAndShownName() {
        assertEquals("US", TitleRules.keyTag("velmora drift\u0001US"))
        assertNull(TitleRules.keyTag("\u0001src|movie|7"))
        assertEquals("Velmora Drift (US)", TitleRules.shownName("Velmora Drift", "velmora drift\u0001US"))
        assertEquals("Velmora Drift", TitleRules.shownName("Velmora Drift", "\u0001src|movie|7"))
    }

    @Test
    fun providerYears() {
        assertEquals(0, TitleRules.providerYear("1899"))
        assertEquals(1900, TitleRules.providerYear("1900"))
        assertEquals(2019, TitleRules.providerYear("2019"))
        assertEquals(2019, TitleRules.providerYear(" 2019 "))
        assertEquals(2100, TitleRules.providerYear("2100"))
        assertEquals(0, TitleRules.providerYear("2101"))
        assertEquals(0, TitleRules.providerYear(""))
        assertEquals(0, TitleRules.providerYear(null))
        assertEquals(0, TitleRules.providerYear("2019-05-01"))
        assertEquals(0, TitleRules.providerYear("99999999999"))
        // Only ASCII digits are a year, as on the desktop: other scripts' digits and fullwidth ones are not.
        assertEquals(0, TitleRules.providerYear("\u0662\u0660\u0661\u0669"))
        assertEquals(0, TitleRules.providerYear("\uFF12\uFF10\uFF11\uFF19"))
        assertEquals(0, TitleRules.providerYear("\u0968\u0966\u0967\u096F"))
    }

    @Test
    fun ratings() {
        assertNull(TitleRules.rating("0"))
        assertEquals(7.4, TitleRules.rating("7.4")!!, 0.0)
        assertEquals(7.5, TitleRules.rating("7.45")!!, 0.0)
        assertEquals(10.0, TitleRules.rating("12")!!, 0.0)
        assertEquals(0.1, TitleRules.rating("0.05")!!, 0.0)
        assertNull(TitleRules.rating("-3"))
        assertNull(TitleRules.rating(""))
        assertNull(TitleRules.rating(null))
        assertNull(TitleRules.rating("n/a"))
        assertNull(TitleRules.rating("NaN"))
        assertEquals(10.0, TitleRules.rating("Infinity")!!, 0.0)
    }

    @Test
    fun originCountries() {
        assertEquals(52, TitleRules.ORIGIN_COUNTRIES.size)
        assertTrue("US" in TitleRules.ORIGIN_COUNTRIES)
        assertTrue("TV" !in TitleRules.ORIGIN_COUNTRIES)
    }

    @Test
    fun longNoiseStaysFast() {
        // A runaway provider title must not stall the index build.
        val noise = "Quillon Bay " + "-".repeat(5000) + " [" + "x".repeat(5000)
        val started = System.nanoTime()
        TitleRules.name(noise)
        val ms = (System.nanoTime() - started) / 1_000_000
        assertTrue("name() took $ms ms on a 10,000-character title", ms < 2000)
    }

    // ---- trying to break it ---------------------------------------------------------------------------

    @Test
    fun titlesWithNothingButNoise() {
        assertEquals(TitleBase("", 0), TitleRules.base(""))
        assertEquals(TitleName("", "", 0, null), TitleRules.name(""))
        // Stripping everything gives the trimmed original back.
        assertEquals(TitleBase("[4K] (HD)", 0), TitleRules.base(" [4K] (HD) "))
        assertEquals("[4k] (hd)", TitleRules.name("[4K] (HD)").key)
        assertEquals(TitleBase("HD", 0), TitleRules.base("HD"))
        assertEquals(TitleBase("FHD", 0), TitleRules.base("FHD HEVC"))
        // A lone year is a title, with no year of its own; in brackets it is a year with no title.
        assertEquals(TitleBase("2019", 0), TitleRules.base("2019"))
        assertEquals(TitleBase("(2019)", 2019), TitleRules.base("(2019)"))
        assertEquals(TitleName("(2019)", "(2019)", 2019, null), TitleRules.name("(2019)"))
        // A prefix with nothing after it is the whole title, less the edge marks.
        assertEquals(TitleBase("EN", 0), TitleRules.base("EN -"))
        assertEquals(TitleBase("EN", 0), TitleRules.base("|EN|"))
    }

    @Test
    fun nestedBracketsAndMixedScripts() {
        // A bracket closes at its first closer, as in Rust.
        assertEquals(TitleBase("Quillon ] Bay", 0), TitleRules.base("Quillon [Drift [Cut]] Bay"))
        assertEquals(TitleBase("Quillon Bay (Drift (Cut))", 0), TitleRules.base("Quillon Bay (Drift (Cut))"))
        assertEquals(TitleName("οδοσ quillon", "Οδός Quillon", 2019, null), TitleRules.name("Οδός Quillon (2019)"))
        assertEquals(TitleName("東京 drift", "東京 Drift", 2019, "JP"), TitleRules.name("東京 Drift - 2019 (JP)"))
        assertEquals("ქალაქი velmora", TitleRules.name("ქალაქი Velmora").key)
        // A character outside the BMP in the middle of the tag rules.
        assertEquals(TitleBase("Quillon 🎬 Bay", 2019), TitleRules.base("Quillon 🎬 Bay - 2019 [4K]"))
    }

    @Test
    fun hostileTitlesStayFast() {
        val n = 100_000
        val hostile = listOf(
            "brackets that never close" to "[".repeat(n),
            "dash years with open tags" to "Quillon" + " -2019[".repeat(n / 7),
            "dash years with closed tags" to "Quillon - 2019" + " [x]".repeat(n / 4) + " z",
            "quality words" to "Quillon" + " hd".repeat(n / 3),
            "a long run of spaces" to "Quillon" + " ".repeat(n) + "x",
            "separators before a word" to "Quillon" + ".".repeat(n) + "hd",
            "dashes after a prefix" to "EN - " + "-".repeat(n),
            "tags after a prefix" to "EN - 2019" + " [x]".repeat(n / 4),
            "open parentheses" to "( ".repeat(n / 2),
            "spaces before an origin tag" to "Quillon" + "\u00A0".repeat(n) + "(US)x",
            "the first test's noise" to "Quillon Bay " + "-".repeat(n / 2) + " [" + "x".repeat(n / 2),
        )
        TitleRules.name("Warm Up - 2019 [4K]")
        // Linear work takes a few milliseconds on the JVM. On the TV emulator's runtime the same
        // linear work is several times slower, so RUN/tools/art-tests.sh passes a larger limit there;
        // a quadratic loop still blows well past it (9 seconds before the loops were fixed).
        val limitMs = System.getProperty("tsr.hostileLimitMs")?.toLongOrNull() ?: 500L
        val slow = ArrayList<String>()
        val times = ArrayList<String>()
        for ((what, title) in hostile) {
            val started = System.nanoTime()
            TitleRules.name(title)
            val ms = (System.nanoTime() - started) / 1_000_000
            times += "$what: $ms ms"
            if (ms >= limitMs) slow += "$what: $ms ms on ${title.length} characters"
        }
        // The times go to standard output so a device run can report them.
        println("hostile titles (limit $limitMs ms): " + times.joinToString("; "))
        if (slow.isNotEmpty()) fail(slow.joinToString("\n"))
    }

    @Test
    fun theRewrittenLoopsMatchTheRustShapes() {
        // The two loops that walk a title without resetting a matcher (dashYear's head search and
        // base's trailing quality words) see the most work on titles holding many dash years or a
        // long run of quality words. The general differential test above rarely builds those, so
        // these pieces do, against the same Rust shapes.
        val pieces = listOf(
            "Quillon", "Bay", "x", " - 2019", " -2019", " – 2005", " - 1850", " - 2099", " -  2019", "-2019", " - 19",
            " - 2019[", " - 2019(", "[x]", "(x)", "[", "(", "]", ")", " [4K]", " (US)", " (GB)",
            " hd", " HD", ".hd", "_fhd", "|HEVC", "-x264", " h.264", " multi-sub", " MULTI SUB", " 3d", " hdr10",
            "..", " ", "\u00A0", "\u3000", "-", "|", "hd", "4k", "Kk",
            " IMAX", " \u0130MAX", " \u0131max", " MULT\u0130", " 4\u212A", " \u017Fd", ".\u017FD",
        )
        val random = java.util.Random(20261220)
        val misses = ArrayList<String>()
        repeat(20_000) {
            val title = buildString { repeat(1 + random.nextInt(24)) { append(pieces[random.nextInt(pieces.size)]) } }
            val want = RustShapes.name(title)
            val got = TitleRules.name(title)
            if (got != want && misses.size < 20) misses += "${q(title)}: got $got, want $want"
            val wantBase = RustShapes.base(title)
            val gotBase = TitleRules.base(title)
            if (gotBase != wantBase && misses.size < 20) misses += "base ${q(title)}: got $gotBase, want $wantBase"
        }
        // A few long ones with hundreds of dash-year candidates and quality words.
        repeat(40) {
            val title = buildString {
                append("Quillon")
                repeat(200 + random.nextInt(200)) { append(pieces[3 + random.nextInt(pieces.size - 3)]) }
            }
            val want = RustShapes.name(title)
            val got = TitleRules.name(title)
            if (got != want && misses.size < 20) misses += "${q(title)}: got $got, want $want"
            val wantBase = RustShapes.base(title)
            val gotBase = TitleRules.base(title)
            if (gotBase != wantBase && misses.size < 20) misses += "base ${q(title)}: got $gotBase, want $wantBase"
        }
        // Built to end in many dash years with tags after them, and in long runs of quality words.
        for (k in listOf(1, 2, 3, 7, 50)) {
            for (tail in listOf(" -2019[", " - 2019 [x]", " - 2019 (x", " hd", ".fhd", " - 2019 hd", " hd [x]")) {
                val title = "Quillon" + tail.repeat(k)
                for (t in listOf(title, "$title x", "$title [y]", "$title (US)", "EN - $title")) {
                    if (TitleRules.name(t) != RustShapes.name(t) && misses.size < 20) misses += "${q(t)}: got ${TitleRules.name(t)}, want ${RustShapes.name(t)}"
                    if (TitleRules.base(t) != RustShapes.base(t) && misses.size < 20) misses += "base ${q(t)}: got ${TitleRules.base(t)}, want ${RustShapes.base(t)}"
                }
            }
        }
        if (misses.isNotEmpty()) fail(misses.joinToString("\n"))
    }

    @Test
    fun theRepairedPatternsMatchTheRustShapes() {
        // TitleRules writes title.rs's patterns for a backtracking engine (see its comment). Here
        // the patterns as Rust spells them, which give the same answers but slowly on long titles,
        // check that on generated titles built from the pieces the rules look at.
        val pieces = listOf(
            "Quillon", "Bay", "x", "IT", "EN", "D+", "4K", "4K-EN", "ZORB", "1917", "2019", "2005", "1850", "2099",
            " ", " ", "  ", "\u00A0", "\u3000", "\n", "-", "–", " - ", "|", ":", ".", "_", ",",
            "[", "]", "(", ")", "[EN]", "|FR|", "(US)", "(GB)", "(II)", "(TV)", "(4K)", "[MULTI-SUB]",
            "HD", "fhd", "HEVC", "x264", "h.264", "multi-sub", "MULTI SUB", "3D", "\u212Ak", "Οδός", "東京",
            "IMAX", "\u0130MAX", "\u0131max", "(MULT\u0130)", "(mult\u0131-sub)", "(Mult\u0131)", "(4\u212A)", "4\u212A", "(H\u212A)",
            "(\u017Fd)", "\u017Fd", "(dual audio)", "(DUAL AUDIO)", "(D\u0130AL AUDIO)", "(\u017Fub\u017F)", "(EXTEND\u0130D)", "\uFF28\uFF24",
        )
        val random = java.util.Random(20261219)
        val misses = ArrayList<String>()
        repeat(40_000) {
            val title = buildString { repeat(1 + random.nextInt(12)) { append(pieces[random.nextInt(pieces.size)]) } }
            val want = RustShapes.name(title)
            val got = TitleRules.name(title)
            if (got != want && misses.size < 20) misses += "${q(title)}: got $got, want $want"
            val wantBase = RustShapes.base(title)
            val gotBase = TitleRules.base(title)
            if (gotBase != wantBase && misses.size < 20) misses += "base ${q(title)}: got $gotBase, want $wantBase"
        }
        if (misses.isNotEmpty()) fail(misses.joinToString("\n"))
    }

    // ---- the faster rules against the rules before them ------------------------------------------------

    /** Every string in a JSON tree, keys left out. */
    private fun strings(e: kotlinx.serialization.json.JsonElement, into: MutableCollection<String>) {
        when (e) {
            is kotlinx.serialization.json.JsonPrimitive -> if (e.isString) into += e.content
            is kotlinx.serialization.json.JsonArray -> e.forEach { strings(it, into) }
            is kotlinx.serialization.json.JsonObject -> e.values.forEach { strings(it, into) }
        }
    }

    /** What the shared fixtures hold: every string of every JSON file and every line of every playlist, whole and after its last comma. */
    private fun fixtureNames(): Set<String> {
        val out = LinkedHashSet<String>()
        Fixtures.root.walkTopDown().filter { it.isFile }.forEach { f ->
            when (f.extension.lowercase()) {
                "json" -> try {
                    strings(Model.json.parseToJsonElement(f.readText()), out)
                } catch (e: Exception) {
                    // A fixture that is broken JSON on purpose still gives its lines.
                    out += f.readLines()
                }
                "m3u", "m3u8", "txt" -> f.readLines().forEach { line ->
                    out += line
                    out += line.substringAfterLast(',')
                }
            }
        }
        return out
    }

    private val decorPrefixes = listOf(
        "", "", "", "EN - ", "EN-US - ", "4K - ", "4K-EN - ", "D+ - ", "NF - ", "EN | ", "EN| ", "|EN| ", "[EN] ", "(EN) ", "|FR| - ", "EN: ", "VOD: ", "CSI: ",
        "DE - ", "AR - ", "A+ - ", "UHD - ", "  ", "EN -", "EN  -  ", "en - ", "EN – ", "2019 - ", "1917 - ", "X - ", "ENGL - ", "E1 - ", "4K: ", "LAT: ",
    )
    private val decorTails = listOf(
        "", "", "", " (2019)", " (1987)", " [2021]", " - 2019", " – 2005", " -2019", " (2019) (US)", " (US)", " (GB)", " (XX)", " (us)", " (USA)", " - 2019 (US)",
        " - 2019 (US) FHD", " FHD", " HD", " 4K", " [4K]", " (4K)", " (HD)", " HEVC", " 1080p HEVC", " x264", " h.264", " H264", " multi-sub", " MULTI SUB",
        " (MULTI)", " (dual audio)", " 3D", " IMAX", ".hd", "_fhd", " |HEVC", "  ", " -", " (2099)", " (1850)", " ( 2019 )", " (2019) [MULTI-SUB]", " hdr10",
        " Part 2", " II", " 2", " vost", " VOSTFR", " sub", " multi", " 265", " h.265 ", " (US) ", " (2019) HD ", ": The Return", " - The Return", " [x]",
    )

    @Test
    fun theFasterRulesAnswerAsTheRulesBeforeThem() {
        // The rules run each pattern only on a title that can match it, through one matcher per
        // thread. TitleRulesBefore is what they were before that: every pattern on every title.
        // The index stores the answers and merges on them, so they must be the same answers.
        val names = LinkedHashSet<String>()
        val random = java.util.Random(20261220)
        fun <T> pick(list: List<T>): T = list[random.nextInt(list.size)]

        // 1. The fixtures, as they are and decorated the way providers decorate titles.
        val fixtures = fixtureNames()
        assertTrue("the shared fixtures hold names (${fixtures.size})", fixtures.size > 1000)
        names += fixtures
        for (raw in fixtures) {
            if (raw.length > 200) continue
            repeat(4) { names += pick(decorPrefixes) + raw + pick(decorTails) }
            names += raw.uppercase()
            names += raw.lowercase()
            names += raw.replace(" ", "  ")
            names += raw.replace(' ', ' ')
            names += " $raw "
        }
        // 2. Invented titles with the decorations, stacked up to twice: the bulk of a real library.
        repeat(150_000) { i ->
            val title = StreamingFixtures.title(i * 7919L)
            val prefix = pick(decorPrefixes) + if (random.nextInt(8) == 0) pick(decorPrefixes) else ""
            val tail = pick(decorTails) + if (random.nextInt(4) == 0) pick(decorTails) else ""
            names += prefix + title + tail
        }
        // 3. Random strings of the pieces the patterns look at, which a provider would never send.
        val pieces = decorPrefixes + decorTails + listOf(
            "Quillon", "Bay", "x", "IT", "EN", "D+", "4K", "4K-EN", "ZORB", "1917", "2019", "2005", "1850", "2099",
            " ", "  ", " ", "　", "\n", "\t", "-", "–", " - ", "|", ":", ".", "_", ",", "+", "#", "###", "=== ", "~~~",
            "[", "]", "(", ")", "[EN]", "|FR|", "(US)", "(GB)", "(II)", "(TV)", "(4K)", "[MULTI-SUB]",
            "HD", "fhd", "HEVC", "x264", "h.264", "multi-sub", "MULTI SUB", "3D", "Kk", "Οδός", "東京", "🎬",
            "IMAX", "İMAX", "ımax", "(MULTİ)", "(multı-sub)", "(4K)", "4K", "(HK)", " 4K", " ſd", ".ſD",
            "(ſd)", "ſd", "(dual audio)", "(DUAL AUDIO)", "(ſubſ)", "ＨＤ", " multı", " ſub", " multiſub", " MULTIſUB",
            " - 2019[", " - 2019(", "[x]", "(x)", " hd", ".hd", "-x264", " h.264", " hdr10", "..", "hd", "4k", "Kk", "sub", "264", "h", "multi",
        )
        repeat(320_000) {
            names += buildString { repeat(1 + random.nextInt(10)) { append(pick(pieces)) } }
        }
        // 4. Long titles: many dash years, many quality words, long runs.
        repeat(60) {
            names += buildString {
                append("Quillon")
                repeat(100 + random.nextInt(300)) { append(pick(pieces)) }
            }
        }
        for (k in listOf(1, 2, 3, 7, 50, 2_000)) {
            for (tail in listOf(" -2019[", " - 2019 [x]", " - 2019 (x", " hd", ".fhd", " - 2019 hd", " hd [x]", " ", ".", "(", "[", " (US)")) {
                val title = "Quillon" + tail.repeat(k)
                names += listOf(title, "$title x", "$title [y]", "$title (US)", "EN - $title", "$title hd")
            }
        }
        // 5. Every character of the basic plane, doubled inside a title, single at its end and in
        // front of a quality word: the hand-written space, separator and edge tests against the
        // patterns' classes.
        for (code in 0..0xFFFF) {
            val c = code.toChar()
            names += "Quillon$c${c}Bay"
            names += "Quillon Bay$c"
            names += "Quillon${c}hd"
        }
        assertTrue("the set is large (${names.size})", names.size > 600_000)

        val misses = ArrayList<String>()
        fun compare(list: List<String>) {
            for (name in list) {
                val base = TitleRules.base(name)
                val wantBase = TitleRulesBefore.base(name)
                val got = TitleRules.name(name)
                val want = TitleRulesBefore.name(name)
                if (base != wantBase || got != want) {
                    synchronized(misses) {
                        if (misses.size < 20) misses += "${q(name.take(200))}: got $base and $got, before $wantBase and $want"
                    }
                }
            }
        }
        val all = names.toList()
        compare(all)
        // Four threads at once over the same names: each thread has matchers of its own.
        val slice = all.filterIndexed { i, _ -> i % 8 == 0 }
        val threads = (0 until 4).map { Thread { compare(slice) }.apply { start() } }
        threads.forEach { it.join() }
        if (misses.isNotEmpty()) fail("${misses.size} of ${all.size} names differ, among them:\n" + misses.joinToString("\n"))
    }

    @Test
    fun theYearOfAnInstantIsTheCalendars() {
        // plausibleYear reads the clock for every title with a year, so the year comes from
        // arithmetic on the milliseconds instead of a Calendar each time.
        val calendar = java.util.Calendar.getInstance(java.util.TimeZone.getTimeZone("UTC"))
        fun year(ms: Long): Int = calendar.apply { timeInMillis = ms }.get(java.util.Calendar.YEAR)
        val day = 86_400_000L
        val random = java.util.Random(7)
        val instants = ArrayList<Long>()
        // Around every turn of the year from 1970 to 2200, to the millisecond, and any instant in between.
        for (y in 1970..2200) {
            calendar.clear()
            calendar.set(y, 0, 1)
            val start = calendar.timeInMillis
            instants += listOf(start - 1, start, start + 1, start - day, start + day, start + 59 * day, start + 60 * day, start + 365 * day)
        }
        repeat(20_000) { instants += (random.nextDouble() * 7.3e12).toLong() }
        instants += listOf(0L, 1L, day - 1, System.currentTimeMillis())
        for (ms in instants) assertEquals("the year of $ms", year(ms), TitleRules.utcYear(ms))
    }

    /** title.rs and index.rs:127 as Rust spells them, with only the substitutions of contract A 4.3. */
    private object RustShapes {
        private const val M = "\\t\\n\\u000B\\f\\r \\u0085\\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000"
        private const val S = "[$M]"
        private val COLON_CODES = setOf(
            "AL", "AR", "AT", "AU", "BE", "BG", "BR", "CA", "CH", "CN", "CZ", "DE", "DK", "EN", "ES", "EX",
            "FI", "FR", "GR", "HR", "HU", "IE", "IL", "IN", "IR", "IT", "JP", "KR", "KU", "LAT", "MX",
            "NL", "NO", "PK", "PL", "PT", "RO", "RS", "RU", "SE", "SI", "SK", "SQ", "TR", "UA", "UK", "US",
            "VOD", "VOSE", "4K",
        )
        private val BRACKET_PREFIX = Regex("^$S*(?:\\|[^|$M]{1,8}\\||\\[[^\\]$M]{1,8}\\]|\\([A-Za-z]{2,3}\\))$S*[-:|]?$S*")
        private val DASH_PREFIX = Regex("^$S*((?:[A-Z0-9]{1,3}[A-Z]\\+?|[A-Z]\\+)(?:[-_](?:[A-Z]{2,4}\\+?|[A-Z]\\+))?)$S*(?:$S-|\\|)$S+")
        private val YEAR_OR_TAGS = Regex("^(?:$S|[-–]|(?:19|20)[0-9]{2}|\\[[^\\]]*\\]|\\([^)]*\\))*\\z")
        private val YEAR_NUMBER = Regex("(?:19|20)[0-9]{2}")
        private val COLON_PREFIX = Regex("^$S*([A-Z0-9]{2,4})$S*:$S+")
        private val PAREN_YEAR = Regex("[(\\[]$S*((?:19|20)[0-9]{2})$S*[)\\]]")
        private val DASH_YEAR = Regex("$S[-–]$S*((?:19|20)[0-9]{2})((?:$S*(?:\\[[^\\]]*\\]|\\([^)]*\\)))*)$S*\\z")
        private val BRACKET_TAG = Regex("\\[[^\\]]*\\]")
        // The two (?i) patterns, matched against caseFolded(s) with their words in lower case and no
        // flag, so the reference spells Rust's meaning of (?i) and not the JVM's.
        private val PAREN_TAG = Regex(
            "\\($S*(?:4k|uhd|fhd|hd|sd|hdr|hdr10|dv|1080p|720p|2160p|480p|hevc|x26[45]|h\\.?26[45]|multi(?:[- ]?sub)?|vostfr|vost|vf|vo|" +
                "dual(?: audio)?|sub(?:bed|s)?|dubbed|extended|remastered|imax|3d)$S*\\)",
        )
        private val TRAILING_QUALITY = Regex(
            "[$M._|-]+(?:4k|uhd|fhd|hd|sd|hdr|hdr10|1080p|720p|2160p|480p|hevc|x26[45]|h\\.?26[45]|multi(?:[- ]?sub)?|" +
                "vostfr|vost|dual|imax|3d)$S*\\z",
        )

        /**
         * [s] under Rust's simple case folding, restricted to what can meet a character of the two
         * patterns: ASCII capitals, the Kelvin sign (to k) and the long s (to s). Nothing else in
         * Unicode simple-folds to a letter, digit or mark of those patterns, and the dotted and
         * dotless i (U+0130, U+0131) have no simple folding at all. One UTF-16 unit maps to one, so
         * a match's range is the same in [s].
         */
        private fun caseFolded(s: String): String = buildString(s.length) {
            for (c in s) append(if (c in 'A'..'Z') c + 32 else if (c == 'K') 'k' else if (c == 'ſ') 's' else c)
        }
        private val SPACES = Regex("$S+")
        private val ORIGIN_TAG = Regex("$S*\\(([A-Z]{2})\\)$S*\\z")
        private val ws = Regex(S)

        private fun isWs(c: Char) = ws.matches(c.toString())
        private fun year(t: String): Int = t.toInt().let { if (it in 1900..java.util.Calendar.getInstance(java.util.TimeZone.getTimeZone("UTC")).get(java.util.Calendar.YEAR) + 2) it else 0 }
        private fun quality(token: String) = token.split('-', '_').any { it in setOf("4K", "UHD", "FHD", "HD", "SD") }

        fun base(title: String): TitleBase {
            val original = title.trim(::isWs)
            var s = original
            var year = 0
            for (attempt in 0 until 3) {
                val before = s.length
                BRACKET_PREFIX.find(s)?.let { if (it.range.last + 1 < s.length) s = s.substring(it.range.last + 1) }
                DASH_PREFIX.find(s)?.let {
                    val end = it.range.last + 1
                    val rest = s.substring(end)
                    val onlyYear = YEAR_OR_TAGS.containsMatchIn(rest) && YEAR_NUMBER.findAll(rest).count() <= 1
                    if (end < s.length && (quality(it.groupValues[1]) || !onlyYear)) s = rest
                }
                COLON_PREFIX.find(s)?.let { if (it.groupValues[1] in COLON_CODES && it.range.last + 1 < s.length) s = s.substring(it.range.last + 1) }
                if (s.length == before) break
            }
            PAREN_YEAR.find(s)?.let { m -> year(m.groupValues[1]).takeIf { it > 0 }?.let { year = it; s = s.replaceRange(m.range, " ") } }
            if (year == 0) {
                DASH_YEAR.find(s)?.let { m ->
                    year(m.groupValues[1]).takeIf { it > 0 }?.let { year = it; s = s.substring(0, m.range.first) + " " + m.groupValues[2] }
                }
            }
            s = BRACKET_TAG.replace(s, " ")
            s = PAREN_TAG.findAll(caseFolded(s)).toList().asReversed().fold(s) { t, m -> t.replaceRange(m.range, " ") }
            while (true) {
                val next = TRAILING_QUALITY.find(caseFolded(s))?.let { s.removeRange(it.range) } ?: s
                if (next.length == s.length || next.trim(::isWs).isEmpty()) break
                s = next
            }
            s = SPACES.replace(s, " ").trim { isWs(it) || it in "-–:|_.," }
            return TitleBase(s.ifEmpty { original }, year)
        }

        fun name(raw: String): TitleName {
            val b = base(raw)
            var display = b.base
            var year = b.year
            var tag: String? = null
            ORIGIN_TAG.find(display)?.let { m ->
                val kept = display.substring(0, m.range.first).trimEnd(::isWs)
                if (kept.isNotEmpty() && m.groupValues[1] in TitleRules.ORIGIN_COUNTRIES) {
                    tag = m.groupValues[1]
                    display = kept
                    if (year == 0) base(kept).takeIf { it.year != 0 }?.let { display = it.base; year = it.year }
                }
            }
            return TitleName(TitleRules.fold(display.trim(::isWs)).ifEmpty { TitleRules.fold(raw.trim(::isWs)) }, display, year, tag)
        }
    }
}
