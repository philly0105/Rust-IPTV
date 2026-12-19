// The words of the streaming area that depend on data: row titles and title counts. Everything
// else is a plain stringResource of strings_streaming.xml.
package com.philly.tsrustiptv.tv.ui.streaming

import android.content.Context
import com.philly.tsrustiptv.core.ServiceFacet
import com.philly.tsrustiptv.core.ServiceId
import com.philly.tsrustiptv.core.Sources
import com.philly.tsrustiptv.tv.R
import java.util.Locale

object StreamingText {
    private const val FACET = "facet-"

    /** The facets with a title of their own; a brand facet uses its brand name instead. */
    private val facetTitles: Map<String, Int> = mapOf(
        "kids" to R.string.streaming_facet_kids,
        "docs" to R.string.streaming_facet_docs,
        "reality" to R.string.streaming_facet_reality,
        "anime" to R.string.streaming_facet_anime,
        "stand-up" to R.string.streaming_facet_stand_up,
        "asia" to R.string.streaming_facet_asia,
        "music" to R.string.streaming_facet_music,
        "sports" to R.string.streaming_facet_sports,
        "podcast" to R.string.streaming_facet_podcast,
        "adult-animation" to R.string.streaming_facet_adult_animation,
        "uhd" to R.string.streaming_facet_uhd,
        "dolby-vision" to R.string.streaming_facet_dolby_vision,
        "dolby-audio" to R.string.streaming_facet_dolby_audio,
        "hevc" to R.string.streaming_facet_hevc,
    )

    /**
     * The title of a row: "Continue watching", "New on Netflix", "Top rated", a facet's label, a
     * brand rail's brand name. A row id this version does not know shows its own words with a
     * capital first letter (the part after "facet-" for a facet), so a facet added later still has
     * a title.
     */
    fun rowTitle(context: Context, service: ServiceId, rowId: String): String = when (rowId) {
        "continue" -> context.getString(R.string.streaming_row_continue)
        "my-list" -> context.getString(R.string.streaming_row_my_list)
        "new" -> context.getString(R.string.streaming_row_new, service.brand)
        "top" -> context.getString(R.string.streaming_row_top)
        "new-series" -> context.getString(R.string.streaming_row_new_series)
        "new-movies" -> context.getString(R.string.streaming_row_new_movies)
        "brands" -> context.getString(R.string.streaming_row_brands)
        "all-series" -> context.getString(R.string.streaming_row_all_series)
        "all-movies" -> context.getString(R.string.streaming_row_all_movies)
        else -> if (rowId.startsWith(FACET)) facetTitle(context, rowId.removePrefix(FACET)) else capitalised(rowId)
    }

    /** "1 title", "1,204 titles". */
    fun titleCount(context: Context, n: Int): String =
        context.resources.getQuantityString(R.plurals.streaming_titles, n, Sources.formatCount(n))

    private fun facetTitle(context: Context, facetId: String): String {
        ServiceFacet.parse(facetId)?.brandName?.let { return it }
        val res = facetTitles[facetId] ?: return capitalised(facetId)
        return context.getString(res)
    }

    private fun capitalised(words: String): String = words.replaceFirstChar { it.titlecase(Locale.ROOT) }
}
