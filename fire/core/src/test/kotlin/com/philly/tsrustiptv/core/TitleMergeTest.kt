package com.philly.tsrustiptv.core

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

/** One copy of a title as the whole-list helper reads it. [rank] is TitleMerge.rank of its group and position. */
internal data class TestCopy(val ref: String, val name: TitleName, val providerYear: String?, val rank: Long)

/** A merged title: its resolved key and year, and its copies in (rank, ref) order, so copies[0] is the preferred one. */
internal data class TestTitle(val fkey: String, val ryear: Int, val copies: List<TestCopy>)

/**
 * The whole-list merge the index does block by block, for tests only (contract A 7): groups the
 * copies by keyInput(...).base, runs resolveBase once per group, then gathers them by (fkey, ryear).
 * Titles come back sorted by (fkey, ryear), so a test reads them in a fixed order.
 */
internal fun mergeAll(copies: List<TestCopy>): List<TestTitle> {
    val inputs = copies.map { TitleMerge.keyInput(it.name, it.ref, it.providerYear) }
    val byBase = LinkedHashMap<String, MutableList<Int>>()
    inputs.forEachIndexed { i, k -> byBase.getOrPut(k.base) { ArrayList() }.add(i) }
    val titles = HashMap<Pair<String, Int>, MutableList<TestCopy>>()
    for (members in byBase.values) {
        val resolved = TitleMerge.resolveBase(members.map { inputs[it] })
        members.forEachIndexed { j, i ->
            titles.getOrPut(resolved[j].fkey to resolved[j].ryear) { ArrayList() }.add(copies[i])
        }
    }
    return titles.entries
        .map { (k, v) -> TestTitle(k.first, k.second, v.sortedWith(compareBy<TestCopy>({ it.rank }, { it.ref }))) }
        .sortedWith(compareBy<TestTitle>({ it.fkey }, { it.ryear }))
}

/**
 * TitleMerge against the desktop's key_years and resolve_base cases (exported to
 * roku/tests/fixtures/services/title-rules-cases.json), the rank test of index.rs ported by hand,
 * and invented catalogs through mergeAll.
 */
class TitleMergeTest {
    @Serializable
    private data class KeyYearsCase(val copies: List<List<Int>>, val years: List<Int>, val line: Int)

    @Serializable
    private data class ResolveCopy(val id: String, val base: String, val tag: String? = null, val year: Int, val pyear: Int)

    @Serializable
    private data class ResolveKey(val id: String, val fkey: String, val year: Int)

    @Serializable
    private data class ResolveCase(val copies: List<ResolveCopy>, val keys: List<ResolveKey>, val line: Int)

    @Serializable
    private data class Cases(val keyYears: List<KeyYearsCase>, val resolve: List<ResolveCase>)

    private companion object {
        // One instance for the class: kotlinx.serialization warns when a format is built per use.
        val lenientJson = Json { ignoreUnknownKeys = true }
    }

    private val cases: Cases by lazy {
        // The same file holds the title cases TitleRulesTest reads.
        lenientJson.decodeFromString(Cases.serializer(), Fixtures.text("services/title-rules-cases.json"))
    }

    private fun q(s: String?): String = if (s == null) "null" else "\"" + s.replace("\u0001", "\\u0001") + "\""

    private val plain = FacetSet.EMPTY
    private val uhd = FacetSet.EMPTY + ServiceFacet.UHD
    private val dolbyVision = FacetSet.EMPTY + ServiceFacet.DOLBY_VISION
    private val hevc = FacetSet.EMPTY + ServiceFacet.HEVC
    private val audio = FacetSet.EMPTY + ServiceFacet.DOLBY_AUDIO

    private fun copy(source: String, id: String, title: String, providerYear: String? = null, rank: Long = 0L) =
        TestCopy(ref(source, Kind.MOVIE, id), TitleRules.name(title), providerYear, rank)

    // ---- the desktop's cases ------------------------------------------------------------------------

    @Test
    fun keyYearsCases() {
        assertEquals("index.rs key_years asserts 11 cases", 11, cases.keyYears.size)
        val misses = ArrayList<String>()
        for (c in cases.keyYears) {
            val got = TitleMerge.keyYears(
                IntArray(c.copies.size) { c.copies[it][0] },
                IntArray(c.copies.size) { c.copies[it][1] },
            ).toList()
            if (got != c.years) misses += "keyYears ${c.copies} (index.rs:${c.line}): got $got, want ${c.years}"
        }
        if (misses.isNotEmpty()) fail(misses.joinToString("\n"))
    }

