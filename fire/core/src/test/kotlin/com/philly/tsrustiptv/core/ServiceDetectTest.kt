package com.philly.tsrustiptv.core

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.util.Locale

/**
 * Success criterion 1: every case the desktop's catalogue.rs tests pin, run through the Kotlin
 * port, plus the input rules of contract A section 3 on cleaned and raw names.
 */
class ServiceDetectTest {
    @Serializable
    private data class Case(
        val test: String,
        val name: String,
        val service: String?,
        val facets: List<String>? = null,
        val brandOnly: Boolean? = null,
        val linearChannel: Boolean? = null,
        val line: Int? = null,
    )

    @Serializable
    private data class Cases(val cases: List<Case>)

    private val cases: List<Case> by lazy {
        Model.json.decodeFromString<Cases>(Fixtures.text("services/detection-cases.json")).cases
    }

    private fun Case.where() = "\"$name\" ($test, catalogue.rs:$line)"

    private fun kindOf(c: Case) = if (c.test == "real_live_group_shapes") Kind.LIVE else Kind.MOVIE

    /** What [m] gets wrong against [c], or null when it gives every asserted field. */
    private fun mismatch(c: Case, m: ServiceMatch?): String? {
        val got = m?.service?.id
        when (c.service) {
            null -> return if (m == null) null else "${c.where()}: want no service, got $got"
            "*" -> if (m == null) return "${c.where()}: want some service, got none"
            else -> if (got != c.service) return "${c.where()}: want ${c.service}, got $got"
        }
        m!!
        if (c.facets != null && m.facets.ids() != c.facets) return "${c.where()}: facets want ${c.facets}, got ${m.facets.ids()}"
        if (c.brandOnly != null && m.brandOnly != c.brandOnly) return "${c.where()}: brandOnly want ${c.brandOnly}, got ${m.brandOnly}"
        if (c.linearChannel != null && m.linearChannel != c.linearChannel) {
            return "${c.where()}: linearChannel want ${c.linearChannel}, got ${m.linearChannel}"
        }
        return null
    }

    private fun assertNoFailures(what: String, failures: List<String>) {
        if (failures.isNotEmpty()) fail("$what: ${failures.size} failed\n" + failures.joinToString("\n"))
    }

    @Test fun everyExportedCase() {
        // A truncated or regenerated fixture must not pass by running fewer cases.
        assertEquals(418, cases.size)
        val perTest = cases.groupingBy { it.test }.eachCount()
        assertEquals(
            mapOf(
                "real_movie_and_series_group_shapes" to 187, "real_live_group_shapes" to 81,
                "look_alikes_match_no_service" to 55, "brand_groups_go_to_disney_plus_with_their_brand" to 11,
                "disney_linear_channels_are_marked" to 13, "two_services_in_one_name_take_the_first_in_id_order" to 3,
                "lowercase_and_decorated_names_match" to 9, "facet_word_table" to 47,
                "max_beside_a_country_or_region_name_is_hbo_max" to 12,
            ),
            perTest,
        )
        var ran = 0
        val failures = cases.mapNotNull { c -> ran++; mismatch(c, ServiceDetect.match(c.name)) }
        assertNoFailures("exported cases", failures)
        assertEquals(418, ran)
    }

    @Test fun briefsLookAlikesMatchNothing() {
        val names = listOf(
            "PARAMOUNT PICTURES", "NETHERLANDS SKY SHOWTIME", "NORDIC SKY SHOWTIME", "ESPAÑA SKYSHOWTIME",
            "|DE| DAZN PRIME", "US| PRIME TIME", "PRIME TIME CINEMA", "PARAMOUNT COMEDY", "BIG APPLE",
            "TURKISH ATV SERIES", "DE - MARVEL VS DC", "DISCOVERY",
        )
        val exported = cases.associateBy { it.name }
        for (name in names) {
            val c = exported[name] ?: error("\"$name\" is not an exported case")
            assertNull(c.where(), c.service)
            assertNull(c.where(), ServiceDetect.match(name))
            for (kind in listOf(Kind.LIVE, Kind.MOVIE, Kind.SERIES)) {
                assertNull("${c.where()} as $kind", ServiceDetect.category(name, cleanLabel(name), null, kind))
            }
        }
    }

