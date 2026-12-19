package com.philly.tsrustiptv.core

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.util.Locale

/**
 * The language half of success criteria 1 and 5: the group language table, the English scope,
 * the desktop's 426 shared English-only cases, and the rule inside a service (contract A 2.3, 2.4).
 */
class ServiceLanguageTest {
    @Serializable
    private data class LanguageCase(
        val test: String,
        val name: String,
        val lang: String?,
        val viaMatch: Boolean = false,
        val inEnglishScope: Boolean? = null,
        val line: Int? = null,
    )

    @Serializable
    private data class ScopeCase(val lang: String?, val `in`: Boolean)

    @Serializable
    private data class Detection(
        val languages: List<LanguageCase>,
        val localLanguageNone: List<String>,
        val englishScope: List<ScopeCase>,
    )

    private val detection: Detection by lazy {
        Model.json.decodeFromString<Detection>(Fixtures.text("services/detection-cases.json"))
    }

    private fun assertNoFailures(what: String, failures: List<String>) {
        if (failures.isNotEmpty()) fail("$what: ${failures.size} failed\n" + failures.joinToString("\n"))
    }

    @Test fun groupLanguageTable() {
        val cases = detection.languages
        assertEquals(77, cases.size)
        val failures = mutableListOf<String>()
        for (c in cases) {
            val where = "\"${c.name}\" (${c.test}, catalogue.rs:${c.line})"
            val got = ServiceLanguage.groupLanguage(c.name)
            if (got != c.lang) failures += "$where: groupLanguage want ${c.lang}, got $got"
            if (c.viaMatch) {
                val m = ServiceDetect.match(c.name)
                if (m == null) failures += "$where: matched no service"
                else if (m.lang != c.lang) failures += "$where: match().lang want ${c.lang}, got ${m.lang}"
            }
            if (c.inEnglishScope != null && ServiceLanguage.inEnglishScope(got) != c.inEnglishScope) {
                failures += "$where: inEnglishScope($got) want ${c.inEnglishScope}"
            }
        }
        assertNoFailures("languages", failures)
        // The 34 local language words are driven by the data, all out of the English scope.
        assertEquals(34, cases.count { it.inEnglishScope == false })
    }

    @Test fun localLanguageNone() {
        assertEquals(8, detection.localLanguageNone.size)
        for (name in detection.localLanguageNone) assertNull(name, ServiceLanguage.localLanguage(name))
    }

    @Test fun englishScope() {
        assertEquals(14, detection.englishScope.size)
        for (c in detection.englishScope) assertEquals("${c.lang}", c.`in`, ServiceLanguage.inEnglishScope(c.lang))
    }

