// Blocking HTTP for providers, the guide and the relay client (a port of the contract of
// roku/app/components/lib/Http.brs). Call it only off the main thread; `Catalog` and `EpgService`
// do. Nothing here logs or returns an address: they carry provider credentials.
package com.philly.tsrustiptv.core

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull
import okhttp3.Call
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.File
import java.io.IOException
import java.io.InterruptedIOException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

/**
 * Options of one request. `timeoutMs` covers the whole request, body included. `isCancelled` is
 * asked between chunks of a download; a cancelled coroutine also interrupts the request.
 */
data class HttpOptions(
    val headers: Map<String, String> = emptyMap(),
    val userAgent: String = "",
    val timeoutMs: Int = 20000,
    val method: String = "GET",
    val body: String? = null,
    val contentType: String = "application/x-www-form-urlencoded",
    val isCancelled: (() -> Boolean)? = null,
)

/**
 * An answer as on Roku: `status` is 0 when there was none, `body` is kept for error statuses too,
 * `error` is null for a 2xx answer.
 */
data class HttpResult(val status: Int, val body: String, val error: Outcome.Err?) {
    val ok: Boolean get() = error == null
}

/** [HttpResult] with the body parsed; `error.code` is FORMAT when the body isn't JSON. */
data class JsonResult(val status: Int, val data: JsonElement?, val error: Outcome.Err?) {
    val ok: Boolean get() = error == null
}

/** The HTTP client providers get. [OkHttpHttp] is the real one, [FakeHttp] the one for tests. */
interface Http {
    /** One request, the body as text. */
    fun request(url: String, opts: HttpOptions = HttpOptions()): HttpResult

    /**
     * Streams the body into `dest` (for big playlists and guides; parse the file in chunks).
     * `onProgress(bytesRead, total)` runs about every 64 KB; `total` is -1 when unknown. A failed
     * or cancelled download leaves no file. The result's body is empty.
     */
    fun download(
        url: String,
        dest: File,
        opts: HttpOptions = HttpOptions(),
        onProgress: ((read: Long, total: Long) -> Unit)? = null,
    ): HttpResult

    /**
     * Aborts the request `thread` is waiting on, which then answers CANCELLED. Interrupt the thread
     * first: a blocked socket read does not notice an interrupt by itself.
     */
    fun abort(thread: Thread) {}
}

/** GET as text. */
fun Http.get(url: String, opts: HttpOptions = HttpOptions()): HttpResult = request(url, opts)

/** GET (or `opts.method`) with the body parsed as JSON. */
fun Http.getJson(url: String, opts: HttpOptions = HttpOptions()): JsonResult {
    val res = request(url, opts)
    if (!res.ok) return JsonResult(res.status, null, res.error)
    val data = try {
        Model.json.parseToJsonElement(res.body)
    } catch (e: Exception) {
        null
    }
    // The parser takes any bare word as a literal: only numbers, true, false and null are JSON.
    val bareWord = data is JsonPrimitive && !data.isString && data !is JsonNull &&
        data.booleanOrNull == null && data.doubleOrNull == null
    if (data == null || bareWord) return JsonResult(res.status, null, err(ErrorCode.FORMAT, "not JSON"))
    return JsonResult(res.status, data, null)
}

/**
 * The error for a failed request: status 0 or below means no answer (`failure` says why and never
 * holds the address).
 */
fun httpErrorFor(status: Int, failure: String = ""): Outcome.Err = when {
    status <= 0 -> err(ErrorCode.NETWORK, if (failure.isEmpty()) "no answer" else "no answer: $failure")
    status == 401 || status == 403 -> err(ErrorCode.AUTH, "HTTP $status")
    status == 404 || status == 410 -> err(ErrorCode.NOT_FOUND, "HTTP $status")
    status == 429 -> err(ErrorCode.LIMIT, "HTTP 429")
    else -> err(ErrorCode.NETWORK, "HTTP $status")
}

/** [Http] over the app's shared OkHttpClient, which is asked for with the first request. */
class OkHttpHttp(shared: () -> OkHttpClient) : Http {
    constructor(client: OkHttpClient) : this({ client })

    private val client by lazy(shared)

    /** The call each thread is waiting on, for [abort]. */
    private val inFlight = ConcurrentHashMap<Thread, Call>()

    override fun abort(thread: Thread) {
        inFlight[thread]?.cancel()
    }

    override fun request(url: String, opts: HttpOptions): HttpResult = run(url, opts) { status, body ->
        HttpResult(status, body.string(), if (status in 200..299) null else httpErrorFor(status))
    }

    override fun download(
        url: String,
        dest: File,
        opts: HttpOptions,
        onProgress: ((read: Long, total: Long) -> Unit)?,
    ): HttpResult {
        val res = run(url, opts) { status, body ->
            if (status !in 200..299) return@run HttpResult(status, "", httpErrorFor(status))
            val total = body.contentLength()
            var read = 0L
            dest.parentFile?.mkdirs()
            dest.outputStream().use { out ->
                val input = body.byteStream()
                val buf = ByteArray(64 * 1024)
                while (true) {
                    if (opts.isCancelled?.invoke() == true) throw InterruptedIOException("cancelled")
                    val n = input.read(buf)
                    if (n < 0) break
                    out.write(buf, 0, n)
                    read += n
                    onProgress?.invoke(read, total)
                }
            }
            HttpResult(status, "", null)
        }
        if (!res.ok) dest.delete()
        return res
    }

