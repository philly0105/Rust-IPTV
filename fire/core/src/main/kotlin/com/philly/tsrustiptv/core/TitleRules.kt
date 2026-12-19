// Stub: slice A3 fills this file (title cleaning and the key fold, contract A 4.2 and 4.3) and removes this line.
package com.philly.tsrustiptv.core

/** `year` 0 = none (as M3u.TitleBase). */
data class TitleBase(val base: String, val year: Int)

/** A copy's name for a service page. key: the merge key without year; display: shown name; year 0 = none; tag: dropped origin tag. */
data class TitleName(val key: String, val display: String, val year: Int, val tag: String?)

object TitleRules {
    /** Goes up whenever a change to TitleRules, TitleMerge, ServiceRows.inRail or ServiceRows.hasFacet alters any output. */
    const val VERSION: Int = 1
    const val TAG_SEPARATOR: Char = '\u0001'

    /** index.rs:132-137, 52 codes. */
    val ORIGIN_COUNTRIES: Set<String> get() = TODO("A3")

    /** Port of catalog::title_base (title.rs:107-178). */
    fun base(title: String): TitleBase = TODO("A3")

    /** Port of title_name (index.rs:169-199). */
    fun name(raw: String): TitleName = TODO("A3")

    /** Port of epg::search::fold (search.rs:615-626): the key fold. */
    fun fold(s: String): String = TODO("A3")

    /** Port of fold_char (tmdb/normalize.rs:333-345) on a lower-cased code point: the mapped code point, or -1 when dropped. Internal for tests. */
    internal fun foldChar(cp: Int): Int = TODO("A3")

    /** index.rs:202-206: the tag a resolved key keeps copies apart by; null for a plain key or one starting with TAG_SEPARATOR. */
    fun keyTag(fkey: String): String? = TODO("A3")

    /** index.rs:210-216, taking the display rather than the raw title: "Display (TAG)" when the key holds a tag. */
    fun shownName(display: String, fkey: String): String = TODO("A3")

    /** A provider year field ("2019", "") as 1900..2100, else 0. */
    fun providerYear(text: String?): Int = TODO("A3")

    /** A provider rating text as a number > 0, capped at 10 and rounded to one decimal, else null (xtream/service.rs:144-147). */
    fun rating(text: String?): Double? = TODO("A3")
}
