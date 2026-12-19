package com.philly.tsrustiptv.tv.ui.streaming

import com.philly.tsrustiptv.core.SavedTitle
import com.philly.tsrustiptv.core.ServiceFacet
import com.philly.tsrustiptv.core.StreamingTitle

/**
 * One card of a rail or grid: a title, a saved entry (Continue watching, My List) or a Disney+
 * brand tile. Exactly one of the three is set. `key` stays the same across reloads, so focus
 * follows a card when the rows are read again.
 */
data class RailCard(
    /** `StreamingTitle.key`, or "saved:" + entry.r, or "brand:" + facet.id. */
    val key: String,
    val title: StreamingTitle? = null,
    val saved: SavedTitle? = null,
    val facet: ServiceFacet? = null,
) {
    companion object {
        fun of(title: StreamingTitle): RailCard = RailCard(title.key, title = title)

        fun of(saved: SavedTitle): RailCard = RailCard("saved:" + saved.entry.r, saved = saved)

        fun of(facet: ServiceFacet): RailCard = RailCard("brand:" + facet.id, facet = facet)
    }
}
