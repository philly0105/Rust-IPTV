// Search matching and ranking (home area). Placeholder: finds nothing until the area lands.
// Keep the object's name; the Catalog uses it as its SearchEngine.
package com.philly.tsrustiptv.core

object CatalogSearch : SearchEngine {
    override fun search(
        query: String,
        sources: List<Source>,
        limit: Int,
        cache: Cache,
        keep: (ref: String, groupName: String) -> Boolean,
    ): List<ItemHit> = emptyList()
}
