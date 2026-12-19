package com.philly.tsrustiptv.core

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The desktop's catalog scenarios (services_rpc.rs, exported to
 * roku/tests/fixtures/services/merge-scenarios.json) run end to end through the Kotlin ports:
 * ServiceDetect assigns each category, TitleRules names each row, TitleMerge ranks the copies,
 * and the test-only mergeAll from TitleMergeTest groups them into titles.
 */
class ServiceScenarioTest {
    @Serializable
    private data class Category(val source: String, val kind: String, val id: String, val name: String, val position: Int)

    @Serializable
    private data class Row(val source: String, val kind: String, val category: String, val id: String, val title: String, val year: Int? = null)

    @Serializable
    private data class Expected(
        val id: String,
        val name: String,
        val year: Int? = null,
        val copies: Int,
        val line: Int? = null,
        val derived: Boolean = false,
    )

    @Serializable
    private data class Scenario(
        val name: String,
        val test: String,
        val line: Int,
        val sources: List<String>,
        val categories: List<Category>,
        val rows: List<Row>,
        val titles: Map<String, List<Expected>>,
        val groups: Map<String, List<String>>,
        val groupLang: Map<String, String?>,
        val englishOnly: Map<String, List<String>>,
    )

    @Serializable
    private data class File(val scenarios: List<Scenario>)

    /** A title as the fixture writes it: the shown copy's "source/id", the shown name, year (null = none), copies. */
    private data class Got(val id: String, val name: String, val year: Int?, val copies: Int)

    private companion object {
        // One instance for the class: kotlinx.serialization warns when a format is built per use.
        val lenientJson = Json { ignoreUnknownKeys = true }
    }

    private val scenarios: List<Scenario> by lazy {
        lenientJson.decodeFromString(File.serializer(), Fixtures.text("services/merge-scenarios.json")).scenarios
    }

    private fun scenario(name: String) = scenarios.single { it.name == name }

    private fun Scenario.where() = "$name ($test, services_rpc.rs:$line)"

    /** One category as the index sees it: raw and cleaned names both the fixture's name, no 4K flag. */
    private fun Scenario.matches(): Map<Category, ServiceMatch?> =
        categories.associateWith { ServiceDetect.category(raw = it.name, name = it.name, is4k = null, kind = it.kind) }

    private fun Scenario.categoryOf(row: Row): Category =
        categories.single { it.source == row.source && it.id == row.category && it.kind == row.kind }

    /**
     * Every scenario title per service, built as part B builds them: rows of live categories and of
     * categories that match nothing feed none; the rest merge per (service, kind). [visible] filters
     * copies before the merge, as the read-time rules do.
     */
    private fun Scenario.titles(visible: (Row, Category, ServiceMatch) -> Boolean = { _, _, _ -> true }): Map<ServiceId, List<Got>> {
        val matches = matches()
        val idOf = HashMap<String, String>()
        val copies = LinkedHashMap<Pair<ServiceId, String>, MutableList<TestCopy>>()
        rows.forEachIndexed { index, row ->
            val category = categoryOf(row)
            val match = matches[category] ?: return@forEachIndexed
            if (row.kind == Kind.LIVE || !visible(row, category, match)) return@forEachIndexed
            val source = sources.indexOf(row.source)
            assertTrue("${where()}: unknown source ${row.source}", source >= 0)
            val ref = ref(row.source, row.kind, row.id)
            idOf[ref] = "${row.source}/${row.id}"
            val rank = TitleMerge.rank(match.lang, match.facets, source.toLong(), category.position.toLong(), index.toLong())
            copies.getOrPut(match.service to row.kind) { ArrayList() } +=
                TestCopy(ref, TitleRules.name(row.title), row.year?.toString(), rank)
        }
        val out = LinkedHashMap<ServiceId, MutableList<Got>>()
        for ((key, list) in copies) {
            for (t in mergeAll(list)) {
                val first = t.copies.first()
                out.getOrPut(key.first) { ArrayList() } += Got(
                    id = idOf.getValue(first.ref),
                    name = TitleRules.shownName(first.name.display, t.fkey),
                    year = t.ryear.takeIf { it != 0 },
                    copies = t.copies.size,
                )
            }
        }
        return out.mapValues { (_, v) -> sorted(v) }
    }

    private fun sorted(titles: List<Got>) = titles.sortedWith(compareBy({ it.name }, { it.year ?: 0 }, { it.id }))

    private fun Scenario.want(): Map<ServiceId, List<Got>> = titles.entries.associate { (id, list) ->
        val service = ServiceId.parse(id) ?: error("${where()}: unknown service $id")
        service to sorted(list.map { Got(it.id, it.name, it.year, it.copies) })
    }

    // The file itself ------------------------------------------------------------------------------

    @Test
    fun theSixScenariosAreThere() {
        assertEquals(
            listOf("shapes", "short-titles", "origin", "years", "word-languages", "look-alikes"),
            scenarios.map { it.name },
        )
        val counts = scenarios.associate { it.name to (it.categories.size to it.rows.size) }
        assertEquals(
            mapOf(
                "shapes" to (13 to 20), "short-titles" to (1 to 5), "origin" to (2 to 12),
                "years" to (2 to 9), "word-languages" to (7 to 7), "look-alikes" to (9 to 9),
            ),
            counts,
        )
    }

