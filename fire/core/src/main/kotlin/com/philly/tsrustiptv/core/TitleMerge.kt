// The merge key of a title across sources and the copy preference (streaming area). A port of
// the desktop's services/index.rs:79-119 (rank), 741-752 (a copy's key input) and 1019-1147
// (resolve_base, key_years).
//
// There is no whole-list merge here on purpose: the index streams copies sorted by base and calls
// resolveBase once per block of equal base, so one service of a 200,000-title catalog never sits
// in one list.
package com.philly.tsrustiptv.core

/** One copy of one base (same service, kind and block key) as resolveBase reads it. year and pyear 0 = none. */
data class KeyInput(val base: String, val tag: String?, val year: Int, val pyear: Int)

/** A copy's resolved title: its key and year (0 = none). */
data class ResolvedKey(val fkey: String, val ryear: Int)

object TitleMerge {
    const val SOURCE_MAX = 16383L      // (1 shl 14) - 1
    const val CATEGORY_MAX = 1048575L  // (1 shl 20) - 1
    const val ITEM_MAX = 16777215L     // (1 shl 24) - 1

    private const val SOURCE_SHIFT = 44
    private const val CATEGORY_SHIFT = 24

    /**
     * The KeyInput of one copy (index.rs:741-752). base = name.key, or TAG_SEPARATOR + ref when the key
     * is empty (then tag = null); year = name.year; pyear = TitleRules.providerYear(providerYearText).
     * `ref` is ref(sourceId, kind, itemId) (Model.kt:47).
     */
    fun keyInput(name: TitleName, ref: String, providerYearText: String?): KeyInput {
        val pyear = TitleRules.providerYear(providerYearText)
        // Nothing to match on: the copy is a title of its own. The desktop appends the item id,
        // which two sources can share; the ref cannot collide.
        if (name.key.isEmpty()) return KeyInput(TitleRules.TAG_SEPARATOR + ref, null, name.year, pyear)
        return KeyInput(name.key, name.tag, name.year, pyear)
    }

    /**
     * resolve_base + key_years (index.rs:1019-1147) for copies sharing one base; one result per input, same order.
     *
     * With fewer than two distinct origin tags every copy keys on the base, so a `(US)` copy meets
     * an untagged one. With two or more, a tagged copy keys on base + TAG_SEPARATOR + tag, and an
     * untagged copy with a year joins the one tag that has copies of its year, if there is exactly one.
     */
    fun resolveBase(copies: List<KeyInput>): List<ResolvedKey> {
        if (copies.isEmpty()) return emptyList()
        // A base with one copy is most of a merge. The rules below give it its base as the key
        // (one tag at most) and its title's year, else its provider's: said here without the
        // sets and maps they build.
        if (copies.size == 1) {
            val c = copies[0]
            return listOf(ResolvedKey(c.base, if (c.year != 0) c.year else c.pyear))
        }
        val tags = HashSet<String>()
        for (c in copies) c.tag?.let(tags::add)
        val fkeys: List<String> = if (tags.size < 2) {
            copies.map { it.base }
        } else {
            // The tags among copies of each year, built once rather than per copy: a large block
            // stays linear.
            val tagsByYear = HashMap<Int, HashSet<String>>()
            for (c in copies) if (c.year != 0 && c.tag != null) tagsByYear.getOrPut(c.year) { HashSet() }.add(c.tag)
            copies.map { c ->
                val tag = c.tag ?: if (c.year != 0) tagsByYear[c.year]?.singleOrNull() else null
                if (tag != null) c.base + TitleRules.TAG_SEPARATOR + tag else c.base
            }
        }

        val byKey = LinkedHashMap<String, MutableList<Int>>()
        fkeys.forEachIndexed { i, k -> byKey.getOrPut(k) { ArrayList() }.add(i) }
        val ryears = IntArray(copies.size)
        for (members in byKey.values) {
            val years = keyYears(
                IntArray(members.size) { copies[members[it]].year },
                IntArray(members.size) { copies[members[it]].pyear },
            )
            members.forEachIndexed { j, i -> ryears[i] = years[j] }
        }
        return List(copies.size) { ResolvedKey(fkeys[it], ryears[it]) }
    }

    /**
     * key_years (index.rs:1103-1147) from parallel arrays of title and provider years.
     *
     * A copy whose title carries a year keys on it. One without takes the single year the others'
     * titles carry; with several, its provider year picks the one within a year, else 0. When no
     * title carries a year, provider years one apart or closer are one title named by the earliest,
     * further apart are remakes, and a copy without a provider year joins only a single cluster.
     */
    fun keyYears(titleYears: IntArray, providerYears: IntArray): IntArray {
        require(titleYears.size == providerYears.size) { "keyYears takes one provider year per title year" }
        val titled = titleYears.filter { it != 0 }.toSortedSet()
        // (earliest, latest) runs of provider years, only read when no title carries a year.
        val clusters = ArrayList<IntArray>()
        if (titled.isEmpty()) {
            for (y in providerYears.filter { it != 0 }.toSortedSet()) {
                val last = clusters.lastOrNull()
                if (last != null && y - last[1] <= 1) last[1] = y else clusters.add(intArrayOf(y, y))
            }
        }
        return IntArray(titleYears.size) { i ->
            val year = titleYears[i]
            val pyear = providerYears[i]
            when {
                year != 0 -> year
                titled.size == 1 -> titled.first()
                titled.isNotEmpty() -> {
                    val near = if (pyear == 0) emptyList() else titled.filter { Math.abs(it - pyear) <= 1 }
                    if (near.size == 1) near[0] else 0
                }
                pyear != 0 -> clusters.firstOrNull { pyear in it[0]..it[1] }?.get(0) ?: pyear
                clusters.size == 1 -> clusters[0][0]
                else -> 0
            }
        }
    }

    /** index.rs:87-93: 0 for null or "en", 1 for "multisub", 2 for any other value. */
    fun languageRank(lang: String?): Int = when (lang) {
        null, "en" -> 0
        "multisub" -> 1
        else -> 2
    }

    /**
     * index.rs:98-108: 3 UHD or Dolby Vision, 2 HEVC, 1 Dolby Audio, 0 otherwise. Plain copies come
     * first: 4K and Dolby Vision are the heaviest streams.
     */
    fun qualityRank(facets: FacetSet): Int = when {
        ServiceFacet.UHD in facets || ServiceFacet.DOLBY_VISION in facets -> 3
        ServiceFacet.HEVC in facets -> 2
        ServiceFacet.DOLBY_AUDIO in facets -> 1
        else -> 0
    }

    /**
     * rank (index.rs:113-119). Lower is preferred. Language, quality, source order, category
     * position and item position in one number; positions are clamped so none spills into the next.
     */
    fun rank(lang: String?, facets: FacetSet, source: Long, category: Long, item: Long): Long =
        (languageRank(lang).toLong() shl 60) or
            (qualityRank(facets).toLong() shl 58) or
            (source.coerceIn(0L, SOURCE_MAX) shl SOURCE_SHIFT) or
            (category.coerceIn(0L, CATEGORY_MAX) shl CATEGORY_SHIFT) or
            item.coerceIn(0L, ITEM_MAX)
}