    @Test
    fun resolveCases() {
        assertEquals("index.rs resolve_base asserts 3 cases", 3, cases.resolve.size)
        val misses = ArrayList<String>()
        for (c in cases.resolve) {
            val got = TitleMerge.resolveBase(c.copies.map { KeyInput(it.base, it.tag, it.year, it.pyear) })
            assertEquals("one result per copy (index.rs:${c.line})", c.copies.size, got.size)
            val byId = c.copies.indices.associate { c.copies[it].id to got[it] }
            for (want in c.keys) {
                val g = byId.getValue(want.id)
                if (g.fkey != want.fkey || g.ryear != want.year) {
                    misses += "resolve (index.rs:${c.line}) copy ${want.id}: got (${q(g.fkey)}, ${g.ryear}), want (${q(want.fkey)}, ${want.year})"
                }
            }
        }
        if (misses.isNotEmpty()) fail(misses.joinToString("\n"))
    }

    // ---- rank, ported from index.rs:1219-1248 -------------------------------------------------------

    @Test
    fun rankOrdersLanguageThenQualityThenPositions() {
        fun rank(lang: String?, f: FacetSet, s: Long, c: Long, i: Long) = TitleMerge.rank(lang, f, s, c, i)
        assertTrue(rank(null, plain, 9, 9, 9) < rank("multisub", plain, 0, 0, 0))
        assertTrue(rank("en", uhd, 0, 0, 0) < rank("multisub", plain, 0, 0, 0))
        assertTrue(rank("multisub", uhd, 0, 0, 0) < rank("fr", plain, 0, 0, 0))
        assertTrue(rank(null, plain, 5, 0, 0) < rank(null, audio, 0, 0, 0))
        assertTrue(rank(null, audio, 5, 0, 0) < rank(null, hevc, 0, 0, 0))
        assertTrue(rank(null, hevc, 5, 0, 0) < rank(null, uhd, 0, 0, 0))
        assertTrue(rank(null, plain, 0, 9, 9) < rank(null, plain, 1, 0, 0))
        assertTrue(rank(null, plain, 0, 0, 9) < rank(null, plain, 0, 1, 0))
        assertTrue(rank(null, plain, 0, 0, 0) < rank(null, plain, 0, 0, 1))
        // Out-of-range positions clamp instead of spilling into other parts.
        assertTrue(rank(null, plain, 0, 0, Long.MAX_VALUE) < rank(null, plain, 0, 1, 0))
        assertEquals(rank(null, plain, 0, 0, 0), rank(null, plain, 0, -5, 0))
        assertTrue(
            rank("fr", uhd, TitleMerge.SOURCE_MAX + 9, TitleMerge.CATEGORY_MAX + 9, TitleMerge.ITEM_MAX + 9) > 0,
        )
    }

    @Test
    fun rankClampsEachPartToItsOwnBits() {
        val all = TitleMerge.rank("fr", uhd, Long.MAX_VALUE, Long.MAX_VALUE, Long.MAX_VALUE)
        assertEquals((2L shl 60) or (3L shl 58) or (TitleMerge.SOURCE_MAX shl 44) or (TitleMerge.CATEGORY_MAX shl 24) or TitleMerge.ITEM_MAX, all)
        assertEquals(0L, TitleMerge.rank(null, plain, Long.MIN_VALUE, -1, -1))
        assertEquals(16383L, TitleMerge.SOURCE_MAX)
        assertEquals(1048575L, TitleMerge.CATEGORY_MAX)
        assertEquals(16777215L, TitleMerge.ITEM_MAX)
    }

