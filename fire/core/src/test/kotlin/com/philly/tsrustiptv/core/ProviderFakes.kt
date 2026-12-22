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
 * Answers addresses containing `match` with a generated JSON answer: `prefix`, `count` rows joined
 * by commas, `suffix`. A download writes it straight to the file, so the test never holds the
 * body; `request` builds it as one String, as a client reading whole answers gets it. Other
 * addresses go to `inner`.
 */
class BigAnswer(
    private val inner: Http,
    private val match: String,
    private val count: Int,
    private val prefix: String,
    private val suffix: String,
    private val row: (Int) -> String,
) : Http {
    override fun request(url: String, opts: HttpOptions): HttpResult =
        if (url.contains(match)) HttpResult(200, StringBuilder().also { write(it) }.toString(), null) else inner.request(url, opts)

    override fun download(url: String, dest: java.io.File, opts: HttpOptions, onProgress: ((read: Long, total: Long) -> Unit)?): HttpResult {
        if (!url.contains(match)) return inner.download(url, dest, opts, onProgress)
        dest.parentFile?.mkdirs()
        dest.bufferedWriter().use { write(it) }
        return HttpResult(200, "", null)
    }

    private fun write(out: Appendable) {
        out.append(prefix)
        for (i in 0 until count) {
            if (i > 0) out.append(',')
            out.append(row(i))
        }
        out.append(suffix)
    }
}

/**
 * The most heap still reachable at the `sample` calls (each after a full collection), less what
 * was reachable when this was made: what a piece of work holds at once, garbage left out.
 */
class HeapPeak {
    private val base = used()
    var peak = 0L
        private set

    private fun used(): Long {
        System.gc()
        System.gc()
        val rt = Runtime.getRuntime()
        return rt.totalMemory() - rt.freeMemory()
    }

    fun sample() {
        peak = maxOf(peak, used() - base)
    }

    val megabytes: Long get() = peak / (1024 * 1024)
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
        // Asked for every channel, the panel answers those of its categories in one list.
        if (action == "get_live_streams" && queryParam(url, "category_id").isEmpty()) {
            val all = listOf("1", "2").flatMap { Xt.list(Fixtures.json("xtream/live-streams-$it.json")) }
            return HttpResult(200, all.joinToString(",", "[", "]"), null)
        }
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