    /** A cache written with Group.raw: the provider's name is read, and live channels feed nothing. */
    @Test fun rawPass() {
        val failures = mutableListOf<String>()
        for (c in cases) {
            val kind = kindOf(c)
            val want = ServiceDetect.match(c.name)?.takeUnless { kind == Kind.LIVE && (it.brandOnly || it.linearChannel) }
            val got = ServiceDetect.category(c.name, cleanLabel(c.name), c.name.contains("⁴ᴷ"), kind)
            if (got != want) failures += "${c.where()} as $kind: want $want, got $got"
        }
        assertNoFailures("raw pass", failures)
    }

    /** Today's caches: only the cleaned name and the is4k trace are left. */
    @Test fun cleanedPass() {
        val failures = mutableListOf<String>()
        var serviceLost = 0
        for (c in cases) {
            val kind = kindOf(c)
            val cleaned = cleanLabel(c.name)
            val is4k = c.name.contains("⁴ᴷ") && kind != Kind.LIVE
            val full = ServiceDetect.match(c.name)?.takeUnless { kind == Kind.LIVE && (it.brandOnly || it.linearChannel) }
            val got = ServiceDetect.category(null, cleaned, is4k, kind)
            if (c.name == "ɴᴇᴛꜰʟɪx ᴋɪᴅꜱ") {
                // Small capitals clean to "ɴꜰʟɪx ɪꜱ": the one exported case whose service is lost.
                if (got != null) failures += "${c.where()}: want null once cleaned, got ${got.service.id}"
                serviceLost++
                continue
            }
            if (got?.service != full?.service) {
                failures += "${c.where()} cleaned to \"$cleaned\": service want ${full?.service?.id}, got ${got?.service?.id}"
                continue
            }
            if (c.service == null && got != null) failures += "${c.where()}: a look-alike matched once cleaned"
            if (got == null || full == null) continue
            val allowed = if (is4k) full.facets + ServiceFacet.UHD else full.facets
            if (got.facets.bits and allowed.bits.inv() != 0) {
                failures += "${c.where()} cleaned to \"$cleaned\": facets ${got.facets.ids()} not within ${allowed.ids()}"
            }
            if (is4k && ServiceFacet.UHD !in got.facets) failures += "${c.where()}: is4k did not restore uhd"
        }
        assertNoFailures("cleaned pass", failures)
        assertEquals(1, serviceLost)
    }

    @Test fun inputPrefersTheRawName() {
        assertEquals("NETFLIX⁺ ᵁᴴᴰ", ServiceDetect.input("NETFLIX⁺ ᵁᴴᴰ", "NETFLIX"))
        assertEquals("NETFLIX", ServiceDetect.input(null, "NETFLIX"))
        // The raw name carries the facets cleaning drops.
        val m = ServiceDetect.category("NETFLIX ᴰᵒˡᵇʸ ⱽᶦˢᶦᵒⁿ", "NETFLIX", null, Kind.MOVIE)!!
        assertEquals(listOf("dolby-vision"), m.facets.ids())
        // is4k only stands in for a raw name that is missing, and never on live groups.
        assertEquals(listOf<String>(), ServiceDetect.category("NETFLIX MOVIES", "NETFLIX MOVIES", true, Kind.MOVIE)!!.facets.ids())
        assertEquals(listOf("uhd"), ServiceDetect.category(null, "NETFLIX MOVIES", true, Kind.SERIES)!!.facets.ids())
        assertEquals(listOf<String>(), ServiceDetect.category(null, "NETFLIX", true, Kind.LIVE)!!.facets.ids())
        assertEquals(listOf<String>(), ServiceDetect.category(null, "NETFLIX MOVIES", false, Kind.MOVIE)!!.facets.ids())
        assertEquals(listOf<String>(), ServiceDetect.category(null, "NETFLIX MOVIES", null, Kind.MOVIE)!!.facets.ids())
    }

    @Test fun liveChannelsAreNotTheService() {
        // Movie and series groups of these names hold what Disney+ carries; live groups hold the channel.
        for (name in listOf("DISNEY CHANNEL", "DISNEY JUNIOR", "MARVEL MOVIES", "NAT GEO")) {
            assertNull(name, ServiceDetect.category(name, name, null, Kind.LIVE))
            assertEquals(name, ServiceId.DISNEY_PLUS, ServiceDetect.category(name, name, null, Kind.MOVIE)?.service)
            assertEquals(name, ServiceId.DISNEY_PLUS, ServiceDetect.category(name, name, null, Kind.SERIES)?.service)
        }
        assertEquals(ServiceId.DISNEY_PLUS, ServiceDetect.category("DISNEY+ JUNIOR", "DISNEY+ JUNIOR", null, Kind.LIVE)?.service)
    }

