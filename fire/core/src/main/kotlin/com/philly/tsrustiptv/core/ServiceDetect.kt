// Stub: slice A2 fills this file (the category matcher, contract A section 2) and removes this line.
package com.philly.tsrustiptv.core

/** What a category name says. `lang` is a BCP 47 tag or a group id (A 2.3); null = says nothing. */
data class ServiceMatch(
    val service: ServiceId,
    val facets: FacetSet,
    val lang: String?,
    /** Matched only through a Disney+ brand word ("MARVEL MOVIES"). */
    val brandOnly: Boolean,
    /** Named only as DISNEY CHANNEL / JUNIOR / XD (no plus). */
    val linearChannel: Boolean,
)

object ServiceDetect {
    /** Goes up whenever a change to ServiceDetect or ServiceLanguage alters any output. */
    const val VERSION: Int = 1

    /** Port of `match_group` (catalogue.rs:274-311) on any name. Kind-free; tests use this. */
    fun match(name: String): ServiceMatch? = TODO("A2")

    /**
     * What one cached category feeds. Returns null for a live category that is brandOnly or
     * linearChannel (index.rs:718): those are TV channels, not the service.
     * `kind` is Kind.LIVE, Kind.MOVIE or Kind.SERIES.
     */
    fun category(raw: String?, name: String, is4k: Boolean?, kind: String): ServiceMatch? = TODO("A2")

    /** The detection input: [raw] when present, else [name] (A section 3). */
    fun input(raw: String?, name: String): String = TODO("A2")
}
