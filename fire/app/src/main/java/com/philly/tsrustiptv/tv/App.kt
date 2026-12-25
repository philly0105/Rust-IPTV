// The application and its object graph. Everything app-wide hangs off `App.get()`:
//
//     val app = App.get()
//     app.store      user state            app.cache     the catalog cache
//     app.catalog    the catalog worker    app.epg       the guide worker
//     app.parental   locks and the PIN     app.relay     the home relay settings, or null
//     app.http       HTTP for core code    app.okHttp    the shared OkHttpClient (Coil, ExoPlayer)
//     app.player     the one PlayerEngine  app.scope     a main-thread scope that outlives screens
//     app.streaming  the Streaming queries app.featured  a featured title's details
//
// The graph is built off the main thread (the Store and the saved Home are read from their
// files); `ready` completes when it is there. MainActivity waits for it, so screens never see it
// half built. Nothing of the graph may be read before `ready`.
package com.philly.tsrustiptv.tv

import android.app.Application
import android.util.Log
import coil3.ImageLoader
import coil3.SingletonImageLoader
import coil3.bitmapFactoryMaxParallelism
import coil3.memory.MemoryCache
import coil3.network.okhttp.OkHttpNetworkFetcherFactory
import coil3.serviceLoaderEnabled
import com.philly.tsrustiptv.core.Cache
import com.philly.tsrustiptv.core.Catalog
import com.philly.tsrustiptv.core.EpgService
import com.philly.tsrustiptv.core.ErrorCode
import com.philly.tsrustiptv.core.FeaturedDetails
import com.philly.tsrustiptv.core.FeaturedQueries
import com.philly.tsrustiptv.core.Http
import com.philly.tsrustiptv.core.Import
import com.philly.tsrustiptv.core.OkHttpHttp
import com.philly.tsrustiptv.core.Outcome
import com.philly.tsrustiptv.core.Parental
import com.philly.tsrustiptv.core.ProviderRegistry
import com.philly.tsrustiptv.core.RelaySettings
import com.philly.tsrustiptv.core.Store
import com.philly.tsrustiptv.core.StreamingIndex
import com.philly.tsrustiptv.core.StreamingQueries
import com.philly.tsrustiptv.core.XtreamIndexer
import com.philly.tsrustiptv.core.isStale
import com.philly.tsrustiptv.core.nowSec
import com.philly.tsrustiptv.tv.debug.DebugSources
import com.philly.tsrustiptv.tv.player.PlayerEngine
import com.philly.tsrustiptv.tv.ui.RoomLight
import com.philly.tsrustiptv.tv.ui.ToastKind
import com.philly.tsrustiptv.tv.ui.errorText
import com.philly.tsrustiptv.tv.ui.syncDoneText
import com.philly.tsrustiptv.tv.ui.warmFaces
import com.philly.tsrustiptv.tv.ui.widgets.CellPictures
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import okhttp3.OkHttpClient
import java.io.File
import java.util.concurrent.TimeUnit

class App : Application() {
    companion object {
        private lateinit var instance: App

        /** The application. Its graph is ready once a screen composes. */
        fun get(): App = instance

        private const val TAG = "Tsrust"

        /** Images decoded at the same time. */
        private const val IMAGE_DECODES = 2

        /** The share of the app's heap size the image memory cache may fill. */
        private const val IMAGE_MEMORY = 0.15

        /** How often a request behind a screen looks whether playback started. */
        private const val BEHIND_CHECK_MS = 250L
    }

    /** Work that must outlive a screen (a sync started from Sources, say). Main thread. */
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    /** Completes when the graph below is built. */
    val ready = CompletableDeferred<Unit>()

    /**
     * The shared client. Building it sets up TLS, which no first frame needs: it is started with
     * the graph on a thread of its own, `ready` does not wait for it, and the first request does.
     */
    val okHttp: OkHttpClient by lazy {
        OkHttpClient.Builder()
            .connectTimeout(15, TimeUnit.SECONDS)
            .readTimeout(20, TimeUnit.SECONDS)
            .build()
    }
    lateinit var http: Http
        private set
    lateinit var player: PlayerEngine
        private set
    lateinit var store: Store
        private set
    lateinit var cache: Cache
        private set
    lateinit var parental: Parental
        private set
    lateinit var catalog: Catalog
        private set
    lateinit var epg: EpgService
        private set

    /** The background index of on-demand catalogs; runs for the app's lifetime once `ready`. */
    lateinit var indexer: XtreamIndexer
        private set

