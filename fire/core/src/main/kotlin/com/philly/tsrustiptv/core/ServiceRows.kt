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

/**
 * The row rules of a service page (contract A section 5), ported from the desktop's rows query
 * (`services/query.rs`) and `orderSections` (`pages/rows.tsx`). This object is the only copy of
 * the thresholds, the row order and the numbered top row; the screens read them from here.
 */
object ServiceRows {
    const val ROW_LIMIT = 30          // titles a rail asks for (rows.tsx:27)
    const val NUMBERED_LIMIT = 10     // a numbered rail shows ten (kit/content/Row.tsx:42)
    const val TOP_ROW_MIN = 10        // query.rs:39
    const val FACET_ROW_MIN = 6       // query.rs:41
    const val BRAND_ROW_MIN = 1       // query.rs:1114, Disney+ only on the TV

    internal const val NEW = "new"
    internal const val TOP = "top"
    internal const val NEW_SERIES = "new-series"
    internal const val NEW_MOVIES = "new-movies"
    internal const val FACET_PREFIX = "facet-"
    internal const val CONTINUE = "continue"
    internal const val MY_LIST = "my-list"
    internal const val BRANDS = "brands"

    /** query.rs:942-958: every facet but dolby-vision, dolby-audio and hevc. */
    val ROW_FACETS: List<ServiceFacet> = listOf(
        ServiceFacet.KIDS, ServiceFacet.DOCS, ServiceFacet.REALITY, ServiceFacet.ANIME,
        ServiceFacet.STAND_UP, ServiceFacet.ASIA, ServiceFacet.MUSIC, ServiceFacet.SPORTS,
        ServiceFacet.PODCAST, ServiceFacet.ADULT_ANIMATION, ServiceFacet.UHD,
        ServiceFacet.MARVEL, ServiceFacet.STAR_WARS, ServiceFacet.PIXAR, ServiceFacet.NAT_GEO,
    )

    private val NEW_RAIL = RailSpec(NEW, null, null, RowSort.ADDED)
    private val TOP_RAIL = RailSpec(TOP, null, null, RowSort.RATING)
    private val NEW_SERIES_RAIL = RailSpec(NEW_SERIES, Kind.SERIES, null, RowSort.ADDED)
    private val NEW_MOVIES_RAIL = RailSpec(NEW_MOVIES, Kind.MOVIE, null, RowSort.ADDED)
    private val FACET_RAILS: Map<ServiceFacet, RailSpec> =
        ROW_FACETS.associateWith { RailSpec(FACET_PREFIX + it.id, null, it, RowSort.ADDED) }

    // Copied from src/features/streaming/services/<id>/index.tsx. "year-" matches nothing on the
    // TV (no year rails); it stays so the table reads as the desktop's.
    private val LAYOUTS: Map<ServiceId, RowLayout> = mapOf(
        ServiceId.NETFLIX to RowLayout(
            listOf(CONTINUE, NEW, TOP, MY_LIST, NEW_SERIES, NEW_MOVIES, FACET_PREFIX), numberedTop = true,
        ),
        ServiceId.DISNEY_PLUS to RowLayout(listOf(BRANDS, CONTINUE, MY_LIST), numberedTop = false),
        ServiceId.APPLE_TV_PLUS to RowLayout(emptyList(), numberedTop = true),
        ServiceId.PRIME_VIDEO to RowLayout(
            listOf(NEW_MOVIES, TOP, NEW_SERIES, NEW, FACET_PREFIX, "year-"), numberedTop = true,
        ),
        ServiceId.HBO_MAX to RowLayout(listOf(NEW, TOP), numberedTop = true),
        ServiceId.HULU to RowLayout(listOf(NEW, NEW_SERIES, NEW_MOVIES, TOP), numberedTop = false),
        ServiceId.PARAMOUNT_PLUS to RowLayout(listOf(NEW, NEW_SERIES, TOP, NEW_MOVIES), numberedTop = false),
        ServiceId.PEACOCK to RowLayout(emptyList(), numberedTop = false),
        ServiceId.SHOWTIME to RowLayout(
            listOf(NEW_SERIES, TOP, NEW_MOVIES, NEW, FACET_PREFIX, "year-"), numberedTop = false,
        ),
        ServiceId.DISCOVERY_PLUS to RowLayout(
            listOf(NEW_SERIES, NEW, FACET_PREFIX, TOP, NEW_MOVIES), numberedTop = false,
        ),
        ServiceId.CRUNCHYROLL to RowLayout(emptyList(), numberedTop = false),
        ServiceId.VIAPLAY to RowLayout(emptyList(), numberedTop = false),
    )

