// What the player asks the rest of the app for: stream addresses and the relay through the
// catalog (one provider request at a time, docs/design.md), guide data through the guide worker.
// The interface exists so a debug check can point the player at local test servers (PlayerDebug).
package com.philly.tsrustiptv.tv.player

import com.philly.tsrustiptv.core.Channel
import com.philly.tsrustiptv.core.NowNext
import com.philly.tsrustiptv.core.Outcome
import com.philly.tsrustiptv.core.Playable
import com.philly.tsrustiptv.core.PlayerLogic
import com.philly.tsrustiptv.core.Programme
import com.philly.tsrustiptv.core.RelayStream
import com.philly.tsrustiptv.core.StreamAddress
import com.philly.tsrustiptv.tv.App

interface PlayerBackend {
    /** True when the relay may take over this kind of stream of this source. */
    fun relayOn(sourceId: String, mode: String, kind: String): Boolean

    suspend fun streamUrl(sourceId: String, kind: String, item: Playable, start: Long?, duration: Int?): Outcome<StreamAddress>

    suspend fun relayStart(sourceId: String, kind: String, item: Playable, ss: Int, mode: String): Outcome<RelayStream>

    suspend fun relayLive(sourceId: String, item: Channel): Outcome<RelayStream>

    suspend fun relayPing(sourceId: String, sid: String): Outcome<Unit>

    suspend fun relayStop(sourceId: String, sid: String): Outcome<Unit>

    /** `fetch` false answers from cached listings only and never waits on the provider queue. */
    suspend fun nowNext(sourceId: String, channels: List<Channel>, fetch: Boolean = true): Outcome<Map<String, NowNext>>

    /** One channel's programmes overlapping `from`..`to`, in order. */
    suspend fun guide(sourceId: String, channel: Channel, from: Long, to: Long): Outcome<List<Programme>>
}

class CatalogBackend(private val app: App) : PlayerBackend {
    override fun relayOn(sourceId: String, mode: String, kind: String): Boolean =
        PlayerLogic.relayApplies(app.relay, sourceId, mode, kind)

    override suspend fun streamUrl(sourceId: String, kind: String, item: Playable, start: Long?, duration: Int?) =
        app.catalog.streamUrl(sourceId, kind, item, start, duration)

    override suspend fun relayStart(sourceId: String, kind: String, item: Playable, ss: Int, mode: String) =
        app.catalog.relayStart(sourceId, kind, item, ss, mode)

    override suspend fun relayLive(sourceId: String, item: Channel) = app.catalog.relayLive(sourceId, item)

    override suspend fun relayPing(sourceId: String, sid: String) = app.catalog.relayPing(sourceId, sid)

    override suspend fun relayStop(sourceId: String, sid: String) = app.catalog.relayStop(sourceId, sid)

    override suspend fun nowNext(sourceId: String, channels: List<Channel>, fetch: Boolean) = app.epg.nowNext(sourceId, channels, fetch)

    override suspend fun guide(sourceId: String, channel: Channel, from: Long, to: Long): Outcome<List<Programme>> =
        app.epg.range(sourceId, listOf(channel), from, to).map { it[channel.id] ?: emptyList() }
}