    @Test
    fun languageAndQualityRanks() {
        assertEquals(0, TitleMerge.languageRank(null))
        assertEquals(0, TitleMerge.languageRank("en"))
        assertEquals(1, TitleMerge.languageRank("multisub"))
        assertEquals(2, TitleMerge.languageRank("fr"))
        // Only the bare "en" counts as English, as on the desktop.
        assertEquals(2, TitleMerge.languageRank("en-GB"))
        assertEquals(2, TitleMerge.languageRank(""))

        assertEquals(0, TitleMerge.qualityRank(plain))
        assertEquals(1, TitleMerge.qualityRank(audio))
        assertEquals(2, TitleMerge.qualityRank(hevc))
        assertEquals(3, TitleMerge.qualityRank(uhd))
        assertEquals(3, TitleMerge.qualityRank(dolbyVision))
        assertEquals(3, TitleMerge.qualityRank(hevc + ServiceFacet.UHD + ServiceFacet.DOLBY_AUDIO))
        assertEquals(2, TitleMerge.qualityRank(hevc + ServiceFacet.DOLBY_AUDIO))
        // Facets that say nothing of the picture or sound leave a copy plain.
        assertEquals(0, TitleMerge.qualityRank(FacetSet.EMPTY + ServiceFacet.KIDS + ServiceFacet.DOCS))
    }

    @Test
    fun theShownCopyIsTheUnlockedOneEvenAtAWorseRank() {
        data class Shown(val ref: String, val locked: Boolean, val rank: Long)
        val lockedBest = Shown("s1|movie|1", locked = true, rank = TitleMerge.rank(null, plain, 0, 0, 0))
        val unlockedWorse = Shown("s2|movie|1", locked = false, rank = TitleMerge.rank("fr", uhd, 3, 9, 9))
        val unlockedLast = Shown("s3|movie|1", locked = false, rank = TitleMerge.rank("fr", uhd, 3, 9, 9))
        // Part B's order (contract A 4.4): (locked ? 1 : 0, rank, ref).
        val order = compareBy<Shown>({ if (it.locked) 1 else 0 }, { it.rank }, { it.ref })
        assertEquals(unlockedWorse, listOf(lockedBest, unlockedLast, unlockedWorse).minWithOrNull(order))
        // With no lock the best rank wins, as on the desktop.
        assertEquals(lockedBest.copy(locked = false), listOf(lockedBest.copy(locked = false), unlockedWorse).minWithOrNull(order))
    }

    // ---- keyInput ----------------------------------------------------------------------------------

    @Test
    fun keyInputCarriesTheNameAndTheProviderYear() {
        val k = TitleMerge.keyInput(TitleRules.name("NF - Velmora Drift (2019) (US)"), "s1|movie|7", "2020")
        assertEquals(KeyInput("velmora drift", "US", 2019, 2020), k)
        assertEquals(0, TitleMerge.keyInput(TitleRules.name("Velmora Drift"), "s1|movie|7", "1899").pyear)
        assertEquals(0, TitleMerge.keyInput(TitleRules.name("Velmora Drift"), "s1|movie|7", null).pyear)
        assertEquals(0, TitleMerge.keyInput(TitleRules.name("Velmora Drift"), "s1|movie|7", "").pyear)
    }

    @Test
    fun aCopyWithoutLettersIsATitleOfItsOwn() {
        // The key falls back to the raw title, so only a blank title has no key at all.
        val name = TitleName("", "", 0, "US")
        val k = TitleMerge.keyInput(name, "s1|movie|42", "2019")
        assertEquals(KeyInput("\u0001s1|movie|42", null, 0, 2019), k)
        assertEquals(null, TitleRules.keyTag(k.base))

        // Two sources sharing an item id: the desktop's "+ item_id" would merge them, the ref does not.
        val titles = mergeAll(
            listOf(
                TestCopy(ref("s1", Kind.MOVIE, "42"), TitleRules.name("  "), null, 0),
                TestCopy(ref("s2", Kind.MOVIE, "42"), TitleRules.name("  "), null, 1),
            ),
        )
        assertEquals(2, titles.size)
        assertEquals(listOf("\u0001s1|movie|42", "\u0001s2|movie|42"), titles.map { it.fkey })
        assertTrue(titles.all { it.copies.size == 1 })
    }

    // ---- resolveBase and keyYears beyond the desktop's cases ----------------------------------------