    fun layout(service: ServiceId): RowLayout = LAYOUTS.getValue(service)

    /** query.rs:394-397: Dolby Vision groups count as 4K. */
    fun hasFacet(facets: FacetSet, facet: ServiceFacet): Boolean =
        facet in facets || (facet == ServiceFacet.UHD && ServiceFacet.DOLBY_VISION in facets)

    /** Titles a facet needs for its own rail. Only Disney+ has brand tiles, so only there does one title do. */
    internal fun facetMin(service: ServiceId, facet: ServiceFacet): Int =
        if (service == ServiceId.DISNEY_PLUS && facet.isBrand) BRAND_ROW_MIN else FACET_ROW_MIN

    /** The catalogue rails in core order. */
    fun rails(service: ServiceId, counts: RailCounts): List<RailSpec> {
        val out = ArrayList<RailSpec>()
        // Each side is checked on its own so a negative count on one cannot hide the other.
        if (counts.datedMovies > 0 || counts.datedSeries > 0) out += NEW_RAIL
        if (counts.rated >= TOP_ROW_MIN) out += TOP_RAIL
        if (counts.datedSeries > 0 && counts.datedMovies > 0) {
            out += NEW_SERIES_RAIL
            out += NEW_MOVIES_RAIL
        }
        // sortedByDescending is stable, so equal counts keep ROW_FACETS order (query.rs's stable sort).
        ROW_FACETS
            .map { it to (counts.facets[it] ?: 0) }
            .filter { (facet, n) -> n >= facetMin(service, facet) }
            .sortedByDescending { it.second }
            .mapTo(out) { FACET_RAILS.getValue(it.first) }
        return out
    }

    /** True when a title belongs in a rail's order file (also the See all grid's content). */
    fun inRail(rail: RailSpec, title: RailTitle): Boolean {
        if (rail.kind != null && rail.kind != title.kind) return false
        return when {
            // A facet rail sorts by date with undated titles last, so a missing date does not exclude.
            rail.facet != null -> hasFacet(title.facets, rail.facet)
            rail.sort == RowSort.RATING -> title.rating != null
            else -> title.added > 0
        }
    }

    /** Continue, My List, the rails and Disney+'s brands, ordered by the look (rows.tsx:278-289). */
    fun sections(service: ServiceId, rails: List<RailSpec>): List<Section> {
        val layout = layout(service)
        val brandRails =
            if (service == ServiceId.DISNEY_PLUS) rails.filter { it.facet?.isBrand == true } else emptyList()
        val base = ArrayList<Section>(rails.size + 3)
        base += Section(CONTINUE, null, numbered = false, brands = emptyList())
        base += Section(MY_LIST, null, numbered = false, brands = emptyList())
        for (rail in rails) {
            if (rail in brandRails) continue
            base += Section(rail.id, rail, numbered = rail.id == TOP && layout.numberedTop, brands = emptyList())
        }
        // Landing.tsx adds the brands section only when a brand rail exists.
        if (brandRails.isNotEmpty()) base += Section(BRANDS, null, numbered = false, brands = brandRails)
        return order(base, layout.rowOrder)
    }

    /**
     * orderSections (rows.tsx:278-289): each section ranks at the first rowOrder entry equal to its
     * id, or ending in '-' and prefixing it. Unranked Continue and My List go first, other unranked
     * sections last; the sort is stable, so equal ranks keep the base order.
     */
    private fun order(sections: List<Section>, rowOrder: List<String>): List<Section> {
        if (rowOrder.isEmpty()) return sections
        fun rank(id: String): Int {
            val i = rowOrder.indexOfFirst { if (it.endsWith('-')) id.startsWith(it) else id == it }
            return when {
                i >= 0 -> i
                id == CONTINUE || id == MY_LIST -> -1
                else -> rowOrder.size
            }
        }
        return sections.sortedBy { rank(it.id) }
    }
}