    /** The Streaming service index, built from the cache only; runs for the app's lifetime once `ready`. */
    lateinit var streamingIndex: StreamingIndex
        private set

    /**
     * What Streaming screens read: the index, or in a debug build the invented sample while it is
     * on (DebugSources). Screens read this and [featured], never [streamingIndex].
     */
    lateinit var streaming: StreamingQueries
        private set

    /** A featured title's details: at most one polite request after focus rests on it. */
    lateinit var featured: FeaturedQueries
        private set

    /** The home relay of a private install (saved by the import), null without one. */
    val relay: RelaySettings?
        get() = Import.relay(store)

    /**
     * The activity that owns the player: set when one starts. A finishing activity whose callbacks
     * arrive after a newer one started leaves the player alone. Main thread.
     */
    var foreground: MainActivity? = null

    /** True while the activity that owns the player is started. Set on the main thread by MainActivity. */
    @Volatile
    var inFront = false

    /** True while the player screen is open, setting a stream up included. Set on the main thread by the shell. */
    @Volatile
    var playerOpen = false

    /**
     * When the background index last saw the player busy or the app away (`System.currentTimeMillis`).
     * Starts at launch, so the first fetch waits the plan's idle time as on Roku.
     */
    @Volatile
    private var lastBusy = System.currentTimeMillis()

    override fun onCreate() {
        super.onCreate()
        instance = this
        // Images load through the same client; they don't count against the provider budget.
        // Only registered here: Coil builds the loader when the first image is asked for.
        SingletonImageLoader.setSafe { context ->
            ImageLoader.Builder(context)
                // The one fetcher is added below, so the scan for more at the first image is off.
                .serviceLoaderEnabled(false)
                // Two decodes at a time: a row of posters scrolling in leaves two of a Stick's
                // four cores to the main and render threads.
                .bitmapFactoryMaxParallelism(IMAGE_DECODES)
                // Decoded images kept after they leave the screen (the ones on screen are held
                // apart from this and cost nothing here): a few screens of posters. Stated, and
                // under Coil's fifth, because the player's buffer takes up to a fifth of the same
                // heap and Fire OS 6 keeps bitmaps on it. The disk cache is Coil's own: the
                // cache folder's coil3_disk_cache, 2% of the disk, 10 to 250 MB.
                .memoryCache { MemoryCache.Builder().maxSizePercent(context, IMAGE_MEMORY).build() }
                .components {
                    add(OkHttpNetworkFetcherFactory(callFactory = { okHttp }))
                    // Poster cells load a smaller version of a TMDB poster.
                    add(CellPictures())
                    // Debug builds draw the demo art in code; release adds nothing.
                    DebugSources.images(this)
                }.build()
        }
        scope.launch(Dispatchers.IO) { okHttp }
        scope.launch {
            withContext(Dispatchers.IO) {
                cache = Cache(File(filesDir, "tsr"))
                // A small file, read beside the Store's: `ready` waits for both.
                launch { cache.readHome() }
                store = Store(File(filesDir, "store"))
                parental = Parental(store)
                http = OkHttpHttp { okHttp }
                // Costs nothing yet: the ExoPlayer is built by warmUp below, 3 s after the start,
                // or by a stream that starts sooner, and the stream client with the first stream.
                player = PlayerEngine(this@App) { okHttp }
                catalog = Catalog(
                    store, cache, http, parental,
                    registry = ProviderRegistry.default().with(DebugSources.providers),
                    relay = { relay },
                )
                // Starts a fetch only while nothing plays, the player is closed and the app is in
                // front; each fetch queues behind the provider mutex. A fetch already running when
                // a stream starts finishes beside it, as a sync does.
                indexer = XtreamIndexer(catalog, store, cache, idleFor = ::idleMs)
                streamingIndex = StreamingIndex(
                    store, cache, parental, catalog.syncProgress, catalog.cleared,
                    indexer.revision, indexer::willFill, idleFor = ::idleMs, indexerActive = { indexer.active },
                )
                // After store and parental: the debug sample reads both when it is first used.
                streaming = DebugSources.queries(streamingIndex)
                featured = DebugSources.featured(FeaturedDetails(catalog, cache, parental, store))
                epg = EpgService(catalog, cache, store, http)
                // The room the last run ended in, and the typeface, before the first screen draws.
                launch { RoomLight.restore(this@App) }
                launch { warmFaces(this@App) }
                importSources()
            }
            ready.complete(Unit)
            scope.launch { player.warmUp { inFront } }
            // Beside the background index, not inside it: a long Streaming build never delays the
            // provider work that loop schedules, and neither stopping stops the other.
            launch(Dispatchers.IO) {
                try {
                    streamingIndex.run()
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    Log.w(TAG, "streaming index stopped: ${e.javaClass.simpleName}")
                }
            }
            try {
                // Off the main thread: the index reads and writes the cache, which may wait on its lock.
                withContext(Dispatchers.IO) { indexer.run() }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                // As on Roku: a broken index stops, the app goes on.
                Log.w(TAG, "background index stopped: ${e.javaClass.simpleName}")
            }
        }
    }

