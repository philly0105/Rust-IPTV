// Which cached categories feed a streaming service, and which of them Streaming shows under the
// Categories language setting (streaming area). Shared by the index build and the relay source's
// matched-category pass in XtreamIndexer, so both agree on the same groups.
package com.philly.tsrustiptv.core

/** A movie or series group and what its name says about the service it feeds. */
data class MatchedGroup(val group: Group, val match: ServiceMatch)

object StreamingGroups {
    /**
     * Groups of one movie or series list that feed a service: ServiceDetect.category(g.raw, g.name,
     * g.is4k, kind) != null. Brand-only and linear-channel matches stay in: on a movie or series
     * list they feed Disney+, as on the desktop. Live lists are never passed here.
     */
    fun matched(groups: List<Group>, kind: String): List<MatchedGroup> =
        // Group.raw does not exist until slice B1 adds it to Model.kt; until then the cleaned name
        // is the only input. B1 replaces `null` with `g.raw` (contract B 4.3).
        groups.mapNotNull { g -> ServiceDetect.category(null, g.name, g.is4k, kind)?.let { MatchedGroup(g, it) } }

    /** Streaming's category-level language rule: groupLanguage == "all" || ServiceLanguage.inEnglishScope(lang). */
    fun shown(lang: String?, groupLanguage: String): Boolean =
        groupLanguage == "all" || ServiceLanguage.inEnglishScope(lang)
}