    /** The Fire repository's own Netflix panel samples (contract A section 7, the 18-row table). */
    @Test fun fireFixtureCategories() {
        data class Want(val service: ServiceId, val facets: List<String>, val brandOnly: Boolean)
        val dv = listOf("uhd", "dolby-vision")
        val table = mapOf(
            "NETFLIX MOVIES ⁴ᴷ ³⁸⁴⁰ᴾ ᴰᵒˡᵇʸ ⱽᶦˢᶦᵒⁿ" to Want(ServiceId.NETFLIX, dv, false),
            "AMAZON MOVIES ⁴ᴷ ³⁸⁴⁰ᴾ" to Want(ServiceId.PRIME_VIDEO, listOf("uhd"), false),
            "AMAZON DOCU-MOVIES ⁴ᴷ ³⁸⁴⁰ᴾ" to Want(ServiceId.PRIME_VIDEO, listOf("docs", "uhd"), false),
            "AMAZON KIDS ⁴ᴷ ³⁸⁴⁰ᴾ" to Want(ServiceId.PRIME_VIDEO, listOf("kids", "uhd"), false),
            "DISNEY+ MOVIES ⁴ᴷ ³⁸⁴⁰ᴾ ᴰᵒˡᵇʸ ⱽᶦˢᶦᵒⁿ" to Want(ServiceId.DISNEY_PLUS, dv, false),
            "DISNEY+ KIDS MOVIES ⁴ᴷ ³⁸⁴⁰ᴾ ᴰᵒˡᵇʸ ⱽᶦˢᶦᵒⁿ" to Want(ServiceId.DISNEY_PLUS, listOf("kids") + dv, false),
            "DISNEY+ DOCU-MOVIES ⁴ᴷ ³⁸⁴⁰ᴾ ᴰᵒˡᵇʸ ⱽᶦˢᶦᵒⁿ" to Want(ServiceId.DISNEY_PLUS, listOf("docs") + dv, false),
            "APPLE+ KIDS ⁴ᴷ ³⁸⁴⁰ᴾ ᴰᵒˡᵇʸ ⱽᶦˢᶦᵒⁿ" to Want(ServiceId.APPLE_TV_PLUS, listOf("kids") + dv, false),
            "MARVEL MOVIES (MULTI)" to Want(ServiceId.DISNEY_PLUS, listOf("marvel"), true),
            "DISNEY+ SERIES ⁴ᴷ ³⁸⁴⁰ᴾ ᴰᵒˡᵇʸ ⱽᶦˢᶦᵒⁿ" to Want(ServiceId.DISNEY_PLUS, dv, false),
            "DISNEY+ ASIA SERIES ⁴ᴷ ³⁸⁴⁰ᴾ ᴰᵒˡᵇʸ ⱽᶦˢᶦᵒⁿ" to Want(ServiceId.DISNEY_PLUS, listOf("asia") + dv, false),
            "DISNEY+ DOCU-SERIES ⁴ᴷ ³⁸⁴⁰ᴾ ᴰᵒˡᵇʸ ⱽᶦˢᶦᵒⁿ" to Want(ServiceId.DISNEY_PLUS, listOf("docs") + dv, false),
            "DISNEY+ KIDS SERIES ⁴ᴷ ³⁸⁴⁰ᴾ ᴰᵒˡᵇʸ ⱽᶦˢᶦᵒⁿ" to Want(ServiceId.DISNEY_PLUS, listOf("kids") + dv, false),
            "APPLE+ SERIES ⁴ᴷ ³⁸⁴⁰ᴾ ᴰᵒˡᵇʸ ⱽᶦˢᶦᵒⁿ" to Want(ServiceId.APPLE_TV_PLUS, dv, false),
            "APPLE+ DOCU-SERIES ⁴ᴷ ³⁸⁴⁰ᴾ ᴰᵒˡᵇʸ ⱽᶦˢᶦᵒⁿ" to Want(ServiceId.APPLE_TV_PLUS, listOf("docs") + dv, false),
            "AMAZON DOCU-SERIES ⁴ᴷ ³⁸⁴⁰ᴾ" to Want(ServiceId.PRIME_VIDEO, listOf("docs", "uhd"), false),
            "AMAZON REALITY" to Want(ServiceId.PRIME_VIDEO, listOf("reality"), false),
            "MARVEL SERIES 3840P (MULTI)" to Want(ServiceId.DISNEY_PLUS, listOf("uhd", "marvel"), true),
        )
        assertEquals(18, table.size)
        val exported = cases.groupBy { it.name }
        val failures = mutableListOf<String>()
        var tableHits = 0
        val files = mapOf(
            "xtream/netflix/movie-categories.json" to Kind.MOVIE,
            "xtream/netflix/series-categories.json" to Kind.SERIES,
        )
        val sizes = mutableListOf<Int>()
        for ((file, kind) in files) {
            val names = Fixtures.json(file).jsonArray.map { it.jsonObject["category_name"]!!.jsonPrimitive.content }
            sizes += names.size
            for (name in names) {
                val got = ServiceDetect.category(name, cleanLabel(name), name.contains("⁴ᴷ"), kind)
                val case = exported[name]?.first()
                val want = table[name]
                when {
                    case != null -> mismatch(case, got)?.let { failures += "$file: $it" }
                    want != null -> {
                        tableHits++
                        val g = got?.let { Want(it.service, it.facets.ids(), it.brandOnly) }
                        if (g != want) failures += "$file: \"$name\": want $want, got $g"
                    }
                    got != null -> failures += "$file: \"$name\": want no service, got ${got.service.id} ${got.facets.ids()}"
                }
            }
        }
        assertEquals(listOf(443, 379), sizes)
        assertNoFailures("Fire fixture categories", failures)
        // Two names sit in both files, so 18 rows cover 20 names.
        assertEquals(20, tableHits)
    }