    private fun run(url: String, opts: HttpOptions, read: (Int, okhttp3.ResponseBody) -> HttpResult): HttpResult {
        val request = try {
            val b = Request.Builder().url(url)
            if (opts.userAgent.isNotEmpty()) b.header("User-Agent", opts.userAgent)
            for ((name, value) in opts.headers) if (value.isNotEmpty()) b.header(name, value)
            if (opts.method.uppercase() == "POST") {
                b.post((opts.body ?: "").toRequestBody(opts.contentType.toMediaType()))
            }
            b.build()
        } catch (e: IllegalArgumentException) {
            return HttpResult(0, "", err(ErrorCode.FORMAT, "not a web address"))
        }
        val timeout = if (opts.timeoutMs > 0) opts.timeoutMs.toLong() else 20000L
        val call = client.newBuilder()
            .callTimeout(timeout, TimeUnit.MILLISECONDS)
            .connectTimeout(minOf(timeout, 15000L), TimeUnit.MILLISECONDS)
            .readTimeout(timeout, TimeUnit.MILLISECONDS)
            .build()
            .newCall(request)
        val thread = Thread.currentThread()
        inFlight[thread] = call
        return try {
            // Cancelled before the call was registered: an abort would have found nothing.
            if (thread.isInterrupted) return HttpResult(0, "", err(ErrorCode.CANCELLED, "cancelled"))
            call.execute().use { response -> read(response.code, response.body) }
        } catch (e: IOException) {
            // The exception's own message may name the host, so only its kind is kept.
            val cancelled = Thread.currentThread().isInterrupted || opts.isCancelled?.invoke() == true
            when {
                cancelled -> HttpResult(0, "", err(ErrorCode.CANCELLED, "cancelled"))
                e is InterruptedIOException -> HttpResult(0, "", httpErrorFor(0, "timed out"))
                else -> HttpResult(0, "", httpErrorFor(0, e.javaClass.simpleName))
            }
        } finally {
            inFlight.remove(thread)
        }
    }
}

/**
 * [Http] for tests: answers from routes instead of the network and records every call.
 *
 *     val http = FakeHttp()
 *     http.on("player_api.php?", body = Fixtures.text("xtream/account.json"))
 *     http.on("/missing", status = 404)
 *     http.on("get.php") { call -> HttpResult(200, "#EXTM3U", null) }
 *
 * A route matches when the address contains its text; the route added last wins. An address no
 * route matches gets a NETWORK error.
 */
class FakeHttp : Http {
    data class Call(val url: String, val opts: HttpOptions)

    private class Route(val match: String, val handler: (Call) -> HttpResult)

    private val routes = ArrayList<Route>()

    /** Every request made, in order. */
    val calls: MutableList<Call> = java.util.Collections.synchronizedList(ArrayList())

    /** Answers addresses containing `match` with a status and body. */
    fun on(match: String, status: Int = 200, body: String = ""): FakeHttp =
        on(match) { HttpResult(status, body, if (status in 200..299) null else httpErrorFor(status)) }

    /** Answers addresses containing `match` with whatever `handler` returns. */
    fun on(match: String, handler: (Call) -> HttpResult): FakeHttp {
        synchronized(routes) { routes.add(0, Route(match, handler)) }
        return this
    }

    /** Fails addresses containing `match` as an unreachable server would. */
    fun fail(match: String, code: ErrorCode = ErrorCode.NETWORK, message: String = "no answer"): FakeHttp =
        on(match) { HttpResult(0, "", err(code, message)) }

    /** Answers downloads of addresses containing `match` with these bytes (a gzipped guide). */
    fun onBytes(match: String, bytes: ByteArray): FakeHttp {
        synchronized(routes) { files.add(0, match to bytes) }
        return on(match) { HttpResult(200, "", null) }
    }

    private val files = ArrayList<Pair<String, ByteArray>>()

    override fun request(url: String, opts: HttpOptions): HttpResult {
        val call = Call(url, opts)
        calls.add(call)
        val route = synchronized(routes) { routes.firstOrNull { url.contains(it.match) } }
        return route?.handler?.invoke(call) ?: HttpResult(0, "", httpErrorFor(0, "no route"))
    }

    override fun download(
        url: String,
        dest: File,
        opts: HttpOptions,
        onProgress: ((read: Long, total: Long) -> Unit)?,
    ): HttpResult {
        val res = request(url, opts)
        if (!res.ok) return res.copy(body = "")
        dest.parentFile?.mkdirs()
        val binary = synchronized(routes) { files.firstOrNull { url.contains(it.first) }?.second }
        val bytes = binary ?: res.body.toByteArray(Charsets.UTF_8)
        dest.writeBytes(bytes)
        onProgress?.invoke(bytes.size.toLong(), bytes.size.toLong())
        return res.copy(body = "")
    }
}
