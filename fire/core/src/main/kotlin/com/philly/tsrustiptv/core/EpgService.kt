// The guide worker (epg area): range, nowNext and ingest as suspend functions, one guide download
// at a time, provider listings only through Catalog.shortEpg. Placeholder: the area fills it in.
// Keep the constructor; App builds the one instance (`App.get().epg`).
package com.philly.tsrustiptv.core

class EpgService(
    @Suppress("unused") private val catalog: Catalog,
    @Suppress("unused") private val cache: Cache,
    @Suppress("unused") private val store: Store,
    @Suppress("unused") private val http: Http,
)