    /** A Turkish device turns a default-locale "i".uppercase() into "İ"; detection must not care. */
    @Test fun turkishLocale() {
        val saved = Locale.getDefault()
        try {
            Locale.setDefault(Locale.forLanguageTag("tr"))
            assertEquals("İ", "i".uppercase(Locale.getDefault()))
            assertEquals(ServiceId.NETFLIX, ServiceDetect.match("netflix series")?.service)
            assertEquals(ServiceId.DISNEY_PLUS, ServiceDetect.match("disney+ kids")?.service)
            assertEquals(listOf("kids"), ServiceDetect.match("disney+ kids")!!.facets.ids())
            assertEquals(ServiceId.CRUNCHYROLL, ServiceDetect.match("crunchyroll anime")?.service)
            val failures = cases.mapNotNull { mismatch(it, ServiceDetect.match(it.name)) }
            assertNoFailures("exported cases under a Turkish locale", failures)
        } finally {
            Locale.setDefault(saved)
        }
    }

    @Test fun tokensAndFold() {
        // ß takes its full upper case, as Rust's char::to_uppercase gives it.
        assertEquals("STRASSE", ServiceDetect.fold("straße"))
        assertEquals("4K 3840P DOLBY VISION", ServiceDetect.fold("⁴ᴷ ³⁸⁴⁰ᴾ ᴰᵒˡᵇʸ ⱽᶦˢᶦᵒⁿ"))
        // A plus inside a run stays in the word; trailing pluses set the flag.
        val t = ServiceDetect.tokens("DISNEY++ A+B +HULU 24/7")
        assertEquals(listOf("DISNEY", "A+B", "HULU", "24", "7"), t.map { it.word })
        assertEquals(listOf(true, false, false, false, false), t.map { it.plus })
        // A lone plus is no token.
        assertTrue(ServiceDetect.tokens("+ ++ -").isEmpty())
        // Indic vowel signs are word characters (Other_Alphabetic), so a Tamil word stays whole.
        assertEquals(1, ServiceDetect.tokens("தமிழ்").size)
    }

    /** The 60 names Rust pins as matching nothing: the 55 look-alikes and five MAX shapes. */
    @Test fun everyUnmatchedCaseIsCounted() {
        val unmatched = cases.filter { it.service == null }
        assertEquals(60, unmatched.size)
        assertEquals(55, unmatched.count { it.test == "look_alikes_match_no_service" })
        for (c in unmatched) assertNull(c.where(), ServiceDetect.match(c.name))
    }