    /** The desktop's shared fixture: both the Rust and the TypeScript rule give exactly these. */
    @Test fun sharedEnglishOnlyCases() {
        val cases = Fixtures.json("services/language-cases.json").jsonObject["cases"]!!.jsonArray
        assertEquals(426, cases.size)
        val failures = mutableListOf<String>()
        for ((i, e) in cases.withIndex()) {
            val row = e.jsonArray
            val title = row[0].jsonPrimitive.content
            val category = row[1].jsonPrimitive.contentOrNull
            val want = row[2].jsonPrimitive.boolean
            val got = ServiceLanguage.isNonEnglish(title, category)
            val split = ServiceLanguage.combine(
                ServiceLanguage.titleVerdict(title),
                category?.let(ServiceLanguage::categoryVerdict) ?: ServiceLanguage.CATEGORY_UNDECIDED,
            )
            if (got != want || split != want) {
                failures += "case $i [\"$title\", ${category?.let { "\"$it\"" }}]: want $want, got $got (halves $split)"
            }
        }
        assertNoFailures("language-cases.json", failures)
    }

    @Test fun sharedCasesUnderATurkishLocale() {
        val saved = Locale.getDefault()
        try {
            Locale.setDefault(Locale.forLanguageTag("tr"))
            sharedEnglishOnlyCases()
            groupLanguageTable()
            assertEquals("tr", ServiceLanguage.groupLanguage("turkish movies"))
            assertEquals("fr", ServiceLanguage.groupLanguage("films en français"))
        } finally {
            Locale.setDefault(saved)
        }
    }

    /** Contract A 2.4 on the fixture names: the group verdict inside a service. */
    @Test fun englishOnlyInsideAService() {
        fun inScope(name: String): Boolean {
            val m = ServiceDetect.match(name) ?: error("\"$name\" matched no service")
            return ServiceLanguage.inEnglishScope(m.lang)
        }
        // A service's own categories count as shown, so Viaplay keeps its tile.
        for (name in listOf("VIAPLAY MOVIES", "VIAPLAY KIDS", "VIAPLAY SERIES", "DISCOVERY+ SERIES MENA", "NETFLIX MOVIES")) {
            assertTrue(name, inScope(name))
        }
        for (
            name in listOf(
                "VIAPLAY ÍSLANDS KVIKMYNDIR", "[GE] NETFLIX", "QC - NETFLIX", "TURKISH NETFLIX",
                "NETHERLANDS VIAPLAY", "DANSK NETFLIX", "TAMIL NETFLIX",
            )
        ) {
            assertFalse(name, inScope(name))
        }
        // The per-copy half: a tagged foreign title inside an English group is out, its untagged
        // neighbour stays.
        assertTrue(ServiceLanguage.isNonEnglish("DE - Quillmere Harbour", "NETFLIX MOVIES"))
        assertFalse(ServiceLanguage.isNonEnglish("Quillmere Harbour", "NETFLIX MOVIES"))
        assertFalse(ServiceLanguage.isNonEnglish("EN - Quillmere Harbour", "[FR] NETFLIX"))
        assertTrue(ServiceLanguage.isNonEnglish("Quillmere Harbour", "[FR] NETFLIX"))
    }

    @Test fun verdictsAndCombine() {
        assertEquals(ServiceLanguage.TITLE_KEEP, ServiceLanguage.titleVerdict("EN - Quillmere Harbour"))
        assertEquals(ServiceLanguage.TITLE_HIDE, ServiceLanguage.titleVerdict("FR - Quillmere Harbour"))
        // A tag counts only in capitals: "It: Two" is a title, not Italian.
        assertEquals(ServiceLanguage.TITLE_UNDECIDED, ServiceLanguage.titleVerdict("It: Two Lanterns"))
        assertEquals(ServiceLanguage.TITLE_UNDECIDED, ServiceLanguage.titleVerdict("NF - Quillmere Harbour"))
        assertEquals(ServiceLanguage.TITLE_UNDECIDED_FOREIGN, ServiceLanguage.titleVerdict("Квиллмер"))
        assertEquals(ServiceLanguage.CATEGORY_KEEP, ServiceLanguage.categoryVerdict("ENGLISH MOVIES"))
        assertEquals(ServiceLanguage.CATEGORY_HIDE, ServiceLanguage.categoryVerdict("FRANCE HD"))
        assertEquals(ServiceLanguage.CATEGORY_HIDE, ServiceLanguage.categoryVerdict("ФИЛЬМЫ"))
        assertEquals(ServiceLanguage.CATEGORY_UNDECIDED, ServiceLanguage.categoryVerdict("NETFLIX MOVIES"))
        val titles = listOf(
            ServiceLanguage.TITLE_KEEP, ServiceLanguage.TITLE_HIDE, ServiceLanguage.TITLE_UNDECIDED,
            ServiceLanguage.TITLE_UNDECIDED_FOREIGN,
        )
        val categories = listOf(ServiceLanguage.CATEGORY_KEEP, ServiceLanguage.CATEGORY_HIDE, ServiceLanguage.CATEGORY_UNDECIDED)
        val table = titles.map { t -> categories.map { c -> ServiceLanguage.combine(t, c) } }
        assertEquals(
            listOf(
                listOf(false, false, false),
                listOf(true, true, true),
                listOf(false, true, false),
                listOf(false, true, true),
            ),
            table,
        )
    }

    /** Readings the desktop's regex tables give that a plain port could miss. */
    @Test fun catalogLanguageEdges() {
        // The leftmost well-formed bracket wins; "[MULTI-LANG]" is not one.
        assertEquals("fr", ServiceLanguage.catalogLanguage("[MULTI-LANG] NETFLIX [FR]"))
        // An unknown bracket code falls through to the leading tag and the keywords.
        assertEquals("de", ServiceLanguage.catalogLanguage("[XYZ] GERMAN CINEMA"))
        // "MA" depends on the category.
        assertEquals("ml", ServiceLanguage.catalogLanguage("[MA] INDIAN MOVIES"))
        assertEquals("ar-MA", ServiceLanguage.catalogLanguage("[MA] MOVIES"))
        // Word-start keywords also hit longer words; whole-word ones do not.
        assertEquals("tr", ServiceLanguage.catalogLanguage("TURKISH DRAMA"))
        assertNull(ServiceLanguage.catalogLanguage("ENGLISHMAN TALES"))
        assertNull(ServiceLanguage.catalogLanguage("XTURKISH"))
        // Matching ignores case, accents in the patterns included.
        assertEquals("fr", ServiceLanguage.catalogLanguage("films en français"))
        assertEquals("es", ServiceLanguage.catalogLanguage("cine español"))
        assertEquals("multisub", ServiceLanguage.catalogLanguage("TOP MOVIES (MULTI-SUBS)"))
        assertEquals("exYu", ServiceLanguage.catalogLanguage("EX-YU FILMOVI"))
        // Bidi marks before a leading tag are skipped.
        assertEquals("fr", ServiceLanguage.catalogLanguage("\u200FFR - FILMS"))
        // Arabic letters with no other sign.
        assertEquals("ar", ServiceLanguage.catalogLanguage("أفلام"))
        // Service and quality prefixes are not languages.
        assertNull(ServiceLanguage.catalogLanguage("NF - MOVIES"))
        assertNull(ServiceLanguage.catalogLanguage("4K - MOVIES"))
    }

    /** Names the fixtures do not hold. Each answer is what language.rs and catalogue.rs give. */
    @Test fun namesOutsideTheFixtures() {
        // Empty and blank say nothing and hide nothing.
        for (name in listOf("", " ", "[", "[]", "|", "-")) {
            assertNull("\"$name\"", ServiceLanguage.groupLanguage(name))
            assertFalse("\"$name\"", ServiceLanguage.isNonEnglish(name, name))
        }
        assertEquals(ServiceLanguage.TITLE_UNDECIDED, ServiceLanguage.titleVerdict(""))
        assertEquals(ServiceLanguage.CATEGORY_UNDECIDED, ServiceLanguage.categoryVerdict(""))
        // Brackets: an unclosed one is no bracket, nine letters are too many, lower case resolves.
        assertNull(ServiceLanguage.catalogLanguage("[FR MOVIES"))
        assertEquals("fr", ServiceLanguage.catalogLanguage("[ABCDEFGHI] [FR]"))
        assertEquals("fr", ServiceLanguage.catalogLanguage("[fr] films"))
        // Word-start keywords run into longer words in any language's spelling.
        assertEquals("pt", ServiceLanguage.catalogLanguage("FILMES PORTUGUESES"))
    }

    /** Where Kotlin's own string helpers would part from Rust's. */
    @Test fun whitespaceCaseAndBoundariesFollowRust() {
        // str::trim takes U+0085 and no-break spaces, and leaves U+001C alone; Kotlin's trim is
        // the other way round.
        assertEquals("fr", ServiceLanguage.catalogLanguage("\u0085FR - FILMS"))
        assertNull(ServiceLanguage.catalogLanguage("\u001CFR - FILMS"))
        assertEquals(ServiceLanguage.TITLE_HIDE, ServiceLanguage.titleVerdict("\u00A0FR - Quillmere Harbour"))
        assertEquals(ServiceLanguage.TITLE_UNDECIDED, ServiceLanguage.titleVerdict("\u001CFR - Quillmere Harbour"))
        assertEquals("fr-CA", ServiceLanguage.localLanguage("\u0085QC - NETFLIX"))
        assertEquals("fr-CA", ServiceLanguage.groupLanguage("\u2003QC - NETFLIX"))
        // (?i) follows Unicode simple case folding: the Kelvin sign is K and the long s is S, while
        // the dotless and the dotted I are not I.
        assertEquals("ko", ServiceLanguage.catalogLanguage("\u212AOREAN DRAMA"))
        assertEquals("ru", ServiceLanguage.catalogLanguage("RUſſIAN FILMS"))
        assertNull(ServiceLanguage.catalogLanguage("ıNDIA MOVIES"))
        assertNull(ServiceLanguage.catalogLanguage("İNDIA MOVIES"))
        // \b is Rust's Unicode \w: digits, underscores and combining marks are word characters,
        // a superscript digit is not.
        assertEquals("tr", ServiceLanguage.catalogLanguage("²TURKISH"))
        assertNull(ServiceLanguage.catalogLanguage("9TURKISH"))
        assertNull(ServiceLanguage.catalogLanguage("_TURKISH"))
        assertNull(ServiceLanguage.catalogLanguage("e\u0301TURKISH"))
        assertEquals("en", ServiceLanguage.catalogLanguage("ENGLISH²"))
        assertNull(ServiceLanguage.catalogLanguage("ENGLISH_MOVIES"))
    }

    @Test(timeout = 10_000)
    fun veryLongNames() {
        val long = "QUILLMERE ".repeat(20_000)
        assertNull(ServiceLanguage.groupLanguage(long))
        assertFalse(ServiceLanguage.isNonEnglish(long, long))
        assertEquals("tr", ServiceLanguage.groupLanguage(long + "TURKISH"))
    }

    @Test fun localLanguageEdges() {
        assertEquals("pt-BR", ServiceLanguage.localLanguage("PT/BR NETFLIX"))
        assertEquals("fr-CA", ServiceLanguage.localLanguage("qc - netflix"))
        assertEquals("sv", ServiceLanguage.localLanguage("NETFLIX |SW|"))
        assertEquals("de", ServiceLanguage.localLanguage("  (GE) NETFLIX"))
        // Each separator catalogue.rs accepts after a leading code, and one it does not.
        assertEquals("fr-CA", ServiceLanguage.localLanguage("QC NETFLIX"))
        assertEquals("fr-CA", ServiceLanguage.localLanguage("QC-NETFLIX"))
        assertEquals("fr-CA", ServiceLanguage.localLanguage("QC|NETFLIX"))
        assertEquals("fr-CA", ServiceLanguage.localLanguage("QC: NETFLIX"))
        assertEquals("fr-CA", ServiceLanguage.localLanguage("QC:NETFLIX"))
        assertNull(ServiceLanguage.localLanguage("QC.NETFLIX"))
        assertNull(ServiceLanguage.localLanguage("QC/NETFLIX"))
        // Not a prefix without a separator, and not inside a word.
        assertNull(ServiceLanguage.localLanguage("GERMANIC NETFLIX"))
        assertNull(ServiceLanguage.localLanguage("QC"))
        // Words read after the decoration fold, as whole tokens.
        assertEquals("da", ServiceLanguage.localLanguage("ᴰᴬᴺˢᴷ NETFLIX"))
        assertEquals("is", ServiceLanguage.localLanguage("íslands viaplay"))
    }
}
