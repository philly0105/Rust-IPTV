package com.philly.tsrustiptv.core

import com.philly.tsrustiptv.core.ProviderFakes.j
import com.philly.tsrustiptv.core.ProviderFakes.queryParam
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive

/**
 * The fake Stalker portal of the Roku tests. Only .../stalker_portal/server/load.php answers (the
 * other candidates are 404) unless `anyEndpoint`. Answers come from fixtures/stalker/portal.json by
 * "type/action" plus the category, movie_id, season_id and p parameters; a token-less get_genres
 * tries "&notoken" first. `override` (key to body) and `status` (key to status) replace answers;
 * `authOnce` (key to n) refuses a key n times first.
 */
class FakePortal(private val http: FakeHttp) {
    val override = HashMap<String, String>()
    val status = HashMap<String, Int>()
    val authOnce = HashMap<String, Int>()
    var anyEndpoint = false
    var fixture: MutableMap<String, JsonElement> = load()

    init {
        http.on("//portal.example") { call -> answer(call) }
    }

    private fun load(): MutableMap<String, JsonElement> = Fixtures.json("stalker/portal.json").obj().toMutableMap()

    val calls: List<FakeHttp.Call> get() = http.calls.toList().filter { it.url.contains("//portal.example") }

    fun callsTo(action: String): List<FakeHttp.Call> = calls.filter { queryParam(it.url, "action") == action }

    /** A fresh portal and a fresh app: nothing recorded or replaced, no session in memory. */
    fun reset() {
        http.calls.clear()
        override.clear()
        status.clear()
        authOnce.clear()
        anyEndpoint = false
        fixture = load()
        StalkerProvider.forgetSessions()
    }

    private fun answer(call: FakeHttp.Call): HttpResult {
        val url = call.url
        if (!anyEndpoint && !url.contains("/stalker_portal/server/load.php?")) return HttpResult(404, "", httpErrorFor(404))
        val base = queryParam(url, "type") + "/" + queryParam(url, "action")
        status[base]?.let { return HttpResult(it, "", httpErrorFor(it)) }
        val refusals = authOnce[base] ?: 0
        if (refusals > 0) {
            authOnce[base] = refusals - 1
            return HttpResult(200, "Authorization failed.", null)
        }
        override[base]?.let { return HttpResult(200, it, null) }
        var key = base
        for (name in listOf("category", "movie_id", "season_id", "p")) {
            val v = queryParam(url, name)
            if (v.isNotEmpty()) key += "&$name=$v"
        }
        val hasToken = call.opts.headers.containsKey("Authorization")
        val found = (if (hasToken) null else fixture["$base&notoken"]) ?: fixture[key] ?: fixture[base] ?: j("""{"js":[]}""")
        return HttpResult(200, if (found is JsonPrimitive && found.isString) found.content else found.toString(), null)
    }
}
