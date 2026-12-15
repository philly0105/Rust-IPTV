// Debug builds only: a way to drive the player against servers on the developer's PC (short test
// files, a fake relay) without a provider. Push a JSON file into the app's private files and the
// next thing played, whatever it is, is replaced by what the file describes:
//
//     adb shell run-as <package> sh -c 'cat > files/player-test.json' < setup.json
//     adb shell run-as <package> rm files/player-test.json          (back to normal)
//
//     { "mode": "vod", "kind": "movie", "index": 0, "startPosition": 0, "title": "", "season": 1,
//       "series": "Show name (episodes)", "guide": true,
//       "relayUrl": "http://10.0.2.2:8131", "relayKey": "test",
//       "items": [ { "id": "t1", "name": "Test file", "url": "http://10.0.2.2:8130/a.mkv", "archive": false } ] }
//
// A release build never reads the file. Test addresses stay out of the log like any other.
package com.philly.tsrustiptv.tv.player

import android.content.Context
import android.content.pm.ApplicationInfo
import com.philly.tsrustiptv.core.Channel
import com.philly.tsrustiptv.core.DemoProvider
import com.philly.tsrustiptv.core.Episode
import com.philly.tsrustiptv.core.ErrorCode
import com.philly.tsrustiptv.core.Http
import com.philly.tsrustiptv.core.Kind
import com.philly.tsrustiptv.core.Model
import com.philly.tsrustiptv.core.Movie
import com.philly.tsrustiptv.core.NowNext
import com.philly.tsrustiptv.core.Outcome
import com.philly.tsrustiptv.core.Playable
import com.philly.tsrustiptv.core.PlayerLogic
import com.philly.tsrustiptv.core.Programme
import com.philly.tsrustiptv.core.Relay
import com.philly.tsrustiptv.core.RelaySettings
import com.philly.tsrustiptv.core.RelayStream
import com.philly.tsrustiptv.core.Series
import com.philly.tsrustiptv.core.StreamAddress
import com.philly.tsrustiptv.core.err
import com.philly.tsrustiptv.core.nowSec
import com.philly.tsrustiptv.core.streamFormat
import com.philly.tsrustiptv.tv.ui.PlayRequest
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runInterruptible
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import java.io.File

internal object PlayerDebug {
    const val SOURCE = "player-test"

    @Serializable
    class Item(val id: String, val name: String = "", val url: String = "", val archive: Boolean = false)

    @Serializable
    class Setup(
        val mode: String = "vod",
        val kind: String = Kind.MOVIE,
        val items: List<Item> = emptyList(),
        val index: Int = 0,
        val startPosition: Int = 0,
        val title: String = "",
        val season: Int = 1,
        val series: String = "",
        val guide: Boolean = false,
        val relayUrl: String = "",
        val relayKey: String = "",
    )

    /** The test setup, or null: a release build, no file, or a file that doesn't parse. */
    suspend fun load(context: Context): Setup? {
        if (context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE == 0) return null
        return withContext(Dispatchers.IO) {
            val file = File(context.filesDir, "player-test.json")
            if (!file.exists()) return@withContext null
            runCatching { Model.json.decodeFromString<Setup>(file.readText()) }.getOrNull()?.takeIf { it.items.isNotEmpty() }
        }
    }

    fun request(setup: Setup): PlayRequest {
        val list: List<Playable> = setup.items.mapIndexed { i, it ->
            when (setup.kind) {
                Kind.LIVE -> Channel(id = it.id, name = it.name, num = i + 1, url = it.url, archive = it.archive, archiveDays = if (it.archive) 1 else 0)
                Kind.EPISODE -> Episode(id = it.id, num = i + 1, title = it.name, url = it.url)
                else -> Movie(id = it.id, name = it.name, url = it.url)
            }
        }
        val index = setup.index.coerceIn(0, list.size - 1)
        val series = setup.series.takeIf { it.isNotEmpty() }?.let { Series(id = "test-series", name = it) }
        return PlayRequest(
            mode = setup.mode, sourceId = SOURCE, item = list[index], list = list, index = index, startPosition = setup.startPosition,
            title = setup.title.ifEmpty { series?.name ?: PlayerLogic.itemName(list[index]) },
            subtitle = (list[index] as? Episode)?.let { PlayerLogic.episodeSubtitle(setup.season, it) }.orEmpty(),
            kind = setup.kind, groupName = "Test", series = series, season = setup.season,
        )
    }

    /** Plays each item's own address; the relay is the one the setup names, the guide the demo's. */
    class Backend(private val setup: Setup, private val http: Http) : PlayerBackend {
        private val relay = if (setup.relayUrl.isNotEmpty()) RelaySettings(setup.relayUrl.trimEnd('/'), setup.relayKey, SOURCE) else null

        // One request at a time, in the order asked, as the catalog does it.
        private val queue = Mutex()

        private suspend fun <T> queued(block: () -> Outcome<T>): Outcome<T> = queue.withLock { runInterruptible(Dispatchers.IO) { block() } }

        private fun urlOf(item: Playable): String = when (item) {
            is Channel -> item.url
            is Movie -> item.url
            is Episode -> item.url
        }.orEmpty()

        override fun relayOn(sourceId: String, mode: String, kind: String): Boolean = PlayerLogic.relayApplies(relay, SOURCE, mode, kind)

        override suspend fun streamUrl(sourceId: String, kind: String, item: Playable, start: Long?, duration: Int?): Outcome<StreamAddress> = queued {
            val url = urlOf(item)
            if (url.isEmpty()) err(ErrorCode.NOT_FOUND, "no stream") else Outcome.Ok(StreamAddress(url, streamFormat(url)))
        }

        override suspend fun relayStart(sourceId: String, kind: String, item: Playable, ss: Int, mode: String): Outcome<RelayStream> {
            val settings = relay ?: return err(ErrorCode.UNSUPPORTED, "no relay")
            return queued { Relay.start(http, settings, urlOf(item), ss, Relay.mode(mode)) }
        }

        override suspend fun relayLive(sourceId: String, item: Channel): Outcome<RelayStream> {
            val settings = relay ?: return err(ErrorCode.UNSUPPORTED, "no relay")
            return queued { Relay.start(http, settings, urlOf(item), 0, "live") }
        }

        override suspend fun relayPing(sourceId: String, sid: String): Outcome<Unit> {
            val settings = relay ?: return err(ErrorCode.UNSUPPORTED, "no relay")
            return queued { Relay.call(http, settings, "/ping", sid) }
        }

        override suspend fun relayStop(sourceId: String, sid: String): Outcome<Unit> {
            val settings = relay ?: return err(ErrorCode.UNSUPPORTED, "no relay")
            return queued { Relay.call(http, settings, "/stop", sid) }
        }

        override suspend fun nowNext(sourceId: String, channels: List<Channel>, fetch: Boolean): Outcome<Map<String, NowNext>> {
            if (!setup.guide) return Outcome.Ok(emptyMap())
            val now = nowSec()
            return Outcome.Ok(channels.associate { c -> DemoProvider.programmes(c.id, now, 2).let { c.id to NowNext(it[0], it[1]) } })
        }

        override suspend fun guide(sourceId: String, channel: Channel, from: Long, to: Long): Outcome<List<Programme>> {
            if (!setup.guide) return Outcome.Ok(emptyList())
            return Outcome.Ok(DemoProvider.programmes(channel.id, from, ((to - from) / 1800).toInt() + 1))
        }
    }
}
