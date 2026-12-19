// The twelve streaming services, the facets a category name can carry, and the card's quality
// mark (streaming area). A port of the desktop's catalogue.rs:24-248 tables, the badge rule of
// shared.tsx:233-239 and the wall order of query.rs:1155-1157.
//
// Declaration order is meaning: it breaks ties when a name carries two services and orders equal
// counts on the wall, and ServiceFacet ordinals are stored as bits in the index files. Never
// reorder either enum; only append.
//
// Service and brand names live here rather than in strings_streaming.xml because they are proper
// names, the same in every language. They are the only copy: screens show `brand` and `brandName`
// and wrap them in their own strings.
package com.philly.tsrustiptv.core

/** The twelve services. `id` is the desktop wire id; `brand` is the service's own name, never translated. */
enum class ServiceId(val id: String, val brand: String) {
    NETFLIX("netflix", "Netflix"),
    DISNEY_PLUS("disney-plus", "Disney+"),
    APPLE_TV_PLUS("apple-tv-plus", "Apple TV+"),
    PRIME_VIDEO("prime-video", "Prime Video"),
    HBO_MAX("hbo-max", "HBO Max"),
    HULU("hulu", "Hulu"),
    PARAMOUNT_PLUS("paramount-plus", "Paramount+"),
    PEACOCK("peacock", "Peacock"),
    SHOWTIME("showtime", "Showtime"),
    DISCOVERY_PLUS("discovery-plus", "Discovery+"),
    CRUNCHYROLL("crunchyroll", "Crunchyroll"),
    VIAPLAY("viaplay", "Viaplay");

    companion object {
        /** The twelve wire ids in declaration order. */
        val IDS: List<String> = entries.map { it.id }

        /** The service with wire id [id], or null ("max" is null). */
        fun parse(id: String?): ServiceId? =
            if (id == null) null else entries.firstOrNull { it.id == id }

        /** Services with at least one title, most titles first, equal counts in declaration order. */
        fun wallOrder(titles: Map<ServiceId, Int>): List<ServiceId> =
            entries
                .filter { (titles[it] ?: 0) > 0 }
                .sortedWith(compareByDescending<ServiceId> { titles[it] ?: 0 }.thenBy { it.ordinal })
    }
}

/** What a category name says besides its service. Bit = 1 shl ordinal. */
enum class ServiceFacet(val id: String) {
    KIDS("kids"), DOCS("docs"), REALITY("reality"), ANIME("anime"), STAND_UP("stand-up"),
    ASIA("asia"), MUSIC("music"), SPORTS("sports"), PODCAST("podcast"),
    ADULT_ANIMATION("adult-animation"), UHD("uhd"), DOLBY_VISION("dolby-vision"),
    DOLBY_AUDIO("dolby-audio"), HEVC("hevc"), MARVEL("marvel"), STAR_WARS("star-wars"),
    PIXAR("pixar"), NAT_GEO("nat-geo");

    val bit: Int get() = 1 shl ordinal
    val isBrand: Boolean get() = this in BRANDS

    /** "Marvel", "Star Wars", "Pixar", "National Geographic" for the brands; null otherwise. */
    val brandName: String?
        get() = when (this) {
            MARVEL -> "Marvel"
            STAR_WARS -> "Star Wars"
            PIXAR -> "Pixar"
            NAT_GEO -> "National Geographic"
            else -> null
        }

    companion object {
        /** The Disney+ brand tiles, in this order. */
        val BRANDS: List<ServiceFacet> = listOf(MARVEL, STAR_WARS, PIXAR, NAT_GEO)

        /** The facet with wire id [id], or null. */
        fun parse(id: String?): ServiceFacet? =
            if (id == null) null else entries.firstOrNull { it.id == id }
    }
}

/** A set of facets as bits (stored by part B as an Int). */
@JvmInline
value class FacetSet(val bits: Int) {
    operator fun contains(f: ServiceFacet): Boolean = bits and f.bit != 0
    operator fun plus(f: ServiceFacet): FacetSet = FacetSet(bits or f.bit)
    operator fun plus(other: FacetSet): FacetSet = FacetSet(bits or other.bits)
    val isEmpty: Boolean get() = bits == 0

    /** In [ServiceFacet] declaration order (the order the desktop tests compare). */
    fun toList(): List<ServiceFacet> = ServiceFacet.entries.filter { it in this }
    fun ids(): List<String> = toList().map { it.id }

    /** The card's quality mark: Dolby Vision before 4K, null for neither. */
    fun badge(): QualityBadge? = when {
        ServiceFacet.DOLBY_VISION in this -> QualityBadge.DOLBY_VISION
        ServiceFacet.UHD in this -> QualityBadge.UHD
        else -> null
    }

    companion object {
        val EMPTY: FacetSet = FacetSet(0)
    }
}

enum class QualityBadge { DOLBY_VISION, UHD }