    @Test
    fun aBaseWithOneCopyResolvesAsTheRulesForSeveralWould() {
        // resolveBase answers one copy without its sets and maps. The same copy twice goes
        // through them and is one title with the same key and year, so the two must agree.
        for (tag in listOf(null, "US")) for (year in listOf(0, 1990, 2019)) for (pyear in listOf(0, 1989, 2018, 2019, 2020)) {
            val copy = KeyInput("velmora drift", tag, year, pyear)
            val one = TitleMerge.resolveBase(listOf(copy))
            assertEquals("$copy", listOf(ResolvedKey("velmora drift", if (year != 0) year else pyear)), one)
            assertEquals("$copy", TitleMerge.resolveBase(listOf(copy, copy)).distinct(), one)
        }
        val own = KeyInput(TitleRules.TAG_SEPARATOR + "sa|movie|7", null, 0, 2001)
        assertEquals(TitleMerge.resolveBase(listOf(own, own)).distinct(), TitleMerge.resolveBase(listOf(own)))
    }

    @Test
    fun resolveBaseEdges() {
        assertEquals(emptyList<ResolvedKey>(), TitleMerge.resolveBase(emptyList()))
        // One tag: the tagged copy keys on the base and meets the untagged one.
        assertEquals(
            listOf(ResolvedKey("velmora drift", 2019), ResolvedKey("velmora drift", 2019)),
            TitleMerge.resolveBase(listOf(KeyInput("velmora drift", "US", 2019, 0), KeyInput("velmora drift", null, 0, 0))),
        )
        // The same tag twice is still one tag.
        assertEquals(
            listOf("velmora drift", "velmora drift"),
            TitleMerge.resolveBase(listOf(KeyInput("velmora drift", "US", 0, 0), KeyInput("velmora drift", "US", 0, 0))).map { it.fkey },
        )
        // Two tags of one year: an untagged copy of that year cannot choose and stays on the base.
        assertEquals(
            listOf("velmora drift\u0001US", "velmora drift\u0001GB", "velmora drift"),
            TitleMerge.resolveBase(
                listOf(KeyInput("velmora drift", "US", 2019, 0), KeyInput("velmora drift", "GB", 2019, 0), KeyInput("velmora drift", null, 2019, 0)),
            ).map { it.fkey },
        )
        // An untagged copy without a year never joins a tag.
        assertEquals(
            "velmora drift",
            TitleMerge.resolveBase(
                listOf(KeyInput("velmora drift", "US", 2019, 0), KeyInput("velmora drift", "GB", 2005, 0), KeyInput("velmora drift", null, 0, 2019)),
            )[2].fkey,
        )
    }

    @Test
    fun keyYearsEdges() {
        assertEquals(0, TitleMerge.keyYears(IntArray(0), IntArray(0)).size)
        // Provider years chain one apart into one title named by the earliest.
        assertEquals(listOf(2017, 2017, 2017), TitleMerge.keyYears(intArrayOf(0, 0, 0), intArrayOf(2019, 2017, 2018)).toList())
        // Two titled years, a provider year between them and one from each: no single match.
        assertEquals(listOf(2018, 2020, 0), TitleMerge.keyYears(intArrayOf(2018, 2020, 0), intArrayOf(0, 0, 2019)).toList())
        // The cluster window is one year: provider years two apart are remakes, one apart one title.
        assertEquals(listOf(2018, 2020), TitleMerge.keyYears(intArrayOf(0, 0), intArrayOf(2018, 2020)).toList())
        assertEquals(listOf(2018, 2018), TitleMerge.keyYears(intArrayOf(0, 0), intArrayOf(2018, 2019)).toList())
        // Two clusters, so a copy without a provider year joins neither.
        assertEquals(listOf(2018, 2020, 0), TitleMerge.keyYears(intArrayOf(0, 0, 0), intArrayOf(2018, 2020, 0)).toList())
        // A chain stays one title only while each step is one year.
        assertEquals(listOf(2016, 2016, 2019), TitleMerge.keyYears(intArrayOf(0, 0, 0), intArrayOf(2016, 2017, 2019)).toList())
        // The tie window is one year too: a provider year two from the nearest title year matches none.
        assertEquals(listOf(2010, 2016, 0), TitleMerge.keyYears(intArrayOf(2010, 2016, 0), intArrayOf(0, 0, 2018)).toList())
        assertEquals(listOf(2010, 2016, 2016), TitleMerge.keyYears(intArrayOf(2010, 2016, 0), intArrayOf(0, 0, 2017)).toList())
        assertEquals(listOf(2010, 2016, 2016), TitleMerge.keyYears(intArrayOf(2010, 2016, 0), intArrayOf(0, 0, 2015)).toList())
        assertEquals(listOf(2010, 2016, 0), TitleMerge.keyYears(intArrayOf(2010, 2016, 0), intArrayOf(0, 0, 2014)).toList())
        try {
            TitleMerge.keyYears(intArrayOf(0), IntArray(0))
            fail("arrays of different sizes are refused")
        } catch (_: IllegalArgumentException) {
        }
    }

