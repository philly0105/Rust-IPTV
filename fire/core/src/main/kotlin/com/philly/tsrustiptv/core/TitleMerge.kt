// Stub: slice A3 fills this file (the merge key, contract A 4.4) and removes this line.
package com.philly.tsrustiptv.core

/** One copy of one base (same service, kind and block key) as resolveBase reads it. year and pyear 0 = none. */
data class KeyInput(val base: String, val tag: String?, val year: Int, val pyear: Int)

/** A copy's resolved title: its key and year (0 = none). */
data class ResolvedKey(val fkey: String, val ryear: Int)

object TitleMerge {
    const val SOURCE_MAX = 16383L      // (1 shl 14) - 1
    const val CATEGORY_MAX = 1048575L  // (1 shl 20) - 1
    const val ITEM_MAX = 16777215L     // (1 shl 24) - 1

    /**
     * The KeyInput of one copy (index.rs:741-752). base = name.key, or TAG_SEPARATOR + ref when the key
     * is empty (then tag = null); year = name.year; pyear = TitleRules.providerYear(providerYearText).
     * `ref` is ref(sourceId, kind, itemId) (Model.kt:47).
     */
    fun keyInput(name: TitleName, ref: String, providerYearText: String?): KeyInput = TODO("A3")

    /** resolve_base + key_years (index.rs:1019-1147) for copies sharing one base; one result per input, same order. */
    fun resolveBase(copies: List<KeyInput>): List<ResolvedKey> = TODO("A3")

    /** key_years (index.rs:1103-1147) from parallel arrays of title and provider years. */
    fun keyYears(titleYears: IntArray, providerYears: IntArray): IntArray = TODO("A3")

    /** index.rs:87-93: 0 for null or "en", 1 for "multisub", 2 for any other value. */
    fun languageRank(lang: String?): Int = TODO("A3")

    /** index.rs:98-108: 3 UHD or Dolby Vision, 2 HEVC, 1 Dolby Audio, 0 otherwise. */
    fun qualityRank(facets: FacetSet): Int = TODO("A3")

    /** rank (index.rs:113-119). Lower is preferred. */
    fun rank(lang: String?, facets: FacetSet, source: Long, category: Long, item: Long): Long = TODO("A3")
}
