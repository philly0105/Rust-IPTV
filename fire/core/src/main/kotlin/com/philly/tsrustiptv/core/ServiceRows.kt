// Stub: slice A4 fills this file (row rules as data, contract A section 5) and removes this line.
package com.philly.tsrustiptv.core

enum class RowSort { ADDED, RATING }

/** A catalogue rail. id: "new", "top", "new-series", "new-movies" or "facet-<facet id>". */
data class RailSpec(
    val id: String,
    val kind: String?,          // Kind.MOVIE, Kind.SERIES or null (both)
    val facet: ServiceFacet?,
    val sort: RowSort,
)

/** What part B derives from its counts after the read-time rules. */
data class RailCounts(
    val datedMovies: Int, val datedSeries: Int,     // titles whose preferred copy has added > 0
    val rated: Int,                                  // titles whose preferred copy has a rating
    val facets: Map<ServiceFacet, Int>,              // titles with a visible copy in a group where hasFacet(...)
)

/** One title as an order file sees it, filled by part B at merge time. */
data class RailTitle(
    val kind: String,           // Kind.MOVIE or Kind.SERIES
    val added: Long,            // the build-time preferred copy's added, 0 none
    val rating: Double?,        // TitleRules.rating of the preferred copy's rating text
    val facets: FacetSet,       // union of the facets of every copy's group
)

/** A page section in display order. id: "continue", "my-list", "brands" or a RailSpec id. */
data class Section(val id: String, val rail: RailSpec?, val numbered: Boolean, val brands: List<RailSpec>)

/** The parts of a look that decide row order. */
data class RowLayout(val rowOrder: List<String>, val numberedTop: Boolean)

object ServiceRows {
    const val ROW_LIMIT = 30          // titles a rail asks for (rows.tsx:27)
    const val NUMBERED_LIMIT = 10     // a numbered rail shows ten (kit/content/Row.tsx:42)
    const val TOP_ROW_MIN = 10        // query.rs:39
    const val FACET_ROW_MIN = 6       // query.rs:41
    const val BRAND_ROW_MIN = 1       // query.rs:1114, Disney+ only on the TV

    /** query.rs:942-958: every facet but dolby-vision, dolby-audio and hevc. */
    val ROW_FACETS: List<ServiceFacet> get() = TODO("A4")

    fun layout(service: ServiceId): RowLayout = TODO("A4")

    /** query.rs:394-397: Dolby Vision groups count as 4K. */
    fun hasFacet(facets: FacetSet, facet: ServiceFacet): Boolean = TODO("A4")

    /** The catalogue rails in core order. */
    fun rails(service: ServiceId, counts: RailCounts): List<RailSpec> = TODO("A4")

    /** True when a title belongs in a rail's order file (also the See all grid's content). */
    fun inRail(rail: RailSpec, title: RailTitle): Boolean = TODO("A4")

    /** Continue, My List, the rails and Disney+'s brands, ordered by the look (rows.tsx:278-289). */
    fun sections(service: ServiceId, rails: List<RailSpec>): List<Section> = TODO("A4")
}