    /**
     * Milliseconds since the player last held a stream or was open, or the app was last away. Reads
     * only volatile flags, so any thread may call it.
     */
    private fun idleMs(): Long {
        val now = System.currentTimeMillis()
        if (player.streaming || player.awaited || playerOpen || !inFront) lastBusy = now
        return now - lastBusy
    }

    /**
     * Runs a request a screen makes behind what it already shows (kept details or a kept list asked
     * for again). Playback comes first: with a stream on, the player open or the app away it is
     * not made, and one of those starting stops it. Null when it did not run to its end.
     */
    suspend fun <T : Any> behindTheScreen(ask: suspend () -> T?): T? = coroutineScope {
        val job = async { if (idleMs() > 0) ask() else null }
        while (withTimeoutOrNull(BEHIND_CHECK_MS) { job.join() } == null) if (idleMs() == 0L) job.cancel()
        try {
            job.await()
        } catch (e: CancellationException) {
            ensureActive()
            null
        }
    }

    /**
     * Reads the import file of a private install, which the installer pushes to
     * `<external files>/import/sources.json` (adb push to /sdcard/Android/data/<package>/files/import/):
     * only while the app has no sources and no relay (first run, or after Reset), adds its sources
     * and saves its relay settings, then deletes the file (`Import.fromFile`). Logs counts only,
     * never a value of the file.
     */
    private fun importSources() {
        val file = File(getExternalFilesDir(null) ?: return, "import/sources.json")
        val r = Import.fromFile(file, store)
        when (r.status) {
            Import.FileStatus.NONE -> return
            Import.FileStatus.CLOSED -> Log.w(TAG, "import file deleted unread: the app already has sources")
            Import.FileStatus.TOO_BIG -> Log.w(TAG, "import file deleted unread: too large")
            Import.FileStatus.UNREADABLE -> Log.w(TAG, "import file could not be read")
            Import.FileStatus.NOT_IMPORT -> Log.w(TAG, "import file deleted: not a sources file")
            Import.FileStatus.NOT_SAVED -> Log.w(TAG, "import not saved, file kept for the next start")
            Import.FileStatus.DONE -> r.result?.let { result ->
                if (result.added > 0) Log.i(TAG, "imported ${result.added} source(s)")
                if (result.relay != null) Log.i(TAG, "relay on for one source")
            }
        }
        if (r.status != Import.FileStatus.UNREADABLE && r.status != Import.FileStatus.NOT_SAVED && file.exists()) {
            Log.w(TAG, "import file not deleted")
        }
    }

    /**
     * Syncs every source whose catalog is older than 12 hours, one after the other, and says so
     * through `toast` (one line for the lot, then one per source). The shell runs this a few
     * seconds after start and every hour while the app is open.
     */
    suspend fun refreshStale(toast: (text: String, kind: ToastKind) -> Unit) {
        val now = nowSec()
        val stale = store.sources().filter { isStale(it, now) }
        if (stale.isEmpty()) return
        toast(
            if (stale.size == 1) getString(R.string.sync_updating, stale[0].name) else getString(R.string.sync_updating_many, stale.size),
            ToastKind.Info,
        )
        for (source in stale) {
            // Deleted meanwhile (Reset, the Sources screen): nothing to update or report.
            if (store.source(source.id) == null) continue
            when (val out = catalog.sync(source.id)) {
                is Outcome.Ok -> toast(syncDoneText(this, source, refresh = false), ToastKind.Success)
                is Outcome.Err -> {
                    // Stopped by Clear cache or Reset, or deleted while it waited: not a failure.
                    if (out.code == ErrorCode.CANCELLED || store.source(source.id) == null) continue
                    toast(getString(R.string.sync_failed, source.name) + " " + errorText(this, out), ToastKind.Error)
                }
            }
        }
    }
}