    /** Names the fixtures do not hold. Each answer is what catalogue.rs gives for the same string. */
    @Test fun namesOutsideTheFixtures() {
        // Empty, blank, a lone plus, one letter, decoration only: no service, and nothing throws.
        for (name in listOf("", " ", "+", "++", "N", "-|-", "⁴ᴷ ᴰᵒˡᵇʸ ⱽᶦˢᶦᵒⁿ", "ᵁᴴᴰ")) {
            assertNull("\"$name\"", ServiceDetect.match(name))
            for (kind in listOf(Kind.LIVE, Kind.MOVIE)) assertNull("\"$name\"", ServiceDetect.category(null, name, true, kind))
        }
        // A service word inside a longer word is not the service.
        for (name in listOf("NETFLIXED", "XNETFLIX", "HULUWOOD", "DISNEYLAND", "SHOWTIMES", "VIAPLAYER", "PEACOCKS")) {
            assertNull(name, ServiceDetect.match(name))
        }
        // Mixed scripts: a Cyrillic word beside the service is its own token; one glued to it is not.
        assertEquals(ServiceId.NETFLIX, ServiceDetect.match("NETFLIX ТВ")?.service)
        assertNull(ServiceDetect.match("NETFLIXТВ"))
        assertNull(ServiceDetect.match("НЕТФЛИКС"))
        assertEquals(ServiceId.NETFLIX, ServiceDetect.match("NETFLIX தமிழ்")?.service)
        // Full upper-case mappings, as Rust's char::to_uppercase: the fl ligature is two letters, a
        // dotless i is I, a dotted capital I stays itself.
        assertEquals(ServiceId.NETFLIX, ServiceDetect.match("NETﬂIX")?.service)
        assertEquals(ServiceId.DISNEY_PLUS, ServiceDetect.match("dısney+")?.service)
        assertNull(ServiceDetect.match("dİsney+"))
        // A middle dot separates like a space.
        assertEquals(listOf("kids"), ServiceDetect.match("NETFLIX·KIDS")!!.facets.ids())
        // A lone surrogate cannot come from Rust, but must not break the scan.
        assertEquals(ServiceId.NETFLIX, ServiceDetect.match("\uD800NETFLIX\uDC00")?.service)
        // Disney+ channel shapes: any token naming the service itself clears the mark.
        assertEquals(true, ServiceDetect.match("DISNEY CHANNEL")?.linearChannel)
        assertEquals(false, ServiceDetect.match("DISNEY+ CHANNEL")?.linearChannel)
        assertEquals(false, ServiceDetect.match("DISNEY CHANNEL DISNEY+")?.linearChannel)
        assertEquals(false, ServiceDetect.match("DISNEY")?.linearChannel)
        // A superscript plus folds to a plus, so the raw name is Discovery+. Cleaning drops it and
        // leaves the TV channel's name, which matches nothing (contract A section 3).
        val raw = "DISCOVERY⁺ SERIES"
        assertEquals(ServiceId.DISCOVERY_PLUS, ServiceDetect.category(raw, cleanLabel(raw), null, Kind.SERIES)?.service)
        assertNull(ServiceDetect.category(null, cleanLabel(raw), null, Kind.SERIES))
    }

    /** A provider's runaway category name stays a linear scan. */
    @Test(timeout = 10_000)
    fun veryLongNames() {
        val kids = "NETFLIX " + "KIDS ".repeat(50_000)
        val m = ServiceDetect.match(kids)!!
        assertEquals(ServiceId.NETFLIX, m.service)
        assertEquals(listOf("kids"), m.facets.ids())
        assertNull(ServiceDetect.match("QUILLMERE ".repeat(20_000)))
        assertNull(ServiceDetect.match("x".repeat(200_000)))
    }

    @Test fun matchCarriesTheGroupLanguage() {
        assertEquals("fr", ServiceDetect.match("[FR] NETFLIX")?.lang)
        assertEquals("de", ServiceDetect.match("[GE] NETFLIX")?.lang)
        assertNull(ServiceDetect.match("NETFLIX MOVIES")?.lang)
    }

    @Test fun versionIsPositive() {
        assertTrue(ServiceDetect.VERSION >= 1)
    }
}