    // Titles ---------------------------------------------------------------------------------------

    private fun assertTitles(name: String) {
        val s = scenario(name)
        val want = s.want()
        assertTrue("${s.where()}: no expected titles", want.isNotEmpty())
        val got = s.titles()
        assertEquals("${s.where()}: services with titles", want.keys, got.keys)
        for ((service, titles) in want) {
            assertEquals("${s.where()}: ${service.id}", titles, got[service])
        }
    }

    @Test
    fun decoratedAndPlainCopiesAreOneTitleWithTheCleanName() = assertTitles("shapes")

    @Test
    fun shortCapitalTitlesBeforeADashYearStayApart() = assertTitles("short-titles")

    @Test
    fun differentOriginTagsKeepNationalVersionsApart() = assertTitles("origin")

    @Test
    fun theTitleYearKeysACopyAndProviderYearsBreakTies() = assertTitles("years")

    @Test
    fun liveMaxGroupsGiveNoTitle() {
        // shapes carries five live MAX groups beside its movie groups. Three are HBO Max by the
        // desktop's detection cases and two are not; either way a live row is no title.
        val s = scenario("shapes")
        val live = s.matches().filterKeys { it.kind == Kind.LIVE }.mapKeys { it.key.id }.mapValues { it.value?.service }
        assertEquals(
            s.where(),
            mapOf(
                "l_den" to ServiceId.HBO_MAX, "l_nl" to ServiceId.HBO_MAX, "l_usa" to ServiceId.HBO_MAX,
                "l_mono" to null, "l_sky" to null,
            ),
            live,
        )
        assertTrue(s.where(), ServiceId.HBO_MAX !in s.titles())
    }

    // Look-alikes ----------------------------------------------------------------------------------

    @Test
    fun linearChannelsAndTimeSlotsFeedNoTab() {
        val s = scenario("look-alikes")
        val groups = s.matches().entries
            .mapNotNull { (c, m) -> m?.let { it.service.id to c.id } }
            .groupBy({ it.first }, { it.second })
            .mapValues { (_, ids) -> ids.sorted() }
        assertEquals(s.where(), s.groups, groups)

        // Disney+ is the only service with titles. Its two titles are not in the Rust test; they
        // follow from its movie and series rows, since live rows feed no title on the TV.
        val got = s.titles()
        assertEquals(s.where(), setOf(ServiceId.DISNEY_PLUS), got.keys)
        val derived = s.want().getValue(ServiceId.DISNEY_PLUS)
        assertEquals(2, derived.size)
        assertTrue(s.titles.values.flatten().all { it.derived })
        for (t in derived) assertTrue("${s.where()}: $t in ${got.getValue(ServiceId.DISNEY_PLUS)}", t in got.getValue(ServiceId.DISNEY_PLUS))
    }

    // Languages ------------------------------------------------------------------------------------

    @Test
    fun groupsNamedInTheirOwnLanguageCarryIt() {
        val s = scenario("word-languages")
        assertEquals(s.where(), s.categories.map { it.id }.toSet(), s.groupLang.keys)
        val got = s.matches().entries.associate { (c, m) -> c.id to m!!.lang }
        assertEquals(s.where(), s.groupLang, got)
    }

    /** Contract A 2.4 with the setting on English: the group is in scope and the copy has no `ne`. */
    private fun englishOnly(row: Row, category: Category, match: ServiceMatch): Boolean =
        ServiceLanguage.inEnglishScope(match.lang) &&
            !ServiceLanguage.isNonEnglish(row.title, ServiceDetect.input(category.name, category.name))

    @Test
    fun groupsNamedInTheirOwnLanguageLeaveTheEnglishScope() {
        val s = scenario("word-languages")
        val got = s.titles(::englishOnly).mapKeys { it.key.id }.mapValues { (_, v) -> v.map { it.id }.sorted() }
        assertEquals(s.where(), s.englishOnly, got)
    }

    @Test
    fun withEveryLanguageEachRowIsATitleOfItsService() {
        // The setting "all" lets every matched group and copy in; no two rows here share a name.
        val s = scenario("word-languages")
        val got = s.titles().mapValues { (_, v) -> v.map { it.id }.sorted() }
        assertEquals(
            mapOf(
                ServiceId.VIAPLAY to listOf("s1/e1", "s1/i1", "s1/i2", "s1/i3"),
                ServiceId.NETFLIX to listOf("s1/d1", "s1/e2", "s1/t1"),
            ),
            got,
        )
    }

    // Every scenario -------------------------------------------------------------------------------

    @Test
    fun everyScenarioIsCovered() {
        // A scenario with expectations this file does not check would pass silently.
        for (s in scenarios) {
            val checked = s.titles.isNotEmpty() || s.groups.isNotEmpty() || s.groupLang.isNotEmpty() || s.englishOnly.isNotEmpty()
            assertTrue("${s.where()} asserts nothing", checked)
            if (s.titles.isNotEmpty() && s.name != "look-alikes") {
                assertEquals(s.where(), s.want(), s.titles())
            }
        }
    }
}