    @Test
    fun aLargeBlockStaysLinear() {
        // One base offered by many sources under many tags and years.
        val tags = listOf("US", "GB", "CA", "AU", "DE", "FR")
        val copies = List(60_000) { i -> KeyInput("velmora drift", if (i % 3 == 0) null else tags[i % tags.size], 1950 + i % 70, 1950 + i % 71) }
        val started = System.nanoTime()
        val got = TitleMerge.resolveBase(copies)
        val ms = (System.nanoTime() - started) / 1_000_000
        assertEquals(copies.size, got.size)
        assertTrue("resolveBase took $ms ms on 60,000 copies", ms < 2000)
    }

    // ---- mergeAll on invented catalogs ------------------------------------------------------------

    @Test
    fun decoratedAndPlainCopiesAreOneTitle() {
        val titles = mergeAll(
            listOf(
                copy("s1", "1", "NF - Velmora Drift (2019) (US)", rank = 5),
                copy("s2", "9", "EN - Velmora Drift - 2019 [MULTI-SUB]", rank = 3),
                copy("s2", "4", "Velmora Drift FHD", "2019", rank = 3),
                copy("s1", "2", "Harrow Fen", rank = 1),
            ),
        )
        assertEquals(listOf("harrow fen" to 0, "velmora drift" to 2019), titles.map { it.fkey to it.ryear })
        val drift = titles[1]
        // (rank, ref) order: equal ranks fall back to the ref.
        assertEquals(listOf("s2|movie|4", "s2|movie|9", "s1|movie|1"), drift.copies.map { it.ref })
        assertEquals("Velmora Drift", TitleRules.shownName(drift.copies[0].name.display, drift.fkey))
    }

    @Test
    fun nationalVersionsStayApartAndShowTheirTag() {
        val titles = mergeAll(
            listOf(
                copy("s1", "1", "Velmora Drift (US)", rank = 0),
                copy("s1", "2", "Velmora Drift (GB)", rank = 1),
                copy("s2", "3", "Velmora Drift", rank = 2),
            ),
        )
        assertEquals(
            listOf("velmora drift", "velmora drift\u0001GB", "velmora drift\u0001US"),
            titles.map { it.fkey },
        )
        assertEquals(
            listOf("Velmora Drift", "Velmora Drift (GB)", "Velmora Drift (US)"),
            titles.map { TitleRules.shownName(it.copies[0].name.display, it.fkey) },
        )
    }

    @Test
    fun remakesSplitByYearAndProviderYearsBreakTies() {
        val titles = mergeAll(
            listOf(
                copy("s1", "1", "Harrow Fen (1990)", rank = 0),
                copy("s1", "2", "Harrow Fen (2017)", rank = 1),
                copy("s2", "3", "Harrow Fen", "2018", rank = 2),
                copy("s2", "4", "Harrow Fen", "2003", rank = 3),
            ),
        )
        assertEquals(listOf("harrow fen" to 0, "harrow fen" to 1990, "harrow fen" to 2017), titles.map { it.fkey to it.ryear })
        assertEquals(listOf("s2|movie|4"), titles[0].copies.map { it.ref })
        assertEquals(listOf("s1|movie|2", "s2|movie|3"), titles[2].copies.map { it.ref })
    }

    @Test
    fun keysKeepPunctuationApart() {
        val titles = mergeAll(listOf(copy("s1", "1", "Velmora: Drift"), copy("s2", "1", "Velmora Drift"), copy("s3", "1", "VELMORA DRIFT")))
        assertEquals(2, titles.size)
        assertNotEquals(titles[0].fkey, titles[1].fkey)
        assertEquals(2, titles.single { it.fkey == "velmora drift" }.copies.size)
    }
}
