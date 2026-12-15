package com.philly.tsrustiptv.core

import kotlinx.serialization.json.JsonElement
import com.philly.tsrustiptv.core.ProviderFakes.queryParam

/** Small helpers of the provider tests (import them: `import ...ProviderFakes.j`). */
object ProviderFakes {
    /** A query parameter of an address, decoded; "" when it has none. */
    fun queryParam(url: String, key: String): String {
        for (pair in url.substringAfter('?', "").split('&')) {
            if (pair.startsWith("$key=")) return urlDecode(pair.substring(key.length + 1).replace("+", "%2B"))
        }
        return ""
    }

    /** JSON text as an element. */
    fun j(text: String): JsonElement = Model.json.parseToJsonElement(text)

    /** The error code of an outcome, null for an answer. */
    fun code(o: Outcome<*>): ErrorCode? = o.errOrNull()?.code
}

/**
 * The fake Xtream panel of the Roku tests: answers player_api.php from fixtures/xtream by action
 * (and category_id), fails the actions named in `fail` (action to status) and answers those in
 * `bodies` with that text. `worker` is the panel of providers-worker.test.brs: its series have
 * categories and it has no data table.
 */
class FakePanel(private val http: FakeHttp, private val worker: Boolean = false) {
    val fail = HashMap<String, Int>()
    val bodies = HashMap<String, String>()

    init {
        http.on("/player_api.php?") { call -> answer(call.url) }
    }

    val calls: List<FakeHttp.Call> get() = http.calls.toList().filter { it.url.contains("/player_api.php?") }

    fun callsTo(action: String): Int = calls.count { queryParam(it.url, "action") == action }

    /** A fresh panel: no recorded calls, no failures, no replaced answers. */
    fun reset() {
        http.calls.clear()
        fail.clear()
        bodies.clear()
    }

    private fun answer(url: String): HttpResult {
        val action = queryParam(url, "action").ifEmpty { "account" }
        fail[action]?.let { return HttpResult(it, "", httpErrorFor(it)) }
        bodies[action]?.let { return HttpResult(200, it, null) }
        val name = when (action) {
            "get_live_categories" -> "live-categories"
            "get_live_streams" -> "live-streams-" + queryParam(url, "category_id")
            "get_vod_categories" -> "vod-categories"
            "get_vod_streams" -> "vod-streams"
            "get_series_categories" -> if (worker) "vod-categories" else action
            "get_series" -> "series"
            "get_vod_info" -> "vod-info"
            "get_series_info" -> "series-info"
            "get_short_epg" -> "short-epg"
            "get_simple_data_table" -> if (worker) action else "short-epg"
            else -> action
        }
        val file = Fixtures.file("xtream/$name.json")
        return HttpResult(200, if (file.isFile) file.readText() else "[]", null)
    }
}
